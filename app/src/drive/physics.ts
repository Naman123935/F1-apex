import {makeLane} from "./pitLane.ts";
import * as T from "three";

export const tyres=["SOFT","MEDIUM","HARD"] as const;
export type Tyre=typeof tyres[number];
export type Inputs={boost?:boolean;gas:boolean;brake:boolean;left:boolean;right:boolean};
export const clamp=T.MathUtils.clamp;
export const N=1440;
export const wrap=(i:number)=>(i%N+N)%N;
export const fmt=(t:number)=>{
  const ms=Math.round(t*1000);
  return Math.floor(ms/60000)+":"+((ms%60000)/1000).toFixed(3).padStart(6,"0");
};
export const delta=(s:number)=>(s>0?"+":"")+s.toFixed(3);
export function sample(values:number[],u:number){
  const i=Math.floor(u);
  return T.MathUtils.lerp(values[wrap(i)],values[wrap(i+1)],u-i);
}
export function point(points:T.Vector3[],u:number){
  const i=Math.floor(u);
  return points[wrap(i)].clone().lerp(points[wrap(i+1)],u-i);
}
const accel=(v:number)=>Math.max(0,15*(1-Math.pow(v/94,2.15)));

// Map traces have no metre scale. Fit a rolling reference lap to the timing data.
// Banked turns, changes in elevation and actual driver GPS are not in the source.
export function circuit(points:[number,number][],reference:number,name=""){
  const spline=new T.CatmullRomCurve3(points.map(([x,z])=>new T.Vector3(x,0,z)),true);
  spline.arcLengthDivisions=N*3;
  const path=spline.getSpacedPoints(N).slice(0,N);
  const tangents=path.map((_,i)=>path[wrap(i+2)].clone().sub(path[wrap(i-2)]).normalize());
  const right=tangents.map(v=>new T.Vector3(-v.z,0,v.x));
  const bend=tangents.map((_,i)=>tangents[wrap(i+4)].clone().sub(tangents[wrap(i-4)]).dot(right[i])/8);
  const line=bend.map((_,i)=>{
    let a=0,b=0;
    for(let k=-8;k<=8;k++){a+=bend[wrap(i+k)];b+=bend[wrap(i+32+k)]}
    return clamp(a*6-b*3,-3.7,3.7);
  });
  function envelope(step:number){
    const limit=bend.map(b=>clamp(Math.sqrt(32*step/Math.max(.0001,Math.abs(b))),18,93));
    const safe=limit.slice();
    for(let j=N*2-1;j>=0;j--){
      const i=j%N;
      safe[i]=Math.min(safe[i],Math.sqrt(safe[(i+1)%N]**2+2*30*step));
    }
    const speed=safe.slice();
    for(let j=0;j<N*2;j++){
      const i=j%N,v=speed[wrap(i-1)];
      speed[i]=Math.min(speed[i],Math.sqrt(v*v+2*accel(v)*step));
    }
    const times=[0];
    for(const v of speed)times.push(times[times.length-1]+step/v);
    return {limit,safe,speed,times};
  }
  let lo=1,hi=7;
  for(let i=0;i<16;i++){
    const step=(lo+hi)/2;
    if(envelope(step).times[N]<reference*.972)lo=step;else hi=step;
  }
  const step=(lo+hi)/2;
  const {limit,safe,speed,times}=envelope(step);
  const scale=N*step/spline.getLength();
  const centre=new T.Box3().setFromPoints(path).getCenter(new T.Vector3());
  for(const v of path)v.sub(centre).multiplyScalar(scale);
  // Keep the finish line and each reference split on the same pace curve.
  const base=times[N];
  const ref=(u:number)=>u>=N?1:T.MathUtils.lerp(times[Math.floor(u)],times[Math.floor(u)+1],u%1)/base;
  function ghost(f:number){
    if(f>=1)return N;
    let a=0,b=N;
    while(b-a>1){const m=(a+b)>>1;if(times[m]<base*f)a=m;else b=m}
    return a+(base*f-times[a])/(times[b]-times[a]);
  }
  const lane=makeLane(name,path,right,scale,centre,step);
  return {lane,path,tangents,right,bend,line,step,limit,safe,speed,ref,ghost,base};
}
export type Track=ReturnType<typeof circuit>;
export function newLap(track:Track){
  return {damage:0,impact:0,hitSide:0,hitEnd:0,contacts:0,pit:-1,service:-1,steer:0,wheelAngle:0,heading:0,yawRate:0,travel:0,charge:60,deploying:false,temperature:91,peak:track.speed[0],brakingTime:0,boostTime:0,roll:0,pitch:0,u:0,v:track.speed[0],offset:0,lateral:0,time:0,off:0,excess:0,penalty:0,dirty:false,splits:[] as number[],grip:1};
}
export type Lap=ReturnType<typeof newLap>;
export function impact(s:Lap,closing:number,side:number,end:number){
  if(s.impact>.12||closing<1.25)return;
  const severity=clamp(closing/28,.05,1);
  s.impact=.55;s.hitSide=side;s.hitEnd=end;s.contacts++;
  s.damage=clamp(s.damage+.018+.42*severity,0,1);
  s.v*=1-.05-.31*severity;
  s.yawRate-=side*severity*.8;
  s.heading=clamp(s.heading-side*(.025+.12*severity),-.48,.48);
  s.lateral-=side*(1+severity*5);
}
export function advance(track:Track,lap:Lap,input:Inputs,dt:number,tyre:Tyre,wearSeconds:number,gates:number[],wear?:number){
  if(lap.u>=N)return;
  lap.impact=Math.max(0,lap.impact-dt);
  const before=lap.u, fraction=before/N;
  const curve=sample(track.bend,before);
  const apex=sample(track.line,before);
  const braking=input.brake&&lap.v>0;
  const aero=(lap.v/90)**2;
  const curvature=curve/track.step;
  const v=lap.v;
  const steering=Number(input.right)-Number(input.left);
  lap.steer=T.MathUtils.damp(lap.steer,steering,steering?10:17,dt);
  const cornerLoad=clamp(Math.abs(curvature)*v*v/32,0,1);
  // Approximate tyre heat from braking, scrub and airflow on straights.
  const heat=cornerLoad*2.5+lap.excess*6+(braking?3:0);
  lap.temperature+=dt*(heat-(lap.temperature-75)*(.035+.035*lap.v/90));
  const thermal=clamp(1-Math.max(0,Math.abs(lap.temperature-95)-12)*.003,.86,1);
  const degradation=wear===undefined?fraction*({SOFT:.053,MEDIUM:.018,HARD:.007}[tyre])
    :.065*wear+.19*wear**4;
  const grip=thermal*(1-.24*lap.damage)*({SOFT:1.045,MEDIUM:1,HARD:.976}[tyre]-degradation)
    *clamp(1-wearSeconds*.018,.89,1.02);
  lap.grip=grip;
  const max=sample(track.limit,before)*grip*(1-.024*Math.abs(lap.offset-apex));
  const over=clamp((lap.v-max)/Math.max(24,max),0,1);
  const off=Math.abs(lap.offset)>6.3;
  const scrub=Math.abs(lap.offset-apex)*Math.min(1,Math.abs(curve)*22)*1.6;
  // A shared friction budget reduces turn-in braking and low-speed traction.
  // Assisted bicycle model. Track curvature supplies the baseline steering.
  // Driver input changes the requested turn radius, not the car's position.
  const wheelbase=3.58;
  const lateralLimit=(32+21*aero)*grip*(off?.55:1);
  const desiredHeading=lap.steer*clamp(8/Math.max(v,1),.085,.39)-lap.offset*.005;
  const correction=(desiredHeading-lap.heading)*6.5-.48*(lap.yawRate-curvature*v);
  const lock=clamp(.7/(1+v*v*.0015),.05,.57);
  const roadAngle=Math.atan(wheelbase*sample(track.bend,before+v*.13/track.step)/track.step);
  const targetAngle=roadAngle+clamp(Math.atan(wheelbase*correction/Math.max(6,v)),-lock,lock);
  lap.wheelAngle=T.MathUtils.damp(lap.wheelAngle,clamp(targetAngle,-.57,.57),16,dt);
  const demand=Math.tan(lap.wheelAngle)*v*v/wheelbase;
  const combined=Math.sqrt(1-.36*clamp(Math.abs(demand)/lateralLimit,0,1)**2);
  const drag=.6+.00135*lap.v**2;
  lap.deploying=!!input.boost&&input.gas&&!input.brake&&!off&&lap.charge>0&&lap.v>15;
  const deployment=lap.deploying?Math.min(1,lap.charge/(dt*8)):0;
  const regen=braking?Math.min(9,lap.v*.15):0;
  lap.charge=clamp(lap.charge+dt*(regen-deployment*8),0,100);
  lap.boostTime+=dt*deployment;
  if(braking)lap.brakingTime+=dt;
  const traction=(16+12*aero)*grip*combined;
  const drive=Math.min(traction,accel(lap.v)+drag+deployment*2.9)*(1-.46*lap.damage);
  const power=input.brake?-(32+8*aero)*grip*combined:input.gas?drive:-1.1;
  const longitudinal=power-drag-scrub*clamp(v/26,0,1)-(off?26*clamp((v-7)/19,0,1):0)-over*34;
  lap.v=clamp(lap.v+dt*longitudinal,0,97-27*lap.damage);
  lap.peak=Math.max(lap.peak,lap.v);
  const available=lateralLimit*(braking?.78:input.gas?.96:1);
  const lateralForce=clamp(demand,-available,available);
  const yawTarget=lateralForce/Math.max(v,1);
  lap.yawRate=T.MathUtils.damp(lap.yawRate,yawTarget,12,dt);
  // Integrate yaw relative to the local track frame. Excess speed carries
  // the car wide when the tyres cannot generate the requested turn rate.
  lap.heading=clamp(lap.heading+dt*(lap.yawRate-curvature*v),-.48,.48);
  const slip=clamp((demand-lateralForce)*.001,-.07,.07);
  lap.lateral=T.MathUtils.damp(lap.lateral,lap.v*Math.sin(lap.heading-slip),14,dt);
  lap.offset+=lap.lateral*dt;
  if(Math.abs(lap.offset)>11.85){
    const side=Math.sign(lap.offset);
    lap.offset=side*11.85;
    if(lap.lateral*side>0){
      impact(lap,Math.abs(lap.lateral)+lap.v*.06,side,0);
      lap.lateral=-side*2;
      lap.heading=-side*.12;
    }
  }
  lap.travel+=dt*lap.v;
  lap.roll=T.MathUtils.damp(lap.roll,lateralForce/42,8,dt);
  lap.pitch=T.MathUtils.damp(lap.pitch,clamp(-longitudinal/42,-.5,1),9,dt);
  if(off){
    lap.off+=dt;
    if(!lap.dirty){lap.penalty+=1;lap.dirty=true}
  }else if(Math.abs(lap.offset)<5.9)lap.dirty=false;
  lap.excess=over;
  const du=lap.v*Math.cos(lap.heading)*dt/track.step;
  lap.u=Math.min(N,before+du);
  for(const gate of gates)if(before<gate&&lap.u>=gate)lap.splits.push(lap.time+dt*(gate-before)/du+lap.penalty);
  lap.time+=dt*(du>0?(lap.u-before)/du:1);
}
export function advice(track:Track,lap:Lap){
  const target=sample(track.safe,lap.u+Math.max(1,lap.v*.22/track.step))*lap.grip;
  if(lap.dirty&&lap.v>12)return "REJOIN";
  if(lap.v>target+1)return "BRAKE";
  if(lap.v>target-4&&target<88)return "LIFT";
  return "PUSH";
}
export function brakeWarning(track:Track,lap:Lap){
  for(let i=Math.floor(lap.u);i<Math.min(N,lap.u+220/track.step);i++){
    if(track.safe[i]-track.safe[wrap(i+4)]>2){
      const metres=(i-lap.u)*track.step;
      return metres>22&&lap.v>42?Math.ceil(metres/10)*10:0;
    }
  }
  return 0;
}

