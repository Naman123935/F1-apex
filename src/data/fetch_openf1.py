import argparse
import os
import time
import pandas as pd
import requests

BASE_URL = "https://api.openf1.org/v1"
CACHE_DIR = os.path.join("data", "raw", "openf1_cache")


def fetch_json(session: requests.Session, endpoint: str, params: dict, retries: int = 8) -> list[dict]:
    """Fetches a JSON list from OpenF1 with Retry-After and exponential backoff on rate limits."""
    url = f"{BASE_URL}/{endpoint}"
    for attempt in range(retries):
        resp = session.get(url, params=params, timeout=30)
        if resp.status_code == 429:
            retry_after = resp.headers.get("Retry-After")
            wait_s = float(retry_after) if retry_after and retry_after.isdigit() else min(60.0, 3.0 * (2 ** attempt))
            print(f"    [429 rate-limit] waiting {wait_s:.1f}s before retry...", flush=True)
            time.sleep(wait_s)
            continue
        if resp.status_code == 404:
            return []
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else []
    raise RuntimeError(f"OpenF1 rate limit persisted for {endpoint} {params}")


def fetch_sessions(http: requests.Session, years: list[int], session_names: tuple[str, ...]) -> pd.DataFrame:
    """Downloads and caches OpenF1 session metadata for the requested years and session types."""
    os.makedirs(CACHE_DIR, exist_ok=True)
    rows = []
    for yr in years:
        for s_name in session_names:
            data = fetch_json(http, "sessions", {"year": yr, "session_name": s_name})
            rows.extend(data)
            time.sleep(0.15)
    df = pd.DataFrame(rows)
    if not df.empty:
        df = df.sort_values(["date_start", "session_key"]).reset_index(drop=True)
    return df


def cache_session_endpoints(
    http: requests.Session,
    session_key: int,
    endpoints: tuple[str, ...],
    folder_prefix: str = "race",
) -> bool:
    """Caches all requested OpenF1 endpoints for one session_key. Returns False if session has no laps."""
    sess_dir = os.path.join(CACHE_DIR, f"{folder_prefix}_{session_key}")
    marker = os.path.join(sess_dir, "_COMPLETE")
    if os.path.exists(marker):
        return os.path.exists(os.path.join(sess_dir, "laps.csv"))

    os.makedirs(sess_dir, exist_ok=True)

    # Check laps first to skip cancelled/unrun sessions quickly
    laps = fetch_json(http, "laps", {"session_key": session_key})
    time.sleep(1.6)
    if not laps:
        with open(marker, "w", encoding="utf-8") as f:
            f.write("empty\n")
        return False

    pd.DataFrame(laps).to_csv(os.path.join(sess_dir, "laps.csv"), index=False)

    for ep in endpoints:
        if ep == "laps":
            continue
        data = fetch_json(http, ep, {"session_key": session_key})
        pd.DataFrame(data).to_csv(os.path.join(sess_dir, f"{ep}.csv"), index=False)
        time.sleep(1.6)

    with open(marker, "w", encoding="utf-8") as f:
        f.write("ok\n")
    return True


def sync_openf1(years: list[int], mode: str = "race"):
    """Synchronizes OpenF1 Race or Pre-Race (Practice/Quali) session data into local cache."""
    os.makedirs(CACHE_DIR, exist_ok=True)
    http = requests.Session()

    if mode == "race":
        session_names = ("Race",)
        endpoints = ("laps", "stints", "weather", "race_control")
        manifest_path = os.path.join(CACHE_DIR, "race_sessions.csv")
        prefix = "race"
    elif mode == "pre_race":
        session_names = ("Practice 2", "Qualifying")
        endpoints = ("laps", "drivers")
        manifest_path = os.path.join(CACHE_DIR, "pre_race_sessions.csv")
        prefix = "pre"
    else:
        raise ValueError(f"Unsupported mode: {mode}")

    sessions_df = fetch_sessions(http, years, session_names)
    sessions_df.to_csv(manifest_path, index=False)
    print(f"[{mode}] Found {len(sessions_df)} sessions across {years}. Syncing to {CACHE_DIR}...", flush=True)

    active_count = 0
    for idx, row in sessions_df.iterrows():
        sk = int(row["session_key"])
        yr = row["year"]
        loc = row.get("circuit_short_name", row.get("country_name", ""))
        s_name = row.get("session_name", "")
        ok = cache_session_endpoints(http, sk, endpoints, folder_prefix=prefix)
        if ok:
            active_count += 1
        if (idx + 1) % 5 == 0 or (idx + 1) == len(sessions_df):
            print(f"  Progress: {idx + 1}/{len(sessions_df)} processed ({active_count} active with laps) | latest: {yr} {loc} {s_name}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Fetch and cache OpenF1 telemetry datasets.")
    parser.add_argument("--years", nargs="+", type=int, default=[2023, 2024, 2025, 2026])
    parser.add_argument("--mode", choices=["race", "pre_race", "all"], default="race")
    args = parser.parse_args()

    if args.mode in ("race", "all"):
        sync_openf1(args.years, mode="race")
    if args.mode in ("pre_race", "all"):
        sync_openf1(args.years, mode="pre_race")

