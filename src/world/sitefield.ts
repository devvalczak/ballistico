/**
 * Stanowisko w dolinie: osobne pole gęstości jednego obiektu (dom, stodoła, płot) w jego własnym układzie, stojące na mapie wysokości
 * (docs/VALLEY.md). Grunt poza polem i jego powierzchnię daje mapa: `sample` zwraca większą z gęstości pola i gruntu, więc styki brył
 * z ziemią działają tym samym kodem co wszędzie, także daleko poza małym polem. Czysty kod.
 */
import { DensityField, ISO_D, D_ONE } from "./field";
import { materialIndex } from "./field";

/** Wysokości gruntu w układzie stanowiska: siatka `step` m od (x0, z0). */
export interface GroundPatch { x0: number; z0: number; w: number; d: number; step: number; h: Float32Array }

export function groundHeight(g: GroundPatch, x: number, z: number): number {
  const fx = Math.min(g.w - 1.001, Math.max(0, (x - g.x0) / g.step)), fz = Math.min(g.d - 1.001, Math.max(0, (z - g.z0) / g.step));
  const i = Math.floor(fx), k = Math.floor(fz), u = fx - i, w = fz - k, o = i + g.w * k;
  return (g.h[o]! * (1 - u) + g.h[o + 1]! * u) * (1 - w) + (g.h[o + g.w]! * (1 - u) + g.h[o + g.w + 1]! * u) * w;
}

export class SiteField extends DensityField {
  ground: GroundPatch | null = null;

  override sample(x: number, y: number, z: number): number {
    const d = super.sample(x, y, z);
    if (!this.ground || d >= 1) return d;
    const s = groundHeight(this.ground, x, z) - y; // > 0 pod ziemią
    // Przejście 0..1 na dwóch komórkach, ISO na powierzchni: ta sama stromość co na płaskiej ścianie pola.
    return s <= -this.cell ? d : Math.max(d, Math.min(1, 0.5 + (0.5 * s) / this.cell));
  }
}

/** Ziemia w polu jest o tyle niżej niż powierzchnia mapy (m): widać mapę, a nie dwie nachodzące powierzchnie. */
export const SOIL_GAP = 0.05;

/** Wypełnia ziemią puste węzły poniżej gruntu (podparcie fundamentu i nośność). */
export function fillSoil(f: DensityField, g: GroundPatch): void {
  const soil = materialIndex("soil"), c = f.cell;
  for (let k = 1; k < f.nz - 1; k++) for (let i = 1; i < f.nx - 1; i++) {
    const top = Math.floor((groundHeight(g, i * c, k * c) - SOIL_GAP) / c);
    for (let j = 1; j <= Math.min(f.ny - 2, top); j++) {
      const n = f.idx(i, j, k);
      if (f.dens[n]! < ISO_D && f.material[n] === 0) { f.dens[n] = D_ONE; f.material[n] = soil; }
    }
  }
}

/** Po leju na mapie: usuwa ziemię, która wystaje ponad nową powierzchnię. Zwraca liczbę usuniętych węzłów. */
export function trimSoil(f: DensityField, g: GroundPatch): number {
  const soil = materialIndex("soil"), c = f.cell;
  let cut = 0;
  for (let k = 1; k < f.nz - 1; k++) for (let i = 1; i < f.nx - 1; i++) {
    const top = Math.max(1, Math.floor((groundHeight(g, i * c, k * c) - SOIL_GAP) / c));
    for (let j = top + 1; j < f.ny; j++) {
      const n = f.idx(i, j, k);
      if (f.material[n] === soil && f.dens[n]! > 0) { f.dens[n] = 0; f.material[n] = 0; cut++; }
    }
  }
  return cut;
}
