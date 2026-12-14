from functools import lru_cache
import json
import os
from typing import Optional
import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from src.api.race_story import router as story_router
from src.api.upcoming import router as upcoming_router
from src.evaluation.explainability import PodiumExplainer, TyreExplainer
from src.models.train_ranker_model import FEATURE_COLS, impute_pre_race_features, make_podium_regressor
from src.prediction.sector_intelligence import (
    SectorExplainer,
    analyze_weekend_sectors,
    compare_driver_sectors,
)
from src.strategy.pit_strategy import (
    DRY_COMPOUNDS,
    build_stint_feature_frame,
    compare_strategy_scenarios,
    estimate_circuit_pit_loss,
    optimize_one_stop_window,
    optimize_two_stop_plans,
    resolve_circuit_weather_context,
)

CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
PROC_DIR = os.path.join("data", "processed")
MODEL_DIR = "models"
REPORT_DIR = "reports"

app = FastAPI(title="F1 APEX Inference & Telemetry API", version="1.0.0")
app.include_router(upcoming_router)
app.include_router(story_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class StrategyRequest(BaseModel):
    circuit_id: int
    current_lap: int = 22
    total_laps: int = 57
    current_compound: str = "MEDIUM"
    current_age: int = 21
    current_stint: int = 1
    gap_ahead_s: float = 5.0
    track_temp_override: Optional[float] = None


class StateStore:
    """Lazy-cached in-memory store for models, explainers, and cleaned datasets."""

    def __init__(self):
        self._loaded = False

    def load(self):
        if self._loaded:
            return
        self.podium_bundle = joblib.load(os.path.join(MODEL_DIR, "race_model", "podium_xgb.joblib"))
        self.tyre_bundle = joblib.load(os.path.join(MODEL_DIR, "tyre_model", "degradation_xgb.joblib"))
        self.sector_bundle = joblib.load(os.path.join(MODEL_DIR, "sector_model", "sector_pace_model.joblib"))

        self.podium_exp = PodiumExplainer(self.podium_bundle["model"], self.podium_bundle["features"])
        self.tyre_exp = TyreExplainer(self.tyre_bundle["model"], self.tyre_bundle["features"])
        self.sector_exp = SectorExplainer(self.sector_bundle)

        self.pre_race_df = pd.read_csv(os.path.join(PROC_DIR, "pre_race_podium.csv"))
        self.sector_profiles = pd.read_csv(os.path.join(PROC_DIR, "sector_profiles.csv"))
        self.races = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)
        self.circuits = pd.read_csv(os.path.join(RAW_DIR, "circuits.csv"), low_memory=False)
        self.drivers = pd.read_csv(os.path.join(RAW_DIR, "drivers.csv"), low_memory=False)
        self.drivers["driver_name"] = self.drivers["forename"].fillna("") + " " + self.drivers["surname"].fillna("")
        self.constructors = pd.read_csv(os.path.join(RAW_DIR, "constructors.csv"), low_memory=False)
        self.laps = pd.read_csv(os.path.join(RAW_DIR, "lap_times.csv"), low_memory=False)
        self.train_ref = self.pre_race_df[(self.pre_race_df["year"] >= 2010) & (self.pre_race_df["grid"] > 0)]

        # Precompute total laps and OpenF1 sector availability per raceId
        self.race_laps_map = self.laps.groupby("raceId")["lap"].max().to_dict()
        q_prof = self.sector_profiles[self.sector_profiles["session_type"] == "Qualifying"].dropna(subset=["raceId"])
        self.race_to_mk = (
            q_prof.groupby("raceId")["meeting_key"].first().astype(int).to_dict()
        )
        layouts_path = os.path.join(PROC_DIR, "circuit_layouts.json")
        if os.path.exists(layouts_path):
            with open(layouts_path, "r", encoding="utf-8") as f:
                self.circuit_layouts = json.load(f)
        else:
            self.circuit_layouts = {}
        self.circuit_layouts_by_id = {
            int(v["circuitId"]): v for v in self.circuit_layouts.values() if v.get("circuitId") is not None
        }
        self._pit_loss_cache: dict[int, float] = {}
        self._loaded = True

    def pit_loss(self, circuit_id: int) -> float:
        if circuit_id not in self._pit_loss_cache:
            self._pit_loss_cache[circuit_id] = estimate_circuit_pit_loss(circuit_id)
        return self._pit_loss_cache[circuit_id]


