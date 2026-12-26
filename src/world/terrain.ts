/**
 * Duży teren jako mapa wysokości (docs/VALLEY.md): siatka 1 m z pomiarów, a wokół lejów drobniejsza (`FINE` podziałów na metr), tworzona dopiero
 * tam, gdzie coś ją zmieniło. Pole gęstości 2,5 cm dla 1 km² zajęłoby terabajty, więc grunt poza budynkami jest powierzchnią, a nie bryłą.
 * Czysty kod: bez DOM i Three.js. Układ: x = wschód, z = południe, y = wysokość nad podstawą mapy (m).
 */
import type { Vec3 } from "../core";

/** Podziałów metra w odświeżonym kaflu (25 cm). */
export const FINE = 4;
/** Bok kafla (m). */
export const TILE = 32;
const FN = TILE * FINE + 1;

/** Drobny kafel: wysokość i odsłonięta ziemia (0..1), węzły wspólne z sąsiadem na krawędzi. */
export interface FineTile { h: Float32Array; bare: Float32Array }
export interface TerrainRect { x0: number; z0: number; x1: number; z1: number }

export interface CraterShape {
  /** Średnica pozorna (m), mierzona na poziomie gruntu sprzed wybuchu. */
  diameterM: number;
  depthM: number;
}

export class Terrain {
  readonly tx: number;
  readonly tz: number;
  readonly fine = new Map<number, FineTile>();
  /** Najwyższy i najniższy punkt kafla (m): promień nad nim nie wymaga marszu. */
  private readonly top: Float32Array;

  constructor(
    /** Węzły siatki 1 m (boki to wielokrotności `TILE`; ostatni metr powtarza brzeg). */
    readonly nx: number,
    readonly nz: number,
    readonly base: Float32Array,
  ) {
    if (nx % TILE || nz % TILE || base.length !== nx * nz) throw new Error("Terrain: zły rozmiar siatki");
    this.tx = nx / TILE; this.tz = nz / TILE;
    this.top = new Float32Array(this.tx * this.tz);
    for (let t = 0; t < this.top.length; t++) this.retop(t);
  }

  private retop(t: number): void {
    const f = this.fine.get(t);
    let m = -Infinity;
    if (f) for (const v of f.h) m = Math.max(m, v);
    else {
      const i0 = (t % this.tx) * TILE, k0 = Math.floor(t / this.tx) * TILE;
      for (let k = 0; k <= TILE; k++) for (let i = 0; i <= TILE; i++) m = Math.max(m, this.node(i0 + i, k0 + k));
    }
    this.top[t] = m;
  }

  private node(i: number, k: number): number {
    return this.base[Math.min(this.nx - 1, Math.max(0, i)) + this.nx * Math.min(this.nz - 1, Math.max(0, k))]!;
  }

  inside(x: number, z: number): boolean { return x >= 0 && z >= 0 && x < this.nx && z < this.nz; }
  tileAt(x: number, z: number): number {
    return Math.min(this.tx - 1, Math.max(0, Math.floor(x / TILE))) + this.tx * Math.min(this.tz - 1, Math.max(0, Math.floor(z / TILE)));
  }

  /** Wysokość z pomiaru, dwuliniowo. */
  private coarse(x: number, z: number): number {
    const i = Math.floor(x), k = Math.floor(z), u = x - i, w = z - k;
    return (this.node(i, k) * (1 - u) + this.node(i + 1, k) * u) * (1 - w) + (this.node(i, k + 1) * (1 - u) + this.node(i + 1, k + 1) * u) * w;
  }

  private sampleFine(a: Float32Array, x: number, z: number): number {
    const fx = Math.min(FN - 1.001, Math.max(0, (x - Math.floor(x / TILE) * TILE) * FINE)), fz = Math.min(FN - 1.001, Math.max(0, (z - Math.floor(z / TILE) * TILE) * FINE));
    const i = Math.floor(fx), k = Math.floor(fz), u = fx - i, w = fz - k, o = i + FN * k;
    return (a[o]! * (1 - u) + a[o + 1]! * u) * (1 - w) + (a[o + FN]! * (1 - u) + a[o + FN + 1]! * u) * w;
  }

