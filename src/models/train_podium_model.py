import os
import pandas as pd
import numpy as np
from sklearn.metrics import classification_report, roc_auc_score, log_loss
import xgboost as xgb

DATA_PATH = os.path.join("data", "processed", "pre_race_podium.csv")

if not os.path.exists(DATA_PATH):
    raise FileNotFoundError(f"Missing {DATA_PATH}. Run pre_race_features.py first.")

df = pd.read_csv(DATA_PATH)

# Filter out entries without a valid starting grid position (e.g., pitlane starts / DQ)
df = df[df["grid"] > 0].copy()

# Fill missing values with neutral pre-race defaults
# 1. Missing quali defaults to grid spot
df["quali_position"] = df["quali_position"].fillna(df["grid"])
# 2. Missing standings (first race of season/career) default to back of grid
df["prev_driver_standing"] = df["prev_driver_standing"].fillna(22.0)
# 3. Missing rolling finish average defaults to midfield/back of pack
df["driver_avg_finish_last5"] = df["driver_avg_finish_last5"].fillna(15.0)

feature_cols = [
    "grid",
    "quali_position",
    "prev_driver_points",
    "prev_driver_standing",
    "prev_driver_wins",
    "driver_avg_finish_last5",
]

# Strict Chronological Train/Val/Test Split
# Train: Historical up to 2022
# Validation: 2023-2024 (tuning / early stopping)
# Test: 2025-2026 (unseen evaluation)
train_mask = df["year"] <= 2022
val_mask = (df["year"] >= 2023) & (df["year"] <= 2024)
test_mask = df["year"] >= 2025

X_train, y_train = df.loc[train_mask, feature_cols], df.loc[train_mask, "is_podium"]
X_val, y_val = df.loc[val_mask, feature_cols], df.loc[val_mask, "is_podium"]
X_test, y_test = df.loc[test_mask, feature_cols], df.loc[test_mask, "is_podium"]

print(f"Train samples (<= 2022):  {len(X_train):>6,} | Podiums: {y_train.sum():>4,}")
print(f"Val samples (2023-2024):  {len(X_val):>6,} | Podiums: {y_val.sum():>4,}")
print(f"Test samples (2025-2026): {len(X_test):>6,} | Podiums: {y_test.sum():>4,}")

# Adjust for class imbalance (podium is top 3 out of ~20 starters, ~15% positive rate)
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

# Train with validation monitoring
model.fit(
    X_train,
    y_train,
    eval_set=[(X_val, y_val)],
    verbose=False
)

# Predict probabilities on unseen 2025-2026 seasons
preds_proba = model.predict_proba(X_test)[:, 1]
preds_binary = (preds_proba >= 0.5).astype(int)

print("\n" + "="*45)
print("     TEST EVALUATION (2025-2026 SEASONS)")
print("="*45)
print(f"ROC-AUC Score: {roc_auc_score(y_test, preds_proba):.4f}")
print(f"Log Loss:      {log_loss(y_test, preds_proba):.4f}")

print("\nClassification Report:")
print(classification_report(y_test, preds_binary, target_names=["No Podium (0)", "Podium (1)"]))

# Feature Importance Ranking
importance = pd.Series(model.feature_importances_, index=feature_cols).sort_values(ascending=False)
print("Feature Importances:")
for feat, imp in importance.items():
    print(f"  {feat:<25} : {imp:.4f}")