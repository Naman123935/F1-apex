import os
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
import xgboost as xgb

RAW_DIR = os.path.join("data", "raw", "output")
PROC_DIR = os.path.join("data", "processed")

laps_df = pd.read_csv(os.path.join(PROC_DIR, "clean_tyre_laps.csv"))
weather_df = pd.read_csv(os.path.join(RAW_DIR, "weather.csv"), low_memory=False)
races_df = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)

dry_df = laps_df[laps_df["compound"].str.upper().isin(["SOFT", "MEDIUM", "HARD"])].copy()
dry_df["compound"] = dry_df["compound"].str.upper()

# Total laps per race for normalized race progress
race_max_laps = dry_df.groupby("raceId")["lap"].transform("max")
dry_df["race_progress"] = dry_df["lap"] / race_max_laps

# Fuel-adjusted lap time and stint baseline delta
dry_df["fuel_adj_time_s"] = dry_df["lap_time_s"] + (0.035 * dry_df["lap"])
stint_min = dry_df.groupby(["raceId", "driverId", "stint"])["fuel_adj_time_s"].transform("min")
dry_df["delta_time_s"] = dry_df["fuel_adj_time_s"] - stint_min
dry_df = dry_df[dry_df["delta_time_s"] <= 3.5].copy()

# Merge weather and chronological order
weather_cols = ["raceId", "trackTempAvg", "airTempAvg", "humidityAvg", "rainfall"]
avail_weather = [c for c in weather_cols if c in weather_df.columns]
df = dry_df.merge(weather_df[avail_weather], on="raceId", how="left")
df = df.merge(races_df[["raceId", "date", "round"]], on="raceId", how="left")

# Fill missing weather values with column medians
for col in ["trackTempAvg", "airTempAvg", "humidityAvg"]:
    if col in df.columns:
        df[col] = df[col].fillna(df[col].median())
if "rainfall" in df.columns:
    df["rainfall"] = df["rainfall"].fillna(0)

# Chronological split: earlier races for train, latest races for test
ordered_races = df[["raceId", "date", "round"]].drop_duplicates().sort_values(["date", "round", "raceId"])
split_idx = int(len(ordered_races) * 0.8)
train_races = set(ordered_races.iloc[:split_idx]["raceId"])
test_races = set(ordered_races.iloc[split_idx:]["raceId"])

cat_cols = ["compound", "circuitId"]
num_cols = [c for c in ["tyre_age", "stint", "race_progress", "trackTempAvg", "airTempAvg", "humidityAvg", "rainfall"] if c in df.columns]
feature_cols = cat_cols + num_cols

train_df = df[df["raceId"].isin(train_races)]
test_df = df[df["raceId"].isin(test_races)]

X_train, y_train = train_df[feature_cols], train_df["delta_time_s"]
X_test, y_test = test_df[feature_cols], test_df["delta_time_s"]

preprocessor = ColumnTransformer(
    transformers=[
        ("cat", OneHotEncoder(handle_unknown="ignore"), cat_cols),
        ("num", "passthrough", num_cols),
    ]
)

ridge_pipe = Pipeline([
    ("prep", preprocessor),
    ("model", Ridge(alpha=10.0)),
])
ridge_pipe.fit(X_train, y_train)
ridge_preds = ridge_pipe.predict(X_test)

xgb_pipe = Pipeline([
    ("prep", preprocessor),
    ("model", xgb.XGBRegressor(
        n_estimators=200,
        max_depth=4,
        learning_rate=0.04,
        subsample=0.8,
        colsample_bytree=0.8,
        random_state=42,
    )),
])
xgb_pipe.fit(X_train, y_train)
xgb_preds = xgb_pipe.predict(X_test)

print(f"Train laps: {len(X_train):,} | Test laps: {len(X_test):,}")
print(f"Ridge Test MAE:  {mean_absolute_error(y_test, ridge_preds):.3f}s | RMSE: {root_mean_squared_error(y_test, ridge_preds):.3f}s")
print(f"XGB   Test MAE:  {mean_absolute_error(y_test, xgb_preds):.3f}s | RMSE: {root_mean_squared_error(y_test, xgb_preds):.3f}s")

if root_mean_squared_error(y_test, xgb_preds) >= root_mean_squared_error(y_test, ridge_preds):
    print("[PIVOT NOTE]: XGBoost did not beat Ridge on RMSE; keep Ridge or tune depth/features.")
    