  height(x: number, z: number): number {
    if (this.fine.size > 0 && this.inside(x, z)) {
      const f = this.fine.get(this.tileAt(x, z));
      if (f) return this.sampleFine(f.h, x, z);
    }
    return this.coarse(x, z);
  }

  /** Odsłonięta ziemia (0 = darń, 1 = świeży lej). */
  bareAt(x: number, z: number): number {
    if (!this.inside(x, z)) return 0;
    const f = this.fine.get(this.tileAt(x, z));
    return f ? this.sampleFine(f.bare, x, z) : 0;
  }

  normal(x: number, z: number, e = 0.25): Vec3 {
    const dx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e), dz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e), l = Math.hypot(dx, 1, dz);
    return { x: -dx / l, y: 1 / l, z: -dz / l };
  }

  /** Pierwsze przecięcie promienia z powierzchnią od góry (m wzdłuż jednostkowego `d`) albo null. */
  raycast(o: Vec3, d: Vec3, maxDist: number): number | null {
    let t = 0, gap = o.y - this.height(o.x, o.z);
    if (gap < 0) return null; // start pod ziemią: nie ma wejścia od góry
    while (t < maxDist) {
      const x = o.x + d.x * t, z = o.z + d.z * t, y = o.y + d.y * t;
      let step: number;
      if (!this.inside(x, z)) step = 4;
      else {
        // Nad szczytem kafla: skok do jego krawędzi albo do wysokości szczytu.
        const over = y - this.top[this.tileAt(x, z)]!;
        if (over > 0) {
          const ex = d.x > 1e-9 ? (Math.floor(x / TILE) + 1) * TILE - x : d.x < -1e-9 ? x - Math.floor(x / TILE) * TILE : Infinity;
          const ez = d.z > 1e-9 ? (Math.floor(z / TILE) + 1) * TILE - z : d.z < -1e-9 ? z - Math.floor(z / TILE) * TILE : Infinity;
          const edge = Math.min(ex / Math.abs(d.x || 1), ez / Math.abs(d.z || 1)) + 0.02;
          step = Math.max(0.05, Math.min(edge, d.y < 0 ? over / -d.y + 0.01 : Infinity));
        } else step = Math.max(0.1, Math.min(1, gap * 0.4));
      }
      const t1 = Math.min(maxDist, t + step), g = o.y + d.y * t1 - this.height(o.x + d.x * t1, o.z + d.z * t1);
      if (g <= 0) {
        let lo = t, hi = t1;
        for (let n = 0; n < 18; n++) { const m = (lo + hi) / 2; if (o.y + d.y * m - this.height(o.x + d.x * m, o.z + d.z * m) <= 0) hi = m; else lo = m; }
        return hi;
      }
      gap = g; t = t1;
    }
    return null;
  }

  /** Drobny kafel do zmian (z pomiaru, gdy go jeszcze nie ma). */
  private refine(t: number): FineTile {
    let f = this.fine.get(t);
    if (!f) {
      f = { h: new Float32Array(FN * FN), bare: new Float32Array(FN * FN) };
      const x0 = (t % this.tx) * TILE, z0 = Math.floor(t / this.tx) * TILE;
      for (let k = 0; k < FN; k++) for (let i = 0; i < FN; i++) f.h[i + FN * k] = this.coarse(x0 + i / FINE, z0 + k / FINE);
      this.fine.set(t, f);
    }
    return f;
  }

  /** Zmienia węzły w prostokącie; `fn` dostaje położenie, wysokość i odsłonięcie, a zwraca nowe. Zwraca zmienione kafle. */
  edit(r: TerrainRect, fn: (x: number, z: number, h: number, bare: number) => [number, number]): number[] {
    const out: number[] = [];
    const a0 = Math.max(0, Math.floor(r.x0 / TILE - 1e-6)), a1 = Math.min(this.tx - 1, Math.floor(r.x1 / TILE)), b0 = Math.max(0, Math.floor(r.z0 / TILE - 1e-6)), b1 = Math.min(this.tz - 1, Math.floor(r.z1 / TILE));
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
      const t = a + this.tx * b, f = this.refine(t), x0 = a * TILE, z0 = b * TILE;
      const i0 = Math.max(0, Math.ceil((r.x0 - x0) * FINE)), i1 = Math.min(FN - 1, Math.floor((r.x1 - x0) * FINE)), k0 = Math.max(0, Math.ceil((r.z0 - z0) * FINE)), k1 = Math.min(FN - 1, Math.floor((r.z1 - z0) * FINE));
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
        const o = i + FN * k, v = fn(x0 + i / FINE, z0 + k / FINE, f.h[o]!, f.bare[o]!);
        f.h[o] = v[0]; f.bare[o] = v[1];
      }
      this.retop(t);
      out.push(t);
    }
    return out;
  }

  /**
   * Lej o średnicy i głębokości pozornej: misa paraboliczna do poziomu gruntu na brzegu, wał z wyrzuconej ziemi (objętość wału = `RIM_SHARE`
   * objętości misy) i cienka warstwa ziemi dalej. `rough` 0..1 z szumu łamie okrąg. Nowy lej w starym pogłębia go względem obecnej powierzchni.
   */
  crater(x: number, z: number, s: CraterShape, rough: (a: number, b: number) => number = () => 0.5): number[] {
    const R = s.diameterM / 2, L = 2.6 * R;
    // Wał: h(r) = H·exp(−((r − R)/w)²) dla r > R; objętość ≈ 2π·H·w·(R·√π/2 + w/2), misa: π·R²·D/2.
    const w = 0.35 * R, H = (RIM_SHARE * Math.PI * R * R * s.depthM * 0.5) / (2 * Math.PI * w * ((R * Math.sqrt(Math.PI)) / 2 + w / 2));
    const y0 = this.height(x, z);
    return this.edit({ x0: x - L, z0: z - L, x1: x + L, z1: z + L }, (px, pz, h, bare) => {
      const n = rough(px, pz) - 0.5, r = Math.hypot(px - x, pz - z) * (1 + 0.22 * n);
      if (r >= L) return [h, bare];
      const q = r / R;
      let nh = h;
      // Na stoku misa trzyma się miejscowej powierzchni, a dno wyrównuje się do punktu wybuchu.
      if (q < 1) nh = h - s.depthM * (1 - q * q) * (0.9 + 0.2 * (n + 0.5)) - 0.25 * (1 - q) * (h - y0);
      else nh = h + H * Math.exp(-(((r - R) / w) ** 2)) * (0.6 + 0.8 * (n + 0.5));
      const cover = q < 1.25 ? 1 : Math.max(0, 1 - (q - 1.25) / 1.35) * (0.35 + 1.1 * (n + 0.5));
      return [nh, Math.max(bare, Math.min(1, cover))];
    });
  }

  /** Wycinek wysokości dla wątku budynku: siatka `step` m od (x0, z0). */
  patch(x0: number, z0: number, w: number, d: number, step: number): Float32Array {
    const out = new Float32Array(w * d);
    for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) out[i + w * k] = this.height(x0 + i * step, z0 + k * step);
    return out;
  }
}
/** Jaka część ziemi z misy leży w wale; reszta leci dalej albo jest ubita. Kinney i Graham rozróżniają lej pozorny i rzeczywisty, udziału nie podają [P]. */
export const RIM_SHARE = 0.4;

/**
 * Lej wybuchu na gruncie albo tuż nad nim lub pod nim: D = 0,8·W^⅓ (kg TNT, m; ok. 200 wybuchów na powierzchni, rozrzut 30%), głębokość ok. D/4
 * (Kinney i Graham za Luccioni, Ambrosini, docs/SOURCES.md). Pocisk wbity w ziemię (zapalnik ze zwłoką) kopie więcej: średnica i głębokość rosną
 * do `BURIED_K` przy ok. 0,5 m/kg^⅓ [P]. Nad ziemią lej maleje i znika od 0,3 m/kg^⅓ [P].
 */
export function craterFor(tntKg: number, heightM: number): CraterShape | null {
  const c = Math.cbrt(tntKg), z = heightM / c;
  if (z > 0.3) return null;
  const up = z > 0 ? 1 - z / 0.3 : 1, down = Math.min(1, Math.max(0, -z) / 0.5);
  return { diameterM: c * (0.8 * up + (BURIED_K.d - 0.8) * down), depthM: c * (0.2 * up + (BURIED_K.h - 0.2) * down) };
}
export const BURIED_K = { d: 1.75, h: 0.48 };
