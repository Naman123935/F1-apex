import os
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor, VotingRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
import xgboost as xgb

CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
OPENF1_CACHE_DIR = os.path.join("data", "raw", "openf1_cache")
PROC_DIR = os.path.join("data", "processed")

FUEL_CORRECTION_S_PER_LAP = 0.065
DRY_COMPOUNDS = ("SOFT", "MEDIUM", "HARD")
DEFAULT_COMPOUND_OFFSETS = {"SOFT": 0.0, "MEDIUM": 0.15, "HARD": 0.25}

TYRE_CAT_COLS = ["compound", "circuitId"]
TYRE_NUM_COLS = [
    "tyre_age",
    "tyre_age_sq",
    "tyre_age_log",
    "stint_lap",
    "tyre_age_at_start",
    "is_fresh_tyre",
    "age_x_stint",
    "stint_number",
    "race_progress",
    "gap_ahead_s",
    "in_traffic",
    "track_temperature",
    "track_temp_anom",
    "air_temperature",
    "humidity",
    "wind_speed",
    "rainfall",
    "track_temp_delta",
]


def load_tyre_training_frame() -> pd.DataFrame:
    """Loads OpenF1 telemetry-enriched tyre data if present, else falls back to CSV stint data."""
    openf1_path = os.path.join(PROC_DIR, "openf1_tyre_laps.csv")
    if os.path.exists(openf1_path):
        df = pd.read_csv(openf1_path)
        df["compound"] = df["compound"].astype(str).str.upper()
        if "rainfall" in df.columns:
            df["rainfall"] = df["rainfall"].fillna(0).astype(int)
        return df

    laps_path = os.path.join(PROC_DIR, "clean_tyre_laps.csv")
    if not os.path.exists(laps_path):
        raise FileNotFoundError(
            f"Missing both {openf1_path} and {laps_path}. Run src/features/openf1_tyre_features.py first."
        )
    laps_df = pd.read_csv(laps_path)
    weather_df = pd.read_csv(os.path.join(RAW_DIR, "weather.csv"), low_memory=False)
    races_df = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)

    dry_df = laps_df[laps_df["compound"].str.upper().isin(DRY_COMPOUNDS)].copy()
    dry_df["compound"] = dry_df["compound"].str.upper()
    dry_df = dry_df[(dry_df["lap"] > 1) & (dry_df["tyre_age"] > 1)].copy()
    if "endLap" in dry_df.columns:
        dry_df = dry_df[dry_df["lap"] < dry_df["endLap"]].copy()
    dry_df["race_progress"] = dry_df["lap"] / dry_df.groupby("raceId")["lap"].transform("max")
    dry_df["fuel_adj_time_s"] = dry_df["lap_time_s"] + (FUEL_CORRECTION_S_PER_LAP * dry_df["lap"])
    early = (
        dry_df[dry_df["tyre_age"] <= 4]
        .groupby(["raceId", "driverId", "stint"])["fuel_adj_time_s"]
        .median()
        .rename("early_base_s")
    )
    dry_df = dry_df.merge(early, on=["raceId", "driverId", "stint"], how="inner")
    dry_df["delta_time_s"] = (dry_df["fuel_adj_time_s"] - dry_df["early_base_s"]).clip(-2.0, 4.0)
    dry_df["tyre_age_sq"] = dry_df["tyre_age"] ** 2
    dry_df["stint_number"] = dry_df["stint"]
    dry_df["stint_lap"] = dry_df["tyre_age"]
    dry_df["tyre_age_at_start"] = 0
    dry_df["is_fresh_tyre"] = 1
    dry_df["age_x_stint"] = dry_df["tyre_age"] * dry_df["stint_number"]
    dry_df["gap_ahead_s"] = 5.0
    dry_df["in_traffic"] = 0
    dry_df["track_temp_delta"] = 0.0
    dry_df = dry_df.merge(weather_df, on="raceId", how="left").merge(
        races_df[["raceId", "date", "round"]], on="raceId", how="left"
    )
    dry_df = dry_df.rename(
        columns={
            "trackTempAvg": "track_temperature",
            "airTempAvg": "air_temperature",
            "humidityAvg": "humidity",
            "windSpeedAvg": "wind_speed",
        }
    )
    return dry_df


