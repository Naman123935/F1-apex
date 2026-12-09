import os
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
import xgboost as xgb

RAW_DIR = os.path.join("data", "raw", "output")
PROC_DIR = os.path.join("data", "processed")


def chronological_70_plus_split(df: pd.DataFrame, min_train_ratio: float = 0.70):
    """Splits a DataFrame chronologically by race order so the training set
    contains at least `min_train_ratio` (default 70%) of total rows without
    splitting a single race across train and test."""
    races = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)[
        ["raceId", "date", "round"]
    ].drop_duplicates()

    ordered_races = (
        df[["raceId"]]
        .drop_duplicates()
        .merge(races, on="raceId", how="left")
        .sort_values(["date", "round", "raceId"])
        .reset_index(drop=True)
    )

    total_rows = len(df)
    cum_rows = 0
    split_race_idx = len(ordered_races) - 1

    for idx, r_id in enumerate(ordered_races["raceId"]):
        count_r = int((df["raceId"] == r_id).sum())
        cum_rows += count_r
        if (cum_rows / total_rows) >= min_train_ratio and idx < len(ordered_races) - 1:
            split_race_idx = idx
            break

    train_race_ids = set(ordered_races.iloc[: split_race_idx + 1]["raceId"])
    test_race_ids = set(ordered_races.iloc[split_race_idx + 1 :]["raceId"])

    train_df = df[df["raceId"].isin(train_race_ids)].copy()
    test_df = df[df["raceId"].isin(test_race_ids)].copy()
    return train_df, test_df


def evaluate_podium_train_vs_test():
    path = os.path.join(PROC_DIR, "pre_race_podium.csv")
    if not os.path.exists(path):
        raise FileNotFoundError(f"Missing {path}. Run src/features/pre_race_features.py first.")

    df = pd.read_csv(path)
    df = df[df["grid"] > 0].copy()

    train_df, test_df = chronological_70_plus_split(df, min_train_ratio=0.70)
    actual_train_pct = (len(train_df) / len(df)) * 100

    train_d_stand = float(train_df["prev_driver_standing"].median())
    train_c_stand = float(train_df["prev_constructor_standing"].median())

    for part in (train_df, test_df):
        part["quali_position"] = part["quali_position"].fillna(part["grid"])
        if "grid_penalty_delta" in part.columns:
            part["grid_penalty_delta"] = part["grid_penalty_delta"].fillna(0.0)
        part["prev_driver_standing"] = part["prev_driver_standing"].fillna(train_d_stand)
        part["prev_constructor_standing"] = part["prev_constructor_standing"].fillna(train_c_stand)
        part["driver_avg_finish_last5"] = part["driver_avg_finish_last5"].fillna(15.0)
        part["constructor_avg_finish_last5"] = part["constructor_avg_finish_last5"].fillna(14.0)
        if "driver_circuit_avg_finish" in part.columns:
            part["driver_circuit_avg_finish"] = part["driver_circuit_avg_finish"].fillna(part["driver_avg_finish_last5"])
        if "constructor_circuit_avg_finish" in part.columns:
            part["constructor_circuit_avg_finish"] = part["constructor_circuit_avg_finish"].fillna(part["constructor_avg_finish_last5"])

    train_df = train_df.sort_values(by="raceId").reset_index(drop=True)
    test_df = test_df.sort_values(by="raceId").reset_index(drop=True)

    feature_cols = [
        c for c in [
            "grid",
            "quali_position",
            "grid_penalty_delta",
            "prev_driver_points",
            "prev_driver_standing",
            "prev_driver_wins",
            "driver_avg_finish_last5",
            "prev_constructor_points",
            "prev_constructor_standing",
            "prev_constructor_wins",
            "constructor_avg_finish_last5",
            "driver_circuit_avg_finish",
            "constructor_circuit_avg_finish",
        ] if c in train_df.columns
    ]

    train_groups = train_df.groupby("raceId", sort=False).size().to_numpy()
    test_groups = test_df.groupby("raceId", sort=False).size().to_numpy()

    X_train = train_df[feature_cols]
    y_train = train_df["relevance_score"]
    X_test = test_df[feature_cols]
    y_test = test_df["relevance_score"]

    ranker = xgb.XGBRanker(
        objective="rank:ndcg",
        eval_metric="ndcg@3",
        n_estimators=300,
        learning_rate=0.025,
        max_depth=4,
        min_child_weight=3,
        gamma=0.1,
        subsample=0.85,
        colsample_bytree=0.8,
        random_state=42,
    )
    ranker.fit(X_train, y_train, group=train_groups, verbose=False)

    train_df["pred_score"] = ranker.predict(X_train)
    test_df["pred_score"] = ranker.predict(X_test)

    def calc_podium_metrics(split_df):
        exact_3, at_least_2 = 0, 0
        r_groups = split_df.groupby("raceId")
        n_races = len(r_groups)
        for _, grp in r_groups:
            top_3 = grp.sort_values("pred_score", ascending=False).head(3)
            hits = int(top_3["is_podium"].sum())
            if hits == 3:
                exact_3 += 1
            if hits >= 2:
                at_least_2 += 1
        return at_least_2, exact_3, n_races

    tr_at2, tr_ex3, tr_races = calc_podium_metrics(train_df)
    te_at2, te_ex3, te_races = calc_podium_metrics(test_df)

    print("=" * 66)
    print("1. PODIUM RANKER (XGBRanker) — TRAIN VS TEST COMPARISON")
    print("=" * 66)
    print(f"Data Split:         Train: {len(train_df):,} rows ({actual_train_pct:.2f}% in {tr_races} races) | Test: {len(test_df):,} rows ({100-actual_train_pct:.2f}% in {te_races} races)")
    print(f"Train >= 2/3 Top-3: {tr_at2}/{tr_races} ({(tr_at2/tr_races)*100:.2f}%)")
    print(f"Test  >= 2/3 Top-3: {te_at2}/{te_races} ({(te_at2/te_races)*100:.2f}%)")
    print(f"Train Exact 3/3:    {tr_ex3}/{tr_races} ({(tr_ex3/tr_races)*100:.2f}%)")
    print(f"Test  Exact 3/3:    {te_ex3}/{te_races} ({(te_ex3/te_races)*100:.2f}%)")


