import os
import joblib
import numpy as np
import pandas as pd

PROC_DIR = os.path.join("data", "processed")
MODEL_PATH = os.path.join("models", "sector_model", "sector_pace_model.joblib")
PROFILES_PATH = os.path.join(PROC_DIR, "sector_profiles.csv")

SECTOR_FEATURE_LABELS = {
    "constructorId": "Constructor Offset",
    "circuitId": "Circuit Offset",
    "s1_gap_pct": "Sector 1 Gap (%)",
    "s2_gap_pct": "Sector 2 Gap (%)",
    "s3_gap_pct": "Sector 3 Gap (%)",
    "theo_gap_pct": "Theoretical Best Lap Gap (%)",
    "execution_gap_s": "Lap Execution Loss (Actual - Theo, s)",
    "i1_speed_diff": "Intermediate 1 Speed Trap (kph vs Field)",
    "i2_speed_diff": "Intermediate 2 Speed Trap (kph vs Field)",
    "st_speed_diff": "Main Straight Speed Trap (kph vs Field)",
    "s1_fast_share": "Sector 1 Green/Purple Mini-Sectors",
    "s2_fast_share": "Sector 2 Green/Purple Mini-Sectors",
    "s3_fast_share": "Sector 3 Green/Purple Mini-Sectors",
}


class SectorExplainer:
    """Exact analytical Shapley explainer for the linear Ridge+Huber VotingRegressor."""

    def __init__(self, bundle: dict | None = None):
        bundle = bundle or joblib.load(MODEL_PATH)
        self.pipeline = bundle["model"]
        self.feature_cols = list(bundle["features"])
        self.bg_enc_mean = np.asarray(bundle["bg_enc_mean"], dtype=float)
        self.prep = self.pipeline.named_steps["prep"]
        self.ens = self.pipeline.named_steps["model"]

        # Exact linear ensemble coefficients & intercept in encoded space
        ests = list(self.ens.named_estimators_.values())
        self.coef_enc = np.mean([np.asarray(e.coef_, dtype=float) for e in ests], axis=0)
        self.intercept = float(np.mean([float(e.intercept_) for e in ests]))
        self.base_pace_gap_pct = self.intercept + float(np.dot(self.coef_enc, self.bg_enc_mean))
        self.encoded_names = [c.split("__", 1)[1] if "__" in c else c for c in self.prep.get_feature_names_out()]

    def explain_rows(self, df: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray, float]:
        """Returns (grouped_shap_df, predictions, max_additivity_error)."""
        X = df[self.feature_cols]
        X_enc = self.prep.transform(X)
        preds = self.pipeline.predict(X)
        shap_enc = (X_enc - self.bg_enc_mean) * self.coef_enc

        grouped = {feat: np.zeros(len(df), dtype=float) for feat in self.feature_cols}
        for idx, enc_name in enumerate(self.encoded_names):
            if enc_name in grouped:
                grouped[enc_name] += shap_enc[:, idx]
            else:
                prefix = enc_name.split("_", 1)[0]
                if prefix in grouped:
                    grouped[prefix] += shap_enc[:, idx]

        grouped_df = pd.DataFrame(grouped)
        max_err = float(np.max(np.abs((self.base_pace_gap_pct + grouped_df.sum(axis=1).values) - preds)))
        return grouped_df, preds, max_err

    def explain_driver(self, weekend_df: pd.DataFrame, driver_number: int) -> dict:
        row = weekend_df[weekend_df["driver_number"] == driver_number]
        if row.empty:
            raise ValueError(f"driver_number={driver_number} not found")
        row = row.iloc[[0]]
        grouped_df, preds, err = self.explain_rows(row)
        sh = grouped_df.iloc[0]
        items = []
        for feat in self.feature_cols:
            val = float(sh[feat])
            items.append(
                {
                    "feature": feat,
                    "label": SECTOR_FEATURE_LABELS.get(feat, feat),
                    "value": round(float(row[feat].iloc[0]), 3) if pd.notna(row[feat].iloc[0]) else np.nan,
                    "pace_gap_impact_pct": round(val, 4),
                    "effect": "Faster Race Pace" if val < 0 else "Slower Race Pace",
                }
            )
        wf = pd.DataFrame(items).sort_values("pace_gap_impact_pct", key=lambda s: s.abs(), ascending=False).reset_index(drop=True)
        return {
            "driver_number": int(driver_number),
            "base_pace_gap_pct": round(self.base_pace_gap_pct, 3),
            "predicted_race_pace_gap_pct": round(float(preds[0]), 3),
            "additivity_error": err,
            "waterfall": wf,
        }


