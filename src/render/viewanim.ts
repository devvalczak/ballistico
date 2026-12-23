/**
 * Animacja broni w kadrze bez Three.js i DOM (testowalna): odrzut jako tłumiona sprężyna (kopnięcie z prędkości odrzutu swobodnej broni
 * z `core/weapon.ts`), przeładowanie zsynchronizowane z dźwiękami (`reloadEvents`, ten sam rozkład czasu co w `audio/engine.ts`),
 * zmiana broni, celowanie (PPM), kołysanie przy ruchu, bezwładność przy obrocie i oddech. Wynik: przesunięcie i obrót względem kamery.
 */

export interface Pose { x: number; y: number; z: number; pitch: number; yaw: number; roll: number }
export interface V3t { x: number; y: number; z: number }

export type ReloadEventKind = "release" | "magOut" | "magIn" | "bolt" | "boltHome" | "shell" | "pumpBack" | "pumpFwd";
export interface ReloadEvent { t: number; kind: ReloadEventKind }

/** Chwile (s od początku przeładowania) zdarzeń przeładowania: magazynek albo (strzelba) nabój po naboju i czółenko. */
export function reloadEvents(durationS: number, shotgun: boolean): ReloadEvent[] {
  if (shotgun) {
    const n = Math.max(2, Math.round(durationS / 0.55));
    const ev: ReloadEvent[] = [];
    for (let i = 0; i < n - 1; i++) ev.push({ t: 0.25 + (i * (durationS - 0.6)) / (n - 1), kind: "shell" });
    ev.push({ t: durationS - 0.3, kind: "pumpBack" }, { t: durationS - 0.15, kind: "pumpFwd" });
    return ev;
  }
  return [
    { t: 0.12 * durationS, kind: "release" },
    { t: 0.22 * durationS, kind: "magOut" },
    { t: 0.62 * durationS, kind: "magIn" },
    { t: 0.85 * durationS, kind: "bolt" },
    { t: 0.92 * durationS, kind: "boltHome" },
  ];
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Krótki impuls wokół chwili `c` (szerokość `w`), 0–1. */
const bump = (x: number, c: number, w: number): number => {
  const d = (x - c) / w;
  return Math.abs(d) >= 1 ? 0 : 0.5 + 0.5 * Math.cos(d * Math.PI);
};

/** Sprężyna tłumiona (częstość f, tłumienie ζ) całkowana półniejawnie w podkrokach. */
class Spring {
  x = 0;
  v = 0;
  constructor(private f: number, private zeta: number) {}
  step(dt: number): void {
    const k = (2 * Math.PI * this.f) ** 2, c = 2 * this.zeta * Math.sqrt(k);
    const n = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-k * this.x - c * this.v) * h;
      this.x += this.v * h;
    }
  }
}

export interface ViewInput {
  /** Gracz trzyma PPM (celowanie). */
  aiming: boolean;
  /** Czas złożenia do celowania (s). */
  adsTimeS: number;
  /** Prędkość pozioma gracza (m/s). */
  speed: number;
  /** Obrót kamery w tej klatce (rad): bezwładność broni. */
  lookYaw: number;
  lookPitch: number;
}

/** Część drogi pocisku w odrzucie, którą widać jako cofnięcie broni (bark i ręce hamują broń w ok. 12 ms) [P]. */
export const KICK_TIME_S = 0.012;
const SWITCH_DOWN_S = 0.2;
const SWITCH_UP_S = 0.28;

export class ViewAnim {
  private back = new Spring(7, 0.75);
  private rise = new Spring(6, 0.7);
  private side = new Spring(5, 0.6);
  private reload: { t: number; dur: number; shotgun: boolean } | null = null;
  private sw: { t: number; swapped: boolean } | null = null;
  /** Wywoływane w połowie zmiany broni (broń poza kadrem): podmiana modelu. */
  onSwap: (() => void) | null = null;
  ads = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private time = 0;
  /** Suwadło / zamek w tylnym położeniu (0–1): cofa się przy strzale, wraca sprężyną. */
  slide = 0;
  private slideHold = false;