def make_tyre_pipeline(avail_num_cols: list[str]) -> Pipeline:
    """Returns the benchmark-winning VotingRegressor ensemble (HistGBR + XGB Huber + RandomForest)."""
    preprocessor = ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), TYRE_CAT_COLS),
            ("num", "passthrough", avail_num_cols),
        ]
    )
    ensemble = VotingRegressor(
        estimators=[
            (
                "hgb",
                HistGradientBoostingRegressor(
                    max_iter=250,
                    max_depth=4,
                    learning_rate=0.03,
                    min_samples_leaf=30,
                    l2_regularization=10.0,
                    random_state=42,
                ),
            ),
            (
                "xgb_huber",
                xgb.XGBRegressor(
                    objective="reg:pseudohubererror",
                    n_estimators=300,
                    max_depth=3,
                    learning_rate=0.03,
                    subsample=0.8,
                    colsample_bytree=0.8,
                    min_child_weight=20,
                    reg_lambda=10.0,
                    random_state=42,
                ),
            ),
            (
                "rf",
                RandomForestRegressor(
                    n_estimators=120,
                    max_depth=12,
                    min_samples_leaf=10,
                    n_jobs=-1,
                    random_state=42,
                ),
            ),
        ]
    )
    return Pipeline([("prep", preprocessor), ("model", ensemble)])


def impute_tyre_features(
    train_df: pd.DataFrame,
    test_df: pd.DataFrame | None = None,
    num_cols: list[str] | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame | None]:
    """Imputes numeric telemetry/weather columns and computes leak-free derived tyre features."""
    train_out = train_df.copy()
    test_out = test_df.copy() if test_df is not None else None

    defaults = {
        "track_temperature": 35.0,
        "air_temperature": 25.0,
        "humidity": 50.0,
        "wind_speed": 2.5,
        "rainfall": 0.0,
        "track_temp_delta": 0.0,
        "gap_ahead_s": 5.0,
        "in_traffic": 0.0,
    }
    base_cols = [c for c in TYRE_NUM_COLS if c not in ("tyre_age_log", "track_temp_anom")]
    for col in base_cols:
        if col in train_out.columns:
            fill_val = float(train_out[col].median()) if train_out[col].notna().any() else defaults.get(col, 0.0)
            train_out[col] = train_out[col].fillna(fill_val)
            if test_out is not None and col in test_out.columns:
                test_out[col] = test_out[col].fillna(fill_val)

    circ_med = train_out.groupby("circuitId")["track_temperature"].median().to_dict()
    global_med = float(train_out["track_temperature"].median())
    for part in (train_out, test_out):
        if part is not None:
            part["tyre_age_log"] = np.log1p(part["tyre_age"])
            part["track_temp_anom"] = part["track_temperature"] - part["circuitId"].map(circ_med).fillna(global_med)

    return train_out, test_out


def fit_degradation_model():
    """Fits the regularized OpenF1 tyre degradation ensemble on the full telemetry dataset."""
    df = load_tyre_training_frame()
    df, _ = impute_tyre_features(df)
    num_cols = [c for c in TYRE_NUM_COLS if c in df.columns]
    feature_cols = TYRE_CAT_COLS + num_cols

    model = make_tyre_pipeline(num_cols)
    model.fit(df[feature_cols], df["delta_time_s"])
    return model, feature_cols, df


