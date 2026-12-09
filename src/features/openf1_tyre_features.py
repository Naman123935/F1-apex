import os
import numpy as np
import pandas as pd

CACHE_DIR = os.path.join("data", "raw", "openf1_cache")
CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
OUT_PATH = os.path.join("data", "processed", "openf1_tyre_laps.csv")
FUEL_CORRECTION_S_PER_LAP = 0.065


def _build_circuit_map(sessions: pd.DataFrame) -> dict[int, int]:
    """Maps OpenF1 circuit_key -> Ergast circuitId using race dates."""
    races_path = os.path.join(RAW_DIR, "races.csv")
    if not os.path.exists(races_path):
        return {}
    races = pd.read_csv(races_path, low_memory=False)[["date", "circuitId"]].drop_duplicates()
    sess = sessions[["circuit_key", "date_start"]].copy()
    sess["race_date"] = sess["date_start"].astype(str).str[:10]
    joined = sess.merge(races, left_on="race_date", right_on="date", how="inner")
    ck_map = (
        joined.groupby("circuit_key")["circuitId"]
        .agg(lambda s: int(s.mode().iloc[0]))
        .to_dict()
    )
    return ck_map


def _safe_read_csv(path: str) -> pd.DataFrame:
    if not os.path.exists(path) or os.path.getsize(path) <= 5:
        return pd.DataFrame()
    try:
        return pd.read_csv(path)
    except pd.errors.EmptyDataError:
        return pd.DataFrame()


def _extract_disrupted_laps(rc_df: pd.DataFrame) -> set[int]:
    """Identifies lap numbers affected by Safety Car, VSC, Red Flag, or Yellow Flags."""
    if rc_df.empty or "lap_number" not in rc_df.columns:
        return set()

    bad = set()
    for _, row in rc_df.iterrows():
        lap_num = row.get("lap_number")
        if pd.isna(lap_num):
            continue
        cat = str(row.get("category", "")).upper()
        flag = str(row.get("flag", "")).upper()
        msg = str(row.get("message", "")).upper()

        is_sc_vsc = (
            "SAFETYCAR" in cat
            or "VSC" in cat
            or "SAFETY CAR" in msg
            or "VIRTUAL SAFETY CAR" in msg
            or flag in ("RED", "YELLOW", "DOUBLE YELLOW")
        )
        if is_sc_vsc:
            l_int = int(lap_num)
            bad.add(l_int)
            # Also exclude the restart lap immediately following SC/VSC/Red
            if "SAFETY" in cat or "SAFETY" in msg or flag == "RED":
                bad.add(l_int + 1)
    return bad


