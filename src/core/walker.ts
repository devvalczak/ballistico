// Chodzenie postaci gracza: grawitacja, skok, stopnie, ślizg po ścianach. Czyste (bez DOM i Three.js); świat widziany przez `WalkWorld`
// (pole gęstości: world/walkworld.ts), więc działa w każdej scenie i po każdym zniszczeniu. Klawisze i kamera: render/playermove.ts.
import cfgJson from "../../data/player.json";

export interface WalkCfg { radiusM: number; eyeM: number; /** Kucanie: wysokość oczu (m), prędkość (m/s) i czas zmiany postawy (s). */ crouchEyeM: number; crouchMs: number; crouchS: number; /** Leżenie: oczy, prędkość, czas zejścia z kucania i najwyższy próg, przez który się przeczołga (m). */ proneEyeM: number; proneMs: number; proneS: number; proneStepM: number; /** Wychylenie głowy w bok (m), przechył (°) i czas (s). */ leanM: number; leanDeg: number; leanS: number; recoilCrouch: number; recoilProne: number; stepM: number; walkMs: number; sprintMs: number; jumpMs: number; gravity: number; flyMs: number; flyFastMs: number }
export const WALK_CFG: WalkCfg = cfgJson;

export interface WalkWorld {
  /** Najwyższa powierzchnia w kole o promieniu r, nie wyżej niż `top` (m); −Infinity = brak (dziura na wylot, poza mapą). */
  floor(x: number, z: number, r: number, top: number): number;
  /** Ile materiału (węzłów) jest w walcu o promieniu r między wysokościami y0 i y1; 0 = wolne. */
  solid(x: number, z: number, r: number, y0: number, y1: number): number;
}

export type Stance = "stand" | "crouch" | "prone";
/** Promień głowy przy wychylaniu (m). */
const HEAD_R = 0.13;

/** Położenie stóp. */
export interface Feet { x: number; y: number; z: number }

export class Walker {
  vy = 0;
  grounded = false;
  /** Obecna wysokość oczu nad stopami (m); kucając, postać mieści się niżej. */
  eye: number;
  constructor(readonly cfg: WalkCfg = WALK_CFG) { this.eye = cfg.eyeM; }

  reset(): void { this.vy = 0; this.grounded = false; }

  /** Zmienia postawę o krok; wstaje tylko tam, gdzie nad głową jest miejsce. Zwraca wysokość oczu. */
  stance(p: Feet, s: Stance, dt: number, w: WalkWorld): number {
    const c = this.cfg, low = this.eye < c.crouchEyeM - 1e-6 || (s === "prone" && this.eye <= c.crouchEyeM);
    const d = (low ? (c.crouchEyeM - c.proneEyeM) / c.proneS : (c.eyeM - c.crouchEyeM) / c.crouchS) * dt, want = s === "prone" ? c.proneEyeM : s === "crouch" ? c.crouchEyeM : c.eyeM;
    if (this.eye > want) this.eye = Math.max(want, this.eye - d);
    else if (this.eye < want) {
      const next = Math.min(want, this.eye + d);
      if (w.solid(p.x, p.z, c.radiusM * 0.6, p.y + this.eye, p.y + next + 0.08) === 0) this.eye = next;
    }
    return this.eye;
  }

  /** Leży albo się podnosi z ziemi. */
  get prone(): boolean { return this.eye < (this.cfg.proneEyeM + this.cfg.crouchEyeM) / 2; }
  /** Próg, na który wejdzie w obecnej postawie (m). */
  get stepM(): number { return this.prone ? this.cfg.proneStepM : this.cfg.stepM; }

  /** Jak daleko (0–1) głowa może się wychylić w bok o (dx, dz) metrów, zanim trafi w materiał. */
  leanRoom(p: Feet, dx: number, dz: number, w: WalkWorld): number {
    const n = 6;
    for (let i = 1; i <= n; i++) if (w.solid(p.x + (dx * i) / n, p.z + (dz * i) / n, HEAD_R, p.y + this.eye - HEAD_R, p.y + this.eye + HEAD_R) > 0) return (i - 1) / n;
    return 1;
  }

  /** Jeden krok: `vx`, `vz` = zadana prędkość pozioma (m/s). Zmienia `p`; zwraca skok wysokości od stopnia (m), do wygładzenia kamery. */
  step(p: Feet, vx: number, vz: number, jump: boolean, dt: number, w: WalkWorld): number {
    const c = this.cfg, L = Math.hypot(vx, vz) * dt, n = Math.max(1, Math.ceil(L / (c.radiusM * 0.5)));
    // Szybki ruch lub długa klatka w kawałkach krótszych niż promień: cienka ściana nie przepuszcza.
    for (let i = 0; i < n && L > 0; i++) this.slide(p, (vx * dt) / n, (vz * dt) / n, w);
    if (jump && this.grounded) { this.vy = c.jumpMs; this.grounded = false; }
    const floor = w.floor(p.x, p.z, c.radiusM * 0.6, p.y + this.stepM);
    if (this.vy <= 0 && (p.y <= floor + 0.005 || (this.grounded && p.y - floor <= this.stepM))) {
      const d = floor - p.y; // stoi, wchodzi na stopień albo z niego schodzi
      p.y = floor; this.vy = 0; this.grounded = true;
      return d;
    }
    this.grounded = false;
    this.vy -= c.gravity * dt;
    let y = p.y + this.vy * dt;
    if (this.vy > 0 && w.solid(p.x, p.z, c.radiusM * 0.6, p.y + this.eye, y + this.eye + 0.08) > 0) { y = p.y; this.vy = 0; } // głowa w stropie
    if (y <= floor) { y = floor; this.vy = 0; this.grounded = true; }
    p.y = y;
    return 0;
  }

  private slide(p: Feet, mx: number, mz: number, w: WalkWorld): void {
    const c = this.cfg, hit = (x: number, z: number) => w.solid(x, z, c.radiusM, p.y + this.stepM, p.y + this.eye - 0.02);
    // Postać już dotykająca materiału (gruz, zeskok przy krawędzi) może się ruszyć tam, gdzie jest go mniej.
    let now = -1;
    const free = (x: number, z: number): boolean => { const h = hit(x, z); return h === 0 || h < (now < 0 ? (now = hit(p.x, p.z)) : now); };
    if (free(p.x + mx, p.z + mz)) { p.x += mx; p.z += mz; }
    else if (mx !== 0 && free(p.x + mx, p.z)) p.x += mx;
    else if (mz !== 0 && free(p.x, p.z + mz)) p.z += mz;
  }
}
