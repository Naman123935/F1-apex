import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";

export function buildEngine(){
  const engine=new T.Group();
  const silver=new T.MeshStandardMaterial({color:0xbfc9d1,metalness:.86,roughness:.27});
  const dark=new T.MeshStandardMaterial({color:0x333941,metalness:.77,roughness:.35});
  const copper=new T.MeshStandardMaterial({color:0xd59355,metalness:.8,roughness:.29});
  const red=new T.MeshStandardMaterial({color:0xbe321a,metalness:.52,roughness:.26});
  const pieces:{mesh:T.Mesh; origin:T.Vector3; travel:T.Vector3}[]=[];
  const geometries=new Map<string,T.BufferGeometry>();
  function cylinder(r:number,h:number,n=80){
    const key=[r,h,n].join("/");
    if(!geometries.has(key))geometries.set(key,new T.CylinderGeometry(r,r,h,n));
    return geometries.get(key)!;
  }
  function add(name:string,geo:T.BufferGeometry,mat:T.Material,x:number,y:number,z:number,travel:number,side=0){
    const mesh=new T.Mesh(geo,mat);
    mesh.name=name;
    mesh.position.set(x,y,z);
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    engine.add(mesh);
    pieces.push({mesh,origin:mesh.position.clone(),travel:new T.Vector3(0,travel,side)});
    return mesh;
  }
  function axial(name:string,r:number,length:number,x:number,y:number,z:number,travel:number,side=0){
    const mesh=add(name,cylinder(r,length),silver,x,y,z,travel,side);
    mesh.rotation.z=Math.PI/2;
    return mesh;
  }
  // Revolve a machined profile with recesses aligned to the separate piston rings.
  const profile=[
    [0,-.016],[.045,-.016],[.049,-.019],[.049,-.033],[.05,-.034],
    [.057,-.034],[.058,-.033],[.058,-.006],[.059,-.004],
  ];
  for(const centre of [.003,.014,.025]){
    profile.push([.059,centre-.002],[.055,centre-.0018],
      [.055,centre+.0018],[.059,centre+.002]);
  }
  profile.push([.059,.032],[.057,.034],[.046,.034],[.043,.033],[.036,.029],[0,.029]);
  const piston=new T.LatheGeometry(profile.map(([radius,height])=>new T.Vector2(radius,height)),128);
  const pistonRing=new T.LatheGeometry(
    [[.055,-.0015],[.0598,-.0015],[.06,-.0013],[.06,.0013],[.0598,.0015],[.055,.0015],[.055,-.0015]]
      .map(([radius,height])=>new T.Vector2(radius,height)),128,0,2*Math.PI-.026);
  const block=new RoundedBoxGeometry(.64,.114,.26,3,.02);
  add("Dry sump",block,dark,0,-.095,0,-.22);
  axial("Crankshaft",.025,.78,0,0,0,-.055);
  axial("Flywheel",.121,.024,.388,0,0,-.055);
  for(let i=0;i<3;i++){
    const x=(i-1)*.194;
    axial("Crankpin",.025,.104,x,.037,0,-.055);
    for(const s of [-1,1]){
      axial("Counterweight",.068,.023,x+.061*s,-.008,0,-.055);
      const angle=s*Math.PI/4;
      const cx=x+.023*s;
      function bank(name:string,geo:T.BufferGeometry,material:T.Material,height:number,lift:number,across=0,dx=0){
        const mesh=add(name,geo,material,cx+dx,height*Math.cos(angle)-across*Math.sin(angle),
          height*Math.sin(angle)+across*Math.cos(angle),lift*.77,lift*.78*s);
        mesh.rotation.x=angle;
        return mesh;
      }
      bank("Connecting rod",new RoundedBoxGeometry(.023,.158,.019,2,.004),silver,.103,.06);
      bank("Piston",piston,silver,.204,.122);
      for(const h of [.207,.218,.229])bank("Piston ring",pistonRing,dark,h,.122);
      const pin=bank("Wrist pin",cylinder(.013,.126),copper,.186,.122);
      pin.rotation.z=Math.PI/2;
      const liner=new T.CylinderGeometry(.071,.071,.164,48,1,true,0,Math.PI*1.48);
      bank("Cylinder liner",liner,dark,.184,.267).rotateY(s*.86);
      bank("Cylinder head",new RoundedBoxGeometry(.185,.04,.17,2,.009),silver,.3,.492);
      bank("Spark plug",cylinder(.009,.077,6),copper,.334,.515);
      bank("Fuel injector",cylinder(.009,.068),dark,.343,.515,.019);
      for(const side of [-1,1]){
        for(const dx of [-.034,.034]){
          const valve=side===s?"Exhaust valve":"Intake valve";
          bank(valve,cylinder(.021,.005),silver,.264,.347,.038*side,dx);
          bank("Valve stem",cylinder(.004,.098),silver,.313,.347,.038*side,dx);
          bank("Pneumatic return",cylinder(.015,.032),copper,.348,.401,.038*side,dx);
          bank("Cam lobe",cylinder(.021,.017),dark,.393,.58,.038*side,dx).rotateZ(Math.PI/2);
        }
        bank("Head stud",cylinder(.006,.09,6),dark,.324,.496,.067*side,.073);
      }
      const path=new T.CatmullRomCurve3([[cx,.21,s*.24],[cx,.18,s*.34],[cx+.061,.083,s*.36],[.34,.116,s*.17]].map(v=>new T.Vector3(...v)));
      add("Exhaust header",new T.TubeGeometry(path,36,.018,12),copper,0,0,0,-.05,s*.43);
    }
  }
  for(const s of [-1,1]){
    for(const k of [-1,1]){
      const cam=axial(k===s?"Exhaust camshaft":"Intake camshaft",.012,.63,.023*s,.276-.027*s*k,.276*s+.027*k,.58*.77,s*.58*.78);
      axial("Timing gear",.036,.015,-.32,cam.position.y,cam.position.z,.58*.77,s*.58*.78);
    }
    add("Cam cover",new RoundedBoxGeometry(.63,.055,.18,3,.018),red,.023*s,.316,s*.316,.542,s*.546).rotation.x=s*Math.PI/4;
    for(let j=0;j<6;j++)add("Cover fastener",cylinder(.008,.019,6),silver,(j-2.5)*.104,.343,s*.34,.542,s*.546).rotation.x=s*Math.PI/4;
  }
  add("Intake plenum",new RoundedBoxGeometry(.52,.1,.185,4,.045),dark,0,.34,0,.76);
  axial("Turbo shaft",.019,.194,.419,.143,0,.087);
  for(const k of [-1,1]){
    add(k===1?"Turbine housing":"Compressor housing",new T.TorusGeometry(.078,.03,20,48),k===1?copper:silver,.421+k*.058,.143,0,.087).rotation.y=Math.PI/2;
    for(let j=0;j<12;j++){
      const a=j*Math.PI/6;
      const blade=add("Impeller blade",new T.BoxGeometry(.016,.038,.004),silver,.421+k*.058,.143+.028*Math.cos(a),.028*Math.sin(a),.087);
      blade.rotation.set(a,.48,0);
    }
  }
  return {engine,pieces};
}
