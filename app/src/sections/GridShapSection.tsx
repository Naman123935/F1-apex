import { useState } from "react";
import { CheckCircle2, Info, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import type { ViewMode } from "../components/Navbar";
import type { DriverShapResponse, RacePredictionResponse } from "../types/telemetry";

interface GridShapSectionProps {
  predictions: RacePredictionResponse | null;
  selectedDriverId: number | null;
  onSelectDriver: (driverId: number) => void;
  driverShap: DriverShapResponse | null;
  loadingShap: boolean;
  mode: ViewMode;
}

export function GridShapSection({
  predictions,
  selectedDriverId,
  onSelectDriver,
  driverShap,
  loadingShap,
  mode,
}: GridShapSectionProps) {
  const [showAllGrid, setShowAllGrid] = useState(false);

  const [revealedRace, setRevealedRace] = useState<number | null>(null);
  if (!predictions) {
    return (
      <section id="grid-shap" className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10">
        <div className="panel-surface p-8 text-sm font-mono-num text-[#8E95A2]">
          {mode === "fan"
            ? "Loading race predictions..."
            : "Loading pre-race XGBRegressor predictions & TreeSHAP matrix..."}
        </div>
      </section>
    );
  }

  const revealed = revealedRace === predictions.raceId;
  const isFan = mode === "fan";
  const top3 = predictions.grid.slice(0, 3);
  const selectedRow = predictions.grid.find((g) => g.driverId === selectedDriverId) ?? predictions.grid[0];
  const maxAbsPush = driverShap
    ? Math.max(0.25, ...driverShap.waterfall.map((w) => Math.abs(w.podium_push)))
    : 1;

  const visibleGrid = isFan && !showAllGrid ? predictions.grid.slice(0, 10) : predictions.grid;
  const topPros = driverShap ? driverShap.waterfall.filter((w) => w.podium_push > 0.05).slice(0, 3) : [];
  const topRisks = driverShap ? driverShap.waterfall.filter((w) => w.podium_push < -0.05).slice(0, 2) : [];

  return (
    <section
      id="grid-shap"
      className="reveal-section mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
        <div>
          <div className="text-xs font-mono-num uppercase tracking-[0.2em] text-[#E10600]">
            {isFan ? "01 // Podium Forecast" : "01 // Race Prediction & Explainability"}
          </div>
          <h2 className="mt-1 font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight text-white">
            {isFan ? "Predicted Top 3 & Points Scorers" : "Pre-Race Grid & TreeSHAP Waterfall"}
          </h2>
          {isFan && (
            <p className="mt-2 max-w-2xl text-sm text-[#A1A8B3]">
              This forecast trained on races through {predictions.trainedThrough}. Pick a driver to explore the forecast, then reveal the finish.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button className="panel-surface px-4 py-2 text-sm text-white" aria-pressed={revealed}
            onClick={() => setRevealedRace(revealed ? null : predictions.raceId)}>
            {revealed ? "Hide race result" : "Reveal race result"}
          </button>
          {revealed && <p aria-live="polite">Podium picks correct · Model {predictions.podiumHits}/3 · Starting grid {predictions.gridHits}/3</p>}
          {!isFan && (
            <div className="panel-surface px-4 py-2 text-xs font-mono-num text-[#8E95A2]">
              FIELD BASELINE: <span className="text-white">P{predictions.baseFinishPos.toFixed(2)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Top 3 Predicted Podium Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        {top3.map((d, idx) => {
          const isSelected = d.driverId === selectedRow.driverId;
          const slotBorder =
            idx === 0
              ? "border-t-2 border-t-[#E10600]"
              : idx === 1
              ? "border-t-2 border-t-[#00D2BE]"
              : "border-t-2 border-t-[#F5A623]";
          return (
            <button
              key={d.driverId}
              type="button"
              onClick={() => onSelectDriver(d.driverId)}
              className={`panel-surface min-w-0 ${slotBorder} p-5 text-left transition-colors cursor-pointer ${
                isSelected ? "bg-[#1A1D24] border-white/30" : "hover:bg-[#171A21]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num text-xs uppercase tracking-widest text-[#8E95A2]">
                  {isFan
                    ? idx === 0
                      ? "1st Pick"
                      : idx === 1
                      ? "2nd Pick"
                      : "3rd Pick"
                    : `PREDICTED P${idx + 1} // ${d.code}`}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono-num uppercase ${
                    revealed && d.is_podium ? "bg-[#00D2BE]/15 text-[#00D2BE]" : "bg-white/5 text-[#8E95A2]"
                  }`}
                >
                  {revealed && d.is_podium && <CheckCircle2 className="h-3 w-3" />}
                  {!revealed ? "Finish hidden" : isFan ? `Finished P${d.actual_position}` : `Actual P${d.actual_position}`}
                </span>
              </div>

              <div className="mt-2 font-display text-2xl font-bold uppercase tracking-wide text-white truncate">
                {d.driver_name}
              </div>
              <div className="text-xs text-[#8E95A2] truncate">{d.constructor_name}</div>

              {isFan ? (
                <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs font-mono-num">
                  <span className="text-[#8E95A2]">
                    Starts <strong className="text-white">P{d.grid}</strong>
                  </span>
                  <span className="text-[#00D2BE] font-semibold">
                    {d.relative_share_pct.toFixed(0)}% Win / Podium Share
                  </span>
                </div>
              ) : (
                <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-3 gap-2 font-mono-num">
                  <div>
                    <div className="text-[10px] text-[#8E95A2]">EXP FINISH</div>
                    <div className="text-base font-bold text-white">P{d.pred_finish.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#8E95A2]">GRID / QUALI</div>
                    <div className="text-base font-semibold text-white">
                      P{d.grid} <span className="text-xs text-[#8E95A2]">/ Q{d.quali_position}</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#8E95A2]">WIN SHARE</div>
                    <div className="text-base font-semibold text-[#00D2BE]">{d.relative_share_pct.toFixed(1)}%</div>
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Split: Grid Table (Left) + Why Card / TreeSHAP (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 min-w-0 panel-surface overflow-hidden isolated-widget">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/10 bg-[#171A21]">
            <span className="font-mono-num text-xs uppercase tracking-wider text-white">
              {isFan ? "Top 10 Expected Finishers" : "Full Grid Predictions (Click any driver for TreeSHAP)"}
            </span>
            {isFan ? (
              <button
                type="button"
                onClick={() => setShowAllGrid((v) => !v)}
                className="font-mono-num text-[11px] text-[#00D2BE] hover:underline cursor-pointer"
              >
                {showAllGrid ? "Show Top 10" : `Show All ${predictions.grid.length} Drivers`}
              </button>
            ) : (
              <span className="font-mono-num text-[11px] text-[#8E95A2]">{predictions.grid.length} Starters</span>
            )}
          </div>
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#13151A] border-b border-white/10 text-[10px] font-mono-num uppercase text-[#8E95A2]">
                <tr>
                  <th className="py-2.5 px-3">{isFan ? "Pick" : "Rank"}</th>
                  <th className="py-2.5 px-3">Driver</th>
                  <th className="py-2.5 px-3 text-right">{isFan ? "Starts" : "Grid"}</th>
                  {!isFan && <th className="py-2.5 px-3 text-right">Pole Gap</th>}
                  {!isFan && <th className="py-2.5 px-3 text-right">Pred Pos</th>}
                  {!isFan && <th className="py-2.5 px-3 text-right">Delta</th>}
                  <th className="py-2.5 px-3 text-right">{isFan ? "Result" : "Actual"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-xs">
                {visibleGrid.map((row) => {
                  const isSel = row.driverId === selectedRow.driverId;
                  return (
                    <tr
                      key={row.driverId}
                      onClick={() => onSelectDriver(row.driverId)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? "bg-[#E10600]/15 text-white" : "hover:bg-white/5 text-[#D1D5DB]"
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono-num font-bold">
                        <span className={row.pred_rank <= 3 ? "text-[#00D2BE]" : "text-[#8E95A2]"}>
                          {isFan ? `P${row.pred_rank}` : String(row.pred_rank).padStart(2, "0")}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-white">{row.driver_name}</div>
                        <div className="text-[11px] text-[#8E95A2]">{row.constructor_name}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num">P{row.grid}</td>
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#8E95A2]">
                          +{row.quali_gap_pole_pct.toFixed(2)}%
                        </td>
                      )}
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-white">
                          {row.pred_finish.toFixed(2)}
                        </td>
                      )}
                      {!isFan && (
                        <td className="py-2.5 px-3 text-right font-mono-num">
                          <span
                            className={`inline-flex items-center gap-0.5 ${
                              row.grid_gain_pred > 0.2
                                ? "text-[#00D2BE]"
                                : row.grid_gain_pred < -0.2
                                ? "text-[#E10600]"
                                : "text-[#8E95A2]"
                            }`}
                          >
                            {row.grid_gain_pred > 0 ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : row.grid_gain_pred < 0 ? (
                              <TrendingDown className="h-3 w-3" />
                            ) : null}
                            {row.grid_gain_pred > 0
                              ? `+${row.grid_gain_pred.toFixed(1)}`
                              : row.grid_gain_pred.toFixed(1)}
                          </span>
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right font-mono-num">
                        <span className={revealed && row.is_podium ? "text-[#00D2BE] font-bold" : "text-[#8E95A2]"}>
                          {revealed ? `P${row.actual_position}` : "—"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Simple "Why" Card (Fan) OR Full TreeSHAP + Global SHAP (Addict) */}
        <div className="lg:col-span-5 min-w-0 flex flex-col gap-5">
          <div className="panel-surface p-5 isolated-widget">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div className="min-w-0">
                <div className="text-[10px] font-mono-num uppercase tracking-widest text-[#E10600]">
                  {isFan ? `Why Pick ${selectedRow.code}?` : `Driver Attribution // ${selectedRow.code}`}
                </div>
                <h3 className="font-display text-2xl font-bold uppercase text-white truncate">
                  {selectedRow.driver_name}
                </h3>
              </div>
              {driverShap && (
                <div className="text-right font-mono-num">
                  {isFan ? (
                    <span className="text-xs text-[#00D2BE] font-semibold">
                      Starts P{selectedRow.grid} &rarr; Pick P{selectedRow.pred_rank}
                    </span>
                  ) : (
                    <>
                      <div className="text-xs text-[#8E95A2]">
                        Base P{driverShap.baseFinishPos.toFixed(2)} &rarr;{" "}
                        <span className="text-white font-bold">Pred P{driverShap.predictedFinishPos.toFixed(2)}</span>
                      </div>
                      <div className="text-[10px] text-[#00D2BE]">
                        Additivity err: {driverShap.additivityError.toExponential(1)}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {loadingShap || !driverShap ? (
              <div className="py-10 text-center font-mono-num text-xs text-[#8E95A2]">
                {isFan ? "Reading driver strengths..." : "Computing TreeSHAP attribution..."}
              </div>
            ) : isFan ? (
              <div className="mt-4 space-y-4">
                <div>
                  <div className="text-[11px] font-mono-num uppercase text-[#00D2BE] mb-2 inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" /> Key Strengths
                  </div>
                  {topPros.length === 0 ? (
                    <div className="text-xs text-[#8E95A2]">No standout edge for this track.</div>
                  ) : (
                    <ul className="space-y-2">
                      {topPros.map((item) => (
                        <li
                          key={item.feature}
                          className="bg-[#1A1D24] border-l-2 border-l-[#00D2BE] px-3 py-2 text-xs text-white"
                        >
                          {item.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {topRisks.length > 0 && (
                  <div>
                    <div className="text-[11px] font-mono-num uppercase text-[#E10600] mb-2">Watch-Out</div>
                    <ul className="space-y-2">
                      {topRisks.map((item) => (
                        <li
                          key={item.feature}
                          className="bg-[#1A1D24] border-l-2 border-l-[#E10600] px-3 py-2 text-xs text-[#D1D5DB]"
                        >
                          {item.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {driverShap.waterfall.slice(0, 8).map((item) => {
                  const pct = Math.min(100, (Math.abs(item.podium_push) / maxAbsPush) * 100);
                  const helps = item.podium_push >= 0;
                  return (
                    <div key={item.feature} className="text-xs">
                      <div className="flex items-center justify-between mb-1 gap-2">
                        <span className="text-[#D1D5DB] truncate pr-2">
                          {item.label}{" "}
                          <span className="font-mono-num text-[#8E95A2]">
                            ({item.value !== null ? item.value.toFixed(2) : "—"})
                          </span>
                        </span>
                        <span
                          className={`font-mono-num font-semibold shrink-0 ${
                            helps ? "text-[#00D2BE]" : "text-[#E10600]"
                          }`}
                        >
                          {helps ? `+${item.podium_push.toFixed(2)}` : item.podium_push.toFixed(2)} pos
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#1E222B] overflow-hidden">
                        <div
                          className={`h-full ${helps ? "bg-[#00D2BE]" : "bg-[#E10600]"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Global Importance (F1 Addict only — hidden in Fan mode to remove clutter) */}
          {!isFan && (
            <div className="panel-surface p-5 isolated-widget">
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <span className="font-mono-num text-xs uppercase tracking-wider text-white">
                  Race Global SHAP Share
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono-num text-[#8E95A2]">
                  <Info className="h-3 w-3" /> Mean |SHAP|
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {predictions.globalImportance.slice(0, 6).map((g) => (
                  <div key={g.feature} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#A1A8B3] truncate pr-3">{g.label}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-20 h-1.5 bg-[#1E222B] overflow-hidden">
                        <div
                          className="h-full bg-[#F5A623]"
                          style={{ width: `${Math.min(100, g.share_pct * 2.2)}%` }}
                        />
                      </div>
                      <span className="font-mono-num text-white w-11 text-right">{g.share_pct.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