store = StateStore()


def _clean_records(df: pd.DataFrame) -> list[dict]:
    """Converts DataFrame to JSON-safe Python dicts (replacing NaN/Inf with None)."""
    clean = df.replace([np.inf, -np.inf], np.nan)
    return clean.where(pd.notna(clean), None).to_dict(orient="records")


def _score_to_share(scores: np.ndarray) -> np.ndarray:
    shifted = scores - np.max(scores)
    exp_scores = np.exp(shifted)
    return exp_scores / np.sum(exp_scores)


@app.get("/api/health")
def health():
    store.load()
    return {
        "status": "ok",
        "models": ["podium_xgb", "degradation_voting_ensemble", "sector_pace_linear"],
        "races_available": int(store.pre_race_df[store.pre_race_df["year"] >= 2018]["raceId"].nunique()),
    }


@app.get("/api/races")
def list_races(min_year: int = 2022):
    store.load()
    valid_rids = set(store.pre_race_df[store.pre_race_df["year"] >= min_year]["raceId"].unique())
    sub = (
        store.races[store.races["raceId"].isin(valid_rids)]
        .merge(store.circuits[["circuitId", "name", "location", "country"]], on="circuitId", how="left", suffixes=("_race", "_circuit"))
        .sort_values(["year", "round"], ascending=[False, False])
    )
    items = []
    for _, row in sub.iterrows():
        rid = int(row["raceId"])
        cid = int(row["circuitId"])
        items.append(
            {
                "raceId": rid,
                "year": int(row["year"]),
                "round": int(row["round"]),
                "name": str(row["name_race"]),
                "date": str(row["date"]),
                "circuitId": cid,
                "circuitName": str(row.get("name_circuit", "")),
                "country": str(row.get("country", "")),
                "totalLaps": int(store.race_laps_map.get(rid, 57)),
                "pitLossS": store.pit_loss(cid),
                "hasSectors": rid in store.race_to_mk,
                "meetingKey": store.race_to_mk.get(rid),
            }
        )
    return items


# A teammate's result can enter row-shifted constructor form within a race.
REPLAY_FEATURES = [f for f in FEATURE_COLS if f not in
                   {"constructor_avg_finish_last5", "constructor_podium_rate_last10"}]


@lru_cache(maxsize=16)
def replay_model(year: int):
    history = store.pre_race_df
    history = history[(history.year < year) & (history.grid > 0)]
    modern = history[history.year >= 2010]
    if not modern.empty:
        history = modern
    if history.empty:
        raise HTTPException(404, "No earlier season available for replay")
    train = impute_pre_race_features(history)
    model = make_podium_regressor()
    model.fit(train[REPLAY_FEATURES], -train.positionOrder)
    return history, model, PodiumExplainer(model, REPLAY_FEATURES)


