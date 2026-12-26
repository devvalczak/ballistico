/**
 * Gazy po wybuchu w zamkniętym pomieszczeniu (docs/BALLISTICS.md „Gazy w pomieszczeniu”): bilans energii gazu doskonałego w kubaturze i wypływ
 * dławiony przez otwory. Czyste funkcje. Przybliżenie z podstaw termodynamiki, bez porównania z pomiarem [P].
 */
const GAMMA = 1.4, P0 = 101325, SOUND = 340;
/** Współczynnik wypływu dławionego: (2/(γ+1))^((γ+1)/(2(γ−1))). */
const CHOKED = (2 / (GAMMA + 1)) ** ((GAMMA + 1) / (2 * (GAMMA - 1)));

/** Nadciśnienie po wyrównaniu się gazów (Pa): ΔP = (γ − 1)·E/V. */
export const gasPressurePa = (energyJ: number, volumeM3: number): number => ((GAMMA - 1) * energyJ) / Math.max(1, volumeM3);
/** Stała czasowa opróżniania przez otwory (s); bez otworów najwyżej 0,5 s (nieszczelności). */
export const gasDecayS = (volumeM3: number, ventM2: number): number => Math.min(0.5, volumeM3 / (CHOKED * SOUND * Math.max(ventM2, 1e-3)));
/**
 * Prędkość, jaką gazy nadają odłamanemu panelowi (m/s): panel odsuwa się od obwodu i sam otwiera ujście, więc rozpędzanie szybko się kończy.
 * `kgM2` = masa na m² panelu, `areaM2` = jego pole, `ventM2` = otwory, zanim ruszył.
 */
export function gasPushMs(pa: number, volumeM3: number, ventM2: number, kgM2: number, areaM2: number): number {
  const dt = 5e-4, edge = 4 * Math.sqrt(areaM2);
  let p = pa, v = 0, x = 0;
  for (let t = 0; t < 0.4 && p > 0.002 * P0; t += dt) { v += (p / kgM2) * dt; x += v * dt; p *= Math.exp(-dt / gasDecayS(volumeM3, ventM2 + Math.min(areaM2, edge * x))); }
  return v;
}
