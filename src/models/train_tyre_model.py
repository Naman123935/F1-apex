import os
import pandas as pd
import numpy as np
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_squared_error, r2_score

DATA_PATH = os.path.join("data", "processed", "clean_tyre_laps.csv")
df = pd.read_csv(DATA_PATH)

# Focus on dry slick compounds first
dry_compounds = ["SOFT", "MEDIUM", "HARD"]
dry_df = df[df["compound"].str.upper().isin(dry_compounds)].copy()

print(f"Total dry laps analyzed: {len(dry_df):,}")

# Fuel burn correction: ~0.035 seconds gained per lap driven in the Grand Prix
dry_df["fuel_corrected_lap_time"] = dry_df["lap_time_s"] + (0.035 * dry_df["lap"])

# Normalize lap times relative to each driver's initial laps in the stint (delta from baseline)
stint_baselines = dry_df.groupby(["raceId", "driverId", "stint"])["fuel_corrected_lap_time"].transform("min")
dry_df["delta_time_s"] = dry_df["fuel_corrected_lap_time"] - stint_baselines

# Cap extreme deltas to prevent lap traffic anomalies
dry_df = dry_df[dry_df["delta_time_s"] <= 3.5].copy()

results = []

print("\n" + "="*50)
print("     TYRE DEGRADATION ANALYSIS BY COMPOUND")
print("="*50)

for compound in dry_compounds:
    sub = dry_df[dry_df["compound"].str.upper() == compound]
    if len(sub) < 100:
        continue
    
    X = sub[["tyre_age"]].values
    y = sub["delta_time_s"].values
    
    reg = Ridge(alpha=1.0)
    reg.fit(X, y)
    
    slope_per_lap = reg.coef_[0]
    preds = reg.predict(X)
    rmse = np.sqrt(mean_squared_error(y, preds))
    
    results.append({
        "compound": compound,
        "laps_count": len(sub),
        "degradation_sec_per_lap": round(slope_per_lap, 4),
        "est_10_lap_drop": round(slope_per_lap * 10, 3),
        "rmse": round(rmse, 3)
    })

res_df = pd.DataFrame(results)
print(res_df.to_string(index=False))

# Sanity Check on physics: Soft should degrade faster than Medium, Medium faster than Hard
soft_deg = res_df.loc[res_df["compound"] == "SOFT", "degradation_sec_per_lap"].values[0]
hard_deg = res_df.loc[res_df["compound"] == "HARD", "degradation_sec_per_lap"].values[0]

if soft_deg > hard_deg:
    print("\n[VALIDATED]: Physics sanity check passed (Soft degradation > Hard degradation).")
else:
    print("\n[WARNING]: Degradation rates inverted. Check compound tagging or filtering.")