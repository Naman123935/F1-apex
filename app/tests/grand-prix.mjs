import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {advance,advice,circuit,newLap,N} from "../src/drive/physics.ts";
import {collide,eventState,locate,predictedField,raceStep,recordings,standings,watchLap} from "../src/drive/grandPrix.ts";
const circuits=Object.values(JSON.parse(readFileSync(new URL("../../data/processed/circuit_layouts.json",import.meta.url))));
const track=circuit(circuits.find(c=>c.circuitName==="Monza").points,81,"Monza");
for(const c of circuits){
  const {lane,path}=circuit(c.points,81,c.circuitName);
  assert.ok(lane.points[0].distanceTo(path[N+lane.start])<1e-6);
  assert.ok(lane.points.at(-1).distanceTo(path[lane.end])<1e-6);
  assert.ok(lane.curve.getPointAt(lane.box).distanceTo(path[0])>5);
  assert.ok(lane.length>100&&lane.length<1800);
}
const gates=[480,960,N];
const keys={gas:true,brake:false,left:false,right:false};
const fresh=newLap(track),worn=newLap(track);
advance(track,fresh,keys,1/120,"MEDIUM",0,gates,0);
advance(track,worn,keys,1/120,"MEDIUM",0,gates,.95);
assert.ok(worn.grip<fresh.grip);
for(const laps of [5,53]){
  const state=eventState("SOFT"),car=newLap(track);
  const pitLap=Math.ceil(laps*.35);
  let service=0,stationary=0,expected=0;
  const phases=new Set();
  for(let i=0;i<laps*24000&&state.completed<laps;i++){
    if(state.completed===pitLap-1)state.queued="HARD";
    const a=advice(track,car);
    const before=state.remaining;
    raceStep(track,car,state,1/120,{...keys,gas:a!=="BRAKE",brake:a==="BRAKE"},gates,laps,22);
    if(state.timing){
      expected=state.timing.total;phases.add(state.phase);
      assert.ok(car.pit>=0&&car.pit<=1&&car.v<=22.23);
      if(state.phase==="Service"){assert.equal(car.v,0);stationary+=1/120}
    }
    if(before){
      service+=before-state.remaining;
      if(!state.remaining){
        assert.equal(state.compound,"HARD");assert.equal(state.wear,0);
        assert.equal(state.queued,null);
      }
    }
  }
  assert.equal(state.stops,1);assert.equal(state.history.length,laps);
  assert.ok(Math.abs(service-expected)<.01);
  assert.equal(phases.size,3);assert.ok(stationary>=2.79&&stationary<=8.81);
  assert.ok(state.wear>0&&state.wear<=1);
  assert.ok(Math.abs(state.history.reduce((a,b)=>a+b,0)-state.elapsed-state.penalties)<1e-5);
  console.log(laps,"laps completed with one tyre change");
}
const rows=[1,2,3].map(n=>({driverId:n,code:"D"+n,grid:n,pred_rank:n,pred_finish:n}));
const field=predictedField(rows,53,81,22,track);
assert.equal(standings(field,track,0,0,-1).position,4);
assert.ok(field[0].times.at(-1)<field[2].times.at(-1));
const [driver]=recordings([{id:4,laps:[80000,105000,81000],completed:3,finish:2}],[{id:4,stops:[2]}],22);
const car=newLap(track);
assert.equal(watchLap(track,driver,175,car).pit,true);
let stopped=0;
for(let k=1500;k<2000;k++){
  watchLap(track,driver,k/10,car);
  if(car.service>=0){assert.equal(car.v,0);stopped++}
}
assert.ok(stopped>=15&&stopped<=30);
assert.equal(watchLap(track,driver,185,car).lap,3);
assert.equal(watchLap(track,driver,40,car).lap,1);
assert.ok(Math.abs(track.ref(car.u)-.5)<1e-5);
assert.equal(locate(driver,266,track).finished,true);
console.log("Prediction order, replay seek, pit and finish passed");
const contact=newLap(track),leader=locate(field[0],0,track);
contact.u=leader.u-5.3/track.step;contact.offset=leader.x;contact.v=leader.speed+18;
const initialSpeed=contact.v;
collide(track,contact,field,0,1/120);
assert.ok(contact.v<initialSpeed&&contact.damage>0&&contact.contacts===1);
collide(track,contact,field,0,1/120);
assert.equal(contact.contacts,1);
const repair=eventState("SOFT");repair.queued="MEDIUM";
contact.u=N+track.lane.start;
raceStep(track,contact,repair,1/120,keys,gates,5,22);
assert.ok(repair.timing.service>2.8);
while(repair.remaining)raceStep(track,contact,repair,1/120,keys,gates,5,22);
assert.equal(contact.damage,0);assert.equal(contact.pit,-1);
console.log("Route endpoints, collision impulse, damage and repairs passed");

