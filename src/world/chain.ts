import type { SurfaceHit, Vec3 } from "../core";
import { ISO, type DensityField } from "./field";

/** Średnica drutu ogniwa (m): grubość stali, przez którą przechodzi pocisk (typowy łańcuch 6 mm). */
export const WIRE_THICKNESS = 0.006;
/** Promień trafienia w ogniwo (m): drut plus promień pocisku, żeby celowanie nie wymagało trafienia co do milimetra. */
export const LINK_HIT_RADIUS = 0.006;
/** Odległość środków ogniw (m). */
export const LINK_PITCH = 0.022;

const GRAVITY = 9.81;
const ITERATIONS = 28;
const DAMPING = 0.9985;
/** Najmniejszy odstęp cząstek (ułamek skoku): ogniwa mogą się zsunąć, ale nie na zero. */
const MIN_SPACING = 0.55;
const SLEEP_STEPS = 90;
const SLEEP_SPEED = 0.04; // m/s (leżący łańcuch „ziarni” na milimetry: to już spoczynek)

/**
 * Łańcuch jako cząstki z więzami odległości (Verlet): jedna cząstka na ogniwo, odcinek między cząstkami to ogniwo.
 * Końce można przypiąć (do zaczepu i do ciała), odcinek można zerwać (łańcuch rozpada się na dwa kawałki, każdy
 * zawieszony na swoim końcu). Zderza się z polem gęstości (słup, grunt), zasypia po uspokojeniu. Czysta logika,
 * bez Three.js. Nie przenosi obciążenia (ciężki cel niesie osobna lina), więc nie rozciąga się pod ciężarem.
 */
export class VerletChain {
  readonly n: number;
  readonly pitch: number;
  readonly pos: Float64Array;
  readonly prev: Float64Array;
  /** Położenia z końca poprzedniego kroku (do wykrywania spoczynku). */
  private readonly last: Float64Array;
  /** 1 = odcinek i→i+1 zerwany. */
  readonly broken: Uint8Array;
  startHeld = false;
  endHeld = false;
  readonly start = { x: 0, y: 0, z: 0 };
  readonly end = { x: 0, y: 0, z: 0 };
  /** Rośnie przy każdym kroku, w którym coś się poruszyło (render odświeża siatkę tylko wtedy). */
  version = 0;
  asleep = false;
  private calm = 0;

  /** Łańcuch wisi pionowo w dół od `anchor`, `links` ogniw (links+1 cząstek). */
  constructor(anchor: Vec3, links: number, pitch = LINK_PITCH) {
    this.n = links + 1;
    this.pitch = pitch;
    this.pos = new Float64Array(this.n * 3);
    this.prev = new Float64Array(this.n * 3);
    this.last = new Float64Array(this.n * 3);
    this.broken = new Uint8Array(links);
    for (let i = 0; i < this.n; i++) {
      this.pos[i * 3] = anchor.x;
      this.pos[i * 3 + 1] = anchor.y - i * pitch;
      this.pos[i * 3 + 2] = anchor.z;
    }
    this.prev.set(this.pos);
    this.last.set(this.pos);
    this.start.x = anchor.x; this.start.y = anchor.y; this.start.z = anchor.z;
    this.startHeld = true;
  }

  /** Całkowita długość nienaruszonego łańcucha (m). */
  get length(): number {
    return (this.n - 1) * this.pitch;
  }

  /** Czy wszystkie ogniwa są całe. */
  get intact(): boolean {
    for (let i = 0; i < this.broken.length; i++) if (this.broken[i]) return false;
    return true;
  }

  wake(): void {
    this.asleep = false;
    this.calm = 0;
  }

  setStart(p: Vec3 | null): void {
    if (!p) {
      if (this.startHeld) this.wake();
      this.startHeld = false;
      return;
    }
    if (!this.startHeld || Math.abs(p.x - this.start.x) + Math.abs(p.y - this.start.y) + Math.abs(p.z - this.start.z) > 5e-4) this.wake();
    this.start.x = p.x; this.start.y = p.y; this.start.z = p.z;
    this.startHeld = true;
  }

  setEnd(p: Vec3 | null): void {
    if (!p) {
      if (this.endHeld) this.wake();
      this.endHeld = false;
      return;
    }
    if (!this.endHeld || Math.abs(p.x - this.end.x) + Math.abs(p.y - this.end.y) + Math.abs(p.z - this.end.z) > 5e-4) this.wake();
    this.end.x = p.x; this.end.y = p.y; this.end.z = p.z;
    this.endHeld = true;
  }

  /** Zrywa ogniwo `seg` (odcinek między cząstkami seg i seg+1). */
  breakSegment(seg: number): void {
    if (seg < 0 || seg >= this.broken.length) return;
    this.broken[seg] = 1;
    this.wake();
  }

