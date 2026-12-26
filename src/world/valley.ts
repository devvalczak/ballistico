/**
 * Dolina (docs/VALLEY.md): teren z pomiarów, rzeka, drzewa i stanowiska budynków we wspólnym układzie świata. Czysty kod: raycast, podłoże dla
 * gracza, lej i lista stanowisk w zasięgu wybuchu. Liczenie zniszczeń budynku: `render/sitehost.ts`, rysowanie: `render/valley/`.
 */
import type { SurfaceHit, Vec3 } from "../core";
import type { WalkWorld } from "../core/walker";
import { hash2, noise2 } from "../core/noise";
import { FieldWorld } from "./raycast";
import { Terrain, type CraterShape } from "./terrain";
import type { GroundPatch, SiteField } from "./sitefield";
import { HOUSES, buildSite, siteBox, type SiteBox } from "./valleyhouses";
import { fieldWalk } from "./walkworld";
import type { DensityField } from "./field";

export const VALLEY = { w: 1024, d: 768, far: 512, farStep: 10 };

export interface ValleyData { ground: Uint16Array; water: Uint8Array; canopy: Uint8Array; farH: Uint16Array; farC: Uint8Array }
export function parseValley(ground: ArrayBuffer, water: ArrayBuffer, canopy: ArrayBuffer, far: ArrayBuffer): ValleyData {
  const n = VALLEY.far * VALLEY.far;
  return { ground: new Uint16Array(ground), water: new Uint8Array(water), canopy: new Uint8Array(canopy), farH: new Uint16Array(far, 0, n), farC: new Uint8Array(far, 2 * n, n) };
}

export interface PlacedCfg { kind: string; x: number; z: number; /** Obrót w stopniach (front domu to jego bok +z). */ deg: number }
export interface ValleyCfg {
  name: string;
  start: { x: number; z: number; deg: number; pitch: number };
  roads: Array<{ width: number; points: Array<[number, number]> }>;
  houses: PlacedCfg[];
  /** Płoty wzdłuż łamanych; przęsła po 6 m, `gap` = numery przęseł bez płotu (brama). */
  fences: Array<{ points: Array<[number, number]>; gap?: number[] }>;
  clear: Array<{ x: number; z: number; r: number }>;
  guns: Record<string, { x: number; z: number; deg: number }>;
}

/** Drzewo: pień jako walec, wysokość z pomiaru korony. `state`: 0 stoi, 1 pada albo leży. */
export interface Tree { x: number; z: number; y: number; h: number; r: number; conifer: boolean; seed: number; state: number }

/** Stanowisko budynku: pole we własnym układzie, obrócone o `yaw` wokół pionu. */
export class PlacedSite {
  readonly box: SiteBox;
  readonly cos: number;
  readonly sin: number;
  /** Poziom podłogi (m) i ziemia pod nią w polu. */
  readonly y: number;
  readonly under: number;
  readonly radius: number;
  /** Pole do trafień: wspólne dla nietkniętych budynków tego rodzaju, własna kopia po pierwszym zniszczeniu. */
  field: DensityField;
  open = false;
  private world: FieldWorld;
  private walk: WalkWorld | null = null;

