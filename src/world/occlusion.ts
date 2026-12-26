import { ISO_D } from "./field";
import type { Bounds, DensityField } from "./field";

/**
 * Zasłanianie dla rysowania (lochy): zgrubna siatka komórek „pełna bryła” (każdy węzeł pola w komórce ma gęstość ≥ 0,5) i promień
 * od kamery metodą DDA (Amanatides–Woo) po tej siatce. Chunk jest widoczny, gdy promień do któregoś z jego punktów próbnych dociera
 * do celu albo pierwsza pełna komórka na drodze leży w obrysie chunku (promień trafił w jego własną powierzchnię). Cienkie elementy
 * (kraty, deski, szkło) nie wypełniają komórki, więc nie zasłaniają. Siatkę uaktualnia `update(bounds)` po każdej zmianie pola.
 * Bez Three.js: obrys chunku podaje wołający.
 */
export class OcclusionGrid {
  readonly res: number;
  readonly nx: number; readonly ny: number; readonly nz: number;
  readonly solid: Uint8Array;

  constructor(private f: DensityField, res = 0.2) {
    this.res = res;
    const W = f.cell;
    this.nx = Math.ceil((f.nx * W) / res);
    this.ny = Math.ceil((f.ny * W) / res);
    this.nz = Math.ceil((f.nz * W) / res);
    this.solid = new Uint8Array(this.nx * this.ny * this.nz);
    this.update({ i0: 0, j0: 0, k0: 0, i1: f.nx, j1: f.ny, k1: f.nz });
  }

  /** Przelicza komórki pokrywające obszar pola (indeksy węzłów). */
  update(b: Bounds): void {
    const f = this.f, k = this.res / f.cell;
    const cx0 = Math.max(0, Math.floor(b.i0 / k) - 1), cy0 = Math.max(0, Math.floor(b.j0 / k) - 1), cz0 = Math.max(0, Math.floor(b.k0 / k) - 1);
    const cx1 = Math.min(this.nx, Math.ceil(b.i1 / k) + 1), cy1 = Math.min(this.ny, Math.ceil(b.j1 / k) + 1), cz1 = Math.min(this.nz, Math.ceil(b.k1 / k) + 1);
    for (let cz = cz0; cz < cz1; cz++)
      for (let cy = cy0; cy < cy1; cy++)
        for (let cx = cx0; cx < cx1; cx++) {
          const i0 = Math.floor(cx * k), j0 = Math.floor(cy * k), l0 = Math.floor(cz * k);
          const i1 = Math.min(f.nx, Math.ceil((cx + 1) * k)), j1 = Math.min(f.ny, Math.ceil((cy + 1) * k)), l1 = Math.min(f.nz, Math.ceil((cz + 1) * k));
          let full = i1 > i0 && j1 > j0 && l1 > l0 ? 1 : 0;
          for (let l = l0; l < l1 && full; l++)
            for (let j = j0; j < j1 && full; j++) {
              const row = f.idx(0, j, l);
              for (let i = i0; i < i1; i++) if (f.dens[row + i]! < ISO_D) { full = 0; break; }
            }
          this.solid[cx + this.nx * (cy + this.ny * cz)] = full;
        }
  }

  isSolid(x: number, y: number, z: number): boolean {
    const cx = Math.floor(x / this.res), cy = Math.floor(y / this.res), cz = Math.floor(z / this.res);
    if (cx < 0 || cy < 0 || cz < 0 || cx >= this.nx || cy >= this.ny || cz >= this.nz) return false;
    return this.solid[cx + this.nx * (cy + this.ny * cz)] === 1;
  }

  /**
   * Czy odcinek o → p dociera do p, albo czy pierwsza pełna komórka na drodze leży w obrysie [lo, hi] (powiększonym o `pad`).
   * Komórka z kamerą jest pomijana (kamera przy murze).
   */
  sees(ox: number, oy: number, oz: number, px: number, py: number, pz: number, lo: [number, number, number], hi: [number, number, number], pad = 0.25): boolean {
    const r = this.res;
    const dx = px - ox, dy = py - oy, dz = pz - oz;
    const L = Math.hypot(dx, dy, dz);
    if (L < 1e-6) return true;
    let cx = Math.floor(ox / r), cy = Math.floor(oy / r), cz = Math.floor(oz / r);
    const tx = Math.floor(px / r), ty = Math.floor(py / r), tz = Math.floor(pz / r);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const inv = (d: number) => (Math.abs(d) < 1e-12 ? Infinity : Math.abs(L / d));
    const ddx = inv(dx) * r / L, ddy = inv(dy) * r / L, ddz = inv(dz) * r / L; // przyrost parametru t ∈ [0, 1] na komórkę
    const first = (o: number, c: number, s: number, d: number) => (Math.abs(d) < 1e-12 ? Infinity : (((s > 0 ? c + 1 : c) * r - o) / d));
    let mx = first(ox, cx, sx, dx), my = first(oy, cy, sy, dy), mz = first(oz, cz, sz, dz);
    const maxSteps = Math.abs(tx - cx) + Math.abs(ty - cy) + Math.abs(tz - cz) + 2;
    for (let s = 0; s < maxSteps; s++) {
      if (cx === tx && cy === ty && cz === tz) return true;
      if (mx < my && mx < mz) { cx += sx; mx += ddx; } else if (my < mz) { cy += sy; my += ddy; } else { cz += sz; mz += ddz; }
      if (cx < 0 || cy < 0 || cz < 0 || cx >= this.nx || cy >= this.ny || cz >= this.nz) continue;
      if (this.solid[cx + this.nx * (cy + this.ny * cz)] === 1) {
        const hx = (cx + 0.5) * r, hy = (cy + 0.5) * r, hz = (cz + 0.5) * r;
        return hx >= lo[0] - pad && hx <= hi[0] + pad && hy >= lo[1] - pad && hy <= hi[1] + pad && hz >= lo[2] - pad && hz <= hi[2] + pad;
      }
    }
    return true;
  }

  /** Czy z punktu o widać obrys [lo, hi]: środek i 8 narożników (cofniętych o 5 cm do środka). */
  boxVisible(ox: number, oy: number, oz: number, lo: [number, number, number], hi: [number, number, number]): boolean {
    const c: [number, number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    if (ox >= lo[0] - 0.3 && ox <= hi[0] + 0.3 && oy >= lo[1] - 0.3 && oy <= hi[1] + 0.3 && oz >= lo[2] - 0.3 && oz <= hi[2] + 0.3) return true;
    if (this.sees(ox, oy, oz, c[0], c[1], c[2], lo, hi)) return true;
    const e = 0.05;
    for (const x of [lo[0] + e, hi[0] - e]) for (const y of [lo[1] + e, hi[1] - e]) for (const z of [lo[2] + e, hi[2] - e])
      if (this.sees(ox, oy, oz, x, y, z, lo, hi)) return true;
    return false;
  }
}
