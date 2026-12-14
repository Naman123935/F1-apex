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


export const links = [["hero","Garage"],["weekend","Replay"],["grid-shap","Podium"],["strategy-lab","Strategy"],["sector-intel","Sectors"],["apex-sim","Drive"],["audit-lab","Models"]];
export function Navbar({races,selectedRaceId,onSelectRace,muted,onToggleMute,onNavigate,activeSection,mode,onChangeMode}:NavbarProps){
  return <header className="studio-nav">
    <button className="wordmark" onClick={()=>onNavigate("hero")}>APEX<span>.</span></button>
    <nav>{links.map(([id,title])=><button key={id} aria-current={activeSection===id?"location":undefined} onClick={()=>onNavigate(id)}>{title}</button>)}</nav>
    <select aria-label="Grand Prix" value={selectedRaceId??""} onChange={e=>onSelectRace(Number(e.target.value))}>
      {races.map(r=><option key={r.raceId} value={r.raceId}>{r.year} · {r.name}</option>)}
    </select>
    <button onClick={()=>onChangeMode(mode==="fan"?"addict":"fan")}>{mode==="fan"?"Fan view":"Expert view"}</button>
    <button aria-label="Toggle sound" onClick={onToggleMute}>{muted?"Muted":"Sound on"}</button>
  </header>;
}
