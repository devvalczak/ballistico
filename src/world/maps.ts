import type { DensityField } from "./field";
import { BASE_IDS, replayOps, type BaseId, type MapFile } from "./mapedit";
import { buildFlatLab, buildRangeLab, FLAT_SIZE } from "./scene";
import { buildStreet, STREET_SIZE } from "./street";
import { buildDungeon, DUNGEON_SIZE, DUNGEON_START } from "./dungeon";
import { active, buildActiveLevel } from "./levels/active";

/** Pozycja startowa kamery w bazie: metry, kąty (yaw = π patrzy w +z, 0 w −z). */
export interface BaseInfo {
  id: BaseId;
  name: string;
  build: () => DensityField;
  size: { x: number; y: number; z: number };
  start: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** Stoiska poligonu (obiekty, etykiety, akcje) istnieją tylko w tej bazie. */
  stands: boolean;
  /** Domyślny ruch gracza; F przełącza w każdej scenie. Poziomy testowe: lot (kamera stoi w punkcie pomiarowym). */
  move: "walk" | "fly";
}

export const BASES: Record<BaseId, BaseInfo> = {
  range: { id: "range", name: "Poligon (stoiska)", build: buildRangeLab, size: { x: 0, y: 0, z: 0 }, start: { x: 17.1, y: 1.7, z: 0.8, yaw: Math.PI, pitch: 0 }, stands: true, move: "walk" },
  flat: { id: "flat", name: "Pusta płaszczyzna 24×12 m", build: buildFlatLab, size: FLAT_SIZE, start: { x: 8, y: 2.4, z: 2, yaw: Math.PI, pitch: -0.2 }, stands: false, move: "walk" },
  street: { id: "street", name: "Ulica z domami", build: buildStreet, size: STREET_SIZE, start: { x: 12, y: 1.8, z: 10.4, yaw: 0, pitch: 0.02 }, stands: false, move: "walk" },
  levels: {
    id: "levels", name: "Poziomy testowe (L)", build: () => buildActiveLevel().field, size: { x: 0, y: 0, z: 0 }, stands: false, move: "fly",
    get start() { return (active.built ?? buildActiveLevel()).start; },
  },
  dungeon: { id: "dungeon", name: "Lochy (zombie)", build: buildDungeon, size: DUNGEON_SIZE, start: DUNGEON_START, stands: false, move: "walk" },
};
export const BASE_LIST = BASE_IDS.map((id) => BASES[id]);

/** Buduje pole mapy: baza (poligon, płaszczyzna, ulica) i odtworzone operacje edytora. */
export function buildMapField(map: MapFile): DensityField {
  const f = BASES[map.base].build();
  replayOps(f, map.ops);
  return f;
}
