import { useState } from "react";
import { ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import type { ViewMode } from "../components/Navbar";
import type { AuditSummaryResponse } from "../types/telemetry";

interface AuditSectionProps {
  audit: AuditSummaryResponse | null;
  mode: ViewMode;
}

const FAN_MODEL_EXPLANATIONS = [
  {
    title: "Podium & Winner AI",
    stat: "84.1% Podium Hit Rate",
    summary: "Gets at least 2 of the top 3 finishers right in over 8 out of 10 real Grands Prix since 2018.",
  },
  {
    title: "Tyre & Pit Timing AI",
    stat: "Within 0.76s per lap",
    summary: "Learned from 70,789 real race laps across Soft, Medium, and Hard tyres.",
  },
  {
    title: "Speed Order Accuracy",
    stat: "87.4% Race Order Match",
    summary: "Turns Saturday qualifying times into Sunday long-run pace rankings without peeking at race results.",
  },
];

export function AuditSection({ audit, mode }: AuditSectionProps) {
  const [showAllTables, setShowAllTables] = useState(false);
  const isFan = mode === "fan";

  if (!audit) {
    return (
      <section id="audit-lab" className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
        <div className="panel-surface p-8 font-mono-num text-xs text-[#8E95A2]">
          Loading validation &amp; audit summary...
        </div>
      </section>
    );
  }

  const visibleTables = showAllTables ? audit.cleaning : audit.cleaning.slice(0, 6);

  return (
    <section id="audit-lab" className="reveal-section mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
        <div>
          <div className="text-xs font-mono-num uppercase tracking-[0.2em] text-[#8E95A2]">
            {isFan ? "05 // Proven Accuracy" : "05 // Validation & Mirror-Clean Audit"}
          </div>
          <h2 className="mt-1 font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight text-white">
            {isFan ? "How Accurate Is the AI?" : "Model Scorecard & Data Integrity"}
          </h2>
        </div>
        <div className="inline-flex items-center gap-2 panel-surface px-4 py-2 text-xs font-mono-num text-[#00D2BE]">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          {isFan ? "Tested Fairly on 189 Real Races" : "162,783 \\N Sentinels Removed • 0 Key Duplicates"}
        </div>
      </div>

      {isFan ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {FAN_MODEL_EXPLANATIONS.map((card) => (
            <div key={card.title} className="panel-surface p-5 min-w-0">
              <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#00D2BE]">{card.stat}</div>
              <h3 className="mt-1 font-display text-2xl font-bold uppercase text-white">{card.title}</h3>
              <p className="mt-3 text-sm text-[#D1D5DB] leading-relaxed">{card.summary}</p>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
            {audit.models.map((m) => (
              <div key={m.name} className="panel-surface p-5 min-w-0">
                <div className="text-[10px] font-mono-num uppercase tracking-wider text-[#E10600]">
                  {m.algorithm}
                </div>
                <h3 className="mt-1 font-display text-2xl font-bold uppercase text-white">{m.name}</h3>
                <div className="mt-3 font-mono-num text-sm font-bold text-[#00D2BE]">{m.headline}</div>
                <div className="mt-2 pt-3 border-t border-white/10 text-xs font-mono-num text-[#8E95A2] space-y-1">
                  <div>Split: {m.validation}</div>
                  <div>Baseline: {m.baseline}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="panel-surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/10 bg-[#171A21]">
              <span className="font-mono-num text-xs uppercase tracking-wider text-white">
                Canonical Cleaning Audit ({audit.cleaning.length} Tables: 754,466 &rarr; 753,108 Clean Rows)
              </span>
              <button
                type="button"
                onClick={() => setShowAllTables((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-mono-num text-[#00D2BE] hover:underline cursor-pointer"
              >
                {showAllTables ? (
                  <>
                    Collapse <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    Show All {audit.cleaning.length} Tables <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#13151A] border-b border-white/10 text-[10px] font-mono-num uppercase text-[#8E95A2]">
                  <tr>
                    <th className="py-2.5 px-3">Table</th>
                    <th className="py-2.5 px-3 text-right">Raw Rows</th>
                    <th className="py-2.5 px-3 text-right">Clean Rows</th>
                    <th className="py-2.5 px-3 text-right">Dropped</th>
                    <th className="py-2.5 px-3 text-right">\N Fixed</th>
                    <th className="py-2.5 px-3">Issues Remediated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {visibleTables.map((row) => (
                    <tr key={row.table} className="hover:bg-white/5">
                      <td className="py-2 px-3 font-mono-num font-semibold text-white">{row.table}</td>
                      <td className="py-2 px-3 text-right font-mono-num text-[#A1A8B3]">
                        {row.raw_rows.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num text-[#00D2BE]">
                        {row.clean_rows.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num text-[#F5A623]">
                        {row.rows_removed.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num text-white">
                        {row.raw_backslash_n.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-[#8E95A2]">{row.issues_fixed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
