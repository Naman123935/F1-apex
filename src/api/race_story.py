from functools import lru_cache
import json
from pathlib import Path

import pandas as pd
from fastapi import APIRouter, HTTPException

router = APIRouter()
ROOT = Path("data/processed")


@lru_cache(maxsize=1)
def tables():
    clean = ROOT / "cleaned"
    return tuple(pd.read_csv(clean / f"{name}.csv", usecols=cols) for name, cols in (
        ("lap_times", ["raceId", "driverId", "lap", "milliseconds"]),
        ("results", ["raceId", "driverId", "number", "position", "positionOrder", "positionText", "laps"]),
        ("drivers", ["driverId", "forename", "surname", "code"]),
        ("pit_stops", ["raceId", "driverId", "lap"]),
    ))


@lru_cache(maxsize=32)
def race_story(race_id):
    laps, results, names, stops = tables()
    field = results[results.raceId == race_id].merge(names, on="driverId")
    if field.empty:
        raise HTTPException(404, "Race unavailable")
    field = field.assign(position=pd.to_numeric(field.position, errors="coerce")).sort_values("positionOrder")
    timing = laps[laps.raceId == race_id]
    pits = stops[stops.raceId == race_id]
    profiles = pd.read_csv(ROOT / "sector_profiles.csv", usecols=["raceId","session_key","session_type"])
    keys = profiles.loc[(profiles.raceId == race_id) & (profiles.session_type == "Race"), "session_key"].unique()
    sectors = {}
    flags = {}
    if len(keys) == 1:
        cache = Path("data/raw/openf1_cache") / f"race_{int(keys[0])}"
        if (cache / "laps.csv").exists():
            cols = ["driver_number","lap_number","duration_sector_1","duration_sector_2","duration_sector_3"]
            for number, lap, *times in pd.read_csv(cache / "laps.csv", usecols=cols)[cols].dropna().itertuples(index=False, name=None):
                if all(t > 0 for t in times):
                    sectors.setdefault(int(number), {})[int(lap)] = times
        if (cache / "race_control.csv").exists():
            for row in pd.read_csv(cache / "race_control.csv").dropna(subset=["lap_number","flag"]).itertuples():
                flags.setdefault(int(row.lap_number), set()).add(str(row.flag))
    drivers, replay = [], []
    for row in field.itertuples():
        series = timing[timing.driverId == row.driverId].sort_values("lap")
        # Stop at a timing gap instead of making the next lap appear earlier.
        valid = []
        for lap in series.itertuples():
            if lap.lap != len(valid)+1 or not lap.milliseconds > 0 or len(valid) >= row.laps:
                break
            valid.append(int(lap.milliseconds))
        finish = int(row.position) if pd.notna(row.position) else None
        replay.append(dict(id=int(row.driverId), name=f"{row.forename} {row.surname}",
                           code=str(row.code) if pd.notna(row.code) else row.surname[:3].upper(),
                           finish=finish, laps=valid, completed=int(row.laps),
                           status=str(row.positionText)))
        if not finish or len(valid)<5 or len(valid)!=row.laps or len(series)!=row.laps:
            continue
        drivers.append(dict(id=row.driverId, name=f"{row.forename} {row.surname}", laps=valid,
                            stops=pits.loc[pits.driverId == row.driverId,"lap"].astype(int).tolist(),
                            sectors=sectors.get(row.number, {})))
    return {"drivers":drivers,"replay":replay,"layout":race_layouts().get(race_id),
            "flags":{lap:sorted(values) for lap,values in flags.items()}}


@lru_cache(maxsize=1)
def race_layouts():
    path = ROOT / "circuit_layouts.json"
    if not path.exists():
        return {}
    layouts = {v["circuitId"]: v for v in json.loads(path.read_text(encoding="utf8")).values()
               if v.get("circuitId") is not None}
    races = pd.read_csv(ROOT / "cleaned" / "races.csv", usecols=["raceId","circuitId"])
    return {r.raceId: layouts.get(r.circuitId) for r in races.itertuples()}


@router.get("/api/race/{race_id}/story")
def get_story(race_id: int):
    return race_story(race_id)