@app.get("/api/race/{race_id}/predictions")
def race_predictions(race_id: int):
    store.load()
    race_df = store.pre_race_df[(store.pre_race_df["raceId"] == race_id) & (store.pre_race_df["grid"] > 0)].copy()
    if race_df.empty:
        raise HTTPException(status_code=404, detail=f"Race {race_id} not found")

    history, model, explainer = replay_model(int(race_df.year.iloc[0]))
    race_df = impute_pre_race_features(race_df, train_ref=history)
    feats = REPLAY_FEATURES
    raw_scores = model.predict(race_df[feats])
    race_df["pred_finish"] = np.clip(-raw_scores, 1.0, 22.0).round(2)
    race_df["rank_score"] = raw_scores
    race_df["relative_share_pct"] = (_score_to_share(raw_scores) * 100.0).round(2)

    shap_shifts, _ = explainer.explain_matrix(race_df)
    race_df = race_df.merge(store.drivers[["driverId", "code", "driver_name"]], on="driverId", how="left")
    race_df = race_df.merge(
        store.constructors[["constructorId", "name"]].rename(columns={"name": "constructor_name"}),
        on="constructorId",
        how="left",
    )

    # Sort by predicted rank_score descending (best finish first)
    order = np.argsort(-race_df["rank_score"].values)
    sorted_df = race_df.iloc[order].reset_index(drop=True)
    sorted_shap = shap_shifts[order]

    grid_rows = []
    for idx, row in sorted_df.iterrows():
        # Build top 4 SHAP reasons for this driver
        shifts = sorted_shap[idx]
        top_idx = np.argsort(-np.abs(shifts))[:4]
        reasons = [
            {
                "feature": feats[j],
                "value": round(float(row[feats[j]]), 3) if pd.notna(row[feats[j]]) else None,
                "podium_push": round(float(-shifts[j]), 3),
            }
            for j in top_idx
        ]
        grid_rows.append(
            {
                "pred_rank": idx + 1,
                "driverId": int(row["driverId"]),
                "code": str(row["code"]) if pd.notna(row["code"]) else str(row["driver_name"])[:3].upper(),
                "driver_name": str(row["driver_name"]),
                "constructor_name": str(row["constructor_name"]),
                "grid": int(row["grid"]),
                "quali_position": int(row["quali_position"]),
                "quali_gap_pole_pct": round(float(row["quali_gap_pole_pct"]), 3),
                "pred_finish": float(row["pred_finish"]),
                "relative_share_pct": float(row["relative_share_pct"]),
                "actual_position": int(row["positionOrder"]),
                "is_podium": int(row["is_podium"]),
                "grid_gain_pred": round(float(row["grid"] - row["pred_finish"]), 2),
                "top_shap": reasons,
            }
        )

    global_imp = _clean_records(explainer.global_importance(race_df).head(10))
    pred_top3_hits = sum(r["is_podium"] for r in grid_rows[:3])
    return {
        "raceId": race_id,
        "trainedThrough": int(history.year.max()),
        "gridHits": int(race_df.nsmallest(3, "grid").is_podium.sum()),
        "podiumHits": int(pred_top3_hits),
        "baseFinishPos": round(explainer.base_finish_pos, 3),
        "globalImportance": global_imp,
        "grid": grid_rows,
    }


@app.get("/api/race/{race_id}/driver/{driver_id}/shap")
def driver_shap(race_id: int, driver_id: int):
    store.load()
    race_df = store.pre_race_df[(store.pre_race_df["raceId"] == race_id) & (store.pre_race_df["grid"] > 0)].copy()
    if race_df.empty:
        raise HTTPException(status_code=404, detail=f"Race {race_id} not found")
    history, model, explainer = replay_model(int(race_df.year.iloc[0]))
    race_df = impute_pre_race_features(race_df, train_ref=history)
    try:
        wf = explainer.explain_driver(race_df, driver_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "driverId": wf["driverId"],
        "baseFinishPos": wf["base_finish_pos"],
        "predictedFinishPos": wf["predicted_finish_pos"],
        "additivityError": wf["additivity_error"],
        "waterfall": _clean_records(wf["waterfall"]),
    }


