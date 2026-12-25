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

/** Pozy lewej ręki: na łożu lub czółenku, na magazynku (głowicy), na zamku, przy oknie ładowania strzelby, poza kadrem (kieszeń, ładownica). */
export type HandPoseName = "hold" | "mag" | "bolt" | "shell" | "pouch";
/** Lewa ręka między pozą `a` i `b` (0–1). `hold`: poza, w której niesiony przedmiot jest na swoim miejscu; `carrying`: przedmiot jest w dłoni. */
export interface HandMix { a: HandPoseName; b: HandPoseName; k: number; hold?: HandPoseName; carrying: boolean }
interface HandKey { t: number; pose: HandPoseName; carry?: boolean }

/** Najkrótszy czas przejścia dłoni między pozami (s) [P]. */
const HAND_MOVE_S = 0.16;

/** Chwile, w których lewa ręka jest w danej pozie, zgodne z `reloadEvents`; między nimi przejście płynne. */
export function handKeys(durationS: number, shotgun: boolean, launcher = false): HandKey[] {
  const ev = reloadEvents(durationS, shotgun), at = (k: ReloadEventKind) => ev.find((e) => e.kind === k)!.t;
  if (shotgun) {
    const keys: HandKey[] = [{ t: 0, pose: "hold" }];
    for (const e of ev) if (e.kind === "shell") {
      const from = keys.at(-1)!.t, get = Math.max(from + 0.1, e.t - 0.24);
      keys.push({ t: get, pose: "pouch", carry: true }, { t: e.t - 0.04, pose: "shell", carry: true }, { t: e.t + 0.05, pose: "shell" });
    }
    keys.push({ t: at("pumpBack") - 0.15, pose: "hold" }, { t: durationS, pose: "hold" });
    return keys;
  }
  if (launcher) {
    const inn = at("magIn");
    return [{ t: 0, pose: "hold" }, { t: 0.2, pose: "hold" }, { t: 0.55, pose: "pouch" }, { t: Math.max(0.6, inn - WARHEAD_SEAT_S - 0.55), pose: "pouch", carry: true }, { t: inn - WARHEAD_SEAT_S, pose: "mag", carry: true }, { t: inn, pose: "mag" }, { t: inn + 0.12, pose: "mag" }, { t: Math.min(durationS, inn + 0.6), pose: "hold" }];
  }
  const out = at("magOut"), bolt = at("bolt");
  return [
    { t: 0, pose: "hold" }, { t: Math.max(0, out - 0.06 - Math.max(HAND_MOVE_S, 0.1 * durationS)), pose: "hold" }, { t: out - 0.06, pose: "mag" }, { t: at("magIn") + 0.03, pose: "mag" },
    { t: bolt - 0.08, pose: "bolt" }, { t: at("boltHome"), pose: "bolt" }, { t: durationS, pose: "hold" },
  ];
}
/** Granatnik: czas wsuwania głowicy do rury (s) [P]. */
const WARHEAD_SEAT_S = 0.9;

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

/** Mechanika broni widoczna w kadrze: suwadło lub zamek napędzany strzałem, czółenko przeładowywane ręką po strzale, granatnik z głowicą. */
export type ActionKind = "auto" | "pump" | "launcher";
/** Strzelba: chwile po strzale (s), w których czółenko dochodzi do tyłu i do przodu [P]; całość mieści się w odstępie strzałów (60/70 s). */
export const PUMP_START_S = 0.16, PUMP_BACK_S = 0.34, PUMP_HOLD_S = 0.4, PUMP_HOME_S = 0.58;

