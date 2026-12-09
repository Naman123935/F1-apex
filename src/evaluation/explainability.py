import numpy as np
import pandas as pd
import shap

from src.strategy.pit_strategy import (
    build_stint_feature_frame,
    resolve_circuit_weather_context,
)

PODIUM_FEATURE_LABELS = {
    "grid": "Starting Grid Position",
    "inv_grid": "Grid Front-Row Leverage (1 / Grid)",
    "quali_position": "Qualifying Position",
    "inv_quali": "Qualifying Speed Leverage (1 / Quali)",
    "grid_penalty_delta": "Grid Penalty / Promotion Delta",
    "quali_gap_pole_pct": "Qualifying Pace Gap to Pole (%)",
    "driver_points_share": "Driver Championship Points Share",
    "prev_driver_standing": "Driver Championship Standing",
    "driver_avg_finish_last5": "Driver Recent Form (Last 5 Avg Finish)",
    "driver_podium_rate_last10": "Driver Podium Rate (Last 10 Races)",
    "constructor_points_share": "Constructor Championship Points Share",
    "prev_constructor_standing": "Constructor Championship Standing",
    "constructor_avg_finish_last5": "Constructor Recent Form (Last 10 Avg)",
    "constructor_podium_rate_last10": "Constructor Podium Rate (Last 10)",
}

TYRE_FEATURE_LABELS = {
    "compound": "Tyre Compound",
    "circuitId": "Circuit Characteristics",
    "tyre_age": "Tyre Age (Laps)",
    "tyre_age_sq": "Non-Linear Tyre Wear (Age^2)",
    "tyre_age_log": "Early Tyre Warm-Up / Grip Curve (log Age)",
    "stint_lap": "Current Stint Lap",
    "tyre_age_at_start": "Pre-Scrubbed Tyre Age at Stint Start",
    "is_fresh_tyre": "Fresh vs Scrubbed Tyre Set",
    "age_x_stint": "Tyre Age x Stint Interaction",
    "stint_number": "Stint Number",
    "race_progress": "Race Distance Progress (%)",
    "gap_ahead_s": "Gap to Car Ahead (s)",
    "in_traffic": "Dirty-Air Traffic (<1.5s Gap)",
    "track_temperature": "Track Temperature (C)",
    "track_temp_anom": "Track Temp vs Circuit Norm (C)",
    "air_temperature": "Air Temperature (C)",
    "humidity": "Relative Humidity (%)",
    "wind_speed": "Wind Speed (m/s)",
    "rainfall": "Wet / Rainfall Indicator",
    "track_temp_delta": "Track Temp Drift Since Race Start (C)",
}


def _strip_sklearn_prefix(col_name: str) -> str:
    if "__" in col_name:
        return col_name.split("__", 1)[1]
    return col_name