  constructor(readonly id: number, readonly kind: string, readonly x: number, readonly z: number, readonly yaw: number, t: Terrain, prefab: (kind: string, under: number) => SiteField) {
    this.cos = Math.cos(yaw); this.sin = Math.sin(yaw);
    const k = HOUSES[kind]!;
    let lo = Infinity, hi = -Infinity;
    for (let a = -1; a <= 1; a += 0.25) for (let b = -1; b <= 1; b += 0.25) {
      const p = this.rot((a * k.w) / 2, (b * k.d) / 2), h = t.height(x + p.x, z + p.z);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    const light = k.margin !== undefined;
    this.y = light ? (lo + hi) / 2 : hi + 0.12;
    this.under = light ? 1 : Math.max(1.5, Math.ceil((this.y - lo + 0.5) * 2) / 2);
    this.box = siteBox(kind, this.under);
    this.radius = 0.5 * Math.hypot(this.box.nx, this.box.ny, this.box.nz) * this.box.cell;
    this.field = prefab(kind, this.under);
    this.world = new FieldWorld(this.field);
  }

  /** Obrót z układu stanowiska do świata. */
  rot(lx: number, lz: number): { x: number; z: number } { return { x: lx * this.cos + lz * this.sin, z: -lx * this.sin + lz * this.cos }; }
  private get hx(): number { return (this.box.nx * this.box.cell) / 2; }
  private get hz(): number { return (this.box.nz * this.box.cell) / 2; }
  toLocal(p: Vec3): Vec3 {
    const dx = p.x - this.x, dz = p.z - this.z;
    return { x: dx * this.cos - dz * this.sin + this.hx, y: p.y - this.y + this.box.oy, z: dx * this.sin + dz * this.cos + this.hz };
  }
  toWorld(p: Vec3): Vec3 {
    const r = this.rot(p.x - this.hx, p.z - this.hz);
    return { x: this.x + r.x, y: p.y + this.y - this.box.oy, z: this.z + r.z };
  }
  dirToLocal(d: Vec3): Vec3 { return { x: d.x * this.cos - d.z * this.sin, y: d.y, z: d.x * this.sin + d.z * this.cos }; }
  dirToWorld(d: Vec3): Vec3 { const r = this.rot(d.x, d.z); return { x: r.x, y: d.y, z: r.z }; }
  /** Środek bryły w świecie. */
  get center(): Vec3 { return { x: this.x, y: this.y - this.box.oy + (this.box.ny * this.box.cell) / 2, z: this.z }; }

  /** Własna kopia pola przy otwarciu stanowiska (do nakładania zmian z wątku). */
  own(copy: (f: DensityField) => DensityField): void { this.open = true; this.field = copy(this.field); this.world = new FieldWorld(this.field); this.walk = null; }

  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    const c = this.center, ox = c.x - o.x, oy = c.y - o.y, oz = c.z - o.z, t = Math.max(0, Math.min(maxDist, ox * d.x + oy * d.y + oz * d.z));
    if ((ox - d.x * t) ** 2 + (oy - d.y * t) ** 2 + (oz - d.z * t) ** 2 > this.radius ** 2) return null;
    const lo = this.toLocal(o), ld = this.dirToLocal(d), h = this.world.raycast(lo, ld, maxDist);
    return h ? { ...h, point: this.toWorld(h.point), normal: this.dirToWorld(h.normal), site: this.id, local: { point: h.point, normal: h.normal, dir: ld } } : null;
  }

  /** Podłoże gracza z pola (promień koła nie zależy od obrotu). */
  walkWorld(): WalkWorld { return (this.walk ??= fieldWalk(this.field)); }

  /** Wysokości gruntu w układzie stanowiska: pole i `out` m wokół (bryły odlatują poza pole). */
  groundPatch(t: Terrain, out = 24, step = 0.25): GroundPatch {
    const w = Math.ceil((2 * (this.hx + out)) / step) + 1, d = Math.ceil((2 * (this.hz + out)) / step) + 1, h = new Float32Array(w * d);
    for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) {
      const p = this.toWorld({ x: i * step - out, y: 0, z: k * step - out });
      h[i + w * k] = t.height(p.x, p.z) - this.y + this.box.oy;
    }
    return { x0: -out, z0: -out, w, d, step, h };
  }
}

const cellKey = (x: number, z: number): number => Math.floor(x / 8) + 4096 * Math.floor(z / 8);

export class Valley {
  readonly terrain: Terrain;
  readonly sites: PlacedSite[] = [];
  readonly trees: Tree[] = [];
  private readonly treeGrid = new Map<number, number[]>();
  private readonly prefabs = new Map<string, SiteField>();
  /** Szerokość drogi w punkcie: 0..1 (1 = środek), co 1 m. */
  readonly road: Float32Array;

  constructor(readonly data: ValleyData, readonly cfg: ValleyCfg) {
    const { w, d } = VALLEY, base = new Float32Array(w * d);
    for (let n = 0; n < base.length; n++) base[n] = data.ground[n]! / 100;
    this.road = new Float32Array(w * d);
    for (const r of cfg.roads) this.stampRoad(r.points, r.width, base);
    this.terrain = new Terrain(w, d, base);
    for (const h of cfg.houses) this.place(h.kind, h.x, h.z, (h.deg * Math.PI) / 180);
    for (const f of cfg.fences) this.fence(f.points, f.gap ?? []);
    this.plant();
  }

