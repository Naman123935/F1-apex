import os
import joblib
import numpy as np
import pandas as pd

from src.evaluation.explainability import PodiumExplainer, TyreExplainer
from src.models.train_ranker_model import impute_pre_race_features
from src.strategy.pit_strategy import (
    compare_strategy_scenarios,
    estimate_circuit_pit_loss,
    optimize_one_stop_window,
    optimize_two_stop_plans,
)

CLEAN_DIR = os.path.join("data", "processed", "cleaned")
RAW_DIR = CLEAN_DIR if os.path.exists(CLEAN_DIR) else os.path.join("data", "raw", "output")
PROC_DIR = os.path.join("data", "processed")
MODEL_DIR = "models"


def score_to_share(scores: np.ndarray) -> np.ndarray:
    shifted = scores - np.max(scores)
    exp_scores = np.exp(shifted)
    return exp_scores / np.sum(exp_scores)


def run_race_report(
    race_id: int,
    current_lap: int = 22,
    current_compound: str = "MEDIUM",
    current_age: int = 21,
    next_compound: str = "HARD",
):
    podium_bundle = joblib.load(os.path.join(MODEL_DIR, "race_model", "podium_xgb.joblib"))
    tyre_bundle = joblib.load(os.path.join(MODEL_DIR, "tyre_model", "degradation_xgb.joblib"))

    df = pd.read_csv(os.path.join(PROC_DIR, "pre_race_podium.csv"))
    drivers = pd.read_csv(os.path.join(RAW_DIR, "drivers.csv"), low_memory=False)
    races = pd.read_csv(os.path.join(RAW_DIR, "races.csv"), low_memory=False)
    laps = pd.read_csv(os.path.join(RAW_DIR, "lap_times.csv"), low_memory=False)

    race_df = df[(df["raceId"] == race_id) & (df["grid"] > 0)].copy()
    if race_df.empty:
        raise ValueError(f"No rows found for raceId={race_id}")

    train_ref = df[(df["year"] >= 2010) & (df["grid"] > 0)]
    race_df = impute_pre_race_features(race_df, train_ref=train_ref)

    raw_scores = podium_bundle["model"].predict(race_df[podium_bundle["features"]])
    race_df["pred_finish"] = np.clip(-raw_scores, 1.0, 22.0).round(2)
    race_df["rank_score"] = raw_scores
    race_df["relative_share"] = score_to_share(raw_scores)

    drivers["driver_name"] = drivers["forename"] + " " + drivers["surname"]
    ranked = (
        race_df.merge(drivers[["driverId", "driver_name"]], on="driverId", how="left")
        .sort_values(by="rank_score", ascending=False)
    )

    race_info = races[races["raceId"] == race_id].iloc[0]
    circuit_id = int(race_info["circuitId"])
    total_laps = (
        int(laps[laps["raceId"] == race_id]["lap"].max())
        if (laps["raceId"] == race_id).any()
        else 57
    )
    pit_loss = estimate_circuit_pit_loss(circuit_id)

    # 1. Race Podium Prediction + SHAP Explanation for P1 Favorite
    p1_driver_id = int(ranked.iloc[0]["driverId"])
    p1_name = str(ranked.iloc[0]["driver_name"])
    podium_exp = PodiumExplainer(podium_bundle["model"], podium_bundle["features"])
    p1_wf = podium_exp.explain_driver(race_df, p1_driver_id)

    # 2. Optimal 1-Stop Window + 2-Stop Search + Weather/Traffic Sensitivity
    opt_1stop = optimize_one_stop_window(
        model=tyre_bundle["model"],
        feature_cols=tyre_bundle["features"],
        ref_df=tyre_bundle["ref_df"],
        circuit_id=circuit_id,
        current_lap=current_lap,
        total_laps=total_laps,
        current_compound=current_compound,
        current_age=current_age,
        current_stint=1,
        pit_loss_s=pit_loss,
    )
    opt_2stop = optimize_two_stop_plans(
        model=tyre_bundle["model"],
        feature_cols=tyre_bundle["features"],
        ref_df=tyre_bundle["ref_df"],
        circuit_id=circuit_id,
        current_lap=current_lap,
        total_laps=total_laps,
        current_compound=current_compound,
        current_age=current_age,
        current_stint=1,
        pit_loss_s=pit_loss,
    )
    scenarios = compare_strategy_scenarios(
        model=tyre_bundle["model"],
        feature_cols=tyre_bundle["features"],
        ref_df=tyre_bundle["ref_df"],
        circuit_id=circuit_id,
        current_lap=current_lap,
        total_laps=total_laps,
        current_compound=current_compound,
        current_age=current_age,
        current_stint=1,
        pit_loss_s=pit_loss,
    )

    tyre_exp = TyreExplainer(tyre_bundle["model"], tyre_bundle["features"])
    pit_shap = tyre_exp.explain_pit_decision(
        ref_df=tyre_bundle["ref_df"],
        circuit_id=circuit_id,
        current_lap=current_lap,
        total_laps=total_laps,
        current_compound=current_compound,
        current_age=current_age,
        current_stint=1,
        next_compound=opt_1stop["optimal_next_compound"] or next_compound,
        pit_loss_s=pit_loss,
    )

    print(
        f"\nRace: {race_info['year']} {race_info['name']} "
        f"(raceId={race_id}, circuitId={circuit_id}, laps={total_laps})"
    )
    print("\nTop Podium Contenders (Expected-Finish XGBRegressor):")
    print(
        ranked[["driver_name", "grid", "quali_position", "pred_finish", "relative_share"]]
        .head(6)
        .to_string(index=False)
    )

    print(f"\nSHAP Explanation for Predicted P1 ({p1_name} | base={p1_wf['base_finish_pos']} -> pred={p1_wf['predicted_finish_pos']}):")
    print(p1_wf["waterfall"][["label", "value", "podium_push", "direction"]].head(6).to_string(index=False))

    print(
        f"\nOptimal 1-Stop Window @ Lap {current_lap}/{total_laps} "
        f"({current_compound}, age {current_age}, pit loss={pit_loss}s):"
    )
    print(f"  Recommendation: {opt_1stop['recommendation']}")
    print(f"  Best Pit Lap: Lap {opt_1stop['optimal_pit_lap']} -> {opt_1stop['optimal_next_compound']} "
          f"(Window: L{opt_1stop['pit_window_start']}-L{opt_1stop['pit_window_end']}, "
          f"Net Gain vs Stay Out: {opt_1stop['net_gain_vs_stay_out_s']:+.2f}s)")

    if not opt_2stop.empty:
        print("\nTop 3 Two-Stop Alternatives:")
        print(opt_2stop[["plan", "total_delta_s"]].head(3).to_string(index=False))

    print("\nStrategy Sensitivity (Traffic & Track Temperature):")
    print(scenarios.to_string(index=False))

    print("\nSHAP Breakdown of Pit Decision (Positive = Favors Pitting):")
    print(pit_shap["breakdown"].head(6).to_string(index=False))


if __name__ == "__main__":
    latest_race_id = int(pd.read_csv(os.path.join(PROC_DIR, "pre_race_podium.csv"))["raceId"].max())
    run_race_report(latest_race_id)
