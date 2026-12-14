import {eventState,locate,predictedField,raceStep,recordings,standings,watchLap,type EventKind} from "../drive/grandPrix";
import {useLayoutEffect,useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Camera,Pause,Play,RotateCcw} from "lucide-react";
import {advice,advance,brakeWarning,circuit,delta,fmt,N,newLap,tyres,type Inputs,type Tyre} from "../drive/physics";
import {buildWorld} from "../drive/world";
import {engineSound} from "../drive/sound";
import type {Circuit,Entry} from "./RaceReplay";
import type {RacePredictionResponse,RaceMeta,SectorResponse,StrategyResponse} from "../types/telemetry";
import "../drive/drive.css";

type Props={predictions:RacePredictionResponse|null;lockDrive:()=>()=>void;active:boolean;race:RaceMeta|null;muted:boolean;strategy:StrategyResponse|null;
  currentCompound:string;currentAge:number;sectors:SectorResponse|null};
type Session={layout:Circuit;replay:Entry[];drivers:{id:number;stops:number[]}[]};
type Mode="brief"|"grid"|"race"|"paused"|"finish";
const empty=():Inputs=>({gas:false,brake:false,left:false,right:false});
const keys:Record<string,keyof Inputs>={ShiftLeft:"boost",ShiftRight:"boost",KeyW:"gas",ArrowUp:"gas",KeyS:"brake",ArrowDown:"brake",KeyA:"left",ArrowLeft:"left",KeyD:"right",ArrowRight:"right"};
const colour={SOFT:"#ff5348",MEDIUM:"#ffce48",HARD:"#ffffff"};
const ratios=[0,90,130,165,202,240,274,307,350];
function rev(v:number){
  const gear=Math.max(1,ratios.findIndex(r=>r>=v*3.6));
  return {gear,rpm:Math.round(Math.max(3800,12900*v*3.6/ratios[gear]))};
}

export function ApexCanvasGame(props:Props){
  const {active,race}=props;
  const [session,setSession]=useState<Session>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!active||!race||session)return;
    const abort=new AbortController();
    setFailed(false);
    fetch("/api/race/"+race.raceId+"/story",{signal:abort.signal})
      .then(r=>{if(!r.ok)throw new Error();return r.json()})
      .then(data=>{if(!data.layout?.points?.length)throw new Error();setSession(data)})
      .catch(()=>{if(!abort.signal.aborted)setFailed(true)});
    return ()=>abort.abort();
  },[active,race,session]);
  return <section id="apex-sim" className="drive">
    {session&&race?<HotLap {...props} session={session} race={race}/>:
      <div className="drive-message">{failed?"Circuit unavailable. Choose another Grand Prix.":"Preparing the circuit…"}</div>}
  </section>;
}

