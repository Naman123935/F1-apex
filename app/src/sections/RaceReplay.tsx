import { useEffect, useMemo, useState } from "react";
import { Pause, Play, RotateCcw, ChevronLeft, ChevronRight } from "lucide-react";
import type { RaceMeta, TrackLayoutData } from "../types/telemetry";
import "./replay.css";

export type Entry={id:number;name:string;code:string;finish:number|null;status:string;completed:number;laps:number[]};
export type Circuit=Pick<TrackLayoutData,"points"|"corners"|"circuitName"|"viewBoxWidth"|"viewBoxHeight">;
type Props={race:RaceMeta; layout?:Circuit|null; drivers?:Entry[]; active:boolean;error:boolean};
const colors=["#ffcc54","#c1d9ff","#ff8965"];
const pad=(v:number)=>String(v).padStart(2,"0");
const accent=(d:Entry)=>colors[(d.finish??0)-1]??"#6ff5de";
function clock(ms:number){
  const s=Math.floor(ms/1000);
  return pad(Math.floor(s/3600))+":"+pad(Math.floor(s/60)%60)+":"+pad(s%60);
}
function lapTime(ms:number){
  return ms?Math.floor(ms/60000)+":"+((ms%60000)/1000).toFixed(3).padStart(6,"0"):"—";
}
function makeField(drivers:Entry[]){
  return drivers.map(d=>{
    const times=[0];
    for(const ms of d.laps)times.push(times[times.length-1]+ms);
    return {...d,times,end:times[times.length-1]};
  });
}
type Runner=ReturnType<typeof makeField>[number];
function locate(d:Runner,time:number,pts:Circuit["points"]){
  let low=0,high=d.laps.length;
  while(low<high){
    const mid=(low+high+1)>>1;
    if(d.times[mid]<=time)low=mid;else high=mid-1;
  }
  const k=low;
  const running=k<d.laps.length;
  const fraction=running?(time-d.times[k])/d.laps[k]:0;
  const n=fraction*pts.length,ix=Math.floor(n);
  const a=pts[ix]??[0,0],b=pts[(ix+1)%pts.length]??a;
  const label=running?lapTime(d.laps[k-1]):k<d.completed?"No data":d.finish?"Finish":d.status==="W"?"DNS":"Out";
  return {k,running,label,fraction,x:a[0]+(b[0]-a[0])*(n-ix),y:a[1]+(b[1]-a[1])*(n-ix)};
}

