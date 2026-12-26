/**
 * Dźwięk gry w Web Audio. Z nagrań (`data/samples.json`, `public/sounds`, CC0): wystrzały, przeładowanie, głosy zombie, mlaśnięcia,
 * trafienia wg materiału, upadki brył, wybuchy, granatnik. Z syntezy: rykoszety, łuski, kroki; synteza zastępuje też nagranie, które się nie wczytało.
 * Każde zdarzenie w świecie ma pozycję: dźwięk dochodzi z opóźnieniem d/c, ciszej (1/r) i ciemniej (pochłanianie w powietrzu),
 * z kierunku (HRTF). Kontekst audio powstaje dopiero po geście gracza (wymóg przeglądarek); do tego czasu wszystko jest no-op,
 * więc e2e i wczytywanie bez kliknięcia działają bez dźwięku.
 */
import type { Ammo, Material } from "../core/types";
import {
  BAR_MODES, airCutoffHz, arrivalDelayS, blastAtListener, distanceGain, explosionGain, gunshotGain, impactGain, impactVoice, impactVoiceName,
  isSupersonic, muzzleEnergyJ, type Voice,
} from "./acoustics";
import { reloadEvents, type ReloadEventKind } from "../render/viewanim";
import samplesJson from "../../data/samples.json";

/** Zestaw nagrań jednego zdarzenia (wersje losowane bez powtórzeń). */
interface SampleSet { files: string[]; gain: number }
type Kinds<K extends string> = Partial<Record<K, SampleSet>>;
export type ZombieVoiceKind = "groan" | "snarl" | "pain" | "death" | "scream";
export const SAMPLES = samplesJson as unknown as {
  shots: Record<string, SampleSet | undefined>; reload: Kinds<ReloadEventKind>; pistolReload: Kinds<ReloadEventKind>; dry: SampleSet;
  zombie: Partial<Kinds<ZombieVoiceKind>>; gore: SampleSet; hurt: SampleSet;
  /** Trafienia wg głosu z `data/sounds.json`, upadki brył wg grupy (`fallGroup`), wybuch z bliska i z daleka, odpalenie granatnika. */
  impacts: Kinds<string>; falls: Kinds<FallGroup>; explosion: Record<"near" | "far", SampleSet>; launch: SampleSet;
};
export type FallGroup = "stone" | "wood" | "metal" | "glass";
/** Barwa upadku bryły z głosu trafienia jej materiału. */
export function fallGroup(voice: string): FallGroup {
  if (voice === "steel" || voice === "sheet") return "metal";
  if (voice === "glass") return "glass";
  return voice === "wood" || voice === "plywood" || voice === "cardboard" || voice === "plastic" || voice === "leaves" ? "wood" : "stone";
}
/** Od tej odległości (m) wybuch gra z nagrania dalekiego (bez trzasku czoła fali, sam pomruk). */
const FAR_BLAST_M = 70;
/** Otoczenie słuchacza: otwarty teren z budynkami albo murowane korytarze. */
export type AcousticSpace = "open" | "dungeon";

export interface V3 { x: number; y: number; z: number }

