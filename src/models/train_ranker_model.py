import os
import joblib
import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import ndcg_score
import xgboost as xgb

PROC_DIR = os.path.join("data", "processed")
MODEL_DIR = "models"
MIN_TRAIN_YEAR = 2010

FEATURE_COLS = [
    "grid",
    "inv_grid",
    "quali_position",
    "inv_quali",
    "grid_penalty_delta",
    "quali_gap_pole_pct",
    "driver_points_share",
    "prev_driver_standing",
    "driver_avg_finish_last5",
    "driver_podium_rate_last10",
    "constructor_points_share",
    "prev_constructor_standing",
    "constructor_avg_finish_last5",
    "constructor_podium_rate_last10",
]


def impute_pre_race_features(df: pd.DataFrame, train_ref: pd.DataFrame | None = None) -> pd.DataFrame:
    """Applies consistent pre-race imputations using training medians when provided."""
    out = df.copy()
    ref = train_ref if train_ref is not None else out

    d_stand_med = float(ref["prev_driver_standing"].median()) if ref["prev_driver_standing"].notna().any() else 12.0
    c_stand_med = float(ref["prev_constructor_standing"].median()) if ref["prev_constructor_standing"].notna().any() else 6.0
    q_gap_med = float(ref["quali_gap_pole_pct"].median()) if ref["quali_gap_pole_pct"].notna().any() else 2.0

    out["quali_position"] = out["quali_position"].fillna(out["grid"])
    out["grid_penalty_delta"] = out["grid_penalty_delta"].fillna(0.0)
    out["inv_grid"] = out["inv_grid"].fillna(1.0 / np.maximum(out["grid"], 1))
    out["inv_quali"] = out["inv_quali"].fillna(1.0 / np.maximum(out["quali_position"], 1))
    out["quali_gap_pole_pct"] = out["quali_gap_pole_pct"].fillna(q_gap_med)

    out["driver_points_share"] = out["driver_points_share"].fillna(0.0)
    out["constructor_points_share"] = out["constructor_points_share"].fillna(0.0)
    out["prev_driver_standing"] = out["prev_driver_standing"].fillna(d_stand_med)
    out["prev_constructor_standing"] = out["prev_constructor_standing"].fillna(c_stand_med)
    out["driver_avg_finish_last5"] = out["driver_avg_finish_last5"].fillna(15.0)
    out["constructor_avg_finish_last5"] = out["constructor_avg_finish_last5"].fillna(14.0)
    out["driver_podium_rate_last10"] = out["driver_podium_rate_last10"].fillna(0.0)
    out["constructor_podium_rate_last10"] = out["constructor_podium_rate_last10"].fillna(0.0)
    return out


def make_podium_regressor() -> xgb.XGBRegressor:
    return xgb.XGBRegressor(
        n_estimators=200,
        max_depth=3,
        learning_rate=0.025,
        subsample=0.8,
        colsample_bytree=0.8,
        min_child_weight=10,
        reg_lambda=5.0,
        random_state=42,
    )


def evaluate_ranking_metrics(df_eval: pd.DataFrame, score_col: str) -> dict:
    n_races, at_least_2, exact_3, p1_hits = 0, 0, 0, 0
    ndcgs, spearmans = [], []

    for _, grp in df_eval.groupby("raceId"):
        if len(grp) < 4 or grp["is_podium"].sum() == 0:
            continue
        n_races += 1
        ranked = grp.sort_values(score_col, ascending=False)
        hits = int(ranked.head(3)["is_podium"].sum())
        if hits >= 2:
            at_least_2 += 1
        if hits == 3:
            exact_3 += 1
        if int(ranked.iloc[0]["relevance_score"]) == 3:
            p1_hits += 1
        ndcgs.append(ndcg_score([grp["relevance_score"].values], [grp[score_col].values], k=3))
        rho, _ = spearmanr(grp[score_col].values, grp["relevance_score"].values)
        if not np.isnan(rho):
            spearmans.append(rho)

    return {
        "races": n_races,
        "at_least_2_pct": (at_least_2 / n_races) * 100.0,
        "exact_3_pct": (exact_3 / n_races) * 100.0,
        "p1_pct": (p1_hits / n_races) * 100.0,
        "ndcg3": float(np.mean(ndcgs)),
        "spearman": float(np.mean(spearmans)),
    }