  /** Szarpnięcie: zmienia prędkość cząstek wokół ogniwa `seg` o (vx,vy,vz), z zanikiem ku sąsiadom. */
  kick(seg: number, vx: number, vy: number, vz: number, dt: number): void {
    for (let d = -2; d <= 3; d++) {
      const i = seg + d;
      if (i < 0 || i >= this.n) continue;
      const w = d === 0 || d === 1 ? 1 : d === -1 || d === 2 ? 0.5 : 0.2;
      this.prev[i * 3] = this.prev[i * 3]! - vx * w * dt;
      this.prev[i * 3 + 1] = this.prev[i * 3 + 1]! - vy * w * dt;
      this.prev[i * 3 + 2] = this.prev[i * 3 + 2]! - vz * w * dt;
    }
    this.wake();
  }

  private pinned(i: number): boolean {
    return (i === 0 && this.startHeld) || (i === this.n - 1 && this.endHeld);
  }

  /** Krok symulacji (stały dt). `field` – świat do kolizji (opcjonalnie). */
  step(dt: number, field: DensityField | null): void {
    if (this.asleep) return;
    const { n, pos, prev } = this;
    const g = GRAVITY * dt * dt;
    let moving = 0;
    for (let i = 0; i < n; i++) {
      if (this.pinned(i)) continue;
      for (let a = 0; a < 3; a++) {
        const k = i * 3 + a;
        const v = (pos[k]! - prev[k]!) * DAMPING;
        prev[k] = pos[k]!;
        pos[k] = pos[k]! + v + (a === 1 ? -g : 0);
      }
    }
    this.applyPins();
    for (let it = 0; it < ITERATIONS; it++) {
      for (let s = 0; s < n - 1; s++) this.relax(it & 1 ? n - 2 - s : s);
      this.applyPins();
    }
    if (field) this.collide(field);
    // Ruch = zmiana położenia względem poprzedniego kroku. Leżący łańcuch dostaje co krok grawitację i zaraz odpychanie od
    // podłoża, więc jego prędkość „wewnętrzna” nie jest zerowa, ale położenie się nie zmienia.
    for (let i = 0; i < n; i++) {
      if (this.pinned(i)) continue;
      const dx = pos[i * 3]! - this.last[i * 3]!, dy = pos[i * 3 + 1]! - this.last[i * 3 + 1]!, dz = pos[i * 3 + 2]! - this.last[i * 3 + 2]!;
      moving = Math.max(moving, Math.hypot(dx, dy, dz) / dt);
    }
    this.last.set(pos);
    this.version++;
    // Zasypianie: spokojny łańcuch nie kosztuje CPU i nie odświeża siatki. Przypięte końce budzą go przez setStart/setEnd.
    if (moving < SLEEP_SPEED) {
      if (++this.calm >= SLEEP_STEPS) this.asleep = true;
    } else this.calm = 0;
  }

  private applyPins(): void {
    if (this.startHeld) {
      this.pos[0] = this.start.x; this.pos[1] = this.start.y; this.pos[2] = this.start.z;
      this.prev[0] = this.start.x; this.prev[1] = this.start.y; this.prev[2] = this.start.z;
    }
    if (this.endHeld) {
      const k = (this.n - 1) * 3;
      this.pos[k] = this.end.x; this.pos[k + 1] = this.end.y; this.pos[k + 2] = this.end.z;
      this.prev[k] = this.end.x; this.prev[k + 1] = this.end.y; this.prev[k + 2] = this.end.z;
    }
  }

