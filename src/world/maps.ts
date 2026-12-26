import { DensityField } from "./field";
import { BASE_IDS, replayOps, type BaseId, type MapFile } from "./mapedit";
import { buildFlatLab, buildRangeLab, FLAT_SIZE } from "./scene";
import { buildStreet, STREET_SIZE } from "./street";
import { buildSector, sectorLayout, sectorSize, type MapMeta, type Theme } from "./gen/sector";
import { DUNGEON_THEME } from "./gen/themes/dungeon";
import { TOWN_THEME } from "./gen/themes/town";
import { CELL } from "./scene";
import { active, buildActiveLevel } from "./levels/active";

/** Pozycja startowa kamery w bazie: metry, kąty (yaw = π patrzy w +z, 0 w −z). */
export interface BaseInfo {
  id: BaseId;
  name: string;
  /** `map`: ziarno i sektor map generowanych; `reuse`: poprzednie pole do oddania pamięci. */
  build: (map: MapFile, reuse?: DensityField) => DensityField;
  /** Mapa generowana z presetów (`world/gen`): menu pokazuje ziarno, a przejścia prowadzą do kolejnych sektorów. */
  theme?: Theme;
  size: { x: number; y: number; z: number };
  start: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** Stoiska poligonu (obiekty, etykiety, akcje) istnieją tylko w tej bazie. */
  stands: boolean;
  /** Domyślny ruch gracza; F przełącza w każdej scenie. Poziomy testowe: lot (kamera stoi w punkcie pomiarowym). */
  move: "walk" | "fly";
}

/** Opis map (światła, punkty postaci, start, przejścia) zapisany przy budowie pola; mapy bez opisu go nie mają. */
const META = new WeakMap<DensityField, MapMeta>();
export const metaOf = (f: DensityField): MapMeta | null => META.get(f) ?? null;

/** Baza generowana z presetów motywu. Domyślne ziarno: 1, sektor 0. */
function generated(id: BaseId, name: string, theme: Theme): BaseInfo {
  const [x, y, z] = sectorSize(theme.cfg);
  return {
    id, name, theme, stands: false, move: "walk", size: { x: x * CELL, y: y * CELL, z: z * CELL }, start: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    build: (map, reuse) => {
      const { seed, sector } = map.gen ?? { seed: 1, sector: 0 }, r = buildSector(theme, sectorLayout(theme, seed, sector), seed, sector, reuse);
      META.set(r.field, r.meta);
      return r.field;
    },
  };
}

export const BASES: Record<BaseId, BaseInfo> = {
  range: { id: "range", name: "Poligon (stoiska)", build: buildRangeLab, size: { x: 0, y: 0, z: 0 }, start: { x: 17.1, y: 1.7, z: 0.8, yaw: Math.PI, pitch: 0 }, stands: true, move: "walk" },
  flat: { id: "flat", name: "Pusta płaszczyzna 24×12 m", build: buildFlatLab, size: FLAT_SIZE, start: { x: 8, y: 2.4, z: 2, yaw: Math.PI, pitch: -0.2 }, stands: false, move: "walk" },
  street: { id: "street", name: "Ulica z domami", build: buildStreet, size: STREET_SIZE, start: { x: 12, y: 1.8, z: 10.4, yaw: 0, pitch: 0.02 }, stands: false, move: "walk" },
  levels: {
    id: "levels", name: "Poziomy testowe (L)", build: () => buildActiveLevel().field, size: { x: 0, y: 0, z: 0 }, stands: false, move: "fly",
    get start() { return (active.built ?? buildActiveLevel()).start; },
  },
  dungeon: generated("dungeon", "Lochy (zombie)", DUNGEON_THEME),
  // Dolina: teren, budynki i las trzyma `render/valley` (własne pola); pole świata to tylko mały pusty klocek pod ziemią.
  valley: { id: "valley", name: "Dolina (broń ciężka)", build: () => new DensityField(32, 32, 32, CELL), size: { x: 1024, y: 200, z: 768 }, start: { x: 279, y: 70, z: 455, yaw: -1.4, pitch: -0.09 }, stands: false, move: "walk" },
  town: generated("town", "Miasto o zmierzchu (zombie)", TOWN_THEME),
};
export const BASE_LIST = BASE_IDS.map((id) => BASES[id]);

/** Buduje pole mapy: baza (poligon, płaszczyzna, ulica) i odtworzone operacje edytora. */
export function buildMapField(map: MapFile, reuse?: DensityField): DensityField {
  const f = BASES[map.base].build(map, reuse);
  replayOps(f, map.ops);
  return f;
}
