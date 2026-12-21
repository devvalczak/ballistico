import { DensityField } from "./field";
import { capturePrefab, pastePrefab, transformPrefab, trimPrefab, type Prefab } from "./mapedit";
import { PRESET_W, type Preset } from "./presets";
import type { Bounds } from "./field";

/** Długość elementu liniowego w komórkach, przycięta do zakresu presetu. */
export function clampLength(p: Preset, length?: number): number | undefined {
  if (!p.linear) return undefined;
  return Math.max(p.linear.min, Math.min(p.linear.max, Math.round(length ?? p.linear.def)));
}

/** Preset jako prefab (puste marginesy przycięte). Element liniowy: `length` komórek wzdłuż osi x. */
export function presetPrefab(p: Preset, cell: number, length?: number): Prefab {
  const L = clampLength(p, length);
  const [bw, bh, bd] = p.box ?? [PRESET_W, 110, 40];
  const tmp = new DensityField((L ?? bw) + 8, bh + 4, bd + 8, cell);
  p.build(tmp, 4, 2, 4, L);
  return trimPrefab(capturePrefab(tmp, { i0: 0, j0: 0, k0: 0, i1: tmp.nx, j1: tmp.ny, k1: tmp.nz }));
}

/** Wkleja preset (liniowy: z długością i kierunkiem x albo z) w pole; narożnik (i, j, k). */
export function placePreset(f: DensityField, p: Preset, i: number, j: number, k: number, length?: number, alongZ = false, overwrite = false): Bounds | null {
  const pf = presetPrefab(p, f.cell, length);
  return pastePrefab(f, alongZ ? transformPrefab(pf, 1, false) : pf, i, j, k, overwrite);
}
