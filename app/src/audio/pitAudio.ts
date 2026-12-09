import { Howl, Howler } from "howler";

/**
 * Generates a compact PCM WAV data URI in memory so Howler.js works reliably
 * without external audio asset downloads.
 */
function buildToneDataUri(
  freqHz: number,
  durationSec: number,
  waveform: "sine" | "triangle" | "square" = "sine",
  gain = 0.25,
  freqEndHz?: number
): string {
  const sampleRate = 22050;
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let phase = 0;
  const endFreq = freqEndHz ?? freqHz;

  for (let i = 0; i < numSamples; i++) {
    const t = i / numSamples;
    const curFreq = freqHz + (endFreq - freqHz) * t;
    phase += (2 * Math.PI * curFreq) / sampleRate;

    let sample = 0;
    if (waveform === "sine") {
      sample = Math.sin(phase);
    } else if (waveform === "triangle") {
      sample = (2 / Math.PI) * Math.asin(Math.sin(phase));
    } else {
      sample = Math.sin(phase) >= 0 ? 1 : -1;
    }

    // Smooth attack & exponential decay envelope to eliminate clicks
    const attack = Math.min(1, i / (sampleRate * 0.008));
    const decay = Math.pow(1 - t, 1.8);
    const val = Math.max(-1, Math.min(1, sample * gain * attack * decay));
    view.setInt16(44 + i * 2, val * 32767, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

class PitAudioEngine {
  private tickHowl: Howl | null = null;
  private radioHowl: Howl | null = null;
  private apexHowl: Howl | null = null;
  private pitHowl: Howl | null = null;
  private warnHowl: Howl | null = null;
  private muted = false;

  private ensureInit() {
    if (this.tickHowl) return;
    this.tickHowl = new Howl({ src: [buildToneDataUri(1080, 0.045, "triangle", 0.14)], volume: 0.45 });
    this.radioHowl = new Howl({ src: [buildToneDataUri(880, 0.11, "sine", 0.22, 1320)], volume: 0.5 });
    this.apexHowl = new Howl({ src: [buildToneDataUri(740, 0.09, "triangle", 0.22, 1180)], volume: 0.5 });
    this.pitHowl = new Howl({ src: [buildToneDataUri(520, 0.18, "square", 0.16, 980)], volume: 0.45 });
    this.warnHowl = new Howl({ src: [buildToneDataUri(240, 0.16, "square", 0.18, 150)], volume: 0.45 });
    Howler.mute(this.muted);
  }

  setMuted(nextMuted: boolean) {
    this.muted = nextMuted;
    Howler.mute(nextMuted);
  }

  isMuted(): boolean {
    return this.muted;
  }

  playTick() {
    if (this.muted) return;
    this.ensureInit();
    this.tickHowl?.play();
  }

  playRadioChime() {
    if (this.muted) return;
    this.ensureInit();
    this.radioHowl?.play();
  }

  playApex() {
    if (this.muted) return;
    this.ensureInit();
    this.apexHowl?.play();
  }

  playPitStop() {
    if (this.muted) return;
    this.ensureInit();
    this.pitHowl?.play();
  }

  playWarning() {
    if (this.muted) return;
    this.ensureInit();
    this.warnHowl?.play();
  }
}

export const pitAudio = new PitAudioEngine();

