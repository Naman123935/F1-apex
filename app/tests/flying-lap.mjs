import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {advance,advice,circuit,newLap,N} from "../src/drive/physics.ts";

const circuits=Object.values(JSON.parse(readFileSync(new URL("../../data/processed/circuit_layouts.json",import.meta.url))));
function simulate(track,mode,tyre="SOFT",wear=0){
  const s=newLap(track);
  for(let i=0;i<30000&&s.u<N;i++){
    const a=advice(track,s);
    const turn=mode==="steer"?track.line[Math.min(N-1,Math.floor(s.u+s.v*.27/track.step))]-s.offset-s.lateral*.38:0;
    advance(track,s,{gas:mode==="push"||a==="PUSH",brake:mode!=="push"&&a==="BRAKE",left:turn<-.5,right:turn>.5},1/120,tyre,wear,[480,960,1440]);
  }
  assert.equal(s.u,N);
  assert.equal(s.splits.length,3);
  assert.ok(s.splits[0]>0&&s.splits[1]>s.splits[0]&&s.splits[2]>s.splits[1]);
  assert.ok(Math.abs(s.splits[2]-s.time-s.penalty)<1e-6);
  return s.splits[2];
}
for(const map of circuits){
  const track=circuit(map.points,81);
  for(let i=0;i<=N;i+=9)assert.ok(Math.abs(track.ghost(track.ref(i))-i)<.00001);
  const push=simulate(track,"push"),guided=simulate(track,"assist"),steered=simulate(track,"steer");
  assert.ok(push>steered,map.circuitName);
  if(map.circuitName==="Monza"){
    assert.ok(guided>steered&&steered<81);
    assert.ok(simulate(track,"steer","MEDIUM",2)>simulate(track,"steer","MEDIUM"));
    const run=(state,controls,steps=60)=>{
      for(let i=0;i<steps;i++)advance(track,state,{left:false,right:false,gas:false,brake:false,...controls},1/120,"MEDIUM",0,[480,960,N]);
      assert.ok(state.charge>=0&&state.charge<=100);
      return state;
    };
    const straight=()=>({...newLap(track),v:70});
    const normal=run(straight(),{gas:true});
    const boosted=run(straight(),{gas:true,boost:true});
    assert.ok(boosted.v>normal.v&&boosted.charge<normal.charge&&boosted.boostTime>0);
    const braking=run({...boosted},{gas:true,boost:true,brake:true});
    assert.ok(braking.v<boosted.v&&braking.charge>boosted.charge&&!braking.deploying);
    assert.ok(braking.temperature>boosted.temperature&&braking.brakingTime>0);
    assert.equal(run({...straight(),charge:99},{brake:true}).charge,100);
    assert.equal(run({...straight(),charge:0},{gas:true,boost:true}).v,normal.v);
    assert.ok(run({...straight(),temperature:125},{gas:true}).grip<normal.grip);
    const left=run(straight(),{left:true,gas:true},30);
    const right=run(straight(),{right:true,gas:true},30);
    assert.ok(left.heading<0&&left.yawRate<0&&left.roll<0&&left.wheelAngle<0);
    assert.ok(right.heading>0&&right.yawRate>0&&right.roll>0&&right.wheelAngle>0);
    assert.ok(braking.pitch>0&&normal.pitch<0);
    const released=run({...right},{gas:true},90);
    assert.ok(released.offset>right.offset&&Math.abs(released.heading)<Math.abs(right.heading));
    assert.ok(Math.abs(run({...straight(),v:30},{right:true},30).wheelAngle)>Math.abs(right.wheelAngle));
    const recovery=run({...straight(),offset:8,v:0},{gas:true,left:true},120);
    assert.ok(recovery.v>0&&recovery.offset<8&&recovery.penalty===1);
    // Starting from rest requires forward travel before the car can turn back in.
    run(recovery,{gas:true,left:true},60);
    assert.ok(recovery.v>0&&recovery.offset<6&&recovery.penalty===1);
    console.log({push,guided,steered});
  }
}
console.log(circuits.length,"circuits passed");