def estimate_circuit_pit_loss(circuit_id: int, default_loss: float = 22.0) -> float:
    """Estimates median pit-lane time loss from OpenF1 pit data if cached, else lap_times/pit_stops."""
    manifest = os.path.join(OPENF1_CACHE_DIR, "race_sessions.csv")
    races_path = os.path.join(RAW_DIR, "races.csv")
    if os.path.exists(manifest) and os.path.exists(races_path):
        sess = pd.read_csv(manifest)
        races = pd.read_csv(races_path, low_memory=False)
        target_dates = set(races[races["circuitId"] == circuit_id]["date"].astype(str))
        sess["race_date"] = sess["date_start"].astype(str).str[:10]
        matching_sks = sess[sess["race_date"].isin(target_dates)]["session_key"].tolist()
        lane_vals = []
        for sk in matching_sks:
            pit_p = os.path.join(OPENF1_CACHE_DIR, f"race_{int(sk)}", "pit.csv")
            if os.path.exists(pit_p) and os.path.getsize(pit_p) > 5:
                try:
                    pdf = pd.read_csv(pit_p)
                    col = "lane_duration" if "lane_duration" in pdf.columns else "pit_duration"
                    if col in pdf.columns:
                        valid = pdf[col].dropna()
                        valid = valid[(valid >= 14.0) & (valid <= 38.0)]
                        lane_vals.extend(valid.tolist())
                except pd.errors.EmptyDataError:
                    pass
        if lane_vals:
            return float(round(np.median(lane_vals), 2))

    laps = pd.read_csv(os.path.join(RAW_DIR, "lap_times.csv"), low_memory=False)
    pits = pd.read_csv(os.path.join(RAW_DIR, "pit_stops.csv"), low_memory=False)
    races = pd.read_csv(races_path, low_memory=False)

    circuit_races = races[races["circuitId"] == circuit_id]["raceId"]
    circuit_pits = pits[pits["raceId"].isin(circuit_races)]
    circuit_laps = laps[laps["raceId"].isin(circuit_races)].copy()
    circuit_laps["lap_s"] = circuit_laps["milliseconds"] / 1000.0

    merged = circuit_pits.merge(
        circuit_laps[["raceId", "driverId", "lap", "lap_s"]],
        on=["raceId", "driverId", "lap"],
        how="inner",
    )
    if merged.empty:
        return default_loss

    median_lap = circuit_laps["lap_s"].median()
    pit_lap_extra = (merged["lap_s"] - median_lap).clip(lower=14.0, upper=35.0)
    return float(round(pit_lap_extra.median(), 2)) if not pit_lap_extra.empty else default_loss


def resolve_circuit_weather_context(
    ref_df: pd.DataFrame,
    circuit_id: int,
    track_temp_override: float | None = None,
    rainfall_override: int | None = None,
) -> dict:
    """Resolves typical circuit weather and circuit-relative track temperature anomaly."""
    context_row = ref_df[ref_df["circuitId"] == circuit_id]
    if context_row.empty:
        context_row = ref_df

    circ_med_track = float(context_row["track_temperature"].median()) if "track_temperature" in context_row else 35.0
    track_temp = float(track_temp_override) if track_temp_override is not None else circ_med_track
    return {
        "track_temperature": track_temp,
        "track_temp_anom": track_temp - circ_med_track,
        "air_temperature": float(context_row["air_temperature"].median()) if "air_temperature" in context_row else 25.0,
        "humidity": float(context_row["humidity"].median()) if "humidity" in context_row else 50.0,
        "wind_speed": float(context_row["wind_speed"].median()) if "wind_speed" in context_row else 2.5,
        "rainfall": int(rainfall_override) if rainfall_override is not None else (int(context_row["rainfall"].median()) if "rainfall" in context_row else 0),
    }