@app.post("/api/strategy/simulate")
def simulate_strategy(req: StrategyRequest):
    store.load()
    pit_loss = store.pit_loss(req.circuit_id)
    model = store.tyre_bundle["model"]
    feats = store.tyre_bundle["features"]
    ref_df = store.tyre_bundle["ref_df"]

    opt1 = optimize_one_stop_window(
        model=model,
        feature_cols=feats,
        ref_df=ref_df,
        circuit_id=req.circuit_id,
        current_lap=req.current_lap,
        total_laps=req.total_laps,
        current_compound=req.current_compound,
        current_age=req.current_age,
        current_stint=req.current_stint,
        pit_loss_s=pit_loss,
        gap_ahead_s=req.gap_ahead_s,
        track_temp_override=req.track_temp_override,
    )
    opt2 = optimize_two_stop_plans(
        model=model,
        feature_cols=feats,
        ref_df=ref_df,
        circuit_id=req.circuit_id,
        current_lap=req.current_lap,
        total_laps=req.total_laps,
        current_compound=req.current_compound,
        current_age=req.current_age,
        current_stint=req.current_stint,
        pit_loss_s=pit_loss,
        gap_ahead_s=req.gap_ahead_s,
        track_temp_override=req.track_temp_override,
    )
    scenarios = compare_strategy_scenarios(
        model=model,
        feature_cols=feats,
        ref_df=ref_df,
        circuit_id=req.circuit_id,
        current_lap=req.current_lap,
        total_laps=req.total_laps,
        current_compound=req.current_compound,
        current_age=req.current_age,
        current_stint=req.current_stint,
        pit_loss_s=pit_loss,
    )

    next_comp = opt1["optimal_next_compound"] or ("HARD" if req.current_compound.upper() != "HARD" else "MEDIUM")
    pit_shap = store.tyre_exp.explain_pit_decision(
        ref_df=ref_df,
        circuit_id=req.circuit_id,
        current_lap=req.current_lap,
        total_laps=req.total_laps,
        current_compound=req.current_compound,
        current_age=req.current_age,
        current_stint=req.current_stint,
        next_compound=next_comp,
        pit_loss_s=pit_loss,
        gap_ahead_s=req.gap_ahead_s,
        track_temp_override=req.track_temp_override,
    )

    # Generate clean wear curve across tyre ages 2..34 for SOFT / MEDIUM / HARD
    weather_ctx = resolve_circuit_weather_context(ref_df, req.circuit_id, track_temp_override=req.track_temp_override)
    wear_curves = []
    for comp in DRY_COMPOUNDS:
        sim_df = build_stint_feature_frame(
            feats, req.circuit_id, comp, 2, 34, max(req.total_laps, 35), 2, 1, weather_ctx, req.gap_ahead_s
        )
        preds = model.predict(sim_df)
        for age_val, d_val in zip(sim_df["tyre_age"].values, preds):
            wear_curves.append({"compound": comp, "tyre_age": int(age_val), "delta_s": round(float(d_val), 3)})

    return {
        "oneStop": {
            "recommendation": opt1["recommendation"],
            "stayOutDeltaS": opt1["stay_out_delta_s"],
            "optimalPitLap": opt1["optimal_pit_lap"],
            "optimalNextCompound": opt1["optimal_next_compound"],
            "optimalTotalDeltaS": opt1["optimal_total_delta_s"],
            "netGainVsStayOutS": opt1["net_gain_vs_stay_out_s"],
            "pitWindowStart": opt1["pit_window_start"],
            "pitWindowEnd": opt1["pit_window_end"],
            "pitLossS": opt1["pit_loss_s"],
            "curve": _clean_records(opt1["curve_df"]) if not opt1["curve_df"].empty else [],
        },
        "twoStopTop": _clean_records(opt2.head(5)) if not opt2.empty else [],
        "scenarios": _clean_records(scenarios),
        "pitShap": _clean_records(pit_shap["breakdown"].head(8)),
        "wearCurves": wear_curves,
        "weatherContext": weather_ctx,
    }


