import { Children, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createRaceTransitions } from "./raceTransitions";
import { drawTransition, racingEdge } from "./transitions";
import { links } from "./Navbar";
import "./pit-wall.css";

type Props = {
  children: ReactNode;
  separation: RefObject<number>;
  onChange: (id:string)=>void;
  scrollToY:(y:number,immediate?:boolean)=>void;
  navigate: (id:string)=>void;
};

const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const ease=(v:number)=>v*v*(3-2*v);
export function PitWall({children,separation,onChange,navigate,scrollToY}:Props){
  const rail=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const track=rail.current!;
    const stage=track.querySelector<HTMLElement>(".pit-stage")!;
    const art=track.querySelector<HTMLCanvasElement>(".transition-art")!;
    const nav=document.querySelector<HTMLElement>(".studio-nav")!;
    const panels=Array.from(stage.querySelectorAll<HTMLElement>(".pit-channel")).map(el=>({
      el, screen:el.querySelector<HTMLElement>(".pit-screen")!,
      feed:el.querySelector<HTMLElement>(".pit-feed")!,
      start:0,overflow:0,end:0
    }));
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    const cinema=track.querySelector<HTMLCanvasElement>(".race-film")!;
    let film:ReturnType<typeof createRaceTransitions>|undefined,unavailable=false;
    function prepare(){
      if(film||unavailable||reduced.matches)return;
      try{film=createRaceTransitions(cinema)}catch{unavailable=true}
    }
    const warm=window.setTimeout(prepare,1600);
    const readout=track.querySelector<HTMLElement>(".tour-status output")!;
    const inspector=track.querySelector<HTMLElement>(".inspector")!;
    const lens=track.querySelector<HTMLElement>(".lens-controls")!;
    let origin=0,transition=1,disassembly=1,active=-1;
    let lastY=window.scrollY;
    let forward=true;
    let settleTimer=0;
    const drive=panels.find(p=>p.el.dataset.channel==="apex-sim")!;
    const driving=()=>drive.el.hasAttribute("data-driving");
    function pinDrive(){
      window.clearTimeout(settleTimer);
      const top=origin+drive.start;
      if(Math.abs(window.scrollY-top)>1)window.scrollTo({top,behavior:"instant"});
      lastY=window.scrollY;
      paint();
    }
    function scroll(){
      // Keyboard focus can move even an overflow-hidden page programmatically.
      if(driving()){pinDrive();return}
      // Ignore rounding at the end of a wheel or keyboard scroll.
      if(Math.abs(window.scrollY-lastY)>2){
        forward=window.scrollY>lastY;
        lastY=window.scrollY;
      }
      paint();
      window.clearTimeout(settleTimer);
      if(reduced.matches)return;
      // Only finish a channel change. Inspection and reading remain freely scrubbable.
      settleTimer=window.setTimeout(()=>{
        const y=window.scrollY-origin;
        const next=panels.findIndex((panel,i)=>i>0&&y>panels[i-1].end+1&&y<panel.start-1);
        if(next<1||next===1&&y<panels[1].start-transition*.44)return;
        const top=forward?panels[next].start:panels[next-1].end;
        scrollToY(origin+top);
      },460);
    }
    function paint(){
      const y=driving()?drive.start:Math.max(0,window.scrollY-origin);
      const handoff=panels[1].start;
      const p=clamp((y-panels[0].overflow-6)/Math.max(1,handoff-panels[0].overflow-6));
      separation.current=reduced.matches?0:p;
      const touring=separation.current>0;
      if(panels[0].el.classList.contains("on-tour")!==touring){
        inspector.inert=lens.inert=touring;
        panels[0].el.classList.toggle("on-tour",touring);
      }
      const percentage=Math.round(clamp(p/.53)*100)+"%";
      const arrival=reduced.matches?1:ease(clamp((p-.838)/.162));
      panels[0].el.style.setProperty("--details",String(1-ease(clamp(p*6))));
      panels[0].el.style.setProperty("--hud",String(1-ease(clamp((p-.55)/.16))));
      const scene=reduced.matches?-1:panels.findIndex((panel,i)=>i>1&&y>panels[i-1].end&&y<panel.start);
      const cinematic=scene===5;
      const wipe=scene===2||scene===3;
      art.hidden=scene<0;
      cinema.hidden=!cinematic;
      const t=scene>0?clamp(1-(panels[scene].start-y)/transition):0;
      if(scene>0){
        drawTransition(art,scene,t);
        if(cinematic){
          prepare();
          cinema.style.opacity=String(ease(clamp(t/.26))*(1-ease(clamp((t-.68)/.32))));
          film?.draw(t);
          if(!film)cinema.hidden=true;
        }
      }
      if(readout.textContent!==percentage)readout.textContent=percentage;
      const {a,b}=racingEdge(scene,t);
      let current=0;
      panels.forEach(({el,feed,start,overflow,end},i)=>{
        const enter=i?clamp((start-y)/transition):0;
        const leave=i===panels.length-1?0:clamp((y-end)/transition);
        if(enter<=(i===1?.32:.5))current=i;
        const hidden=enter===1||leave===1;
        el.style.visibility=hidden?"hidden":"visible";
        if(hidden)return;
        // Clip both panels along one shared edge so transparent areas stay clear.
        const side=i===scene?100:0;
        el.style.clipPath=!wipe?"none":scene===2
          ? `polygon(0 ${a}%,100% ${b}%,100% ${side}%,0 ${side}%)`
          : `polygon(${a}% 0,${b}% 100%,${side}% 100%,${side}% 0)`;
        const arriving=i===1&&enter>0;
        const depth=ease(clamp((enter||leave)*1.84));
        el.style.opacity=String(wipe?1:reduced.matches?Number(Math.max(enter,leave)<.5)
          : i===0?1-ease(clamp((p-.81)/.09)):arriving?arrival:1-depth);
        const move=enter?-depth:depth;
        const poses=[
          "none",
          "scale("+(1+(1-arrival)*.75)+")",
          "none", "none",
          "translateX("+(-move*46)+"%) skewX("+(-move*9)+"deg)",
          "translateY("+(move*4)+"%) scale("+(1+move*.21)+")",
          "translateY("+(move*20)+"%) scale("+(1-move*.26)+")"
        ];
        el.style.transform=reduced.matches||!i||(!enter&&!leave)?"none":poses[enter?i:i+1];
        const offset=Math.min(overflow,Math.max(0,y-start));
        feed.style.transform="translateY("+(-offset*(i?1:1-ease(clamp(p*2))))+"px)"+(wipe?" scale("+(1+.055*Math.sin(Math.PI*t)**2)+")":"");
        el.style.setProperty("--read",String(overflow?offset/overflow:1));
      });
      if(current!==active){
        active=current;
        panels.forEach(({el},i)=>{el.inert=i!==active});
        onChange(links[active][0]);
      }
    }
    function measure(){
      const previousDrive=panels.find(p=>p.el.dataset.channel==="apex-sim")!;
      const atWheel=previousDrive===panels[active]&&Math.abs(window.scrollY-origin-previousDrive.start)<3;
      track.style.setProperty("--nav-height",nav.offsetHeight+"px");
      origin=track.getBoundingClientRect().top+window.scrollY-nav.offsetHeight;
      const h=stage.clientHeight;
      transition=reduced.matches?1:Math.max(590,h*1.04);
      disassembly=reduced.matches?1:Math.max(790,h*1.56);
      let start=0;
      // Allocate real document scroll distance to long feeds before changing channels.
      panels.forEach((panel,i)=>{
        panel.start=start;
        panel.el.dataset.destination=String(Math.round(origin+start));
        panel.el.style.setProperty("--stage-height",panel.screen.clientHeight+"px");
        panel.overflow=Math.max(0,panel.feed.offsetHeight-panel.screen.clientHeight);
        panel.end=start+panel.overflow+(i?h*.2:disassembly+h*.12);
        start=panel.end+transition;
      });
      track.style.height=Math.ceil(h+panels[panels.length-1].end)+"px";
      if(driving()){pinDrive();return}
      // Strategy results can arrive after a direct jump to Drive.
      if(atWheel&&Math.abs(window.scrollY-origin-previousDrive.start)>3){
        window.scrollTo({top:origin+previousDrive.start,behavior:"instant"});
        scrollToY(origin+previousDrive.start,true);
      }
      paint();
    }
    function alignSetup(){
      if(driving()||panels[active]!==drive)return;
      // Focusing a control in the sticky panel may scroll its parent a few
      // pixels into the previous transition. Cancel that pending handoff.
      window.clearTimeout(settleTimer);
      if(Math.abs(window.scrollY-origin-drive.start)>1)scrollToY(origin+drive.start,true);
    }
    function followFocus(event:FocusEvent){
      if(driving())return;
      const panel=panels[active];
      const node=event.target;
      if(!(node instanceof HTMLElement)||!panel?.feed.contains(node)||!node.matches(":focus-visible"))return;
      const box=node.getBoundingClientRect(), frame=panel.screen.getBoundingClientRect();
      if(box.top<frame.top||box.bottom>frame.bottom){
        const local=box.top-panel.feed.getBoundingClientRect().top;
        window.scrollTo(0,origin+panel.start+Math.min(panel.overflow,Math.max(0,local-40)));
      }
    }
    const observer=new ResizeObserver(measure);
    [stage,nav,...panels.flatMap(p=>[p.feed,p.screen])].forEach(el=>observer.observe(el));
    window.addEventListener("scroll",scroll,{passive:true});
    drive.el.addEventListener("click",alignSetup,true);
    drive.el.addEventListener("change",alignSetup,true);
    drive.el.addEventListener("apex:pin",pinDrive);
    stage.addEventListener("focusin",followFocus);
    reduced.addEventListener("change",measure);
    measure();
    return ()=>{
      window.clearTimeout(warm);film?.dispose();
      observer.disconnect();
      window.clearTimeout(settleTimer);
      window.removeEventListener("scroll",scroll);
      drive.el.removeEventListener("click",alignSetup,true);
      drive.el.removeEventListener("change",alignSetup,true);
      drive.el.removeEventListener("apex:pin",pinDrive);
      stage.removeEventListener("focusin",followFocus);
      reduced.removeEventListener("change",measure);
    };
  },[onChange,separation,scrollToY]);
  return <div className="pit-rail" ref={rail}>
    <div className="pit-stage">
      {Children.toArray(children).map((child,i)=>
        <div className="pit-channel" key={links[i][0]} data-channel={links[i][0]}>
          {i===0?<div className="pit-screen"><div className="pit-feed">{child}</div>
            <div className="tour-status">
              <span>F1-75 &nbsp; / &nbsp; <output aria-live="off">0%</output></span>
              <button onClick={()=>navigate("hero")}>↑ Inspect car</button>
              <button onClick={()=>navigate("weekend")}>Race replay ↓</button>
            </div>
          </div>:
          <div className="pit-screen"><div className="pit-feed">{child}</div></div>}
        </div>)}
      <canvas aria-hidden="true" hidden className="transition-art"/>
      <canvas aria-hidden="true" hidden className="transition-art race-film"/>
    </div>
  </div>;
}
