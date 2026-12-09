import os
import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from src.strategy.pit_strategy import (
    TYRE_CAT_COLS,
    TYRE_NUM_COLS,
    impute_tyre_features,
    load_tyre_training_frame,
    make_tyre_pipeline,
)

MODEL_DIR = "models"


def train_and_evaluate():
    print("Loading OpenF1 telemetry-enriched tyre dataset...")
    df = load_tyre_training_frame()

    # Train strictly on 2023-2025, evaluate out-of-sample on unseen 2026
    train_df = df[df["year"] < 2026].copy()
    test_df = df[df["year"] == 2026].copy()
    train_df, test_df = impute_tyre_features(train_df, test_df)

    num_cols = [c for c in TYRE_NUM_COLS if c in train_df.columns]
    feature_cols = TYRE_CAT_COLS + num_cols

    prep = ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore"), TYRE_CAT_COLS),
            ("num", "passthrough", num_cols),
        ]
    )
    dummy = DummyRegressor(strategy="mean")
    ridge = Pipeline([("prep", prep), ("model", Ridge(alpha=10.0))])
    xgb_model = make_tyre_pipeline(num_cols)

    dummy.fit(train_df[feature_cols], train_df["delta_time_s"])
    ridge.fit(train_df[feature_cols], train_df["delta_time_s"])
    xgb_model.fit(train_df[feature_cols], train_df["delta_time_s"])

    test_df["pred_dummy"] = dummy.predict(test_df[feature_cols])
    test_df["pred_ridge"] = ridge.predict(test_df[feature_cols])
    test_df["pred_xgb"] = xgb_model.predict(test_df[feature_cols])

    y_test = test_df["delta_time_s"]
    print("\n" + "=" * 70)
    print("   OPENF1 TYRE MODEL WALK-FORWARD (TRAIN 2023-2025 -> TEST 2026)")
    print("=" * 70)
    print(f"Train laps (2023-2025): {len(train_df):,} | Test laps (2026): {len(test_df):,}")
    for label, col in [("Dummy Mean", "pred_dummy"), ("Ridge", "pred_ridge"), ("XGBoost", "pred_xgb")]:
        err = np.abs(y_test - test_df[col])
        mae = mean_absolute_error(y_test, test_df[col])
        rmse = root_mean_squared_error(y_test, test_df[col])
        r2 = r2_score(y_test, test_df[col])
        print(
            f"  {label:<11} | MAE: {mae:.3f}s | RMSE: {rmse:.3f}s | R^2: {r2:.4f} | "
            f"<=1.0s: {(err <= 1.0).mean() * 100:.2f}% | <=1.5s: {(err <= 1.5).mean() * 100:.2f}%"
        )

    print("\n2026 OOS Breakdown by Compound (XGBoost):")
    for comp, grp in test_df.groupby("compound"):
        print(
            f"  {comp:<6} ({len(grp):5d} laps) | MAE: {mean_absolute_error(grp['delta_time_s'], grp['pred_xgb']):.3f}s | "
            f"R^2: {r2_score(grp['delta_time_s'], grp['pred_xgb']):.4f}"
        )

    grp_cols = [c for c in ["session_key", "raceId", "driver_number", "driverId", "stint_number", "stint"] if c in test_df.columns]
    # Use clean grouping keys depending on OpenF1 vs legacy source
    stint_keys = ["session_key", "driver_number", "stint_number"] if "session_key" in test_df.columns else ["raceId", "driverId", "stint"]
    stint_agg = (
        test_df.groupby(stint_keys)
        .agg(
            laps=("delta_time_s", "count"),
            actual=("delta_time_s", "sum"),
            pred_dummy=("pred_dummy", "sum"),
            pred_ridge=("pred_ridge", "sum"),
            pred_xgb=("pred_xgb", "sum"),
        )
        .reset_index()
    )
    stint_agg = stint_agg[stint_agg["laps"] >= 5]
    print(f"\nStint-Level Total Delta (>=5 clean laps/stint, n={len(stint_agg):,} stints):")
    for label, col in [("Dummy Mean", "pred_dummy"), ("Ridge", "pred_ridge"), ("XGBoost", "pred_xgb")]:
        print(
            f"  {label:<11} | Stint MAE: {mean_absolute_error(stint_agg['actual'], stint_agg[col]):.2f}s | "
            f"R^2: {r2_score(stint_agg['actual'], stint_agg[col]):.4f}"
        )

    # Refit on full 2023-2026 dataset for production artifact
    full_df, _ = impute_tyre_features(df, num_cols=num_cols)
    full_model = make_tyre_pipeline(num_cols)
    full_model.fit(full_df[feature_cols], full_df["delta_time_s"])

    os.makedirs(os.path.join(MODEL_DIR, "tyre_model"), exist_ok=True)
    out_path = os.path.join(MODEL_DIR, "tyre_model", "degradation_xgb.joblib")
    joblib.dump({"model": full_model, "features": feature_cols, "ref_df": full_df}, out_path)
    print(f"\nSaved OpenF1-enriched tyre model to {out_path}")


if __name__ == "__main__":
    train_and_evaluate()
