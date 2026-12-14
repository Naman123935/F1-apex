// Transitional artwork is drawn only while crossing between sections.
// Normalized progress drives every element, including reverse playback.
export const unit=(v:number)=>Math.min(1,Math.max(0,v));
export const ease=(v:number)=>v*v*(3-2*v);
const ramp=(t:number,a:number,b:number)=>ease(unit((t-a)/(b-a)));
const tau=2*Math.PI;
const red="#ff4b34", mint="#70ffda",blue="#58c8ff",gold="#ffc256";
type C=CanvasRenderingContext2D;

function backdrop(c:C,w:number,h:number){
  const bg=c.createRadialGradient(0,0,0,0,0,Math.max(w,h)*.64);
  bg.addColorStop(0,"#332021");
  bg.addColorStop(.56,"#0d1118");bg.addColorStop(1,"#030406");
  c.fillStyle=bg;c.fillRect(-w/2,-h/2,w,h);
}

// Shared endpoints in panel percentages keep the graphic locked to the cut.
export function racingEdge(scene:number,t:number){
  const p=ease(t);
  const tilt=(scene===2?7:15)*4*p*(1-p);
  return {a:100*(1-p)+tilt,b:100*(1-p)-tilt};
}

function racingCut(c:C,w:number,h:number,t:number,scene:number){
  const {a,b}=racingEdge(scene,t);
  const finish=scene===2;
  const span=finish?w:h, travel=finish?h:w;
  const size=Math.max(6,Math.min(14,span/100));
  const pulse=Math.sin(Math.PI*t)**2;
  // Draw in local coordinates along the seam, with positive y trailing it.
  if(!finish)c.transform(0,1,1,0,0,0);
  c.translate(0,travel*((a+b)/200-.5));
  c.transform(1,(b-a)*travel/(100*span),0,1,0,0);
  const x=-span/2;
  const glow=c.createLinearGradient(0,-size*5,0,size*11);
  glow.addColorStop(0,"transparent");
  glow.addColorStop(.31,finish?"#ffac3266":"#ff2c16aa");
  glow.addColorStop(1,"transparent");
  c.fillStyle=glow;c.fillRect(x,-size*5,span,size*16);
  if(finish){
    c.fillStyle="#131317";c.fillRect(x,0,span,size*3);
    c.fillStyle="#ffe5ac";
    for(let row=0;row<3;row++){
      const shift=(row%2-2+(t*12)%2)*size;
      for(let j=x+shift;j<span/2;j+=2*size)c.fillRect(j,row*size,size,size);
    }
    c.fillStyle=gold;c.fillRect(x,3*size,span,2);
    // A narrow glint runs across the finish stripe.
    const center=span*(t*1.6-.8);
    const shine=c.createLinearGradient(center-span*.19,0,center+span*.19,0);
    shine.addColorStop(0,"#ffdc8000");shine.addColorStop(.5,"#fff4ceee");shine.addColorStop(1,"#ffdc8000");
    c.fillStyle=shine;c.fillRect(x,0,span,size*3);
  }else{
    c.fillStyle="#f52c18";c.fillRect(x,0,span,size*(1+2*pulse));
    c.fillStyle=red;c.fillRect(x,size*4,span,2);
    for(let i=0;i<36;i++){
      const lane=x+span*((i*.618)%1);
      const length=size*(2+((i*17)%13))*pulse;
      const streak=c.createLinearGradient(0,0,0,length);
      streak.addColorStop(0,i%4?"#ff3925":"#fff3db");streak.addColorStop(1,"#ff250000");
      c.fillStyle=streak;c.fillRect(lane,0,i%4?2:4,length);
    }
  }
  c.fillStyle="#fff6df";c.fillRect(x,-1,span,2);
}

function split(c:C,w:number,h:number,t:number){
  c.rotate(-.22);
  for(let j=0;j<3;j++){
    const color=[red,mint,gold][j],dy=(j-1)*h*(.14+.05*Math.cos(t*tau));
    c.save();c.translate(0,dy);c.strokeStyle=color;c.shadowColor=color;c.shadowBlur=16;
    c.lineWidth=Math.max(3,h*.009);c.lineCap="round";
    c.beginPath();
    for(let k=0;k<=140;k++){
      const x=(t*3.35-1.16-j*.06-k*.007)*w;
      const y=Math.sin(6*x/w)*h*.11;
      c.lineTo(x,y);
    }
    c.stroke();c.shadowBlur=0;
    const x=(t*3.35-1.16-j*.06)*w;
    c.fillStyle=color;c.font="italic 800 "+Math.min(w*.09,h*.108)+"px 'Barlow Condensed', sans-serif";
    c.fillText("S"+(j+1),x+12,h*.11*Math.sin(6*x/w));
    c.restore();
  }
}

function analysis(c:C,w:number,h:number,t:number){
  const merge=ramp(t,.08,.63);
  for(let band=0;band<3;band++){
    const color=[blue,mint,red][band];
    c.fillStyle=color;c.strokeStyle=color;c.lineWidth=2;
    c.beginPath();
    for(let i=0;i<96;i++){
      const f=i/95;
      const x=(f-.5)*w*.85;
      const y=h*((band-1)*.14+Math.sin(f*12+band)*.048+(.5-f)*.25);
      const k=(1-merge)*h;
      const px=x+k*Math.sin(i*37+band+t*3);
      const py=y+k*Math.cos(i*19+band+t*3);
      c.fillRect(px,py,3,3);c.lineTo(px,py);
    }
    if(merge>.88)c.stroke();
  }
}

export function drawTransition(canvas:HTMLCanvasElement,scene:number,t:number){
  const c=canvas.getContext("2d");
  if(!c)return;
  const w=canvas.clientWidth,h=canvas.clientHeight;
  const dpr=Math.min(2,devicePixelRatio);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
  c.save();c.translate(w/2,h/2);
  c.globalAlpha=ramp(t,0,.29)*(1-ramp(t,.69,1));
  if(scene===2||scene===3)racingCut(c,w,h,t,scene);
  if(scene===5)backdrop(c,w,h);
  if(scene===4)split(c,w,h,t);

  if(scene===6)analysis(c,w,h,t);
  c.restore();
}
