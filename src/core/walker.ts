// Chodzenie postaci gracza: grawitacja, skok, stopnie, ślizg po ścianach. Czyste (bez DOM i Three.js); świat widziany przez `WalkWorld`
// (pole gęstości: world/walkworld.ts), więc działa w każdej scenie i po każdym zniszczeniu. Klawisze i kamera: render/playermove.ts.
import cfgJson from "../../data/player.json";

export interface WalkCfg { radiusM: number; eyeM: number; /** Kucanie: wysokość oczu (m), prędkość (m/s) i czas zmiany postawy (s). */ crouchEyeM: number; crouchMs: number; crouchS: number; stepM: number; walkMs: number; sprintMs: number; jumpMs: number; gravity: number; flyMs: number; flyFastMs: number }
export const WALK_CFG: WalkCfg = cfgJson;

export interface WalkWorld {
  /** Najwyższa powierzchnia w kole o promieniu r, nie wyżej niż `top` (m); −Infinity = brak (dziura na wylot, poza mapą). */
  floor(x: number, z: number, r: number, top: number): number;
  /** Ile materiału (węzłów) jest w walcu o promieniu r między wysokościami y0 i y1; 0 = wolne. */
  solid(x: number, z: number, r: number, y0: number, y1: number): number;
}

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
  stance(p: Feet, crouch: boolean, dt: number, w: WalkWorld): number {
    const c = this.cfg, d = ((c.eyeM - c.crouchEyeM) / c.crouchS) * dt;
    if (crouch) this.eye = Math.max(c.crouchEyeM, this.eye - d);
    else if (this.eye < c.eyeM) {
      const next = Math.min(c.eyeM, this.eye + d);
      if (w.solid(p.x, p.z, c.radiusM * 0.6, p.y + this.eye, p.y + next + 0.08) === 0) this.eye = next;
    }
    return this.eye;
  }

  /** Jeden krok: `vx`, `vz` = zadana prędkość pozioma (m/s). Zmienia `p`; zwraca skok wysokości od stopnia (m), do wygładzenia kamery. */
  step(p: Feet, vx: number, vz: number, jump: boolean, dt: number, w: WalkWorld): number {
    const c = this.cfg, L = Math.hypot(vx, vz) * dt, n = Math.max(1, Math.ceil(L / (c.radiusM * 0.5)));
    // Szybki ruch lub długa klatka w kawałkach krótszych niż promień: cienka ściana nie przepuszcza.
    for (let i = 0; i < n && L > 0; i++) this.slide(p, (vx * dt) / n, (vz * dt) / n, w);
    if (jump && this.grounded) { this.vy = c.jumpMs; this.grounded = false; }
    const floor = w.floor(p.x, p.z, c.radiusM * 0.6, p.y + c.stepM);
    if (this.vy <= 0 && (p.y <= floor + 0.005 || (this.grounded && p.y - floor <= c.stepM))) {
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
    const c = this.cfg, hit = (x: number, z: number) => w.solid(x, z, c.radiusM, p.y + c.stepM, p.y + this.eye - 0.02);
    // Postać już dotykająca materiału (gruz, zeskok przy krawędzi) może się ruszyć tam, gdzie jest go mniej.
    let now = -1;
    const free = (x: number, z: number): boolean => { const h = hit(x, z); return h === 0 || h < (now < 0 ? (now = hit(p.x, p.z)) : now); };
    if (free(p.x + mx, p.z + mz)) { p.x += mx; p.z += mz; }
    else if (mx !== 0 && free(p.x + mx, p.z)) p.x += mx;
    else if (mz !== 0 && free(p.x, p.z + mz)) p.z += mz;
  }
}
