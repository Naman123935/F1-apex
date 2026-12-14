import { RaceReplay, type Entry, type Circuit } from "./RaceReplay";
import type {RaceMeta} from "../types/telemetry";
import { useEffect, useState } from "react";

type Driver = { id:number; name:string; laps:number[]; stops:number[]; sectors:Record<number, number[]> };
type Story = { replay:Entry[]; layout:Circuit|null; drivers:Driver[]; flags:Record<number,string[]> };
type Window = {start:number; end:number; gain:number};

function Comparison({story}: {story:Story}) {
  const eligible = story.drivers.filter(d => story.drivers.some(e => e.id !== d.id && e.laps.length === d.laps.length));
  const [first, setFirst] = useState(eligible[0]?.id);
  const [second, setSecond] = useState<number>();
  const [selected, setSelected] = useState<number>();
  const a = eligible.find(d => d.id === first);
  const rivals = eligible.filter(d => d.id !== first && d.laps.length === a?.laps.length);
  const b = rivals.find(d => d.id === second) ?? rivals[0];
  if (!a || !b) return <p>Complete lap timing for two classified drivers on the same lap count is unavailable. Choose another Grand Prix in the race selector.</p>;

  const gaps = [0];
  a.laps.forEach((time,i) => gaps.push(gaps[i] + (b.laps[i] - time)/1000));
  const windows:Window[] = [];
  for (let end=5; end<gaps.length; end++) {
    windows.push({start:end-4, end, gain:gaps[end]-gaps[end-5]});
  }
  const highlights:Window[] = [];
  for (const w of [...windows].sort((x,y) => Math.abs(y.gain)-Math.abs(x.gain))) {
    if (highlights.every(v => v.end<w.start || v.start>w.end)) highlights.push(w);
    if (highlights.length === 3) break;
  }
  const w = windows.find(v => v.end===selected) ?? highlights[0];
  const hi = Math.max(1,...gaps), lo = Math.min(-1,...gaps);
  const x = (lap:number) => 45+710*lap/a.laps.length;
  const y = (gap:number) => 16+155*(hi-gap)/(hi-lo);
  const laps = Array.from({length:5},(_,i)=>w.start+i);
  const sectorGains = [0,1,2].map(i => laps.reduce((sum,l) => sum+(b.sectors[l]?.[i]??NaN)-(a.sectors[l]?.[i]??NaN),0));
  const best = sectorGains.indexOf(w.gain>=0 ? Math.max(...sectorGains): Math.min(...sectorGains));
  const flags = [...new Set(laps.flatMap(l=>story.flags[l]??[]))];
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-4">{[a,b].map((d,i)=><label key={i} className="text-sm">Driver {i+1}
      <select className="ml-2 rounded bg-[#181d24] p-2" value={d.id} onChange={e=>{
        if(i===0) {setFirst(Number(e.target.value)); setSecond(undefined);} else setSecond(Number(e.target.value));
        setSelected(undefined);
      }}>{(i===0?eligible:rivals).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>)}</div>
    <p>Accumulated lap-time advantage in seconds. Above zero favors {a.name}. Below zero favors {b.name}.</p>
    <svg viewBox="0 0 780 200" role="img" aria-label="Lap-time advantage by lap, with selected five-lap window highlighted" className="w-full bg-black/30">
      <rect x={x(w.start-1)} y="12" width={x(w.end)-x(w.start-1)} height="163" fill="#00D2BE" opacity=".15"/>
      <line x1="45" x2="755" y1={y(0)} y2={y(0)} stroke="#888"/>
      <polyline fill="none" stroke="#00D2BE" strokeWidth="2.5" points={gaps.map((g,i)=>x(i)+","+y(g)).join(" ")}/>
      <g fill="#afb8c4" fontSize="12"><text x="1" y="20">+{hi.toFixed(0)}s</text><text x="1" y="170">{lo.toFixed(0)}s</text><text x="45" y="194">Start</text><text x="701" y="194">Lap {a.laps.length}</text></g>
    </svg>
    <div className="flex flex-wrap gap-2">{highlights.map(v=><button key={v.end} onClick={()=>setSelected(v.end)} aria-pressed={v.end===w.end} className="panel-surface px-3 py-2 aria-pressed:text-[#00D2BE]">Laps {v.start}–{v.end} · {Math.abs(v.gain).toFixed(1)}s</button>)}</div>
    <label className="block">Explore a five-lap window ending on lap {w.end}
      <input className="block w-full" type="range" min={5} max={a.laps.length} value={w.end} onChange={e=>setSelected(Number(e.target.value))}/></label>
    <p className="text-xl font-bold">Laps {w.start}–{w.end} · {w.gain===0?"Level on time":(w.gain>0?a.name:b.name)+" gained "+Math.abs(w.gain).toFixed(2)+"s"}</p>
    <p>{[a,b].map(d=>{const stops=d.stops.filter(l=>laps.includes(l));return stops.length?d.name+" pitted on lap "+stops.join(", ")+".":d.name+" had no recorded stop in this window.";}).join(" ")}
      {best>=0 && " Largest sector contribution: S"+(best+1)+" ("+Math.abs(sectorGains[best]).toFixed(2)+"s)."}
      {flags.length>0 && " Race-control flags: "+flags.join(", ")+ "."}</p>
  </div>;
}

export function RaceStory({race,active}:{race:RaceMeta;active:boolean}) {
  const {raceId,name:raceName}=race;
  const [story,setStory] = useState<Story>();
  const [error,setError] = useState(false);
  useEffect(()=>{
    const request=new AbortController();
    fetch("/api/race/"+raceId+"/story",{signal:request.signal}).then(r=>{
      if(!r.ok) throw new Error();
      return r.json();
    }).then(setStory).catch(()=>{if(!request.signal.aborted)setError(true);});
    return ()=>request.abort();
  },[raceId]);
  return <>
    <RaceReplay race={race} layout={story?.layout} active={active} drivers={story?.replay} error={error} />
    <section className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6"><div className="panel-surface space-y-4 p-6">
    <p className="text-sm text-[#a1a8b3]">{raceName}</p><h2 className="font-display text-4xl">Where did the race turn?</h2>
    {story?<Comparison story={story}/>:<p>{error?"Race timing could not be loaded.":"Loading lap times…"}</p>}
  </div></section></>;
}