  private stampRoad(pts: Array<[number, number]>, width: number, base: Float32Array): void {
    const { w, d } = VALLEY, src = base.slice();
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s]!, [bx, bz] = pts[s + 1]!, L2 = (bx - ax) ** 2 + (bz - az) ** 2;
      for (let k = Math.max(0, Math.floor(Math.min(az, bz) - 8)); k <= Math.min(d - 1, Math.max(az, bz) + 8); k++) for (let i = Math.max(0, Math.floor(Math.min(ax, bx) - 8)); i <= Math.min(w - 1, Math.max(ax, bx) + 8); i++) {
        const t = Math.min(1, Math.max(0, ((i - ax) * (bx - ax) + (k - az) * (bz - az)) / L2)), px = ax + t * (bx - ax), pz = az + t * (bz - az), r = Math.hypot(i - px, k - pz);
        const v = Math.max(0, Math.min(1, (width / 2 + 1.2 - r) / 1.2)), n = i + w * k;
        if (v <= this.road[n]!) continue;
        this.road[n] = v;
        // Droga wyrównana w poprzek do wysokości osi.
        const a = Math.min(w - 1, Math.round(px)) + w * Math.min(d - 1, Math.round(pz));
        base[n] = src[n]! + v * (src[a]! - src[n]!) * 0.85;
      }
    }
  }

  private prefab = (kind: string, under: number): SiteField => {
    const key = `${kind}:${under}`;
    let f = this.prefabs.get(key);
    if (!f) this.prefabs.set(key, (f = buildSite(kind, under)));
    return f;
  };

  place(kind: string, x: number, z: number, yaw: number): PlacedSite {
    const s = new PlacedSite(this.sites.length, kind, x, z, yaw, this.terrain, this.prefab);
    this.sites.push(s);
    return s;
  }

  private fence(pts: Array<[number, number]>, gap: number[]): void {
    let n = 0;
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s]!, [bx, bz] = pts[s + 1]!, L = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.floor(L / 6)), yaw = Math.atan2(-(bz - az), bx - ax);
      for (let i = 0; i < k; i++) if (!gap.includes(n++)) this.place("fence", ax + ((bx - ax) * (i + 0.5) * 6) / L, az + ((bz - az) * (i + 0.5) * 6) / L, yaw);
    }
  }

  /** Wysokość korony z pomiaru (m). */
  canopyAt(x: number, z: number): number {
    const i = Math.floor(x / 2), k = Math.floor(z / 2);
    return i < 0 || k < 0 || i >= VALLEY.w / 2 || k >= VALLEY.d / 2 ? 0 : this.data.canopy[i + (VALLEY.w / 2) * k]! / 10;
  }
  waterDepth(x: number, z: number): number {
    const i = Math.round(x), k = Math.round(z);
    return i < 0 || k < 0 || i >= VALLEY.w || k >= VALLEY.d ? 0 : this.data.water[i + VALLEY.w * k]! / 100;
  }

  /** Drzewa tam, gdzie pomiar widzi korony: najwyższy punkt w oczku ok. 5 m, bez obrysów domów, drogi i stanowisk ogniowych. */
  private plant(): void {
    const S = 5;
    for (let k = 0; k * S < VALLEY.d; k++) for (let i = 0; i * S < VALLEY.w; i++) {
      let best = 0, bx = 0, bz = 0;
      for (let b = 0; b < S; b += 2) for (let a = 0; a < S; a += 2) { const c = this.canopyAt(i * S + a, k * S + b); if (c > best) { best = c; bx = i * S + a; bz = k * S + b; } }
      if (best < 3) continue;
      const u = hash2(i, k), v = hash2(k + 77, i), x = Math.min(VALLEY.w - 1, bx + 2 * u), z = Math.min(VALLEY.d - 1, bz + 2 * v);
      if (best < 7 && u > 0.55) continue; // zarośla rzadziej
      if (this.waterDepth(x, z) > 0 || this.road[Math.round(x) + VALLEY.w * Math.round(z)]! > 0) continue;
      if (this.cfg.clear.some((c) => Math.hypot(c.x - x, c.z - z) < c.r) || this.sites.some((s) => Math.hypot(s.x - x, s.z - z) < (s.kind === "fence" ? 3 : 9))) continue;
      const h = Math.min(32, best * (0.92 + 0.16 * v)), g = noise2(x / 45, z / 45);
      this.trees.push({ x, z, y: this.terrain.height(x, z), h, r: 0.5 * (0.012 * h + 0.03), conifer: h > 6 && g + 0.25 * (u - 0.5) > 0.56, seed: hash2(i * 3 + 1, k * 5 + 2), state: 0 });
    }
    this.trees.forEach((t, n) => { const c = cellKey(t.x, t.z), l = this.treeGrid.get(c); if (l) l.push(n); else this.treeGrid.set(c, [n]); });
  }
  *treesNear(x: number, z: number, r: number): Generator<number> {
    for (let k = Math.floor((z - r) / 8); k <= Math.floor((z + r) / 8); k++) for (let i = Math.floor((x - r) / 8); i <= Math.floor((x + r) / 8); i++)
      for (const n of this.treeGrid.get(i + 4096 * k) ?? []) if (Math.hypot(this.trees[n]!.x - x, this.trees[n]!.z - z) <= r) yield n;
  }

  /** Pień na drodze promienia (walec pionowy od gruntu do 0,75 wysokości). */
  private trunkHit(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    const hl = Math.hypot(d.x, d.z);
    if (hl < 0.02) return null;
    let best = maxDist, hit = -1;
    const seen = new Set<number>();
    for (let t = 0; t <= Math.min(maxDist, best) + 4 / hl; t += 4 / hl) {
      const x = o.x + d.x * t, z = o.z + d.z * t;
      if (x < -8 || z < -8 || x > VALLEY.w + 8 || z > VALLEY.d + 8 ) continue;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const c = Math.floor(x / 8) + a + 4096 * (Math.floor(z / 8) + b);
        if (seen.has(c)) continue;
        seen.add(c);
        for (const n of this.treeGrid.get(c) ?? []) {
          const q = this.trees[n]!;
          if (q.state) continue;
          const px = q.x - o.x, pz = q.z - o.z, m = (px * d.x + pz * d.z) / (hl * hl), e2 = (px - d.x * m) ** 2 + (pz - d.z * m) ** 2;
          if (e2 >= q.r * q.r) continue;
          const at = m - Math.sqrt(q.r * q.r - e2) / hl, y = o.y + d.y * at;
          if (at <= 0 || at >= best || y < q.y || y > q.y + 0.75 * q.h) continue;
          best = at; hit = n;
        }
      }
      if (t > best) break;
    }
    if (hit < 0) return null;
    const q = this.trees[hit]!, p = { x: o.x + d.x * best, y: o.y + d.y * best, z: o.z + d.z * best };
    return { point: p, normal: { x: (p.x - q.x) / q.r, y: 0, z: (p.z - q.z) / q.r }, materialId: "wood", distance: best, thickness: 2 * q.r, tree: hit };
  }

  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    let best: SurfaceHit | null = null, lim = maxDist;
    const t = this.terrain.raycast(o, d, lim);
    if (t !== null) {
      const p = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t }, n = this.terrain.normal(p.x, p.z);
      best = { point: p, normal: n, materialId: "soil", distance: t, thickness: 50, ground: true };
      lim = t;
    }
    for (const s of this.sites) {
      const h = s.raycast(o, d, lim);
      if (h && h.materialId !== "soil") { best = h; lim = h.distance; }
    }
    return this.trunkHit(o, d, lim) ?? best;
  }

  /** Stanowiska, których pole (z marginesem `r`) obejmuje punkt w rzucie. */
  sitesNear(x: number, z: number, r: number): PlacedSite[] { return this.sites.filter((s) => Math.hypot(s.x - x, s.z - z) < r + 0.8 * Math.max(s.box.nx, s.box.nz) * s.box.cell); }

  /** Podłoże gracza: teren i budynki; granica mapy jest ścianą. */
  walkWorld(): WalkWorld {
    const T = this.terrain;
    const near = (x: number, z: number, r: number): PlacedSite[] => this.sites.filter((s) => { const p = s.toLocal({ x, y: 0, z }); return p.x > -r && p.z > -r && p.x < s.box.nx * s.box.cell + r && p.z < s.box.nz * s.box.cell + r; });
    return {
      floor: (x, z, r, top) => {
        let y = T.height(x, z);
        for (const s of near(x, z, r)) {
          const p = s.toLocal({ x, y: top, z }), f = s.walkWorld().floor(p.x, p.z, r, p.y);
          if (f > 0) y = Math.max(y, f + s.y - s.box.oy);
        }
        return y;
      },
      solid: (x, z, r, y0, y1) => {
        if (x < 2 || z < 2 || x > VALLEY.w - 2 || z > VALLEY.d - 2) return 1000;
        let n = 0;
        // Skarpa: grunt przed stopami wyżej niż krok to ściana.
        for (const [a, b] of [[r, 0], [-r, 0], [0, r], [0, -r]] as const) if (T.height(x + a, z + b) > y0 + 0.05) n += 40;
        for (const s of near(x, z, r)) {
          const p = s.toLocal({ x, y: y0, z }), b = s.box.cell;
          if (p.x < r + b || p.z < r + b || p.x > s.box.nx * b - r - b || p.z > s.box.nz * b - r - b) continue; // brzeg pola to nie ściana
          n += s.walkWorld().solid(p.x, p.z, r, p.y, p.y + y1 - y0);
        }
        for (const q of this.treesNear(x, z, r + 0.3)) { const t = this.trees[q]!; if (!t.state && Math.hypot(t.x - x, t.z - z) < r + t.r) n += 100; }
        return n;
      },
    };
  }

  crater(x: number, z: number, s: CraterShape): number[] {
    const off = hash2(Math.round(x * 10), Math.round(z * 10)) * 100;
    return this.terrain.crater(x, z, s, (a, b) => 0.65 * noise2(a * 0.9 + off, b * 0.9) + 0.35 * noise2(a * 2.7, b * 2.7 + off));
  }
}
