import { ISO_D } from "./field";
import type { DensityField } from "./field";
import type { Bounds } from "./field";

/**
 * Przejezdność terenu dla chodzących zombie (gracz: `walkworld.ts`) wprost z pola gęstości, bez osobnej mapy:
 * - `WalkColumns`: dla każdej kolumny węzłów (x, z) wysokość podłogi, nad którą jest co najmniej `clearM` wolnego miejsca
 *   (poziom 0 = najniższa taka podłoga, wyżej kolejne piętra: `levels`, tylko w polach wyższych niż `STOREYS_FROM_M`). Kraty, mury i niskie sklepienia nie mają takiej podłogi (NaN). Po zniszczeniu przeliczamy tylko kolumny
 *   w zmienionym obszarze (`update`): wybita dziura w murze od razu staje się przejściem.
 * - `NavGrid`: komórki 25 cm (podłoga = najwyższa kolumna, gdy różnica wysokości w komórce ≤ stopień), zwężone o jedną komórkę od
 *   przeszkód (postać ma promień), i pole odległości od celu (Dijkstra, 8 sąsiadów, stopień ≤ `stepM`) do prowadzenia zombie.
 *   Komórka ma tyle poziomów co kolumny; sąsiednie komórki łączą się po wysokości podłogi, nie po numerze poziomu, więc schody prowadzą na piętro
 *   bez żadnego opisu mapy. Numer komórki = rzut + `size` · poziom; poziom wybiera wysokość stóp `y` (bez niej: najniższy).
 * Czyste (bez DOM i Three.js); testy `navgrid`.
 */
const STOREYS_FROM_M = 5, STOREYS = 3;

/**
 * Kolejka przeliczania przejezdności: obszary zmian zamienione na kafle stałej siatki (`TILE` węzłów), każdy najwyżej raz w kolejce. Po serii
 * wybuchów te same miejsca były liczone wielokrotnie, a jeden duży kafel z leżącymi bryłami trwał 20–30 ms przy budżecie 3 ms na klatkę.
 * Kolejność kafli nie zmienia wyniku: `rebuildBounds` obejmuje też brzegowe komórki sąsiedniego kafla.
 */
const TILE = 20;
export class TileQueue {
  private keys = new Set<number>();
  constructor(private readonly nx: number, private readonly nz: number) {}
  get size(): number { return this.keys.size; }
  clear(): void { this.keys.clear(); }
  /** Zmieniony obszar pola (węzły) z zapasem `pad`. */
  add(b: Bounds, pad = 2): void {
    const i0 = Math.max(0, Math.floor((b.i0 - pad) / TILE)), k0 = Math.max(0, Math.floor((b.k0 - pad) / TILE));
    const i1 = Math.min(Math.ceil(this.nx / TILE) - 1, Math.floor((b.i1 + pad) / TILE)), k1 = Math.min(Math.ceil(this.nz / TILE) - 1, Math.floor((b.k1 + pad) / TILE));
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) this.keys.add(i + 65536 * k);
  }
  /** Przelicza najdłużej czekający kafel; false = kolejka pusta. */
  step(cols: WalkColumns, nav: NavGrid): boolean {
    const key = this.keys.values().next().value;
    if (key === undefined) return false;
    this.keys.delete(key);
    const i0 = (key % 65536) * TILE, k0 = Math.floor(key / 65536) * TILE;
    cols.update(i0, k0, i0 + TILE, k0 + TILE);
    nav.rebuildBounds({ i0, j0: 0, k0, i1: i0 + TILE - 1, j1: 0, k1: k0 + TILE - 1 });
    return true;
  }
}
export class WalkColumns {
  /** Najniższa podłoga; `floors[l]` = podłoga poziomu `l` (NaN = nie ma). */
  readonly floor: Float32Array;
  readonly levels: number;
  readonly floors: Float32Array[];
  readonly nx: number;
  readonly nz: number;
  readonly cell: number;
  /**
   * Leżące bryły (gruz, belki: `BodySolids.solidIn`) nad prostokątem w metrach: materiał jak w polu, więc sterta jest stopniem albo przeszkodą.
   * Zmianę położenia brył zgłasza się jak zmianę pola (`updateBounds`).
   */
  extra: ((x0: number, z0: number, x1: number, z1: number) => { y0: number; y1: number; column: (x: number, z: number) => boolean; at: (y: number) => boolean } | null) | null = null;
  constructor(readonly f: DensityField, readonly clearM = 1.6) {
    this.nx = f.nx;
    this.nz = f.nz;
    this.cell = f.cell;
    this.levels = f.ny * f.cell > STOREYS_FROM_M ? STOREYS : 1;
    this.floors = Array.from({ length: this.levels }, () => new Float32Array(f.nx * f.nz).fill(NaN));
    this.floor = this.floors[0]!;
    this.update(0, 0, f.nx, f.nz);
  }

