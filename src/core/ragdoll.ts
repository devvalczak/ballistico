// Ragdoll: punkty materialne (całkowanie Verleta) połączone więzami odległości, zderzenia przez wstrzykiwaną funkcję `collide`
// (w grze: pole gęstości lochów), tarcie Coulomba na styku, usypianie w spoczynku. Czyste: bez DOM, Three.js i Math.random.
// Rysowanie (ustawianie macierzy części ciała z punktów) jest w render/zombies.ts; tu tylko ruch punktów.

export interface RagdollPoint { x: number; y: number; z: number }

/** Styk punktu z otoczeniem: normalna na zewnątrz i głębokość wniknięcia (m); null = brak styku. */
export interface Contact { nx: number; ny: number; nz: number; depth: number }
export type Collide = (x: number, y: number, z: number, r: number) => Contact | null;

export interface Link {
  a: number; b: number;
  /** Długość spoczynkowa (m). */
  len: number;
  /** 0–1: udział korekty na iterację (1 = sztywny). */
  stiff: number;
  /** Więz jednostronny: pilnuje tylko odległości ≥ len (np. ręka nie składa się w łokciu na płasko). */
  minOnly?: boolean;
}

export interface RagdollOpts {
  gravity?: number;
  /** Krok wewnętrzny (s). */
  stepS?: number;
  iterations?: number;
  friction?: number;
  /** Tłumienie powietrza na krok (ułamek prędkości). */
  drag?: number;
}

/** Uśpienie: żaden punkt nie oddalił się o więcej niż `SLEEP_MOVE_M` od położenia sprzed `SLEEP_AFTER_S` (prędkość chwilowa punktów
 * wiszących na więzach drga o g·h ≈ 0,08 m/s przy kroku 1/120 s, więc kryterium prędkości nie działa). */
const SLEEP_MOVE_M = 0.01;
const SLEEP_AFTER_S = 0.5;
const MAX_STEPS = 6;

export class Ragdoll {
  readonly n: number;
  readonly pos: Float64Array;
  readonly prev: Float64Array;
  readonly mass: Float64Array;
  readonly radius: Float64Array;
  readonly links: Link[] = [];
  /** Punkty w styku w ostatnim kroku (do dźwięku upadku i diagnostyki). */
  readonly touching: Uint8Array;
  asleep = false;
  /** Największa prędkość wejścia w styk w ostatnim `step` (m/s): głośność upadku. */
  impactSpeed = 0;
  private still = 0;
  private acc = 0;
  private push: Float64Array;
  private anchor: Float64Array;
  private nrm: Float64Array;
  private g: number; private h: number; private iters: number; private mu: number; private drag: number;

  constructor(points: RagdollPoint[], radius: number | number[], opts: RagdollOpts = {}) {
    this.n = points.length;
    this.pos = new Float64Array(this.n * 3);
    this.prev = new Float64Array(this.n * 3);
    this.mass = new Float64Array(this.n).fill(1);
    this.radius = new Float64Array(this.n);
    this.touching = new Uint8Array(this.n);
    this.push = new Float64Array(this.n);
    this.anchor = new Float64Array(this.n * 3).fill(Infinity);
    this.nrm = new Float64Array(this.n * 3);
    points.forEach((p, i) => {
      this.pos[i * 3] = this.prev[i * 3] = p.x;
      this.pos[i * 3 + 1] = this.prev[i * 3 + 1] = p.y;
      this.pos[i * 3 + 2] = this.prev[i * 3 + 2] = p.z;
      this.radius[i] = Array.isArray(radius) ? radius[i] ?? 0.05 : radius;
    });
    this.g = opts.gravity ?? 9.81;
    this.h = opts.stepS ?? 1 / 120;
    this.iters = opts.iterations ?? 8;
    this.mu = opts.friction ?? 0.6;
    this.drag = opts.drag ?? 0.002;
  }

  /** Więz między punktami o bieżącej odległości (albo `len`). */
  link(a: number, b: number, stiff = 1, len?: number, minOnly = false): void {
    const l = len ?? Math.hypot(this.pos[a * 3]! - this.pos[b * 3]!, this.pos[a * 3 + 1]! - this.pos[b * 3 + 1]!, this.pos[a * 3 + 2]! - this.pos[b * 3 + 2]!);
    this.links.push({ a, b, len: l, stiff, minOnly });
  }

  /** Prędkość punktu (m/s) ustawiona wprost (np. ruch z animacji w chwili śmierci). */
  setVelocity(i: number, vx: number, vy: number, vz: number): void {
    const k = i * 3;
    this.prev[k] = this.pos[k]! - vx * this.h;
    this.prev[k + 1] = this.pos[k + 1]! - vy * this.h;
    this.prev[k + 2] = this.pos[k + 2]! - vz * this.h;
    this.wake();
  }

