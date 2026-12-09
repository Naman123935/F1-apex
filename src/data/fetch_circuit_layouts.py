"""Fetch and normalize official F1 track outlines for all circuits in sector_profiles.csv."""

import json
import math
import os
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd


SECTOR_PROFILES_PATH = os.path.join("data", "processed", "sector_profiles.csv")
OUT_PATH = os.path.join("data", "processed", "circuit_layouts.json")


def _fetch_json(url: str) -> Optional[Dict[str, Any]]:
    req = urllib.request.Request(url, headers={"User-Agent": "F1-APEX/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError):
        return None


def _rotate_points(xs: np.ndarray, ys: np.ndarray, angle_deg: float) -> Tuple[np.ndarray, np.ndarray]:
    rad = math.radians(angle_deg)
    c, s = math.cos(rad), math.sin(rad)
    rx = xs * c - ys * s
    ry = xs * s + ys * c
    return rx, ry


def _resample_closed_loop(points: np.ndarray, n_pts: int = 240) -> np.ndarray:
    """Resample an ordered closed-loop track polyline to n_pts equidistant points."""
    if len(points) < 4:
        return points
    # Ensure closed loop
    pts = np.vstack([points, points[0]])
    diffs = np.diff(pts, axis=0)
    seg_lens = np.hypot(diffs[:, 0], diffs[:, 1])
    cum = np.concatenate([[0.0], np.cumsum(seg_lens)])
    total = cum[-1]
    if total <= 1e-6:
        return points
    target = np.linspace(0.0, total, n_pts, endpoint=False)
    rx = np.interp(target, cum, pts[:, 0])
    ry = np.interp(target, cum, pts[:, 1])
    return np.column_stack([rx, ry])


def _normalize_to_canvas(
    xs: List[float],
    ys: List[float],
    rotation_deg: float,
    corners_raw: Optional[List[Dict[str, Any]]] = None,
    width: float = 640.0,
    height: float = 380.0,
    pad: float = 38.0,
) -> Dict[str, Any]:
    x_arr = np.asarray(xs, dtype=float)
    y_arr = np.asarray(ys, dtype=float)
    # Standard F1 MultiViewer orientation: rotate by rotation_deg, invert Y for SVG coordinates
    rx, ry = _rotate_points(x_arr, y_arr, rotation_deg)
    ry = -ry

    pts = np.column_stack([rx, ry])
    pts = _resample_closed_loop(pts, n_pts=240)

    min_x, min_y = pts.min(axis=0)
    max_x, max_y = pts.max(axis=0)
    span_x = max(1e-6, max_x - min_x)
    span_y = max(1e-6, max_y - min_y)

    scale = min((width - 2 * pad) / span_x, (height - 2 * pad) / span_y)
    ox = (width - span_x * scale) / 2.0 - min_x * scale
    oy = (height - span_y * scale) / 2.0 - min_y * scale

    norm_pts = np.column_stack([pts[:, 0] * scale + ox, pts[:, 1] * scale + oy])

    norm_corners: List[Dict[str, Any]] = []
    if corners_raw:
        for c in corners_raw:
            tp = c.get("trackPosition") or {}
            cx, cy = tp.get("x"), tp.get("y")
            if cx is None or cy is None:
                continue
            rcx, rcy = _rotate_points(np.asarray([float(cx)]), np.asarray([float(cy)]), rotation_deg)
            rcy = -rcy
            nx = float(rcx[0] * scale + ox)
            ny = float(rcy[0] * scale + oy)
            # Find nearest normalized loop fraction [0..1]
            dists = np.hypot(norm_pts[:, 0] - nx, norm_pts[:, 1] - ny)
            idx = int(np.argmin(dists))
            norm_corners.append(
                {
                    "number": int(c.get("number", 0)),
                    "x": round(nx, 1),
                    "y": round(ny, 1),
                    "fraction": round(idx / len(norm_pts), 4),
                }
            )

    return {
        "viewBoxWidth": int(width),
        "viewBoxHeight": int(height),
        "points": [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in norm_pts],
        "corners": norm_corners,
    }


def fetch_from_multiviewer(circuit_key: int, preferred_year: int) -> Optional[Dict[str, Any]]:
    years = [preferred_year, 2025, 2024, 2023, 2022, 2021, 2019, 2018]
    seen = set()
    for yr in years:
        if yr in seen:
            continue
        seen.add(yr)
        data = _fetch_json(f"https://api.multiviewer.app/api/v1/circuits/{circuit_key}/{yr}")
        if data and len(data.get("x", [])) > 20 and len(data.get("y", [])) > 20:
            layout = _normalize_to_canvas(
                data["x"],
                data["y"],
                float(data.get("rotation", 0.0)),
                corners_raw=data.get("corners"),
            )
            layout["circuitKey"] = int(circuit_key)
            layout["circuitName"] = data.get("circuitName") or ""
            layout["source"] = f"MultiViewer ({yr})"
            return layout
    return None


def fetch_from_openf1_location(session_key: int, circuit_key: int, circuit_short_name: str) -> Optional[Dict[str, Any]]:
    """Fallback for custom/simulated OpenF1 sessions (e.g. 2026 Kuala Lumpur / Madring)."""
    laps = _fetch_json(f"https://api.openf1.org/v1/laps?session_key={session_key}")
    if not isinstance(laps, list) or not laps:
        return None
    # Pick a clean timed lap with date_start and lap_duration
    valid_laps = [l for l in laps if l.get("date_start") and l.get("lap_duration") and l.get("driver_number")]
    if not valid_laps:
        return None
    valid_laps.sort(key=lambda l: float(l["lap_duration"]))
    lap = valid_laps[0]
    drv = lap["driver_number"]
    start_iso = lap["date_start"]
    dur = float(lap["lap_duration"])
    loc = _fetch_json(
        f"https://api.openf1.org/v1/location?session_key={session_key}&driver_number={drv}&date>={start_iso}"
    )
    if not isinstance(loc, list) or len(loc) < 40:
        return None
    # Trim to single lap slice (~dur + 1s)
    xs = [float(p["x"]) for p in loc[: min(len(loc), int(dur * 4.0))] if p.get("x") is not None and p.get("y") is not None]
    ys = [float(p["y"]) for p in loc[: min(len(loc), int(dur * 4.0))] if p.get("x") is not None and p.get("y") is not None]
    if len(xs) < 40:
        return None
    layout = _normalize_to_canvas(xs, ys, rotation_deg=0.0)
    layout["circuitKey"] = int(circuit_key)
    layout["circuitName"] = circuit_short_name
    layout["source"] = f"OpenF1 Location (session {session_key})"
    return layout


def main() -> None:
    sp = pd.read_csv(SECTOR_PROFILES_PATH)
    circuits = (
        sp[["circuit_key", "circuitId", "circuit_short_name", "year", "session_key"]]
        .drop_duplicates()
        .sort_values(["circuit_short_name", "year"])
        .groupby("circuit_short_name")
        .last()
        .reset_index()
    )

    existing: Dict[str, Any] = {}
    if os.path.exists(OUT_PATH):
        with open(OUT_PATH, "r", encoding="utf-8") as f:
            existing = json.load(f)

    for _, row in circuits.iterrows():
        ck = int(row["circuit_key"])
        cid = int(row["circuitId"])
        cname = str(row["circuit_short_name"])
        yr = int(row["year"])
        skey = int(row["session_key"])

        key_str = str(ck)
        if key_str in existing and len(existing[key_str].get("points", [])) >= 100:
            existing[key_str]["circuitId"] = cid
            existing[key_str]["circuitShortName"] = cname
            continue

        layout = fetch_from_multiviewer(ck, yr)
        if layout is None:
            layout = fetch_from_openf1_location(skey, ck, cname)
        if layout is not None:
            layout["circuitId"] = cid
            layout["circuitShortName"] = cname
            existing[key_str] = layout
            print(f"[OK] {cname} (key={ck}, cid={cid}) <- {layout['source']} ({len(layout['points'])} pts)")
        else:
            print(f"[MISS] {cname} (key={ck}, cid={cid})")

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(existing, f, separators=(",", ":"))
    print(f"Saved {len(existing)} circuit layouts to {OUT_PATH}")


if __name__ == "__main__":
    main()