  /** Przelicza kolumny [i0, i1) × [k0, k1). */
  update(i0: number, k0: number, i1: number, k1: number): void {
    const f = this.f, nx = f.nx, ny = f.ny, d = f.dens, c = f.cell;
    const need = Math.round(this.clearM / c);
    i0 = Math.max(0, i0); k0 = Math.max(0, k0); i1 = Math.min(nx, i1); k1 = Math.min(f.nz, k1);
    const x = i1 > i0 && k1 > k0 ? this.extra?.(i0 * c, k0 * c, i1 * c, k1 * c) ?? null : null;
    for (let k = k0; k < k1; k++)
      for (let i = i0; i < i1; i++) {
        let floorJ = -1, run = 0, level = 0;
        const over = x !== null && x.column(i * c, k * c), j0 = over ? x!.y0 / c : 0, j1 = over ? x!.y1 / c : -1;
        for (let j = 0; j < ny; j++) {
          if (d[i + nx * (j + ny * k)]! >= ISO_D || (j >= j0 && j <= j1 && x!.at(j * c))) { floorJ = j; run = 0; }
          else if (floorJ >= 0 && ++run === need) { this.floors[level]![i + nx * k] = (floorJ + 0.5) * c; if (++level === this.levels) break; }
        }
        for (; level < this.levels; level++) this.floors[level]![i + nx * k] = NaN;
      }
  }

  updateBounds(b: Bounds, pad = 2): void {
    this.update(b.i0 - pad, b.k0 - pad, b.i1 + pad, b.k1 + pad);
  }

  /** Podłoga kolumny o numerze `n` najbliższa wysokości `y`. */
  near(n: number, y: number): number {
    let best = NaN, d = Infinity;
    for (const f of this.floors) { const v = f[n]!, q = Math.abs(v - y); if (q < d) { d = q; best = v; } }
    return best;
  }
  /** Podłoga kolumny pod punktem (m) albo NaN; `y`: z kilku poziomów najbliższy tej wysokości. */
  at(x: number, z: number, y?: number): number {
    const i = Math.floor(x / this.cell + 0.5), k = Math.floor(z / this.cell + 0.5);
    if (i < 0 || k < 0 || i >= this.nx || k >= this.nz) return NaN;
    const n = i + this.nx * k;
    return y === undefined || this.levels === 1 ? this.floor[n]! : this.near(n, y);
  }
}

/** `y` w zapytaniach bywa wysokością stóp albo oczu (1,6 m wyżej): najlepsza podłoga leży tyle poniżej `y`; dalej niż `Y_REACH` to inne piętro. */
const Y_BIAS = 0.65, Y_REACH = 1.4;
const SQ2 = Math.SQRT2;
const N8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQ2], [1, -1, SQ2], [-1, 1, SQ2], [-1, -1, SQ2]] as const;

export class NavGrid {
  readonly w: number;
  readonly h: number;
  /** Liczba komórek w rzucie. */
  readonly size: number;
  /** Podłoga komórki (m) albo NaN (nieprzejezdna). */
  readonly floor: Float32Array;
  /** Odległość drogi do celu (m); Infinity = brak drogi. */
  readonly dist: Float32Array;
  private heap: Int32Array;
  goal = -1;

