import * as T from "three";
import type {Lap} from "./physics";

const smooth=(x:number,a:number,b:number)=>T.MathUtils.smoothstep(x,a,b);
export function createEffects(car:T.Group,wheels:{centre:T.Vector3;spin:T.Group;upright:T.Group}[]){
  const rig=new T.Group(),sparks=new T.Group();
  car.add(rig,sparks);
  const metal=new T.MeshStandardMaterial({color:0x8c9299,metalness:.65,roughness:.34});
  const red=new T.MeshStandardMaterial({color:0xc42019});
  const black=new T.MeshStandardMaterial({color:0x12151b});
  const helmet=new T.MeshStandardMaterial({color:0xff3c22,roughness:.2});
  function part(parent:T.Group,g:T.BufferGeometry,m:T.Material,x:number,y:number,z:number){
    const mesh=new T.Mesh(g,m);mesh.position.set(x,y,z);mesh.castShadow=true;parent.add(mesh);return mesh;
  }
  function link(parent:T.Group,a:number[],b:number[],radius:number,m:T.Material){
    const start=new T.Vector3(...a),end=new T.Vector3(...b);
    const rod=part(parent,new T.CylinderGeometry(radius,radius,start.distanceTo(end),10),m,0,0,0);
    rod.position.lerpVectors(start,end,.5);
    rod.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),end.sub(start).normalize());
  }
  const crew=wheels.map(w=>{
    const side=Math.sign(w.centre.z);
    const mover=new T.Group();rig.add(mover);
    const person=new T.Group();mover.add(person);
    person.position.z=side*1.26;
    person.scale.z=side;
    part(person,new T.CapsuleGeometry(.19,.34,5,12),red,0,.73,0).rotation.x=-.55;
    part(person,new T.SphereGeometry(.172,18,12),helmet,0,1.1,-.22);
    part(person,new T.SphereGeometry(.157,16,10),black,0,1.1,-.266).scale.y=.53;
    for(const sign of [-1,1]){
      const x=.16*sign;
      link(person,[x,.56,0],[x,.2,-.22],.102,red);
      link(person,[x,.2,-.22],[x,.095,.23],.09,black);
      link(person,[x,.89,-.1],[x,.56,-.18],.078,red);
      link(person,[x,.56,-.18],[x*.46,.42,-.51],.068,black);
    }
    part(person,new T.CylinderGeometry(.08,.07,.49,14),metal,0,.42,-.67).rotation.x=Math.PI/2;
    const replacement=w.spin.clone();mover.add(replacement);replacement.position.y=w.centre.y;
    return {mover,person,replacement,w,side};
  });
  const jack=new T.Group();rig.add(jack);
  part(jack,new T.BoxGeometry(.91,.09,.61),metal,0,.07,0);
  link(jack,[-.28,.06,0],[-1.4,.94,0],.045,red);
  const light=part(jack,new T.BoxGeometry(.28,.16,.16),new T.MeshBasicMaterial({color:0xff2813}),-1.4,1,0);
  const particles=Array.from({length:34},(_,i)=>part(sparks,new T.BoxGeometry(.12,.009,.012),
    new T.MeshBasicMaterial({color:i%3?0xffbc46:0xfff4bc}),0,0,0));
  return (s:Lap)=>{
    const p=s.service;
    rig.visible=p>=0;
    const lift=.12*smooth(p,0,.14)*(1-smooth(p,.82,.97));
    jack.position.x=-4.6+1.67*smooth(p,0,.14)-1.67*smooth(p,.83,1);
    (light.material as T.MeshBasicMaterial).color.setHex(p>.86?0x32ff82:0xff2813);
    for(const {mover,person,replacement,w,side} of crew){
      mover.position.set(w.centre.x,0,w.centre.z);
      person.position.z=side*(1.26+.85*(1-smooth(p,0,.12)+smooth(p,.8,1))+.71*Math.sin(Math.PI*smooth(p,.2,.72)));
      w.upright.position.y=w.centre.y+lift;
      w.spin.position.z=p<0?0:side*(p<.5?smooth(p,.19,.42):1-smooth(p,.55,.78))*.91;
      w.spin.position.x=p<0?0:(p<.5?smooth(p,.36,.5):smooth(p,.5,.64)-1)*.92;
      replacement.position.z=side*.91;
      replacement.position.x=p<.5?-.92:.92;
      replacement.position.y=w.centre.y+lift;
    }
    sparks.visible=s.impact>0;
    if(sparks.visible)particles.forEach((m,i)=>{
      const t=(.55-s.impact)*(1+i%6*.15);
      m.position.set(-s.hitEnd*2.55+t*(3+(i%9)),.16+Math.max(0,(i%7)*.45*t-5*t*t),-s.hitSide*(.86+t*Math.sin(i)*2));
      m.rotation.z=Math.sin(i+t*6);m.scale.setScalar(Math.min(1,s.impact*4));
    });
    return lift;
  };
}
