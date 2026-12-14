# F1 APEX — Formula 1 race replay and strategy simulator

Pick a Grand Prix and inspect the predicted podium. Reveal the finish to see whether the forecast beat a simple benchmark: picking the first three starters. Each replay trains on earlier seasons and explains individual predictions. The strategy simulator also compares one-stop and two-stop pit plans.

**Try it with Docker:** Run `docker build -t f1-apex .` followed by `docker run --rm -p 8000:8000 f1-apex`. Open http://localhost:8000.

---

## Core ML Models & Verified Performance

| Module | Algorithm | Validation Protocol | Observed Performance |
|---|---|---|---|
| **Race Finish & Podium Predictor** | `XGBRegressor` | 2018–2026 Walk-Forward (`189` races) | At least two podium drivers correct in 157/189 races; starting grid 154/189 |
| **Tyre Degradation Ensemble** | `VotingRegressor` (`HistGBR + XGB Huber + RF`) | 2023–2025 -> 2026 OOS (`16,743` green-flag laps across `70,789` OpenF1 laps) | **0.7576 s/lap MAE** \| `R² = 0.2102` \| **85.26%** within `±1.5s` |
| **Sector-to-Race Pace Predictor** | `VotingRegressor` (`Ridge + HuberRegressor`) | 2024–2025 -> 2026 OOS (`451` Quali -> Race pairs) | **0.5864% MAE** \| `R² = 0.7000` \| **0.872 Spearman** |

Every prediction is paired with exact **TreeSHAP** (`models/race_model`, `models/tyre_model`) or analytical linear **SHAP** (`models/sector_model`) feature attributions.

---

## Architecture & Tech Stack

- **Backend Inference API (`src/api/server.py`):** FastAPI + Pydantic serving predictions, SHAP breakdowns, 1-stop / 2-stop pit-window optimization sweeps, and OpenF1 qualifying sector + speed trap telemetry (`I1`, `I2`, `ST`) mapped onto **26 official F1 circuit outlines** (`data/processed/circuit_layouts.json`).
- **Frontend (`app/`):** Vite + React + TypeScript, Tailwind CSS, **GSAP** + ScrollTrigger, **Lenis** smooth scroll, **Howler.js** pit-wall sound cues, and an interactive **HTML5 Canvas** pit-window mini-game (`ApexCanvasGame`).
- **Dual Mode Experience:** Instant **F1 Fan** (streamlined race takeaways) and **F1 Addict** (full TreeSHAP, S1/S2/S3 telemetry, and audit views) toggle in the top header.

---

## Project Structure

```text
F1-apex/
├── app/                     # Vite + React + TypeScript + Tailwind frontend
├── data/
│   ├── processed/           # Mirror-cleaned tables (753,108 rows), OpenF1 tyres, 26 track outlines
│   └── raw/                 # Excluded from Git via .gitignore
├── models/
│   ├── race_model/          # podium_xgb.joblib
│   ├── tyre_model/          # degradation_xgb.joblib
│   └── sector_model/        # sector_pace_model.joblib
├── reports/                 # Cleaning & audit summaries
├── src/
│   ├── api/                 # FastAPI inference + static SPA server
│   ├── data/                # Canonical cleaning & circuit layout scripts
│   ├── evaluation/          # TreeSHAP & walk-forward verification
│   ├── features/            # Leak-free pre-race, OpenF1 tyre & sector features
│   ├── models/              # Multi-algorithm benchmarking & training
│   ├── prediction/          # Sector intelligence & race prediction
│   └── strategy/            # Dynamic 1-stop & 2-stop pit-window optimizer
├── Dockerfile               # Production Node + Python container build
├── requirements.txt
└── .gitignore
```

---

## Run Locally

### 1. Install Python Dependencies
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Build Frontend
```bash
cd app
npm install
npm run build
cd ..
```

### 3. Start Full-Stack Server
```bash
uvicorn src.api.server:app --host 127.0.0.1 --port 8000
```

