import os
import numpy as np
import pandas as pd


def _parse_quali_time(val) -> float:
    """Converts qualifying lap time strings (e.g. '1:25.187') to seconds."""
    if pd.isna(val) or str(val).strip() in ("", "\\N"):
        return np.nan
    text = str(val).strip()
    try:
        if ":" in text:
            mins, secs = text.split(":", 1)
            return float(mins) * 60.0 + float(secs)
        return float(text)
    except ValueError:
        return np.nan


def build_pre_race_dataset(
    raw_dir: str = os.path.join("data", "processed", "cleaned"),
) -> pd.DataFrame:
    """Builds a strictly leak-free pre-race feature table from cleaned canonical tables."""
    if not os.path.exists(raw_dir):
        raw_dir = os.path.join("data", "raw", "output")
    print(f"Loading canonical tables from {raw_dir}...")
    races = pd.read_csv(os.path.join(raw_dir, "races.csv"), low_memory=False)
    results = pd.read_csv(os.path.join(raw_dir, "results.csv"), low_memory=False)
    qualifying = pd.read_csv(os.path.join(raw_dir, "qualifying.csv"), low_memory=False)
    driver_standings = pd.read_csv(os.path.join(raw_dir, "driver_standings.csv"), low_memory=False)
    constructor_standings = pd.read_csv(os.path.join(raw_dir, "constructor_standings.csv"), low_memory=False)

    races_sorted = races[["raceId", "year", "round", "circuitId", "date"]].sort_values(
        by=["date", "round", "raceId"]
    ).copy()

    # 1. Qualifying position & raw pace gap to pole (%)
    quali_clean = qualifying[["raceId", "driverId", "position", "q1", "q2", "q3"]].copy()
    for q_col in ("q1", "q2", "q3"):
        quali_clean[f"{q_col}_s"] = quali_clean[q_col].apply(_parse_quali_time)
    quali_clean["best_quali_s"] = quali_clean[["q1_s", "q2_s", "q3_s"]].min(axis=1)
    pole_time = quali_clean.groupby("raceId")["best_quali_s"].transform("min")
    quali_clean["quali_gap_pole_pct"] = ((quali_clean["best_quali_s"] - pole_time) / pole_time) * 100.0
    quali_clean = quali_clean[["raceId", "driverId", "position", "quali_gap_pole_pct"]].rename(
        columns={"position": "quali_position"}
    )

    # 2. Driver Standings (Strict t-1 Shift)
    ds = driver_standings[["raceId", "driverId", "points", "position", "wins"]].copy()
    ds = ds.merge(races_sorted[["raceId", "date", "round"]], on="raceId", how="inner")
    ds = ds.sort_values(by=["driverId", "date", "round", "raceId"])
    ds["prev_driver_points"] = ds.groupby("driverId")["points"].shift(1).fillna(0.0)
    ds["prev_driver_standing"] = ds.groupby("driverId")["position"].shift(1)
    ds["prev_driver_wins"] = ds.groupby("driverId")["wins"].shift(1).fillna(0)

    # 3. Constructor Standings (Strict t-1 Shift)
    cs = constructor_standings[["raceId", "constructorId", "points", "position", "wins"]].copy()
    cs = cs.merge(races_sorted[["raceId", "date", "round"]], on="raceId", how="inner")
    cs = cs.sort_values(by=["constructorId", "date", "round", "raceId"])
    cs["prev_constructor_points"] = cs.groupby("constructorId")["points"].shift(1).fillna(0.0)
    cs["prev_constructor_standing"] = cs.groupby("constructorId")["position"].shift(1)
    cs["prev_constructor_wins"] = cs.groupby("constructorId")["wins"].shift(1).fillna(0)

    # 4. Merge Base Table
    df = results[["raceId", "driverId", "constructorId", "grid", "positionOrder"]].merge(
        races_sorted, on="raceId", how="inner"
    )
    df = df.merge(quali_clean, on=["raceId", "driverId"], how="left")
    df = df.merge(
        ds[["raceId", "driverId", "prev_driver_points", "prev_driver_standing", "prev_driver_wins"]],
        on=["raceId", "driverId"],
        how="left",
    )
    df = df.merge(
        cs[["raceId", "constructorId", "prev_constructor_points", "prev_constructor_standing", "prev_constructor_wins"]],
        on=["raceId", "constructorId"],
        how="left",
    )

    df = df.sort_values(by=["date", "round", "raceId", "grid"]).reset_index(drop=True)

    # 5. Relative Session & Era-Normalized Features
    df["quali_position"] = df["quali_position"].fillna(df["grid"])
    df["grid_penalty_delta"] = df["quali_position"] - df["grid"]
    df["inv_grid"] = 1.0 / np.maximum(df["grid"], 1)
    df["inv_quali"] = 1.0 / np.maximum(df["quali_position"], 1)

    max_d_pts = df.groupby("raceId")["prev_driver_points"].transform("max").replace(0, np.nan)
    df["driver_points_share"] = (df["prev_driver_points"] / max_d_pts).fillna(0.0)
    max_c_pts = df.groupby("raceId")["prev_constructor_points"].transform("max").replace(0, np.nan)
    df["constructor_points_share"] = (df["prev_constructor_points"] / max_c_pts).fillna(0.0)

    df["is_podium"] = (df["positionOrder"] <= 3).astype(int)

    # 6. Historical Rolling Form (Strict t-1 Shift)
    df["driver_avg_finish_last5"] = (
        df.groupby("driverId")["positionOrder"]
        .transform(lambda s: s.shift(1).rolling(window=5, min_periods=1).mean())
    )
    df["driver_podium_rate_last10"] = (
        df.groupby("driverId")["is_podium"]
        .transform(lambda s: s.shift(1).rolling(window=10, min_periods=1).mean())
    )
    df["constructor_avg_finish_last5"] = (
        df.groupby("constructorId")["positionOrder"]
        .transform(lambda s: s.shift(1).rolling(window=10, min_periods=1).mean())
    )
    df["constructor_podium_rate_last10"] = (
        df.groupby("constructorId")["is_podium"]
        .transform(lambda s: s.shift(1).rolling(window=10, min_periods=1).mean())
    )

    # 7. Circuit Track-Specific Form (Shifted)
    df["driver_circuit_avg_finish"] = (
        df.groupby(["driverId", "circuitId"])["positionOrder"]
        .transform(lambda s: s.shift(1).expanding().mean())
    )
    df["constructor_circuit_avg_finish"] = (
        df.groupby(["constructorId", "circuitId"])["positionOrder"]
        .transform(lambda s: s.shift(1).expanding().mean())
    )

    # 8. Graded Relevance Scores for NDCG Ranking
    df["relevance_score"] = np.where(
        df["positionOrder"] == 1,
        3,
        np.where(df["positionOrder"].isin([2, 3]), 2, np.where(df["positionOrder"] <= 10, 1, 0)),
    )

    feature_cols = [
        "raceId",
        "driverId",
        "constructorId",
        "circuitId",
        "year",
        "round",
        "grid",
        "inv_grid",
        "quali_position",
        "inv_quali",
        "grid_penalty_delta",
        "quali_gap_pole_pct",
        "prev_driver_points",
        "driver_points_share",
        "prev_driver_standing",
        "prev_driver_wins",
        "driver_avg_finish_last5",
        "driver_podium_rate_last10",
        "prev_constructor_points",
        "constructor_points_share",
        "prev_constructor_standing",
        "prev_constructor_wins",
        "constructor_avg_finish_last5",
        "constructor_podium_rate_last10",
        "driver_circuit_avg_finish",
        "constructor_circuit_avg_finish",
        "positionOrder",
        "relevance_score",
        "is_podium",
    ]
    return df[feature_cols]


if __name__ == "__main__":
    out_path = os.path.join("data", "processed", "pre_race_podium.csv")
    dataset = build_pre_race_dataset()
    dataset.to_csv(out_path, index=False)
    print(f"Generated enhanced dataset: {len(dataset):,} rows saved to {out_path}")
