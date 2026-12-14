import {createEffects} from "./effects";
import type {Traffic} from "./grandPrix";
import * as T from "three";
import {loadFerrari} from "../components/assembly";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {N,point,sample,type Lap,type Track} from "./physics";
import {surroundings} from "./scenery";

function dispose(root:T.Object3D){
  const resources=new Set<T.BufferGeometry|T.Material|T.Texture>();
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return;
    if(o instanceof T.InstancedMesh)o.dispose();
    resources.add(o.geometry);
    for(const m of Array.isArray(o.material)?o.material:[o.material]){
      resources.add(m);
      for(const value of Object.values(m))if(value instanceof T.Texture)resources.add(value);
    }
  });
  resources.forEach(r=>r.dispose());
}

export function buildWorld(canvas:HTMLCanvasElement,track:Track,onLoad:(ready:boolean)=>void){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:"high-performance"});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(58,1,.09,850);
  let dead=false,rendered=false;
  const repaint=()=>{if(!dead&&rendered)renderer.render(scene,camera)};
  scene.fog=new T.FogExp2(0xf1d5bc,.0037);
  scene.background=new T.Color(0xd7e5eb);
  const sky=new T.TextureLoader().load("/sky.png",map=>{
    if(dead)return;
    map.mapping=T.EquirectangularReflectionMapping;map.colorSpace=T.SRGBColorSpace;
    scene.background=map;scene.environment=map;scene.environmentIntensity=1.05;repaint();
  });
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  const ambient=new T.HemisphereLight(0xd3e4ff,0xb79987,1.53);
  const sun=new T.DirectionalLight(0xffdfaf,3.15);
  sun.castShadow=true;sun.shadow.mapSize.set(1536,1536);
  Object.assign(sun.shadow.camera,{left:-34,right:34,top:34,bottom:-34,near:1,far:165});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias=.028;sun.shadow.bias=-.00022;
  scene.add(ambient,sun,sun.target);
  const room=new RoomEnvironment(),gen=new T.PMREMGenerator(renderer);
  const env=gen.fromScene(room,.05);room.dispose();gen.dispose();
  scene.environment=env.texture;scene.environmentIntensity=.68;
  const marks=surroundings(scene,track,repaint);
  const car=new T.Group(),ghost=new T.Group();scene.add(car,ghost);
  const body=new T.Group();
  car.add(body);
  const wheels=Array.from({length:4},(_,i)=>{
    const upright=new T.Group(),spin=new T.Group();
    const centre=new T.Vector3(i<2?-1.52:2.06,.36,i%2?.8:-.8);
    upright.position.copy(centre);
    car.add(upright);upright.add(spin);
    return {upright,spin,centre};
  });
  const shadowCanvas=document.createElement("canvas");shadowCanvas.width=128;shadowCanvas.height=64;
  const ctx=shadowCanvas.getContext("2d")!;
  ctx.filter="blur(4px)";ctx.fillRect(10,10,108,44);
  const shadow=new T.Mesh(new T.PlaneGeometry(6.8,2.85),new T.MeshBasicMaterial({map:new T.CanvasTexture(shadowCanvas),transparent:true,opacity:.78,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=.065;car.add(shadow);
  const lamp=new T.Mesh(new T.BoxGeometry(.08,.14,.12),new T.MeshBasicMaterial({color:0xff1804}));
  lamp.position.set(2.67,.39,0);car.add(lamp);
  const ghostMat=new T.MeshBasicMaterial({color:0x5cfcfa,transparent:true,opacity:.21,depthWrite:false});
  let effects:ReturnType<typeof createEffects>|undefined;
  const aero:T.Group[]=[];
  const pack:T.Group[]=[];
  const tags=new Map<string,T.SpriteMaterial>();
  function tag(code:string){
    const existing=tags.get(code);
    if(existing)return existing;
    const canvas=document.createElement("canvas");canvas.width=192;canvas.height=64;
    const c=canvas.getContext("2d")!;
    c.fillStyle="#0d121ae0";c.fillRect(0,0,192,64);
    c.fillStyle="#ffa637";c.fillRect(0,0,8,64);
    c.fillStyle="white";c.font="bold 46px monospace";c.textAlign="center";c.fillText(code,96,49,172);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const mat=new T.SpriteMaterial({map,depthWrite:false});
    tags.set(code,mat);return mat;
  }
  // Use the same separated hardware as the Garage. Keep the suspension
  // attached to the chassis and the uprights independent of wheel spin.
  loadFerrari().then(({moving,root,proxy})=>{
    if(dead){dispose(root);return}
    for(const layer of moving){
      if(layer.label!=="Slick tyre")continue;
      const wheel=wheels[layer.corner];
      const bounds=new T.Box3(),vertex=new T.Vector3();
      layer.group.traverse(mesh=>{
        if(!(mesh instanceof T.Mesh))return;
        const pos=mesh.geometry.getAttribute("position");
        for(const index of mesh.geometry.index.array)bounds.expandByPoint(vertex.fromBufferAttribute(pos,index));
      });
      bounds.getCenter(wheel.centre);
      wheel.upright.position.copy(wheel.centre);
    }
    for(const {group,corner,label} of moving){
      if(corner<0){
        if(/Wing plane|Endplates|Wing supports|Rear wing/.test(label))aero.push(group);
        body.add(group);continue
      }
      const wheel=wheels[corner];
      group.position.copy(wheel.centre).negate();
      (label==="Upright and duct"?wheel.upright:wheel.spin).add(group);
    }
    // Recombine the Garage layers by material to keep traffic draw calls low.
    const shell=new T.Group();
    const parts=new Map<T.Material,{geo:T.BufferGeometry;idx:number[]}>();
    proxy.traverse(o=>{
      if(!(o instanceof T.Mesh))return;
      if(!parts.has(o.material))parts.set(o.material,{geo:o.geometry,idx:[]});
      const part=parts.get(o.material)!;
      for(const i of o.geometry.index.array)part.idx.push(i);
      o.material=ghostMat;
    });
    for(const [material,{geo,idx}] of parts){
      const merged=new T.BufferGeometry();
      for(const [key,attr] of Object.entries(geo.attributes))merged.setAttribute(key,attr);
      merged.setIndex(idx);
      shell.add(new T.Mesh(merged,material));
    }
    shell.add(shadow.clone());
    for(let i=0;i<6;i++){
      const vehicle=shell.clone(),label=new T.Sprite(tag("APX"));
      label.position.y=2;label.scale.set(1.9,.63,1);
      vehicle.add(label);vehicle.visible=false;scene.add(vehicle);pack.push(vehicle);
    }
    ghost.add(proxy);
    car.traverse(o=>{if(o instanceof T.Mesh&&o!==shadow){o.castShadow=true;o.receiveShadow=true}});
    effects=createEffects(car,wheels);
    onLoad(true);
  }).catch(()=>{if(!dead)onLoad(false)});
  const resize=new ResizeObserver(()=>{
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    renderer.setPixelRatio(Math.min(1.45,Math.max(1.1,devicePixelRatio),Math.sqrt(2073600/(w*h))));
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
  });
  resize.observe(canvas);
  function place(obj:T.Group,u:number,x:number,yaw:number){
    obj.position.copy(point(track.path,u)).addScaledVector(point(track.right,u),x);
    obj.position.y=.018;
    const dir=point(track.tangents,u);
    obj.rotation.y=Math.atan2(dir.z,-dir.x)-yaw;
  }
  function pitPlace(obj:T.Group,f:number){
    const dir=track.lane.curve.getTangentAt(f);
    obj.position.copy(track.lane.curve.getPointAt(f));obj.position.y=.054;
    obj.rotation.y=Math.atan2(dir.z,-dir.x);
  }
  function draw(s:Lap,ref:number,braking:boolean,guide:boolean,preview:boolean,onboard=false,traffic?:Traffic[],contact=false){
    const u=s.u;
    if(s.pit>=0)pitPlace(car,s.pit);else place(car,u,s.offset,s.heading);
    const lift=effects?.(s)??0;
    for(const panel of aero){
      panel.rotation.y=s.damage*.046*(s.hitSide||1);
      panel.rotation.x=s.damage*.048*(s.hitSide||1);
      panel.position.y=-.027*s.damage;
    }
    body.rotation.set(s.roll*.035,0,s.pitch*.017);
    body.position.y=lift-.008*(s.v/90)**2;
    for(const [index,wheel] of wheels.entries()){
      const side=Math.sign(wheel.centre.z);
      const steer=Math.atan2(Math.sin(s.wheelAngle),Math.cos(s.wheelAngle)+side*.22*Math.sin(s.wheelAngle));
      wheel.upright.position.z=wheel.centre.z;
      wheel.upright.rotation.y=index<2?-steer:0;
      wheel.spin.rotation.z=s.travel/.36;
    }
    const ghostU=track.ghost(s.time/ref);
    ghost.visible=!traffic&&!preview&&ghostU<N&&Math.abs(ghostU-u)*track.step>5.5&&Math.abs(ghostU-u)*track.step<175;
    if(ghost.visible)place(ghost,ghostU,sample(track.line,ghostU),0);
    const nearby=(traffic??[]).filter(p=>!p.finished).map(p=>({...p,
      gap:((p.u-u+N*1.5)%N-N*.5)*track.step
    })).filter(p=>p.gap>-11&&p.gap<155).sort((a,b)=>Math.abs(a.gap)-Math.abs(b.gap));
    const placed=[{gap:0,x:s.offset}];
    let count=0;
    for(const p of nearby){
      if(count>=pack.length)break;
      const lanes=[p.x,-3.1,3.1,0,-5.6,5.6].sort((a,b)=>Math.abs(a-p.x)-Math.abs(b-p.x));
      const lane=contact?p.x:lanes.find(x=>placed.every(other=>Math.abs(other.gap-p.gap)>6||Math.abs(other.x-x)>2.2));
      if(lane===undefined)continue;
      const vehicle=pack[count++];vehicle.visible=true;
      if(p.lane!==undefined)pitPlace(vehicle,p.lane);else place(vehicle,p.u,lane,0);
      const label=vehicle.children[vehicle.children.length-1] as T.Sprite;
      label.material=tag(p.code);
      const size=Math.max(1,p.gap*.047);label.scale.set(1.9*size,.63*size,1);
      placed.push({gap:p.gap,x:lane});
    }
    for(let i=count;i<pack.length;i++)pack[i].visible=false;
    lamp.visible=braking;
    marks.visible=guide&&s.pit<0;
    const tangent=s.pit>=0?track.lane.curve.getTangentAt(s.pit):point(track.tangents,u).normalize();
    const right=new T.Vector3(-tangent.z,0,tangent.x);
    const forward=tangent.clone().multiplyScalar(Math.cos(s.heading)).addScaledVector(right,Math.sin(s.heading));
    const follow=point(track.path,u-8/track.step);
    follow.addScaledVector(point(track.right,u-8/track.step),s.offset*.97);
    camera.position.copy(follow);
    camera.position.y=preview?2.15:2.57;
    const aim=car.position.clone().addScaledVector(tangent,5);
    aim.addScaledVector(right,s.heading*1.2);
    aim.y=.52;
    sun.target.position.copy(car.position).addScaledVector(tangent,15);
    sun.position.copy(sun.target.position).add(new T.Vector3(-52,34,42));
    const shake=Math.sin(s.time*67)*.003*s.v/80;
    camera.position.y+=s.pitch*.12+shake;
    camera.position.addScaledVector(right,1.1*s.roll-.15*s.lateral);
    if(onboard&&!preview){
      camera.position.copy(car.position).addScaledVector(forward,-.26);
      camera.position.y=1.31+shake+s.pitch*.014;
      aim.copy(car.position).addScaledVector(forward,12).addScaledVector(right,s.roll*.86);
      aim.y=.15-s.pitch*.26;
    }
    const serviceView=s.service>=0;
    if(s.pit>=0&&!onboard){
      camera.position.copy(car.position).addScaledVector(tangent,-7.9);
      camera.position.y=2.72;aim.copy(car.position).addScaledVector(tangent,4);aim.y=.45;
    }
    if(serviceView){
      const swing=(s.service-.5)*4;
      camera.position.copy(car.position).addScaledVector(tangent,4.4+swing).addScaledVector(right,-track.lane.side*5.3);
      camera.position.y=3.45+Math.sin(s.service*Math.PI)*1.3;
      aim.copy(car.position);aim.y=.44;
    }
    const narrow=canvas.clientWidth<=680;
    if(preview){
      camera.position.copy(car.position).addScaledVector(tangent,5.9).addScaledVector(point(track.right,u),-4.9);
      camera.position.y=1.16;
      aim.copy(car.position);aim.y=.53;
    }
    camera.clearViewOffset();
    if(preview){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const free=narrow?w:w-Math.max(310,Math.min(440,w*.31))-w*.026;
      camera.fov=T.MathUtils.radToDeg(2*Math.atan(.44*h/free));
      camera.setViewOffset(w,h,(w-free)*.5,narrow?h*.32:0,w,h);
    }else camera.fov=(onboard?71:53)+s.v*.088+(camera.aspect<1?14:0);
    if(serviceView)camera.fov=narrow?82:55;
    if(s.impact>0){
      camera.position.addScaledVector(right,.21*s.impact*Math.sin(104*s.impact));
      camera.position.y+=.13*s.impact*Math.cos(129*s.impact);
    }
    camera.updateProjectionMatrix();camera.lookAt(aim);
    if(!preview)camera.rotateZ(s.roll*(onboard?.029:.016));
    rendered=true;
    renderer.render(scene,camera);
  }
  return {draw,dispose(){
    tags.forEach(mat=>{mat.map?.dispose();mat.dispose()});
    ghostMat.dispose();dead=true;resize.disconnect();dispose(scene);sun.shadow.dispose();sky.dispose();env.dispose();renderer.dispose();
  }};
}
