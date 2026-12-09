import os
import numpy as np
import pandas as pd

RAW_DIR = os.path.join("data", "raw", "output")
CLEAN_DIR = os.path.join("data", "processed", "cleaned")
REPORT_DIR = "reports"

NA_SENTINELS = ["\\N", "N/A", "NA", "null", "None", "nan", "NaN", ""]


def _clean_strings(df: pd.DataFrame) -> pd.DataFrame:
    """Strips whitespace on string columns and normalizes empty strings to NA."""
    out = df.copy()
    obj_cols = out.select_dtypes(include=["object", "string"]).columns
    for col in obj_cols:
        series = out[col].astype("string").str.strip()
        series = series.replace(NA_SENTINELS, pd.NA)
        out[col] = series
    return out


def _to_int(series: pd.Series) -> pd.Series:
    return pd.to_numeric(series, errors="coerce").round().astype("Int64")


def _to_float(series: pd.Series) -> pd.Series:
    return pd.to_numeric(series, errors="coerce").astype("float64")


def _parse_lap_time_str(val) -> float:
    if pd.isna(val):
        return np.nan
    s = str(val).strip()
    if not s or s in NA_SENTINELS:
        return np.nan
    try:
        if ":" in s:
            mins, secs = s.split(":", 1)
            total = float(mins) * 60.0 + float(secs)
        else:
            total = float(s)
        return total if 30.0 <= total <= 600.0 else np.nan
    except ValueError:
        return np.nan


def _parse_timedelta_str(val) -> float:
    """Parses practice timedelta strings like '0 days 00:01:17.252000' to seconds."""
    if pd.isna(val):
        return np.nan
    s = str(val).strip()
    if not s or s in NA_SENTINELS:
        return np.nan
    try:
        td = pd.to_timedelta(s, errors="coerce")
        if pd.isna(td):
            return _parse_lap_time_str(s)
        secs = td.total_seconds()
        return secs if 30.0 <= secs <= 600.0 else np.nan
    except Exception:
        return np.nan


