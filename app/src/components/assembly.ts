import * as T from "three";
import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";
import {DRACOLoader} from "three/addons/loaders/DRACOLoader.js";

export const systems=[
  ["Front wing","The nose and wing elements separate ahead of the front axle."],
  ["Wheels & brakes","Tyres and wheel hardware move out along the axles."],
  ["Cockpit","The steering wheel, controls and safety cell lift in layers."],
  ["Cooling","Sidepod panels open away from the radiator cores."],
  ["V6 engine","The upper bodywork lifts to reveal an illustrative V6 assembly."],
  ["Rear assembly","The rear wing separates from the floor and diffuser."]
] as const;

export type Layer = {
  group:T.Group;
  offset:T.Vector3;
  id:number;
  corner:number;
  label:string;
  internal?:boolean;
};

export function wheelCorner(x:number,z:number){
  return (x>0?2:0)+(z>0?1:0);
}

function classify(name:string,x:number,y:number,z:number,span:number):[number,string,number,number,number]{
  const side=Math.sign(z), width=Math.abs(z);
  if(name.includes("TYRE"))return [1,"Slick tyre",0,0,side*1.58];
  if(width>.515 && (Math.abs(x+1.52)<.39||Math.abs(x-2.06)<.39) && y<.76){
    if(width>.90 && span<.13)return [1,"Centre lock",0,0,side*2.18];
    if(width>.89)return [1,"Outer wheel face",0,0,side*1.88];
    if(width>.705)return [1,"Wheel barrel",0,0,side*.94];
    return [1,"Upright and duct",0,0,side*.115];
  }
  if(/STEER|LED_RPM/.test(name))return [2,"Steering controls",-.59,1.02,.18*z];
  if(/PEDALS/.test(name))return [2,"Pedal box",-.51,.6,0];
  if(/CINTURE/.test(name))return [2,"Harness",0,1.02,0];
  if(/COCKPIT|cockpit/.test(name))return [2,"Cockpit tub",-.11,.28+y*.24,.25*z];
  if(span>4)return [4,"Body shell",0,1.94,0];
  if(x< -1.97){
    if(width>.82)return [0,"Endplates",-.48,.12,side*.46];
    if(y>.24)return [0,"Wing supports",-.31,.46,.32*z];
    return [0,"Wing plane",-.59,-.22,.18*z];
  }
  if(x< -1.1)return [0,"Suspension links",-.17,.22,.5*z];
  if(x>1.66){
    if(y>.78)return [5,"Rear wing",.6,.65,.32*z];
    if(y>.49)return [5,"Wing supports",.39,.33,.47*z];
    return [5,"Rear suspension",.27,.06,.51*z];
  }
  if(y<.16||span>2.5)return [5,"Underfloor",0,-.33,.24*z];
  if(width>.33)return [3,y>.6?"Mirror assembly":"Sidepod trim",.03,.22,side*(1.48+width*.42)];
  if(x>-.1)return [4,"Intake and fairings",.14,2.04+y*.56,z*.36];
  if(y>.75)return [2,"Halo",-.08,1.52,z*.36];
  return [2,"Cockpit fittings",-.08,.46+y*.36,z*.36];
}

// Preserve welded islands across UV seams while splitting the material batches.
function islands(geo:T.BufferGeometry){
  const pos=geo.getAttribute("position");
  const indices=geo.index!.array;
  const parent=new Int32Array(pos.count);
  const seen=new Map<string,number>();
  for(let i=0;i<pos.count;i++){
    const key=[pos.getX(i),pos.getY(i),pos.getZ(i)].join(",");
    parent[i]=seen.get(key)??i;
    seen.set(key,parent[i]);
  }
  function find(i:number):number{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(let i=0;i<indices.length;i+=3){
    const root=find(indices[i]);
    parent[find(indices[i+1])]=root;
    parent[find(indices[i+2])]=root;
  }
  const groups=new Map<number,number[]>();
  for(const index of indices){
    const id=find(index);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id)!.push(index);
  }
  return groups.values();
}

export async function loadFerrari(){
  const decoder=new DRACOLoader().setDecoderPath("/draco/").setDecoderConfig({type:"wasm"});
  const asset=await new GLTFLoader().setDRACOLoader(decoder).loadAsync("/ferrari.glb").finally(()=>decoder.dispose());
  const root=new T.Group(),proxy=new T.Group();
  const moving:Layer[]=[];
  const groups=new Map<string,T.Group>();
  asset.scene.traverse(source=>{
    if(!(source instanceof T.Mesh))return;
    const geo=source.geometry as T.BufferGeometry;
    geo.rotateX(-Math.PI/2).rotateY(-Math.PI/2);
    const pos=geo.getAttribute("position");
    const batches=new Map<T.Group,number[]>();
    for(const island of islands(geo)){
      const bounds=new T.Box3(),point=new T.Vector3();
      for(const i of island)bounds.expandByPoint(point.fromBufferAttribute(pos,i));
      const {x,y,z}=bounds.getCenter(point);
      const [id,label,dx,dy,dz]=classify(source.name,x,y,z,bounds.max.x-bounds.min.x);
      const corner=id===1?wheelCorner(x,z):-1;
      const offset=new T.Vector3(dx,dy,dz).multiplyScalar(12).round().divideScalar(12);
      const key=[id,label,corner,...offset.toArray()].join(",");
      if(!groups.has(key)){
        const group=new T.Group();
        group.userData.system=id;
        group.userData.corner=corner;
        groups.set(key,group);root.add(group);moving.push({group,offset,id,label,corner});
      }
      const group=groups.get(key)!;
      if(!batches.has(group))batches.set(group,[]);
      const batch=batches.get(group)!;
      for(const index of island)batch.push(index);
    }
    for(const [group,indices] of batches){
      const part=new T.BufferGeometry();
      for(const [key,attribute] of Object.entries(geo.attributes))part.setAttribute(key,attribute);
      part.setIndex(indices);
      const mesh=new T.Mesh(part,source.material);
      mesh.castShadow=true;mesh.receiveShadow=true;
      group.add(mesh);
      const stationary=mesh.clone();
      stationary.userData.system=group.userData.system;
      stationary.userData.corner=group.userData.corner;
      proxy.add(stationary);
    }
  });
  return {root,proxy,moving};
}
