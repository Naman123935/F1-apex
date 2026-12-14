import * as T from "three";
import routes from "./routes.json" with {type:"json"};

type Route={session:string;start:number;end:number;points:number[][]};
export function makeLane(name:string,path:T.Vector3[],right:T.Vector3[],scale:number,centre:T.Vector3,step:number){
  const n=path.length;
  const match=(routes as Record<string,Route>)[name];
  const data=match&&match.end-match.start>=65?match:undefined;
  const start=(data?.start??-48)-12,end=(data?.end??53)+12;
  const raw=data?data.points.map(([x,z])=>new T.Vector3(x,0,z).sub(centre).multiplyScalar(scale)):
    Array.from({length:80},(_,i)=>{
      const j=(n+Math.round(start+(end-start)*i/79))%n;
      return path[j].clone().addScaledVector(right[j],18*Math.min(1,i/16,(79-i)/16));
    });
  const knots=[path[n+start],path[n+start+3]];
  for(let i=2;i<78;i+=2){
    const v=raw[i].clone().multiplyScalar(2).add(raw[i-1]).add(raw[i+1]).multiplyScalar(.25);
    if(v.distanceTo(knots.at(-1)!)>1)knots.push(v);
  }
  knots.push(path[end-3],path[end]);
  const curve=new T.CatmullRomCurve3(knots);
  curve.arcLengthDivisions=600;
  const length=curve.getLength();
  const points=curve.getSpacedPoints(160);
  // Pick a straight service area with space away from the main track.
  let box=80,best=-Infinity;
  for(let i=44;i<=116;i++){
    const clearance=Math.min(...path.map(p=>p.distanceTo(points[i])));
    const straight=points[i+4].distanceTo(points[i-4])/(length/20);
    const quality=Math.min(clearance,22)+straight*65-Math.abs(i-80)*.12;
    if(quality>best){best=quality;box=i}
  }
  const dir=curve.getTangentAt(box/160);
  const normal=new T.Vector3(-dir.z,0,dir.x);
  const side=Math.sign(points[box].clone().sub(path[0]).dot(normal))||1;
  return {points,curve,start,end,length,box:box/160,side,session:data?.session,mainLength:(end-start)*step};
}
export type Lane=ReturnType<typeof makeLane>;
export function pitTiming(lane:Lane,loss:number,roadTime:number,repair:number){
  const service=2.8+repair;
  const travel=Math.max(lane.length/22.22+2,loss+roadTime-2.8);
  const inbound=1+(travel-2)*lane.box;
  return {service,inbound,total:travel+service,travel};
}
export type Timing=ReturnType<typeof pitTiming>;
export function pitMotion(lane:Lane,timing:Timing,time:number){
  const {inbound,service,travel}=timing;
  const hold=time-inbound;
  const speed=lane.length/(travel-2);
  // Integrate linear braking and acceleration ramps either side of the box.
  const ramp=(t:number)=>t<=0?0:t<2?t*t/4:t-1;
  const distance=lane.box*lane.length+speed*(ramp(hold-service)-ramp(-hold));
  return {fraction:T.MathUtils.clamp(distance/lane.length,0,1),
    speed:speed*T.MathUtils.clamp(Math.max(-hold,hold-service)/2,0,1),
    phase:hold<0?"Pit entry":hold<service?"Service":"Pit exit",hold};
}
