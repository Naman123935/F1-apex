import os
import joblib
import numpy as np
import pandas as pd

from src.evaluation.explainability import PodiumExplainer, TyreExplainer
from src.models.train_ranker_model import impute_pre_race_features
from src.prediction.sector_intelligence import (
    SectorExplainer,
    analyze_weekend_sectors,
    compare_driver_sectors,
)
from src.strategy.pit_strategy import (
    compare_strategy_scenarios,
    evaluate_pit_option,
    optimize_one_stop_window,
    optimize_two_stop_plans,
)


def run_verification():
    podium_bundle = joblib.load(os.path.join("models", "race_model", "podium_xgb.joblib"))
    tyre_bundle = joblib.load(os.path.join("models", "tyre_model", "degradation_xgb.joblib"))

    # 1. Verify Podium TreeSHAP additivity & head-to-head consistency
    df_p = pd.read_csv(os.path.join("data", "processed", "pre_race_podium.csv"))
    latest_rid = int(df_p["raceId"].max())
    race_df = df_p[(df_p["raceId"] == latest_rid) & (df_p["grid"] > 0)].copy()
    race_df = impute_pre_race_features(race_df, train_ref=df_p[df_p["year"] >= 2010])

    p_exp = PodiumExplainer(podium_bundle["model"], podium_bundle["features"])
    shap_shifts, preds = p_exp.explain_matrix(race_df)
    max_podium_err = float(np.max(np.abs((p_exp.base_finish_pos + shap_shifts.sum(axis=1)) - preds)))
    assert max_podium_err < 5e-3, f"Podium SHAP additivity failed: {max_podium_err}"

    d1, d2 = int(race_df["driverId"].iloc[0]), int(race_df["driverId"].iloc[1])
    wf1 = p_exp.explain_driver(race_df, d1)
    h2h = p_exp.compare_drivers(race_df, d1, d2)
    assert wf1["additivity_error"] < 5e-3
    assert not h2h.empty
    global_imp = p_exp.global_importance(race_df)
    assert abs(global_imp["share_pct"].sum() - 100.0) < 0.2

    # 2. Verify Tyre Ensemble Exact TreeSHAP additivity & grouping
    t_exp = TyreExplainer(tyre_bundle["model"], tyre_bundle["features"])
    sample_laps = tyre_bundle["ref_df"].head(50)
    grouped_shap, lap_preds, max_tyre_err = t_exp.explain_laps(sample_laps)
    assert max_tyre_err < 1e-5, f"Tyre SHAP additivity failed: {max_tyre_err}"
    assert list(grouped_shap.columns) == tyre_bundle["features"]

    single_wf = t_exp.explain_single_lap(sample_laps.iloc[[0]])
    assert single_wf["additivity_error"] < 1e-5

    # 3. Verify Pit Strategy Optimizer invariants & edge cases
    ref_df = tyre_bundle["ref_df"]
    cid = int(ref_df["circuitId"].iloc[0])

    # Edge case: final lap -> FINISH
    fin = evaluate_pit_option(
        tyre_bundle["model"], tyre_bundle["features"], ref_df, cid,
        current_lap=57, total_laps=57, current_compound="MEDIUM",
        current_age=25, current_stint=1, next_compound="HARD", pit_loss_s=20.0,
    )
    assert fin["recommendation"] == "FINISH"

    # Optimal 1-stop sweep checks F1 legal compound rule (stint 1 SOFT cannot switch to SOFT)
    opt1 = optimize_one_stop_window(
        tyre_bundle["model"], tyre_bundle["features"], ref_df, cid,
        current_lap=12, total_laps=57, current_compound="SOFT",
        current_age=12, current_stint=1, pit_loss_s=20.0,
    )
    assert opt1["optimal_next_compound"] in ("MEDIUM", "HARD"), f"Illegal stint-1 switch: {opt1}"
    assert opt1["pit_window_start"] <= opt1["optimal_pit_lap"] <= opt1["pit_window_end"]
    assert not opt1["curve_df"].empty

    # Consistency check: evaluate_pit_option with include_compound_offset=True at current_lap matches curve_df
    pit_now = evaluate_pit_option(
        tyre_bundle["model"], tyre_bundle["features"], ref_df, cid,
        current_lap=12, total_laps=57, current_compound="SOFT",
        current_age=12, current_stint=1, next_compound="HARD", pit_loss_s=20.0,
        include_compound_offset=True,
    )
    curve_row = opt1["curve_df"][(opt1["curve_df"]["pit_lap"] == 12) & (opt1["curve_df"]["next_compound"] == "HARD")].iloc[0]
    assert abs(pit_now["pit_now_delta_s"] - curve_row["total_delta_s"]) < 0.05

    # 2-stop plan check
    opt2 = optimize_two_stop_plans(
        tyre_bundle["model"], tyre_bundle["features"], ref_df, cid,
        current_lap=12, total_laps=57, current_compound="SOFT",
        current_age=12, current_stint=1, pit_loss_s=20.0,
    )
    assert not opt2.empty
    assert opt2["total_delta_s"].is_monotonic_increasing

    # Scenario sensitivity & pit SHAP check
    scen = compare_strategy_scenarios(
        tyre_bundle["model"], tyre_bundle["features"], ref_df, cid,
        current_lap=18, total_laps=57, current_compound="SOFT",
        current_age=18, current_stint=1, pit_loss_s=20.0,
    )
    assert len(scen) == 4
    pit_shap = t_exp.explain_pit_decision(
        ref_df, cid, current_lap=18, total_laps=57,
        current_compound="SOFT", current_age=18, current_stint=1,
        next_compound="HARD", pit_loss_s=20.0,
    )
    assert pit_shap["additivity_error"] < 1e-5

    # 4. Verify Sector Intelligence & exact analytical SHAP
    profiles = pd.read_csv(os.path.join("data", "processed", "sector_profiles.csv"))
    q_prof = profiles[profiles["session_type"] == "Qualifying"].sort_values(["year", "race_date", "meeting_key"])
    latest_mk = int(q_prof.iloc[-1]["meeting_key"])
    board = analyze_weekend_sectors(meeting_key=latest_mk)
    assert not board.empty and "setup_profile" in board.columns
    s_exp = SectorExplainer()
    _, _, max_sec_err = s_exp.explain_rows(q_prof[q_prof["meeting_key"] == latest_mk])
    assert max_sec_err < 1e-10, f"Sector SHAP additivity failed: {max_sec_err}"
    h2h_sec = compare_driver_sectors(latest_mk, str(board.iloc[0]["name_acronym"]), str(board.iloc[1]["name_acronym"]))
    assert h2h_sec["metric"].nunique() == 8

    print("ALL VERIFICATION CHECKS PASSED!")
    print(f"  Podium TreeSHAP max additivity error: {max_podium_err:.2e}")
    print(f"  Tyre Ensemble TreeSHAP max error:     {max_tyre_err:.2e}")
    print(f"  Sector Linear SHAP max error:         {max_sec_err:.2e}")
    print(f"  1-Stop Optimal Lap (SOFT @ L12):      L{opt1['optimal_pit_lap']} -> {opt1['optimal_next_compound']} (window L{opt1['pit_window_start']}-L{opt1['pit_window_end']})")
    print(f"  2-Stop Best Plan (SOFT @ L12):        {opt2.iloc[0]['plan']} ({opt2.iloc[0]['total_delta_s']}s)")


if __name__ == "__main__":
    run_verification()
