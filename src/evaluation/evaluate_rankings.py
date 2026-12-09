import os
import pandas as pd
import numpy as np
import xgboost as xgb

DATA_PATH = os.path.join("data", "processed", "pre_race_podium.csv")
df = pd.read_csv(DATA_PATH)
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

train_mask = df["year"] <= 2022
val_mask = (df["year"] >= 2023) & (df["year"] <= 2024)
test_mask = df["year"] >= 2025

X_train, y_train = df.loc[train_mask, feature_cols], df.loc[train_mask, "is_podium"]
X_val, y_val = df.loc[val_mask, feature_cols], df.loc[val_mask, "is_podium"]
test_df = df.loc[test_mask].copy()

scale_pos_weight = (len(y_train) - y_train.sum()) / y_train.sum()

model = xgb.XGBClassifier(
    n_estimators=200,
    max_depth=4,
    learning_rate=0.03,
    subsample=0.8,
    colsample_bytree=0.8,
    scale_pos_weight=scale_pos_weight,
    eval_metric="logloss",
    random_state=42
)
model.fit(X_train, y_train, eval_set=[(X_val, y_val)], verbose=False)

# Get continuous podium probabilities
test_df["pred_prob"] = model.predict_proba(test_df[feature_cols])[:, 1]

# Per-race ranking evaluation: Select top 3 highest probabilities per race
exact_3_of_3 = 0
at_least_2_of_3 = 0
total_races = test_df["raceId"].nunique()

print("Evaluating per-race top-3 predictions across 2025-2026...")
for race_id, group in test_df.groupby("raceId"):
    top_3_preds = group.sort_values(by="pred_prob", ascending=False).head(3)
    correct_podiums = top_3_preds["is_podium"].sum()
    
    if correct_podiums == 3:
        exact_3_of_3 += 1
    if correct_podiums >= 2:
        at_least_2_of_3 += 1

print(f"\nTotal Test Races: {total_races}")
print(f"Races with at least 2/3 correct podium finishers: {at_least_2_of_3}/{total_races} ({at_least_2_of_3/total_races*100:.1f}%)")
print(f"Races with exact 3/3 correct podium finishers:     {exact_3_of_3}/{total_races} ({exact_3_of_3/total_races*100:.1f}%)")
