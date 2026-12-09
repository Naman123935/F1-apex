import ast
import os
import numpy as np
import pandas as pd

CACHE_DIR = os.path.join("data", "raw", "openf1_cache")
CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
OUT_PATH = os.path.join("data", "processed", "sector_profiles.csv")


def _safe_read_csv(path: str) -> pd.DataFrame:
    if not os.path.exists(path) or os.path.getsize(path) <= 5:
        return pd.DataFrame()
    try:
        return pd.read_csv(path)
    except pd.errors.EmptyDataError:
        return pd.DataFrame()


def _count_fast_minisectors(seg_series: pd.Series) -> float:
    """Computes the share of green (2049) + purple (2051) mini-sectors across laps."""
    fast, total = 0, 0
    for val in seg_series.dropna():
        try:
            items = ast.literal_eval(str(val)) if isinstance(val, str) else val
            if not isinstance(items, list):
                continue
            for code in items:
                if code in (2048, 2049, 2051):
                    total += 1
                    if code in (2049, 2051):
                        fast += 1
        except Exception:
            continue
    return (fast / total) if total > 0 else np.nan


def build_sector_profiles(cache_dir: str = CACHE_DIR, out_path: str = OUT_PATH) -> pd.DataFrame:
    """Extracts cleaned Qualifying and Race sector/speed-trap profiles from OpenF1 cache."""
    race_sess = _safe_read_csv(os.path.join(cache_dir, "race_sessions.csv"))
    pre_sess = _safe_read_csv(os.path.join(cache_dir, "pre_race_sessions.csv"))
    races_df = _safe_read_csv(os.path.join(RAW_DIR, "races.csv"))
    drivers_df = _safe_read_csv(os.path.join(RAW_DIR, "drivers.csv"))
    results_df = _safe_read_csv(os.path.join(RAW_DIR, "results.csv"))

    if race_sess.empty or pre_sess.empty:
        raise FileNotFoundError("Missing OpenF1 session manifests. Run src/data/fetch_openf1.py first.")

    # Map meeting_key -> race date -> raceId / circuitId (when present in races.csv)
    race_sess["race_date"] = race_sess["date_start"].astype(str).str[:10]
    races_sub = races_df[["raceId", "date", "circuitId", "name"]].rename(columns={"name": "gp_name"})
    mk_meta = race_sess[["meeting_key", "year", "circuit_key", "circuit_short_name", "race_date"]].drop_duplicates("meeting_key")
    mk_meta = mk_meta.merge(races_sub, left_on="race_date", right_on="date", how="left")

    ck_to_cid = (
        mk_meta.dropna(subset=["circuitId"])
        .groupby("circuit_key")["circuitId"]
        .agg(lambda s: int(s.mode().iloc[0]))
        .to_dict()
    )

    code_to_did = dict(zip(drivers_df["code"].dropna().str.upper(), drivers_df["driverId"].astype(int)))
    surname_to_did = dict(zip(drivers_df["surname"].dropna().str.lower(), drivers_df["driverId"].astype(int)))

    # Build weekend-level (meeting_key, driver_number) -> driver metadata lookup
    mk_driver_frames = []
    for sess_tbl, pref in ((pre_sess, "pre"), (race_sess, "race")):
        for _, srow in sess_tbl.iterrows():
            dp = os.path.join(cache_dir, f"{pref}_{int(srow['session_key'])}", "drivers.csv")
            d_df = _safe_read_csv(dp)
            if not d_df.empty and "driver_number" in d_df.columns:
                d_df = d_df.copy()
                d_df["meeting_key"] = int(srow["meeting_key"])
                d_df["code_u"] = d_df["name_acronym"].astype(str).str.upper()
                d_df["last_l"] = d_df["last_name"].astype(str).str.lower()
                d_df["driverId"] = d_df["code_u"].map(code_to_did).fillna(d_df["last_l"].map(surname_to_did))
                mk_driver_frames.append(
                    d_df[["meeting_key", "driver_number", "driverId", "name_acronym", "full_name", "team_name"]]
                )
    mk_drivers_all = (
        pd.concat(mk_driver_frames, ignore_index=True).drop_duplicates(["meeting_key", "driver_number"])
        if mk_driver_frames
        else pd.DataFrame(columns=["meeting_key", "driver_number", "driverId", "name_acronym", "full_name", "team_name"])
    )

    def process_session(sk: int, prefix: str, session_type: str, meeting_key: int, year: int, ck: int, circuit_short: str, date_str: str) -> pd.DataFrame:
        sdir = os.path.join(cache_dir, f"{prefix}_{sk}")
        laps = _safe_read_csv(os.path.join(sdir, "laps.csv"))
        drv = _safe_read_csv(os.path.join(sdir, "drivers.csv"))
        if laps.empty:
            return pd.DataFrame()

        # Map driver_number -> driverId / driver_name / team_name (with weekend fallback)
        if not drv.empty:
            drv["code_u"] = drv["name_acronym"].astype(str).str.upper()
            drv["last_l"] = drv["last_name"].astype(str).str.lower()
            drv["driverId"] = drv["code_u"].map(code_to_did).fillna(drv["last_l"].map(surname_to_did))
            d_meta = drv.drop_duplicates("driver_number")[["driver_number", "driverId", "name_acronym", "full_name", "team_name"]]
        else:
            d_meta = mk_drivers_all[mk_drivers_all["meeting_key"] == meeting_key].drop(columns=["meeting_key"])
            if d_meta.empty:
                d_meta = pd.DataFrame({"driver_number": laps["driver_number"].unique()})
                d_meta["driverId"] = np.nan
                d_meta["name_acronym"] = np.nan
                d_meta["full_name"] = np.nan
                d_meta["team_name"] = np.nan

        laps = laps.dropna(subset=["driver_number", "lap_duration"]).copy()
        if "is_pit_out_lap" in laps.columns:
            laps = laps[~laps["is_pit_out_lap"].fillna(False).astype(bool)].copy()

        # Scrub physical bounds on lap, sectors, and speed traps
        laps = laps[laps["lap_duration"].between(40.0, 240.0)].copy()
        for sc in ("duration_sector_1", "duration_sector_2", "duration_sector_3"):
            if sc in laps.columns:
                laps[sc] = pd.to_numeric(laps[sc], errors="coerce").where(lambda s: s.between(5.0, 120.0))
        for sp in ("i1_speed", "i2_speed", "st_speed"):
            if sp in laps.columns:
                laps[sp] = pd.to_numeric(laps[sp], errors="coerce").where(lambda s: s.between(80.0, 390.0))

        if laps.empty:
            return pd.DataFrame()

        # Keep clean flying laps (within 112% of session best for Quali, 107% of median for Race)
        if session_type == "Qualifying":
            ref_lap = float(laps["lap_duration"].min())
            clean = laps[laps["lap_duration"] <= ref_lap * 1.12].copy()
        else:
            ref_lap = float(laps["lap_duration"].median())
            clean = laps[(laps["lap_duration"] >= ref_lap * 0.90) & (laps["lap_duration"] <= ref_lap * 1.07)].copy()

        clean = clean.dropna(subset=["duration_sector_1", "duration_sector_2", "duration_sector_3"])
        if clean.empty:
            return pd.DataFrame()

        agg = (
            clean.groupby("driver_number")
            .agg(
                clean_laps=("lap_duration", "count"),
                actual_best_lap_s=("lap_duration", "min"),
                median_lap_s=("lap_duration", "median"),
                best_s1=("duration_sector_1", "min"),
                best_s2=("duration_sector_2", "min"),
                best_s3=("duration_sector_3", "min"),
                med_s1=("duration_sector_1", "median"),
                med_s2=("duration_sector_2", "median"),
                med_s3=("duration_sector_3", "median"),
                max_i1_speed=("i1_speed", "max"),
                max_i2_speed=("i2_speed", "max"),
                max_st_speed=("st_speed", "max"),
            )
            .reset_index()
        )
        # Mini-sector fast share per driver
        for idx_seg, seg_col in enumerate(["segments_sector_1", "segments_sector_2", "segments_sector_3"], start=1):
            if seg_col in clean.columns:
                fast_map = clean.groupby("driver_number")[seg_col].apply(_count_fast_minisectors).to_dict()
                agg[f"s{idx_seg}_fast_share"] = agg["driver_number"].map(fast_map)
            else:
                agg[f"s{idx_seg}_fast_share"] = np.nan

        agg["theoretical_best_s"] = agg["best_s1"] + agg["best_s2"] + agg["best_s3"]
        agg["execution_gap_s"] = (agg["actual_best_lap_s"] - agg["theoretical_best_s"]).clip(lower=0.0)

        # Session-normalized gaps (%) so tracks of different lengths are directly comparable
        s1_ref = float(agg["best_s1"].min())
        s2_ref = float(agg["best_s2"].min())
        s3_ref = float(agg["best_s3"].min())
        theo_ref = float(agg["theoretical_best_s"].min())
        med_ref = float(agg["median_lap_s"].min())

        agg["s1_gap_pct"] = ((agg["best_s1"] - s1_ref) / s1_ref) * 100.0
        agg["s2_gap_pct"] = ((agg["best_s2"] - s2_ref) / s2_ref) * 100.0
        agg["s3_gap_pct"] = ((agg["best_s3"] - s3_ref) / s3_ref) * 100.0
        agg["theo_gap_pct"] = ((agg["theoretical_best_s"] - theo_ref) / theo_ref) * 100.0
        agg["median_pace_gap_pct"] = ((agg["median_lap_s"] - med_ref) / med_ref) * 100.0

        # Speed differentials relative to session median (kph)
        for sp_col, out_col in [("max_i1_speed", "i1_speed_diff"), ("max_i2_speed", "i2_speed_diff"), ("max_st_speed", "st_speed_diff")]:
            sp_med = float(agg[sp_col].median()) if agg[sp_col].notna().any() else np.nan
            agg[out_col] = agg[sp_col] - sp_med if pd.notna(sp_med) else np.nan

        agg = agg.merge(d_meta, on="driver_number", how="left")
        agg["session_key"] = sk
        agg["session_type"] = session_type
        agg["meeting_key"] = int(meeting_key)
        agg["year"] = int(year)
        agg["circuit_key"] = int(ck)
        agg["circuitId"] = int(ck_to_cid.get(ck, -ck))
        agg["circuit_short_name"] = str(circuit_short)
        agg["race_date"] = str(date_str)
        return agg

    frames = []
    # Qualifying sessions (2024-2026)
    q_sess = pre_sess[pre_sess["session_name"] == "Qualifying"].merge(
        mk_meta[["meeting_key", "race_date", "raceId", "gp_name"]].drop_duplicates("meeting_key"),
        on="meeting_key",
        how="left",
    )
    for _, row in q_sess.iterrows():
        df_s = process_session(
            sk=int(row["session_key"]),
            prefix="pre",
            session_type="Qualifying",
            meeting_key=int(row["meeting_key"]),
            year=int(row["year"]),
            ck=int(row["circuit_key"]),
            circuit_short=str(row.get("circuit_short_name", "")),
            date_str=str(row.get("race_date", row.get("date_start", ""))[:10]),
        )
        if not df_s.empty:
            df_s["raceId"] = row["raceId"]
            df_s["gp_name"] = row.get("gp_name", "")
            frames.append(df_s)

    # Race sessions (2023-2026)
    r_sess = race_sess.merge(races_sub[["raceId", "date", "gp_name"]], left_on="race_date", right_on="date", how="left")
    for _, row in r_sess.iterrows():
        df_s = process_session(
            sk=int(row["session_key"]),
            prefix="race",
            session_type="Race",
            meeting_key=int(row["meeting_key"]),
            year=int(row["year"]),
            ck=int(row["circuit_key"]),
            circuit_short=str(row.get("circuit_short_name", "")),
            date_str=str(row.get("race_date", ""))[:10],
        )
        if not df_s.empty:
            df_s["raceId"] = row["raceId"]
            df_s["gp_name"] = row.get("gp_name", "")
            frames.append(df_s)

    if not frames:
        raise RuntimeError("No sector profiles built from OpenF1 cache.")

    out_df = pd.concat(frames, ignore_index=True)

    # Attach race results (grid, positionOrder) where raceId & driverId match
    if not results_df.empty:
        res_sub = results_df[["raceId", "driverId", "constructorId", "grid", "positionOrder"]].drop_duplicates(["raceId", "driverId"])
        out_df = out_df.merge(res_sub, on=["raceId", "driverId"], how="left")

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out_df.to_csv(out_path, index=False)
    print(
        f"Built sector_profiles.csv: {len(out_df):,} driver-session rows | "
        f"Qualifying={int((out_df['session_type']=='Qualifying').sum()):,} "
        f"({out_df[out_df['session_type']=='Qualifying']['session_key'].nunique()} sessions) | "
        f"Race={int((out_df['session_type']=='Race').sum()):,} "
        f"({out_df[out_df['session_type']=='Race']['session_key'].nunique()} sessions)"
    )
    return out_df


if __name__ == "__main__":
    build_sector_profiles()