  constructor(readonly cols: WalkColumns, readonly res = 0.25, readonly stepM = 0.42) {
    this.w = Math.floor((cols.nx * cols.cell) / res);
    this.h = Math.floor((cols.nz * cols.cell) / res);
    this.size = this.w * this.h;
    this.floor = new Float32Array(this.size * cols.levels).fill(NaN);
    this.dist = new Float32Array(this.size * cols.levels).fill(Infinity);
    this.heap = new Int32Array(this.size * cols.levels * 8 + 16);
    this.rebuild(0, 0, this.w, this.h);
  }

  /** Przelicza komórki w prostokącie [x0, x1) × [z0, z1) (indeksy komórek) z kolumn; zwężenie od przeszkód o jedną komórkę. */
  rebuild(x0: number, z0: number, x1: number, z1: number): void {
    const { cols, res } = this, L = cols.levels;
    const per = Math.round(res / cols.cell);
    x0 = Math.max(0, x0 - 1); z0 = Math.max(0, z0 - 1); x1 = Math.min(this.w, x1 + 1); z1 = Math.min(this.h, z1 + 1);
    const raw = (cx: number, cz: number, l: number): number => {
      if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return NaN;
      const seed = cols.floors[l]![cx * per + cols.nx * cz * per]!;
      if (!(seed === seed)) return NaN;
      let lo = Infinity, hi = -Infinity;
      for (let k = cz * per; k < (cz + 1) * per; k++)
        for (let i = cx * per; i < (cx + 1) * per; i++) {
          const v = L === 1 ? cols.floor[i + cols.nx * k]! : cols.near(i + cols.nx * k, seed);
          if (!(v === v)) return NaN;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      return hi - lo <= this.stepM ? hi : NaN;
    };
    // Surowe komórki z zapasem jednej komórki (zwężenie potrzebuje sąsiadów spoza prostokąta).
    const W = x1 - x0 + 2, H = z1 - z0 + 2;
    const r = Array.from({ length: L }, () => new Float32Array(W * H));
    for (let l = 0; l < L; l++) for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) r[l]![x + W * z] = raw(x0 - 1 + x, z0 - 1 + z, l);
    for (let l = 0; l < L; l++)
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const me = r[l]![x - x0 + 1 + W * (z - z0 + 1)]!;
        let ok = me === me;
        for (let dz = -1; ok && dz <= 1; dz++)
          for (let dx = -1; ok && dx <= 1; dx++) {
            const n = x - x0 + 1 + dx + W * (z - z0 + 1 + dz);
            let near = false;
            for (let q = 0; q < L; q++) if (Math.abs(r[q]![n]! - me) <= this.stepM * 2) near = true;
            if (!near) ok = false;
          }
        this.floor[x + this.w * z + this.size * l] = ok ? me : NaN;
      }
  }

  rebuildBounds(b: Bounds): void {
    const c = this.cols.cell, k = c / this.res;
    this.rebuild(Math.floor(b.i0 * k) - 1, Math.floor(b.k0 * k) - 1, Math.ceil(b.i1 * k) + 1, Math.ceil(b.k1 * k) + 1);
  }

  /** Środek komórki i jej podłoga (m). */
  point(c: number): { x: number; y: number; z: number } {
    const p = c % this.size;
    return { x: ((p % this.w) + 0.5) * this.res, y: this.floor[c]!, z: (Math.floor(p / this.w) + 0.5) * this.res };
  }
  /** Poziom komórki `p` (numer w rzucie), którego podłoga jest najbliżej `y`; bez przejezdnego poziomu zwraca `p`. */
  private levelAt(p: number, y: number | undefined): number {
    if (this.cols.levels === 1) return p;
    let best = p, bd = Infinity;
    for (let c = p; c < this.floor.length; c += this.size) {
      const f = this.floor[c]!, d = y === undefined ? f : Math.abs(f - y + Y_BIAS);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  cellOf(x: number, z: number, y?: number): number {
    const cx = Math.floor(x / this.res), cz = Math.floor(z / this.res);
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return -1;
    return this.levelAt(cx + this.w * cz, y);
  }

  walkable(c: number): boolean {
    return c >= 0 && this.floor[c]! === this.floor[c]!;
  }

  /** Najbliższa przejezdna komórka (spirala do `maxR` komórek) albo −1; z `y` najpierw na tym piętrze, a gdy go tu nie ma, na dowolnym. */
  nearestWalkable(x: number, z: number, maxR = 8, y?: number): number {
    if (y !== undefined && this.cols.levels > 1) { const c = this.nearest(x, z, maxR, y); if (c >= 0) return c; }
    return this.nearest(x, z, maxR);
  }
  private nearest(x: number, z: number, maxR: number, y?: number): number {
    const cx = Math.floor(x / this.res), cz = Math.floor(z / this.res);
    for (let r = 0; r <= maxR; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x2 = cx + dx, z2 = cz + dz;
          if (x2 < 0 || z2 < 0 || x2 >= this.w || z2 >= this.h) continue;
          const c = this.levelAt(x2 + this.w * z2, y);
          if (this.walkable(c) && (y === undefined || Math.abs(this.floor[c]! - y + Y_BIAS) < Y_REACH)) return c;
        }
    return -1;
  }

  private canStep(a: number, b: number): boolean {
    return this.walkable(b) && Math.abs(this.floor[a]! - this.floor[b]!) <= this.stepM;
  }

  /** Komórka w rzucie `p`, na którą da się wejść z komórki `a` (stopień ≤ `stepM`), albo −1. */
  private stepTo(a: number, p: number): number {
    if (this.cols.levels === 1) return this.canStep(a, p) ? p : -1;
    for (let c = p; c < this.floor.length; c += this.size) if (this.canStep(a, c)) return c;
    return -1;
  }

  /** Pole odległości od gracza (cel ruchu goniących zombie). */
  flow(goalX: number, goalZ: number, y?: number): void {
    this.goal = this.nearestWalkable(goalX, goalZ, 8, y);
    this.spread(this.goal, this.dist);
  }

  private aux: Float32Array | null = null;
  /** Odległości po drodze od punktu do `maxM` (Infinity dalej) w buforze pomocniczym, ważnym do następnego wywołania `reach` lub `path`. */
  reach(x: number, z: number, maxM: number, y?: number): Float32Array {
    const d = (this.aux ??= new Float32Array(this.dist.length));
    this.spread(this.nearestWalkable(x, z, 8, y), d, maxM);
    return d;
  }

  /** Droga z (x0, z0) do (x1, z1) jako punkty załamania (bez startu); null = brak drogi. */
  path(x0: number, z0: number, x1: number, z1: number, y0?: number, y1?: number): Array<{ x: number; y: number; z: number }> | null {
    const from = this.nearestWalkable(x0, z0, 3, y0), to = this.nearestWalkable(x1, z1, 8, y1), d = (this.aux ??= new Float32Array(this.dist.length));
    if (from < 0 || to < 0) return null;
    this.spread(to, d, Infinity, from);
    if (d[from] === Infinity) return null;
    const w = this.w, cells: number[] = [];
    for (let c = from; c !== to && cells.length < 4096;) {
      const p = c % this.size, cx = p % w, cz = (p - cx) / w;
      let best = c;
      for (const [dx, dz] of N8) {
        const x2 = cx + dx, z2 = cz + dz;
        if (x2 < 0 || z2 < 0 || x2 >= w || z2 >= this.h) continue;
        const n2 = this.stepTo(c, x2 + w * z2);
        if (n2 < 0 || d[n2]! >= d[best]!) continue;
        if (dx !== 0 && dz !== 0 && (this.stepTo(c, cx + dx + w * cz) < 0 || this.stepTo(c, cx + w * (cz + dz)) < 0)) continue;
        best = n2;
      }
      if (best === c) return null;
      cells.push(c = best);
    }
    // Wyprostowanie: z każdego punktu najdalsza komórka w przejezdnej linii prostej.
    const out: Array<{ x: number; y: number; z: number }> = [];
    let p = { x: x0, y: this.floor[from]!, z: z0 };
    for (let i = 0; i < cells.length;) {
      let j = i;
      while (j + 1 < cells.length) { const q = this.point(cells[j + 1]!); if (!this.lineWalkable(p.x, p.z, q.x, q.z, p.y, q.y)) break; j++; }
      out.push(p = this.point(cells[j]!));
      i = j + 1;
    }
    return out;
  }

  /** Dijkstra z kopcem binarnym od `goal`; dalej niż `maxM` nie idzie, a po dojściu do `until` kończy. */
  private spread(goal: number, dist: Float32Array, maxM = Infinity, until = -1): void {
    dist.fill(Infinity);
    if (goal < 0) return;
    const heap = this.heap;
    const key = (c: number) => dist[c]!;
    let size = 0;
    const push = (c: number): void => {
      let i = size++;
      heap[i] = c;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (key(heap[p]!) <= key(heap[i]!)) break;
        const t = heap[p]!; heap[p] = heap[i]!; heap[i] = t; i = p;
      }
    };
    const pop = (): number => {
      const top = heap[0]!;
      heap[0] = heap[--size]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < size && key(heap[l]!) < key(heap[m]!)) m = l;
        if (r < size && key(heap[r]!) < key(heap[m]!)) m = r;
        if (m === i) break;
        const t = heap[m]!; heap[m] = heap[i]!; heap[i] = t; i = m;
      }
      return top;
    };
    dist[goal] = 0;
    push(goal);
    const w = this.w;
    while (size > 0) {
      const c = pop();
      if (c === until) return;
      const p = c % this.size, cx = p % w, cz = (p - cx) / w, dc = dist[c]!;
      for (const [dx, dz, cost] of N8) {
        const x2 = cx + dx, z2 = cz + dz;
        if (x2 < 0 || z2 < 0 || x2 >= w || z2 >= this.h) continue;
        const n2 = this.stepTo(c, x2 + w * z2);
        if (n2 < 0) continue;
        if (dx !== 0 && dz !== 0 && (this.stepTo(c, cx + dx + w * cz) < 0 || this.stepTo(c, cx + w * (cz + dz)) < 0)) continue; // bez ścinania narożników
        const nd = dc + cost * this.res;
        if (nd < dist[n2]! && nd <= maxM) {
          dist[n2] = nd;
          if (size < heap.length) push(n2);
        }
      }
    }
  }

  /**
   * Kierunek ruchu po polu odległości z punktu (x, z): ku sąsiadowi o najmniejszej odległości (z wygładzeniem: średnia ważona spadkiem).
   * null, gdy punkt nie ma drogi do celu.
   */
  direction(x: number, z: number, y?: number): { x: number; z: number; dist: number } | null {
    let c = this.cellOf(x, z, y);
    if (!this.walkable(c) || this.dist[c] === Infinity) c = this.nearestWalkable(x, z, 2, y);
    if (c < 0 || this.dist[c] === Infinity) return null;
    const w = this.w, p = c % this.size, cx = p % w, cz = (p - cx) / w, d0 = this.dist[c]!;
    if (c === this.goal) return { x: 0, z: 0, dist: 0 };
    let vx = 0, vz = 0, best = Infinity, bx = 0, bz = 0;
    for (const [dx, dz, cost] of N8) {
      if (cx + dx < 0 || cz + dz < 0 || cx + dx >= w || cz + dz >= this.h) continue;
      const n2 = this.stepTo(c, cx + dx + w * (cz + dz));
      if (n2 < 0) continue;
      const dn = this.dist[n2]!;
      if (dn < best) { best = dn; bx = dx; bz = dz; }
      const drop = (d0 - dn) / cost;
      if (drop > 0) { vx += dx * drop; vz += dz * drop; }
    }
    if (best === Infinity) return null;
    // Środek komórki docelowej: postać nie zjeżdża na krawędź przejścia (wygładzony kierunek dodaje tylko składową).
    const tx = (cx + bx + 0.5) * this.res - x, tz = (cz + bz + 0.5) * this.res - z;
    const tl = Math.hypot(tx, tz) || 1, vl = Math.hypot(vx, vz) || 1;
    const ox = tx / tl + 0.5 * vx / vl, oz = tz / tl + 0.5 * vz / vl;
    const ol = Math.hypot(ox, oz) || 1;
    return { x: ox / ol, z: oz / ol, dist: d0 };
  }

  /** Prosta linia po komórkach przejezdnych bez skoków wysokości (krok co pół komórki); z `y1` musi też skończyć się na tym piętrze. */
  lineWalkable(x0: number, z0: number, x1: number, z1: number, y0?: number, y1?: number): boolean {
    const L = Math.hypot(x1 - x0, z1 - z0), steps = Math.ceil(L / (this.res * 0.5));
    let prev = this.cellOf(x0, z0, y0);
    if (!this.walkable(prev)) return false;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const cx = Math.floor((x0 + (x1 - x0) * t) / this.res), cz = Math.floor((z0 + (z1 - z0) * t) / this.res), p = cx + this.w * cz;
      if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return false;
      if (p !== prev % this.size && (prev = this.stepTo(prev, p)) < 0) return false;
    }
    return y1 === undefined || Math.abs(this.floor[prev]! - y1 + Y_BIAS) < Y_REACH;
  }
}