/** Najwięcej jednoczesnych zdarzeń dźwiękowych (śrut i odłamki dają dziesiątki trafień naraz). */
const MAX_VOICES = 40;
/** Zdarzenia dalej niż to (m) pomijamy (ok. −50 dB względem 2 m). */
const MAX_DISTANCE_M = 600;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private reverbIn!: GainNode;
  private noise!: AudioBuffer;
  private buffers = new Map<string, AudioBuffer>();
  private lastPick = new Map<SampleSet, string>();
  private space: AcousticSpace = "open";
  private rooms!: Record<AcousticSpace, GainNode>;
  private voices = 0;
  private volume = 0.8;
  private listener: V3 = { x: 0, y: 0, z: 0 };
  private reloadBus: GainNode | null = null;
  /** Liczba zdarzeń pominiętych z braku głosów (diagnostyka). */
  dropped = 0;

  get active(): boolean { return !!this.ctx && this.ctx.state === "running"; }
  get voiceCount(): number { return this.voices; }

  /** Wołaj w obsłudze gestu (kliknięcie, klawisz): tworzy albo wznawia kontekst. */
  unlock(): void {
    if (typeof window === "undefined" || !("AudioContext" in window)) return;
    if (!this.ctx) this.build();
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.ctx) this.master.gain.setTargetAtTime(this.volume * this.volume, this.ctx.currentTime, 0.02);
  }

  /** Pozycja i orientacja słuchacza (kamera), co klatkę. */
  setListener(pos: V3, fwd: V3, up: V3): void {
    this.listener = { x: pos.x, y: pos.y, z: pos.z };
    const ctx = this.ctx;
    if (!ctx) return;
    const l = ctx.listener;
    if (l.positionX) {
      const t = ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t); l.positionY.setValueAtTime(pos.y, t); l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fwd.x, t); l.forwardY.setValueAtTime(fwd.y, t); l.forwardZ.setValueAtTime(fwd.z, t);
      l.upX.setValueAtTime(up.x, t); l.upY.setValueAtTime(up.y, t); l.upZ.setValueAtTime(up.z, t);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  private build(): void {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume * this.volume;
    // Kompresor chroni przed przesterowaniem przy serii i wybuchu (wiele głosów naraz).
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 0.35;
    // Dwa pogłosy, przełączane głośnością (`setSpace`): bez przebudowy splotu w trakcie gry.
    const room = (kind: AcousticSpace): GainNode => {
      const conv = ctx.createConvolver(), g = ctx.createGain();
      conv.buffer = this.impulse(kind);
      g.gain.value = kind === this.space ? 1 : 0;
      this.reverbIn.connect(g).connect(conv).connect(this.master);
      return g;
    };
    this.rooms = { open: room("open"), dungeon: room("dungeon") };
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    void this.loadSamples();
  }

  /** Wczytanie nagrań w tle; do tego czasu gra synteza. */
  private async loadSamples(): Promise<void> {
    const ctx = this.ctx!, names = new Set<string>();
    const walk = (o: unknown): void => { if (o && typeof o === "object") { const f = (o as SampleSet).files; if (Array.isArray(f)) f.forEach((n) => names.add(n)); else Object.values(o).forEach(walk); } };
    walk(SAMPLES);
    await Promise.all([...names].map(async (n) => {
      try {
        const r = await fetch(`sounds/${n}.ogg`);
        if (r.ok) this.buffers.set(n, await ctx.decodeAudioData(await r.arrayBuffer()));
      } catch { /* brak pliku albo kodeka: zostaje synteza */ }
    }));
  }

  /** Losowe nagranie z zestawu (nie to samo co poprzednio); null = brak wczytanych. */
  private pick(set: SampleSet | undefined): AudioBuffer | null {
    if (!set) return null;
    const last = this.lastPick.get(set), ok = set.files.filter((f) => this.buffers.has(f));
    const list = ok.length > 1 ? ok.filter((f) => f !== last) : ok, f = list[Math.floor(Math.random() * list.length)];
    if (f === undefined) return null;
    this.lastPick.set(set, f);
    return this.buffers.get(f)!;
  }

  /** Gra nagranie; `rate` zmienia wysokość i długość. Zwraca długość (s). */
  private play(dst: AudioNode, t: number, buf: AudioBuffer, gain: number, rate = 1): number {
    const src = this.ctx!.createBufferSource(), g = this.ctx!.createGain();
    src.buffer = buf;
    src.playbackRate.value = rate;
    g.gain.value = gain;
    src.connect(g).connect(dst);
    src.start(t);
    return buf.duration / rate;
  }

  /** Zmiana otoczenia (wejście do lochów i wyjście): pogłos. */
  setSpace(s: AcousticSpace): void {
    this.space = s;
    if (!this.ctx) return;
    for (const k of ["open", "dungeon"] as const) this.rooms[k].gain.setTargetAtTime(k === s ? 1 : 0, this.ctx.currentTime, 0.1);
  }

  /**
   * Odpowiedź impulsowa: szum o zaniku wykładniczym, który z czasem ciemnieje (mur i powietrze pochłaniają górę szybciej).
   * Lochy: gęste odbicia od pierwszych milisekund, zanik −60 dB w 2,1 s. Otwarty teren: ciche, krótkie tło i kilka osobnych odbić od
   * budynków i drzew (0,09–0,42 s).
   */
  private impulse(kind: AcousticSpace): AudioBuffer {
    const ctx = this.ctx!, sr = ctx.sampleRate, dungeon = kind === "dungeon";
    const rt = dungeon ? 2.1 : 1.5, n = Math.floor(sr * rt * 1.1), b = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, fc = dungeon ? 700 + 6000 * Math.exp(-t * 4) : 400 + 3500 * Math.exp(-t * 5), k = 1 - Math.exp((-2 * Math.PI * fc) / sr);
        y += k * (Math.random() * 2 - 1 - y);
        d[i] = y * Math.exp((-6.9 * t) / rt) * (dungeon ? 1 : 0.55) * Math.min(1, t / (dungeon ? 0.004 : 0.03));
      }
      const echoes = dungeon ? [[0.007, 0.5], [0.013, 0.45], [0.019, 0.4], [0.031, 0.35], [0.047, 0.3], [0.071, 0.2]] : [[0.012, 0.3], [0.09, 0.22], [0.17, 0.2], [0.26, 0.13], [0.42, 0.09]];
      for (const [t, g] of echoes as [number, number][]) {
        // Odbicie rozmyte na 1–4 ms (powierzchnia chropowata), inne w każdym uchu.
        const at = Math.floor(t * (1 + ch * 0.07) * sr), w = Math.floor(sr * (dungeon ? 0.001 : 0.004));
        for (let i = 0; i < w && at + i < n; i++) d[at + i] = d[at + i]! + ((Math.random() * 2 - 1) * g * 3 * (1 - i / w)) / Math.sqrt(w / 48);
      }
    }
    return b;
  }

  /**
   * Łańcuch jednego zdarzenia: wejście → filtr pochłaniania → kierunek → wyjście (+ pogłos). Zwraca wejście, chwilę startu
   * (z opóźnieniem dojścia dźwięku) i funkcję zwalniającą głos. `null`, gdy brak kontekstu, za daleko albo za dużo głosów.
   */
  private open(at: V3 | null, gain: number, lengthS: number, reverb = 0.3, extraDelayS = 0, maxM = MAX_DISTANCE_M): { input: GainNode; t: number } | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return null;
    const L = this.listener;
    const d = at ? Math.hypot(at.x - L.x, at.y - L.y, at.z - L.z) : 0;
    if (d > maxM) return null;
    if (this.voices >= MAX_VOICES) { this.dropped++; return null; }
    const g = gain * distanceGain(d);
    if (g < 0.003) return null;
    const t = ctx.currentTime + 0.005 + arrivalDelayS(d) + extraDelayS;
    const input = ctx.createGain();
    input.gain.value = g;
    let out: AudioNode = input;
    if (d > 8) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = airCutoffHz(d);
      lp.Q.value = 0.5;
      out = out.connect(lp);
    }
    if (at && d > 0.3) {
      const p = ctx.createPanner();
      p.panningModel = "HRTF";
      p.distanceModel = "linear"; // tłumienie odległością liczymy sami (distanceGain), panner daje tylko kierunek
      p.rolloffFactor = 0;
      if (p.positionX) { p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; } else p.setPosition(at.x, at.y, at.z);
      out = out.connect(p);
    }
    out.connect(this.sfx);
    if (reverb > 0) {
      // Dalekie zdarzenia słychać bardziej przez odbicia (stosunek pogłosu do dźwięku bezpośredniego rośnie z odległością).
      const s = ctx.createGain();
      s.gain.value = Math.min(1.5, reverb * (1 + d / 40));
      out.connect(s).connect(this.reverbIn);
    }
    this.voices++;
    setTimeout(() => { this.voices--; input.disconnect(); }, (t - ctx.currentTime + lengthS + 0.2) * 1000);
    return { input, t };
  }

  // --- klocki syntezy ---

  /** Szum przez filtr z obwiednią (atak `attack`, zanik wykładniczy do −60 dB w `decay`). */
  private noiseHit(dst: AudioNode, t: number, type: BiquadFilterType, hz: number, q: number, peak: number, decay: number, attack = 0.001, sweepTo?: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = hz; f.Q.value = q;
    if (sweepTo) f.frequency.setValueAtTime(hz, t), f.frequency.exponentialRampToValueAtTime(sweepTo, t + decay * 0.7);
    const g = ctx.createGain();
    env(g.gain, t, peak, attack, decay);
    src.connect(f).connect(g).connect(dst);
    src.start(t, Math.random() * 1.5);
    src.stop(t + attack + decay + 0.05);
  }

  /** Ton (sinus/trójkąt) z obwiednią i opcjonalnym zjazdem częstotliwości. */
  private tone(dst: AudioNode, t: number, hz: number, peak: number, decay: number, type: OscillatorType = "sine", toHz?: number, attack = 0.001): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(hz, t);
    if (toHz) o.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), t + decay);
    const g = ctx.createGain();
    env(g.gain, t, peak, attack, decay);
    o.connect(g).connect(dst);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  /** Drobne trzaski sypiącego się materiału (kruszywo, szkło) przez `spanS`. */
  private grit(dst: AudioNode, t: number, n: number, hz: number, peak: number, spanS: number): void {
    for (let i = 0; i < n; i++) {
      const dt = Math.pow(Math.random(), 1.6) * spanS;
      this.noiseHit(dst, t + dt, "bandpass", hz * (0.6 + Math.random() * 0.9), 2.5, peak * (1 - dt / spanS) * (0.4 + Math.random() * 0.6), 0.012 + Math.random() * 0.02);
    }
  }

  // --- zdarzenia gry ---

  /** Wystrzał przy graczu (pozycja broni ≈ słuchacz). */
  gunshot(ammo: Ammo, velocityFactor = 1, at: V3 | null = null): void {
    const E = muzzleEnergyJ(ammo, velocityFactor);
    const launcher = !!ammo.warhead;
    const set = SAMPLES.shots[ammo.caliber], rec = this.pick(launcher ? SAMPLES.launch : set);
    const v = this.open(at, (launcher ? 0.9 : gunshotGain(E)) * 0.9, rec ? rec.duration + 0.1 : launcher ? 1.6 : 0.9, launcher ? 0.25 : 0.55);
    if (!v) return;
    const { input, t } = v;
    if (rec && launcher) { this.play(input, t, rec, SAMPLES.launch.gain, 0.96 + Math.random() * 0.08); return; }
    if (rec) {
      this.play(input, t, rec, set!.gain, 0.97 + Math.random() * 0.06);
      // Uderzenie basu, którego mikrofon przy lufie nie oddaje.
      this.tone(input, t, 105, 0.45 * set!.gain, 0.16, "sine", 42);
      return;
    }
    if (launcher) {
      // Granatnik: głuchy wyrzut ładunkiem startowym, potem syk silnika odlatującej rakiety.
      this.tone(input, t, 110, 0.9, 0.25, "sine", 45);
      this.noiseHit(input, t, "lowpass", 900, 0.7, 0.8, 0.18);
      this.noiseHit(input, t + 0.05, "bandpass", 1800, 0.8, 0.35, 1.2, 0.08, 600);
      return;
    }
    const shotgun = (ammo.pellets ?? 0) > 1 || ammo.caliber === "12ga";
    const crack = isSupersonic(ammo.muzzleVelocityMs * velocityFactor);
    // Podmuch gazów (szerokopasmowy szum z szybkim atakiem), dudnienie i — dla pocisku naddźwiękowego — ostry trzask.
    this.noiseHit(input, t, "lowpass", shotgun ? 1400 : 2600, 0.6, 1.0, shotgun ? 0.32 : 0.22);
    this.noiseHit(input, t, "highpass", shotgun ? 1200 : 1800, 0.7, crack ? 0.9 : 0.5, crack ? 0.05 : 0.035);
    this.tone(input, t, shotgun ? 95 : 140, shotgun ? 0.9 : 0.6, shotgun ? 0.3 : 0.18, "sine", 40);
    if (crack) this.noiseHit(input, t + 0.002, "bandpass", 5200, 1.2, 0.4, 0.02);
    // Mechanizm (zamek) – ciche metaliczne kliknięcie zaraz po strzale.
    this.tone(input, t + 0.045, 2300, 0.05, 0.03, "triangle");
  }

  /** Suchy spust (pusty magazynek). */
  dryFire(): void {
    const v = this.open(null, 0.35, 0.1, 0.05);
    if (!v) return;
    const rec = this.pick(SAMPLES.dry);
    if (rec) { this.play(v.input, v.t, rec, SAMPLES.dry.gain * 1.6); return; }
    this.tone(v.input, v.t, 1800, 0.25, 0.025, "square");
    this.noiseHit(v.input, v.t, "bandpass", 3500, 2, 0.3, 0.02);
  }

  /** Przeładowanie: zwolnienie magazynka, wyjęcie, włożenie, zamek (rozłożone na czas przeładowania broni). */
  reload(durationS: number, shotgun = false, pistol = false): void {
    this.cancelReload();
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const bus = ctx.createGain();
    bus.gain.value = 0.5;
    bus.connect(this.sfx);
    this.reloadBus = bus;
    const t0 = ctx.currentTime + 0.01;
    const click = (at: number, hz: number, g: number, len = 0.03) => {
      this.noiseHit(bus, t0 + at, "bandpass", hz, 3, g, len);
      this.tone(bus, t0 + at, hz * 0.5, g * 0.4, len * 1.5, "triangle");
    };
    // Te same chwile co animacja broni (`reloadEvents` w `render/viewanim.ts`).
    for (const e of reloadEvents(durationS, shotgun)) {
      const set = (pistol ? SAMPLES.pistolReload[e.kind] : undefined) ?? SAMPLES.reload[e.kind], rec = this.pick(set);
      if (rec) { this.play(bus, t0 + e.t, rec, set!.gain * 1.3, 0.97 + Math.random() * 0.06); continue; }
      switch (e.kind) {
        case "release": click(e.t, 2600, 0.5); break;
        case "magOut": this.noiseHit(bus, t0 + e.t, "bandpass", 900, 1.2, 0.35, 0.08); break;
        case "magIn": click(e.t, 1500, 0.9, 0.04); break;
        case "bolt": click(e.t, 2000, 0.8); break;
        case "boltHome": click(e.t, 1200, 0.9, 0.05); break;
        case "shell": click(e.t, 1400, 0.6, 0.04); break;
        case "pumpBack": click(e.t, 900, 0.8, 0.05); break;
        case "pumpFwd": click(e.t, 1300, 0.8, 0.05); break;
      }
    }
    setTimeout(() => { if (this.reloadBus === bus) this.reloadBus = null; bus.disconnect(); }, (durationS + 0.5) * 1000);
  }

  /** Czółenko strzelby po strzale (ręczne przeładowanie między strzałami; ruch: `ViewAnim.onPump`). */
  pump(kind: "pumpBack" | "pumpFwd"): void {
    const v = this.open(null, 0.5, 0.3, 0.05);
    if (!v) return;
    const set = SAMPLES.reload[kind], rec = this.pick(set);
    if (rec) { this.play(v.input, v.t, rec, set!.gain * 1.3, 0.97 + Math.random() * 0.06); return; }
    this.noiseHit(v.input, v.t, "bandpass", kind === "pumpBack" ? 900 : 1300, 3, 0.8, 0.05);
  }

  /** Przerwane przeładowanie (zmiana broni): wycisza zaplanowane kliknięcia. */
  cancelReload(): void {
    if (!this.reloadBus) return;
    this.reloadBus.disconnect();
    this.reloadBus = null;
  }

  /** Trafienie w materiał: barwa z `data/sounds.json`, głośność z energii oddanej materiałowi. */
  impact(at: V3, material: Pick<Material, "id" | "fracture"> | undefined, energyJ: number, outcome: string): void {
    const voice = impactVoice(material);
    const g = impactGain(energyJ) * (outcome === "penetrate" ? 1 : 0.85);
    const set = SAMPLES.impacts[impactVoiceName(material)], rec = this.pick(set);
    const v = this.open(at, g, rec ? rec.duration + 0.1 : voice.decayS + 0.3, 0.25);
    if (!v) return;
    if (rec) {
      // Mocniejsze trafienie brzmi niżej (większy krater i dłuższy styk): −12% wysokości na dekadę energii [P].
      const rate = Math.max(0.8, Math.min(1.25, 1 - 0.12 * Math.log10(Math.max(energyJ, 1) / 800)));
      this.play(v.input, v.t, rec, set!.gain, rate * (0.94 + Math.random() * 0.12));
      return;
    }
    this.playVoice(v.input, v.t, voice, energyJ, outcome === "penetrate");
  }

  /** Upadek lub zderzenie bryły: nagranie wg materiału, głośność z energii straconej w zderzeniu, wysokość z masy (∝ m^(−1/6), łagodniej niż wymiar) [P]. */
  land(at: V3, material: Pick<Material, "id" | "fracture"> | undefined, massKg: number, energyJ: number): void {
    const set = SAMPLES.falls[fallGroup(impactVoiceName(material))], rec = this.pick(set);
    if (!rec) return;
    const rate = Math.max(0.6, Math.min(1.5, (massKg / 30) ** (-1 / 6)));
    const v = this.open(at, Math.min(1, 0.16 * (energyJ / 10) ** 0.28), rec.duration / rate + 0.1, 0.4);
    if (v) this.play(v.input, v.t, rec, set!.gain, rate * (0.94 + Math.random() * 0.12));
  }

  private playVoice(dst: AudioNode, t: number, vo: Voice, energyJ: number, through: boolean): void {
    const jitter = 0.92 + Math.random() * 0.16;
    switch (vo.recipe) {
      case "knock":
        this.noiseHit(dst, t, "bandpass", vo.noiseHz * jitter, vo.q, 0.9, vo.decayS);
        this.tone(dst, t, vo.toneHz * jitter, 0.6, vo.decayS * 1.4, "sine", vo.toneHz * 0.7);
        if (vo.grit > 0) this.grit(dst, t + 0.01, Math.round(vo.grit * Math.min(14, 3 + energyJ / 300)), vo.noiseHz * 1.6, 0.3, 0.25 + vo.grit * 0.1);
        break;
      case "ring": {
        // Metal: mody giętne o stosunkach belki swobodnej, wyższe gasną szybciej; uderzenie to krótki szum.
        this.noiseHit(dst, t, "highpass", vo.noiseHz, vo.q, 0.8, 0.025);
        BAR_MODES.forEach((r, i) => this.tone(dst, t, vo.toneHz * r * jitter, 0.35 / (i + 1), vo.decayS / (1 + i * 0.8), "sine"));
        if (through) this.noiseHit(dst, t, "bandpass", vo.noiseHz * 0.6, 1, 0.4, 0.08);
        break;
      }
      case "shatter":
        this.noiseHit(dst, t, "highpass", vo.noiseHz, 0.7, 0.8, 0.06);
        this.noiseHit(dst, t, "bandpass", 1200, 1, 0.5, 0.03);
        // Kawałki szkła: wysokie, krótkie tony w losowych chwilach (spadające odłamki).
        for (let i = 0; i < (through ? 14 : 6); i++) {
          const dt = Math.pow(Math.random(), 1.3) * vo.decayS * 1.6;
          this.tone(dst, t + dt, vo.toneHz * (0.6 + Math.random() * 1.4), 0.12 * (1 - dt / (vo.decayS * 1.8)), 0.04 + Math.random() * 0.08);
        }
        break;
      case "thud":
        this.noiseHit(dst, t, "lowpass", vo.noiseHz * jitter, vo.q, 1.0, vo.decayS);
        this.tone(dst, t, vo.toneHz, 0.5, vo.decayS * 1.2, "sine", vo.toneHz * 0.6);
        if (vo.grit > 0) this.grit(dst, t + 0.01, Math.round(vo.grit * 6), vo.noiseHz * 2, 0.2, 0.2);
        break;
    }
  }

  // --- lochy: głos i ciało zombie ---

  /**
   * Głos (synteza formantowa): piłokształtne źródło krtaniowe z drżeniem (vibrato i jitter), chropowatością (modulacja amplitudy
   * podharmoniczną, „charczenie”) i oddechem (szum) przez trzy filtry pasmowe formantów F1–F3, które przechodzą od samogłoski
   * początkowej do końcowej. Pasmo 0,3–3 kHz: słychać go także z małych głośników.
   */
  private voice(dst: AudioNode, t: number, o: {
    len: number; f0: [number, number, number]; from: [number, number, number]; to: [number, number, number];
    rough: number; breath: number; peak: number; tremoloHz?: number;
  }): void {
    const ctx = this.ctx!;
    const { len } = o;
    const src = ctx.createOscillator();
    src.type = "sawtooth";
    src.frequency.setValueAtTime(o.f0[0], t);
    src.frequency.linearRampToValueAtTime(o.f0[1], t + len * 0.3);
    src.frequency.exponentialRampToValueAtTime(Math.max(30, o.f0[2]), t + len);
    const vib = ctx.createOscillator();
    vib.frequency.value = 4.5 + Math.random() * 3;
    const vibG = ctx.createGain();
    vibG.gain.value = o.f0[1] * 0.035;
    vib.connect(vibG).connect(src.frequency);
    // Chropowatość: amplituda drga z częstotliwością podharmonicznej (ok. 0,5·f0) i wolnego „bulgotu”.
    const am = ctx.createGain();
    am.gain.value = 1 - o.rough * 0.5;
    const sub = ctx.createOscillator();
    sub.type = "square";
    sub.frequency.setValueAtTime(o.f0[0] * 0.5, t);
    sub.frequency.exponentialRampToValueAtTime(Math.max(15, o.f0[2] * 0.5), t + len);
    const subG = ctx.createGain();
    subG.gain.value = o.rough * 0.5;
    sub.connect(subG).connect(am.gain);
    src.connect(am);
    const mixIn = ctx.createGain();
    am.connect(mixIn);
    const nz = ctx.createBufferSource();
    nz.buffer = this.noise;
    const nzG = ctx.createGain();
    nzG.gain.value = o.breath;
    nz.connect(nzG).connect(mixIn);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(o.peak, t + Math.min(0.08, len * 0.2));
    out.gain.linearRampToValueAtTime(o.peak * 0.7, t + len * 0.7);
    out.gain.exponentialRampToValueAtTime(0.001, t + len);
    if (o.tremoloHz) {
      const tr = ctx.createOscillator();
      tr.frequency.value = o.tremoloHz;
      const trG = ctx.createGain();
      trG.gain.value = o.peak * 0.45;
      tr.connect(trG).connect(out.gain);
      tr.start(t); tr.stop(t + len + 0.05);
    }
    const gains = [1, 0.55, 0.25];
    for (let i = 0; i < 3; i++) {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.setValueAtTime(o.from[i]!, t);
      f.frequency.linearRampToValueAtTime(o.to[i]!, t + len * 0.8);
      f.Q.value = o.from[i]! / (70 + i * 40);
      const g = ctx.createGain();
      g.gain.value = gains[i]! * 2.2;
      mixIn.connect(f).connect(g).connect(out);
    }
    out.connect(dst);
    for (const n of [src, vib, sub]) { n.start(t); n.stop(t + len + 0.05); }
    nz.start(t, Math.random() * 1.5); nz.stop(t + len + 0.05);
  }

  /**
   * Głos zombie: `groan` (jęk „uuoo”), `snarl` (warknięcie przy ataku, „aa” z charczeniem), `pain` (krótki skrzek po trafieniu),
   * `death` (charczenie z bulgotem opadające do 50 Hz). `pitch` i `tract` to cechy postaci (wysokość głosu, długość krtani).
   */
  zombieVoice(at: V3, kind: ZombieVoiceKind, pitch = 1, tract = 1): number {
    const set = SAMPLES.zombie[kind], rec = this.pick(set);
    if (rec) {
      // Wysokość głosu postaci: 0,8–1,25 zwężone do ±12% (dalej nagranie brzmi sztucznie); śmierć niżej.
      const rate = (1 + (pitch - 1) * 0.5) * (0.97 + Math.random() * 0.06) * (kind === "death" ? 0.86 : 1), len = rec.duration / rate;
      const v = this.open(at, 0.95, len + 0.1, 0.4);
      return v ? this.play(v.input, v.t, rec, set!.gain, rate) : 0;
    }
    const r = () => 0.9 + Math.random() * 0.2;
    const k = tract;
    const U: [number, number, number] = [450 * k, 950 * k, 2400 * k], O: [number, number, number] = [520 * k, 850 * k, 2500 * k];
    const A: [number, number, number] = [760 * k, 1250 * k, 2600 * k], E: [number, number, number] = [560 * k, 1750 * k, 2550 * k];
    let o: Parameters<AudioEngine["voice"]>[2];
    switch (kind) {
      case "groan": { const len = 1.1 + Math.random() * 0.9; o = { len, f0: [95 * pitch * r(), 115 * pitch * r(), 70 * pitch], from: U, to: O, rough: 0.55, breath: 0.25, peak: 0.55 }; break; }
      case "snarl": o = { len: 0.55 + Math.random() * 0.2, f0: [140 * pitch, 185 * pitch * r(), 120 * pitch], from: E, to: A, rough: 0.85, breath: 0.6, peak: 0.85 }; break;
      case "pain": o = { len: 0.3 + Math.random() * 0.15, f0: [170 * pitch, 210 * pitch * r(), 120 * pitch], from: A, to: E, rough: 0.6, breath: 0.4, peak: 0.8 }; break;
      case "death": o = { len: 1.3 + Math.random() * 0.4, f0: [120 * pitch, 95 * pitch, 50 * pitch], from: O, to: U, rough: 0.95, breath: 0.5, peak: 0.7, tremoloHz: 7 + Math.random() * 4 }; break;
      // Krzyk krzykacza: wysoki, chrapliwy, opadający na końcu; bez nagrania, z syntezy.
      case "scream": o = { len: 1.7, f0: [420 * pitch, 640 * pitch * r(), 330 * pitch], from: E, to: A, rough: 0.9, breath: 0.5, peak: 1, tremoloHz: 11 }; break;
    }
    const v = this.open(at, 0.75, o.len + 0.3, 0.4);
    if (!v) return 0;
    this.voice(v.input, v.t, o);
    return o.len;
  }

  /**
   * Trafienie w ciało: głuche uderzenie (sinus 140 → 55 Hz), mokre plaśnięcie i chlupnięcie (szum pasmowy opadający); w głowę także
   * trzask kości; przestrzał: rozprysk z tyłu. Głośność rośnie z energią oddaną tkance.
   */
  flesh(at: V3, energyJ: number, head: boolean, through: boolean): void {
    const k = Math.max(0.45, Math.min(1.3, 0.55 + Math.log10(Math.max(energyJ, 1) / 50) * 0.4));
    const v = this.open(at, 0.95, 0.6, 0.3);
    if (!v) return;
    const { input, t } = v;
    this.tone(input, t, 140, 0.55 * k, 0.12, "sine", 55);
    this.noiseHit(input, t, "bandpass", 1100, 1.1, 0.9 * k, 0.07, 0.001, 380);
    this.noiseHit(input, t + 0.008, "bandpass", 2300, 3, 0.4 * k, 0.16, 0.006, 650);
    if (head) {
      this.noiseHit(input, t, "highpass", 2600, 0.7, 0.85 * k, 0.03);
      this.tone(input, t, 950, 0.25 * k, 0.035, "triangle", 500);
    }
    if (through) this.grit(input, t + 0.03, 6, 1700, 0.28 * k, 0.14);
    const rec = this.pick(SAMPLES.gore);
    if (rec) this.play(input, t + 0.02, rec, SAMPLES.gore.gain * k * (head || through ? 1 : 0.6), 1.1 + Math.random() * 0.3);
  }

  /** Krok zombie: szuranie podeszwy (szum pasmowy z wolnym atakiem) i stuknięcie; pełzanie: dłuższe szuranie ciała po posadzce. */
  zombieStep(at: V3, crawl: boolean, heavy = 1): void {
    const v = this.open(at, 0.32 * heavy, 0.5, 0.35);
    if (!v) return;
    const { input, t } = v;
    if (crawl) {
      this.noiseHit(input, t, "bandpass", 650 + Math.random() * 200, 0.9, 0.55, 0.35, 0.08, 420);
      this.tone(input, t + 0.05, 85, 0.25, 0.08, "sine", 55);
      return;
    }
    this.noiseHit(input, t, "bandpass", 1100 + Math.random() * 500, 0.8, 0.45, 0.16 + Math.random() * 0.1, 0.03, 700);
    this.tone(input, t, 95, 0.35, 0.06, "sine", 60);
    this.noiseHit(input, t, "lowpass", 600, 0.7, 0.3, 0.05);
  }

  /** Ciało uderza o posadzkę (ragdoll): głuche dudnienie, plaśnięcie, szelest ubrania; głośność od prędkości uderzenia. */
  bodyFall(at: V3, speedMs: number): void {
    const k = Math.max(0.15, Math.min(1, speedMs / 4));
    const v = this.open(at, 0.85 * k, 0.6, 0.35);
    if (!v) return;
    const { input, t } = v;
    this.tone(input, t, 75, 0.9, 0.22, "sine", 40);
    this.noiseHit(input, t, "lowpass", 520, 0.8, 0.8, 0.14);
    this.noiseHit(input, t + 0.01, "bandpass", 1400, 1.2, 0.35, 0.1, 0.004, 700);
  }

  /** Pocisk w pancerz zombie: jak trafienie w stal. */
  plate(at: V3, energyJ: number): void { this.impact(at, { id: "steel", fracture: "ductile" }, energyJ, "stop"); }

  /** Odcięcie kończyny: rozdarcie (szum opadający), trzask kości, mlaśnięcie. */
  sever(at: V3): void {
    const v = this.open(at, 0.9, 0.6, 0.3);
    if (!v) return;
    const { input, t } = v;
    this.noiseHit(input, t, "bandpass", 1600, 2, 0.8, 0.22, 0.01, 550);
    this.noiseHit(input, t + 0.02, "highpass", 3200, 0.7, 0.7, 0.025);
    this.grit(input, t + 0.03, 8, 1500, 0.3, 0.25);
    const rec = this.pick(SAMPLES.gore);
    if (rec) this.play(input, t + 0.03, rec, SAMPLES.gore.gain * 1.6, 0.8 + Math.random() * 0.15);
  }

  /** Gracz trafiony: krótkie stęknięcie (bez kierunku, przy słuchaczu). */
  /** Jęk trafionego człowieka w punkcie (nagrania stęknięć gracza, niżej lub wyżej). */
  human(at: V3, death: boolean): void {
    const rec = this.pick(SAMPLES.hurt), v = rec && this.open(at, death ? 0.6 : 0.45, rec.duration + 0.1, 0.25);
    if (rec && v) this.play(v.input, v.t, rec, SAMPLES.hurt.gain, (death ? 0.72 : 0.86) + Math.random() * 0.14);
  }
  playerHurt(): void {
    const v = this.open(null, 0.55, 0.5, 0.1);
    if (!v) return;
    const rec = this.pick(SAMPLES.hurt);
    if (rec) { this.play(v.input, v.t, rec, SAMPLES.hurt.gain, 0.95 + Math.random() * 0.08); return; }
    this.voice(v.input, v.t, { len: 0.26, f0: [125, 150, 100], from: [600, 1000, 2400], to: [500, 900, 2300], rough: 0.25, breath: 0.35, peak: 0.6 });
  }

  /** Podniesienie przedmiotu: krótki szelest i stuk zależny od rodzaju; `heal` = rozpakowanie apteczki. */
  pickup(kind: "ammo" | "medkit" | "grenade" | "armor" | "weapon" | "key" | "heal" | "chest"): void {
    const v = this.open(null, 0.45, kind === "heal" ? 0.9 : 0.4, 0.05);
    if (!v) return;
    this.noiseHit(v.input, v.t, "bandpass", kind === "heal" ? 3200 : 1900, 0.8, 0.35, kind === "heal" ? 0.5 : 0.12, 0.02);
    if (kind === "chest") { // skrzyp zawiasu i stuk deski
      this.tone(v.input, v.t, 210, 0.25, 0.3, "sawtooth", 330);
      this.noiseHit(v.input, v.t + 0.3, "lowpass", 420, 0.8, 0.9, 0.12);
    } else if (kind === "ammo" || kind === "grenade" || kind === "weapon" || kind === "key") BAR_MODES.slice(0, 2).forEach((r, i) => this.tone(v.input, v.t + 0.04, (kind === "ammo" ? 2600 : 1500) * r, 0.14 / (i + 1), 0.08));
    else this.noiseHit(v.input, v.t + 0.06, "lowpass", kind === "armor" ? 500 : 900, 0.8, 0.6, 0.09);
  }

  /** Cios zombie w gracza: głuche uderzenie blisko słuchacza. */
  zombieHit(at: V3): void {
    const v = this.open(at, 0.8, 0.4, 0.15);
    if (!v) return;
    this.noiseHit(v.input, v.t, "lowpass", 380, 0.8, 1.0, 0.12);
    this.tone(v.input, v.t, 75, 0.7, 0.18, "sine", 45);
  }

  /** Rykoszet: świst pocisku odbitego (zjazd częstotliwości przez efekt Dopplera odlatującego pocisku) z miejsca odbicia. */
  ricochet(at: V3, speedAfterMs: number): void {
    const v = this.open(at, 0.45, 0.7, 0.3);
    if (!v) return;
    const f0 = 2200 + Math.random() * 2600;
    const len = 0.25 + Math.min(0.35, speedAfterMs / 1500);
    this.tone(v.input, v.t, f0, 0.35, len, "triangle", f0 * (0.35 + Math.random() * 0.2), 0.01);
    this.noiseHit(v.input, v.t, "bandpass", f0 * 1.3, 4, 0.3, len * 0.8, 0.01, f0 * 0.5);
  }

  /** Wybuch: trzask czoła fali, huk z zanikiem rosnącym z energią, dudnienie i trzaski spadającego gruzu. Przy dużym nadciśnieniu chwilowe przytłumienie. */
  explosion(at: V3, energyJ: number): { shake: number; delayS: number } {
    const L = this.listener;
    const d = Math.hypot(at.x - L.x, at.y - L.y, at.z - L.z);
    const b = blastAtListener(energyJ, d);
    const big = Math.log10(Math.max(energyJ, 1e4) / 1e4); // 0 przy 10 kJ, 2,6 przy 4 MJ
    const tail = 1.2 + big * 0.7;
    // Wybuch jest o rząd głośniejszy od trafień pocisku (ciśnienie), z bliska ograniczony, żeby nie przesterować.
    const loud = Math.min(4.5 * explosionGain(energyJ), 1.7 / distanceGain(d));
    const v = this.open(at, loud, Math.max(tail + 1.5, 5.8), 0.7, 0, energyJ > 1e7 ? 5000 : MAX_DISTANCE_M);
    const set = SAMPLES.explosion[d > FAR_BLAST_M ? "far" : "near"], rec = this.pick(set);
    if (v && rec) {
      // Większy ładunek: dłużej i niżej (czas trwania fali ∝ E^(1/3); nagranie dobrane do ok. 4 MJ, zakres ograniczony, żeby nie brzmiało sztucznie).
      const rate = Math.max(0.75, Math.min(1.35, (Math.max(energyJ, 1e4) / 4e6) ** (-1 / 12)));
      this.play(v.input, v.t, rec, set.gain * 1.2, rate * (0.95 + Math.random() * 0.1));
      this.tone(v.input, v.t, 62, 0.6, 1.1, "sine", 24, 0.008);
    } else if (v) {
      const { input, t } = v;
      this.noiseHit(input, t, "highpass", 1500, 0.6, 0.9, 0.05);
      this.noiseHit(input, t, "lowpass", 2400, 0.7, 1.0, tail, 0.004, 140);
      this.tone(input, t, 70, 1.0, tail * 0.8, "sine", 22, 0.01);
      this.noiseHit(input, t + 0.03, "lowpass", 300, 1, 0.8, tail * 1.2, 0.03);
      this.grit(input, t + 0.25, Math.round(6 + big * 6), 2400, 0.25, tail);
    }
    if (b.ringing > 0) this.ring(b.ringing, b.delayS);
    return { shake: b.shake, delayS: b.delayS };
  }

  /** Wystrzał działa: huk wylotowy z nagrania wybuchu, krótszy i wyższy niż detonacja. */
  cannon(at: V3, energyJ: number): void {
    const L = this.listener, d = Math.hypot(at.x - L.x, at.y - L.y, at.z - L.z), set = SAMPLES.explosion[d > FAR_BLAST_M ? "far" : "near"], rec = this.pick(set);
    const v = this.open(at, Math.min(3 * explosionGain(energyJ), 1.4 / distanceGain(d)), 4.5, 0.6, 0, 5000);
    if (!v) return;
    if (rec) this.play(v.input, v.t, rec, set.gain, 1.35 + Math.random() * 0.06);
    this.tone(v.input, v.t, 88, 0.8, 0.5, "sine", 30, 0.004);
    this.noiseHit(v.input, v.t, "lowpass", 1800, 0.6, 0.9, 0.35);
  }

  /** Po bardzo głośnym wybuchu reszta dźwięków jest na chwilę przytłumiona (bez tonu szumu w uszach: był męczący). */
  private ring(strength: number, delayS: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + delayS + 0.35; // po uderzeniu huku, nie razem z nim
    const len = 1 + strength * 2;
    this.sfx.gain.cancelScheduledValues(t);
    this.sfx.gain.setValueAtTime(1, t);
    this.sfx.gain.linearRampToValueAtTime(1 - 0.6 * strength, t + 0.05);
    this.sfx.gain.setTargetAtTime(1, t + 0.3, len / 3);
  }

  /** Granat: zawleczka (cichy metaliczny trzask), odskok łyżki przy rzucie. */
  grenade(kind: "pin" | "spoon", at: V3 | null = null): void {
    const v = this.open(at, kind === "pin" ? 0.4 : 0.55, 0.4, 0.05);
    if (!v) return;
    const set = SAMPLES.reload[kind === "pin" ? "release" : "bolt"], rec = this.pick(set);
    if (rec) this.play(v.input, v.t, rec, set!.gain, (kind === "pin" ? 1.5 : 1.35) + Math.random() * 0.08);
    BAR_MODES.slice(0, 2).forEach((r, i) => this.tone(v.input, v.t + 0.01, (kind === "pin" ? 4200 : 3300) * r, 0.1 / (i + 1), kind === "pin" ? 0.06 : 0.16));
  }

  /** Stalowy granat uderza w podłoże: nagranie materiału podłoża i krótki dźwięk pustego korpusu. */
  grenadeBounce(at: V3, material: Pick<Material, "id" | "fracture"> | undefined, energyJ: number): void {
    this.land(at, material, 1.2, 3 + energyJ * 1.5);
    const v = this.open(at, Math.min(0.5, 0.08 + 0.1 * Math.sqrt(energyJ)), 0.3, 0.25);
    if (!v || material?.fracture === "powder") return;
    BAR_MODES.slice(0, 3).forEach((r, i) => this.tone(v.input, v.t, (1500 + Math.random() * 120) * r, 0.22 / (i + 1), 0.07 / (1 + i)));
  }

  /** Łuska spadająca na podłoże (mosiądz dzwoni, łuska plastikowa śrutu stuka). */
  casing(at: V3, speed: number, plastic: boolean): void {
    const v = this.open(at, Math.min(0.25, 0.05 + speed * 0.04), 0.4, 0.1);
    if (!v) return;
    if (plastic) { this.noiseHit(v.input, v.t, "bandpass", 900, 2, 0.6, 0.04); return; }
    const f0 = 3100 + Math.random() * 900;
    BAR_MODES.slice(0, 3).forEach((r, i) => this.tone(v.input, v.t, f0 * r, 0.25 / (i + 1), 0.18 / (1 + i)));
  }
}

/** Obwiednia: 0 → szczyt w `attack`, potem zanik wykładniczy (stała czasowa decay/6,9, czyli −60 dB po `decay`). */
function env(p: AudioParam, t: number, peak: number, attack: number, decay: number): void {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.setTargetAtTime(0, t + attack, Math.max(0.002, decay / 6.9));
}
