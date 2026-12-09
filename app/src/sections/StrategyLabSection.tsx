import { useId, useMemo, useState } from "react";
import { Flame, Gauge, Thermometer, Timer } from "lucide-react";
import type { ViewMode } from "../components/Navbar";
import type { StrategyResponse } from "../types/telemetry";

interface StrategyLabSectionProps {
  totalLaps: number;
  currentLap: number;
  currentCompound: string;
  currentAge: number;
  gapAheadS: number;
  trackTemp: number | null;
  onChangeLap: (v: number) => void;
  onChangeCompound: (c: string) => void;
  onChangeAge: (v: number) => void;
  onChangeTraffic: (gap: number) => void;
  onChangeTrackTemp: (t: number) => void;
  strategy: StrategyResponse | null;
  loading: boolean;
  mode: ViewMode;
}

const COMP_META: Record<string, { color: string; bg: string; shortLabel: string; fanHint: string }> = {
  SOFT: { color: "#E10600", bg: "bg-[#E10600]/15 border-[#E10600]", shortLabel: "SOFT", fanHint: "Fastest grip, short life" },
  MEDIUM: { color: "#F5A623", bg: "bg-[#F5A623]/15 border-[#F5A623]", shortLabel: "MED", fanHint: "All-round tyre" },
  HARD: { color: "#E5E7EB", bg: "bg-white/10 border-white/60", shortLabel: "HARD", fanHint: "Longest life" },
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function StrategyLabSection({
  totalLaps,
  currentLap,
  currentCompound,
  currentAge,
  gapAheadS,
  trackTemp,
  onChangeLap,
  onChangeCompound,
  onChangeAge,
  onChangeTraffic,
  onChangeTrackTemp,
  strategy,
  loading,
  mode,
}: StrategyLabSectionProps) {
  const [hoverLap, setHoverLap] = useState<number | null>(null);
  const clipPitId = useId();
  const clipWearId = useId();

  const isFan = mode === "fan";
  const effectiveTemp = trackTemp ?? strategy?.weatherContext.track_temperature ?? 35;

  const pitChart = useMemo(() => {
    if (!strategy || strategy.oneStop.curve.length === 0) return null;
    const curve = strategy.oneStop.curve.filter((c) => c.is_legal_switch);
    if (curve.length === 0) return null;
    const comps = Array.from(new Set(curve.map((c) => c.next_compound)));
    const laps = Array.from(new Set(curve.map((c) => c.pit_lap))).sort((a, b) => a - b);
    const minLap = laps[0];
    const maxLap = laps[laps.length - 1];
    const stayOut = strategy.oneStop.stayOutDeltaS;

    const vals = curve.map((c) => (isFan ? stayOut - c.total_delta_s : c.total_delta_s));
    const span = Math.max(0.5, Math.max(...vals) - Math.min(...vals));
    const minY = Math.min(...vals) - span * 0.14;
    const maxY = Math.max(...vals) + span * 0.14;

    const W = 680;
    const H = 232;
    const padL = 56;
    const padR = 28;
    const padT = 20;
    const padB = 32;

    const xOf = (lap: number) =>
      padL + ((clamp(lap, minLap, maxLap) - minLap) / Math.max(1, maxLap - minLap)) * (W - padL - padR);
    const yOf = (val: number) =>
      padT + (1 - (clamp(val, minY, maxY) - minY) / Math.max(0.1, maxY - minY)) * (H - padT - padB);

    const series = comps.map((comp) => {
      const pts = curve
        .filter((c) => c.next_compound === comp)
        .sort((a, b) => a.pit_lap - b.pit_lap);
      const path = pts
        .map((p, idx) => {
          const yVal = isFan ? stayOut - p.total_delta_s : p.total_delta_s;
          return `${idx === 0 ? "M" : "L"}${xOf(p.pit_lap).toFixed(1)},${yOf(yVal).toFixed(1)}`;
        })
        .join(" ");
      return { comp, pts, path, color: COMP_META[comp]?.color ?? "#fff" };
    });

    const hoveredRows = hoverLap !== null ? curve.filter((c) => c.pit_lap === hoverLap) : [];

    const wStart =
      strategy.oneStop.pitWindowStart !== null ? clamp(strategy.oneStop.pitWindowStart, minLap, maxLap) : null;
    const wEnd = strategy.oneStop.pitWindowEnd !== null ? clamp(strategy.oneStop.pitWindowEnd, minLap, maxLap) : null;
    const optLap =
      strategy.oneStop.optimalPitLap !== null ? clamp(strategy.oneStop.optimalPitLap, minLap, maxLap) : null;

    let optYVal: number | null = null;
    if (optLap !== null && strategy.oneStop.optimalNextCompound) {
      const match = curve.find(
        (c) => c.pit_lap === strategy.oneStop.optimalPitLap && c.next_compound === strategy.oneStop.optimalNextCompound
      );
      if (match) optYVal = isFan ? stayOut - match.total_delta_s : match.total_delta_s;
    }

    const midLap = Math.round((minLap + maxLap) / 2);
    const xTicks = Array.from(new Set([minLap, midLap, maxLap]));

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      minLap,
      maxLap,
      minY,
      maxY,
      xOf,
      yOf,
      series,
      laps,
      hoveredRows,
      wStart,
      wEnd,
      optLap,
      optYVal,
      xTicks,
      stayOut,
    };
  }, [strategy, hoverLap, isFan]);

  const wearChart = useMemo(() => {
    if (!strategy || strategy.wearCurves.length === 0) return null;
    const pts = strategy.wearCurves;
    const span = Math.max(0.2, Math.max(...pts.map((p) => p.delta_s)) - Math.min(...pts.map((p) => p.delta_s)));
    const minY = Math.min(...pts.map((p) => p.delta_s)) - span * 0.12;
    const maxY = Math.max(...pts.map((p) => p.delta_s)) + span * 0.14;
    const W = 460;
    const H = 212;
    const padL = 56;
    const padR = 26;
    const padT = 18;
    const padB = 30;
    const xOf = (age: number) => padL + ((clamp(age, 2, 34) - 2) / 32) * (W - padL - padR);
    const yOf = (val: number) =>
      padT + (1 - (clamp(val, minY, maxY) - minY) / Math.max(0.1, maxY - minY)) * (H - padT - padB);

    const series = ["SOFT", "MEDIUM", "HARD"].map((comp) => {
      const sub = pts.filter((p) => p.compound === comp).sort((a, b) => a.tyre_age - b.tyre_age);
      const path = sub
        .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.tyre_age).toFixed(1)},${yOf(p.delta_s).toFixed(1)}`)
        .join(" ");
      return { comp, path, color: COMP_META[comp]?.color ?? "#fff" };
    });
    return { W, H, padL, padR, padT, padB, minY, maxY, xOf, yOf, series };
  }, [strategy]);

  return (
    <section
      id="strategy-lab"
      className="reveal-section mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
        <div>
          <div className="text-xs font-mono-num uppercase tracking-[0.2em] text-[#F5A623]">
            {isFan ? "02 // Pit Strategy Planner" : "02 // OpenF1 Tyre Intelligence & Strategy Optimizer"}
          </div>
          <h2 className="mt-1 font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight text-white">
            {isFan ? "Best Lap to Pit & Fresh Tyres" : "Pit-Window & Degradation Lab"}
          </h2>
          {isFan && (
            <p className="mt-2 max-w-2xl text-sm text-[#A1A8B3]">
              Adjust the race lap and tyre age to find the fastest pit window.
            </p>
          )}
        </div>
        {strategy && (
          <div className="panel-surface border-l-4 border-l-[#00D2BE] px-4 py-2.5 max-w-full">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">
              {isFan ? "RECOMMENDED CALL" : "PIT WALL CALL"}
            </div>
            <div className="font-mono-num text-sm sm:text-base font-bold text-white">
              {isFan && strategy.oneStop.optimalPitLap !== null
                ? strategy.oneStop.netGainVsStayOutS >= 0
                  ? `Pit on Lap ${strategy.oneStop.optimalPitLap} for ${strategy.oneStop.optimalNextCompound} (saves ${strategy.oneStop.netGainVsStayOutS.toFixed(1)}s)`
                  : `Stay out — pitting costs ${Math.abs(strategy.oneStop.netGainVsStayOutS).toFixed(1)}s`
                : strategy.oneStop.recommendation}
            </div>
          </div>
        )}
      </div>

      {/* Controls Strip: 4 crisp sliders in Fan mode, all 5 in Addict mode */}
      <div
        className={`panel-surface p-5 mb-6 grid grid-cols-1 sm:grid-cols-2 ${
          isFan ? "lg:grid-cols-4" : "lg:grid-cols-5"
        } gap-5`}
      >
        <div>
          <div className="flex justify-between text-xs font-mono-num mb-2">
            <span className="text-[#8E95A2]">{isFan ? "RACE LAP" : "CURRENT LAP"}</span>
            <span className="text-white font-bold">
              L{currentLap} / {totalLaps}
            </span>
          </div>
          <input
            type="range"
            min={3}
            max={Math.max(6, totalLaps - 3)}
            value={currentLap}
            onChange={(e) => onChangeLap(Number(e.target.value))}
            className="telemetry-slider w-full"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs font-mono-num mb-2">
            <span className="text-[#8E95A2]">{isFan ? "TYRE AGE" : "TYRE AGE"}</span>
            <span className="text-white font-bold">{currentAge} Laps</span>
          </div>
          <input
            type="range"
            min={1}
            max={40}
            value={currentAge}
            onChange={(e) => onChangeAge(Number(e.target.value))}
            className="telemetry-slider w-full"
          />
        </div>

        <div>
          <div className="text-xs font-mono-num text-[#8E95A2] mb-2">
            {isFan ? "TYRE ON CAR" : "CURRENT COMPOUND"}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(["SOFT", "MEDIUM", "HARD"] as const).map((c) => {
              const active = currentCompound === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => onChangeCompound(c)}
                  className={`py-1.5 text-[11px] font-mono-num font-bold border transition-colors cursor-pointer ${
                    active
                      ? COMP_META[c].bg + " text-white"
                      : "border-white/10 bg-[#1A1D24] text-[#8E95A2] hover:text-white"
                  }`}
                >
                  {isFan ? COMP_META[c].shortLabel : c[0]}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-xs font-mono-num text-[#8E95A2] mb-2">
            {isFan ? "TRAFFIC AHEAD" : "TRAFFIC REGIME"}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeTraffic(5.0)}
              className={`py-1.5 text-[11px] font-mono-num border cursor-pointer ${
                gapAheadS >= 1.5
                  ? "border-[#00D2BE] bg-[#00D2BE]/15 text-[#00D2BE]"
                  : "border-white/10 bg-[#1A1D24] text-[#8E95A2]"
              }`}
            >
              {isFan ? "OPEN TRACK" : "CLEAN AIR"}
            </button>
            <button
              type="button"
              onClick={() => onChangeTraffic(0.8)}
              className={`py-1.5 text-[11px] font-mono-num border cursor-pointer ${
                gapAheadS < 1.5
                  ? "border-[#E10600] bg-[#E10600]/15 text-[#E10600]"
                  : "border-white/10 bg-[#1A1D24] text-[#8E95A2]"
              }`}
            >
              {isFan ? "STUCK" : "DIRTY (<1.5s)"}
            </button>
          </div>
        </div>

        {!isFan && (
          <div>
            <div className="flex justify-between text-xs font-mono-num mb-2">
              <span className="text-[#8E95A2]">TRACK TEMP</span>
              <span className="text-[#F5A623] font-bold">{effectiveTemp.toFixed(1)} &deg;C</span>
            </div>
            <input
              type="range"
              min={15}
              max={55}
              step={0.5}
              value={effectiveTemp}
              onChange={(e) => onChangeTrackTemp(Number(e.target.value))}
              className="telemetry-slider w-full"
            />
          </div>
        )}
      </div>

      {/* Main Strategy Visuals */}
      {!strategy || loading ? (
        <div className="panel-surface p-10 text-center font-mono-num text-xs text-[#8E95A2]">
          {isFan ? "Calculating best pit lap..." : "Running OpenF1 VotingRegressor pit-window sweep..."}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Optimal Pit-Window Curve */}
          <div className="lg:col-span-7 min-w-0 panel-surface p-5 isolated-widget overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div className="min-w-0">
                <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">
                  {isFan ? "Higher line = More time saved vs staying out" : "1-Stop Race Time Sweep (Lower = Faster)"}
                </div>
                <h3 className="font-display text-2xl font-bold uppercase text-white">
                  {isFan ? "Best Window: " : "Optimal Pit Window: "}
                  L{strategy.oneStop.pitWindowStart}–L{strategy.oneStop.pitWindowEnd} &rarr;{" "}
                  <span style={{ color: COMP_META[strategy.oneStop.optimalNextCompound ?? "HARD"]?.color }}>
                    {strategy.oneStop.optimalNextCompound}
                  </span>
                </h3>
              </div>
              <div className="text-right font-mono-num text-xs shrink-0">
                <div className="text-[#8E95A2]">
                  {isFan ? "Time Saved: " : "Net vs Stay Out: "}
                  <span
                    className={
                      strategy.oneStop.netGainVsStayOutS >= 0 ? "text-[#00D2BE] font-bold" : "text-[#F5A623] font-bold"
                    }
                  >
                    {strategy.oneStop.netGainVsStayOutS >= 0 ? "+" : ""}
                    {strategy.oneStop.netGainVsStayOutS.toFixed(1)}s
                  </span>
                </div>
                {!isFan && (
                  <div className="text-[11px] text-[#8E95A2]">Pit Loss: {strategy.oneStop.pitLossS.toFixed(1)}s</div>
                )}
              </div>
            </div>

            {pitChart ? (
              <div className="mt-4 w-full overflow-hidden">
                <svg
                  viewBox={`0 0 ${pitChart.W} ${pitChart.H}`}
                  preserveAspectRatio="xMidYMid meet"
                  className="w-full h-auto block overflow-hidden"
                  onMouseLeave={() => setHoverLap(null)}
                >
                  <defs>
                    <clipPath id={clipPitId}>
                      <rect
                        x={pitChart.padL}
                        y={pitChart.padT}
                        width={pitChart.W - pitChart.padL - pitChart.padR}
                        height={pitChart.H - pitChart.padT - pitChart.padB}
                      />
                    </clipPath>
                  </defs>

                  {[0, 0.5, 1].map((t) => {
                    const y = pitChart.padT + t * (pitChart.H - pitChart.padT - pitChart.padB);
                    const val = pitChart.maxY - t * (pitChart.maxY - pitChart.minY);
                    return (
                      <g key={t}>
                        <line
                          x1={pitChart.padL}
                          x2={pitChart.W - pitChart.padR}
                          y1={y}
                          y2={y}
                          stroke="rgba(255,255,255,0.08)"
                        />
                        <text
                          x={pitChart.padL - 8}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-[#8E95A2] text-[10px]"
                          style={{ fontFamily: "var(--font-mono)" }}
                        >
                          {isFan ? `${val >= 0 ? "+" : ""}${val.toFixed(1)}s` : `${val.toFixed(0)}s`}
                        </text>
                      </g>
                    );
                  })}

                  {isFan && pitChart.minY < 0 && pitChart.maxY > 0 && (
                    <line
                      x1={pitChart.padL}
                      x2={pitChart.W - pitChart.padR}
                      y1={pitChart.yOf(0)}
                      y2={pitChart.yOf(0)}
                      stroke="rgba(255,255,255,0.22)"
                      strokeDasharray="4 4"
                    />
                  )}

                  <g clipPath={`url(#${clipPitId})`}>
                    {pitChart.wStart !== null && pitChart.wEnd !== null && (
                      <rect
                        x={pitChart.xOf(pitChart.wStart)}
                        y={pitChart.padT}
                        width={Math.max(8, pitChart.xOf(pitChart.wEnd) - pitChart.xOf(pitChart.wStart))}
                        height={pitChart.H - pitChart.padT - pitChart.padB}
                        fill="rgba(0, 210, 190, 0.12)"
                        stroke="rgba(0, 210, 190, 0.45)"
                        strokeDasharray="3 3"
                      />
                    )}

                    {pitChart.series.map((s) => (
                      <path key={s.comp} d={s.path} fill="none" stroke={s.color} strokeWidth={2.2} />
                    ))}

                    {pitChart.optLap !== null && (
                      <line
                        x1={pitChart.xOf(pitChart.optLap)}
                        x2={pitChart.xOf(pitChart.optLap)}
                        y1={pitChart.padT}
                        y2={pitChart.H - pitChart.padB}
                        stroke="#00D2BE"
                        strokeWidth={1.6}
                      />
                    )}

                    {pitChart.optLap !== null && pitChart.optYVal !== null && (
                      <circle
                        cx={pitChart.xOf(pitChart.optLap)}
                        cy={pitChart.yOf(pitChart.optYVal)}
                        r={4.5}
                        fill="#00D2BE"
                        stroke="#0B0C0E"
                        strokeWidth={1.5}
                      />
                    )}

                    {pitChart.laps.map((lap) => (
                      <rect
                        key={lap}
                        x={pitChart.xOf(lap) - 6}
                        y={pitChart.padT}
                        width={12}
                        height={pitChart.H - pitChart.padT - pitChart.padB}
                        fill="transparent"
                        onMouseEnter={() => setHoverLap(lap)}
                      />
                    ))}
                  </g>

                  {pitChart.xTicks.map((l) => (
                    <text
                      key={l}
                      x={pitChart.xOf(l)}
                      y={pitChart.H - 8}
                      textAnchor="middle"
                      className="fill-[#8E95A2] text-[10px]"
                      style={{ fontFamily: "var(--font-mono)" }}
                    >
                      Lap {l}
                    </text>
                  ))}
                </svg>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                  <div className="flex flex-wrap items-center gap-4">
                    {pitChart.series.map((s) => (
                      <span key={s.comp} className="inline-flex items-center gap-1.5 text-[#D1D5DB]">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                        {isFan ? `Put on ${s.comp}` : s.comp}
                      </span>
                    ))}
                  </div>
                  <div className="text-[#8E95A2] truncate">
                    {hoverLap !== null && pitChart.hoveredRows.length > 0
                      ? `Lap ${hoverLap}: ` +
                        pitChart.hoveredRows
                          .map((r) => {
                            const val = isFan ? pitChart.stayOut - r.total_delta_s : r.total_delta_s;
                            return `${r.next_compound[0]}=${isFan && val >= 0 ? "+" : ""}${val.toFixed(1)}s`;
                          })
                          .join(" | ")
                      : "Hover chart to check any pit lap"}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 font-mono-num text-xs text-[#8E95A2]">
                Too close to finish line to pit — stay out to the checkered flag.
              </div>
            )}

            {/* Top 2-Stop Alternatives (Addict only — stripped in Fan mode) */}
            {!isFan && strategy.twoStopTop.length > 0 && (
              <div className="mt-5 pt-4 border-t border-white/10">
                <div className="text-[11px] font-mono-num uppercase text-[#8E95A2] mb-2">
                  Top Legal Two-Stop Alternatives (2 &times; {strategy.oneStop.pitLossS.toFixed(1)}s Pit Loss Included)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {strategy.twoStopTop.slice(0, 3).map((plan, idx) => (
                    <div key={plan.plan} className="bg-[#1A1D24] border border-white/10 px-3 py-2 text-xs font-mono-num min-w-0">
                      <div className="text-[10px] text-[#8E95A2]">OPTION #{idx + 1}</div>
                      <div className="text-white font-semibold truncate">{plan.plan}</div>
                      <div className="text-[#00D2BE] mt-0.5">{plan.total_delta_s.toFixed(2)}s total</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Tyre Wear Curve (always shown; Weather & Pit SHAP only shown in F1 Addict mode) */}
          <div className="lg:col-span-5 min-w-0 flex flex-col gap-5">
            <div className="panel-surface p-5 isolated-widget overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                <span className="font-mono-num text-xs uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                  <Flame className="h-3.5 w-3.5 text-[#E10600]" />{" "}
                  {isFan ? "Tyre Grip Drop Over Laps" : "Predicted Tyre Wear vs Age"}
                </span>
                <span className="font-mono-num text-[10px] text-[#8E95A2]">
                  {isFan ? "Lower = Faster tyre" : "Delta s/lap"}
                </span>
              </div>
              {wearChart && (
                <div className="w-full overflow-hidden">
                  <svg
                    viewBox={`0 0 ${wearChart.W} ${wearChart.H}`}
                    preserveAspectRatio="xMidYMid meet"
                    className="w-full h-auto mt-3 block overflow-hidden"
                  >
                    <defs>
                      <clipPath id={clipWearId}>
                        <rect
                          x={wearChart.padL}
                          y={wearChart.padT}
                          width={wearChart.W - wearChart.padL - wearChart.padR}
                          height={wearChart.H - wearChart.padT - wearChart.padB}
                        />
                      </clipPath>
                    </defs>
                    {[0, 0.5, 1].map((t) => {
                      const y = wearChart.padT + t * (wearChart.H - wearChart.padT - wearChart.padB);
                      const val = wearChart.maxY - t * (wearChart.maxY - wearChart.minY);
                      return (
                        <g key={t}>
                          <line
                            x1={wearChart.padL}
                            x2={wearChart.W - wearChart.padR}
                            y1={y}
                            y2={y}
                            stroke="rgba(255,255,255,0.08)"
                          />
                          <text
                            x={wearChart.padL - 8}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-[#8E95A2] text-[10px]"
                            style={{ fontFamily: "var(--font-mono)" }}
                          >
                            {val >= 0 ? `+${val.toFixed(2)}s` : `${val.toFixed(2)}s`}
                          </text>
                        </g>
                      );
                    })}
                    <g clipPath={`url(#${clipWearId})`}>
                      {wearChart.series.map((s) => (
                        <path key={s.comp} d={s.path} fill="none" stroke={s.color} strokeWidth={2.2} />
                      ))}
                    </g>
                    {[2, 18, 34].map((a) => (
                      <text
                        key={a}
                        x={wearChart.xOf(a)}
                        y={wearChart.H - 8}
                        textAnchor="middle"
                        className="fill-[#8E95A2] text-[10px]"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        {isFan ? `Lap ${a}` : `Age ${a}`}
                      </text>
                    ))}
                  </svg>
                  <div className="mt-3 space-y-1.5 text-[11px] font-mono-num text-[#A1A8B3]">
                    {(["SOFT", "MEDIUM", "HARD"] as const).map((c) => (
                      <div key={c} className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-white">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: COMP_META[c].color }} />
                          {c}
                        </span>
                        <span className="text-[#8E95A2]">{COMP_META[c].fanHint}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {!isFan && (
              <>
                <div className="panel-surface p-5 isolated-widget overflow-hidden">
                  <div className="flex items-center justify-between pb-2 border-b border-white/10">
                    <span className="font-mono-num text-xs uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                      <Thermometer className="h-3.5 w-3.5 text-[#F5A623]" /> Weather &amp; Traffic Sensitivity
                    </span>
                  </div>
                  <div className="mt-3 space-y-2 text-xs font-mono-num">
                    {strategy.scenarios.map((sc) => (
                      <div key={sc.scenario} className="flex items-center justify-between gap-2 border-b border-white/5 pb-1.5">
                        <span className="text-[#A1A8B3] truncate pr-2">{sc.scenario}</span>
                        <span className="text-white shrink-0">
                          L{sc.optimal_pit_lap} &rarr; {sc.next_compound}{" "}
                          <span className={sc.net_gain_vs_stay_out_s >= 0 ? "text-[#00D2BE]" : "text-[#F5A623]"}>
                            ({sc.net_gain_vs_stay_out_s >= 0 ? "+" : ""}
                            {sc.net_gain_vs_stay_out_s.toFixed(2)}s)
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="panel-surface p-5 isolated-widget overflow-hidden">
                  <div className="flex items-center justify-between pb-2 border-b border-white/10">
                    <span className="font-mono-num text-xs uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                      <Timer className="h-3.5 w-3.5 text-[#00D2BE]" /> Pit Decision TreeSHAP Drivers
                    </span>
                    <Gauge className="h-3.5 w-3.5 text-[#8E95A2]" />
                  </div>
                  <div className="mt-3 space-y-1.5 text-xs">
                    {strategy.pitShap.slice(0, 5).map((row) => (
                      <div key={row.feature} className="flex items-center justify-between gap-2">
                        <span className="text-[#A1A8B3] truncate pr-2">{row.driver}</span>
                        <span
                          className={`font-mono-num shrink-0 ${
                            row.stay_minus_pit_s > 0 ? "text-[#00D2BE]" : "text-[#E10600]"
                          }`}
                        >
                          {row.stay_minus_pit_s > 0 ? "+" : ""}
                          {row.stay_minus_pit_s.toFixed(2)}s ({row.favors})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
