import {internals} from "./internals";
import type {Layer} from "./assembly";
import {buildEngine} from "./engine";
import {useEffect,useRef,useState} from "react";
import * as T from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {systems,loadFerrari} from "./assembly";

export function GarageModel({separation}:{separation:React.RefObject<number>}){
  const host=useRef<HTMLDivElement>(null);
  const [hover,setHover]=useState(-1);
  const [pin,setPin]=useState(-1);
  const [loading,setLoading]=useState(true);
  const [failed,setFailed]=useState(false);
  const [part,setPart]=useState("");
  const [zoom,setZoom]=useState(1);
  const magnification=useRef(1);
  magnification.current=zoom;

  const [catalog,setCatalog]=useState<string[][]>([]);
  const [isolated,setIsolated]=useState(false);
  const isolate=useRef(false);
  isolate.current=isolated;
  const [corner,setCorner]=useState(1);
  useEffect(()=>setZoom(1),[pin,part,corner]);
  const wheel=useRef(1);
  wheel.current=corner;
  const pinned=useRef(-1);
  pinned.current=pin;
  const [reconstructed,setReconstructed]=useState(new Set<string>());
  const [spread,setSpread]=useState(85);
  const [exporting,setExporting]=useState(false);
  const [exportError,setExportError]=useState(false);
  const save=useRef(()=>{});
  const selection=useRef("");
  selection.current=part;
  const amount=useRef(.85);
  amount.current=spread/100;
  const active=pin===-1?hover:pin;
  const target=useRef(active);
  target.current=active;
  const reset=useRef(()=>{});
  useEffect(()=>{
    const panel=host.current!;
    let renderer:T.WebGLRenderer;
    try {renderer=new T.WebGLRenderer({antialias:true,alpha:true});}
    catch {setFailed(true);return;}
    const canvas=renderer.domElement;
    panel.appendChild(canvas);
    const maxTexture=renderer.capabilities.maxTextureSize;
    const anisotropy=renderer.capabilities.getMaxAnisotropy();
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.18;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFSoftShadowMap;
    const scene=new T.Scene();
    const generator=new T.PMREMGenerator(renderer);
    const room=new RoomEnvironment();
    const env=generator.fromScene(room,.035);
    scene.environment=env.texture;
    room.dispose();generator.dispose();
    const camera=new T.PerspectiveCamera(32,1,.002,80);
    const dolly=camera.clone();
    const aim=new T.Vector3();
    const crank=new T.Vector3(.82,.86,0);
    const startOffset=new T.Vector2();
    const controls=new OrbitControls(camera,canvas);
    canvas.style.touchAction="pan-y";
    const channel=panel.closest<HTMLElement>(".pit-channel");
    controls.enablePan=false;
    controls.enableDamping=true;
    controls.enableZoom=false;
    controls.dampingFactor=.085;
    controls.maxPolarAngle=Math.PI*.49;
    const root=new T.Group(),proxy=new T.Group();
    const moving:Layer[]=[];
    const origins=new Map<T.Group,T.Vector3>();
    const bounds=new T.Box3();
    const detailBounds=new T.Box3();
    const localBox=new T.Box3();
    const vertex=new T.Vector3();
    let disposed=false;
    scene.add(root);
    loadFerrari().then(car=>{
      if(disposed)return;
      car.root.traverse(item=>{
        if(!(item instanceof T.Mesh))return;
        const material=item.material as T.MeshStandardMaterial;
        for(const map of [material.map,material.normalMap,material.roughnessMap,material.metalnessMap]){
          if(!map)continue;
          map.anisotropy=anisotropy;
          map.minFilter=T.LinearMipmapLinearFilter;
          map.generateMipmaps=true;
          map.needsUpdate=true;
        }
        // Shared vertex arrays cover the entire car. Fit only this mesh's indexed vertices.
        const geo=item.geometry as T.BufferGeometry;
        const pos=geo.getAttribute("position");
        bounds.makeEmpty();
        for(const i of geo.index!.array)bounds.expandByPoint(vertex.fromBufferAttribute(pos,i));
        geo.boundingBox=bounds.clone();
        geo.boundingSphere=bounds.getBoundingSphere(new T.Sphere());
      });
      root.add(car.root);
      proxy.add(car.proxy);
      moving.push(...car.moving,...internals(root));
      for(const layer of moving)origins.set(layer.group,layer.group.position.clone());
      setReconstructed(new Set([
        ...moving.filter(layer=>layer.internal).map(layer=>layer.label),
        ...pieces.map(piece=>piece.mesh.name)
      ]));
      setCatalog(systems.map((_,id)=>{
        const labels=moving.filter(layer=>layer.id===id).map(layer=>layer.label);
        if(id===4)labels.push(...pieces.map(piece=>piece.mesh.name));
        return [...new Set(labels)].sort();
      }));
      setLoading(false);
    }).catch(error=>{console.error(error);if(!disposed)setFailed(true);});
    const {engine,pieces}=buildEngine();
    // Fit the reconstructed cam covers under the tapered F1-75 shell.
    // Keep a constant size even when the separation slider reverses.
    const engineSeat=new T.Vector3(.68,.235,0);
    const engineOut=new T.Vector3(.82,.75,0);
    engine.scale.setScalar(.8);
    root.add(engine);

    // One reversible clock per assembly, including a separate clock per corner.
    const phases=new Float64Array(systems.length+4);
    const clockFor=(id:number,corner:number)=>id===1?systems.length+corner:id;
    let overview=0;
    const stage=(phase:number,start:number,end:number)=>
      T.MathUtils.smoothstep(phase,start,end);
    function travelFor(layer:Layer,phase:number){
      if(layer.internal){
        // Leave the stack seated until the enclosing barrel or trim clears it.
        return layer.id===1?stage(phase,.34,1):stage(phase,.18,1);
      }
      if(layer.id===1){
        if(layer.label==="Centre lock")return stage(phase,0,.69);
        if(layer.label==="Outer wheel face")return stage(phase,.04,.75);
        if(layer.label==="Slick tyre")return stage(phase,.1,.8);
        return stage(phase,.17,.84);
      }
      if(layer.label==="Halo"||layer.label==="Intake and fairings")return stage(phase,0,.48);
      if(layer.label==="Body shell")return stage(phase,.06,.65);
      if(layer.id===2)return stage(phase,.28,1);
      return stage(phase,0,.78);
    }
    const focus=new T.Vector3();
    const direction=new T.Vector3();
    const centres=[
      [-2.36,.34,0],[-1.52,.38,1.4],[-.42,.94,0],[.38,.59,0],[.68,1.11,0],[2,.64,0]
    ];
    const home=new T.Vector3(-.22,.55,0);
    const speeds=[2.1,2.66,2.9,3.35,4.05,2.7];
    const orbitGoal=new T.Vector3();
    let autoOrbit=false;
    let previousView="";
    controls.addEventListener("start",()=>{autoOrbit=false;});
    const floor=new T.Mesh(new T.PlaneGeometry(40,40),new T.ShadowMaterial({opacity:.58}));
    floor.position.y=-.43;floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor);
    const key=new T.DirectionalLight(0xfff2e3,3);
    key.position.set(-3,7,3);key.castShadow=true;
    key.shadow.mapSize.set(2048,2048);
    key.shadow.bias=-.00015;
    key.shadow.normalBias=.001;
    scene.add(key);
    const rim=new T.DirectionalLight(0xb5dbff,3);
    rim.position.set(3,3,-4);scene.add(rim);
    const resetCamera=()=>{
      controls.target.set(-.34,.63,0);
      camera.position.set(-.56,.37,1).normalize().multiplyScalar(Math.max(7.5,14.8/camera.aspect)).add(controls.target);
      controls.update();
    };
    save.current=()=>{
      const oldSize=renderer.getSize(new T.Vector2());
      const oldRatio=renderer.getPixelRatio();
      const oldAspect=camera.aspect;
      const oldZoom=camera.zoom;
      setExporting(true);
      setExportError(false);
      try{
        renderer.setPixelRatio(1);
        renderer.setSize(3840,2160,false);
        camera.aspect=16/9;
        camera.zoom=oldZoom*Math.min(1,camera.aspect/oldAspect);
        camera.updateProjectionMatrix();
        scene.background=new T.Color(0x23272d);
        renderer.render(scene,camera);
        canvas.toBlob(blob=>{
          setExporting(false);
          if(!blob){setExportError(true);return;}
          const anchor=document.createElement("a");
          anchor.href=URL.createObjectURL(blob);
          anchor.download="APEX-assembly-4K.png";
          anchor.click();
          setTimeout(()=>URL.revokeObjectURL(anchor.href),10000);
        });
      }catch{
        setExportError(true);setExporting(false);
      }finally{
        scene.background=null;
        camera.aspect=oldAspect;
        camera.zoom=oldZoom;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(oldRatio);
        renderer.setSize(oldSize.x,oldSize.y,false);
      }
    };
    resetCamera();
    reset.current=resetCamera;
    const resize=new ResizeObserver(()=>{
      const {clientWidth:w,clientHeight:h}=canvas;
      if(!w||!h)return;
      const ratio=Math.min(Math.max(2,window.devicePixelRatio),Math.sqrt(8294400/(w*h)),maxTexture/Math.max(w,h));
      renderer.setPixelRatio(ratio);
      renderer.setSize(w,h,false);
      camera.aspect=panel.clientWidth/panel.clientHeight;
      camera.updateProjectionMatrix();
      const box=panel.getBoundingClientRect(),surface=canvas.getBoundingClientRect();
      startOffset.set(surface.left+w/2-box.left-box.width/2,surface.top+h/2-box.top-box.height/2);

    });
    resize.observe(panel);
    resize.observe(canvas);
    const ray=new T.Raycaster();
    function hit(e:PointerEvent){
      const rect=canvas.getBoundingClientRect();
      ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
      const pick=ray.intersectObject(proxy,true)[0];
      if(!pick)return -1;
      const {x,y,z}=pick.point;
      if(pick.object.userData.system===1){
        if(pinned.current<0)setCorner(pick.object.userData.corner);
        return 1;
      }
      if(x< -1.18)return 0;
      if(x>1.53)return 5;
      if(Math.abs(z)>.35&&y<.7)return 3;
      if(x>0&&x<1.55)return 4;
      if(x<=0&&y>.42)return 2;
      return pick.object.userData.system;
    }
    let down:T.Vector2|undefined;
    let pending:PointerEvent|undefined;
    let nextHover=-1,hoverSince=0;
    function queueHover(id:number){
      if(nextHover!==id){nextHover=id;hoverSince=performance.now();}
    }
    canvas.onpointerdown=e=>{
      pending=undefined;
      down=new T.Vector2(e.clientX,e.clientY);
    };
    canvas.onpointermove=e=>{
      if(!separation.current&&!down&&e.pointerType==="mouse"&&pinned.current===-1)pending=e;
    };
    canvas.onpointerleave=()=>{pending=undefined;queueHover(-1);};
    canvas.onpointercancel=()=>{down=undefined;};
    canvas.onpointerup=e=>{
      if(!separation.current&&down&&down.distanceTo(new T.Vector2(e.clientX,e.clientY))<6){
        if(pinned.current>=0){
          const rect=canvas.getBoundingClientRect();
          ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
          const candidates=moving.filter(l=>l.id===pinned.current&&l.group.visible&&(l.corner<0||l.corner===wheel.current)).map(l=>l.group);
          if(engine.visible&&pinned.current===4)candidates.push(engine);
          const picked=ray.intersectObjects(candidates,true)[0]?.object;
          const label=moving.find(l=>l.group===picked?.parent)?.label??picked?.name??"";
          if(label)setPart(label);
        }else{
          const id=hit(e);
          setPart("");setHover(-1);setPin(id);
          queueHover(-1);
        }
      }
      down=undefined;
    };

    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let visible=true;
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;});
    observer.observe(panel);
    let previous=0;
    let committed=-1;
    renderer.setAnimationLoop(now=>{
      if(!visible||channel?.style.visibility==="hidden")return;
      const journey=separation.current;
      const scroll=Math.min(1,journey/.53);
      const touring=journey>0;
      controls.enabled=!touring;
      if(touring){pending=undefined;queueHover(-1);}
      else if(pending){queueHover(hit(pending));pending=undefined;}
      if(committed!==nextHover&&now-hoverSince>(nextHover<0?150:65)){
        committed=nextHover;
        setHover(committed);
      }
      const dt=Math.min(.05,(now-previous)/1000);
      previous=now;
      const smooth=(value:number,dest:number,rate=6)=>reduced.matches?dest:T.MathUtils.damp(value,dest,rate,dt);
      const selected=touring?-1:pinned.current;
      const all=touring||target.current===-2;
      const zoomed=selected>=0;
      const selectedWheel=wheel.current;
      focus.copy(home);
      if(zoomed){
        focus.fromArray(centres[selected]);
        if(selected===1)focus.set(selectedWheel<2?-1.52:2.065,.39,(selectedWheel%2?1:-1)*1.92);
      }
      direction.copy(camera.position).sub(controls.target);
      const view=selected+":"+selectedWheel;
      if(view!==previousView){
        previousView=view;
        autoOrbit=true;
        if(selected===1){
          orbitGoal.set(selectedWheel<2?-1:1,.35,selectedWheel%2?.39:-.39);
        }else if(selected===4){
          orbitGoal.set(.38,.53,1);
        }else{
          orbitGoal.set(-.56,.37,1);
        }
        orbitGoal.normalize();
      }
      if(autoOrbit){
        const radius=direction.length();
        direction.normalize().lerp(orbitGoal,reduced.matches?1:1-Math.exp(-5*dt));
        if(direction.distanceTo(orbitGoal)<.001)autoOrbit=false;
        direction.setLength(radius);
      }
      if(all||(!zoomed&&target.current===4)||selected===4){
        focus.y+=.79*stage(phases[4],0,.65);
      }
      const label=zoomed?selection.current:"";
      detailBounds.makeEmpty();
      const desired=touring?scroll:zoomed?amount.current:1;
      for(let i=0;i<phases.length;i++){
        const isActive=all||i===clockFor(target.current,selectedWheel);
        const goal=isActive?desired:0;
        const step=T.MathUtils.clamp(goal-phases[i],-dt*1.38,dt*1.12);
        phases[i]=reduced.matches?goal:touring?smooth(phases[i],goal,18):phases[i]+step;
      }
      overview=smooth(overview,touring?scroll:all?1:0);
      const enginePhase=phases[4];
      const extraction=stage(enginePhase,.18,.68);
      const engineLift=stage(enginePhase,.57,1);
      engine.visible=moving.length>0&&(label
        ? selected===4&&pieces.some(piece=>piece.mesh.name===label)
        : !zoomed||!isolate.current||selected===4);
      if(engine.visible){
        engine.position.lerpVectors(engineSeat,engineOut,extraction);
        engine.position.y+=.1*engineLift;
        engine.updateMatrixWorld();
        let found=false;
        pieces.forEach(({mesh,origin:base,travel})=>{
          mesh.position.copy(base).addScaledVector(travel,engineLift/engine.scale.x);
          mesh.visible=!label||(!found&&mesh.name===label);
          if(label&&mesh.visible){
            found=true;
            detailBounds.expandByObject(mesh);
          }
        });
      }
      for(const layer of moving){
        const {group,offset,id,corner}=layer;
        const open=all||(target.current===id&&(id!==1||corner===selectedWheel));
        const phase=phases[clockFor(id,corner)];
        const travel=travelFor(layer,phase);
        group.position.copy(origins.get(group)!).addScaledVector(offset,travel);
        // Slide the caliper off the disc before the pads move along the axle.
        if(group.userData.lift)group.position.y+=group.userData.lift*stage(phase,.15,.34);
        // Lift the halo clear before raising the continuous body shell.
        if(layer.label==="Halo"){
          const clearance=3.02*stage(enginePhase,0,.46);
          group.position.y=Math.max(group.position.y,clearance);
        }
        const showLayer=label?open&&layer.label===label:!zoomed||!isolate.current||open;
        group.visible=showLayer;
        if(group.visible&&label){
          group.updateWorldMatrix(true,true);
          localBox.setFromObject(group);
          detailBounds.union(localBox);
        }
        if(zoomed&&isolate.current&&id===4&&selected===4&&!label)group.visible=false;
      }
      let distance=zoomed?Math.max(speeds[selected]*1.35,4.7/camera.aspect):Math.max(7.5,13.4/camera.aspect);
      if(selected===1)distance=Math.max(distance,6.6/camera.aspect);
      if(!zoomed)distance=Math.max(distance,9.1*stage(enginePhase,0,.58),overview*17/camera.aspect);
      if(label&&!detailBounds.isEmpty()){
        detailBounds.getCenter(focus);
        const extent=detailBounds.getSize(vertex).length();
        distance=Math.max(.045,extent*1.83/Math.min(1,camera.aspect));
      }
      floor.visible=!label;
      direction.setLength(smooth(direction.length(),distance,7));
      controls.target.lerp(focus,reduced.matches?1:1-Math.exp(-7*dt));
      camera.position.copy(controls.target).add(direction);
      camera.zoom=smooth(camera.zoom,(1.04-.18*overview)*(touring?1:magnification.current),10);
      camera.updateProjectionMatrix();
      controls.update();
      if(touring){
        // Orbit in world space. Match the inspection lens at entry, then move
        // through the gap between the raised intake and the crankcase.
        const centre=stage(journey,0,.22);
        const orbit=stage(journey,0,.83);
        const dive=stage(journey,.49,.91);
        const yaw=-.51+2.14*orbit;
        const elevation=.313+.19*orbit+.18*dive;
        const width=canvas.clientWidth,height=canvas.clientHeight;
        const start=Math.max(7.5,13.4/camera.aspect)*height/panel.clientHeight/1.04;
        const wide=Math.max(10.3,16.2*height/width);
        const radius=T.MathUtils.lerp(start,wide,centre)*Math.pow(.014,dive);
        aim.copy(home);
        aim.y+=.94*stage(journey,.03,.37);
        aim.lerp(crank,stage(journey,.43,.74));
        dolly.position.setFromSphericalCoords(radius,Math.PI/2-elevation,yaw).add(aim);
        dolly.lookAt(aim);
        dolly.setViewOffset(width,height,startOffset.x*(1-centre),startOffset.y*(1-centre),width,height);
        renderer.render(scene,dolly);
      }else renderer.render(scene,camera);
    });
    return ()=>{
      disposed=true;
      renderer.setAnimationLoop(null);resize.disconnect();observer.disconnect();controls.dispose();
      scene.traverse(o=>{if(o instanceof T.Mesh){o.geometry.dispose();o.material.dispose();}});
      env.dispose();key.shadow.dispose();renderer.dispose();canvas.remove();
    };
  },[separation]);
  return <div className="inspection">
    <div className="model-stage">
    <div ref={host} className="viewport">{loading&&!failed&&<p>Loading Ferrari F1-75…</p>}{failed&&<p>Unable to load the Ferrari. Check WebGL 2 support and reload.</p>}</div>
    <div className="lens-controls">
      {part&&<button onClick={()=>setPart("")}>← Assembly</button>}
      <button aria-label="Zoom out" onClick={()=>setZoom(v=>Math.max(.65,v/1.3))}>−</button>
      <button aria-label="Fit view" onClick={()=>setZoom(1)}>{Math.round(zoom*100)}%</button>
      <button aria-label="Zoom in" onClick={()=>setZoom(v=>Math.min(5,v*1.3))}>+</button>
    </div>
    </div>
    <div className="inspector">
      {pin>=0 && <div className="engine-controls">
        <button onClick={()=>{setHover(-1);setPin(-1);setPart("");setIsolated(false);}}>← Whole car</button>
        {pin===1&&<label>Wheel position
          <select value={corner} onChange={e=>{setCorner(Number(e.target.value));setPart("");}}>
            {["Front right","Front left","Rear right","Rear left"].map((name,index)=><option key={name} value={index}>{name}</option>)}
          </select>
        </label>}
        <button aria-pressed={isolated} onClick={()=>{setPart("");setIsolated(!isolated);}}>
          {isolated?"Show whole car":"Isolate assembly"}
        </button>
        <label>Inspect a component
          <select value={part}  onChange={e=>setPart(e.target.value)}>
            <option value="">All components</option>
            {catalog[pin]?.map(name=><option key={name} value={name}>{name}{reconstructed.has(name)?" · reconstruction":""}</option>)}
          </select>
        </label>
        <small aria-live="polite">{part
          ? reconstructed.has(part) ? "Illustrative reconstruction" : "Ferrari F1-75 mesh"
          : catalog[pin]?.some(name=>reconstructed.has(name)) ? "Includes reconstructed internals" : "Ferrari F1-75 mesh"}</small>
        <label>Separation · {spread}%
          <input type="range" min="0" max="100" value={spread}  onChange={e=>{setPart("");setSpread(Number(e.target.value));}}/>
        </label>
      </div>}
      <div><small>{pin===-1?"Interactive assembly":"Pinned view"}</small>
      <h2>{systems[active]?.[0]??(active===-2?"Exploded view":"Explore the car")}</h2>
      <p>{systems[active]?.[1]??"Hover to open a section. Click to pin it, then drag to orbit."}</p></div>
      <div className="systems" hidden={pin>=0}>{systems.map(([title],i)=><button key={title} aria-pressed={active===i} onMouseEnter={()=>{setHover(i);}} onMouseLeave={()=>setHover(-1)} onClick={()=>{setHover(-1);setPart("");setPin(i);}}>{title}</button>)}</div>
      <div className="model-actions"><button onClick={()=>{setHover(-1);setPart("");setPin(pin===-2?-1:-2);}}>{pin===-2?"Assemble":"Explode all"}</button>
      <button onClick={()=>{setHover(-1);setPin(-1);setZoom(1);reset.current();setPart("");setSpread(85);setIsolated(false);}}>Reset view</button></div>
      <button className="export-render" disabled={exporting} onClick={()=>save.current()}>{exporting?"Rendering…":"Save 4K PNG ↓"}</button>
      {exportError&&<p>4K export unavailable on this device.</p>}
    </div>
  </div>;
}



