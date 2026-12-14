import os
import joblib
import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import VotingRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import HuberRegressor, Ridge
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

PROC_DIR = os.path.join("data", "processed")
MODEL_DIR = "models"

SECTOR_CAT_COLS = ["circuitId", "constructorId"]
SECTOR_NUM_COLS = [
    "s1_gap_pct",
    "s2_gap_pct",
    "s3_gap_pct",
    "theo_gap_pct",
    "execution_gap_s",
    "i1_speed_diff",
    "i2_speed_diff",
    "st_speed_diff",
    "s1_fast_share",
    "s2_fast_share",
    "s3_fast_share",
]
SECTOR_FEATURES = SECTOR_CAT_COLS + SECTOR_NUM_COLS


def build_quali_to_race_pairs(profiles_path: str = os.path.join(PROC_DIR, "sector_profiles.csv")) -> pd.DataFrame:
    """Pairs Saturday Qualifying sector profiles with Sunday clean-air race pace."""
    df = pd.read_csv(profiles_path)
    q = df[df["session_type"] == "Qualifying"].copy()
    r = df[df["session_type"] == "Race"].copy()

    pair = q.merge(
        r[["meeting_key", "driver_number", "median_pace_gap_pct", "clean_laps"]],
        on=["meeting_key", "driver_number"],
        how="inner",
        suffixes=("", "_race"),
    ).rename(columns={"median_pace_gap_pct_race": "target_race_pace_gap_pct", "clean_laps_race": "race_clean_laps"})

    pair = pair[
        (pair["clean_laps"] >= 2)
        & (pair["race_clean_laps"] >= 10)
        & (pair["target_race_pace_gap_pct"] <= 6.0)
        & (pair["theo_gap_pct"] <= 6.0)
    ].reset_index(drop=True)
    return pair


def make_sector_pipeline() -> Pipeline:
    """Returns the benchmark-winning linear ensemble (Ridge + HuberRegressor)."""
    prep = ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), SECTOR_CAT_COLS),
            (
                "num",
                Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]),
                SECTOR_NUM_COLS,
            ),
        ]
    )
    ens = VotingRegressor(
        estimators=[
            ("ridge", Ridge(alpha=25.0)),
            ("huber", HuberRegressor(alpha=10.0, max_iter=500)),
        ]
    )
    return Pipeline([("prep", prep), ("model", ens)])


def train_and_evaluate():
    pair = build_quali_to_race_pairs()
    train_df = pair[pair["year"] < 2026].copy()
    test_df = pair[pair["year"] == 2026].copy()

    dummy = DummyRegressor(strategy="mean").fit(train_df[SECTOR_FEATURES], train_df["target_race_pace_gap_pct"])
    model = make_sector_pipeline()
    model.fit(train_df[SECTOR_FEATURES], train_df["target_race_pace_gap_pct"])

    p_dum = dummy.predict(test_df[SECTOR_FEATURES])
    p_mod = model.predict(test_df[SECTOR_FEATURES])
    y_te = test_df["target_race_pace_gap_pct"]

    # Per-race Spearman rank correlation of predicted vs actual race pace order
    test_df["pred_pace"] = p_mod
    race_rhos = []
    for _, grp in test_df.groupby("meeting_key"):
        if len(grp) >= 5:
            rho, _ = spearmanr(grp["pred_pace"], grp["target_race_pace_gap_pct"])
            if not np.isnan(rho):
                race_rhos.append(rho)

    print("=" * 68)
    print("   SECTOR-TO-RACE PACE MODEL (TRAIN 2024-2025 -> TEST 2026 OOS)")
    print("=" * 68)
    print(f"Train pairs (2024-2025): {len(train_df):,} | Test pairs (2026): {len(test_df):,}")
    for lbl, p in [("Dummy Mean", p_dum), ("Ridge+Huber", p_mod)]:
        err = np.abs(y_te - p)
        print(
            f"  {lbl:<12} | MAE: {mean_absolute_error(y_te, p):.3f}% | RMSE: {root_mean_squared_error(y_te, p):.3f}% | "
            f"R^2: {r2_score(y_te, p):.4f} | <=0.5%: {(err <= 0.5).mean() * 100:.2f}% | <=1.0%: {(err <= 1.0).mean() * 100:.2f}%"
        )
    print(f"  Mean Per-Race Pace Rank Correlation (Spearman): {np.mean(race_rhos):.4f}")

    # Refit on full 2024-2026 dataset for production artifact
    full_model = make_sector_pipeline()
    full_model.fit(pair[SECTOR_FEATURES], pair["target_race_pace_gap_pct"])
    bg_enc_mean = full_model.named_steps["prep"].transform(pair[SECTOR_FEATURES]).mean(axis=0)

    os.makedirs(os.path.join(MODEL_DIR, "sector_model"), exist_ok=True)
    out_path = os.path.join(MODEL_DIR, "sector_model", "sector_pace_model.joblib")
    joblib.dump(
        {
            "model": full_model,
            "features": SECTOR_FEATURES,
            "bg_enc_mean": bg_enc_mean,
            "train_rows": len(pair),
        },
        out_path,
    )
    print(f"\nSaved sector pace model to {out_path}")


if __name__ == "__main__":
    train_and_evaluate()