def build_stint_feature_frame(
    feature_cols: list[str],
    circuit_id: int,
    compound: str,
    start_lap: int,
    end_lap: int,
    total_laps: int,
    start_tyre_age: int,
    stint_number: int,
    weather_ctx: dict,
    gap_ahead_s: float = 5.0,
) -> pd.DataFrame:
    """Builds a vectorized feature DataFrame for simulating laps [start_lap, end_lap]."""
    if end_lap < start_lap:
        return pd.DataFrame(columns=feature_cols)

    laps = np.arange(start_lap, end_lap + 1, dtype=int)
    steps = laps - start_lap
    tyre_ages = start_tyre_age + steps
    stint_laps = 1 + steps
    safe_total = max(int(total_laps), 1)
    in_traffic = 1 if gap_ahead_s < 1.5 else 0

    df = pd.DataFrame(
        {
            "compound": str(compound).upper(),
            "circuitId": int(circuit_id),
            "tyre_age": tyre_ages,
            "tyre_age_sq": tyre_ages**2,
            "tyre_age_log": np.log1p(tyre_ages),
            "stint_lap": stint_laps,
            "tyre_age_at_start": 0,
            "is_fresh_tyre": 1,
            "age_x_stint": tyre_ages * int(stint_number),
            "stint_number": int(stint_number),
            "race_progress": laps / safe_total,
            "gap_ahead_s": float(gap_ahead_s),
            "in_traffic": in_traffic,
            "track_temperature": weather_ctx["track_temperature"],
            "track_temp_anom": weather_ctx["track_temp_anom"],
            "air_temperature": weather_ctx["air_temperature"],
            "humidity": weather_ctx["humidity"],
            "wind_speed": weather_ctx["wind_speed"],
            "rainfall": weather_ctx["rainfall"],
            "track_temp_delta": 0.0,
        }
    )
    return df[feature_cols]


def evaluate_pit_option(
    model,
    feature_cols,
    ref_df: pd.DataFrame,
    circuit_id: int,
    current_lap: int,
    total_laps: int,
    current_compound: str,
    current_age: int,
    current_stint: int,
    next_compound: str,
    pit_loss_s: float,
    gap_ahead_s: float = 5.0,
    track_temp_override: float | None = None,
    include_compound_offset: bool = False,
) -> dict:
    """Compares staying out until race end vs pitting immediately on current_lap."""
    remaining = max(0, total_laps - current_lap)
    if remaining == 0:
        return {
            "stay_out_delta_s": 0.0,
            "pit_now_delta_s": round(pit_loss_s, 2),
            "net_gain_if_pit_s": round(-pit_loss_s, 2),
            "pit_loss_s": round(pit_loss_s, 2),
            "recommendation": "FINISH",
        }

    weather_ctx = resolve_circuit_weather_context(ref_df, circuit_id, track_temp_override=track_temp_override)
    cur_u = current_compound.upper()
    next_u = next_compound.upper()

    stay_df = build_stint_feature_frame(
        feature_cols, circuit_id, cur_u, current_lap + 1, total_laps, total_laps,
        current_age + 1, current_stint, weather_ctx, gap_ahead_s,
    )
    pit_df = build_stint_feature_frame(
        feature_cols, circuit_id, next_u, current_lap + 1, total_laps, total_laps,
        1, current_stint + 1, weather_ctx, gap_ahead_s,
    )

    stay_pred_s = float(model.predict(stay_df).sum())
    pit_pred_s = float(model.predict(pit_df).sum()) + pit_loss_s

    if include_compound_offset:
        stay_pred_s += remaining * DEFAULT_COMPOUND_OFFSETS.get(cur_u, 0.15)
        pit_pred_s += remaining * DEFAULT_COMPOUND_OFFSETS.get(next_u, 0.15)

    rec = "PIT NOW" if pit_pred_s < stay_pred_s else "STAY OUT"
    return {
        "stay_out_delta_s": round(stay_pred_s, 2),
        "pit_now_delta_s": round(pit_pred_s, 2),
        "net_gain_if_pit_s": round(stay_pred_s - pit_pred_s, 2),
        "pit_loss_s": round(pit_loss_s, 2),
        "recommendation": rec,
    }