def _classify_setup(row: pd.Series) -> str:
    """Classifies a driver's aero/setup balance from speed trap vs cornering sector gaps."""
    st_diff = row.get("st_speed_diff", 0.0)
    corner_gap = np.nanmean([row.get("s1_gap_pct", np.nan), row.get("s2_gap_pct", np.nan), row.get("s3_gap_pct", np.nan)])
    if pd.isna(st_diff) or pd.isna(corner_gap):
        return "Balanced"
    if st_diff >= 3.0 and corner_gap > 0.4:
        return "Low-Drag / Straight-Line"
    if st_diff <= -3.0 and corner_gap <= 0.6:
        return "High-Downforce / Cornering"
    if st_diff >= 2.0 and corner_gap <= 0.4:
        return "All-Round Efficient"
    return "Balanced"


def analyze_weekend_sectors(meeting_key: int | None = None, race_id: int | None = None) -> pd.DataFrame:
    """Returns full sector leaderboard + predicted Sunday race pace for a Grand Prix weekend."""
    profiles = pd.read_csv(PROFILES_PATH)
    bundle = joblib.load(MODEL_PATH)

    q_df = profiles[profiles["session_type"] == "Qualifying"].copy()
    if race_id is not None:
        q_sub = q_df[q_df["raceId"] == race_id].copy()
    elif meeting_key is not None:
        q_sub = q_df[q_df["meeting_key"] == meeting_key].copy()
    else:
        latest_mk = int(q_df.sort_values(["year", "race_date", "meeting_key"]).iloc[-1]["meeting_key"])
        q_sub = q_df[q_df["meeting_key"] == latest_mk].copy()

    if q_sub.empty:
        raise ValueError("No Qualifying sector profile found for the requested race/meeting.")

    q_sub["pred_race_pace_gap_pct"] = bundle["model"].predict(q_sub[bundle["features"]]).round(3)
    q_sub["setup_profile"] = q_sub.apply(_classify_setup, axis=1)

    cols = [
        "driver_number",
        "name_acronym",
        "full_name",
        "team_name",
        "actual_best_lap_s",
        "theoretical_best_s",
        "execution_gap_s",
        "best_s1",
        "best_s2",
        "best_s3",
        "s1_gap_pct",
        "s2_gap_pct",
        "s3_gap_pct",
        "max_i1_speed",
        "max_i2_speed",
        "max_st_speed",
        "st_speed_diff",
        "pred_race_pace_gap_pct",
        "setup_profile",
    ]
    avail = [c for c in cols if c in q_sub.columns]
    return q_sub.sort_values("pred_race_pace_gap_pct")[avail].reset_index(drop=True)


