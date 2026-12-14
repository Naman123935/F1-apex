import { GarageModel } from "../components/GarageModel";
export function HeroSection({separation}:{separation:React.RefObject<number>}){
  return <section id="hero" className="garage">
    <div className="garage-head"><div><small>APEX / Engineering studio</small><span className="scroll-cue">↓ Scroll to disassemble</span><h1>Under the skin<span>.</span></h1></div><p>Ferrari F1-75 · 2022</p></div>
    <GarageModel separation={separation}/>
    <p className="model-credit"><a href="https://sketchfab.com/3d-models/ferrari-f1-75-06454e0f23a44fcdabcc7808aee6caf9">Ferrari F1-75 by Sketcher</a> · <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a> · Adapted for animated disassembly with reconstructed engine, cooling, gearbox and brake internals.</p>
  </section>;
}