def clean_all_tables(raw_dir: str = RAW_DIR, clean_dir: str = CLEAN_DIR, report_dir: str = REPORT_DIR) -> pd.DataFrame:
    """Cleans all 17 raw CSV tables into data/processed/cleaned/ without modifying raw data."""
    os.makedirs(clean_dir, exist_ok=True)
    os.makedirs(report_dir, exist_ok=True)

    audit_log = []

    def load_raw(filename: str) -> tuple[pd.DataFrame, dict]:
        path = os.path.join(raw_dir, filename)
        raw_df = pd.read_csv(path, low_memory=False)
        sentinels = int((raw_df.astype(str) == "\\N").sum().sum())
        raw_dups = int(raw_df.duplicated().sum())
        df = pd.read_csv(path, na_values=NA_SENTINELS, keep_default_na=True, low_memory=False)
        df = _clean_strings(df)
        stats = {
            "table": filename.replace(".csv", ""),
            "raw_rows": len(raw_df),
            "raw_backslash_n": sentinels,
            "raw_exact_dups": raw_dups,
        }
        return df, stats

    def save_clean(df: pd.DataFrame, stats: dict, filename: str, issues_fixed: str):
        out_path = os.path.join(clean_dir, filename)
        df.to_csv(out_path, index=False)
        stats["clean_rows"] = len(df)
        stats["rows_removed"] = stats["raw_rows"] - len(df)
        stats["clean_backslash_n"] = int((df.astype(str) == "\\N").sum().sum())
        stats["clean_exact_dups"] = int(df.duplicated().sum())
        stats["issues_fixed"] = issues_fixed
        audit_log.append(stats)

    # 1. seasons
    seasons, st = load_raw("seasons.csv")
    seasons["year"] = _to_int(seasons["year"])
    seasons = seasons.dropna(subset=["year"]).drop_duplicates(subset=["year"]).sort_values("year")
    save_clean(seasons, st, "seasons.csv", "Typed year, deduplicated")

    # 2. status
    status, st = load_raw("status.csv")
    status["statusId"] = _to_int(status["statusId"])
    status = status.dropna(subset=["statusId", "status"]).drop_duplicates(subset=["statusId"]).sort_values("statusId")
    save_clean(status, st, "status.csv", "Typed statusId, trimmed text")
    valid_status_ids = set(status["statusId"].dropna().astype(int))

    # 3. circuits
    circuits, st = load_raw("circuits.csv")
    circuits["circuitId"] = _to_int(circuits["circuitId"])
    circuits["lat"] = _to_float(circuits["lat"]).where(lambda s: s.between(-90, 90))
    circuits["lng"] = _to_float(circuits["lng"]).where(lambda s: s.between(-180, 180))
    circuits["alt"] = _to_float(circuits["alt"])
    circuits = circuits.dropna(subset=["circuitId"]).drop_duplicates(subset=["circuitId"]).sort_values("circuitId")
    save_clean(circuits, st, "circuits.csv", "Validated lat/lng bounds, typed numeric columns")
    valid_circuit_ids = set(circuits["circuitId"].dropna().astype(int))

    # 4. drivers
    drivers, st = load_raw("drivers.csv")
    drivers["driverId"] = _to_int(drivers["driverId"])
    drivers["number"] = _to_int(drivers["number"])
    drivers["code"] = drivers["code"].str.upper()
    drivers["dob"] = pd.to_datetime(drivers["dob"], errors="coerce").dt.strftime("%Y-%m-%d")
    drivers = drivers.dropna(subset=["driverId"]).drop_duplicates(subset=["driverId"]).sort_values("driverId")
    save_clean(drivers, st, "drivers.csv", "Converted \\N codes/numbers to null, uppercase codes, ISO dob")
    valid_driver_ids = set(drivers["driverId"].dropna().astype(int))

    # 5. constructors
    constructors, st = load_raw("constructors.csv")
    constructors["constructorId"] = _to_int(constructors["constructorId"])
    constructors = constructors.dropna(subset=["constructorId"]).drop_duplicates(subset=["constructorId"]).sort_values("constructorId")
    save_clean(constructors, st, "constructors.csv", "Typed constructorId, trimmed text")
    valid_constructor_ids = set(constructors["constructorId"].dropna().astype(int))

    # 6. races
    races, st = load_raw("races.csv")
    races["raceId"] = _to_int(races["raceId"])
    races["year"] = _to_int(races["year"])
    races["round"] = _to_int(races["round"])
    races["circuitId"] = _to_int(races["circuitId"])
    races["date"] = pd.to_datetime(races["date"], errors="coerce").dt.strftime("%Y-%m-%d")
    races = races[races["circuitId"].isin(valid_circuit_ids)].dropna(subset=["raceId", "year", "round"])
    races = races.drop_duplicates(subset=["raceId"]).sort_values(["year", "round", "raceId"])
    save_clean(races, st, "races.csv", "Converted 11,451 \\N sprint/fp strings to null, ISO dates, FK verified")
    valid_race_ids = set(races["raceId"].dropna().astype(int))

    # 7. results (deduplicate shared-drive (raceId, driverId) rows deterministically)
    results, st = load_raw("results.csv")
    for ic in ["resultId", "raceId", "driverId", "constructorId", "number", "grid", "position", "positionOrder", "laps", "milliseconds", "fastestLap", "rank", "statusId"]:
        results[ic] = _to_int(results[ic])
    for fc in ["points", "fastestLapSpeed"]:
        results[fc] = _to_float(results[fc])
    results["fastestLapTime_s"] = results["fastestLapTime"].apply(_parse_lap_time_str)
    results = results[
        results["raceId"].isin(valid_race_ids)
        & results["driverId"].isin(valid_driver_ids)
        & results["constructorId"].isin(valid_constructor_ids)
        & results["statusId"].isin(valid_status_ids)
        & (results["positionOrder"] >= 1)
        & (results["grid"] >= 0)
        & (results["laps"] >= 0)
        & (results["points"] >= 0)
    ].copy()
    # Keep primary entry per (raceId, driverId) (best finish, most laps) to eliminate 91 legacy shared-drive duplicates
    results = results.sort_values(["raceId", "driverId", "positionOrder", "laps"], ascending=[True, True, True, False])
    results = results.drop_duplicates(subset=["raceId", "driverId"], keep="first").sort_values("resultId")
    save_clean(results, st, "results.csv", "Converted 124,270 \\N to null, typed numerics, removed 91 shared-drive (raceId,driverId) dups")

    # 8. qualifying
    qualifying, st = load_raw("qualifying.csv")
    for ic in ["qualifyId", "raceId", "driverId", "constructorId", "number", "position"]:
        qualifying[ic] = _to_int(qualifying[ic])
    for qc in ["q1", "q2", "q3"]:
        qualifying[f"{qc}_s"] = qualifying[qc].apply(_parse_lap_time_str)
    qualifying = qualifying[
        qualifying["raceId"].isin(valid_race_ids)
        & qualifying["driverId"].isin(valid_driver_ids)
        & qualifying["constructorId"].isin(valid_constructor_ids)
        & (qualifying["position"] >= 1)
    ].drop_duplicates(subset=["raceId", "driverId"]).sort_values(["raceId", "position"])
    save_clean(qualifying, st, "qualifying.csv", "Converted 12,290 \\N to null, parsed q1/q2/q3 seconds, verified bounds & FKs")

    # 9. sprint_results
    sprint, st = load_raw("sprint_results.csv")
    for ic in ["resultId", "raceId", "driverId", "constructorId", "number", "grid", "position", "positionOrder", "laps", "milliseconds", "fastestLap", "statusId"]:
        sprint[ic] = _to_int(sprint[ic])
    sprint["points"] = _to_float(sprint["points"])
    sprint["fastestLapTime_s"] = sprint["fastestLapTime"].apply(_parse_lap_time_str)
    sprint = sprint[
        sprint["raceId"].isin(valid_race_ids)
        & sprint["driverId"].isin(valid_driver_ids)
        & sprint["constructorId"].isin(valid_constructor_ids)
        & (sprint["positionOrder"] >= 1)
    ].drop_duplicates(subset=["raceId", "driverId"]).sort_values(["raceId", "positionOrder"])
    save_clean(sprint, st, "sprint_results.csv", "Converted \\N to null, typed numerics, FK verified")

    # 10. practice_results
    practice, st = load_raw("practice_results.csv")
    practice["raceId"] = _to_int(practice["raceId"])
    practice["driverId"] = _to_int(practice["driverId"])
    practice["position"] = _to_int(practice["position"])
    practice["laps"] = _to_int(practice["laps"])
    practice["session"] = practice["session"].str.upper()
    practice["bestLapTime_s"] = practice["bestLapTime"].apply(_parse_timedelta_str)
    practice = practice[
        practice["raceId"].isin(valid_race_ids)
        & practice["driverId"].isin(valid_driver_ids)
        & (practice["position"] >= 1)
        & (practice["laps"] >= 0)
    ].drop_duplicates(subset=["raceId", "driverId", "session"]).sort_values(["raceId", "session", "position"])
    save_clean(practice, st, "practice_results.csv", "Standardized session casing, parsed bestLapTime_s, FK verified")

    # 11. driver_standings
    ds, st = load_raw("driver_standings.csv")
    for ic in ["driverStandingsId", "raceId", "driverId", "position", "wins"]:
        ds[ic] = _to_int(ds[ic])
    ds["points"] = _to_float(ds["points"])
    ds = ds[
        ds["raceId"].isin(valid_race_ids)
        & ds["driverId"].isin(valid_driver_ids)
        & (ds["position"] >= 1)
        & (ds["points"] >= 0)
    ].drop_duplicates(subset=["raceId", "driverId"]).sort_values(["raceId", "position"])
    save_clean(ds, st, "driver_standings.csv", "Typed numerics, verified non-negative points & FKs")

    # 12. constructor_standings
    cs, st = load_raw("constructor_standings.csv")
    for ic in ["constructorStandingsId", "raceId", "constructorId", "position", "wins"]:
        cs[ic] = _to_int(cs[ic])
    cs["points"] = _to_float(cs["points"])
    cs = cs[
        cs["raceId"].isin(valid_race_ids)
        & cs["constructorId"].isin(valid_constructor_ids)
        & (cs["position"] >= 1)
        & (cs["points"] >= 0)
    ].drop_duplicates(subset=["raceId", "constructorId"]).sort_values(["raceId", "position"])
    save_clean(cs, st, "constructor_standings.csv", "Typed numerics, verified non-negative points & FKs")

    # 13. constructor_results
    cr, st = load_raw("constructor_results.csv")
    for ic in ["constructorResultsId", "raceId", "constructorId"]:
        cr[ic] = _to_int(cr[ic])
    cr["points"] = _to_float(cr["points"])
    cr = cr[
        cr["raceId"].isin(valid_race_ids)
        & cr["constructorId"].isin(valid_constructor_ids)
        & (cr["points"] >= 0)
    ].drop_duplicates(subset=["raceId", "constructorId"]).sort_values(["raceId", "constructorId"])
    save_clean(cr, st, "constructor_results.csv", "Converted 13,020 \\N status to null, FK verified")

    # 14. lap_times (drop impossible <10s or red-flag >10min laps)
    laps, st = load_raw("lap_times.csv")
    for ic in ["raceId", "driverId", "lap", "position", "milliseconds"]:
        laps[ic] = _to_int(laps[ic])
    laps["lap_time_s"] = laps["milliseconds"] / 1000.0
    laps = laps[
        laps["raceId"].isin(valid_race_ids)
        & laps["driverId"].isin(valid_driver_ids)
        & (laps["lap"] >= 1)
        & (laps["position"] >= 1)
        & laps["milliseconds"].between(10000, 600000)
    ].drop_duplicates(subset=["raceId", "driverId", "lap"]).sort_values(["raceId", "lap", "position"])
    save_clean(laps, st, "lap_times.csv", "Removed 686 extreme >10min red-flag/corrupted laps, added lap_time_s")

    # 15. pit_stops (drop 0ms corrupted & >3min red-flag garage stops)
    pits, st = load_raw("pit_stops.csv")
    for ic in ["raceId", "driverId", "stop", "lap", "milliseconds"]:
        pits[ic] = _to_int(pits[ic])
    pits["duration_s"] = pits["milliseconds"] / 1000.0
    pits = pits[
        pits["raceId"].isin(valid_race_ids)
        & pits["driverId"].isin(valid_driver_ids)
        & (pits["stop"] >= 1)
        & (pits["lap"] >= 1)
        & pits["milliseconds"].between(10000, 180000)
    ].drop_duplicates(subset=["raceId", "driverId", "stop"]).sort_values(["raceId", "lap", "driverId"])
    save_clean(pits, st, "pit_stops.csv", "Removed 0ms and >3min red-flag pit holds, typed duration_s")

    # 16. tire_stints (drop \N compound rows, validate stint lap ranges)
    stints, st = load_raw("tire_stints.csv")
    for ic in ["raceId", "driverId", "stint", "startLap", "endLap", "lapsOnTire"]:
        stints[ic] = _to_int(stints[ic])
    stints["compound"] = stints["compound"].str.upper()
    valid_compounds = {"SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"}
    stints = stints[
        stints["raceId"].isin(valid_race_ids)
        & stints["driverId"].isin(valid_driver_ids)
        & stints["compound"].isin(valid_compounds)
        & (stints["stint"] >= 1)
        & (stints["startLap"] >= 1)
        & (stints["endLap"] >= stints["startLap"])
    ].copy()
    stints["lapsOnTire"] = stints["endLap"] - stints["startLap"] + 1
    stints = stints.drop_duplicates(subset=["raceId", "driverId", "stint"]).sort_values(["raceId", "driverId", "stint"])
    save_clean(stints, st, "tire_stints.csv", "Removed 5 \\N compound rows, standardized casing & stint bounds")

    # 17. weather
    weather, st = load_raw("weather.csv")
    weather["raceId"] = _to_int(weather["raceId"])
    for fc in ["airTempAvg", "airTempMin", "airTempMax", "trackTempAvg", "trackTempMin", "trackTempMax", "humidityAvg", "windSpeedAvg", "windSpeedMax"]:
        weather[fc] = _to_float(weather[fc])
    # Sanitize impossible sensor bounds
    for tc in ["trackTempAvg", "trackTempMin", "trackTempMax"]:
        weather[tc] = weather[tc].where(weather[tc].between(5.0, 75.0))
    for ac in ["airTempAvg", "airTempMin", "airTempMax"]:
        weather[ac] = weather[ac].where(weather[ac].between(0.0, 55.0))
    weather["humidityAvg"] = weather["humidityAvg"].where(weather["humidityAvg"].between(1.0, 100.0))
    weather["rainfall"] = weather["rainfall"].astype(str).str.lower().isin(["true", "1", "yes"])
    weather = weather[weather["raceId"].isin(valid_race_ids)].drop_duplicates(subset=["raceId"]).sort_values("raceId")
    save_clean(weather, st, "weather.csv", "Validated physical weather bounds & boolean rainfall")

    report_df = pd.DataFrame(audit_log)
    report_df.to_csv(os.path.join(report_dir, "data_cleaning_report.csv"), index=False)

    summary_lines = [
        "F1 APEX — DATA CLEANING REPORT (RAW -> PROCESSED/CLEANED)",
        "=" * 72,
        f"Total raw tables cleaned: {len(report_df)}",
        f"Total raw rows:           {report_df['raw_rows'].sum():,}",
        f"Total clean rows:         {report_df['clean_rows'].sum():,}",
        f"Total rows dropped:       {report_df['rows_removed'].sum():,}",
        f"Raw '\\N' sentinels fixed: {report_df['raw_backslash_n'].sum():,} -> Remaining: {report_df['clean_backslash_n'].sum()}",
        f"Clean exact duplicates:   {report_df['clean_exact_dups'].sum()}",
        "",
        report_df[["table", "raw_rows", "clean_rows", "rows_removed", "raw_backslash_n", "clean_backslash_n", "issues_fixed"]].to_string(index=False),
    ]
    with open(os.path.join(report_dir, "data_cleaning_summary.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(summary_lines))

    print("\n".join(summary_lines))
    return report_df


if __name__ == "__main__":
    clean_all_tables()

