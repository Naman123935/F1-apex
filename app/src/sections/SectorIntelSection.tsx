import { Activity, ArrowLeftRight, Zap } from "lucide-react";
import type { ViewMode } from "../components/Navbar";
import { TrackSectorMap } from "../components/TrackSectorMap";
import type { SectorResponse } from "../types/telemetry";

interface SectorIntelSectionProps {
  sectors: SectorResponse | null;
  driverA: string;
  driverB: string;
  onChangePair: (a: string, b: string) => void;
  mode: ViewMode;
}

const SETUP_BADGE: Record<string, { cls: string; fanLabel: string }> = {
  "All-Round Efficient": {
    cls: "border-[#00D2BE]/40 bg-[#00D2BE]/10 text-[#00D2BE]",
    fanLabel: "Fast Everywhere",
  },
  "Low-Drag / Straight-Line": {
    cls: "border-[#F5A623]/40 bg-[#F5A623]/10 text-[#F5A623]",
    fanLabel: "Fast on Straights",
  },
  "High-Downforce / Cornering": {
    cls: "border-[#E10600]/40 bg-[#E10600]/10 text-[#E10600]",
    fanLabel: "Grip in Corners",
  },
  Balanced: {
    cls: "border-white/15 bg-white/5 text-[#A1A8B3]",
    fanLabel: "Balanced Setup",
  },
};