export function RaceReplay({race,layout,drivers,active,error}:Props){
  const [playing,play]=useState(()=>!matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [speed,setSpeed]=useState(8);
  const [fraction,seek]=useState(.38);
  const [chosen,choose]=useState(0);
  const field=useMemo(()=>makeField(drivers??[]),[drivers]);
  const duration=Math.max(0,...field.map(d=>d.end));
  const time=duration*fraction;
  const pts=layout?.points??[];
  const path=useMemo(()=>pts.length?"M"+pts.map(p=>p.join(",")).join("L")+"Z":"",[pts]);
  useEffect(()=>{
    if(!playing||!active||!duration)return;
    let id=0,previous=performance.now();
    function animate(now:number){
      const delta=Math.min(now-previous,150);
      previous=now;
      seek(v=>Math.min(1,v+delta*speed/duration));
      id=requestAnimationFrame(animate);
    }
    id=requestAnimationFrame(animate);
    return ()=>cancelAnimationFrame(id);
  },[active,playing,duration,speed]);
  useEffect(()=>{if(fraction>=1)play(false)},[fraction]);
  const positions=field.map(d=>locate(d,time,pts));
  const driver=field[chosen],selected=positions[chosen];
  const leader=field.find(d=>d.finish===1&&d.end)||field.find(d=>d.end);
  const lap=leader?Math.min(leader.laps.length,locate(leader,time,pts).k+1):0;
  const title=layout?.circuitName||race.country;
  const scrub=(v:number)=>{play(false);seek(Math.max(0,Math.min(1,v)))};
  const stepLap=(dir:number)=>{
    if(leader) scrub(leader.times[Math.max(0,Math.min(leader.laps.length,lap-1+dir))]/duration);
  };
  const order=field.map((_,i)=>i).sort((a,b)=>Number(a===chosen)-Number(b===chosen)||b-a);
  return <div className="replay">
    <div className="race-heading">
      <div><small>{race.year} &nbsp; / &nbsp; ROUND {pad(race.round)} &nbsp; / &nbsp; {race.name}</small>
      <h2 className={title.length>12?"long-title":""}>{title}</h2></div>
      <div className="lap-count"><small>RACE REPLAY</small><strong>{pad(lap)} <em>/ {leader?.laps.length??race.totalLaps}</em></strong></div>
    </div>
    <div className="race-map">
      {layout&&path?<svg role="group" aria-label={title+" circuit. Positions estimated from lap times."} viewBox={`-8 -22 ${layout.viewBoxWidth+16} ${layout.viewBoxHeight+38}`}>
        <defs>
          <linearGradient id="asphalt" x2="0" y2="1"><stop stopColor="#424d59"/><stop offset="1" stopColor="#18212e"/></linearGradient>
          <pattern id="finish" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#05080b"/><path fill="white" d="M0 0h3v3H0zM3 3h3v3H3z"/></pattern>
        </defs>
        <g fill="none" strokeLinejoin="round">
          <path d={path} stroke="#020407" strokeWidth="23" transform="translate(0 8)"/>
          <path d={path} stroke="#51616a" strokeWidth="21" transform="translate(0 4)"/>
          <path d={path} stroke="#adbac6" strokeWidth="20"/>
          <path d={path} stroke="url(#asphalt)" strokeWidth="17"/>
          <path d={path} stroke="#adbdce" strokeWidth=".9" strokeDasharray="6 6" opacity=".55"/>
          {selected?.running&&<path d={path} stroke={accent(driver)} strokeWidth="4" strokeLinecap="round" pathLength="1" strokeDasharray=".042 .958" strokeDashoffset={.042-selected.fraction}/>}
        </g>
        {layout.corners.filter((_,i)=>i%3===0).map(c=><text key={c.number} x={c.x} y={c.y-16} textAnchor="middle" fill="#a7bed2" fontSize="11">T{c.number}</text>)}
        <rect x="-4" y="-10" width="8" height="20" transform={`translate(${pts[0]}) rotate(${Math.atan2(pts[1][1]-pts[0][1],pts[1][0]-pts[0][0])*180/Math.PI})`} fill="url(#finish)"/>
        {order.map(i=>{
          const d=field[i],pos=positions[i],podium=!!d.finish&&d.finish<=3;
          if(!pos.running)return null;
          const color=podium||i===chosen?accent(d):"#e1ebf7";
          return <g key={d.id} transform={`translate(${pos.x},${pos.y})`} onClick={()=>choose(i)} style={{cursor:"pointer"}}>
            <title>{d.name}</title>
            <circle r={podium?12:8} fill={color} opacity={podium?.28:.08}/>
            <circle r={podium?6.7:4.3} fill={color} stroke="#050910" strokeWidth="1.7"/>
            {i===chosen&&<g pointerEvents="none">
              <circle r="10" fill="none" stroke="white" strokeWidth="1.3"/>
              <path d="M0 -10v-14" stroke={color}/>
              <rect x="-20" y="-43" width="40" height="20" rx="3" fill={color}/>
              <text y="-29" textAnchor="middle" fontSize="13" fontWeight="800" fill="#070c11">{d.code}</text>
            </g>}
          </g>
        })}
      </svg>:<p>{drivers?"Circuit map unavailable":"Loading circuit…"}</p>}
      <small className="map-legend">Positions estimated from recorded lap times</small>
    </div>
    <aside className="timing-tower">
      <div className="field-title">Final order <span>{field.length} drivers</span></div>
      <div className="race-rows" data-lenis-prevent>
        {field.map((d,i)=><button key={d.id} data-medal={d.finish&&d.finish<=3?d.code:undefined} aria-pressed={i===chosen} aria-label={"Follow "+d.name} onClick={()=>choose(i)}>
          <b style={{color:accent(d)}}>{d.finish&&d.finish<=3?"P"+d.finish:d.finish??"–"}</b>
          <span>{d.code}</span><em>{positions[i].label}</em>
        </button>)}
      </div>
    </aside>
    <div className="race-transport">
      {duration>0?<><div className="race-control-line">
        <button aria-label="Previous lap" onClick={()=>stepLap(-1)}><ChevronLeft size={18}/></button>
        <button className="playback" aria-label={playing?"Pause replay":"Play replay"} onClick={()=>{if(fraction===1)seek(0);play(!playing)}}>{fraction===1?<RotateCcw size={17}/>:playing?<Pause size={17}/>:<Play size={17}/>}</button>
        <button aria-label="Next lap" onClick={()=>stepLap(1)}><ChevronRight size={18}/></button>
        <button aria-label="Change playback speed" onClick={()=>setSpeed(speed===32?1:speed*2)}>{speed}×</button>
        <span className="following"><strong style={{color:accent(driver)}}>{driver.name}</strong> · {selected.running?"Lap "+(selected.k+1):selected.label}</span>
        <time>{clock(time)} <span>/ {clock(duration)}</span></time>
      </div>
      <input type="range" aria-label="Race timeline" aria-valuetext={clock(time)+" lap "+lap} min="0" max={duration} step="1" value={Math.round(time)}
        onPointerDown={()=>play(false)} onChange={e=>scrub(Number(e.target.value)/duration)}
        onKeyDown={e=>{if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();scrub(fraction+(e.key==="ArrowLeft"?-1:1)*5000/duration)}}}
        style={{background:`linear-gradient(90deg,#ff654a ${100*fraction}%,#46525d ${100*fraction}%)`}}/>
      </>:<p>{error?"Timing unavailable":drivers?"No recorded laps for this event. Select a different race.":"Loading race timing…"}</p>}
    </div>
  </div>;
}