  /** Strzał: `recoilMs` = prędkość odrzutu swobodnej broni (m/s), `riseRad` = uniesienie lufy (rad). */
  fire(recoilMs: number, riseRad: number, lastRound = false): void {
    const steady = 1 - 0.45 * this.ads; // złożona broń (w ramieniu) cofa się mniej
    this.back.v += (recoilMs * KICK_TIME_S * steady) / 0.03; // droga cofnięcia ≈ v·12 ms, sprężyna o okresie ok. 0,14 s
    this.rise.v += riseRad * 150 * steady; // wizualnie: broń obraca się w dłoni ok. 2–5°, kamera podnosi się osobno o `riseRad`
    this.side.v += (Math.random() - 0.5) * riseRad * 40;
    this.slide = 1;
    this.slideHold = lastRound;
  }

  startReload(durationS: number, shotgun: boolean): void {
    this.reload = { t: 0, dur: durationS, shotgun };
    this.slideHold = false;
  }
  cancelReload(): void { this.reload = null; }
  get reloading(): boolean { return !!this.reload; }

  /** Magazynek poza bronią 0–1 (wyjęty między `magOut` a `magIn`), dla modeli z osobną kością magazynka. */
  get magOut(): number {
    const r = this.reload;
    if (!r || r.shotgun) return 0;
    const ev = reloadEvents(r.dur, false);
    const out = ev.find((e) => e.kind === "magOut")!.t, inn = ev.find((e) => e.kind === "magIn")!.t;
    return smooth(out - 0.06, out + 0.2, r.t) * (1 - smooth(inn - 0.22, inn, r.t));
  }

  /** Zamek / rączka przeładowania w tyle 0–1: po strzale (`slide`) i przy przeładowaniu (od `bolt` do `boltHome`). */
  get boltBack(): number {
    let b = this.slide;
    const r = this.reload;
    if (r && !r.shotgun) {
      const ev = reloadEvents(r.dur, false);
      const pull = ev.find((e) => e.kind === "bolt")!.t, home = ev.find((e) => e.kind === "boltHome")!.t;
      b = Math.max(b, smooth(pull - 0.08, pull, r.t) * (1 - smooth(home - 0.03, home, r.t)));
    }
    return b;
  }

  /** Zmiana broni: chowanie, podmiana (`onSwap`), wyjmowanie. W tym czasie nie można strzelać. */
  switchWeapon(): void {
    this.reload = null;
    this.sw = { t: 0, swapped: false };
  }
  get switching(): boolean { return !!this.sw; }

  update(dt: number, inp: ViewInput): void {
    this.time += dt;
    this.back.step(dt); this.rise.step(dt); this.side.step(dt);
    if (!this.slideHold) this.slide = Math.max(0, this.slide - dt / 0.05);
    const target = inp.aiming && !this.reload && !this.sw ? 1 : 0;
    const rate = dt / Math.max(0.05, inp.adsTimeS);
    // Do celu i stop (przy ads = cel nic się nie zmienia: wcześniej równość szła w gałąź cofania i broń drgała co klatkę).
    if (target > this.ads) this.ads = Math.min(1, this.ads + rate);
    else if (target < this.ads) this.ads = Math.max(0, this.ads - rate * 1.3);
    if (this.reload) {
      this.reload.t += dt;
      if (this.reload.t >= this.reload.dur) this.reload = null;
    }
    if (this.sw) {
      this.sw.t += dt;
      if (!this.sw.swapped && this.sw.t >= SWITCH_DOWN_S) { this.sw.swapped = true; this.onSwap?.(); }
      if (this.sw.t >= SWITCH_DOWN_S + SWITCH_UP_S) this.sw = null;
    }
    // Krok przy chodzeniu: ok. 1,8 Hz przy marszu, szybciej przy biegu; amplituda rośnie z prędkością, maleje przy celowaniu.
    const moving = Math.min(1, inp.speed / 4);
    this.bobAmp += (moving - this.bobAmp) * Math.min(1, dt * 8);
    this.bobPhase += 2 * Math.PI * dt * Math.min(2.6, 1.4 + inp.speed * 0.15) * (this.bobAmp > 0.01 ? 1 : 0);
    // Bezwładność: broń zostaje w tyle za obrotem kamery i wraca (stała czasowa 80 ms).
    const decay = Math.exp(-dt / 0.08);
    this.swayYaw = Math.max(-0.08, Math.min(0.08, this.swayYaw * decay + inp.lookYaw * 0.5));
    this.swayPitch = Math.max(-0.06, Math.min(0.06, this.swayPitch * decay + inp.lookPitch * 0.5));
  }

