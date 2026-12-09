import { useEffect, useRef } from "react";
import gsap from "gsap";
import { Flame, Radio, Sparkles, Volume2, VolumeX } from "lucide-react";
import type { RaceMeta } from "../types/telemetry";

export type ViewMode = "fan" | "addict";

interface NavbarProps {
  races: RaceMeta[];
  selectedRaceId: number | null;
  onSelectRace: (raceId: number) => void;
  apiStatus: "live" | "loading" | "offline";
  muted: boolean;
  onToggleMute: () => void;
  onNavigate: (sectionId: string) => void;
  activeSection: string;
  mode: ViewMode;
  onChangeMode: (mode: ViewMode) => void;
}

const FAN_LINKS = [
  { id: "grid-shap", label: "Podium Picks" },
  { id: "strategy-lab", label: "Pit Strategy" },
  { id: "sector-intel", label: "Car Speed" },
  { id: "apex-sim", label: "Track Game" },
  { id: "audit-lab", label: "AI Trust" },
];

const ADDICT_LINKS = [
  { id: "grid-shap", label: "01 // Grid & SHAP" },
  { id: "strategy-lab", label: "02 // Pit Window" },
  { id: "sector-intel", label: "03 // Sectors" },
  { id: "apex-sim", label: "04 // Track Sim" },
  { id: "audit-lab", label: "05 // Audit" },
];

