import os
import pandas as pd

BASE = os.path.join("data", "raw", "output")

races = pd.read_csv(os.path.join(BASE, "races.csv"), low_memory=False)
stints = pd.read_csv(os.path.join(BASE, "tire_stints.csv"), low_memory=False)
weather = pd.read_csv(os.path.join(BASE, "weather.csv"), low_memory=False)

print("Races year range:", races["year"].min(), "to", races["year"].max())
print("Total unique seasons:", races["year"].nunique())

stint_races = races[races["raceId"].isin(stints["raceId"])]["year"].value_counts().sort_index()
print("\nRaces with tire_stints by year:")
print(stint_races.to_string())

weather_races = races[races["raceId"].isin(weather["raceId"])]["year"].value_counts().sort_index()
print("\nRaces with weather by year:")
print(weather_races.to_string())