def build_openf1_tyre_dataset(cache_dir: str = CACHE_DIR, out_path: str = OUT_PATH) -> pd.DataFrame:
    """Combines cached OpenF1 laps, stints, race_control, and weather into clean stint-level rows."""
    manifest_path = os.path.join(cache_dir, "race_sessions.csv")
    if not os.path.exists(manifest_path):
        raise FileNotFoundError(f"Missing {manifest_path}. Run src/data/fetch_openf1.py first.")

    sessions = pd.read_csv(manifest_path)
    ck_to_cid = _build_circuit_map(sessions)
    all_rows = []

    for _, s_row in sessions.iterrows():
        sk = int(s_row["session_key"])
        sess_dir = os.path.join(cache_dir, f"race_{sk}")
        laps_df = _safe_read_csv(os.path.join(sess_dir, "laps.csv"))
        stints_df = _safe_read_csv(os.path.join(sess_dir, "stints.csv"))
        if laps_df.empty or stints_df.empty:
            continue

        weather_df = _safe_read_csv(os.path.join(sess_dir, "weather.csv"))
        rc_df = _safe_read_csv(os.path.join(sess_dir, "race_control.csv"))

        # Clean lap durations, sectors, and speed-trap outliers before joining
        laps_df = laps_df.dropna(subset=["lap_duration", "date_start", "lap_number", "driver_number"]).copy()
        laps_df = laps_df[laps_df["lap_duration"].between(40.0, 300.0)].copy()
        if laps_df.empty:
            continue
        for scol in ("duration_sector_1", "duration_sector_2", "duration_sector_3"):
            if scol in laps_df.columns:
                laps_df[scol] = pd.to_numeric(laps_df[scol], errors="coerce").where(lambda s: s.between(5.0, 200.0))
        if "st_speed" in laps_df.columns:
            laps_df["st_speed"] = pd.to_numeric(laps_df["st_speed"], errors="coerce").where(lambda s: s.between(100.0, 390.0))

        laps_df["dt_start"] = pd.to_datetime(laps_df["date_start"], format="ISO8601", utc=True, errors="coerce")
        laps_df = laps_df.dropna(subset=["dt_start"]).copy()
        laps_df["dt_end"] = laps_df["dt_start"] + pd.to_timedelta(laps_df["lap_duration"], unit="s")

        # Compute exact gap to the car crossing the line right ahead (dirty-air / traffic indicator)
        laps_df = laps_df.sort_values("dt_end").reset_index(drop=True)
        laps_df["gap_ahead_s"] = laps_df["dt_end"].diff().dt.total_seconds().clip(lower=0.0, upper=30.0).fillna(15.0)
        laps_df["in_traffic"] = (laps_df["gap_ahead_s"] < 1.5).astype(int)

        # Scrub weather sensor dropouts (e.g. track_temperature == 0.0) before timestamp alignment
        if not weather_df.empty and "date" in weather_df.columns:
            weather_df["dt_weather"] = pd.to_datetime(weather_df["date"], format="ISO8601", utc=True, errors="coerce")
            if "track_temperature" in weather_df.columns:
                weather_df["track_temperature"] = pd.to_numeric(weather_df["track_temperature"], errors="coerce").where(lambda s: s.between(5.0, 75.0))
            if "air_temperature" in weather_df.columns:
                weather_df["air_temperature"] = pd.to_numeric(weather_df["air_temperature"], errors="coerce").where(lambda s: s.between(0.0, 55.0))
            if "humidity" in weather_df.columns:
                weather_df["humidity"] = pd.to_numeric(weather_df["humidity"], errors="coerce").where(lambda s: s.between(1.0, 100.0))
            if "wind_speed" in weather_df.columns:
                weather_df["wind_speed"] = pd.to_numeric(weather_df["wind_speed"], errors="coerce").where(lambda s: s.between(0.0, 150.0))
            if "rainfall" in weather_df.columns:
                weather_df["rainfall"] = pd.to_numeric(weather_df["rainfall"], errors="coerce").fillna(0).clip(0, 1).astype(int)

            # Forward/backward fill valid weather readings within session before asof merge
            for wcol in ("track_temperature", "air_temperature", "humidity", "wind_speed"):
                if wcol in weather_df.columns:
                    weather_df[wcol] = weather_df[wcol].ffill().bfill()

            weather_df = weather_df.dropna(subset=["dt_weather"]).sort_values("dt_weather")
            laps_df = laps_df.sort_values("dt_start")
            w_cols = [c for c in ["dt_weather", "track_temperature", "air_temperature", "humidity", "wind_speed", "rainfall"] if c in weather_df.columns]
            laps_df = pd.merge_asof(
                laps_df,
                weather_df[w_cols],
                left_on="dt_start",
                right_on="dt_weather",
                direction="nearest",
            )
        else:
            laps_df["track_temperature"] = np.nan
            laps_df["air_temperature"] = np.nan
            laps_df["humidity"] = np.nan
            laps_df["wind_speed"] = np.nan
            laps_df["rainfall"] = 0

        # Track temp drift from start of race (only from valid non-zero readings)
        if laps_df["track_temperature"].notna().any():
            start_temp = float(laps_df["track_temperature"].dropna().iloc[0])
            laps_df["track_temp_delta"] = (laps_df["track_temperature"] - start_temp).clip(-15.0, 15.0)
        else:
            laps_df["track_temp_delta"] = 0.0

        # Join stints for compound, stint number, and true tyre_age_at_start
        merged = laps_df.merge(
            stints_df[["driver_number", "stint_number", "lap_start", "lap_end", "compound", "tyre_age_at_start"]],
            on="driver_number",
            how="inner",
        )
        merged = merged[
            (merged["lap_number"] >= merged["lap_start"]) & (merged["lap_number"] <= merged["lap_end"])
        ].copy()
        if merged.empty:
            continue

        merged["compound"] = merged["compound"].astype(str).str.upper()
        merged = merged[merged["compound"].isin(["SOFT", "MEDIUM", "HARD"])].copy()
        if merged.empty:
            continue

        merged["tyre_age_at_start"] = merged["tyre_age_at_start"].fillna(0).astype(int)
        merged["is_fresh_tyre"] = (merged["tyre_age_at_start"] == 0).astype(int)
        merged["stint_lap"] = (merged["lap_number"] - merged["lap_start"] + 1).astype(int)
        merged["tyre_age"] = (merged["lap_number"] - merged["lap_start"] + merged["tyre_age_at_start"] + 1).astype(int)

        # Exclude Lap 1, pit-out laps, pit-in laps, and Race-Control SC/VSC/Yellow laps
        bad_laps = _extract_disrupted_laps(rc_df)
        is_pit_out = merged["is_pit_out_lap"].fillna(False).astype(bool) if "is_pit_out_lap" in merged.columns else False

        race_med = float(merged["lap_duration"].median())
        clean = merged[
            (~merged["lap_number"].isin(bad_laps))
            & (~is_pit_out)
            & (merged["lap_number"] > 1)
            & (merged["stint_lap"] > 1)
            & (merged["lap_number"] < merged["lap_end"])
            & (merged["lap_duration"] >= race_med * 0.90)
            & (merged["lap_duration"] <= race_med * 1.07)
        ].copy()
        if clean.empty:
            continue

        # Fuel-burn equalization & unbiased early-stint baseline
        max_lap = max(float(merged["lap_number"].max()), 1.0)
        clean["race_progress"] = clean["lap_number"] / max_lap
        clean["fuel_adj_s"] = clean["lap_duration"] + (FUEL_CORRECTION_S_PER_LAP * clean["lap_number"])

        early = (
            clean[clean["stint_lap"] <= 4]
            .groupby(["driver_number", "stint_number"])["fuel_adj_s"]
            .median()
            .rename("early_base_s")
        )
        clean = clean.merge(early, on=["driver_number", "stint_number"], how="inner")
        clean["delta_time_s"] = (clean["fuel_adj_s"] - clean["early_base_s"]).clip(-2.0, 4.0)

        clean["tyre_age_sq"] = clean["tyre_age"] ** 2
        clean["age_x_stint"] = clean["tyre_age"] * clean["stint_number"]
        clean["year"] = int(s_row["year"])
        ck = int(s_row["circuit_key"])
        clean["circuit_key"] = ck
        clean["circuitId"] = ck_to_cid.get(ck, -ck)
        clean["circuit_short_name"] = str(s_row.get("circuit_short_name", ""))
        clean["session_key"] = sk
        clean["date_start"] = str(s_row.get("date_start", ""))

        keep_cols = [
            "session_key",
            "year",
            "date_start",
            "circuit_key",
            "circuitId",
            "circuit_short_name",
            "driver_number",
            "lap_number",
            "stint_number",
            "stint_lap",
            "compound",
            "tyre_age_at_start",
            "is_fresh_tyre",
            "tyre_age",
            "tyre_age_sq",
            "age_x_stint",
            "race_progress",
            "gap_ahead_s",
            "in_traffic",
            "track_temperature",
            "air_temperature",
            "humidity",
            "wind_speed",
            "rainfall",
            "track_temp_delta",
            "lap_duration",
            "duration_sector_1",
            "duration_sector_2",
            "duration_sector_3",
            "st_speed",
            "delta_time_s",
        ]
        avail_cols = [c for c in keep_cols if c in clean.columns]
        all_rows.append(clean[avail_cols])

    if not all_rows:
        raise RuntimeError("No clean OpenF1 tyre rows were built.")

    final_df = pd.concat(all_rows, ignore_index=True)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    final_df.to_csv(out_path, index=False)
    print(
        f"Built OpenF1 telemetry tyre dataset: {len(final_df):,} clean green-flag laps "
        f"across {final_df['session_key'].nunique()} races ({final_df['year'].min()}-{final_df['year'].max()}) -> {out_path}"
    )
    return final_df


if __name__ == "__main__":
    build_openf1_tyre_dataset()

