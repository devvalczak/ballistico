import { ISO_D } from "./field";
import type { WalkWorld } from "../core/walker";
import type { DensityField } from "./field";

/**
 * Pole gęstości jako świat dla chodzącego gracza (`core/walker.ts`): bez osobnej mapy, więc działa w każdej scenie, na każdym piętrze i od razu
 * po zniszczeniu. Materiał = gęstość ≥ 0,5; powierzchnia pół węzła nad ostatnim pełnym. Poza mapą jest ściana; pod mapą podłoga na y = 0.
 */
export function fieldWalk(f: DensityField): WalkWorld {
  const c = f.cell, { nx, ny, nz, dens: d } = f;
  /** Węzły w kole; `fn` dostaje indeks kolumny (węzeł j = 0) albo −1 poza mapą. */
  const disc = (x: number, z: number, r: number, fn: (col: number) => void): void => {
    const i0 = Math.ceil((x - r) / c), i1 = Math.floor((x + r) / c), k0 = Math.ceil((z - r) / c), k1 = Math.floor((z + r) / c);
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const dx = i * c - x, dz = k * c - z;
        if (dx * dx + dz * dz <= r * r) fn(i < 0 || k < 0 || i >= nx || k >= nz ? -1 : i + nx * ny * k);
      }
  };
  return {
    floor(x, z, r, top) {
      const jt = Math.min(ny - 1, Math.floor(top / c - 0.5));
      let best = -1;
      disc(x, z, r, (col) => {
        if (col < 0) return;
        for (let j = jt; j > best; j--) if (d[col + nx * j]! >= ISO_D) { best = j; break; }
      });
      return best >= 0 ? (best + 0.5) * c : 0;
    },
    solid(x, z, r, y0, y1) {
      const j0 = Math.max(0, Math.ceil(y0 / c)), j1 = Math.min(ny - 1, Math.floor(y1 / c));
      let n = 0;
      disc(x, z, r, (col) => {
        if (col < 0) { n += 1000; return; }
        for (let j = j0; j <= j1; j++) if (d[col + nx * j]! >= ISO_D) n++;
      });
      return n;
    },
  };
}
