import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { Flag, Gauge } from "lucide-react";
import type { ViewMode } from "./Navbar";
import type { TrackLayoutData } from "../types/telemetry";

interface TrackSectorMapProps {
  trackLayout: TrackLayoutData;
  driverA: string;
  driverB: string;
  mode: ViewMode;
}

const SECTOR_DEFAULT_COLORS: Record<"S1" | "S2" | "S3", string> = {
  S1: "#E10600",
  S2: "#00D2BE",
  S3: "#F5A623",
};

function sliceLoop(pts: [number, number][], startFrac: number, endFrac: number): [number, number][] {
  const n = pts.length;
  if (n < 3) return pts;
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(startFrac * n)));
  const i1 = endFrac >= 0.999 ? n : Math.max(i0 + 1, Math.min(n, Math.ceil(endFrac * n)));
  const seg = pts.slice(i0, i1);
  if (endFrac >= 0.999 && seg.length > 0) {
    seg.push(pts[0]);
  } else if (i1 < n) {
    seg.push(pts[i1]);
  }
  return seg;
}

function toPath(seg: [number, number][], close = false): string {
  if (seg.length === 0) return "";
  const body = seg.map(([x, y], idx) => `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return close ? `${body} Z` : body;
}

function pointAtFrac(pts: [number, number][], frac: number): { x: number; y: number; nx: number; ny: number } {
  const n = pts.length;
  const idx = ((Math.round(frac * n) % n) + n) % n;
  const prev = pts[(idx - 1 + n) % n];
  const next = pts[(idx + 1) % n];
  const dx = next[0] - prev[0];
  const dy = next[1] - prev[1];
  const len = Math.max(1e-4, Math.hypot(dx, dy));
  return {
    x: pts[idx][0],
    y: pts[idx][1],
    nx: -dy / len,
    ny: dx / len,
  };
}

export function TrackSectorMap({ trackLayout, driverA, driverB, mode }: TrackSectorMapProps) {
  const [mapMode, setMapMode] = useState<"duel" | "weekend">("duel");
  const [activeTrap, setActiveTrap] = useState<"I1" | "I2" | "ST" | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const isFan = mode === "fan";

  // Animate track draw gently when circuit changes
  useEffect(() => {
    if (!svgRef.current) return;
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        ".track-sector-stroke",
        { opacity: 0.2 },
        { opacity: 1, duration: 0.45, stagger: 0.08, ease: "power2.out" }
      );
    }, svgRef);
    return () => ctx.revert();
  }, [trackLayout.circuitName, mapMode]);

  const geometry = useMemo(() => {
    const pts = trackLayout.points;
    const fullPath = toPath(pts, true);

    const sectorPaths = trackLayout.sectors.map((sec) => {
      const seg = sliceLoop(pts, sec.startFrac, sec.endFrac);
      let color = SECTOR_DEFAULT_COLORS[sec.id];
      if (mapMode === "duel" && sec.duel) {
        color = sec.duel.winner === driverA ? "#00D2BE" : "#E10600";
      }
      const midFrac = sec.startFrac + (sec.endFrac - sec.startFrac) * 0.5;
      const midPt = pointAtFrac(pts, midFrac);
      const gatePt = pointAtFrac(pts, sec.endFrac < 0.99 ? sec.endFrac : 0);
      return { ...sec, path: toPath(seg, false), color, midPt, gatePt };
    });

    const sfPt = pointAtFrac(pts, 0);

    const traps = trackLayout.speedTraps.map((trap) => {
      const pt = pointAtFrac(pts, trap.frac);
      // Push callout pill outward away from track center (viewBox center ~ 320, 190)
      const cx = trackLayout.viewBoxWidth / 2;
      const cy = trackLayout.viewBoxHeight / 2;
      const vx = pt.x - cx;
      const vy = pt.y - cy;
      const vLen = Math.max(1e-4, Math.hypot(vx, vy));
      const ox = (vx / vLen) * 26;
      const oy = (vy / vLen) * 22;
      const lx = Math.max(48, Math.min(trackLayout.viewBoxWidth - 48, pt.x + ox));
      const ly = Math.max(24, Math.min(trackLayout.viewBoxHeight - 24, pt.y + oy));

      let color = "#F5A623";
      if (mapMode === "duel" && trap.duel) {
        color = trap.duel.winner === driverA ? "#00D2BE" : "#E10600";
      }
      return { ...trap, pt, lx, ly, color };
    });

    // Select a readable subset of turn numbers so circuit looks clean
    const step = trackLayout.corners.length > 16 ? 2 : 1;
    const sampleCorners = trackLayout.corners.filter((_, idx) => idx % step === 0);

    return { fullPath, sectorPaths, sfPt, traps, sampleCorners };
  }, [trackLayout, mapMode, driverA]);

  const highlightedTrap = geometry.traps.find((t) => t.id === activeTrap) ?? geometry.traps[2] ?? geometry.traps[0];

  return (
    <div className="panel-surface p-5 mb-6 isolated-widget overflow-hidden">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="min-w-0">
          <div className="text-[10px] font-mono-num uppercase tracking-widest text-[#00D2BE]">
            {isFan ? "Live Circuit Map // Sectors & Speed Traps" : "Official Circuit Geometry // S1·S2·S3 & I1·I2·ST"}
          </div>
          <h3 className="font-display text-2xl sm:text-3xl font-bold uppercase text-white truncate">
            {trackLayout.circuitName}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Track color mode" className="inline-flex border border-white/15 bg-[#1A1D24] p-0.5">
            <button
              type="button"
              onClick={() => setMapMode("duel")}
              className={`px-3 py-1 text-[11px] font-mono-num uppercase cursor-pointer transition-colors ${
                mapMode === "duel" ? "bg-white/15 text-white font-bold" : "text-[#8E95A2] hover:text-white"
              }`}
            >
              {driverA} vs {driverB}
            </button>
            <button
              type="button"
              onClick={() => setMapMode("weekend")}
              className={`px-3 py-1 text-[11px] font-mono-num uppercase cursor-pointer transition-colors ${
                mapMode === "weekend" ? "bg-white/15 text-white font-bold" : "text-[#8E95A2] hover:text-white"
              }`}
            >
              {isFan ? "Track Best" : "Session Fastest"}
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Official Circuit Outline SVG (Left) + Sector & Speed Trap Cards (Right) */}
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Track SVG Canvas */}
        <div className="lg:col-span-7 min-w-0 bg-[#0E1014] border border-white/10 p-3 overflow-hidden">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${trackLayout.viewBoxWidth} ${trackLayout.viewBoxHeight}`}
            preserveAspectRatio="xMidYMid meet"
            className="w-full h-auto block overflow-hidden"
            aria-label={`${trackLayout.circuitName} sectors and speed trap circuit map`}
          >
            {/* Outer Asphalt Shoulder */}
            <path
              d={geometry.fullPath}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={14}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {/* Dark Track Bed */}
            <path
              d={geometry.fullPath}
              fill="none"
              stroke="#191C24"
              strokeWidth={10}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Sector 1, Sector 2, Sector 3 Colored Track Sections */}
            {geometry.sectorPaths.map((sec) => (
              <path
                key={sec.id}
                d={sec.path}
                fill="none"
                stroke={sec.color}
                strokeWidth={5.5}
                strokeLinejoin="round"
                strokeLinecap="round"
                className="track-sector-stroke"
              />
            ))}

            {/* Corner Numbers */}
            {!isFan &&
              geometry.sampleCorners.map((c) => (
                <text
                  key={`${c.number}-${c.x}`}
                  x={c.x}
                  y={c.y - 6}
                  textAnchor="middle"
                  className="fill-white/45 text-[9px] select-none"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  T{c.number}
                </text>
              ))}

            {/* Sector Boundary Ticks (End of S1 & End of S2) */}
            {geometry.sectorPaths.slice(0, 2).map((sec) => (
              <g key={`gate-${sec.id}`}>
                <line
                  x1={sec.gatePt.x - sec.gatePt.nx * 10}
                  y1={sec.gatePt.y - sec.gatePt.ny * 10}
                  x2={sec.gatePt.x + sec.gatePt.nx * 10}
                  y2={sec.gatePt.y + sec.gatePt.ny * 10}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                />
              </g>
            ))}

            {/* Checkered Start/Finish Line */}
            <line
              x1={geometry.sfPt.x - geometry.sfPt.nx * 13}
              y1={geometry.sfPt.y - geometry.sfPt.ny * 13}
              x2={geometry.sfPt.x + geometry.sfPt.nx * 13}
              y2={geometry.sfPt.y + geometry.sfPt.ny * 13}
              stroke="#FFFFFF"
              strokeWidth={3.5}
              strokeDasharray="3 2"
            />

            {/* Sector Pill Labels near sector midpoints */}
            {geometry.sectorPaths.map((sec) => (
              <g key={`lbl-${sec.id}`}>
                <circle cx={sec.midPt.x} cy={sec.midPt.y} r={10} fill="#0B0C0E" stroke={sec.color} strokeWidth={1.8} />
                <text
                  x={sec.midPt.x}
                  y={sec.midPt.y + 3}
                  textAnchor="middle"
                  className="fill-white text-[9px] font-bold"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {sec.id}
                </text>
              </g>
            ))}

            {/* 3 Speed Trap Beacons (I1, I2, ST) right on the circuit */}
            {geometry.traps.map((trap) => {
              const isSelected = activeTrap === trap.id;
              const speedDisplay =
                mapMode === "duel" && trap.duel
                  ? `${trap.id}: ${Math.max(trap.duel.aVal, trap.duel.bVal).toFixed(0)} kph`
                  : trap.fastest
                  ? `${trap.id}: ${trap.fastest.value.toFixed(0)} kph`
                  : trap.id;
              return (
                <g
                  key={trap.id}
                  onMouseEnter={() => setActiveTrap(trap.id)}
                  onClick={() => setActiveTrap(trap.id)}
                  className="cursor-pointer"
                >
                  <line
                    x1={trap.pt.x}
                    y1={trap.pt.y}
                    x2={trap.lx}
                    y2={trap.ly}
                    stroke={trap.color}
                    strokeWidth={1.2}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={trap.pt.x}
                    cy={trap.pt.y}
                    r={isSelected ? 6.5 : 5}
                    fill={trap.color}
                    stroke="#0B0C0E"
                    strokeWidth={1.6}
                  />
                  <rect
                    x={trap.lx - 42}
                    y={trap.ly - 11}
                    width={84}
                    height={20}
                    rx={2}
                    fill="#13151A"
                    stroke={trap.color}
                    strokeWidth={isSelected ? 1.8 : 1}
                  />
                  <text
                    x={trap.lx}
                    y={trap.ly + 2}
                    textAnchor="middle"
                    className="fill-white text-[9px] font-bold"
                    style={{ fontFamily: "var(--font-mono)" }}
                  >
                    {speedDisplay}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Compact Legend Bar inside Map Frame */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-[#8E95A2]">
            {mapMode === "duel" ? (
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#00D2BE]" /> {driverA} Faster
                </span>
                <span className="inline-flex items-center gap-1.5 text-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E10600]" /> {driverB} Faster
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E10600]" /> S1
                </span>
                <span className="inline-flex items-center gap-1.5 text-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#00D2BE]" /> S2
                </span>
                <span className="inline-flex items-center gap-1.5 text-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F5A623]" /> S3
                </span>
              </div>
            )}
            <span className="inline-flex items-center gap-1 text-[10px]">
              <Flag className="h-3 w-3 text-white" /> Dashed white = Start / Finish
            </span>
          </div>
        </div>

        {/* Right: Sector-by-Sector & Speed Trap Readout */}
        <div className="lg:col-span-5 min-w-0 flex flex-col gap-3">
          {/* Sector Breakdown Strip */}
          <div className="bg-[#1A1D24] border border-white/10 p-4">
            <div className="text-[10px] font-mono-num uppercase tracking-wider text-[#8E95A2] mb-2.5">
              {mapMode === "duel"
                ? `Sector Control (${driverA} vs ${driverB})`
                : isFan
                ? "Fastest Car in Each Sector"
                : "Purple Sector Holders (Qualifying Best)"}
            </div>
            <div className="space-y-2">
              {geometry.sectorPaths.map((sec) => (
                <div
                  key={sec.id}
                  className="flex items-center justify-between gap-2 border-l-2 pl-3 py-1 bg-[#13151A] pr-3 text-xs font-mono-num"
                  style={{ borderLeftColor: sec.color }}
                >
                  <div>
                    <span className="font-bold text-white">{sec.label}</span>
                    <span className="ml-2 text-[10px] text-[#8E95A2]">
                      ({Math.round((sec.endFrac - sec.startFrac) * 100)}% lap)
                    </span>
                  </div>
                  {mapMode === "duel" && sec.duel ? (
                    <div className="text-right">
                      <span className="font-bold" style={{ color: sec.color }}>
                        {sec.duel.winner}
                      </span>{" "}
                      <span className="text-[#A1A8B3]">
                        by {Math.abs(sec.duel.delta).toFixed(isFan ? 2 : 3)}s
                      </span>
                    </div>
                  ) : sec.fastest ? (
                    <div className="text-right">
                      <span className="text-white font-bold">{sec.fastest.code}</span>{" "}
                      <span className="text-[#00D2BE]">{sec.fastest.value.toFixed(isFan ? 2 : 3)}s</span>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          {/* 3 Track Speed Traps Readout */}
          <div className="bg-[#1A1D24] border border-white/10 p-4">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#8E95A2] inline-flex items-center gap-1.5">
                <Gauge className="h-3.5 w-3.5 text-[#F5A623]" />
                {isFan ? "Speed Traps Around Track" : "Speed Trap Telemetry (I1 / I2 / ST)"}
              </span>
              {highlightedTrap && (
                <span className="text-[10px] font-mono-num text-[#F5A623]">Focus: {highlightedTrap.id}</span>
              )}
            </div>
            <div className="space-y-2">
              {geometry.traps.map((trap) => (
                <button
                  key={trap.id}
                  type="button"
                  onClick={() => setActiveTrap(trap.id)}
                  className={`w-full text-left flex items-center justify-between gap-2 border-l-2 pl-3 pr-3 py-1.5 text-xs font-mono-num transition-colors cursor-pointer ${
                    activeTrap === trap.id ? "bg-[#232733]" : "bg-[#13151A] hover:bg-[#1B1E27]"
                  }`}
                  style={{ borderLeftColor: trap.color }}
                >
                  <span className="text-white font-semibold truncate">{trap.label}</span>
                  {mapMode === "duel" && trap.duel ? (
                    <span className="shrink-0">
                      <span className="font-bold" style={{ color: trap.color }}>
                        {trap.duel.winner}
                      </span>{" "}
                      <span className="text-white">{Math.max(trap.duel.aVal, trap.duel.bVal).toFixed(0)} kph</span>{" "}
                      <span className="text-[#8E95A2]">
                        ({trap.duel.delta === 0 ? "tie" : `+${Math.abs(trap.duel.delta).toFixed(0)}`})
                      </span>
                    </span>
                  ) : trap.fastest ? (
                    <span className="shrink-0">
                      <span className="text-white font-bold">{trap.fastest.code}</span>{" "}
                      <span className="text-[#F5A623] font-bold">{trap.fastest.value.toFixed(0)} kph</span>
                    </span>
                  ) : (
                    <span className="text-[#8E95A2]">—</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