def optimize_one_stop_window(
    model,
    feature_cols: list[str],
    ref_df: pd.DataFrame,
    circuit_id: int,
    current_lap: int,
    total_laps: int,
    current_compound: str,
    current_age: int,
    current_stint: int = 1,
    pit_loss_s: float = 22.0,
    gap_ahead_s: float = 5.0,
    track_temp_override: float | None = None,
    include_compound_offset: bool = True,
    candidate_compounds: tuple[str, ...] = DRY_COMPOUNDS,
    window_tolerance_s: float = 0.5,
) -> dict:
    """Finds the optimal 1-stop pit lap and compound across all remaining race laps.

    Precomputes per-lap predictions for the stay-out trajectory and every fresh-stint
    entry lap in a single vectorized pass, then evaluates every (pit_lap, next_compound)
    combination in O(L^2) prefix-sum arithmetic.
    """
    cur_u = current_compound.upper()
    remaining = max(0, total_laps - current_lap)
    if remaining <= 1:
        return {
            "recommendation": "STAY OUT (FINISH)",
            "stay_out_delta_s": 0.0,
            "optimal_pit_lap": None,
            "optimal_next_compound": None,
            "optimal_total_delta_s": 0.0,
            "net_gain_vs_stay_out_s": 0.0,
            "pit_window_start": None,
            "pit_window_end": None,
            "pit_loss_s": round(pit_loss_s, 2),
            "curve_df": pd.DataFrame(),
        }

    weather_ctx = resolve_circuit_weather_context(ref_df, circuit_id, track_temp_override=track_temp_override)
    stay_df = build_stint_feature_frame(
        feature_cols, circuit_id, cur_u, current_lap + 1, total_laps, total_laps,
        current_age + 1, current_stint, weather_ctx, gap_ahead_s,
    )
    stay_lap_preds = model.predict(stay_df)
    if include_compound_offset:
        stay_lap_preds = stay_lap_preds + DEFAULT_COMPOUND_OFFSETS.get(cur_u, 0.15)

    # prefix[k] = sum of stay-out deltas for first k future laps (laps current_lap+1 .. current_lap+k)
    stay_prefix = np.concatenate([[0.0], np.cumsum(stay_lap_preds)])
    stay_out_total = float(stay_prefix[-1])

    # Precompute all candidate new-stint predictions cleanly
    rows = []
    for next_c in candidate_compounds:
        next_u = next_c.upper()
        # F1 dry race rule: on stint 1, must pit onto a different compound to be legal
        is_legal = (current_stint >= 2) or (next_u != cur_u)

        # Build matrix of all possible pit_lap in [current_lap, total_laps - 1]
        pit_frames = []
        meta = []
        for pit_lap in range(current_lap, total_laps):
            laps_before_pit = pit_lap - current_lap
            stint_len = total_laps - pit_lap
            f = build_stint_feature_frame(
                feature_cols, circuit_id, next_u, pit_lap + 1, total_laps, total_laps,
                1, current_stint + 1, weather_ctx, gap_ahead_s,
            )
            f["_pit_lap"] = pit_lap
            f["_before_delta"] = float(stay_prefix[laps_before_pit])
            pit_frames.append(f)
            meta.append((pit_lap, stint_len, float(stay_prefix[laps_before_pit])))

        batch_df = pd.concat(pit_frames, ignore_index=True)
        batch_preds = model.predict(batch_df[feature_cols])
        if include_compound_offset:
            batch_preds = batch_preds + DEFAULT_COMPOUND_OFFSETS.get(next_u, 0.15)
        batch_df["_pred"] = batch_preds

        after_sums = batch_df.groupby("_pit_lap")["_pred"].sum().to_dict()
        for pit_lap, stint_len, before_delta in meta:
            total_delta = before_delta + float(after_sums[pit_lap]) + pit_loss_s
            rows.append(
                {
                    "pit_lap": int(pit_lap),
                    "next_compound": next_u,
                    "is_legal_switch": bool(is_legal),
                    "stint2_laps": int(stint_len),
                    "total_delta_s": round(total_delta, 2),
                    "gain_vs_stay_out_s": round(stay_out_total - total_delta, 2),
                }
            )

    curve_df = pd.DataFrame(rows)
    legal_df = curve_df[curve_df["is_legal_switch"]] if curve_df["is_legal_switch"].any() else curve_df
    best_idx = legal_df["total_delta_s"].idxmin()
    best = legal_df.loc[best_idx]

    opt_comp = str(best["next_compound"])
    opt_lap = int(best["pit_lap"])
    opt_total = float(best["total_delta_s"])
    net_gain = round(stay_out_total - opt_total, 2)

    same_comp_win = legal_df[
        (legal_df["next_compound"] == opt_comp)
        & (legal_df["total_delta_s"] <= opt_total + window_tolerance_s)
    ]
    win_start = int(same_comp_win["pit_lap"].min())
    win_end = int(same_comp_win["pit_lap"].max())

    if net_gain <= 0 and current_stint >= 2:
        rec = "STAY OUT"
    elif opt_lap <= current_lap + 1:
        rec = f"PIT NOW -> {opt_comp}"
    else:
        rec = f"EXTEND TO LAP {opt_lap} (WINDOW {win_start}-{win_end}) -> {opt_comp}"

    return {
        "recommendation": rec,
        "stay_out_delta_s": round(stay_out_total, 2),
        "optimal_pit_lap": opt_lap,
        "optimal_next_compound": opt_comp,
        "optimal_total_delta_s": round(opt_total, 2),
        "net_gain_vs_stay_out_s": net_gain,
        "pit_window_start": win_start,
        "pit_window_end": win_end,
        "pit_loss_s": round(pit_loss_s, 2),
        "curve_df": curve_df.sort_values(["total_delta_s", "pit_lap"]).reset_index(drop=True),
    }


