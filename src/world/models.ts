import barrier from "../../data/models/barrier.json";
import cabinet from "../../data/models/cabinet.json";
import sportsCar from "../../data/models/car.json";
import type { DensityField } from "./field";
import { decodePrefab, type Prefab, type PrefabData } from "./mapedit";

/**
 * Obiekty z gotowych modeli 3D zamienionych na bryłę z naszych materiałów (`tools/voxmodel.ts`, opis części w `tools/models/*.json`). Po zamianie
 * to zwykły materiał w polu: przebicie, wybuch i nośność liczy ten sam kod. Autorzy modeli: `data/credits.json`.
 */
const DATA = { barrier, cabinet, sports_car: sportsCar } satisfies Record<string, PrefabData>;
export type ModelId = keyof typeof DATA;
const ready = new Map<ModelId, Prefab>();
export function modelPrefab(id: ModelId): Prefab {
  let p = ready.get(id);
  if (!p) ready.set(id, (p = decodePrefab(DATA[id])));
  return p;
}
export const modelSize = (id: ModelId): [number, number, number] => [DATA[id].w, DATA[id].h, DATA[id].d];
export function buildModel(id: ModelId) {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    const p = modelPrefab(id);
    for (let k = 0, a = 0; k < p.d; k++) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++, a++)
      if (p.dens[a]) f.setNode(ix + i, iy + j, iz + k, p.dens[a]! / 255, p.palette[p.mat[a]! - 1]!, p.grain[a] as 0 | 1 | 2 | 3 | 4);
  };
}
