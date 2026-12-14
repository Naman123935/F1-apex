import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";

const pi=Math.PI;
const step=(v:number,a:number,b:number)=>T.MathUtils.smoothstep(v,a,b);
const metal=(color:number,roughness=.2,metalness=.92)=>new T.MeshStandardMaterial({color,roughness,metalness});
const glow=(color:number)=>new T.MeshBasicMaterial({color});
function add(parent:T.Object3D,geo:T.BufferGeometry,mat:T.Material,x=0,y=0,z=0){
  const mesh=new T.Mesh(geo,mat);
  mesh.position.set(x,y,z);parent.add(mesh);return mesh;
}
function paint(w:number,h:number,draw:(c:CanvasRenderingContext2D)=>void){
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
  draw(canvas.getContext("2d")!);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;return map;
}
function studio(){
  // Long strip reflections sweep over the polished surfaces as the camera moves.
  const map=paint(1024,512,c=>{
    c.fillStyle="#171d28";c.fillRect(0,0,1024,512);
    for(const [x,width] of [[23,148],[190,14],[405,62],[522,7],[685,192],[917,22]]){
      const g=c.createLinearGradient(0,30,0,420);
      g.addColorStop(0,"#8094ad");g.addColorStop(.49,"#fff");g.addColorStop(1,"#34394a");
      c.fillStyle=g;c.fillRect(x,30,width,380);
    }
    c.fillStyle="#fff";c.fillRect(0,0,1024,68);
  });
  map.mapping=T.EquirectangularReflectionMapping;return map;
}
function gantry(root:T.Group){
  const black=metal(0x191b20,.34,.51),trim=metal(0x51596a,.34);
  const road=paint(512,1024,c=>{
    c.fillStyle="#272930";c.fillRect(0,0,512,1024);
    for(let i=0;i<18000;i++){
      c.fillStyle=i%2?"#07080c48":"#c6dbe21c";c.fillRect((i*181.25)%512,(i*i*3.11)%1024,1,3);
    }
    c.fillStyle="#eeeeee";c.fillRect(16,0,4,1024);c.fillRect(492,0,4,1024);
    for(let i=0;i<4;i++){
      const x=i%2?124:388,y=108+i*256;
      c.fillRect(x-40,y,80,4);c.fillRect(x-40,y,3,28);c.fillRect(x+37,y,3,28);
    }
    for(let i=0;i<32;i++)c.fillRect(16+i*15,(i%2)*15,15,15);
  });
  road.wrapT=T.RepeatWrapping;road.repeat.y=6;
  add(root,new T.PlaneGeometry(16,192),new T.MeshStandardMaterial({map:road,roughness:.42}),0,-2.2,-64).rotation.x=-pi/2;
  const strip=new T.BoxGeometry(.09,.09,160),rail=new T.BoxGeometry(.28,1.2,160);
  const ivory=glow(0xfff4db),crimson=glow(0xf52916);
  for(const side of [-1,1]){
    add(root,rail,trim,side*8,-1.64,-60);
    add(root,strip,crimson,side*7.89,-1.04,-60);
    add(root,new T.BoxGeometry(.36,6,.36),black,side*7.8,.8,0);
    const post=new T.BoxGeometry(.09,5,.09),bar=new T.BoxGeometry(1.5,.09,.2);
    for(let j=0;j<20;j++){
      add(root,post,trim,side*8.3,.4,-j*6);
      add(root,bar,ivory,side*7.6,2.9,-j*6);
    }
  }
  add(root,new T.BoxGeometry(16,.42,.54),black,0,2.75,0);
  const halo=paint(128,128,c=>{
    const g=c.createRadialGradient(64,64,0,64,64,64);
    g.addColorStop(0,"#ff5c32");g.addColorStop(.28,"#ff160399");g.addColorStop(1,"#ff150000");
    c.fillStyle=g;c.fillRect(0,0,128,128);
  });
  const box=new RoundedBoxGeometry(1.05,2.22,.47,3,.1);
  const rim=new T.TorusGeometry(.412,.043,9,48);
  const led=new T.CircleGeometry(.38,48);
  const lights=Array.from({length:5},(_,i)=>{
    const x=(i-2)*1.16;
    add(root,box,black,x,1.44);
    const mat=glow(0xff2211);
    const bloom=new T.SpriteMaterial({map:halo,blending:T.AdditiveBlending,transparent:true,depthWrite:false});
    for(const y of [.95,1.94]){
      add(root,rim,trim,x,y,.255);add(root,led,mat,x,y,.254);
      const dots=new T.InstancedMesh(new T.CircleGeometry(.021,6),black,145);
      let count=0;
      for(let j=-6;j<=6;j++)for(let k=-6;k<=6;k++){
        if(j*j+k*k>40)continue;
        dots.setMatrixAt(count++,new T.Matrix4().makeTranslation(x+j*.058,y+k*.058,.258));
      }
      dots.count=count;root.add(dots);
      const flare=new T.Sprite(bloom);flare.position.set(x,y,.34);flare.scale.setScalar(2.6);root.add(flare);
    }
    return {mat,bloom};
  });
  const wash=new T.PointLight(0xff250c,0,16,1.7);wash.position.set(0,.4,1.3);root.add(wash);
  return (t:number)=>{
    const off=1-step(t,.585,.63);
    lights.forEach(({mat,bloom},i)=>{
      const on=step(t,.09+i*.085,.15+i*.085)*off;
      mat.color.setRGB(.036+on,.005+on*.027,.004+on*.012);
      bloom.opacity=.67*on;
    });
    wash.intensity=step(t,.09,.52)*off*74;
  };
}

export function createRaceTransitions(canvas:HTMLCanvasElement){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(42,1,.05,210);
  scene.environment=studio();scene.environmentIntensity=1.65;
  scene.fog=new T.FogExp2(0x090912,.026);
  const key=new T.DirectionalLight(0xfff3db,3.1);key.position.set(-4,6,4);
  const rim=new T.DirectionalLight(0xc3dbff,4.3);rim.position.set(3,3,-4);
  scene.add(key,rim,new T.HemisphereLight(0xe5efff,0x35291b,1.25));
  const root=new T.Group();
  scene.add(root);
  const animate=gantry(root);
  void renderer.compileAsync(scene,camera).catch(()=>{ /* lazy compilation on draw */ });
  return {
    draw(t:number){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      const aspect=w/h;
      const scale=Math.min(devicePixelRatio,1.65,Math.sqrt(2050000/(w*h)));
      if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale))
        renderer.setSize(Math.round(w*scale),Math.round(h*scale),false);
      camera.aspect=aspect;
      animate(t);
      const go=step(t,.59,1);
      const distance=Math.max(7.4,8.6/aspect);
      camera.position.set(.55*(1-t),-.85,distance+6*(1-step(t,0,.48))-go*(distance+16));
      camera.lookAt(0,1.12-2.3*go,camera.position.z-distance);
      camera.fov=43+go*26;
      camera.updateProjectionMatrix();renderer.render(scene,camera);
    },
    dispose(){
      const materials=new Set<T.Material>(),geometry=new Set<T.BufferGeometry>();
      scene.traverse(o=>{
        if(o instanceof T.InstancedMesh)o.dispose();
        if(o instanceof T.Mesh||o instanceof T.Sprite){
          materials.add(o.material);geometry.add(o.geometry);
        }
      });
      materials.forEach(m=>{if("map" in m&&m.map instanceof T.Texture)m.map.dispose();m.dispose()});
      geometry.forEach(g=>g.dispose());scene.environment?.dispose();renderer.dispose();
    }
  };
}
