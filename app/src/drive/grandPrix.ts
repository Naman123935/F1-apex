import {pitMotion,pitTiming,type Timing} from "./pitLane.ts";
import {advance,impact,clamp,N,sample,type Inputs,type Lap,type Track,type Tyre} from "./physics.ts";
import type {GridDriverRow} from "../types/telemetry";
import type {Entry} from "../sections/RaceReplay";

export type EventKind="Flying lap"|"Grand Prix"|"Driver replay";
type Runner={delay?:number;kick?:number;id:number;code:string;name:string;times:number[];stops:number[];loss:number;lead:number;grid:number;result:string};
export type Traffic={code:string;u:number;x:number;distance:number;finished:boolean;end:number;id:number;pit:boolean;lane?:number;speed:number};
const cumulative=(seconds:number[])=>{
  const times=[0];
  for(const value of seconds)times.push(times[times.length-1]+value);
  return times;
};
export function recordings(entries:Entry[],drivers:{id:number;stops:number[]}[],loss:number):Runner[]{
  return entries.filter(d=>d.laps.length>0).map((d,grid)=>({
    id:d.id,name:d.name,code:d.code,times:cumulative(d.laps.map(ms=>ms/1000)),
    stops:drivers.find(r=>r.id===d.id)?.stops??[],loss,grid,lead:0,
    result:d.completed>d.laps.length?"Timing ends":d.finish?"P"+d.finish:"Retired"
  }));
}
// The model estimates finishing positions. Convert those to simulated pace,
// with independent grid offsets, fuel burn, tyre stints and pit strategies.
export function predictedField(rows:GridDriverRow[],laps:number,pace:number,loss:number,track:Track):Runner[]{
  const road=track.base*(1-track.ref(N+track.lane.start)+track.ref(track.lane.end));
  loss=pitTiming(track.lane,loss,road,0).total-road;
  return [...rows].sort((a,b)=>(a.grid||99)-(b.grid||99)).map((d,grid)=>{
    const rank=.65*d.pred_rank+.35*d.pred_finish;
    const stops=laps<3?[]:[clamp(Math.round(laps*(.38+.045*(d.driverId%6))),1,laps-1)];
    const times=cumulative(Array.from({length:laps},(_,i)=>{
      const age=i>=(stops[0]??Infinity)?i-stops[0]:i;
      const wear=age/laps;
      return pace*(1.006+.0016*(rank-1)+.024*(1-i/laps)+.034*wear**2)
        +.26*Math.sin(i*2.1+d.driverId)+(stops.includes(i+1)?loss:0);
    }));
    const lead=(rows.length-grid)*6.6/(track.step*N);
    times.forEach((_,i)=>{if(i)times[i]-=pace*track.ref(lead*N)});
    return {id:d.driverId,name:d.driver_name,code:d.code,times,stops,loss,grid,lead,result:""};
  });
}
export function locate(r:Runner,t:number,track:Track){
  const delay=r.delay??0;
  const end=r.times[r.times.length-1]+delay;
  t=Math.max(0,t-delay);
  let lo=0,hi=r.times.length-1;
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(r.times[mid]<=t)lo=mid;else hi=mid;
  }
  const duration=r.times[hi]-r.times[lo];
  const stop=r.stops.includes(hi)?Math.min(r.loss,duration*.35):0;
  const elapsed=clamp(t-r.times[lo],0,duration);
  const lead=lo===0?track.ref(r.lead*N):0;
  const moving=duration-stop;
  const f=lead+(1-lead)*Math.min(1,elapsed/moving);
  const u=track.ghost(f);
  const pit=stop>0&&elapsed>=moving&&t<end-delay;
  const x=sample(track.line,u)*.65+(r.grid%2?1.55:-1.55)*Math.max(.76,1-t/12)+(r.kick??0);
  const finished=t>=end-delay;
  const a=track.lane;
  const entry=r.stops.includes(hi)&&u>=N+a.start;
  const exit=r.stops.includes(lo)&&u<a.end;
  let lane:number|undefined,service=-1;
  let speed=finished?0:sample(track.speed,u)*track.base*(1-lead)/moving;
  if(entry||exit){
    const onLap=entry?hi:lo;
    const interval=r.times[onLap]-r.times[onLap-1];
    const lost=Math.min(r.loss,interval*.35);
    const inTime=(interval-lost)*(1-track.ref(N+a.start));
    const outTime=(r.times[onLap+1]-r.times[onLap]||0)*track.ref(a.end);
    const window=inTime+lost+outTime;
    const timing=pitTiming(a,lost,inTime+outTime,0);
    const elapsedPit=clamp((t-r.times[onLap]+lost+inTime)/window,0,1)*timing.total;
    const motion=pitMotion(a,timing,elapsedPit);
    lane=motion.fraction;
    speed=motion.speed;
    if(motion.phase==="Service")service=motion.hold/timing.service;
  }
  return {id:r.id,code:r.code,u,x,distance:lo+u/N,end,finished,pit,lane,
    lap:hi,speed,service};
}
export function eventState(compound:Tyre){
  return {timing:null as Timing|null,phase:"",loss:0,compound,completed:0,elapsed:0,penalties:0,wear:0,stops:0,remaining:0,queued:null as Tyre|null,
    history:[] as number[],best:Infinity,clock:0};
}
export type RaceState=ReturnType<typeof eventState>;
// All cars use the same track-space coordinates for rendering and contact.
// A lateral impulse separates side-by-side cars. Nose impacts limit closing speed.
export function collide(track:Track,s:Lap,field:Runner[],time:number,dt:number){
  for(const r of field){
    if(r.kick)r.kick*=Math.exp(-dt*2);
    const p=locate(r,time,track);
    if(p.finished||p.lane!==undefined)continue;
    const dz=((p.u-s.u+1.5*N)%N-N/2)*track.step;
    const dx=p.x-s.offset;
    if(Math.abs(dz)>=5.45||Math.abs(dx)>=2.04)continue;
    const side=Math.sign(dx)||1;
    const closing=(s.v-p.speed)*Math.sign(dz);
    const nose=5.45-Math.abs(dz)<2.04-Math.abs(dx);
    const hit=s.contacts;
    impact(s,nose?Math.max(closing,0):Math.abs(s.lateral)+Math.abs(closing)*.16,side,nose?Math.sign(dz):0);
    if(nose&&dz>0){
      s.v=Math.min(s.v,p.speed);
      s.u=Math.max(0,s.u-(5.45-dz)/track.step);
    }else if(nose){
      r.delay=(r.delay??0)+(5.45+dz)/Math.max(p.speed,5);
    }else{
      s.offset=clamp(p.x-side*2.05,-11.85,11.85);
      s.lateral=-side*Math.abs(s.lateral)*.45;
    }
    if(s.contacts!==hit)r.kick=side*1.1;
  }
}
export function raceStep(track:Track,s:Lap,r:RaceState,dt:number,keys:Inputs,gates:number[],laps:number,loss:number,field:Runner[]=[]){
  if(r.completed>=laps)return;
  const lane=track.lane;
  if(r.queued&&!r.timing&&s.u>=N+lane.start){
    const road=track.base*(1-track.ref(N+lane.start)+track.ref(lane.end));
    r.timing=pitTiming(lane,loss,road,s.damage*6);
    r.remaining=r.timing.total;
    r.loss=r.timing.total-road;
    Object.assign(s,{heading:0,wheelAngle:0,lateral:0,steer:0,yawRate:0,roll:0,pitch:0,dirty:false,deploying:false,impact:0});
  }
  if(r.timing){
    const timing=r.timing;
    const tick=Math.min(r.remaining,dt);
    r.remaining-=tick;r.elapsed+=tick;s.time+=tick;
    const motion=pitMotion(lane,timing,timing.total-r.remaining);
    s.pit=motion.fraction;s.v=motion.speed;s.travel+=s.v*tick;
    r.phase=motion.phase;
    s.service=motion.phase==="Service"?motion.hold/timing.service:-1;
    const pos=lane.start+(lane.end-lane.start)*s.pit;
    if(pos>=0&&s.u>N/2){
      r.completed++;r.penalties+=s.penalty;r.history.push(s.time+s.penalty);
      s.time=0;s.penalty=0;s.splits=[];
    }
    s.u=pos<0?N+pos:pos;
    s.offset=0;
    if(!r.remaining){
      r.compound=r.queued!;r.queued=null;r.stops++;r.wear=0;r.timing=null;r.phase="";
      s.temperature=77;s.grip=1;s.damage=0;s.pit=-1;s.service=-1;
    }
    return;
  }
  const prev=s.u;
  const previousTime=s.time;
  const distance=(N+lane.start-s.u)*track.step;
  if(r.queued&&distance>0){
    const target=Math.sqrt(22.22**2+2*28*distance);
    if(s.v>target)keys={...keys,gas:false,brake:true};
  }
  // Wear accelerates out of the temperature window and during slides.
  const stress=1+.22*Math.abs(s.roll)+s.excess*.8+Math.max(0,s.temperature-105)*.016+(s.dirty?.4:0);
  const life={SOFT:.38,MEDIUM:.58,HARD:.78}[r.compound]*laps;
  advance(track,s,keys,dt,r.compound,0,gates,r.wear);
  r.elapsed+=s.time-previousTime;
  r.wear=clamp(r.wear+(s.u-prev)/N*stress/life,0,1);
  if(s.u<N){collide(track,s,field,r.elapsed,dt);return}
  r.completed++;
  r.penalties+=s.penalty;
  r.history.push(s.time+s.penalty);
  r.best=Math.min(r.best,s.time+s.penalty);
  if(r.completed===laps)return;
  s.u=0;s.time=0;s.splits=[];s.penalty=0;

}
export function watchLap(track:Track,r:Runner,t:number,s:Lap){
  const p=locate(r,t,track);
  const bend=sample(track.bend,p.u)/track.step;
  s.pit=p.lane??-1;
  s.service=p.service;
  s.u=p.u;s.time=t-r.times[p.lap-1];s.v=p.speed;s.offset=p.x;
  s.wheelAngle=Math.atan(3.58*bend);s.roll=clamp(bend*s.v*s.v/42,-1,1);
  s.travel=p.distance*N*track.step;
  return p;
}
export function standings(field:Runner[],track:Track,time:number,progress:number,exclude:number,finalTime?:number){
  const others=field.filter(d=>d.id!==exclude).map(d=>locate(d,time,track));
  const ahead=others.filter(p=>finalTime!==undefined?p.end<finalTime&&p.distance>=progress:
    p.distance>progress||p.finished&&p.distance===progress);
  return {position:ahead.length+1,others};
}