  /** Popęd (N·s) w punkcie: zmiana prędkości Δv = J / m. */
  impulse(i: number, jx: number, jy: number, jz: number): void {
    const k = i * 3, m = this.mass[i]!;
    this.prev[k] = this.prev[k]! - (jx / m) * this.h;
    this.prev[k + 1] = this.prev[k + 1]! - (jy / m) * this.h;
    this.prev[k + 2] = this.prev[k + 2]! - (jz / m) * this.h;
    this.wake();
  }

  velocity(i: number): RagdollPoint {
    const k = i * 3;
    return { x: (this.pos[k]! - this.prev[k]!) / this.h, y: (this.pos[k + 1]! - this.prev[k + 1]!) / this.h, z: (this.pos[k + 2]! - this.prev[k + 2]!) / this.h };
  }

  point(i: number): RagdollPoint { return { x: this.pos[i * 3]!, y: this.pos[i * 3 + 1]!, z: this.pos[i * 3 + 2]! }; }

  wake(): void { this.asleep = false; this.still = 0; this.anchor.fill(Infinity); }

  /** Krok o `dt` (s): stałe kroki wewnętrzne (najwyżej `MAX_STEPS`, resztę czasu pomija, żeby nie nadrabiać po zacięciu). */
  step(dt: number, collide: Collide): void {
    this.impactSpeed = 0;
    if (this.asleep) return;
    this.acc = Math.min(this.acc + dt, this.h * MAX_STEPS);
    while (this.acc >= this.h) {
      this.acc -= this.h;
      this.substep(collide);
      if (this.asleep) { this.acc = 0; break; }
    }
  }

  private substep(collide: Collide): void {
    const { pos, prev, n, h } = this;
    const keep = 1 - this.drag;
    // Verlet: x' = x + (x − x_prev)·(1 − opór) + g·h².
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      for (let a = 0; a < 3; a++) {
        const x = pos[k + a]!;
        const v = (x - prev[k + a]!) * keep;
        prev[k + a] = x;
        pos[k + a] = x + v - (a === 1 ? this.g * h * h : 0);
      }
    }
    for (let it = 0; it < this.iters; it++) {
      for (const l of this.links) this.solveLink(l);
      // Zderzenia w każdej iteracji, żeby więzy nie wpychały punktów w mur.
      if (it === this.iters - 1 || (it & 1) === 1 || it === 0) this.collideAll(collide, it === this.iters - 1);
    }
    let moved = 0;
    for (let i = 0; i < n * 3; i += 3) moved = Math.max(moved, Math.hypot(pos[i]! - this.anchor[i]!, pos[i + 1]! - this.anchor[i + 1]!, pos[i + 2]! - this.anchor[i + 2]!));
    if (moved > SLEEP_MOVE_M) { this.still = 0; this.anchor.set(pos); }
    else { this.still += h; if (this.still > SLEEP_AFTER_S) { this.asleep = true; for (let i = 0; i < n * 3; i++) prev[i] = pos[i]!; } }
  }

  private solveLink(l: Link): void {
    const { pos, mass } = this;
    const a = l.a * 3, b = l.b * 3;
    const dx = pos[b]! - pos[a]!, dy = pos[b + 1]! - pos[a + 1]!, dz = pos[b + 2]! - pos[a + 2]!;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-9) return;
    if (l.minOnly && d >= l.len) return;
    const wa = 1 / mass[l.a]!, wb = 1 / mass[l.b]!;
    const k = ((d - l.len) / d) * l.stiff / (wa + wb);
    pos[a] = pos[a]! + dx * k * wa; pos[a + 1] = pos[a + 1]! + dy * k * wa; pos[a + 2] = pos[a + 2]! + dz * k * wa;
    pos[b] = pos[b]! - dx * k * wb; pos[b + 1] = pos[b + 1]! - dy * k * wb; pos[b + 2] = pos[b + 2]! - dz * k * wb;
  }

  /**
   * Wypchnięcie z otoczenia w iteracjach więzów (suma przesunięć wzdłuż normalnej = popęd normalny styku w tym kroku); w ostatniej
   * iteracji tarcie Coulomba: przesunięcie styczne na krok maleje o μ·(suma wypchnięć), bez odbicia.
   */
  private collideAll(collide: Collide, final: boolean): void {
    const { pos, prev, n, h } = this;
    const push = this.push, nrm = this.nrm;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const c = collide(pos[k]!, pos[k + 1]!, pos[k + 2]!, this.radius[i]!);
      if (c) {
        pos[k] = pos[k]! + c.nx * c.depth; pos[k + 1] = pos[k + 1]! + c.ny * c.depth; pos[k + 2] = pos[k + 2]! + c.nz * c.depth;
        push[i] = push[i]! + c.depth;
        nrm[k] = c.nx; nrm[k + 1] = c.ny; nrm[k + 2] = c.nz;
      }
      if (!final) continue;
      const pn = push[i]!;
      push[i] = 0;
      if (pn <= 0) { this.touching[i] = 0; continue; }
      const nx = nrm[k]!, ny = nrm[k + 1]!, nz = nrm[k + 2]!;
      if (!this.touching[i]) this.impactSpeed = Math.max(this.impactSpeed, pn / h);
      this.touching[i] = 1;
      const vx = pos[k]! - prev[k]!, vy = pos[k + 1]! - prev[k + 1]!, vz = pos[k + 2]! - prev[k + 2]!;
      const vn = vx * nx + vy * ny + vz * nz;
      let tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
      const tl = Math.hypot(tx, ty, tz);
      const cut = tl > 1e-12 ? Math.max(0, 1 - (this.mu * pn) / tl) : 0;
      tx *= cut; ty *= cut; tz *= cut;
      const nv = Math.max(0, vn);
      prev[k] = pos[k]! - (tx + nv * nx);
      prev[k + 1] = pos[k + 1]! - (ty + nv * ny);
      prev[k + 2] = pos[k + 2]! - (tz + nv * nz);
    }
  }
}