export function SectorIntelSection({
  sectors,
  driverA,
  driverB,
  onChangePair,
  mode,
}: SectorIntelSectionProps) {
  const isFan = mode === "fan";

  if (!sectors) {
    return (
      <section id="sector-intel" className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10">
        <div className="panel-surface p-8 font-mono-num text-xs text-[#8E95A2]">
          {isFan ? "Loading qualifying speed & setup data..." : "Loading OpenF1 Qualifying sector profiles..."}
        </div>
      </section>
    );
  }

  const codes = sectors.leaderboard.map((r) => r.name_acronym).filter(Boolean);
  const fanBoard = sectors.leaderboard.slice(0, 8);

  return (
    <section
      id="sector-intel"
      className="reveal-section mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
        <div>
          <div className="text-xs font-mono-num uppercase tracking-[0.2em] text-[#00D2BE]">
            {isFan
              ? "03 // Circuit Map, Car Speed & Strengths"
              : "03 // Saturday Sectors → Sunday Pace (R² = 0.699)"}
          </div>
          <h2 className="mt-1 font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight text-white">
            {isFan ? "Track Sectors & Speed Traps" : "Sector Intelligence & Speed Traps"}
          </h2>
          {isFan && (
            <p className="mt-2 max-w-2xl text-sm text-[#A1A8B3]">
              Explore every corner and straight on the real track map — see which driver owns Sector 1, Sector 2,
              Sector 3, and the highest speed traps.
            </p>
          )}
        </div>
        <div className="panel-surface px-4 py-2 font-mono-num text-xs text-[#8E95A2]">
          {isFan ? "WEEKEND: " : "SESSION: "}
          <span className="text-white">
            {sectors.year} {sectors.circuitName} Qualifying
          </span>
          {!sectors.exactMatch && !isFan && (
            <span className="ml-2 text-[#F5A623]">(Showing latest OpenF1 telemetry)</span>
          )}
        </div>
      </div>

      {sectors.trackLayout && (
        <TrackSectorMap
          trackLayout={sectors.trackLayout}
          driverA={sectors.headToHead.driverA}
          driverB={sectors.headToHead.driverB}
          mode={mode}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Clean Top 8 Speed Board (Fan) OR Full 22-Car Telemetry Table (Addict) */}
        <div className={`${isFan ? "lg:col-span-6" : "lg:col-span-7"} min-w-0 panel-surface overflow-hidden isolated-widget`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/10 bg-[#171A21]">
            <span className="font-mono-num text-xs uppercase tracking-wider text-white">
              {isFan ? "Top 8 Fastest Cars" : "Predicted Sunday Race Pace From Sectors"}
            </span>
            <span className="font-mono-num text-[11px] text-[#8E95A2]">
              {isFan ? "Click a driver to compare" : "Ridge + Huber Ensemble"}
            </span>
          </div>
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#13151A] border-b border-white/10 text-[10px] font-mono-num uppercase text-[#8E95A2]">
                <tr>
                  <th className="py-2.5 px-3">Driver</th>
                  {!isFan && <th className="py-2.5 px-3 text-right">Theo Lap</th>}
                  {!isFan && <th className="py-2.5 px-3 text-right">S1 / S2 / S3 Gap</th>}
                  <th className="py-2.5 px-3 text-right">Top Speed</th>
                  {!isFan && <th className="py-2.5 px-3 text-right">Pred Pace</th>}
                  <th className="py-2.5 px-3">{isFan ? "Strength" : "Setup Signature"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-xs">
                {(isFan ? fanBoard : sectors.leaderboard).map((row) => {
                  const badge = SETUP_BADGE[row.setup_profile] ?? SETUP_BADGE.Balanced;
                  return (
                    <tr
                      key={row.driver_number}
                      onClick={() => onChangePair(row.name_acronym, driverB === row.name_acronym ? driverA : driverB)}
                      className="hover:bg-white/5 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3">
                        <span className="font-mono-num font-bold text-white">{row.name_acronym}</span>
                        <div className="text-[10px] text-[#8E95A2] truncate max-w-[140px]">{row.team_name}</div>
                      </td>
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num text-white">
                          {row.theoretical_best_s.toFixed(3)}s
                        </td>
                      )}
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#A1A8B3]">
                          +{row.s1_gap_pct.toFixed(2)}% / +{row.s2_gap_pct.toFixed(2)}% / +{row.s3_gap_pct.toFixed(2)}%
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right font-mono-num text-white">
                        {row.max_st_speed ? `${row.max_st_speed.toFixed(0)} kph` : "—"}
                      </td>
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#00D2BE]">
                          +{row.pred_race_pace_gap_pct.toFixed(2)}%
                        </td>
                      )}
                      <td className="py-2.5 px-3">
                        <span className={`inline-block border px-2 py-0.5 text-[10px] font-mono-num ${badge.cls}`}>
                          {isFan ? badge.fanLabel : row.setup_profile}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Head-to-Head Duel (always) + Linear SHAP (Addict only) */}
        <div className={`${isFan ? "lg:col-span-6" : "lg:col-span-5"} min-w-0 flex flex-col gap-5`}>
          <div className="panel-surface p-5 isolated-widget overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
              <span className="font-mono-num text-xs uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#E10600]" />
                {isFan ? "Driver vs Driver Speed Duel" : "Head-to-Head Sector Duel"}
              </span>
              <div className="flex items-center gap-2 text-xs font-mono-num">
                <select
                  aria-label="Driver A"
                  value={sectors.headToHead.driverA}
                  onChange={(e) => onChangePair(e.target.value, sectors.headToHead.driverB)}
                  className="bg-[#1A1D24] border border-white/15 px-2 py-1 text-white focus:outline-none cursor-pointer"
                >
                  {codes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <span className="text-[#8E95A2]">vs</span>
                <select
                  aria-label="Driver B"
                  value={sectors.headToHead.driverB}
                  onChange={(e) => onChangePair(sectors.headToHead.driverA, e.target.value)}
                  className="bg-[#1A1D24] border border-white/15 px-2 py-1 text-white focus:outline-none cursor-pointer"
                >
                  {codes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-3 space-y-2 text-xs font-mono-num">
              {sectors.headToHead.rows.map((r) => {
                const metric = String(r.metric);
                const valA = Number(r[sectors.headToHead.driverA]);
                const valB = Number(r[sectors.headToHead.driverB]);
                const delta = Number(r.delta_a_minus_b);
                const isSpeed = metric.includes("Speed");
                const aBetter = isSpeed ? delta > 0 : delta < 0;
                const edgeText =
                  delta === 0
                    ? "Equal"
                    : isFan
                    ? `${aBetter ? sectors.headToHead.driverA : sectors.headToHead.driverB} +${Math.abs(delta).toFixed(
                        isSpeed ? 0 : 2
                      )}${isSpeed ? " kph" : "s"}`
                    : delta > 0
                    ? `+${delta}`
                    : `${delta}`;

                return (
                  <div key={metric} className="grid grid-cols-12 items-center gap-1 border-b border-white/5 pb-2">
                    <span className="col-span-5 text-[#A1A8B3] truncate">{metric}</span>
                    <span className="col-span-2 text-right text-white">{valA}</span>
                    <span className="col-span-2 text-right text-[#8E95A2]">{valB}</span>
                    <span
                      className={`col-span-3 text-right font-bold truncate ${
                        delta === 0 ? "text-[#8E95A2]" : aBetter ? "text-[#00D2BE]" : "text-[#E10600]"
                      }`}
                    >
                      {edgeText}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {!isFan && (
            <div className="panel-surface p-5 isolated-widget overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                <span className="font-mono-num text-xs uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5 text-[#F5A623]" /> Sector Pace SHAP ({sectors.leaderShap.code})
                </span>
                <span className="font-mono-num text-xs text-[#00D2BE]">
                  Base +{sectors.leaderShap.basePaceGapPct.toFixed(2)}% &rarr; +
                  {sectors.leaderShap.predictedRacePaceGapPct.toFixed(2)}%
                </span>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {sectors.leaderShap.waterfall.map((w) => {
                  const faster = w.pace_gap_impact_pct < 0;
                  return (
                    <div key={w.feature} className="flex items-center justify-between gap-2">
                      <span className="text-[#A1A8B3] truncate pr-2 inline-flex items-center gap-1.5">
                        <Activity className="h-3 w-3 text-[#8E95A2] shrink-0" />
                        <span className="truncate">{w.label}</span>
                      </span>
                      <span className={`font-mono-num font-semibold shrink-0 ${faster ? "text-[#00D2BE]" : "text-[#E10600]"}`}>
                        {w.pace_gap_impact_pct > 0
                          ? `+${w.pace_gap_impact_pct.toFixed(3)}%`
                          : `${w.pace_gap_impact_pct.toFixed(3)}%`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