export function Navbar({
  races,
  selectedRaceId,
  onSelectRace,
  apiStatus,
  muted,
  onToggleMute,
  onNavigate,
  activeSection,
  mode,
  onChangeMode,
}: NavbarProps) {
  const links = mode === "fan" ? FAN_LINKS : ADDICT_LINKS;
  const pillRef = useRef<HTMLDivElement | null>(null);
  const mobileNavRef = useRef<HTMLDivElement | null>(null);

  // Smooth GSAP sliding pill inside the Fan / Addict toggle without shifting layout
  useEffect(() => {
    if (!pillRef.current) return;
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const targetX = mode === "fan" ? 0 : 94;
    if (prefersReduced) {
      gsap.set(pillRef.current, { x: targetX });
    } else {
      gsap.to(pillRef.current, {
        x: targetX,
        duration: 0.28,
        ease: "power3.out",
      });
    }
  }, [mode]);

  return (
    <header className="fixed top-0 inset-x-0 z-50 border-b border-white/10 bg-[#0B0C0E]/95 backdrop-blur-md">
      <div className="mx-auto flex xl:grid xl:grid-cols-[216px_1fr_auto] max-w-[1440px] items-center justify-between gap-3 px-4 py-2.5 sm:px-6 min-h-[58px]">
        {/* Brand (fixed width so mode subtitle never shifts nav/buttons) */}
        <button
          type="button"
          onClick={() => onNavigate("hero")}
          className="flex items-center gap-2.5 text-left focus:outline-none cursor-pointer w-[216px] shrink-0"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center bg-[#E10600] font-display text-sm font-extrabold tracking-tight text-white">
            F1
          </span>
          <div className="min-w-0">
            <div className="font-display text-lg font-bold tracking-wider text-white leading-none whitespace-nowrap">
              APEX{" "}
              <span className="text-[#8E95A2] font-normal">
                {mode === "fan" ? "// FAN VIEW" : "// TELEMETRY"}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] font-mono-num uppercase tracking-widest text-[#8E95A2] whitespace-nowrap">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  apiStatus === "live"
                    ? "bg-[#00D2BE] pulse-dot"
                    : apiStatus === "loading"
                    ? "bg-[#F5A623]"
                    : "bg-[#E10600]"
                }`}
              />
              {apiStatus === "live" ? "Live Engine" : apiStatus === "loading" ? "Syncing..." : "API Offline"}
            </div>
          </div>
        </button>

        {/* Desktop Section Navigation (isolated center column so toggle position stays 100% locked) */}
        <nav
          aria-label="Primary dashboard sections"
          className="hidden xl:flex items-center justify-center gap-1 min-w-0"
        >
          {links.map((link) => {
            const isActive = activeSection === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => onNavigate(link.id)}
                className={`w-[128px] text-center px-2 py-1.5 text-[11px] font-mono-num uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap truncate ${
                  isActive
                    ? "bg-white/12 text-white border-b-2 border-[#E10600]"
                    : "text-[#8E95A2] hover:text-white hover:bg-white/5 border-b-2 border-transparent"
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Right Controls: Pinned fixed widths so clicking Fan/Addict never shifts anything */}
        <div className="flex items-center justify-end gap-2 shrink-0">
          {/* Fixed-geometry Mode Switcher with GSAP sliding background */}
          <div
            role="group"
            aria-label="Experience mode"
            className="relative inline-grid grid-cols-2 w-[190px] border border-white/15 bg-[#13151A] p-[1px] shrink-0"
          >
            <div
              ref={pillRef}
              aria-hidden="true"
              className={`absolute top-[1px] left-[1px] h-[calc(100%-2px)] w-[94px] transition-colors duration-200 ${
                mode === "fan" ? "bg-[#00D2BE]" : "bg-[#E10600]"
              }`}
            />
            <button
              type="button"
              onClick={() => onChangeMode("fan")}
              aria-pressed={mode === "fan"}
              className={`relative z-10 inline-flex h-7 w-[94px] items-center justify-center gap-1 text-[11px] font-mono-num uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                mode === "fan" ? "text-[#0B0C0E] font-bold" : "text-[#8E95A2] hover:text-white"
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              <span>F1 Fan</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode("addict")}
              aria-pressed={mode === "addict"}
              className={`relative z-10 inline-flex h-7 w-[94px] items-center justify-center gap-1 text-[11px] font-mono-num uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                mode === "addict" ? "text-white font-bold" : "text-[#8E95A2] hover:text-white"
              }`}
            >
              <Flame className="h-3 w-3 shrink-0" />
              <span>F1 Addict</span>
            </button>
          </div>

          {/* Grand Prix Selector */}
          <div className="hidden sm:flex items-center gap-1.5 border border-white/10 bg-[#13151A] px-2.5 h-[30px] w-[180px] lg:w-[205px] shrink-0">
            <Radio className="h-3.5 w-3.5 text-[#E10600] shrink-0" />
            <label htmlFor="gp-select" className="sr-only">
              Select Grand Prix
            </label>
            <select
              id="gp-select"
              value={selectedRaceId ?? ""}
              onChange={(e) => onSelectRace(Number(e.target.value))}
              className="bg-transparent text-xs font-mono-num text-white focus:outline-none cursor-pointer w-full truncate"
            >
              {races.map((r) => (
                <option key={r.raceId} value={r.raceId} className="bg-[#13151A] text-white">
                  {r.year} R{String(r.round).padStart(2, "0")} — {r.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? "Unmute pit wall audio" : "Mute pit wall audio"}
            className="inline-flex h-[30px] items-center justify-center gap-1.5 border border-white/10 bg-[#13151A] px-2.5 text-xs font-mono-num text-[#8E95A2] hover:text-white hover:border-white/25 transition-colors cursor-pointer shrink-0 md:w-[82px]"
          >
            {muted ? (
              <VolumeX className="h-3.5 w-3.5 text-[#E10600] shrink-0" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-[#00D2BE] shrink-0" />
            )}
            <span className="hidden md:inline">{muted ? "MUTED" : "AUDIO"}</span>
          </button>
        </div>
      </div>

      {/* Compact Section Strip for < xl screens */}
      <nav
        ref={mobileNavRef}
        aria-label="Mobile and tablet dashboard sections"
        className="flex xl:hidden items-center gap-1 overflow-x-auto border-t border-white/10 px-4 py-1.5 sm:px-6"
      >
        {links.map((link) => {
          const isActive = activeSection === link.id;
          return (
            <button
              key={link.id}
              type="button"
              onClick={() => onNavigate(link.id)}
              className={`shrink-0 px-2.5 py-1 text-[11px] font-mono-num uppercase tracking-wider transition-colors cursor-pointer ${
                isActive
                  ? "bg-white/12 text-white border-b-2 border-[#E10600]"
                  : "text-[#8E95A2] hover:text-white"
              }`}
            >
              {link.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