def optimize_two_stop_plans(
    model,
    feature_cols: list[str],
    ref_df: pd.DataFrame,
    circuit_id: int,
    current_lap: int,
    total_laps: int,
    current_compound: str,
    current_age: int,
    current_stint: int = 1,
    pit_loss_s: float = 22.0,
    gap_ahead_s: float = 5.0,
    track_temp_override: float | None = None,
    include_compound_offset: bool = True,
    min_stint_laps: int = 6,
    lap_step: int = 2,
) -> pd.DataFrame:
    """Searches 2-stop strategies (pit1_lap, comp1, pit2_lap, comp2) over remaining laps."""
    cur_u = current_compound.upper()
    if (total_laps - current_lap) < (2 * min_stint_laps + 2):
        return pd.DataFrame()

    weather_ctx = resolve_circuit_weather_context(ref_df, circuit_id, track_temp_override=track_temp_override)
    stay_df = build_stint_feature_frame(
        feature_cols, circuit_id, cur_u, current_lap + 1, total_laps, total_laps,
        current_age + 1, current_stint, weather_ctx, gap_ahead_s,
    )
    stay_preds = model.predict(stay_df)
    if include_compound_offset:
        stay_preds = stay_preds + DEFAULT_COMPOUND_OFFSETS.get(cur_u, 0.15)
    stay_prefix = np.concatenate([[0.0], np.cumsum(stay_preds)])

    # Precompute segment totals for stint +1 and stint +2 across candidate lap spans
    seg_cache: dict[tuple[str, int, int, int], float] = {}
    frames = []
    keys = []
    pit1_candidates = list(range(current_lap, total_laps - 2 * min_stint_laps + 1, lap_step))

    for comp in DRY_COMPOUNDS:
        offset = DEFAULT_COMPOUND_OFFSETS.get(comp, 0.15) if include_compound_offset else 0.0
        # Middle stint (stint_number = current_stint + 1)
        for p1 in pit1_candidates:
            for p2 in range(p1 + min_stint_laps, total_laps - min_stint_laps + 1, lap_step):
                f = build_stint_feature_frame(
                    feature_cols, circuit_id, comp, p1 + 1, p2, total_laps, 1,
                    current_stint + 1, weather_ctx, gap_ahead_s,
                )
                k = (comp, p1 + 1, p2, current_stint + 1)
                f["_k_idx"] = len(keys)
                keys.append((k, offset))
                frames.append(f)
        # Final stint (stint_number = current_stint + 2)
        p2_candidates = sorted({p2 for p1 in pit1_candidates for p2 in range(p1 + min_stint_laps, total_laps - min_stint_laps + 1, lap_step)})
        for p2 in p2_candidates:
            f = build_stint_feature_frame(
                feature_cols, circuit_id, comp, p2 + 1, total_laps, total_laps, 1,
                current_stint + 2, weather_ctx, gap_ahead_s,
            )
            k = (comp, p2 + 1, total_laps, current_stint + 2)
            f["_k_idx"] = len(keys)
            keys.append((k, offset))
            frames.append(f)

    if not frames:
        return pd.DataFrame()

    all_df = pd.concat(frames, ignore_index=True)
    all_df["_pred"] = model.predict(all_df[feature_cols])
    grp_sums = all_df.groupby("_k_idx")["_pred"].sum().to_dict()
    grp_cnts = all_df.groupby("_k_idx")["_pred"].count().to_dict()
    for idx, (k, offset) in enumerate(keys):
        seg_cache[k] = float(grp_sums[idx]) + offset * int(grp_cnts[idx])

    plans = []
    for p1 in pit1_candidates:
        before_d = float(stay_prefix[p1 - current_lap])
        for p2 in range(p1 + min_stint_laps, total_laps - min_stint_laps + 1, lap_step):
            for c1 in DRY_COMPOUNDS:
                mid_d = seg_cache[(c1, p1 + 1, p2, current_stint + 1)]
                for c2 in DRY_COMPOUNDS:
                    used = {cur_u, c1, c2}
                    if current_stint == 1 and len(used) < 2:
                        continue
                    end_d = seg_cache[(c2, p2 + 1, total_laps, current_stint + 2)]
                    total_d = before_d + mid_d + end_d + (2.0 * pit_loss_s)
                    plans.append(
                        {
                            "plan": f"{cur_u} -> (L{p1}) {c1} -> (L{p2}) {c2}",
                            "pit1_lap": int(p1),
                            "comp1": c1,
                            "pit2_lap": int(p2),
                            "comp2": c2,
                            "total_delta_s": round(total_d, 2),
                        }
                    )

    return pd.DataFrame(plans).sort_values("total_delta_s").reset_index(drop=True)