  /** Więz odległości odcinka i→i+1 (pominięty, gdy zerwany); przypięta cząstka się nie rusza. */
  private relax(i: number): void {
    if (this.broken[i]) return;
    const { pos } = this;
    const a = i * 3, b = a + 3;
    const dx = pos[b]! - pos[a]!, dy = pos[b + 1]! - pos[a + 1]!, dz = pos[b + 2]! - pos[a + 2]!;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-9) return;
    // Łańcuch nie opiera się ściskaniu: ogniwa wsuwają się w siebie (zwija się w stos), dopóki odstęp nie spadnie do
    // MIN_SPACING skoku. Rozciągnięcie ponad skok jest zawsze korygowane (nierozciągliwy).
    if (dist >= this.pitch * MIN_SPACING && dist <= this.pitch) return;
    const target = dist > this.pitch ? this.pitch : this.pitch * MIN_SPACING;
    const wa = this.pinned(i) ? 0 : 1;
    const wb = this.pinned(i + 1) ? 0 : 1;
    if (wa + wb === 0) return;
    const diff = (dist - target) / dist / (wa + wb);
    pos[a] = pos[a]! + dx * diff * wa; pos[a + 1] = pos[a + 1]! + dy * diff * wa; pos[a + 2] = pos[a + 2]! + dz * diff * wa;
    pos[b] = pos[b]! - dx * diff * wb; pos[b + 1] = pos[b + 1]! - dy * diff * wb; pos[b + 2] = pos[b + 2]! - dz * diff * wb;
  }

  /** Wypchnięcie cząstek z materiału (słup, grunt) wzdłuż gradientu gęstości; składowa normalna prędkości znika, styczna jest tłumiona. */
  private collide(f: DensityField): void {
    const { pos, prev } = this;
    for (let i = 0; i < this.n; i++) {
      if (this.pinned(i)) continue;
      const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
      const d = f.sample(x, y, z);
      if (d < ISO) continue;
      const g = f.gradient(x, y, z);
      let nx = -g[0], ny = -g[1], nz = -g[2];
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-8) {
        nx = 0; ny = 1; nz = 0;
      } else {
        nx /= l; ny /= l; nz /= l;
      }
      const push = Math.max(0.002, (Math.min(d, 1) - ISO) * f.cell * 1.5);
      pos[i * 3] = x + nx * push; pos[i * 3 + 1] = y + ny * push; pos[i * 3 + 2] = z + nz * push;
      // Prędkość z różnicy położeń: usuń składową normalną, stycznej zostaw 60% (tarcie).
      const vx = pos[i * 3]! - prev[i * 3]!, vy = pos[i * 3 + 1]! - prev[i * 3 + 1]!, vz = pos[i * 3 + 2]! - prev[i * 3 + 2]!;
      const vn = vx * nx + vy * ny + vz * nz;
      const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
      prev[i * 3] = pos[i * 3]! - tx * 0.6;
      prev[i * 3 + 1] = pos[i * 3 + 1]! - ty * 0.6;
      prev[i * 3 + 2] = pos[i * 3 + 2]! - tz * 0.6;
    }
  }

  /**
   * Najbliższe trafienie promienia w nienaruszone ogniwo (kapsuła o promieniu `LINK_HIT_RADIUS` wzdłuż odcinka).
   * Zwraca trafienie z materiałem stal i grubością drutu; `chainSeg` ustawia wywołujący (identyfikator łańcucha).
   */
  raycast(o: Vec3, d: Vec3, maxDist: number): (SurfaceHit & { seg: number }) | null {
    const { pos } = this;
    let best: (SurfaceHit & { seg: number }) | null = null;
    const R = LINK_HIT_RADIUS;
    for (let i = 0; i < this.n - 1; i++) {
      if (this.broken[i]) continue;
      const ax = pos[i * 3]!, ay = pos[i * 3 + 1]!, az = pos[i * 3 + 2]!;
      const ux = pos[i * 3 + 3]! - ax, uy = pos[i * 3 + 4]! - ay, uz = pos[i * 3 + 5]! - az;
      const wx = o.x - ax, wy = o.y - ay, wz = o.z - az;
      const b = d.x * ux + d.y * uy + d.z * uz;
      const c = ux * ux + uy * uy + uz * uz;
      const dd = d.x * wx + d.y * wy + d.z * wz;
      const e = ux * wx + uy * wy + uz * wz;
      const denom = c - b * b; // a = 1 (kierunek jednostkowy)
      let s = denom > 1e-12 ? (e - b * dd) / denom : 0;
      s = Math.min(1, Math.max(0, s));
      const t = b * s - dd; // punkt promienia najbliższy punktowi odcinka s
      if (t < 0) continue; // najbliższe zbliżenie za początkiem promienia
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      const qx = ax + ux * s, qy = ay + uy * s, qz = az + uz * s;
      const dist = Math.hypot(px - qx, py - qy, pz - qz);
      if (dist > R) continue;
      const t0 = Math.max(0, t - Math.sqrt(R * R - dist * dist));
      if (t0 > maxDist || (best && t0 >= best.distance)) continue;
      let nx = o.x + d.x * t0 - qx, ny = o.y + d.y * t0 - qy, nz = o.z + d.z * t0 - qz;
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9) {
        nx = -d.x; ny = -d.y; nz = -d.z;
      } else {
        nx /= nl; ny /= nl; nz /= nl;
      }
      best = {
        point: { x: o.x + d.x * t0, y: o.y + d.y * t0, z: o.z + d.z * t0 },
        normal: { x: nx, y: ny, z: nz },
        materialId: "steel",
        distance: t0,
        thickness: WIRE_THICKNESS,
        seg: i,
      };
    }
    return best;
  }
}