def compare_driver_sectors(meeting_key: int, driver_a_code: str, driver_b_code: str) -> pd.DataFrame:
    """Computes exact sector-by-sector and speed-trap deltas between two drivers."""
    profiles = pd.read_csv(PROFILES_PATH)
    q = profiles[(profiles["session_type"] == "Qualifying") & (profiles["meeting_key"] == meeting_key)].copy()
    a = q[q["name_acronym"].str.upper() == driver_a_code.upper()]
    b = q[q["name_acronym"].str.upper() == driver_b_code.upper()]
    if a.empty or b.empty:
        raise ValueError(f"Could not find both {driver_a_code} and {driver_b_code} in meeting_key={meeting_key}")
    ra, rb = a.iloc[0], b.iloc[0]

    rows = [
        {"metric": "Sector 1 Best (s)", driver_a_code: round(ra["best_s1"], 3), driver_b_code: round(rb["best_s1"], 3), "delta_a_minus_b": round(ra["best_s1"] - rb["best_s1"], 3)},
        {"metric": "Sector 2 Best (s)", driver_a_code: round(ra["best_s2"], 3), driver_b_code: round(rb["best_s2"], 3), "delta_a_minus_b": round(ra["best_s2"] - rb["best_s2"], 3)},
        {"metric": "Sector 3 Best (s)", driver_a_code: round(ra["best_s3"], 3), driver_b_code: round(rb["best_s3"], 3), "delta_a_minus_b": round(ra["best_s3"] - rb["best_s3"], 3)},
        {"metric": "Theoretical Best (s)", driver_a_code: round(ra["theoretical_best_s"], 3), driver_b_code: round(rb["theoretical_best_s"], 3), "delta_a_minus_b": round(ra["theoretical_best_s"] - rb["theoretical_best_s"], 3)},
        {"metric": "Execution Loss (s)", driver_a_code: round(ra["execution_gap_s"], 3), driver_b_code: round(rb["execution_gap_s"], 3), "delta_a_minus_b": round(ra["execution_gap_s"] - rb["execution_gap_s"], 3)},
        {"metric": "Speed Trap I1 (kph)", driver_a_code: round(ra["max_i1_speed"], 1), driver_b_code: round(rb["max_i1_speed"], 1), "delta_a_minus_b": round(ra["max_i1_speed"] - rb["max_i1_speed"], 1)},
        {"metric": "Speed Trap I2 (kph)", driver_a_code: round(ra["max_i2_speed"], 1), driver_b_code: round(rb["max_i2_speed"], 1), "delta_a_minus_b": round(ra["max_i2_speed"] - rb["max_i2_speed"], 1)},
        {"metric": "Speed Trap ST (kph)", driver_a_code: round(ra["max_st_speed"], 1), driver_b_code: round(rb["max_st_speed"], 1), "delta_a_minus_b": round(ra["max_st_speed"] - rb["max_st_speed"], 1)},
    ]
    return pd.DataFrame(rows)


if __name__ == "__main__":
    profiles = pd.read_csv(PROFILES_PATH)
    q = profiles[profiles["session_type"] == "Qualifying"].sort_values(["year", "race_date", "meeting_key"])
    latest = q.iloc[-1]
    mk = int(latest["meeting_key"])
    print(f"Latest Qualifying Sector Intelligence: {latest['year']} {latest['circuit_short_name']} (meeting_key={mk})\n")

    board = analyze_weekend_sectors(meeting_key=mk)
    print(board[["name_acronym", "actual_best_lap_s", "theoretical_best_s", "s1_gap_pct", "s2_gap_pct", "s3_gap_pct", "max_st_speed", "pred_race_pace_gap_pct", "setup_profile"]].head(8).to_string(index=False))

    # Analytical SHAP check for predicted pace leader
    full_q = q[q["meeting_key"] == mk].copy()
    expl = SectorExplainer()
    _, _, max_err = expl.explain_rows(full_q)
    top_drv = int(board.iloc[0]["driver_number"])
    top_code = str(board.iloc[0]["name_acronym"])
    wf = expl.explain_driver(full_q, top_drv)
    print(f"\nSector SHAP for {top_code} (base={wf['base_pace_gap_pct']}% -> pred={wf['predicted_race_pace_gap_pct']}% | additivity_err={max_err:.2e}):")
    print(wf["waterfall"][["label", "value", "pace_gap_impact_pct", "effect"]].head(5).to_string(index=False))

    if len(board) >= 2:
        c1, c2 = str(board.iloc[0]["name_acronym"]), str(board.iloc[1]["name_acronym"])
        print(f"\nHead-to-Head Sector Breakdown ({c1} vs {c2}):")
        print(compare_driver_sectors(mk, c1, c2).to_string(index=False))