def compare_strategy_scenarios(
    model,
    feature_cols: list[str],
    ref_df: pd.DataFrame,
    circuit_id: int,
    current_lap: int,
    total_laps: int,
    current_compound: str,
    current_age: int,
    current_stint: int = 1,
    pit_loss_s: float = 22.0,
) -> pd.DataFrame:
    """Evaluates how the optimal 1-stop recommendation shifts under traffic & temperature regimes."""
    base_ctx = resolve_circuit_weather_context(ref_df, circuit_id)
    base_temp = base_ctx["track_temperature"]

    scenarios = [
        ("Clean Air | Normal Temp", 5.0, base_temp),
        ("In Traffic (<1.5s) | Normal Temp", 0.9, base_temp),
        ("Clean Air | Hot Track (+6C)", 5.0, base_temp + 6.0),
        ("Clean Air | Cool Track (-6C)", 5.0, max(12.0, base_temp - 6.0)),
    ]
    out = []
    for label, gap, temp in scenarios:
        res = optimize_one_stop_window(
            model=model,
            feature_cols=feature_cols,
            ref_df=ref_df,
            circuit_id=circuit_id,
            current_lap=current_lap,
            total_laps=total_laps,
            current_compound=current_compound,
            current_age=current_age,
            current_stint=current_stint,
            pit_loss_s=pit_loss_s,
            gap_ahead_s=gap,
            track_temp_override=temp,
        )
        out.append(
            {
                "scenario": label,
                "track_temp_c": round(temp, 1),
                "optimal_pit_lap": res["optimal_pit_lap"],
                "next_compound": res["optimal_next_compound"],
                "net_gain_vs_stay_out_s": res["net_gain_vs_stay_out_s"],
                "recommendation": res["recommendation"],
            }
        )
    return pd.DataFrame(out)
