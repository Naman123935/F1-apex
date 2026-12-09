import os
import joblib
import pandas as pd
import xgboost as xgb
from src.strategy.pit_strategy import fit_degradation_model

PROC_DIR = os.path.join("data", "processed")
MODEL_DIR = "models"
os.makedirs(os.path.join(MODEL_DIR, "race_model"), exist_ok=True)
os.makedirs(os.path.join(MODEL_DIR, "tyre_model"), exist_ok=True)

# 1. Train & save pre-race podium model
df = pd.read_csv(os.path.join(PROC_DIR, "pre_race_podium.csv"))
df = df[df["grid"] > 0].copy()
df["quali_position"] = df["quali_position"].fillna(df["grid"])
df["prev_driver_standing"] = df["prev_driver_standing"].fillna(22.0)
df["driver_avg_finish_last5"] = df["driver_avg_finish_last5"].fillna(15.0)

feature_cols = [
    "grid",
    "quali_position",
    "prev_driver_points",
    "prev_driver_standing",
    "prev_driver_wins",
    "driver_avg_finish_last5",
]

train_df = df[df["year"] <= 2024]
X_train, y_train = train_df[feature_cols], train_df["is_podium"]
scale_pos_weight = (len(y_train) - y_train.sum()) / y_train.sum()

podium_model = xgb.XGBClassifier(
    n_estimators=200,
    max_depth=4,
    learning_rate=0.03,
    subsample=0.8,
    colsample_bytree=0.8,
    scale_pos_weight=scale_pos_weight,
    eval_metric="logloss",
    random_state=42,
)
podium_model.fit(X_train, y_train)

joblib.dump(
    {"model": podium_model, "features": feature_cols},
    os.path.join(MODEL_DIR, "race_model", "podium_xgb.joblib"),
)

# 2. Fit & save tyre degradation model
tyre_model, tyre_features, ref_df = fit_degradation_model()
joblib.dump(
    {"model": tyre_model, "features": tyre_features, "ref_df": ref_df},
    os.path.join(MODEL_DIR, "tyre_model", "degradation_xgb.joblib"),
)

print("Saved models/race_model/podium_xgb.joblib")
print("Saved models/tyre_model/degradation_xgb.joblib")
