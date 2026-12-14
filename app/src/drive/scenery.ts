import * as T from "three";
import {N,wrap,type Track} from "./physics";

function texture(w:number,h:number,draw:(c:CanvasRenderingContext2D)=>void){
  const el=document.createElement("canvas");el.width=w;el.height=h;
  draw(el.getContext("2d")!);
  const t=new T.CanvasTexture(el);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;
  t.wrapS=t.wrapT=T.RepeatWrapping;return t;
}

export function surroundings(scene:T.Scene,track:Track,loaded:()=>void){
  let seed=712;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const {path,right,tangents,step}=track;
  const asphalt=texture(768,768,c=>{
    const data=c.createImageData(768,768);
    for(let i=0;i<data.data.length;i+=4){
      const x=(i/4%768)/768;
      const lane=Math.exp(-Math.pow((x-.5)*4.5,2));
      const v=68+rand()*49-lane*20;
      data.data.set([v,v+1,v+4,255],i);
    }
    c.putImageData(data,0,0);
    for(let i=0;i<340;i++){
      c.fillStyle="rgba(20,17,14,"+rand()*.09+")";
      c.fillRect(rand()*768,0,rand()*5,768);
    }
    for(const x of [332,420]) {
      c.fillStyle="#0d0a0722";c.fillRect(x,0,14,768);
    }
  });
  const grass=texture(256,256,c=>{
    c.fillStyle="#708351";c.fillRect(0,0,256,256);
    for(let i=0;i<25000;i++){
      c.fillStyle=rand()>.5?"#dce28a36":"#122b0e45";
      c.fillRect(rand()*256,rand()*256,1+rand()*2,2);
    }
  });
  grass.repeat.set(290,290);
  const ground=new T.Mesh(new T.PlaneGeometry(4200,4200),new T.MeshLambertMaterial({map:grass}));
  ground.receiveShadow=true;ground.rotation.x=-Math.PI/2;ground.position.y=-.18;scene.add(ground);
  const red=0xe63826,white=0xfaf8ed;
  function ribbon(a:number,b:number,y:number,color:number,map?:T.Texture){
    const pos:number[]=[],uv:number[]=[],ind:number[]=[];
    for(let i=0;i<=N;i++){
      const j=i%N;
      for(const side of [a,b]){
        const p=path[j].clone().addScaledVector(right[j],side);
        pos.push(p.x,y,p.z);
      }
      uv.push(0,i*step/16,1,i*step/16);
      if(i<N){const x=i*2;ind.push(x,x+1,x+2,x+1,x+3,x+2)}
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.Float32BufferAttribute(pos,3));
    geo.setAttribute("uv",new T.Float32BufferAttribute(uv,2));geo.setIndex(ind);geo.computeVertexNormals();
    const mesh=new T.Mesh(geo,map?new T.MeshStandardMaterial({color,map,bumpMap:map,bumpScale:.022,roughness:.68,side:T.DoubleSide}):new T.MeshLambertMaterial({color,side:T.DoubleSide}));
    mesh.receiveShadow=true;scene.add(mesh);
  }
  ribbon(-7,7,0,0xffffff,asphalt);
  ribbon(-10,10,-.062,0x677070);
  const lane=track.lane;
  const normals=lane.points.map((_,i)=>{
    const d=lane.curve.getTangentAt(i/160);
    return new T.Vector3(-d.z,0,d.x);
  });
  function pitStrip(a:number,b:number,y:number,color:number,from=0,to=160){
    const verts:number[]=[],idx:number[]=[],uv:number[]=[];
    for(let i=from;i<=to;i++){
      for(const side of [a,b]){
        const p=lane.points[i].clone().addScaledVector(normals[i],side);
        verts.push(p.x,y,p.z);
      }
      uv.push(0,i*lane.length/1800,1,i*lane.length/1800);
      const j=2*(i-from);
      if(i<to)idx.push(j,j+1,j+2,j+1,j+3,j+2);
    }
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(verts,3));g.setIndex(idx);g.computeVertexNormals();
    g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
    const surface=new T.Mesh(g,b-a>8?new T.MeshStandardMaterial({map:asphalt,bumpMap:asphalt,bumpScale:.013,roughness:.72,side:T.DoubleSide}):new T.MeshLambertMaterial({color,side:T.DoubleSide}));
    surface.receiveShadow=true;scene.add(surface);
  }
  pitStrip(-4.6,4.6,.024,0x494c51,3,157);
  for(const side of [-1,1]){
    pitStrip(4.22*side,4.39*side,.029,0xfaf7e8,6,154);
    pitStrip(3.7*side,4.16*side,.03,0xc53824,9,151);
  }
  const box=Math.round(lane.box*160);
  const span=Math.max(1,Math.round(650/lane.length));
  pitStrip(-3.6,3.6,.032,0x747c82,box-span,box+span);
  for(const side of [-1,1])pitStrip(1.29*side,1.4*side,.04,0xffcf27,box-span,box+span);
  const cube=new T.BoxGeometry(1,1,1);
  type Instance={matrix:T.Matrix4;color:T.Color};
  const batches=new Map<T.BufferGeometry,Map<number,Instance[]>>();
  const grove=new T.PlaneGeometry(1,1);
  const trees=new T.TextureLoader().load("/woodland.png",loaded);
  trees.colorSpace=T.SRGBColorSpace;
  const foliage=new T.MeshBasicMaterial({map:trees,alphaTest:.46,side:T.DoubleSide});
  const people=new T.TextureLoader().load("/crowd.png",loaded);
  people.colorSpace=T.SRGBColorSpace;people.anisotropy=8;
  const stand=new T.PlaneGeometry(1,1).rotateY(Math.PI/2);
  const spectators=new T.MeshBasicMaterial({map:people,side:T.DoubleSide});
  const meshFence=new T.PlaneGeometry(1,1).rotateY(Math.PI/2);
  const wire=texture(512,128,c=>{
    c.strokeStyle="#111827aa";c.lineWidth=1;
    for(let x=-128;x<650;x+=9){
      c.moveTo(x,0);c.lineTo(x+128,128);c.moveTo(x,0);c.lineTo(x-128,128);
    }
    c.stroke();
  });
  const wireMat=new T.MeshBasicMaterial({map:wire,transparent:true,depthWrite:false,side:T.DoubleSide,opacity:.58});
  const shade=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  const shadeMap=texture(128,128,c=>{
    const g=c.createRadialGradient(64,64,3,64,64,64);
    g.addColorStop(0,"#111523bc");g.addColorStop(.64,"#12182480");g.addColorStop(1,"#12182400");
    c.fillStyle=g;c.fillRect(0,0,128,128);
    c.globalCompositeOperation="destination-out";
    for(let n=0;n<220;n++){
      c.fillStyle="#0004";c.beginPath();c.arc(rand()*128,rand()*128,rand()*5,0,Math.PI*2);c.fill();
    }
  });
  const shadeMat=new T.MeshBasicMaterial({transparent:true,map:shadeMap,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1});

  const temp=new T.Object3D();temp.rotation.order="YXZ";
  function put(i:number,offset:number,y:number,w:number,h:number,l:number,color:number,geo:T.BufferGeometry=cube,along=0){
    const n=wrap(i);
    temp.position.copy(path[n]).addScaledVector(right[n],offset).addScaledVector(tangents[n],along);
    if((y>.06||geo===grove||geo===meshFence||Math.abs(offset)>7)&&
       lane.points.some(p=>p.distanceToSquared(temp.position)<(6.6+(geo===grove?6:Math.max(w,l)*.48))**2))return;
    temp.position.y=y;temp.rotation.y=Math.atan2(tangents[n].x,tangents[n].z);
    temp.rotation.z=geo===stand?.94:0;
    if(geo===grove)temp.rotation.y+=along;
    temp.scale.set(w,h,l);temp.updateMatrix();
    if(!batches.has(geo))batches.set(geo,new Map());
    const chunks=batches.get(geo)!;
    const chunk=Math.floor(n/72);
    if(!chunks.has(chunk))chunks.set(chunk,[]);
    chunks.get(chunk)!.push({matrix:temp.matrix.clone(),color:new T.Color(color)});
  }
  const roadSign=texture(1024,128,c=>{
    c.fillStyle="#141923";c.fillRect(0,0,1024,128);
    c.fillStyle="#ff4026";
    for(let i=0;i<9;i++){c.beginPath();const a=22+i*33;c.moveTo(a,108);c.lineTo(a+42,20);c.lineTo(a+63,20);c.lineTo(a+21,108);c.fill()}
    c.fillStyle="white";c.font="italic 900 96px Arial";c.fillText("APEX",360,99);
    c.font="bold 33px monospace";c.fillText("RACING",704,58);c.fillText("DIVISION",704,98);
    c.fillStyle="#ff4026";c.fillRect(960,0,64,128);
  });
  const signMat=new T.MeshBasicMaterial({map:roadSign});
  function arch(i:number){
    const sign=new T.Mesh(new T.PlaneGeometry(26,3.25),signMat);
    sign.position.copy(path[i]);sign.position.y=7.9;
    sign.lookAt(sign.position.clone().sub(tangents[i]));scene.add(sign);
    put(i,0,7.9,26,3.25,.58,0x191c21,cube,.36);
    for(const side of [-1,1])put(i,side*12,3.5,.58,7,.58,0x474d55);
    
  }
  arch(14);arch(515);arch(1004);
  for(const side of [-1,1]){
    ribbon(6.67*side,6.86*side,.012,white);
    for(let i=0;i<N;i++){
      put(i,side*7.45,.012,1.05,.08,step*1.08,i%2?red:white);
      if(i%3===0){
        put(i,side*13.3,.46,.52,1.1,step*3.1,i%12<6?0xdadcd9:0x39414c);
        put(i,side*13.32,2.52,1,3,step*3.08,white,meshFence);
        put(i,side*13.35,2,.09,3.9,.11,0x3c4246);
        for(let j=0;j<3;j++)put(i,side*13.35,1.55+j*1.03,.038,.041,step*3.12,0x6b7176);
      }
      if(i%4===0)put(i,side*10,-.028,2.4,.04,step*4.05,0x357761);
      if(i<53||i>N-22){
        if(i%4===0){
          if(side===1&&side!==lane.side){
            put(i,23,4,14,8,step*4.02,0xbcc2c3);
            put(i,15.8,2.4,.5,4,step*3.75,0x27323c);
            put(i,15.72,5,.6,.7,step*4,red);
            put(i,15.64,6.6,.62,2,step*3.93,0x455b66);
            for(let k=-3;k<=3;k++){
              put(i,15.27,6.6,.16,2.3,.085,0x1b2634,cube,k*step*.54);
              put(i,15.48,2.4,.16,3.8,.07,0x738491,cube,k*step*.54);
            }
            put(i,15.27,4.56,.08,.07,step*3.82,0xfff2ce);
            put(i,22,8.35,16,.56,step*4.1,0xe1e4df);
          }else{
            if(side===1)continue;
            put(i,-22,4.7,1,11.7,step*4.04,0xefe1da,stand);
            put(i,-17,.68,.42,1.72,step*4.02,0x25272d);
            put(i,-16.75,1.35,.11,.13,step*4.02,red);
            put(i,-15,10.16,.24,.64,step*4.04,0x222832);
            put(i,-15,9.8,.14,.085,step*4.04,white);
            put(i,-16,5,.13,10,.13,0x414551);
            put(i,-23,10.5,16,.43,step*4.05,0xd7dbd8);
            put(i,-28,5,.33,10,.33,0x495560);
          }
        }
        if(i%2===0&&i!==0){
          const off=side*3.8;
          put(i,off,.014,2.65,.01,.14,white);
          put(i,off+1.28,.014,.1,.01,1.2,white,cube,-.55);
          put(i,off-1.28,.014,.1,.01,1.2,white,cube,-.55);
        }
      }else if(i%2===0){
        const lateral=side*(21+rand()*25);
        const size=3+rand()*5;
        // Avoid planting scenery on the opposite side of a tight hairpin.
        const location=path[i].clone().addScaledVector(right[i],lateral);
        if(path.some((p,j)=>j%3===0&&p.distanceToSquared(location)<225))continue;
        const height=10+size*1.55;
        const tint=[0xa6b3b8,0xd8e1dd,0xeff0ef,0xc6c7bc][Math.floor(rand()*4)];
        const angle=rand()*Math.PI;
        put(i,lateral,height/2-.35,height,height,1,tint,grove,angle);
        put(i,lateral,height/2-.35,height*.95,height,1,tint,grove,angle+Math.PI/2);
        if(lateral*side<29)put(i,side*9,.031,22,1,12,0xffffff,shade);
      }
      if(i%24===0){
        put(i,side*14,5.8,.16,12,.16,0x6b7277);
        put(i,side*13.4,11.8,1.8,.22,.48,0xd6dde3);
      }
    }
  }
  for(let i=0;i<28;i++)for(let j=0;j<2;j++)put(0,i*.48-6.48,.021,.48,.012,.46,(i+j)%2?white:0x19191b,cube,j*.46);
  for(const [geo,chunks] of batches){
    const material=geo===stand?spectators:geo===meshFence?wireMat:geo===grove?foliage:geo===shade?shadeMat:new T.MeshLambertMaterial();
    for(const items of chunks.values()){
      const batch=new T.InstancedMesh(geo,material,items.length);
      items.forEach(({matrix,color},i)=>{batch.setMatrixAt(i,matrix);batch.setColorAt(i,color)});
      batch.computeBoundingSphere();batch.castShadow=geo===cube||geo===grove;batch.receiveShadow=geo===cube;
      scene.add(batch);
    }
  }
  // Place the garage row on the outside of the sampled pit straight.
  const garage=new T.Group();
  const tangent=lane.curve.getTangentAt(lane.box);
  garage.position.copy(lane.points[box]);garage.rotation.y=Math.atan2(tangent.x,tangent.z);
  scene.add(garage);
  function block(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
    const mesh=new T.Mesh(cube,new T.MeshLambertMaterial({color}));
    mesh.scale.set(w,h,d);mesh.position.set(-x*lane.side,y,z);
    mesh.castShadow=true;garage.add(mesh);
  }
  for(let i=-10;i<=10;i++){
    const z=i*10;
    const centre=new T.Vector3(-8*lane.side,0,z).applyAxisAngle(new T.Vector3(0,1,0),garage.rotation.y).add(garage.position);
    if(path.some(p=>p.distanceTo(centre)<13)||lane.points.some(p=>p.distanceTo(centre)<7))continue;
    block(9,3,z,6,6,9.96,0x20252d);
    block(5.9,2,z,.3,4,8.8,0x070d12);
    block(5.78,4.2,z,.45,.46,9.94,i===0?red:0x444953);
    block(5.8,5.2,z,.42,1.3,9.6,0x426176);
    block(5.2,6.1,z,2,.16,10,white);
    block(5.6,3.86,z,.15,.07,8.7,0xfff8d4);
    block(5,1,z+4.55,.46,2,.48,red);
  }
  // Keep the concrete divider clear of the merging portions of the route.
  const wallMat=new T.MeshLambertMaterial({color:0xbabbb9});
  for(let i=8;i<152;i++){
    const a=lane.points[i].clone().addScaledVector(normals[i],-4.9*lane.side);
    const b=lane.points[i+1].clone().addScaledVector(normals[i+1],-4.9*lane.side);
    if(path.some(p=>p.distanceToSquared(a)<100||p.distanceToSquared(b)<100))continue;
    const segment=new T.Mesh(cube,wallMat);
    segment.position.lerpVectors(a,b,.5);segment.position.y=.48;
    segment.scale.set(.34,1.1,a.distanceTo(b)+.06);
    segment.rotation.y=Math.atan2(b.x-a.x,b.z-a.z);segment.castShadow=true;scene.add(segment);
  }
  // Instanced braking guides change from teal to amber to red before corners.
  const marks=new T.InstancedMesh(cube,new T.MeshBasicMaterial({transparent:true,opacity:.75}),N/3);
  for(let i=0;i<N;i+=3){
    temp.position.copy(path[i]).addScaledVector(right[i],track.line[i]);temp.position.y=.041;
    temp.rotation.y=Math.atan2(tangents[i].x,tangents[i].z);
    temp.scale.set(.48,.018,step*1.85);temp.updateMatrix();marks.setMatrixAt(i/3,temp.matrix);
    const slowing=track.safe[i]-track.safe[wrap(i+4)];
    marks.setColorAt(i/3,new T.Color(slowing>2?0xff3722:track.safe[i]<56?0xffb21d:0x0cefc0));
  }
  scene.add(marks);
  return marks;
}