def train_and_evaluate():
    df = pd.read_csv(os.path.join(PROC_DIR, "pre_race_podium.csv"))
    df = df[df["grid"] > 0].copy()

    folds = [
        ("2018-2019", 2017, 2018, 2019),
        ("2020-2021", 2019, 2020, 2021),
        ("2022-2023", 2021, 2022, 2023),
        ("2024", 2023, 2024, 2024),
        ("2025", 2024, 2025, 2025),
        ("2026", 2025, 2026, 2026),
    ]

    oos_frames = []
    for _, tr_end, te_start, te_end in folds:
        tr_raw = df[(df["year"] >= MIN_TRAIN_YEAR) & (df["year"] <= tr_end)]
        te_raw = df[(df["year"] >= te_start) & (df["year"] <= te_end)]
        tr = impute_pre_race_features(tr_raw).sort_values("raceId").reset_index(drop=True)
        te = impute_pre_race_features(te_raw, train_ref=tr).sort_values("raceId").reset_index(drop=True)

        model = make_podium_regressor()
        model.fit(tr[FEATURE_COLS], -tr["positionOrder"], verbose=False)

        te["pred_score"] = model.predict(te[FEATURE_COLS])
        te["grid_score"] = -te["grid"]
        oos_frames.append(te)

    oos = pd.concat(oos_frames, ignore_index=True)
    m_model = evaluate_ranking_metrics(oos, "pred_score")
    m_grid = evaluate_ranking_metrics(oos, "grid_score")

    print("=" * 68)
    print(f"   WALK-FORWARD RACE MODEL EVALUATION (2018-2026, {m_model['races']} RACES)")
    print("=" * 68)
    print(
        f"Upgraded XGBReg (train>={MIN_TRAIN_YEAR}): "
        f">=2/3={m_model['at_least_2_pct']:.2f}% | 3/3={m_model['exact_3_pct']:.2f}% | "
        f"P1={m_model['p1_pct']:.2f}% | NDCG@3={m_model['ndcg3']:.4f} | Spearman={m_model['spearman']:.4f}"
    )
    print(
        f"Starting Grid Baseline:        "
        f">=2/3={m_grid['at_least_2_pct']:.2f}% | 3/3={m_grid['exact_3_pct']:.2f}% | "
        f"P1={m_grid['p1_pct']:.2f}% | NDCG@3={m_grid['ndcg3']:.4f} | Spearman={m_grid['spearman']:.4f}"
    )

    # Fit production artifact on modern-era dataset (year >= 2010)
    full_modern = impute_pre_race_features(df[df["year"] >= MIN_TRAIN_YEAR]).sort_values("raceId").reset_index(drop=True)
    final_model = make_podium_regressor()
    final_model.fit(full_modern[FEATURE_COLS], -full_modern["positionOrder"], verbose=False)

    importance = pd.Series(final_model.feature_importances_, index=FEATURE_COLS).sort_values(ascending=False)
    print("\nFeature Importance:")
    for feat, imp in importance.items():
        print(f"  {feat:<30} {imp * 100:.2f}%")

    os.makedirs(os.path.join(MODEL_DIR, "race_model"), exist_ok=True)
    out_path = os.path.join(MODEL_DIR, "race_model", "podium_xgb.joblib")
    joblib.dump(
        {"model": final_model, "features": FEATURE_COLS, "model_type": "expected_finish_xgb"},
        out_path,
    )
    print(f"\nSaved upgraded race model to {out_path}")


if __name__ == "__main__":
    train_and_evaluate()
