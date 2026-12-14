"""Free, post-qualifying podium forecasts for the next scheduled Grand Prix."""
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from threading import Lock
from time import monotonic

import pandas as pd
import requests
from fastapi import APIRouter

from src.models.train_ranker_model import make_podium_regressor

router = APIRouter()
_lock = Lock()
_cached = {}
_expires = 0
FEATURES = ["grid", "driver_avg_finish_last5", "driver_podium_rate_last10"]


def fetch(endpoint, **params):
    response = requests.get("https://api.openf1.org/v1/" + endpoint, params=params, timeout=6)
    if response.status_code == 404:
        return []
    response.raise_for_status()
    return response.json()


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


@lru_cache(maxsize=2)
def training_data(year, round_start):
    data = pd.read_csv("data/processed/pre_race_podium.csv")
    races = pd.read_csv("data/processed/cleaned/races.csv")
    earlier = races.loc[races.date < round_start, "raceId"]
    data = data[data.raceId.isin(earlier) & (data.year >= 2010)].sort_values(["year", "round"])
    train = data[data.grid > 0]
    model = make_podium_regressor()
    model.fit(train[FEATURES].fillna({"driver_avg_finish_last5": 15, "driver_podium_rate_last10": 0}), -train.positionOrder)
    return model, data


def forecast(now):
    sessions = fetch("sessions", year=now.year, session_name="Race")
    future = [r for r in sessions if not r.get("is_cancelled") and timestamp(r["date_start"]) > now]
    if not future:
        future = [r for r in fetch("sessions", year=now.year + 1, session_name="Race")
                  if not r.get("is_cancelled") and timestamp(r["date_start"]) > now]
    if not future:
        return {"message": "Waiting for the next published race schedule."}
    race = min(future, key=lambda r: timestamp(r["date_start"]))
    result = {"race": race["location"], "start": race["date_start"], "message": "Waiting for the published qualifying grid."}
    if timestamp(race["date_start"]) - now > timedelta(days=4):
        return result
    qualifying = fetch("sessions", meeting_key=race["meeting_key"], session_name="Qualifying")
    if not qualifying or now <= timestamp(qualifying[0]["date_end"]) + timedelta(minutes=30):
        return result
    key = qualifying[0]["session_key"]
    grid = fetch("starting_grid", session_key=key)
    if len(grid) < 3:
        return result
    drivers = {d["driver_number"]: d for d in fetch("drivers", session_key=key)}
    model, history = training_data(now.year, race["date_start"][:10])
    local = pd.read_csv("data/processed/cleaned/drivers.csv")
    rows = []
    for entry in grid:
        driver = drivers.get(entry["driver_number"], {})
        ids = local.loc[local.code == driver.get("name_acronym"), "driverId"]
        form = history[history.driverId.isin(ids)]
        rows.append({"name": driver.get("full_name") or f"Car {entry['driver_number']}", "grid": entry["position"],
                     "driver_avg_finish_last5": form.positionOrder.tail(5).mean() if len(form) else 15,
                     "driver_podium_rate_last10": form.is_podium.tail(10).mean() if len(form) else 0})
    field = pd.DataFrame(rows)
    field["score"] = model.predict(field[FEATURES])
    result.update(message="Projected podium from the published grid and historical driver form.",
                  picks=field.nlargest(3, "score")[["name","grid"]].to_dict("records"))
    return result


@router.get("/api/upcoming")
def upcoming():
    global _cached, _expires
    with _lock:
        if monotonic() >= _expires:
            try:
                _cached = forecast(datetime.now(timezone.utc))
            except requests.RequestException:
                _cached = {"message": "OpenF1 is temporarily unavailable. Check back shortly."}
            _expires = monotonic() + 300
        return _cached