class PodiumExplainer:
    """Exact TreeSHAP explainer for the pre-race expected-finish XGBRegressor."""

    def __init__(self, model, feature_cols: list[str]):
        self.model = model
        self.feature_cols = list(feature_cols)
        self.explainer = shap.TreeExplainer(self.model)
        # Model predicts -positionOrder, so flip sign for human-intuitive finish position
        self.base_finish_pos = float(-np.ravel(self.explainer.expected_value)[0])

    def explain_matrix(self, df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
        """Returns (shap_position_shifts, predicted_finish_positions).

        Negative shift means pushing toward P1 (better finish); positive shift means
        pushing toward the back of the field.
        """
        X = df[self.feature_cols]
        raw_preds = self.model.predict(X)
        raw_shap = np.asarray(self.explainer.shap_values(X), dtype=float)
        # Refresh expected_value after shap_values in case shap initializes it lazily
        self.base_finish_pos = float(-np.ravel(self.explainer.expected_value)[0])
        return -raw_shap, -raw_preds

    def global_importance(self, df: pd.DataFrame) -> pd.DataFrame:
        """Computes mean |SHAP| position impact across a dataset."""
        shap_shifts, _ = self.explain_matrix(df)
        mean_abs = np.mean(np.abs(shap_shifts), axis=0)
        total = max(float(mean_abs.sum()), 1e-12)
        rows = []
        for feat, imp in zip(self.feature_cols, mean_abs):
            rows.append(
                {
                    "feature": feat,
                    "label": PODIUM_FEATURE_LABELS.get(feat, feat),
                    "mean_abs_shap_positions": round(float(imp), 4),
                    "share_pct": round(float(imp / total * 100.0), 2),
                }
            )
        return pd.DataFrame(rows).sort_values("mean_abs_shap_positions", ascending=False).reset_index(drop=True)

    def explain_driver(self, race_df: pd.DataFrame, driver_id: int) -> dict:
        """Returns a verified waterfall breakdown explaining one driver's predicted finish."""
        row = race_df[race_df["driverId"] == driver_id]
        if row.empty:
            raise ValueError(f"driverId={driver_id} not found in race_df")
        row = row.iloc[[0]]

        shap_shifts, preds = self.explain_matrix(row)
        shifts = shap_shifts[0]
        pred_pos = float(preds[0])
        additivity_err = abs((self.base_finish_pos + float(shifts.sum())) - pred_pos)

        items = []
        for feat, val, sh in zip(self.feature_cols, row[self.feature_cols].iloc[0].values, shifts):
            # rank_push > 0 means this feature improved the driver's predicted finish
            rank_push = -float(sh)
            items.append(
                {
                    "feature": feat,
                    "label": PODIUM_FEATURE_LABELS.get(feat, feat),
                    "value": round(float(val), 4) if pd.notna(val) else np.nan,
                    "finish_pos_shift": round(float(sh), 4),
                    "podium_push": round(rank_push, 4),
                    "direction": "Helps Podium" if rank_push > 0 else "Hurts Podium",
                }
            )

        wf_df = pd.DataFrame(items).sort_values("podium_push", key=lambda s: s.abs(), ascending=False).reset_index(drop=True)
        return {
            "driverId": int(driver_id),
            "base_finish_pos": round(self.base_finish_pos, 3),
            "predicted_finish_pos": round(pred_pos, 3),
            "additivity_error": float(additivity_err),
            "waterfall": wf_df,
        }

    def compare_drivers(self, race_df: pd.DataFrame, driver_a_id: int, driver_b_id: int) -> pd.DataFrame:
        """Explains why driver A is predicted ahead of or behind driver B feature-by-feature."""
        exp_a = self.explain_driver(race_df, driver_a_id)["waterfall"].set_index("feature")
        exp_b = self.explain_driver(race_df, driver_b_id)["waterfall"].set_index("feature")
        merged = pd.DataFrame(
            {
                "label": exp_a["label"],
                "value_a": exp_a["value"],
                "value_b": exp_b["value"],
                "push_a": exp_a["podium_push"],
                "push_b": exp_b["podium_push"],
                "advantage_a_over_b": (exp_a["podium_push"] - exp_b["podium_push"]).round(4),
            }
        ).reset_index()
        return merged.sort_values("advantage_a_over_b", key=lambda s: s.abs(), ascending=False).reset_index(drop=True)


class TyreExplainer:
    """Exact linear-additive TreeSHAP explainer for the VotingRegressor tyre pipeline.

    Because Shapley values are linear over model outputs, averaging exact TreeSHAP
    attributions across each tree member of VotingRegressor yields the exact Shapley
    attribution of the full ensemble, then aggregates one-hot encoded categoricals back
    to original domain features.
    """

    def __init__(self, pipeline, feature_cols: list[str]):
        self.pipeline = pipeline
        self.feature_cols = list(feature_cols)
        self.prep = self.pipeline.named_steps["prep"]
        self.ensemble = self.pipeline.named_steps["model"]
        self.encoded_names = [_strip_sklearn_prefix(c) for c in self.prep.get_feature_names_out()]

        self.estimators = list(self.ensemble.named_estimators_.values())
        self.explainers = [shap.TreeExplainer(est) for est in self.estimators]
        self.base_delta_s = float(np.mean([np.ravel(ex.expected_value)[0] for ex in self.explainers]))

    def _group_encoded_shap(self, shap_enc: np.ndarray) -> pd.DataFrame:
        """Aggregates one-hot encoded columns (compound_*, circuitId_*) back to original features."""
        grouped = {feat: np.zeros(shap_enc.shape[0], dtype=float) for feat in self.feature_cols}
        for col_idx, enc_name in enumerate(self.encoded_names):
            if enc_name in grouped:
                grouped[enc_name] += shap_enc[:, col_idx]
            else:
                prefix = enc_name.split("_", 1)[0]
                if prefix in grouped:
                    grouped[prefix] += shap_enc[:, col_idx]
        return pd.DataFrame(grouped)

    def explain_laps(self, df: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray, float]:
        """Returns (grouped_shap_df, predictions, max_additivity_error)."""
        X = df[self.feature_cols]
        X_enc = self.prep.transform(X)
        preds = self.pipeline.predict(X)

        sv_total = np.zeros_like(X_enc, dtype=float)
        for ex in self.explainers:
            sv_total += np.asarray(ex.shap_values(X_enc), dtype=float)
        sv_ens = sv_total / len(self.explainers)

        # Refresh expected_value after shap_values so XGBoost TreeSHAP baseline is exact
        self.base_delta_s = float(np.mean([np.ravel(ex.expected_value)[0] for ex in self.explainers]))
        grouped_df = self._group_encoded_shap(sv_ens)
        max_err = float(np.max(np.abs((self.base_delta_s + grouped_df.sum(axis=1).values) - preds)))
        return grouped_df, preds, max_err

    def explain_single_lap(self, row_df: pd.DataFrame) -> dict:
        """Explains one tyre lap's predicted delta_time_s feature by feature."""
        single = row_df.iloc[[0]]
        grouped_df, preds, max_err = self.explain_laps(single)
        shap_vals = grouped_df.iloc[0]

        items = []
        for feat in self.feature_cols:
            sh = float(shap_vals[feat])
            items.append(
                {
                    "feature": feat,
                    "label": TYRE_FEATURE_LABELS.get(feat, feat),
                    "value": single[feat].iloc[0],
                    "delta_impact_s": round(sh, 4),
                    "effect": "Slower (More Wear/Drag)" if sh > 0 else "Faster",
                }
            )
        wf_df = pd.DataFrame(items).sort_values("delta_impact_s", key=lambda s: s.abs(), ascending=False).reset_index(drop=True)
        return {
            "base_delta_s": round(self.base_delta_s, 4),
            "predicted_delta_s": round(float(preds[0]), 4),
            "additivity_error": max_err,
            "waterfall": wf_df,
        }

    def explain_pit_decision(
        self,
        ref_df: pd.DataFrame,
        circuit_id: int,
        current_lap: int,
        total_laps: int,
        current_compound: str,
        current_age: int,
        current_stint: int,
        next_compound: str,
        pit_loss_s: float,
        gap_ahead_s: float = 5.0,
        track_temp_override: float | None = None,
    ) -> dict:
        """Breaks down the cumulative SHAP difference between STAY OUT and PIT NOW."""
        weather_ctx = resolve_circuit_weather_context(ref_df, circuit_id, track_temp_override=track_temp_override)
        stay_df = build_stint_feature_frame(
            self.feature_cols, circuit_id, current_compound.upper(), current_lap + 1, total_laps,
            total_laps, current_age + 1, current_stint, weather_ctx, gap_ahead_s,
        )
        pit_df = build_stint_feature_frame(
            self.feature_cols, circuit_id, next_compound.upper(), current_lap + 1, total_laps,
            total_laps, 1, current_stint + 1, weather_ctx, gap_ahead_s,
        )

        stay_shap, stay_preds, err_s = self.explain_laps(stay_df)
        pit_shap, pit_preds, err_p = self.explain_laps(pit_df)

        # Positive (stay - pit) means staying out is slower (favors pitting)
        diff_by_feat = (stay_shap.sum(axis=0) - pit_shap.sum(axis=0)).to_dict()
        rows = [
            {
                "driver": TYRE_FEATURE_LABELS.get(feat, feat),
                "feature": feat,
                "stay_minus_pit_s": round(float(val), 3),
                "favors": "PIT NOW" if val > 0 else "STAY OUT",
            }
            for feat, val in diff_by_feat.items()
        ]
        rows.append(
            {
                "driver": "Pit-Lane Time Loss Penalty",
                "feature": "pit_loss_s",
                "stay_minus_pit_s": round(-float(pit_loss_s), 3),
                "favors": "STAY OUT",
            }
        )
        breakdown = pd.DataFrame(rows).sort_values("stay_minus_pit_s", key=lambda s: s.abs(), ascending=False).reset_index(drop=True)
        return {
            "stay_out_tyre_delta_s": round(float(stay_preds.sum()), 2),
            "pit_now_total_delta_s": round(float(pit_preds.sum()) + float(pit_loss_s), 2),
            "net_gain_if_pit_s": round(float(stay_preds.sum()) - (float(pit_preds.sum()) + float(pit_loss_s)), 2),
            "additivity_error": max(err_s, err_p),
            "breakdown": breakdown,
        }