@app.get("/api/sectors/{race_id}")
def weekend_sectors(race_id: int, driver_a: Optional[str] = None, driver_b: Optional[str] = None):
    store.load()
    mk = store.race_to_mk.get(race_id)
    if mk is None:
        # Fallback to latest OpenF1 Qualifying meeting_key if race lacks OpenF1 sectors
        q_prof = store.sector_profiles[store.sector_profiles["session_type"] == "Qualifying"]
        mk = int(q_prof.sort_values(["year", "race_date", "meeting_key"]).iloc[-1]["meeting_key"])
        exact_match = False
    else:
        exact_match = True

    board = analyze_weekend_sectors(meeting_key=mk)
    q_sub = store.sector_profiles[
        (store.sector_profiles["session_type"] == "Qualifying") & (store.sector_profiles["meeting_key"] == mk)
    ].copy()
    top_drv_num = int(board.iloc[0]["driver_number"])
    top_shap = store.sector_exp.explain_driver(q_sub, top_drv_num)

    c1 = driver_a or (str(board.iloc[0]["name_acronym"]) if len(board) >= 1 else None)
    c2 = driver_b or (str(board.iloc[1]["name_acronym"]) if len(board) >= 2 else None)
    h2h = _clean_records(compare_driver_sectors(mk, c1, c2)) if c1 and c2 else []

    # Build real circuit track outline + S1/S2/S3 & Speed Trap I1/I2/ST markers
    ck_raw = int(q_sub["circuit_key"].iloc[0]) if "circuit_key" in q_sub.columns and pd.notna(q_sub["circuit_key"].iloc[0]) else None
    cid_raw = int(q_sub["circuitId"].iloc[0]) if "circuitId" in q_sub.columns and pd.notna(q_sub["circuitId"].iloc[0]) else None
    raw_layout = None
    if ck_raw is not None and str(ck_raw) in store.circuit_layouts:
        raw_layout = store.circuit_layouts[str(ck_raw)]
    elif cid_raw is not None and cid_raw in store.circuit_layouts_by_id:
        raw_layout = store.circuit_layouts_by_id[cid_raw]

    track_layout = None
    if raw_layout and raw_layout.get("points"):
        med_s1 = float(q_sub["best_s1"].median()) if q_sub["best_s1"].notna().any() else 28.0
        med_s2 = float(q_sub["best_s2"].median()) if q_sub["best_s2"].notna().any() else 34.0
        med_s3 = float(q_sub["best_s3"].median()) if q_sub["best_s3"].notna().any() else 28.0
        tot_s = max(1e-6, med_s1 + med_s2 + med_s3)
        s1_end_frac = round(med_s1 / tot_s, 4)
        s2_end_frac = round((med_s1 + med_s2) / tot_s, 4)

        def _fastest_min(col: str) -> dict | None:
            sub = q_sub.dropna(subset=[col])
            if sub.empty:
                return None
            r = sub.loc[sub[col].idxmin()]
            return {"code": str(r["name_acronym"]), "value": round(float(r[col]), 3)}

        def _fastest_max(col: str) -> dict | None:
            sub = q_sub.dropna(subset=[col])
            if sub.empty:
                return None
            r = sub.loc[sub[col].idxmax()]
            return {"code": str(r["name_acronym"]), "value": round(float(r[col]), 1)}

        row_a = q_sub[q_sub["name_acronym"] == c1].iloc[0] if c1 and not q_sub[q_sub["name_acronym"] == c1].empty else None
        row_b = q_sub[q_sub["name_acronym"] == c2].iloc[0] if c2 and not q_sub[q_sub["name_acronym"] == c2].empty else None

        def _sector_duel(col: str) -> dict | None:
            if row_a is None or row_b is None or pd.isna(row_a[col]) or pd.isna(row_b[col]):
                return None
            va, vb = float(row_a[col]), float(row_b[col])
            winner = c1 if va <= vb else c2
            return {
                "aVal": round(va, 3),
                "bVal": round(vb, 3),
                "delta": round(va - vb, 3),
                "winner": winner,
            }

        def _trap_duel(col: str) -> dict | None:
            if row_a is None or row_b is None or pd.isna(row_a[col]) or pd.isna(row_b[col]):
                return None
            va, vb = float(row_a[col]), float(row_b[col])
            winner = c1 if va >= vb else c2
            return {
                "aVal": round(va, 1),
                "bVal": round(vb, 1),
                "delta": round(va - vb, 1),
                "winner": winner,
            }

        track_layout = {
            "viewBoxWidth": raw_layout["viewBoxWidth"],
            "viewBoxHeight": raw_layout["viewBoxHeight"],
            "points": raw_layout["points"],
            "corners": raw_layout.get("corners", []),
            "source": raw_layout.get("source", ""),
            "circuitName": raw_layout.get("circuitName") or str(q_sub["circuit_short_name"].iloc[0]),
            "s1EndFrac": s1_end_frac,
            "s2EndFrac": s2_end_frac,
            "sectors": [
                {
                    "id": "S1",
                    "label": "Sector 1",
                    "startFrac": 0.0,
                    "endFrac": s1_end_frac,
                    "fastest": _fastest_min("best_s1"),
                    "duel": _sector_duel("best_s1"),
                },
                {
                    "id": "S2",
                    "label": "Sector 2",
                    "startFrac": s1_end_frac,
                    "endFrac": s2_end_frac,
                    "fastest": _fastest_min("best_s2"),
                    "duel": _sector_duel("best_s2"),
                },
                {
                    "id": "S3",
                    "label": "Sector 3",
                    "startFrac": s2_end_frac,
                    "endFrac": 1.0,
                    "fastest": _fastest_min("best_s3"),
                    "duel": _sector_duel("best_s3"),
                },
            ],
            "speedTraps": [
                {
                    "id": "I1",
                    "label": "Speed Trap 1 (I1)",
                    "frac": round(s1_end_frac * 0.72, 4),
                    "fastest": _fastest_max("max_i1_speed"),
                    "duel": _trap_duel("max_i1_speed"),
                },
                {
                    "id": "I2",
                    "label": "Speed Trap 2 (I2)",
                    "frac": round(s1_end_frac + (s2_end_frac - s1_end_frac) * 0.68, 4),
                    "fastest": _fastest_max("max_i2_speed"),
                    "duel": _trap_duel("max_i2_speed"),
                },
                {
                    "id": "ST",
                    "label": "Main Straight Trap (ST)",
                    "frac": 0.94,
                    "fastest": _fastest_max("max_st_speed"),
                    "duel": _trap_duel("max_st_speed"),
                },
            ],
        }

    return {
        "exactMatch": exact_match,
        "meetingKey": mk,
        "circuitName": str(q_sub["circuit_short_name"].iloc[0]),
        "year": int(q_sub["year"].iloc[0]),
        "leaderboard": _clean_records(board),
        "leaderShap": {
            "code": str(board.iloc[0]["name_acronym"]),
            "basePaceGapPct": top_shap["base_pace_gap_pct"],
            "predictedRacePaceGapPct": top_shap["predicted_race_pace_gap_pct"],
            "waterfall": _clean_records(top_shap["waterfall"].head(6)),
        },
        "headToHead": {"driverA": c1, "driverB": c2, "rows": h2h},
        "trackLayout": track_layout,
    }


