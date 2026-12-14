import {flushSync} from "react-dom";
import { PitWall } from "./components/PitWall";
import { RaceStory } from "./sections/RaceStory";
import { UpcomingRace } from "./sections/UpcomingRace";
import { useCallback, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

import { pitAudio } from "./audio/pitAudio";
import { Navbar, type ViewMode } from "./components/Navbar";
import { ApexCanvasGame } from "./sections/ApexCanvasGame";
import { AuditSection } from "./sections/AuditSection";
import { GridShapSection } from "./sections/GridShapSection";
import { HeroSection } from "./sections/HeroSection";
import { SectorIntelSection } from "./sections/SectorIntelSection";
import { StrategyLabSection } from "./sections/StrategyLabSection";
import type {
  AuditSummaryResponse,
  DriverShapResponse,
  RaceMeta,
  RacePredictionResponse,
  SectorResponse,
  StrategyResponse,
} from "./types/telemetry";

gsap.registerPlugin(ScrollTrigger);

export function App() {
  const separation=useRef(0);
  const lenisRef = useRef<Lenis | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem("f1_apex_mode");
      return saved === "addict" ? "addict" : "fan";
    } catch {
      return "fan";
    }
  });

  const [apiStatus, setApiStatus] = useState<"live" | "loading" | "offline">("loading");
  const [muted, setMuted] = useState(false);
  const [activeSection, setActiveSection] = useState("hero");

  const [races, setRaces] = useState<RaceMeta[]>([]);
  const [selectedRaceId, setSelectedRaceId] = useState<number | null>(null);
  const [predictions, setPredictions] = useState<RacePredictionResponse | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<number | null>(null);
  const [driverShap, setDriverShap] = useState<DriverShapResponse | null>(null);
  const [loadingShap, setLoadingShap] = useState(false);

  // Pit Strategy state
  const [currentLap, setCurrentLap] = useState(22);
  const [currentCompound, setCurrentCompound] = useState("MEDIUM");
  const [currentAge, setCurrentAge] = useState(21);
  const [gapAheadS, setGapAheadS] = useState(5.0);
  const [trackTemp, setTrackTemp] = useState<number | null>(null);
  const [strategy, setStrategy] = useState<StrategyResponse | null>(null);
  const [loadingStrategy, setLoadingStrategy] = useState(false);

  // Sectors + Audit
  const [sectors, setSectors] = useState<SectorResponse | null>(null);
  const [sectorPair, setSectorPair] = useState<{ a: string; b: string }>({ a: "", b: "" });
  const [audit, setAudit] = useState<AuditSummaryResponse | null>(null);

  const selectedRace = races.find((r) => r.raceId === selectedRaceId) ?? null;

  const handleChangeMode = useCallback((nextMode: ViewMode) => {
    if (nextMode === mode) return;
    pitAudio.playTick();
    setMode(nextMode);
    try {
      localStorage.setItem("f1_apex_mode", nextMode);
    } catch {
      // ignore storage failure
    }
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!prefersReduced && mainRef.current) {
      gsap.killTweensOf(mainRef.current);
      gsap.fromTo(
        mainRef.current,
        { opacity: 0.25, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.42,
          ease: "power2.out",
          clearProps: "transform",
        }
      );
    }
  }, [mode]);

  // Initialize Lenis smooth scroll + top scroll progress bar
  useEffect(() => {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let lenis: Lenis | null = null;

    if (!prefersReduced) {
      lenis = new Lenis({
        duration: 1.12,
        wheelMultiplier: .76,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        allowNestedScroll: true,
      });
      lenisRef.current = lenis;

      lenis.on("scroll", ScrollTrigger.update);
      const tick = (time: number) => {
        lenis?.raf(time * 1000);
      };
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);

      const ctx = gsap.context(() => {
        if (progressRef.current) {
          gsap.to(progressRef.current, {
            scaleX: 1,
            ease: "none",
            scrollTrigger: {
              trigger: document.body,
              start: "top top",
              end: "bottom bottom",
              scrub: true,
            },
          });
        }
      });

      return () => {
        ctx.revert();
        gsap.ticker.remove(tick);
        lenis?.destroy();
        lenisRef.current = null;
      };
    }
    return undefined;
  }, []);

  // Load initial races + audit summary
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        setApiStatus("loading");
        const [racesRes, auditRes] = await Promise.all([
          fetch("/api/races?min_year=2022"),
          fetch("/api/audit/summary"),
        ]);
        if (!racesRes.ok || !auditRes.ok) throw new Error("API unavailable");
        const racesData: RaceMeta[] = await racesRes.json();
        const auditData: AuditSummaryResponse = await auditRes.json();
        if (cancelled) return;
        setRaces(racesData);
        setAudit(auditData);
        if (racesData.length > 0) {
          // Open on a weekend with both full lap histories and a circuit trace.
          const preferred = racesData.find(r=>r.year===2025&&r.circuitId===14&&r.hasSectors) ?? racesData.find((r) => r.hasSectors) ?? racesData[0];
          setSelectedRaceId(preferred.raceId);
          setCurrentLap(Math.max(5, Math.round(preferred.totalLaps * 0.38)));
        }
        setApiStatus("live");
      } catch {
        if (!cancelled) setApiStatus("offline");
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load predictions & sectors when selectedRaceId changes
  useEffect(() => {
    if (selectedRaceId === null) return;
    let cancelled = false;

    async function loadRaceData() {
      try {
        const [predRes, secRes] = await Promise.all([
          fetch(`/api/race/${selectedRaceId}/predictions`),
          fetch(`/api/sectors/${selectedRaceId}`),
        ]);
        if (!predRes.ok || !secRes.ok) return;
        const predJson: RacePredictionResponse = await predRes.json();
        const secJson: SectorResponse = await secRes.json();
        if (cancelled) return;
        setPredictions(predJson);
        setSelectedDriverId(predJson.grid[0]?.driverId ?? null);
        setSectors(secJson);
        setSectorPair({ a: secJson.headToHead.driverA, b: secJson.headToHead.driverB });
      } catch {
        // Keep current view if transient fetch fails
      }
    }
    loadRaceData();
    return () => {
      cancelled = true;
    };
  }, [selectedRaceId]);

  // Load TreeSHAP waterfall when selectedDriverId changes
  useEffect(() => {
    if (selectedRaceId === null || selectedDriverId === null) return;
    let cancelled = false;
    setLoadingShap(true);
    fetch(`/api/race/${selectedRaceId}/driver/${selectedDriverId}/shap`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: DriverShapResponse | null) => {
        if (!cancelled && data) setDriverShap(data);
      })
      .finally(() => {
        if (!cancelled) setLoadingShap(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRaceId, selectedDriverId]);

  // Debounced live strategy sweep
  useEffect(() => {
    if (!selectedRace) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setLoadingStrategy(true);
        const res = await fetch("/api/strategy/simulate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            circuit_id: selectedRace.circuitId,
            current_lap: Math.min(currentLap, Math.max(5, selectedRace.totalLaps - 3)),
            total_laps: selectedRace.totalLaps,
            current_compound: currentCompound,
            current_age: currentAge,
            current_stint: 1,
            gap_ahead_s: gapAheadS,
            track_temp_override: trackTemp,
          }),
        });
        if (!res.ok) return;
        const data: StrategyResponse = await res.json();
        if (!cancelled) setStrategy(data);
      } finally {
        if (!cancelled) setLoadingStrategy(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedRace, currentLap, currentCompound, currentAge, gapAheadS, trackTemp]);

  const handleSectorPairChange = useCallback(
    (a: string, b: string) => {
      if (selectedRaceId === null) return;
      pitAudio.playTick();
      setSectorPair({ a, b });
      fetch(`/api/sectors/${selectedRaceId}?driver_a=${encodeURIComponent(a)}&driver_b=${encodeURIComponent(b)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: SectorResponse | null) => {
          if (data) setSectors(data);
        });
    },
    [selectedRaceId]
  );

  const finishTransition=useCallback((top:number,immediate=false)=>{
    if(immediate)lenisRef.current?.resize();
    if(lenisRef.current)lenisRef.current.scrollTo(top,{
      duration:.95,easing:t=>t*t*(3-2*t),immediate
    });
    else window.scrollTo({top,behavior:"instant"});
  },[]);

  // Cancel any pending smooth scroll as soon as a lap begins.
  const lockDrive = useCallback(()=>{
    const root=document.documentElement;
    const previous=root.style.overflowY;
    const lenis=lenisRef.current;
    const channel=document.querySelector<HTMLElement>('[data-channel="apex-sim"]');
    const top=Number(channel?.dataset.destination??window.scrollY);
    channel?.setAttribute("data-driving","");
    lenis?.stop();
    root.style.overflowY="hidden";
    if(lenis)lenis.scrollTo(top,{immediate:true,force:true});
    else window.scrollTo({top,behavior:"instant"});
    channel?.dispatchEvent(new Event("apex:pin"));
    return ()=>{
      channel?.removeAttribute("data-driving");
      root.style.overflowY=previous;
      lenis?.start();
    };
  },[]);

  const scrollToSection = useCallback((sectionId: string) => {
    flushSync(()=>{window.dispatchEvent(new Event("apex:navigate"))});
    pitAudio.playTick();
    const el = document.querySelector<HTMLElement>(`[data-channel="${sectionId}"]`);
    if (!el) return;
    const targetTop = Number(el.dataset.destination ?? 0);
    if (lenisRef.current) {
      lenisRef.current.scrollTo(targetTop, { immediate: false });
    } else {
      window.scrollTo({ top: targetTop, behavior: "instant" });
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      pitAudio.setMuted(next);
      if (!next) pitAudio.playRadioChime();
      return next;
    });
  }, []);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#0B0C0E] pitwall-grid-bg text-[#F3F4F6]">
      {/* Scroll progress indicator on compositor */}
      <div
        ref={progressRef}
        className="fixed top-0 left-0 right-0 h-[2px] bg-[#E10600] z-[60] origin-left scale-x-0"
      />

      <Navbar
        races={races}
        selectedRaceId={selectedRaceId}
        onSelectRace={(rid) => {
          pitAudio.playRadioChime();
          setSelectedRaceId(rid);
          setTrackTemp(null);
          const nextRace = races.find((r) => r.raceId === rid);
          if (nextRace) {
            setCurrentLap(Math.max(5, Math.round(nextRace.totalLaps * 0.38)));
          }
        }}
        apiStatus={apiStatus}
        muted={muted}
        onToggleMute={handleToggleMute}
        onNavigate={scrollToSection}
        activeSection={activeSection}
        mode={mode}
        onChangeMode={handleChangeMode}
      />

      {apiStatus === "offline" && (
        <div className="mx-auto max-w-[1440px] px-4 pt-28 xl:pt-20 sm:px-6">
          <div className="border border-[#E10600] bg-[#E10600]/10 p-4 font-mono-num text-xs text-white">
            Backend API offline. Start FastAPI in the workspace root:{" "}
            <code className="bg-black/50 px-2 py-0.5">uvicorn src.api.server:app --port 8000</code>
          </div>
        </div>
      )}

      <main ref={mainRef}>
        <PitWall scrollToY={finishTransition} separation={separation} navigate={scrollToSection} onChange={setActiveSection}>
        <HeroSection separation={separation} />
        <section id="weekend">
          {selectedRace && <RaceStory key={selectedRace.raceId} race={selectedRace}
            active={activeSection==="weekend"}/>}
          <UpcomingRace />
        </section>

        <GridShapSection
          predictions={predictions}
          selectedDriverId={selectedDriverId}
          onSelectDriver={(did) => {
            pitAudio.playTick();
            setSelectedDriverId(did);
          }}
          driverShap={driverShap}
          loadingShap={loadingShap}
          mode={mode}
        />

        <StrategyLabSection
          totalLaps={selectedRace?.totalLaps ?? 57}
          currentLap={currentLap}
          currentCompound={currentCompound}
          currentAge={currentAge}
          gapAheadS={gapAheadS}
          trackTemp={trackTemp}
          onChangeLap={(v) => setCurrentLap(v)}
          onChangeCompound={(c) => {
            pitAudio.playTick();
            setCurrentCompound(c);
          }}
          onChangeAge={(v) => setCurrentAge(v)}
          onChangeTraffic={(g) => {
            pitAudio.playTick();
            setGapAheadS(g);
          }}
          onChangeTrackTemp={(t) => setTrackTemp(t)}
          strategy={strategy}
          loading={loadingStrategy}
          mode={mode}
        />

        <SectorIntelSection
          sectors={sectors}
          driverA={sectorPair.a}
          driverB={sectorPair.b}
          onChangePair={handleSectorPairChange}
          mode={mode}
        />

        <ApexCanvasGame predictions={predictions?.raceId===selectedRaceId?predictions:null} lockDrive={lockDrive} key={selectedRaceId} active={activeSection==="apex-sim"} race={selectedRace}
          strategy={strategy} currentAge={currentAge} currentCompound={currentCompound}
          muted={muted} sectors={sectors} />

        <AuditSection audit={audit} mode={mode} />
        </PitWall>
      </main>

      <footer className="border-t border-white/10 py-8 px-4 sm:px-6 mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-4 text-xs font-mono-num text-[#8E95A2]">
        <span>F1 APEX // Explainable Machine Learning Pit Wall</span>
        <span>
          {mode === "fan"
            ? "Simple Fan Edition • Powered by real 1950–2026 & OpenF1 race data"
            : "XGBoost + HistGBR + RandomForest + Ridge/Huber + Exact TreeSHAP + OpenF1"}
        </span>
      </footer>
    </div>
  );
}

export default App;
