
import os
import pandas as pd

DATA_PATH = "data/raw/output"

print("Checking F1 APEX dataset...\n")

if not os.path.exists(DATA_PATH):
    print("Dataset folder not found!")
else:
    files = os.listdir(DATA_PATH)

    csv_files = [f for f in files if f.endswith(".csv")]

    print("CSV files found:", len(csv_files))
    print("\nAvailable datasets:\n")

    for file in csv_files:
        path = os.path.join(DATA_PATH, file)
        df = pd.read_csv(path)

        print("------------------------------")
        print("File:", file)
        print("Rows:", len(df))
        print("Columns:", len(df.columns))
        print("Column names:", list(df.columns))
