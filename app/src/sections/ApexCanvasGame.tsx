import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Wrench } from "lucide-react";
import { pitAudio } from "../audio/pitAudio";
import type { ViewMode } from "../components/Navbar";

type Compound = "SOFT" | "MEDIUM" | "HARD";

interface GameObject {
  id: number;
  kind: "apex" | "traffic" | "drs";
  lane: number; // -1 .. 1 continuous horizontal track coordinate
  y: number;
  collected?: boolean;
}

const COMPOUND_SPEC: Record<Compound, { grip: number; wearPerSec: number; color: string; maxSpeed: number }> = {
  SOFT: { grip: 1.25, wearPerSec: 4.8, color: "#E10600", maxSpeed: 332 },
  MEDIUM: { grip: 1.05, wearPerSec: 3.1, color: "#F5A623", maxSpeed: 324 },
  HARD: { grip: 0.92, wearPerSec: 1.9, color: "#E5E7EB", maxSpeed: 318 },
};

export function ApexCanvasGame({ mode }: { mode: ViewMode }) {
  const isFan = mode === "fan";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});

  const [running, setRunning] = useState(false);
  const [compound, setCompound] = useState<Compound>("SOFT");
  const [hud, setHud] = useState({
    lap: 1,
    score: 0,
    speedKph: 295,
    tyreHealth: 100,
    pitWindowOpen: false,
    message: "Press START or Arrow Keys to drive. Hit cyan Apexes, dodge red traffic, press SPACE in Pit Window!",
  });

  const stateRef = useRef({
    carX: 0, // -1 .. 1
    speed: 295,
    tyreHealth: 100,
    compound: "SOFT" as Compound,
    distance: 0,
    lap: 1,
    score: 0,
    drsTimer: 0,
    pitCooldown: 0,
    objects: [] as GameObject[],
    nextId: 1,
    spawnTimer: 0,
    roadOffset: 0,
    msg: "Use Arrow Keys / WASD to steer. Hit Apex markers, avoid traffic, press SPACE in Pit Window.",
  });

  const resetGame = useCallback(() => {
    stateRef.current = {
      carX: 0,
      speed: 295,
      tyreHealth: 100,
      compound: "SOFT",
      distance: 0,
      lap: 1,
      score: 0,
      drsTimer: 0,
      pitCooldown: 0,
      objects: [],
      nextId: 1,
      spawnTimer: 0,
      roadOffset: 0,
      msg: "Lights out! Hit cyan Apex zones and watch your tyre wear.",
    };
    setCompound("SOFT");
    setHud({
      lap: 1,
      score: 0,
      speedKph: 295,
      tyreHealth: 100,
      pitWindowOpen: false,
      message: "Lights out! Hit cyan Apex zones and watch your tyre wear.",
    });
  }, []);

  const triggerPitStop = useCallback((nextComp?: Compound) => {
    const st = stateRef.current;
    if (st.pitCooldown > 0) return;
    const target: Compound = nextComp ?? (st.compound === "SOFT" ? "MEDIUM" : st.compound === "MEDIUM" ? "HARD" : "SOFT");
    const inWindow = st.tyreHealth <= 55;
    st.compound = target;
    st.tyreHealth = 100;
    st.pitCooldown = 2.0;
    st.speed = 240;
    if (inWindow) {
      st.score += 350;
      st.msg = `BOX BOX! 2.3s stop onto ${target} inside optimal window (+350 pts)`;
      pitAudio.playPitStop();
    } else {
      st.score = Math.max(0, st.score - 50);
      st.msg = `Early pit onto ${target} outside window (-50 pts pit loss)`;
      pitAudio.playTick();
    }
    setCompound(target);
  }, []);

  // Keyboard listeners
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== "INPUT" && activeTag !== "SELECT") {
          if (running) e.preventDefault();
        }
      }
      keysRef.current[e.key.toLowerCase()] = true;
      if (e.key === " " && running) {
        triggerPitStop();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      keysRef.current[e.key.toLowerCase()] = false;
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [running, triggerPitStop]);

  // DPR-scaled 60fps Canvas Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(300, Math.floor(rect.width * dpr));
      canvas.height = Math.max(240, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let rafId = 0;
    let lastTs = performance.now();
    let hudAccumulator = 0;

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const w = canvas.getBoundingClientRect().width;
      const h = canvas.getBoundingClientRect().height;
      const st = stateRef.current;
      const spec = COMPOUND_SPEC[st.compound];

      if (running) {
        const keys = keysRef.current;
        const steerInput =
          (keys["arrowright"] || keys["d"] ? 1 : 0) - (keys["arrowleft"] || keys["a"] ? 1 : 0);
        const throttleInput =
          (keys["arrowup"] || keys["w"] ? 1 : 0) - (keys["arrowdown"] || keys["s"] ? 1 : 0);

        const wearFactor = 0.45 + 0.55 * (st.tyreHealth / 100);
        st.carX = Math.max(-0.88, Math.min(0.88, st.carX + steerInput * 1.45 * spec.grip * wearFactor * dt));

        const targetMax = spec.maxSpeed * (0.78 + 0.22 * (st.tyreHealth / 100)) + (st.drsTimer > 0 ? 22 : 0);
        if (throttleInput > 0) {
          st.speed = Math.min(targetMax, st.speed + 70 * dt);
        } else if (throttleInput < 0) {
          st.speed = Math.max(180, st.speed - 140 * dt);
        } else {
          st.speed += (targetMax * 0.9 - st.speed) * 1.5 * dt;
        }

        st.drsTimer = Math.max(0, st.drsTimer - dt);
        st.pitCooldown = Math.max(0, st.pitCooldown - dt);
        st.tyreHealth = Math.max(0, st.tyreHealth - spec.wearPerSec * dt);
        if (st.tyreHealth <= 0) {
          st.speed = Math.min(st.speed, 195);
          st.msg = "TYRE CLIFF! Press SPACE or click PIT NOW to change tyres!";
        }

        const scrollSpeedPx = (st.speed / 300) * 280;
        st.roadOffset = (st.roadOffset + scrollSpeedPx * dt) % 48;
        st.distance += st.speed * dt * 0.04;
        const newLap = Math.floor(st.distance / 100) + 1;
        if (newLap > st.lap) {
          st.lap = newLap;
          st.score += 100;
        }

        // Spawn apexes, DRS pads, and dirty-air traffic
        st.spawnTimer += dt;
        if (st.spawnTimer >= 0.72) {
          st.spawnTimer = 0;
          const r = Math.random();
          const kind: GameObject["kind"] = r < 0.44 ? "apex" : r < 0.62 ? "drs" : "traffic";
          const lane = (Math.random() * 1.5) - 0.75;
          st.objects.push({ id: st.nextId++, kind, lane, y: -30 });
        }

        const carScreenX = w * 0.5 + st.carX * (w * 0.34);
        const carScreenY = h - 56;

        for (const obj of st.objects) {
          obj.y += (obj.kind === "traffic" ? scrollSpeedPx * 0.72 : scrollSpeedPx) * dt;
          if (!obj.collected) {
            const objX = w * 0.5 + obj.lane * (w * 0.34);
            const dx = Math.abs(objX - carScreenX);
            const dy = Math.abs(obj.y - carScreenY);
            if (dx < 26 && dy < 26) {
              obj.collected = true;
              if (obj.kind === "apex") {
                st.score += 150;
                st.msg = "APEX CLIPPED (+150 pts)";
                pitAudio.playApex();
              } else if (obj.kind === "drs") {
                st.drsTimer = 2.2;
                st.score += 120;
                st.msg = "DRS ACTIVATED (+22 kph)";
                pitAudio.playRadioChime();
              } else if (obj.kind === "traffic") {
                st.speed = Math.max(190, st.speed - 65);
                st.tyreHealth = Math.max(0, st.tyreHealth - 8);
                st.score = Math.max(0, st.score - 80);
                st.msg = "DIRTY AIR CONTACT (-8% tyre, -80 pts)";
                pitAudio.playWarning();
              }
            }
          }
        }
        st.objects = st.objects.filter((o) => o.y < h + 40 && !o.collected);
      }

      // --- Render Circuit Track ---
      ctx.fillStyle = "#0B0C0E";
      ctx.fillRect(0, 0, w, h);

      const trackLeft = w * 0.14;
      const trackW = w * 0.72;
      ctx.fillStyle = "#16181E";
      ctx.fillRect(trackLeft, 0, trackW, h);

      // FIA red/white kerbs along both edges
      const kerbH = 24;
      for (let y = -kerbH + (st.roadOffset % (kerbH * 2)); y < h; y += kerbH * 2) {
        ctx.fillStyle = "#E10600";
        ctx.fillRect(trackLeft - 8, y, 8, kerbH);
        ctx.fillRect(trackLeft + trackW, y, 8, kerbH);
        ctx.fillStyle = "#E5E7EB";
        ctx.fillRect(trackLeft - 8, y + kerbH, 8, kerbH);
        ctx.fillRect(trackLeft + trackW, y + kerbH, 8, kerbH);
      }

      // Dashed racing center line
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 2;
      ctx.setLineDash([20, 28]);
      ctx.lineDashOffset = -st.roadOffset;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 0);
      ctx.lineTo(w * 0.5, h);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw Objects
      for (const obj of st.objects) {
        const ox = w * 0.5 + obj.lane * (w * 0.34);
        if (obj.kind === "apex") {
          ctx.fillStyle = "rgba(0, 210, 190, 0.22)";
          ctx.strokeStyle = "#00D2BE";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ox, obj.y, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (obj.kind === "drs") {
          ctx.fillStyle = "rgba(245, 166, 35, 0.22)";
          ctx.strokeStyle = "#F5A623";
          ctx.lineWidth = 2;
          ctx.fillRect(ox - 16, obj.y - 7, 32, 14);
          ctx.strokeRect(ox - 16, obj.y - 7, 32, 14);
        } else {
          // Backmarker traffic car
          ctx.fillStyle = "#E10600";
          ctx.fillRect(ox - 10, obj.y - 17, 20, 34);
          ctx.fillStyle = "#0B0C0E";
          ctx.fillRect(ox - 5, obj.y - 6, 10, 12);
        }
      }

      // Draw Player F1 Car
      const cx = w * 0.5 + st.carX * (w * 0.34);
      const cy = h - 56;
      // Front wing
      ctx.fillStyle = spec.color;
      ctx.fillRect(cx - 16, cy - 22, 32, 6);
      // Chassis
      ctx.fillStyle = "#F3F4F6";
      ctx.fillRect(cx - 8, cy - 18, 16, 34);
      // Rear wing
      ctx.fillStyle = "#E10600";
      ctx.fillRect(cx - 13, cy + 14, 26, 6);
      // Tyres (4 corners)
      ctx.fillStyle = "#0B0C0E";
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = 2;
      for (const [wx, wy] of [[-14, -13], [8, -13], [-14, 4], [8, 4]]) {
        ctx.fillRect(cx + wx, cy + wy, 6, 10);
        ctx.strokeRect(cx + wx, cy + wy, 6, 10);
      }

      hudAccumulator += dt;
      if (hudAccumulator >= 0.08) {
        hudAccumulator = 0;
        setHud({
          lap: st.lap,
          score: st.score,
          speedKph: Math.round(st.speed),
          tyreHealth: Math.round(st.tyreHealth),
          pitWindowOpen: st.tyreHealth <= 55,
          message: st.msg,
        });
      }

      if (running) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [running]);

  return (
    <section id="apex-sim" className="reveal-section mx-auto max-w-[1440px] px-4 py-16 sm:px-6 border-b border-white/10">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <div className="text-xs font-mono-num uppercase tracking-[0.2em] text-[#E10600]">
            {isFan
              ? "04 // Interactive Undercut & Pit Mini-Game"
              : "04 // Interactive Pit-Wall Track Sim (HTML5 Canvas + Howler.js)"}
          </div>
          <h2 className="mt-1 font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight text-white">
            Apex &amp; Pit-Window Run
          </h2>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              pitAudio.playTick();
              setRunning((r) => !r);
            }}
            className="inline-flex items-center gap-1.5 bg-[#E10600] hover:bg-[#c50500] text-white font-mono-num text-xs uppercase px-4 py-2 cursor-pointer"
          >
            {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {running ? "Pause" : "Start Run"}
          </button>
          <button
            type="button"
            onClick={() => triggerPitStop()}
            className={`inline-flex items-center gap-1.5 border font-mono-num text-xs uppercase px-4 py-2 cursor-pointer ${
              hud.pitWindowOpen
                ? "border-[#00D2BE] bg-[#00D2BE]/20 text-[#00D2BE]"
                : "border-white/15 bg-[#13151A] text-white"
            }`}
          >
            <Wrench className="h-3.5 w-3.5" /> Pit Now (Space)
          </button>
          <button
            type="button"
            onClick={() => {
              setRunning(false);
              resetGame();
            }}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#13151A] hover:bg-white/10 text-[#A1A8B3] font-mono-num text-xs uppercase px-3 py-2 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 min-w-0 panel-surface p-3 isolated-widget">
          <canvas
            ref={canvasRef}
            className="w-full h-[340px] sm:h-[380px] block bg-[#0B0C0E]"
            aria-label="F1 Apex driving and pit stop mini-game"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-mono-num">
            <span className="text-[#00D2BE]">{hud.message}</span>
            <span className="text-[#8E95A2]">Controls: Arrow Keys / WASD + Space to Pit</span>
          </div>
        </div>

        {/* Live Telemetry HUD */}
        <div className="lg:col-span-4 min-w-0 panel-surface p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="text-[10px] font-mono-num uppercase tracking-widest text-[#8E95A2]">
              Live Car Telemetry
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 font-mono-num">
              <div className="bg-[#1A1D24] p-3 border border-white/5">
                <div className="text-[10px] text-[#8E95A2]">SCORE</div>
                <div className="text-2xl font-bold text-white">{hud.score}</div>
              </div>
              <div className="bg-[#1A1D24] p-3 border border-white/5">
                <div className="text-[10px] text-[#8E95A2]">SPEED</div>
                <div className="text-2xl font-bold text-[#00D2BE]">{hud.speedKph} kph</div>
              </div>
              <div className="bg-[#1A1D24] p-3 border border-white/5">
                <div className="text-[10px] text-[#8E95A2]">LAP</div>
                <div className="text-xl font-bold text-white">L{String(hud.lap).padStart(2, "0")}</div>
              </div>
              <div className="bg-[#1A1D24] p-3 border border-white/5">
                <div className="text-[10px] text-[#8E95A2]">COMPOUND</div>
                <div className="text-xl font-bold" style={{ color: COMPOUND_SPEC[compound].color }}>
                  {compound}
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex justify-between text-xs font-mono-num mb-1.5">
                <span className="text-[#8E95A2]">TYRE LIFE</span>
                <span className={hud.tyreHealth <= 35 ? "text-[#E10600] font-bold" : "text-white"}>
                  {hud.tyreHealth}% {hud.pitWindowOpen ? "// PIT WINDOW OPEN" : ""}
                </span>
              </div>
              <div className="h-2 w-full bg-[#1E222B]">
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${hud.tyreHealth}%`,
                    backgroundColor: hud.tyreHealth <= 30 ? "#E10600" : hud.tyreHealth <= 55 ? "#F5A623" : "#00D2BE",
                  }}
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-white/10">
            <div className="text-[10px] font-mono-num uppercase text-[#8E95A2] mb-2">
              Quick Compound Pit Switch
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["SOFT", "MEDIUM", "HARD"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => triggerPitStop(c)}
                  className="border border-white/15 bg-[#1A1D24] hover:border-white/40 py-2 font-mono-num text-xs font-bold cursor-pointer"
                  style={{ color: COMPOUND_SPEC[c].color }}
                >
                  PIT &rarr; {c[0]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

