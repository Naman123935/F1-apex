// Mechanical engine noise. The pulse rate follows engine RPM and drops on upshifts.
export function engineSound(){
  const context=new AudioContext();
  const gain=context.createGain(),filter=context.createBiquadFilter();
  filter.type="lowpass";filter.frequency.value=1200;
  gain.gain.value=0;filter.connect(gain);gain.connect(context.destination);
  const sources=[1,.333,1.998].map(()=>{
    const source=context.createOscillator();source.type="sawtooth";
    source.connect(filter);source.start();return source;
  });
  return {
    update(rpm:number,gas:boolean,enabled:boolean){
      const now=context.currentTime;
      const hz=rpm/20;
      sources.forEach((s,i)=>s.frequency.setTargetAtTime(hz*[1,.333,1.998][i],now,.045));
      gain.gain.setTargetAtTime(enabled?(gas?.029:.012):0,now,.045);
      filter.frequency.setTargetAtTime(gas?1750:720,now,.08);
    },
    close(){void context.close()}
  };
}