@app.get("/api/audit/summary")
def audit_summary():
    store.load()
    cleaning_path = os.path.join(REPORT_DIR, "data_cleaning_report.csv")
    cleaning = _clean_records(pd.read_csv(cleaning_path)) if os.path.exists(cleaning_path) else []
    return {
        "models": [
            {
                "name": "Race Finish & Podium Predictor",
                "algorithm": "XGBRegressor",
                "validation": "2018-2026 Walk-Forward (189 races)",
                "headline": "157/189 races with at least two correct podium picks",
                "baseline": "81.48% Starting Grid Baseline",
            },
            {
                "name": "OpenF1 Tyre Degradation Ensemble",
                "algorithm": "VotingRegressor (HistGBR + XGB Huber + RF)",
                "validation": "2023-2025 -> 2026 OOS (16,743 green-flag laps)",
                "headline": "0.7576 s/lap MAE | R² = 0.2102 | 85.26% <= ±1.5s",
                "baseline": "0.897 s/lap Dummy Mean (R² = -0.0013)",
            },
            {
                "name": "Sector-to-Race Pace Predictor",
                "algorithm": "VotingRegressor (Ridge + HuberRegressor)",
                "validation": "2024-2025 -> 2026 OOS (451 Quali->Race pairs)",
                "headline": "0.5864% MAE | R² = 0.7000 | 0.872 Spearman",
                "baseline": "1.198% Dummy Mean (R² = -0.1421)",
            },
        ],
        "cleaning": cleaning,
    }


DIST_DIR = os.path.join("app", "dist")
if os.path.isdir(DIST_DIR):
    app.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="spa")


