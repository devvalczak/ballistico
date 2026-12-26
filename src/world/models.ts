import barrier from "../../data/models/barrier.json";
import cabinet from "../../data/models/cabinet.json";
import castleDoor from "../../data/models/castle_door.json";
import chair from "../../data/models/chair.json";
import generator from "../../data/models/generator.json";
import hydrant from "../../data/models/hydrant.json";
import ironGate from "../../data/models/iron_gate.json";
import lowTable from "../../data/models/low_table.json";
import militaryCrate from "../../data/models/military_crate.json";
import picnicTable from "../../data/models/picnic_table.json";
import propane from "../../data/models/propane.json";
import rack from "../../data/models/rack.json";
import shelves from "../../data/models/shelves.json";
import sofa from "../../data/models/sofa.json";
import statue from "../../data/models/statue.json";
import steelBarrel from "../../data/models/steel_barrel.json";
import trashCan from "../../data/models/trash_can.json";
import utilityBox from "../../data/models/utility_box.json";
import wineBarrel from "../../data/models/wine_barrel.json";
import woodBench from "../../data/models/wood_bench.json";
import woodCrate from "../../data/models/wood_crate.json";
import sportsCar from "../../data/models/car.json";
import type { DensityField } from "./field";
import { decodePrefab, transformPrefab, type Prefab, type PrefabData } from "./mapedit";

/**
 * Obiekty z gotowych modeli 3D zamienionych na bryłę z naszych materiałów (`tools/voxmodel.ts`, opis części w `tools/models/*.json`). Po zamianie
 * to zwykły materiał w polu: przebicie, wybuch i nośność liczy ten sam kod. Autorzy modeli: `data/credits.json`.
 */
const DATA = { barrier, cabinet, castle_door: castleDoor, chair, generator, hydrant, iron_gate: ironGate, low_table: lowTable, military_crate: militaryCrate, picnic_table: picnicTable, propane, rack, shelves, sofa, statue, steel_barrel: steelBarrel, trash_can: trashCan, utility_box: utilityBox, wine_barrel: wineBarrel, wood_bench: woodBench, wood_crate: woodCrate, sports_car: sportsCar } satisfies Record<string, PrefabData>;
export type ModelId = keyof typeof DATA;
const ready = new Map<string, Prefab>();
/** Bryła obrócona o `turn`·90° (pamiętana). */
export function modelPrefab(id: ModelId, turn = 0): Prefab {
  const key = `${id}/${turn % 4}`;
  let p = ready.get(key);
  if (!p) ready.set(key, (p = turn % 4 ? transformPrefab(modelPrefab(id), turn % 4, false) : decodePrefab(DATA[id])));
  return p;
}
/**
 * Miejsce na przedmiot najbliżej kolumny (i, k): [i, wysokość w węzłach, k] najwyższej półki lub blatu nie wyżej niż `max`, pełnych w kwadracie 3 × 3
 * (szpary między deskami i brzegi odpadają) i z 12 wolnymi węzłami nad sobą; null = brak w promieniu 6 węzłów.
 */
export function shelfTop(p: Prefab, i: number, k: number, max: number): [number, number, number] | null {
  const at = (a: number, j: number, c: number): number => (a < 0 || c < 0 || a >= p.w || c >= p.d || j >= p.h ? 0 : p.dens[a + p.w * (j + p.h * c)]!);
  const over = (a: number, j: number, c: number, f: (v: number) => boolean): boolean => { for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (!f(at(a + x, j, c + z))) return false; return true; };
  const near: Array<[number, number]> = [];
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) near.push([x, z]);
  near.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
  for (const [x, z] of near) for (let j = Math.min(max, p.h); j > 0; j--) {
    if (!over(i + x, j - 1, k + z, (v) => v >= 220)) continue;
    let q = j + 1; // jedna rzadka warstwa na wierzchu blatu nie przeszkadza
    while (q < j + 13 && over(i + x, q, k + z, (v) => v < 100)) q++;
    if (q === j + 13) return [i + x, j, k + z];
  }
  return null;
}
export const modelSize = (id: ModelId): [number, number, number] => [DATA[id].w, DATA[id].h, DATA[id].d];
export function buildModel(id: ModelId) {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    const p = modelPrefab(id);
    for (let k = 0, a = 0; k < p.d; k++) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++, a++)
      if (p.dens[a]) f.setNode(ix + i, iy + j, iz + k, p.dens[a]! / 255, p.palette[p.mat[a]! - 1]!, p.grain[a] as 0 | 1 | 2 | 3 | 4);
  };
}