/** Zderzenie z płaszczyzną poziomą y = floor (testy, narzędzia). */
export function floorCollide(floor: number): Collide {
  return (_x, y, _z, r) => (y - r < floor ? { nx: 0, ny: 1, nz: 0, depth: floor - (y - r) } : null);
}

/** Punkty ragdolla postaci: barki, biodra (tułów jako sztywny czworobok), głowa, łokcie, dłonie, kolana, stopy. */
export const HUM = { shL: 0, shR: 1, hipL: 2, hipR: 3, head: 4, elL: 5, handL: 6, elR: 7, handR: 8, knL: 9, footL: 10, knR: 11, footR: 12 } as const;
export type HumPoint = keyof typeof HUM;
/** Masy punktów (kg; razem ok. 70 kg, rozkład wg segmentów ciała). */
const HUM_MASS: Record<HumPoint, number> = { shL: 11, shR: 11, hipL: 10, hipR: 10, head: 5, elL: 2.2, handL: 1.2, elR: 2.2, handR: 1.2, knL: 5.5, footL: 2.3, knR: 5.5, footR: 2.3 };
const HUM_R: Record<HumPoint, number> = { shL: 0.09, shR: 0.09, hipL: 0.1, hipR: 0.1, head: 0.11, elL: 0.05, handL: 0.05, elR: 0.05, handR: 0.05, knL: 0.06, footL: 0.06, knR: 0.06, footR: 0.06 };

/**
 * Ragdoll postaci z pozycji punktów (m). Pominięte punkty (odcięte kończyny) nie dostają więzów, a ich punkty zostają
 * w miejscu barku / biodra bez masy własnej. Kolano i łokieć: więz jednostronny bark–dłoń i biodro–stopa, żeby kończyna nie
 * składała się na płasko; szyja: głowa sztywno do barków i miękko do bioder.
 */
export function humanoidRagdoll(p: Record<HumPoint, RagdollPoint>, missing: ReadonlySet<HumPoint> = new Set(), opts: RagdollOpts = {}): Ragdoll {
  const names = Object.keys(HUM) as HumPoint[];
  const rd = new Ragdoll(names.map((k) => p[k]), names.map((k) => HUM_R[k]), opts);
  names.forEach((k, i) => { rd.mass[i] = HUM_MASS[k]; });
  const H = HUM;
  // Tułów: czworobok z obiema przekątnymi (sztywny).
  rd.link(H.shL, H.shR); rd.link(H.hipL, H.hipR); rd.link(H.shL, H.hipL); rd.link(H.shR, H.hipR); rd.link(H.shL, H.hipR); rd.link(H.shR, H.hipL);
  if (!missing.has("head")) { rd.link(H.head, H.shL); rd.link(H.head, H.shR); rd.link(H.head, H.hipL, 0.25); rd.link(H.head, H.hipR, 0.25); }
  const limb = (root: number, mid: HumPoint, end: HumPoint, fold: number): void => {
    if (missing.has(mid)) return;
    rd.link(root, H[mid]);
    if (missing.has(end)) return;
    rd.link(H[mid], H[end]);
    const a = rd.links[rd.links.length - 2]!.len, b = rd.links[rd.links.length - 1]!.len;
    rd.link(root, H[end], 1, (a + b) * fold, true);
  };
  limb(H.shL, "elL", "handL", 0.45); limb(H.shR, "elR", "handR", 0.45);
  limb(H.hipL, "knL", "footL", 0.6); limb(H.hipR, "knR", "footR", 0.6);
  // Nogi nie przechodzą przez siebie (odstęp kolan i stóp ≥ 12 cm).
  if (!missing.has("knL") && !missing.has("knR")) rd.link(H.knL, H.knR, 1, 0.12, true);
  if (!missing.has("footL") && !missing.has("footR")) rd.link(H.footL, H.footR, 1, 0.12, true);
  return rd;
}
