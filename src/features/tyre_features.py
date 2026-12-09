import os
import pandas as pd

CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
OUT_DIR = os.path.join("data", "processed")


def build_clean_tyre_laps(raw_dir: str = RAW_DIR, out_dir: str = OUT_DIR) -> pd.DataFrame:
    """Joins lap_times with tire_stints and filters SC/VSC and outlier laps."""
    print("Loading lap times and tire stints...")
    laps = pd.read_csv(os.path.join(raw_dir, "lap_times.csv"), low_memory=False)
    stints = pd.read_csv(os.path.join(raw_dir, "tire_stints.csv"), low_memory=False)
    races = pd.read_csv(os.path.join(raw_dir, "races.csv"), low_memory=False)

    recent_race_ids = stints["raceId"].unique()
    laps_recent = laps[laps["raceId"].isin(recent_race_ids)].merge(
        races[["raceId", "circuitId", "year"]], on="raceId", how="inner"
    )

    tyre_df = laps_recent.merge(stints, on=["raceId", "driverId"], how="inner")
    tyre_df = tyre_df[
        (tyre_df["lap"] >= tyre_df["startLap"]) & (tyre_df["lap"] <= tyre_df["endLap"])
    ].copy()

    tyre_df["tyre_age"] = tyre_df["lap"] - tyre_df["startLap"] + 1
    tyre_df["lap_time_s"] = tyre_df["milliseconds"] / 1000.0

    # Filter Safety Car / VSC laps (entire field slowed down on a lap) and severe outliers
    tyre_df["race_med"] = tyre_df.groupby("raceId")["lap_time_s"].transform("median")
    tyre_df["lap_med"] = tyre_df.groupby(["raceId", "lap"])["lap_time_s"].transform("median")

    clean_mask = (
        (tyre_df["lap_med"] <= tyre_df["race_med"] * 1.045)
        & (tyre_df["lap_med"] >= tyre_df["race_med"] * 0.92)
        & (tyre_df["lap_time_s"] >= tyre_df["race_med"] * 0.92)
        & (tyre_df["lap_time_s"] <= tyre_df["race_med"] * 1.06)
    )
    clean_tyre_df = tyre_df[clean_mask].drop(columns=["race_med", "lap_med"]).reset_index(drop=True)

    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "clean_tyre_laps.csv")
    clean_tyre_df.to_csv(out_file, index=False)
    print(f"Tyre feature dataset created: {len(clean_tyre_df):,} clean laps saved to {out_file}")
    return clean_tyre_df


if __name__ == "__main__":
    df = build_clean_tyre_laps()
    print("\nSample records:")
    print(df[["raceId", "driverId", "lap", "compound", "tyre_age", "lap_time_s"]].head().to_string(index=False))