def evaluate_tyre_train_vs_test():
    laps_path = os.path.join(PROC_DIR, "clean_tyre_laps.csv")
    if not os.path.exists(laps_path):
        print("\n[SKIP] clean_tyre_laps.csv not found.")
        return

    laps_df = pd.read_csv(laps_path)
    weather_df = pd.read_csv(os.path.join(RAW_DIR, "weather.csv"), low_memory=False)
    races_df = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)

    dry_df = laps_df[laps_df["compound"].str.upper().isin(["SOFT", "MEDIUM", "HARD"])].copy()
    dry_df["compound"] = dry_df["compound"].str.upper()

    dry_df = dry_df[dry_df["lap"] > 1].copy()
    stint_max_lap = dry_df.groupby(["raceId", "driverId", "stint"])["lap"].transform("max")
    dry_df = dry_df[(dry_df["tyre_age"] > 1) & (dry_df["lap"] < stint_max_lap)].copy()

    race_max_laps = dry_df.groupby("raceId")["lap"].transform("max")
    dry_df["race_progress"] = dry_df["lap"] / race_max_laps

    dry_df["fuel_adj_time_s"] = dry_df["lap_time_s"] + (0.035 * dry_df["lap"])
    stint_min = dry_df.groupby(["raceId", "driverId", "stint"])["fuel_adj_time_s"].transform("min")
    dry_df["delta_time_s"] = dry_df["fuel_adj_time_s"] - stint_min
    dry_df = dry_df[dry_df["delta_time_s"] <= 3.5].copy()

    dry_df["tyre_age_sq"] = dry_df["tyre_age"] ** 2
    dry_df["age_x_stint"] = dry_df["tyre_age"] * dry_df["stint"]

    weather_cols = ["raceId", "trackTempAvg", "airTempAvg", "humidityAvg", "rainfall"]
    avail_weather = [c for c in weather_cols if c in weather_df.columns]
    df = dry_df.merge(weather_df[avail_weather], on="raceId", how="left")
    df = df.merge(races_df[["raceId", "date", "round"]], on="raceId", how="left")

    train_df, test_df = chronological_70_plus_split(df, min_train_ratio=0.70)
    actual_train_pct = (len(train_df) / len(df)) * 100

    for col, fallback in [("trackTempAvg", 35.0), ("airTempAvg", 25.0), ("humidityAvg", 50.0)]:
        if col in df.columns:
            fill_val = float(train_df[col].median()) if train_df[col].notna().any() else fallback
            train_df[col] = train_df[col].fillna(fill_val)
            test_df[col] = test_df[col].fillna(fill_val)
    if "rainfall" in df.columns:
        train_df["rainfall"] = train_df["rainfall"].fillna(0)
        test_df["rainfall"] = test_df["rainfall"].fillna(0)

    cat_cols = ["compound", "circuitId"]
    num_cols = [
        c for c in [
            "tyre_age",
            "tyre_age_sq",
            "age_x_stint",
            "stint",
            "race_progress",
            "trackTempAvg",
            "airTempAvg",
            "humidityAvg",
            "rainfall",
        ] if c in df.columns
    ]
    feature_cols = cat_cols + num_cols

    preprocessor = ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore"), cat_cols),
            ("num", "passthrough", num_cols),
        ]
    )

    pipe = Pipeline([
        ("prep", preprocessor),
        ("model", xgb.XGBRegressor(
            n_estimators=250,
            max_depth=4,
            learning_rate=0.03,
            subsample=0.8,
            colsample_bytree=0.8,
            random_state=42,
        )),
    ])
    pipe.fit(train_df[feature_cols], train_df["delta_time_s"])

    tr_preds = pipe.predict(train_df[feature_cols])
    te_preds = pipe.predict(test_df[feature_cols])

    tr_mae = mean_absolute_error(train_df["delta_time_s"], tr_preds)
    tr_rmse = root_mean_squared_error(train_df["delta_time_s"], tr_preds)

    te_mae = mean_absolute_error(test_df["delta_time_s"], te_preds)
    te_rmse = root_mean_squared_error(test_df["delta_time_s"], te_preds)

    print("\n" + "=" * 66)
    print("2. TYRE DEGRADATION MODEL — TRAIN VS TEST COMPARISON")
    print("=" * 66)
    print(f"Data Split:         Train: {len(train_df):,} laps ({actual_train_pct:.2f}%) | Test: {len(test_df):,} laps ({100-actual_train_pct:.2f}%)")
    print(f"Train MAE:          {tr_mae:.3f} s/lap")
    print(f"Test  MAE:          {te_mae:.3f} s/lap")
    print(f"Train RMSE:         {tr_rmse:.3f} s/lap")
    print(f"Test  RMSE:         {te_rmse:.3f} s/lap")
    print("=" * 66)


if __name__ == "__main__":
    evaluate_podium_train_vs_test()
    evaluate_tyre_train_vs_test()