function HotLap({predictions,lockDrive,active,race,session,muted,strategy,currentAge,currentCompound,sectors}:Props&{session:Session;race:RaceMeta}){
  const {layout,replay}=session;
  const rivals=useMemo(()=>replay.flatMap(d=>{
    const best=Math.min(...d.laps.filter(ms=>ms>30000));
    return isFinite(best)?[{name:d.name,code:d.code,time:best/1000,number:d.laps.indexOf(best)+1}]:[];
  }),[replay]);
  const [rivalIndex,pick]=useState(0);
  const rival=rivals[rivalIndex];
  const reference=rival?.time??90;
  const track=useMemo(()=>circuit(layout.points,rivals[0]?.time??90,layout.circuitName),[layout,rivals]);
  const [kind,chooseKind]=useState<EventKind>("Flying lap");
  const gp=kind==="Grand Prix",watch=kind==="Driver replay";
  const [practice,rehearse]=useState(false);
  const [short,sprint]=useState(false);
  const [duel,setDuel]=useState(false);
  const [opponent,focusRival]=useState(0);
  const [driver,follow]=useState(0);
  const [rate,setRate]=useState(4);
  const [nextTyre,prepare]=useState<Tyre>("HARD");
  const laps=short?Math.min(5,race.totalLaps):race.totalLaps;
  const loss=race.pitLossS>0?race.pitLossS:22;
  const grid=predictions?.grid;
  const target=grid?.[opponent];
  const archive=useMemo(()=>recordings(replay,session.drivers??[],loss),[replay,session.drivers,loss]);
  const focus=archive[driver];
  const end=focus?.times.at(-1)??0;
  const field=useMemo(()=>watch?archive:gp&&grid?predictedField(duel&&target?[target]:grid,laps,rivals[0]?.time??90,loss,track):[],
    [watch,archive,gp,grid,duel,target,laps,rivals,loss,track]);
  const event=useRef(eventState("MEDIUM"));
  const [timing,report]=useState(()=>({...event.current}));
  const [position,setPosition]=useState(1);
  const [rivalPosition,setRivalPosition]=useState(1);
  const [dots,mapField]=useState<number[]>([]);
  const matching=sectors?.exactMatch&&sectors.year===race.year?sectors.trackLayout:null;
  const gates=useMemo(()=>[(matching?.s1EndFrac||1/3)*N,(matching?.s2EndFrac||2/3)*N,N],[matching]);
  const [mode,setMode]=useState<Mode>("brief");
  const [ready,setReady]=useState(false);
  const [error,setError]=useState(false);
  const [onboard,setOnboard]=useState(false);
  const [guide,showGuide]=useState(true);
  const [tyre,select]=useState<Tyre>(tyres.find(t=>t===currentCompound)??"MEDIUM");
  const [used,setUsed]=useState(false);
  const [count,setCount]=useState(3);
  const lap=useRef(newLap(track));
  const [hud,display]=useState(()=>({...lap.current}));
  const input=useRef(empty());
  const canvas=useRef<HTMLCanvasElement>(null);
  const world=useRef<ReturnType<typeof buildWorld>|null>(null);
  const sound=useRef<ReturnType<typeof engineSound>|null>(null);
  const countdown=useRef(3);
  const mute=useRef(muted);mute.current=muted;
  const recordKey="apex-lap-v3-"+race.raceId;
  const [record,setRecord]=useState(()=>{try{return Number(localStorage.getItem(recordKey))||0}catch{return 0}});
  const wear=useMemo(()=>{
    const curve=strategy?.wearCurves.filter(r=>r.compound===tyre).sort((a,b)=>a.tyre_age-b.tyre_age);
    if(!curve?.length)return null;
    const nearest=curve.reduce((a,b)=>Math.abs(b.tyre_age-currentAge)<Math.abs(a.tyre_age-currentAge)?b:a);
    return nearest.delta_s-curve[0].delta_s;
  },[strategy,currentAge,tyre]);
  const penalty=useRef(0);
  function box(){
    const state=event.current;
    if(practice||!gp||state.remaining||state.completed>=laps-1)return;
    if(!state.queued&&lap.current.u>=N+track.lane.start)return;
    state.queued=state.queued?null:nextTyre;
    report({...state});
  }
  function start(previewPit=false){
    if(!ready)return;
    if(!sound.current&&!mute.current&&typeof AudioContext!=="undefined"){
      try{sound.current=engineSound()}catch{/* Audio may be unavailable. */}
    }
    rehearse(previewPit);
    field.forEach(d=>{d.delay=0;d.kick=0});
    event.current=eventState(tyre);
    report({...event.current});setPosition(gp?field.length+1:1);mapField([]);
    if(watch)setRate(4);
    penalty.current=used?wear??0:0;
    lap.current=newLap(track);input.current=empty();countdown.current=watch?0:3;
    if(previewPit){
      lap.current.u=N+track.lane.start;
      event.current.queued=tyre==="HARD"?"MEDIUM":"HARD";
      countdown.current=0;
    }
    display({...lap.current});setCount(3);setMode(watch||previewPit?"race":"grid");
  }
  function reset(){
    rehearse(false);
    event.current=eventState(tyre);report({...event.current});
    lap.current=newLap(track);input.current=empty();display({...lap.current});setMode("brief");
  }
  useEffect(()=>()=>{
    sound.current?.close();sound.current=null;
    world.current?.dispose();world.current=null;
  },[]);
  useEffect(()=>{
    if(!active||world.current||!canvas.current)return;
    try{
      world.current=buildWorld(canvas.current,track,ok=>{setReady(ok);setError(!ok)});
    }catch{setError(true)}
  },[active,track]);
  const live=mode==="race"||mode==="grid";
  useLayoutEffect(()=>{
    if(!active||!live)return;
    canvas.current?.focus({preventScroll:true});
    return lockDrive();
  },[active,live,lockDrive]);
  useLayoutEffect(()=>{
    function pause(){
      input.current=empty();
      setMode(m=>m==="race"||m==="grid"?"paused":m);
    }
    if(!active){pause();return}
    function down(e:KeyboardEvent){
      if(e.altKey||e.metaKey||e.ctrlKey)return;
      const control=keys[e.code]??keys[e.key];
      if(e.code==="KeyB"&&gp&&live&&!e.repeat){box();return}
      if(control&&live&&!watch){
        e.preventDefault();e.stopPropagation();
        input.current[control]=true;
        return;
      }
      if((e.target as HTMLElement)?.matches("input,select,textarea"))return;
      if(e.code==="KeyC"&&!e.repeat)setOnboard(v=>!v);
      if(e.code==="Escape"||e.code==="KeyP"){
        if(!e.repeat)setMode(m=>m==="paused"?(countdown.current>0?"grid":"race"):m==="race"||m==="grid"?"paused":m);
        return;
      }

    }
    const up=(e:KeyboardEvent)=>{const k=keys[e.code]??keys[e.key];if(k)input.current[k]=false};
    window.addEventListener("apex:navigate",pause);
    window.addEventListener("keydown",down,true);window.addEventListener("keyup",up,true);
    window.addEventListener("blur",pause);document.addEventListener("visibilitychange",pause);
    return ()=>{
      window.removeEventListener("apex:navigate",pause);
      window.removeEventListener("keydown",down,true);window.removeEventListener("keyup",up,true);
      window.removeEventListener("blur",pause);document.removeEventListener("visibilitychange",pause);
    };
  },[active,mode,gp,watch,nextTyre,laps,practice]);
  useEffect(()=>{
    if(!active||!ready)return;
    let frame=0,previous=performance.now(),lastHud=0;
    const racing=mode==="race"||mode==="grid";
    const render=(now:number)=>{
      let dt=Math.max(0,Math.min((now-previous)/1000,.15));
      previous=now;
      const s=lap.current;
      if(mode==="grid"){
        countdown.current=Math.max(0,countdown.current-dt);
        setCount(Math.ceil(countdown.current));
        if(countdown.current<=0)setMode("race");
      }
      const state=event.current;
      if(practice&&state.phase!=="Service")dt*=2;
      if(mode==="race"&&watch&&focus){
        state.clock=Math.min(end,state.clock+dt*rate);
        watchLap(track,focus,state.clock,s);
        if(state.clock>=end)setMode("finish");
      }else if(mode==="race"){
        while(dt>0){
          const step=Math.min(dt,1/120);dt-=step;
          if(gp)raceStep(track,s,state,step,input.current,gates,laps,loss,practice?[]:field);
          else advance(track,s,input.current,step,tyre,penalty.current,gates);
        }
        if(practice&&state.stops){reset();return}
        if(s.u>=N){
          display({...s});setMode("finish");input.current=empty();
          const result=s.splits[2];
          if(!gp&&(!record||result<record)){
            setRecord(result);
            try{localStorage.setItem(recordKey,String(result))}catch{/* private storage */}
          }
        }
      }
      const finished=watch?state.clock>=end:s.u>=N;
      const elapsed=watch?state.clock:state.elapsed;
      const progress=watch?locate(focus,state.clock,track).distance:state.completed+(finished?0:s.u/N);
      const table=!practice&&(gp||watch)?standings(field,track,elapsed,progress,watch?focus.id:-1,gp&&finished?state.elapsed+state.penalties:undefined):null;
      if(racing&&(now-lastHud>50||finished)){
        if(table||practice)report({...state});
        if(table){
          setPosition(table.position);
          mapField(table.others.filter(p=>!p.finished).map(p=>p.u));
          const rivalCar=table.others.find(p=>p.id===target?.driverId);
          if(rivalCar)setRivalPosition(1+Number(progress>rivalCar.distance||(finished&&state.elapsed+state.penalties<rivalCar.end))+table.others.filter(p=>p.distance>rivalCar.distance||
            (p.distance===rivalCar.distance&&p.end<rivalCar.end)).length);
        }
        lastHud=now;display({...s,splits:[...s.splits]});
        sound.current?.update(rev(s.v).rpm,watch?s.v>30:input.current.gas,!mute.current&&!state.remaining&&(!watch||rate>0&&s.v>0));
      }
      world.current?.draw(s,reference,!watch&&input.current.brake,guide&&!watch,mode==="brief",onboard,
        mode==="brief"?undefined:practice?[]:table?.others,gp);
      if(racing&&!finished)frame=requestAnimationFrame(render);
    };
    frame=requestAnimationFrame(render);
    const resize=new ResizeObserver(()=>{
      if(!racing){cancelAnimationFrame(frame);frame=requestAnimationFrame(render)}
    });
    resize.observe(canvas.current!);
    return ()=>{cancelAnimationFrame(frame);resize.disconnect();sound.current?.update(0,false,false)};
  },[active,mode,ready,reference,track,guide,tyre,gates,record,onboard,watch,gp,laps,loss,field,focus,end,rate,target,practice]);
  const rubber=gp?timing.compound:tyre;
  const viewing=watch&&focus?locate(focus,timing.clock,track):null;
  const lapNo=Math.min(laps,timing.completed+1);
  const score=hud.time+hud.penalty;
  const gap=score-reference*track.ref(hud.u);
  const cue=advice(track,hud);
  const warning=guide&&cue==="PUSH"?brakeWarning(track,hud):0;
  const point=layout.points[Math.floor(hud.u/N*layout.points.length)%layout.points.length];
  const {gear,rpm}=rev(hud.v);
  const differences=hud.splits.map((s,i)=>s-(hud.splits[i-1]??0)-reference*(track.ref(gates[i])-track.ref(gates[i-1]??0)));
  const worst=differences.indexOf(Math.max(...differences))+1;
  return <>
    <canvas tabIndex={-1} style={{outline:"none"}} ref={canvas} aria-label="3D racing on the selected race circuit" />
    {mode==="brief"?<div className="drive-intro">
      <div className="drive-card">
        <div className="drive-camera formats">{(["Flying lap","Grand Prix","Driver replay"] as const).map(item=>
          <button key={item} aria-pressed={kind===item} onClick={()=>chooseKind(item)}>{item}</button>)}</div>
        <h2>{layout.circuitName}</h2>
        {gp?<><p className="fine">Rolling start · {laps} laps · {loss.toFixed(1)}s base pit loss<br/>Predicted pace · Contact damage · {track.lane.session?"OpenF1 pit route":"Estimated pit route"}</p>
          {target?<label>Opponent
            <select value={opponent} onChange={e=>focusRival(+e.target.value)}>{grid?.map((d,i)=><option key={d.driverId} value={i}>{d.driver_name} · Predicted P{d.pred_rank}</option>)}</select>
          </label>:<p>Predictions unavailable for this race.</p>}
          <div className="choices">
            <label><input type="checkbox" checked={short} onChange={e=>sprint(e.target.checked)}/> 5-lap sprint</label>
            <label><input type="checkbox" checked={duel} onChange={e=>setDuel(e.target.checked)}/> Head-to-head only</label>
          </div>
        </>:watch?<><p className="fine">Recorded lap times · Simulated movement and speed · Shared Ferrari model</p>
          {focus?<label>Follow driver<select value={driver} onChange={e=>follow(+e.target.value)}>{archive.map((d,i)=>
            <option key={d.id} value={i}>{d.name} · {d.times.length-1} laps</option>)}</select></label>:<p>No recorded laps available.</p>}
        </>:<>
        <p>{rival?"Beat a recorded race lap. Follow the line, brake on red and accelerate on green.":"Set a personal best. Brake on red and accelerate on green."}</p>
        {rival&&<label>Reference driver
          <select value={rivalIndex} onChange={e=>pick(Number(e.target.value))}>{rivals.map((r,i)=><option key={r.name} value={i}>{r.name} · {fmt(r.time)}</option>)}</select>
        </label>}
        </>}
        {!watch&&<><div className="rubber">{tyres.map(t=><button key={t} aria-pressed={tyre===t} style={{color:colour[t]}} onClick={()=>select(t)}>{t}</button>)}</div>
        <div className="choices">
          <label><input type="checkbox" checked={guide} onChange={e=>showGuide(e.target.checked)}/> Racing line</label>
          {!gp&&wear!==null&&<label title={"Strategy wear estimate "+delta(wear)+" s vs fresh"}><input type="checkbox" checked={used} onChange={e=>setUsed(e.target.checked)}/> Strategy tyres · {currentAge} laps</label>}
        </div>
        </>}
        <div className="drive-camera">{["Chase","Onboard"].map((v,i)=><button key={v} aria-pressed={onboard===!!i} onClick={()=>setOnboard(!!i)}>{v}</button>)}</div>
        <button className="launch" disabled={!ready||(gp&&!target)||(watch&&!focus)} onClick={()=>start()}><Play size={16} fill="currentColor"/>{error?"3D load failed":ready?gp?"Start race":watch?"Watch race":"Start flying lap":"Loading Ferrari…"}</button>
        {gp&&<button className="setup" disabled={!ready} onClick={()=>start(true)}>Preview pit stop</button>}
        {!watch&&<p className="fine">↑ ↓ pedals · ← → steer · WASD · P pause<br/>Shift boost · C camera · Braking recharges boost<br/>{gp?"B request pit stop · Assisted steering":"Assisted steering · Simulated grip and ghost"}</p>}
      </div>
    </div>:<>
      <div className="drive-bar">
        {practice?<div><small>PIT REHEARSAL · {timing.phase==="Service"?"1×":"2×"}</small><strong>{layout.circuitName}</strong></div>:gp?<><div><small>LAP {lapNo} / {laps}</small><strong>P{position} / {field.length+1}</strong></div>
          <div><small>{target?.code} P{rivalPosition} · {timing.stops} STOPS</small><strong>{fmt(timing.elapsed+timing.penalties+hud.penalty*(mode==="finish"?0:1))}</strong></div></>:
        viewing?<><div><small>{focus.code} · LAP {viewing.lap} / {focus.times.length-1}</small><strong>{fmt(timing.clock)}</strong></div>
          <div><small>{viewing.pit?"IN PIT":"EST. POSITION"}</small><strong>P{position}</strong></div></>:<>
        <div><small>{layout.circuitName} / S{Math.min(3,hud.splits.length+1)}</small><strong>{fmt(score)}</strong></div>
        <div><small>{rival?rival.code+" · LAP "+rival.number:"SIM TARGET"} / {fmt(reference)}</small>
          <strong style={{color:gap>0?"#ff907e":"#75f3cd"}}>{delta(gap)}</strong></div>
        </>}
        {live&&<button aria-label="Switch camera" aria-pressed={onboard} onClick={()=>setOnboard(v=>!v)}><Camera size={18}/></button>}
        {live&&<button aria-label="Pause lap" onClick={()=>{input.current=empty();setMode("paused")}}><Pause size={18}/></button>}
      </div>
      {live&&<>
        {!practice&&<svg className="drive-map" viewBox={`0 0 ${layout.viewBoxWidth} ${layout.viewBoxHeight}`}>
          <polygon points={layout.points.join(" ")} fill="none" stroke="#0b1019" strokeWidth="25"/>
          <polygon points={layout.points.join(" ")} fill="none" stroke="white" strokeWidth="11"/>
          {dots.map((u,i)=>{const p=layout.points[Math.floor(u/N*layout.points.length)%layout.points.length];return <circle key={i} cx={p[0]} cy={p[1]} r="15" fill="#ffc452" stroke="#10151a" strokeWidth="4"/>})}
          <circle cx={point[0]} cy={point[1]} r="27" fill="#ff4837" stroke="white" strokeWidth="8"/>
        </svg>}
        {gp&&!practice&&<div className="pit-plan">
          <small style={{color:colour[rubber]}}>{rubber} · {Math.round(timing.wear*100)}% WORN</small>
          <div className="wear-strip"><i style={{width:100*(1-timing.wear)+"%"}}/></div>
          <small style={{color:hud.damage>.35?"#ff7252":"#d6e0eb"}}>Damage {Math.round(hud.damage*100)}%</small>
          {lapNo<laps&&!timing.remaining?<><div className="rubber">{tyres.map(t=><button key={t} aria-label={"Fit "+t} disabled={!!timing.queued} aria-pressed={nextTyre===t} style={{color:colour[t]}} onClick={()=>prepare(t)}>{t[0]}</button>)}</div>
          <button className="box-call" onClick={box} disabled={hud.u>=N+track.lane.start}>{hud.u>=N+track.lane.start?"Entry passed":timing.queued?"Cancel · "+timing.queued:"Box this lap · B"}</button></>:<small>{timing.remaining?timing.phase:"Final lap"}</small>}
        </div>}
        {watch?<div className="broadcast">
          <div><b>{focus.code} · {Math.round(hud.v*3.6)} km/h</b>
            {[0,1,4,16,64].map(n=><button aria-pressed={rate===n} key={n} onClick={()=>setRate(n)}>{n?n+"×":"Hold"}</button>)}</div>
          <input type="range" min={0} max={end} step={.001} aria-label="Race time" value={timing.clock} onChange={e=>{event.current.clock=end-Number(e.target.value)<.002?end:Number(e.target.value);report({...event.current})}}/>
          <small>Lap-time reconstruction · {focus.stops.length?"Pit laps "+focus.stops.join(", "):"No recorded stops"}</small>
        </div>:timing.remaining>0?<div className="pit-status"><small>{timing.phase} · {timing.queued}</small>
          <strong>{timing.phase==="Service"?"Tyres"+(hud.damage?" + repairs":""):Math.round(hud.v*3.6)+" km/h"} · {timing.remaining.toFixed(1)}s</strong>
          <progress max={timing.timing?.total} value={(timing.timing?.total??0)-timing.remaining}/></div>:<>
        {mode==="grid"?<div className="countdown"><b>{count}</b><small>HOLD THROTTLE</small></div>:
          <div className={"cue "+(warning?"LIFT":cue)}>{hud.dirty?"REJOIN · +1s":warning?"BRAKE IN "+warning+" m":cue}</div>}
        {hud.impact>0&&<div className="contact-flash" style={{opacity:hud.impact*1.7}}/>}
        <div className="tach">
          <small style={{color:colour[rubber]}}>{rubber} {Math.round(hud.temperature)}°C · {hud.penalty?"+ "+hud.penalty+"s":"CLEAN"}</small>
          <strong>{Math.round(hud.v*3.6)} <i>KM/H</i> <b>{gear}</b></strong>
          <div><span style={{width:rpm/130+"%"}}/></div>
        </div>
        <button className="deploy" aria-label="Hold for boost" data-active={hud.deploying}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);input.current.boost=true}}
          onLostPointerCapture={()=>input.current.boost=false} onPointerUp={()=>input.current.boost=false} onPointerCancel={()=>input.current.boost=false}>
          <span style={{width:hud.charge+"%"}}/><b>{hud.deploying?"DEPLOY":hud.pitch>.5?"REGEN":"BOOST"} {Math.round(hud.charge)}%</b>
        </button>
        <div className="pedals">{(["left","right","brake","gas"] as const).map(k=>
          <button key={k} aria-label={k} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);input.current[k]=true}}
            onLostPointerCapture={()=>input.current[k]=false} onPointerUp={()=>input.current[k]=false} onPointerCancel={()=>input.current[k]=false}>
            {k==="left"?<ArrowLeft/>:k==="right"?<ArrowRight/>:k.toUpperCase()}
          </button>)}</div>
        </>}
      </>}
      {!live&&<div className="drive-overlay"><div className="drive-card">
        <small>{layout.circuitName} / {watch?focus.code:rubber}</small>
        <h2>{mode==="paused"?"Paused":gp?"Finished P"+position:watch?focus.result:gap<=0?"Target beaten":"Lap complete"}</h2>
        {mode==="finish"&&gp&&<>
          <p>{laps} laps · {fmt(timing.elapsed+timing.penalties)} · {timing.stops} stops · {hud.contacts} contacts</p>
          <p>Best lap {fmt(timing.best)} · {timing.penalties}s penalties</p>
          <div className="classification">{[...field.map(r=>({code:r.code,time:r.times.at(-1)!+(r.delay??0)})),{code:"YOU",time:timing.elapsed+timing.penalties}].sort((a,b)=>a.time-b.time).map((d,i)=>
            <div className="split-row" key={i} style={{color:d.code==="YOU"?"#55ffd2":"white"}}><span>P{i+1} · {d.code}</span>{fmt(d.time)}</div>)}</div>
        </>}
        {mode==="finish"&&watch&&<p>{focus.name} · {focus.times.length-1} timed laps · {fmt(end)}<br/>Fastest lap {fmt(Math.min(...focus.times.slice(1).map((t,i)=>t-focus.times[i])))}</p>}
        {mode==="finish"&&!gp&&!watch&&<>
          <p>Lap {fmt(score)} · Best {fmt(record)} · {hud.penalty}s in penalties</p>
          {hud.splits.map((s,i)=>{
            const split=s-(hud.splits[i-1]??0);
            const diff=differences[i];
            return <div key={i} className="split-row"><b>S{i+1}</b><span>{fmt(split)}</span><strong style={{color:diff>0?"#ff907e":"#75f3cd"}}>{delta(diff)}s</strong></div>
          })}
          <div className="drive-stats"><span>{Math.round(hud.peak*3.6)} km/h<small>Peak speed</small></span><span>{hud.brakingTime.toFixed(1)} s<small>Braking</small></span><span>{hud.boostTime.toFixed(1)} s<small>Boost</small></span></div>
          <p className="fine">{hud.off>0?"You spent "+hud.off.toFixed(1)+"s off track. Brake earlier to avoid penalties.":differences[worst-1]>0?"You lost the most time in S"+worst+". "+(hud.charge>25?"Use spare boost on corner exits.":"Try a later apex for a faster exit."):"Ahead in every sector. Try another reference driver."} Sector targets are simulated.</p>
        </>}
        <button className="launch" onClick={()=>mode==="paused"?setMode(countdown.current>0?"grid":"race"):start()}>{mode==="paused"?"Resume":watch?"Replay again":"Race again"}</button>
        <button className="setup" onClick={reset}><RotateCcw size={14}/> Back to setup</button>
      </div></div>}
    </>}
  </>;
}