const PROBES: [number, number, number][] = (() => {
  const d: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const k = Math.SQRT1_2;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) d.push([a * k, -k, b * k]); // skosy w dół (posadzka pod krawędzią)
  return d;
})();

/**
 * Zderzenie kuli (środek, promień r) z polem gęstości dla ragdolli i odłamków: próbki na powierzchni kuli (6 osi i 4 skosy w dół)
 * i w środku; kierunek wypchnięcia = przeciwny do sumy kierunków próbek w materiale, głębokość = najmniejsze przesunięcie (krok r/4),
 * po którym próbka w kierunku materiału jest już w powietrzu. Materiał = gęstość ≥ 0,5 (jak powierzchnia siatki).
 */
export function fieldCollide(f: DensityField): (x: number, y: number, z: number, r: number) => { nx: number; ny: number; nz: number; depth: number } | null {
  return (x, y, z, r) => {
    let sx = 0, sy = 0, sz = 0, hits = 0;
    for (const [a, b, c] of PROBES) {
      if (f.sample(x + a * r, y + b * r, z + c * r) >= 0.5) { sx += a; sy += b; sz += c; hits++; }
    }
    const inside = f.sample(x, y, z) >= 0.5;
    if (!hits && !inside) return null;
    let l = Math.hypot(sx, sy, sz);
    if (l < 1e-6) { sx = 0; sy = -1; sz = 0; l = 1; } // otoczony materiałem: wypycha w górę
    const nx = -sx / l, ny = -sy / l, nz = -sz / l;
    const out = (t: number) => f.sample(x + nx * (t - r), y + ny * (t - r), z + nz * (t - r)) < 0.5;
    if (out(0) && !inside) return null; // materiał tylko z boku kuli, nie w kierunku wypchnięcia
    for (let k = 1; k <= 12; k++) {
      let hi = (k * r) / 4;
      if (!out(hi)) continue;
      let lo = hi - r / 4;
      for (let i = 0; i < 4; i++) { const m = (lo + hi) / 2; if (out(m)) hi = m; else lo = m; }
      return { nx, ny, nz, depth: hi };
    }
    return { nx, ny, nz, depth: 3 * r };
  };
}
