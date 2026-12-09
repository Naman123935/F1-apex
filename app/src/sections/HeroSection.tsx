import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ArrowDown, Cpu, Flag, Gauge, Layers, Timer } from "lucide-react";
import type { ViewMode } from "../components/Navbar";
import type { RaceMeta } from "../types/telemetry";

interface HeroSectionProps {
  selectedRace: RaceMeta | null;
  racesCount: number;
  onStartExploring: () => void;
  mode: ViewMode;
}

export function HeroSection({
  selectedRace,
  racesCount,
  onStartExploring,
  mode,
}: HeroSectionProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const isFan = mode === "fan";

  useEffect(() => {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced || !rootRef.current) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from(".hero-light", {
        opacity: 0.15,
        scale: 0.85,
        duration: 0.25,
        stagger: 0.12,
      }).from(
        ".hero-stagger",
        {
          y: 20,
          opacity: 0,
          duration: 0.5,
          stagger: 0.08,
        },
        "-=0.18"
      );
    }, rootRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="hero"
      ref={rootRef}
      className="relative min-h-[78vh] flex flex-col justify-between pt-32 xl:pt-24 pb-12 px-4 sm:px-6 mx-auto max-w-[1440px] border-b border-white/10"
    >
      {/* Top FIA Starting Gantry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-[#13151A] border border-white/10 px-3 py-2">
            {[0, 1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className="hero-light inline-block h-3.5 w-3.5 rounded-full bg-[#E10600] border border-white/20"
              />
            ))}
          </div>
          <span className="font-mono-num text-xs uppercase tracking-[0.2em] text-[#8E95A2]">
            {isFan ? "F1 Fan Edition // Easy Race Guide" : "FIA Telemetry & Strategy Command"}
          </span>
        </div>

        <div className="font-mono-num text-xs text-[#8E95A2]">
          {isFan ? (
            <>
              RACES COVERED: <span className="text-white">{racesCount} MODERN GPS</span>
            </>
          ) : (
            <>
              DATASET COVERAGE: <span className="text-white">1950–2026</span> // OPENF1 TELEMETRY:{" "}
              <span className="text-[#00D2BE]">70,789 CLEAN LAPS</span>
            </>
          )}
        </div>
      </div>

      {/* Main Editorial Headline */}
      <div className="my-auto py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
        <div className="lg:col-span-8 min-w-0">
          <div className="hero-stagger inline-flex items-center gap-2 border-l-2 border-[#E10600] pl-3 text-xs font-mono-num uppercase tracking-[0.2em] text-[#8E95A2] mb-4">
            {isFan ? "Simple Race Weekend Companion" : "Explainable Machine Learning Pit Wall"}
          </div>
          <h1 className="hero-stagger font-display text-5xl sm:text-7xl lg:text-8xl font-extrabold uppercase tracking-tight leading-[0.92] text-white">
            F1 APEX
            <span className="block text-[#8E95A2] font-bold">
              {isFan ? (
                <>
                  WHO WINS. <span className="text-[#E10600]">WHEN TO PIT.</span>
                </>
              ) : (
                <>
                  PREDICT. EXPLAIN. <span className="text-[#E10600]">PIT TO WIN.</span>
                </>
              )}
            </span>
          </h1>
          <p className="hero-stagger mt-6 max-w-2xl text-sm sm:text-base text-[#A1A8B3] leading-relaxed">
            {isFan
              ? "Pick any Grand Prix in the top bar to see who our AI thinks will win, the best lap to pit for fresh tyres, and which car is fastest — without heavy numbers."
              : "Three leak-free, multi-algorithm benchmarked models working as one pit-wall telemetry system: pre-race expected finishing order with exact TreeSHAP attribution, OpenF1 tyre-degradation curves with optimal pit-window search, and Saturday-to-Sunday sector intelligence."}
          </p>

          <div className="hero-stagger mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onStartExploring}
              className="inline-flex items-center gap-2 bg-[#E10600] hover:bg-[#c50500] text-white font-mono-num text-xs uppercase tracking-widest px-5 py-3 transition-colors cursor-pointer"
            >
              {isFan ? "See Podium Picks" : "Open Pit-Wall Telemetry"}
              <ArrowDown className="h-4 w-4" />
            </button>
            <div className="border border-white/10 bg-[#13151A] px-4 py-2.5 text-xs font-mono-num text-[#8E95A2]">
              {isFan ? "CURRENT GP: " : "ACTIVE SESSION: "}
              <span className="text-white">
                {selectedRace ? `${selectedRace.year} ${selectedRace.name}` : "Loading..."}
              </span>
            </div>
          </div>
        </div>

        {/* Right Card: Simple Weekend Snapshot (Fan) OR 3 ML Benchmark Cards (Addict) */}
        {isFan ? (
          <div className="lg:col-span-4 min-w-0 panel-surface p-6 hero-stagger border-t-2 border-t-[#00D2BE]">
            <div className="text-[11px] font-mono-num uppercase tracking-widest text-[#00D2BE]">
              Race Weekend Quick Facts
            </div>
            <div className="mt-2 font-display text-3xl font-bold uppercase text-white">
              {selectedRace ? selectedRace.name : "Loading Grand Prix..."}
            </div>
            <p className="mt-2 text-xs text-[#A1A8B3]">
              Everything below updates automatically for this race. Want deep telemetry and SHAP statistics? Click{" "}
              <span className="text-white font-semibold">F1 Addict</span> at the top right.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3 pt-4 border-t border-white/10 font-mono-num">
              <div className="bg-[#1A1D24] p-3">
                <div className="text-[10px] text-[#8E95A2] inline-flex items-center gap-1">
                  <Flag className="h-3 w-3 text-[#E10600]" /> LAPS
                </div>
                <div className="text-xl font-bold text-white mt-0.5">{selectedRace?.totalLaps ?? "—"}</div>
              </div>
              <div className="bg-[#1A1D24] p-3">
                <div className="text-[10px] text-[#8E95A2] inline-flex items-center gap-1">
                  <Timer className="h-3 w-3 text-[#F5A623]" /> PIT STOP TIME
                </div>
                <div className="text-xl font-bold text-[#F5A623] mt-0.5">
                  {selectedRace ? `${selectedRace.pitLossS.toFixed(0)}s` : "—"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-4 min-w-0 grid grid-cols-1 gap-3 hero-stagger">
            <div className="panel-surface p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#8E95A2]">
                  01 // Race Model (XGBRegressor)
                </div>
                <div className="mt-1 font-mono-num text-2xl font-bold text-white">
                  84.13% <span className="text-xs font-normal text-[#00D2BE]">(&ge;2/3 Podiums)</span>
                </div>
                <div className="mt-1 text-xs text-[#8E95A2]">
                  91.02% driver-level accuracy across 189 walk-forward races
                </div>
              </div>
              <Cpu className="h-5 w-5 text-[#E10600] shrink-0" />
            </div>

            <div className="panel-surface p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#8E95A2]">
                  02 // Tyre Ensemble (OpenF1)
                </div>
                <div className="mt-1 font-mono-num text-2xl font-bold text-white">
                  0.758s <span className="text-xs font-normal text-[#00D2BE]">MAE (85.38% &le; 1.5s)</span>
                </div>
                <div className="mt-1 text-xs text-[#8E95A2]">
                  HistGBR + XGB Huber + RF across 92 OpenF1 races
                </div>
              </div>
              <Layers className="h-5 w-5 text-[#F5A623] shrink-0" />
            </div>

            <div className="panel-surface p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-mono-num uppercase tracking-wider text-[#8E95A2]">
                  03 // Sector Pace (Ridge + Huber)
                </div>
                <div className="mt-1 font-mono-num text-2xl font-bold text-white">
                  0.699 <span className="text-xs font-normal text-[#00D2BE]">R&sup2; (0.874 Spearman)</span>
                </div>
                <div className="mt-1 text-xs text-[#8E95A2]">
                  {racesCount} modern Grand Prix events indexed live
                </div>
              </div>
              <Gauge className="h-5 w-5 text-[#00D2BE] shrink-0" />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Selected Circuit Bar (shown in Addict mode; Fan mode already has crisp Weekend card above) */}
      {!isFan && selectedRace && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-white/10 border border-white/10">
          <div className="bg-[#13151A] px-4 py-3 min-w-0">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">Circuit</div>
            <div className="text-sm font-semibold text-white truncate">{selectedRace.circuitName}</div>
          </div>
          <div className="bg-[#13151A] px-4 py-3">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">Race Distance</div>
            <div className="font-mono-num text-sm font-semibold text-white">{selectedRace.totalLaps} Laps</div>
          </div>
          <div className="bg-[#13151A] px-4 py-3">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">Measured Pit Loss</div>
            <div className="font-mono-num text-sm font-semibold text-[#F5A623]">{selectedRace.pitLossS.toFixed(1)} s</div>
          </div>
          <div className="bg-[#13151A] px-4 py-3">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2]">Event Date</div>
            <div className="font-mono-num text-sm font-semibold text-white">{selectedRace.date}</div>
          </div>
        </div>
      )}
    </section>
  );
}
