export interface RaceMeta {
  raceId: number;
  year: number;
  round: number;
  name: string;
  date: string;
  circuitId: number;
  circuitName: string;
  country: string;
  totalLaps: number;
  pitLossS: number;
  hasSectors: boolean;
  meetingKey: number | null;
}

export interface ShapReason {
  feature: string;
  value: number | null;
  podium_push: number;
}

export interface GridDriverRow {
  pred_rank: number;
  driverId: number;
  code: string;
  driver_name: string;
  constructor_name: string;
  grid: number;
  quali_position: number;
  quali_gap_pole_pct: number;
  pred_finish: number;
  relative_share_pct: number;
  actual_position: number;
  is_podium: number;
  grid_gain_pred: number;
  top_shap: ShapReason[];
}

export interface GlobalImportanceRow {
  feature: string;
  label: string;
  mean_abs_shap_positions: number;
  share_pct: number;
}

export interface RacePredictionResponse {
  raceId: number;
  trainedThrough: number;
  gridHits: number;
  podiumHits: number;
  baseFinishPos: number;
  globalImportance: GlobalImportanceRow[];
  grid: GridDriverRow[];
}

export interface WaterfallRow {
  feature: string;
  label: string;
  value: number | null;
  finish_pos_shift: number;
  podium_push: number;
  direction: string;
}

export interface DriverShapResponse {
  driverId: number;
  baseFinishPos: number;
  predictedFinishPos: number;
  additivityError: number;
  waterfall: WaterfallRow[];
}

export interface PitCurvePoint {
  pit_lap: number;
  next_compound: string;
  is_legal_switch: boolean;
  stint2_laps: number;
  total_delta_s: number;
  gain_vs_stay_out_s: number;
}

export interface StrategyResponse {
  oneStop: {
    recommendation: string;
    stayOutDeltaS: number;
    optimalPitLap: number | null;
    optimalNextCompound: string | null;
    optimalTotalDeltaS: number;
    netGainVsStayOutS: number;
    pitWindowStart: number | null;
    pitWindowEnd: number | null;
    pitLossS: number;
    curve: PitCurvePoint[];
  };
  twoStopTop: {
    plan: string;
    pit1_lap: number;
    comp1: string;
    pit2_lap: number;
    comp2: string;
    total_delta_s: number;
  }[];
  scenarios: {
    scenario: string;
    track_temp_c: number;
    optimal_pit_lap: number | null;
    next_compound: string | null;
    net_gain_vs_stay_out_s: number;
    recommendation: string;
  }[];
  pitShap: {
    driver: string;
    feature: string;
    stay_minus_pit_s: number;
    favors: string;
  }[];
  wearCurves: {
    compound: string;
    tyre_age: number;
    delta_s: number;
  }[];
  weatherContext: {
    track_temperature: number;
    track_temp_anom: number;
    air_temperature: number;
    humidity: number;
    wind_speed: number;
    rainfall: number;
  };
}

export interface SectorLeaderRow {
  driver_number: number;
  name_acronym: string;
  full_name: string;
  team_name: string;
  actual_best_lap_s: number;
  theoretical_best_s: number;
  execution_gap_s: number;
  best_s1?: number | null;
  best_s2?: number | null;
  best_s3?: number | null;
  s1_gap_pct: number;
  s2_gap_pct: number;
  s3_gap_pct: number;
  max_i1_speed?: number | null;
  max_i2_speed?: number | null;
  max_st_speed: number | null;
  st_speed_diff: number | null;
  pred_race_pace_gap_pct: number;
  setup_profile: string;
}

export interface TrackCorner {
  number: number;
  x: number;
  y: number;
  fraction: number;
}

export interface TrackSectorInfo {
  id: "S1" | "S2" | "S3";
  label: string;
  startFrac: number;
  endFrac: number;
  fastest: { code: string; value: number } | null;
  duel: { aVal: number; bVal: number; delta: number; winner: string } | null;
}

export interface TrackSpeedTrapInfo {
  id: "I1" | "I2" | "ST";
  label: string;
  frac: number;
  fastest: { code: string; value: number } | null;
  duel: { aVal: number; bVal: number; delta: number; winner: string } | null;
}

export interface TrackLayoutData {
  viewBoxWidth: number;
  viewBoxHeight: number;
  points: [number, number][];
  corners: TrackCorner[];
  source: string;
  circuitName: string;
  s1EndFrac: number;
  s2EndFrac: number;
  sectors: TrackSectorInfo[];
  speedTraps: TrackSpeedTrapInfo[];
}

export interface SectorResponse {
  exactMatch: boolean;
  meetingKey: number;
  circuitName: string;
  year: number;
  leaderboard: SectorLeaderRow[];
  leaderShap: {
    code: string;
    basePaceGapPct: number;
    predictedRacePaceGapPct: number;
    waterfall: {
      feature: string;
      label: string;
      value: number | null;
      pace_gap_impact_pct: number;
      effect: string;
    }[];
  };
  headToHead: {
    driverA: string;
    driverB: string;
    rows: Record<string, string | number>[];
  };
  trackLayout: TrackLayoutData | null;
}

export interface AuditSummaryResponse {
  models: {
    name: string;
    algorithm: string;
    validation: string;
    headline: string;
    baseline: string;
  }[];
  cleaning: {
    table: string;
    raw_rows: number;
    clean_rows: number;
    rows_removed: number;
    raw_backslash_n: number;
    clean_backslash_n: number;
    issues_fixed: string;
  }[];
}

