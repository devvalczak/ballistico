import { ISO_D } from "./field";
import type { Bounds, DensityField } from "./field";

/** Zawartość komórki mapy: poza zasięgiem / pusto, posadzka, mur, cienka przeszkoda (krata, drzwi z boku, deski). */
export const RASTER = { none: 0, floor: 1, wall: 2, thin: 3 } as const;

/**
 * Rzut mapy z góry liczony wprost z pola gęstości, więc działa na każdej scenie i pokazuje zniszczenia (dziura w murze = przejście). Mur to
 * komórka pełna na wysokości piersi nad poziomem `level`; posadzka to materiał pod stopami. Odkrywanie: komórki widziane z miejsca gracza
 * (promienie po rastrze; cienka przeszkoda nie zasłania). Bez DOM; rysuje `ui/minimap.ts`.
 */
export class MapRaster {
  readonly w: number; readonly h: number;
  readonly cells: Uint8Array;
  readonly seen: Uint8Array;
  /** Zmienia się przy każdej zmianie obrazu. */
  version = 0;
  private dirty: Bounds[] = [];

  constructor(private f: DensityField, public level: number, readonly res = 0.2, seen?: Uint8Array) {
    this.w = Math.ceil((f.nx * f.cell) / res); this.h = Math.ceil((f.nz * f.cell) / res);
    this.cells = new Uint8Array(this.w * this.h);
    this.seen = seen && seen.length === this.w * this.h ? seen : new Uint8Array(this.w * this.h);
    this.update(0, 0, this.w, this.h);
  }

  /** Poziom kondygnacji (m): przelicza raster, gdy gracz jest na innej wysokości. */
  setLevel(y: number): void {
    if (Math.abs(y - this.level) < 1.5) return;
    this.level = y;
    this.update(0, 0, this.w, this.h);
  }

  mark(b: Bounds): void { if (this.dirty.length < 64) this.dirty.push({ ...b }); else { const d = this.dirty[0]!; d.i0 = Math.min(d.i0, b.i0); d.k0 = Math.min(d.k0, b.k0); d.i1 = Math.max(d.i1, b.i1); d.k1 = Math.max(d.k1, b.k1); } }
  /** Przelicza zmienione obszary; najwyżej `max` na wywołanie. */
  refresh(max = 4): void {
    const s = this.f.cell / this.res;
    for (const b of this.dirty.splice(0, max)) this.update(Math.floor(b.i0 * s) - 1, Math.floor(b.k0 * s) - 1, Math.ceil(b.i1 * s) + 1, Math.ceil(b.k1 * s) + 1);
  }

  private update(x0: number, z0: number, x1: number, z1: number): void {
    const { f, res } = this, c = f.cell, d = f.dens, st = f.nx * f.ny;
    const chest = Math.min(f.ny - 1, Math.round((this.level + 1.3) / c)), waist = Math.min(f.ny - 1, Math.round((this.level + 0.9) / c));
    const top = Math.min(f.ny - 1, Math.round((this.level + 0.5) / c)), low = Math.max(0, Math.round((this.level - 0.6) / c));
    for (let z = Math.max(0, z0); z < Math.min(this.h, z1); z++) for (let x = Math.max(0, x0); x < Math.min(this.w, x1); x++) {
      const i0 = Math.round((x * res) / c), i1 = Math.min(f.nx, Math.round(((x + 1) * res) / c)), k0 = Math.round((z * res) / c), k1 = Math.min(f.nz, Math.round(((z + 1) * res) / c));
      let hit = 0, n = 0;
      for (let k = k0; k < k1; k++) for (let i = i0; i < i1; i++) { n++; if (d[i + f.nx * chest + st * k]! >= ISO_D || d[i + f.nx * waist + st * k]! >= ISO_D) hit++; }
      let v: number = RASTER.none;
      if (hit * 2 >= n && n > 0) v = RASTER.wall;
      else if (hit > 0) v = RASTER.thin;
      else {
        const i = Math.min(f.nx - 1, (i0 + i1) >> 1), k = Math.min(f.nz - 1, (k0 + k1) >> 1);
        for (let j = top; j >= low; j--) if (d[i + f.nx * j + st * k]! >= ISO_D) { v = RASTER.floor; break; }
      }
      this.cells[x + this.w * z] = v;
    }
    this.version++;
  }

  /** Odkrywa komórki widoczne z (x, z) w promieniu `range` (m). */
  reveal(x: number, z: number, range: number): void {
    const { res, w, h, cells, seen } = this, rays = Math.ceil((2 * Math.PI * range) / res);
    let fresh = false;
    for (let r = 0; r < rays; r++) {
      const a = (r / rays) * 2 * Math.PI, dx = Math.cos(a), dz = Math.sin(a);
      for (let t = 0; t <= range; t += res / 2) {
        const cx = Math.floor((x + dx * t) / res), cz = Math.floor((z + dz * t) / res);
        if (cx < 0 || cz < 0 || cx >= w || cz >= h) break;
        const q = cx + w * cz;
        if (!seen[q]) { seen[q] = 1; fresh = true; }
        if (cells[q] === RASTER.wall && t > res) break;
      }
    }
    if (fresh) this.version++;
  }
  isSeen(x: number, z: number): boolean {
    const cx = Math.floor(x / this.res), cz = Math.floor(z / this.res);
    return cx >= 0 && cz >= 0 && cx < this.w && cz < this.h && this.seen[cx + this.w * cz] === 1;
  }
}