  /** Poza broni względem kamery: `hip` (od biodra) i `ads` (przyrządy w osi wzroku) to położenia bazowe broni. */
  pose(hip: V3t, adsPos: V3t): Pose {
    const a = this.ads * this.ads * (3 - 2 * this.ads);
    const free = 1 - 0.85 * a;
    const p: Pose = {
      x: hip.x + (adsPos.x - hip.x) * a,
      y: hip.y + (adsPos.y - hip.y) * a,
      z: hip.z + (adsPos.z - hip.z) * a,
      pitch: 0, yaw: 0, roll: 0,
    };
    // Odrzut
    p.z += this.back.x;
    p.pitch += this.rise.x;
    p.y += this.rise.x * 0.08;
    p.yaw += this.side.x;
    // Chód, oddech, bezwładność
    p.x += Math.sin(this.bobPhase) * 0.01 * this.bobAmp * free;
    p.y += -Math.abs(Math.cos(this.bobPhase)) * 0.008 * this.bobAmp * free + Math.sin(this.time * 1.6) * 0.0015 * free;
    p.roll += Math.sin(this.bobPhase) * 0.02 * this.bobAmp * free;
    p.yaw += this.swayYaw * free;
    p.pitch += this.swayPitch * free;
    p.x += -this.swayYaw * 0.05 * free;
    if (this.reload) this.reloadPose(p);
    if (this.sw) {
      const t = this.sw.t;
      const s = t < SWITCH_DOWN_S ? smooth(0, SWITCH_DOWN_S, t) : 1 - smooth(SWITCH_DOWN_S, SWITCH_DOWN_S + SWITCH_UP_S, t);
      p.y -= 0.3 * s;
      p.pitch -= 0.6 * s;
      p.roll += 0.2 * s;
    }
    return p;
  }

  private reloadPose(p: Pose): void {
    const r = this.reload!;
    const t = r.t, d = r.dur;
    const k = smooth(0, Math.min(0.3, d * 0.15), t) * (1 - smooth(d - Math.min(0.3, d * 0.12), d, t));
    if (r.shotgun) {
      // Strzelba: broń obrócona okienkiem do góry, każdy nabój to małe pchnięcie w górę, na końcu czółenko w tył i w przód.
      p.y -= 0.05 * k; p.roll += 0.5 * k; p.pitch += 0.1 * k;
      for (const e of reloadEvents(d, true)) {
        if (e.kind === "shell") p.y += 0.012 * bump(t, e.t, 0.08);
        else p.z += (e.kind === "pumpBack" ? 0.03 : -0.01) * bump(t, e.t, 0.07);
      }
      return;
    }
    // Magazynek: broń opuszczona i przechylona, szarpnięcie przy wyjęciu, uderzenie w górę przy włożeniu, zamek w tył.
    p.y -= 0.07 * k; p.roll -= 0.45 * k; p.pitch += 0.18 * k;
    for (const e of reloadEvents(d, false)) {
      if (e.kind === "magOut") p.y -= 0.02 * bump(t, e.t, 0.06);
      if (e.kind === "magIn") p.y += 0.025 * bump(t, e.t, 0.05);
      if (e.kind === "bolt") { p.z += 0.025 * bump(t, e.t, 0.05); p.roll -= 0.15 * bump(t, e.t, 0.08); }
    }
  }
}
