import { useEffect, useState } from "react";

type Forecast = { race?: string; start?: string; message: string; picks?: {name: string; grid: number}[] };

export function UpcomingRace() {
  const [data, setData] = useState<Forecast>({message: "Checking the race calendar…"});
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/upcoming", {signal: controller.signal});
        if (!response.ok) throw new Error();
        setData(await response.json());
      } catch {
        if (!controller.signal.aborted) setData({message: "Forecast service unavailable."});
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 300000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  return <section className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6" aria-label="Upcoming race forecast">
    <div className="panel-surface p-6"><h2 className="font-display text-3xl text-white">Next race forecast{data.race && " · " + data.race}</h2>
    {data.start && <time dateTime={data.start}>{new Date(data.start).toLocaleString()}</time>}
    <p className="mt-2">{data.message}</p>
    {data.picks && <ol className="mt-4">{data.picks.map((p,i) => <li key={p.grid}>P{i+1} · {p.name} · starts P{p.grid}</li>)}</ol>}
    </div></section>;
}