/** Część drogi pocisku w odrzucie, którą widać jako cofnięcie broni (bark i ręce hamują broń w ok. 12 ms) [P]. */
export const KICK_TIME_S = 0.012;
const SWITCH_DOWN_S = 0.2;
/** Pchnięcie bronią z bliska (s) [P]. */
const JAB_S = 0.42;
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
  /** Pierwsza klatka po strzale pokazuje pełne cofnięcie (cykl zamka trwa 2–4 klatki). */
  private fresh = false;
  /** Kurek napięty (po strzale z broni samopowtarzalnej zostaje w tyle), spust ściągnięty 0–1. */
  private cocked = false;
  trigger = 0;
  /** Czas od strzału, po którym następuje ręczne przeładowanie czółenkiem; null = nie trwa. */
  private pumpT: number | null = null;
  /** Łuska po strzale jeszcze w komorze (wypada przy ruchu czółenka w tył). */
  private spent = false;
  /** Czółenko doszło do tyłu / do przodu: łuska (`eject`) i dźwięk (`sound`; w przeładowaniu dźwięki planuje silnik audio). */
  onPump: ((kind: "back" | "fwd", eject: boolean, sound: boolean) => void) | null = null;
  /** Granatnik: czas od strzału i czy w rurze jest głowica (gra podaje stan magazynka przez `loaded`). */
  private sinceFire = 9;
  loaded = true;

  /** Strzał: `recoilMs` = prędkość odrzutu swobodnej broni (m/s), `riseRad` = uniesienie lufy (rad). */
  fire(recoilMs: number, riseRad: number, lastRound = false, action: ActionKind = "auto"): void {
    const steady = 1 - 0.45 * this.ads; // złożona broń (w ramieniu) cofa się mniej
    this.back.v += (recoilMs * KICK_TIME_S * steady) / 0.03; // droga cofnięcia ≈ v·12 ms, sprężyna o okresie ok. 0,14 s
    this.rise.v += riseRad * 150 * steady; // wizualnie: broń obraca się w dłoni ok. 2–5°, kamera podnosi się osobno o `riseRad`
    this.side.v += (Math.random() - 0.5) * riseRad * 40;
    this.sinceFire = 0;
    this.trigger = 1;
    if (action === "auto") { this.slide = 1; this.fresh = true; this.slideHold = lastRound; this.cocked = true; }
    else this.cocked = false;
    // Ostatni nabój: czółenko rusza dopiero na końcu przeładowania.
    if (action === "pump") { this.spent = true; this.pumpT = lastRound ? null : 0; }
  }

  /** Atak z bliska: pchnięcie kolbą / lufą; rzut kamieniem to słabsze machnięcie. */
  jab(strength = 1): void { this.jabT = 0; this.jabK = strength; }
  get jabbing(): boolean { return this.jabT !== null; }
  private jabT: number | null = null;
  private jabK = 1;

  startReload(durationS: number, shotgun: boolean): void {
    this.reload = { t: 0, dur: durationS, shotgun };
    this.pumpT = null;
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

  /** Rączka przeładowania 0–1: tylko ruch ręki przy przeładowaniu (w M4 nie chodzi z zamkiem). */
  get handleBack(): number {
    const r = this.reload;
    if (!r || r.shotgun) return 0;
    const ev = reloadEvents(r.dur, false);
    const pull = ev.find((e) => e.kind === "bolt")!.t, home = ev.find((e) => e.kind === "boltHome")!.t;
    return smooth(pull - 0.08, pull, r.t) * (1 - smooth(home - 0.03, home, r.t));
  }

  /** Czółenko strzelby w tyle 0–1: po strzale i na końcu przeładowania. */
  get pumpBack(): number {
    const t = this.pumpT;
    if (t !== null) return smooth(PUMP_START_S, PUMP_BACK_S, t) * (1 - smooth(PUMP_HOLD_S, PUMP_HOME_S, t));
    const r = this.reload;
    if (!r?.shotgun) return 0;
    const ev = reloadEvents(r.dur, true), back = ev.find((e) => e.kind === "pumpBack")!.t, fwd = ev.find((e) => e.kind === "pumpFwd")!.t;
    return smooth(back - 0.14, back, r.t) * (1 - smooth(fwd - 0.09, fwd, r.t));
  }

  /** Kurek odciągnięty 0–1: napięty po strzale (samopowtarzalna), w granatniku napinany ręką przy przeładowaniu, opada przy strzale. */
  hammer(action: ActionKind): number {
    if (action === "auto") return this.cocked ? 1 : this.slide;
    const r = this.reload;
    if (r) { const at = reloadEvents(r.dur, false).find((e) => e.kind === "bolt")!.t; return smooth(at - 0.15, at, r.t); }
    return this.loaded && this.sinceFire > 0.35 ? 1 : 0;
  }

  /** Poza lewej ręki w tej chwili. */
  leftHand(action: ActionKind): HandMix {
    const r = this.reload;
    if (!r) return { a: "hold", b: "hold", k: 0, carrying: false };
    const keys = handKeys(r.dur, r.shotgun, action === "launcher");
    let i = 0;
    while (i + 1 < keys.length && keys[i + 1]!.t <= r.t) i++;
    const a = keys[i]!, b = keys[Math.min(i + 1, keys.length - 1)]!;
    return { a: a.pose, b: b.pose, k: b.t > a.t ? smooth(a.t, b.t, r.t) : 0, hold: r.shotgun ? "shell" : "mag", carrying: !!a.carry };
  }

  /** Głowica granatnika: null = nie ma jej w rurze, 0 = osadzona, 1 = przed wylotem (wsuwanie kończy się na zdarzeniu `magIn`). */
  get warheadOut(): number | null {
    const r = this.reload;
    if (r) {
      const inn = reloadEvents(r.dur, false).find((e) => e.kind === "magIn")!.t;
      return r.t < Math.max(0.6, inn - WARHEAD_SEAT_S - 0.55) ? null : 1 - smooth(inn - WARHEAD_SEAT_S, inn, r.t);
    }
    return this.loaded && this.sinceFire > 0.35 ? 0 : null;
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
    this.pumpT = null;
    this.slideHold = false;
    this.sw = { t: 0, swapped: false };
  }
  get switching(): boolean { return !!this.sw; }

  update(dt: number, inp: ViewInput): void {
    this.time += dt;
    this.back.step(dt); this.rise.step(dt); this.side.step(dt);
    this.sinceFire += dt;
    this.trigger = Math.max(0, this.trigger - dt / 0.14);
    if (this.fresh) this.fresh = false;
    else if (!this.slideHold) this.slide = Math.max(0, this.slide - dt / 0.06);
    if (this.jabT !== null && (this.jabT += dt) >= JAB_S) this.jabT = null;
    if (this.pumpT !== null) {
      const a = this.pumpT, b = (this.pumpT += dt);
      if (a < PUMP_BACK_S && b >= PUMP_BACK_S) { this.onPump?.("back", this.spent, true); this.spent = false; }
      if (a < PUMP_HOME_S && b >= PUMP_HOME_S) { this.onPump?.("fwd", false, true); this.pumpT = null; }
    }
    const target = inp.aiming && !this.reload && !this.sw ? 1 : 0;
    const rate = dt / Math.max(0.05, inp.adsTimeS);
    // Do celu i stop (przy ads = cel nic się nie zmienia: wcześniej równość szła w gałąź cofania i broń drgała co klatkę).
    if (target > this.ads) this.ads = Math.min(1, this.ads + rate);
    else if (target < this.ads) this.ads = Math.max(0, this.ads - rate * 1.3);
    if (this.reload) {
      const r = this.reload, a = r.t, b = (r.t += dt);
      const ev = reloadEvents(r.dur, r.shotgun);
      // Zamek zatrzymany po ostatnim naboju wraca z nowym nabojem z magazynka.
      const home = ev.find((e) => e.kind === "boltHome");
      if (home && b >= home.t) this.slideHold = false;
      const back = ev.find((e) => e.kind === "pumpBack");
      if (back && a < back.t && b >= back.t) { this.onPump?.("back", this.spent, false); this.spent = false; }
      if (b >= r.dur) { this.reload = null; this.loaded = true; }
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
    // Czółenko: ręka ciągnie broń do siebie i oddaje ją w przód.
    if (this.pumpT !== null) { const b = this.pumpBack; p.z += 0.018 * b * free; p.pitch += 0.035 * b * free; p.roll -= 0.05 * b * free; }
    if (this.jabT !== null) {
      const back = bump(this.jabT, 0.07, 0.07), hit = bump(this.jabT, 0.19, 0.12) * this.jabK;
      p.z += 0.05 * back * this.jabK - 0.24 * hit; p.y += 0.05 * hit; p.x -= 0.08 * hit; p.yaw += 0.5 * hit; p.roll -= 0.35 * hit; p.pitch -= 0.12 * hit;
    }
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
      // Strzelba: broń uniesiona i przechylona spodem do gracza (widać okienko i dłoń z nabojem), każdy nabój to małe pchnięcie w górę, na końcu czółenko w tył i w przód.
      p.y += 0.075 * k; p.x -= 0.05 * k; p.z += 0.03 * k; p.roll -= 0.55 * k; p.pitch += 0.32 * k; p.yaw += 0.12 * k;
      for (const e of reloadEvents(d, true)) {
        if (e.kind === "shell") p.y += 0.012 * bump(t, e.t, 0.08);
        else p.z += (e.kind === "pumpBack" ? 0.03 : -0.01) * bump(t, e.t, 0.07);
      }
      return;
    }
    // Magazynek: broń uniesiona przed oczy i przechylona gniazdem do gracza, szarpnięcie przy wyjęciu, uderzenie w górę przy włożeniu, zamek w tył.
    p.y += 0.055 * k; p.x -= 0.045 * k; p.roll -= 0.4 * k; p.pitch += 0.3 * k; p.yaw += 0.1 * k;
    for (const e of reloadEvents(d, false)) {
      if (e.kind === "magOut") p.y -= 0.02 * bump(t, e.t, 0.06);
      if (e.kind === "magIn") p.y += 0.025 * bump(t, e.t, 0.05);
      if (e.kind === "bolt") { p.z += 0.025 * bump(t, e.t, 0.05); p.roll -= 0.15 * bump(t, e.t, 0.08); }
    }
  }
}
