import os
import pandas as pd

DATA_PATH = os.path.join("data", "raw", "output")
REPORTS_PATH = "reports"
os.makedirs(REPORTS_PATH, exist_ok=True)

if not os.path.exists(DATA_PATH):
    raise FileNotFoundError(f"Missing dataset folder: {os.path.abspath(DATA_PATH)}")

csv_files = sorted(f for f in os.listdir(DATA_PATH) if f.endswith(".csv"))

inventory_rows = []
missing_rows = []

for filename in csv_files:
    table_name = filename[:-4]
    file_path = os.path.join(DATA_PATH, filename)
    df = pd.read_csv(file_path, low_memory=False)

    inventory_rows.append({
        "table": table_name,
        "rows": len(df),
        "columns": len(df.columns),
        "duplicate_rows": int(df.duplicated().sum()),
    })

    null_counts = df.isnull().sum()
    for col, missing_cnt in null_counts[null_counts > 0].items():
        missing_rows.append({
            "table": table_name,
            "column": col,
            "missing_rows": int(missing_cnt),
            "missing_pct": round((missing_cnt / len(df)) * 100, 2),
        })

inventory_df = pd.DataFrame(inventory_rows)
missing_df = pd.DataFrame(missing_rows)

inventory_df.to_csv(os.path.join(REPORTS_PATH, "dataset_inventory.csv"), index=False)
missing_df.to_csv(os.path.join(REPORTS_PATH, "missing_values_report.csv"), index=False)

print("Saved reports to:", os.path.abspath(REPORTS_PATH))
print("\n=== Table Inventory ===")
print(inventory_df.to_string(index=False))

print("\n=== Top Missing Value Columns ===")
if missing_df.empty:
    print("No missing values detected.")
else:
    print(missing_df.sort_values(by="missing_pct", ascending=False).head(15).to_string(index=False))