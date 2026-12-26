import { MATERIALS } from "../../core/data";
import type { LootPoint } from "../../core/inventory";
import { createRng } from "../../core/rng";
import { DensityField } from "../field";
import { CELL } from "../scene";
import { Brush, nodes, type LightFixture, type XYZ } from "./brush";
import { generateLayout, rotateCell, rotateSide, SIDE_DX, SIDE_DZ, type Layout, type LayoutRules, type Link, type Placement, type PresetShape, type Side } from "./layout";

/**
 * Sektor = układ presetów (`layout.ts`) zbudowany w polu gęstości wg motywu (`Theme`). Motyw to dane i funkcje rysujące presety pędzlem;
 * ten plik jest wspólny dla wszystkich motywów i nie zna lochów. Nowa mapa generowana = nowy motyw (`themes/`), wpis w `data/mapgen.json`
 * i w `BASES` (`world/maps.ts`). Wynik dla gry (światła, zombie, start, przejścia) opisuje `MapMeta`, wspólne dla każdej mapy.
 */
export interface Pose extends XYZ { yaw: number }
export interface MapExit { kind: "next" | "prev"; /** Miejsce przed drzwiami (posadzka). */ at: XYZ; /** Pozycja kamery gracza, który przez nie wchodzi (y = oczy nad posadzką bez wysokości gracza). */ arrive: Pose; label: string }
/** Skrzynia: rzeczy leżą na `slots`, dopóki wieko (pudełko w świecie, m) jest całe, nie da się ich wziąć. */
export interface Chest { at: XYZ; /** Za murem albo kratą bez przejścia. */ shut?: boolean; /** `yaw`: wzdłuż skrzyni. */ slots: Array<XYZ & { yaw: number }>; lid: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number } }
export interface MapMeta {
  lights: LightFixture[];
  /** Punkty pojawiania się postaci (na posadzce). */
  spawns: XYZ[];
  /** Stanowiska strzeleckie (okna piętra, tarasy): stopy i kierunek patrzenia. */
  posts: Pose[];
  /** Miejsca, w których mogą leżeć przedmioty. */
  loot: LootPoint[];
  chests: Chest[];
  start: Pose;
  exits: MapExit[];
  /** Obrysy presetów (m) i ich nazwy. */
  areas: Array<{ preset: string; x0: number; z0: number; x1: number; z1: number }>;
  seed: number; sector: number;
  env: EnvCfg; text: TextCfg;
  /** Podświetlone szyldy: środek lica, kierunek (yaw kamery patrzącej na zewnątrz), wymiary (m) i mocowanie jak w oprawach. */
  signs: Array<XYZ & { yaw: number; w: number; h: number; text: string; color: string; mount: XYZ }>;
}

export interface ModuleCfg { sizeM: number; marginM: number; wallM: number; floorM: number; topM: number; springM: number; riseM: number; hallM: number; doorM: number; doorHeightM: number }
/** Otoczenie mapy: niebo, mgła, światło, dźwięk; barwy jako „#rrggbb”. */
export interface EnvCfg {
  sky: string; fog: string; fogDensity: number;
  /** Światło rozproszone: natężenie i barwy z góry i z dołu. */
  hemi: number; hemiSky: string; hemiGround: string;
  /** Księżyc albo słońce (0 = pod ziemią, bez niego). */
  sun: number; sunColor: string;
  /** Jasność pod gołym niebem dla wzroku zombie 0–1. */
  daylight: number;
  look: "dungeon" | "dusk"; space: "open" | "dungeon";
  /** Jak daleko odkrywa się minimapa (m) i czy gracz zaczyna z zapaloną latarką. */
  revealM: number; flashlight: boolean;
  /** Gwiaździste niebo (0–1, brak = jednolita barwa) i zarys zabudowy za granicą mapy. */
  stars?: number; skyline?: boolean;
}
/** Nazwy w komunikatach: miejsce, jednostka mapy, przejście. */
export interface TextCfg { level: string; locked: string; clear: string }
export interface ThemeCfg extends LayoutRules { name: string; module: ModuleCfg; env: EnvCfg; text: TextCfg }

export interface BuildCtx {
  b: Brush; m: ModuleCfg; rng: () => number;
  /** Przejście w gnieździe o tym numerze. */
  used: readonly boolean[];
  sector: number;
  meta: MapMeta;
}
export interface Preset extends PresetShape { build(c: BuildCtx): void }
export interface Theme {
  cfg: ThemeCfg;
  presets: readonly Preset[];
  /** Grunt, posadzka i wypełnienie nieużytych modułów. */
  base(b: Brush, size: { x: number; z: number }, m: ModuleCfg): void;
  solid(b: Brush, m: ModuleCfg): void;
  /** Ściana na krawędzi modułów między presetami `from` i `to` (null = nic za nią): x od 0 do `sizeM`, z w poprzek, środek w z = 0. */
  edge(b: Brush, m: ModuleCfg, from: string, to: string | null, style: EdgeStyle): void;
  /** Przejście w tej ścianie (ten sam układ, strona +z = element `b`). */
  link(b: Brush, l: Link, m: ModuleCfg, rng: () => number, from: string, to: string | null, meta: MapMeta): void;
}
/** Losowa liczba 0–1 stała dla elementu po każdej stronie ściany (wygląd elewacji). */
export interface EdgeStyle { from: number; to: number }

/** Ziarno sektora z ziarna mapy: kolejne sektory są niezależne, a wracając, dostajemy ten sam. */
export const sectorSeed = (seed: number, sector: number): number => (Math.imul(seed + 1, 73856093) ^ Math.imul(sector + 1, 19349663)) >>> 0;

export const sectorLayout = (t: Theme, seed: number, sector: number): Layout => generateLayout(t.presets, t.cfg, sectorSeed(seed, sector));

/** Rozmiar pola sektora (węzły). */
export function sectorSize(cfg: ThemeCfg, cells = cfg.cells): [number, number, number] {
  const m = cfg.module;
  return [nodes(cells[0] * m.sizeM + 2 * m.marginM), nodes(m.topM + 0.1), nodes(cells[1] * m.sizeM + 2 * m.marginM)];
}

export function buildSector(t: Theme, layout: Layout, seed: number, sector: number, reuse?: DensityField): { field: DensityField; meta: MapMeta } {
  const m = t.cfg.module, M = m.sizeM, O = m.marginM, top = m.topM - m.floorM;
  const f = new DensityField(...sectorSize(t.cfg, [layout.w, layout.d]), CELL, reuse);
  const meta: MapMeta = { lights: [], spawns: [], posts: [], loot: [], chests: [], start: { x: 0, y: 0, z: 0, yaw: 0 }, exits: [], areas: [], signs: [], seed, sector, env: t.cfg.env, text: t.cfg.text };
  const rngAt = (i: number) => createRng((layout.seed ^ Math.imul(i + 1, 83492791)) >>> 0);
  const name = (i: number): string | null => (i < 0 ? null : layout.placements[i]!.preset);
  const at = (x: number, z: number) => (x >= 0 && z >= 0 && x < layout.w && z < layout.d ? layout.cells[x + layout.w * z]! : -1);

  const all = { x: f.nx * CELL, z: f.nz * CELL };
  t.base(new Brush(f, all.x, all.z, 0, 0, 0, m.floorM, top), all, m);
  for (let z = 0; z < layout.d; z++) for (let x = 0; x < layout.w; x++) if (at(x, z) < 0) t.solid(new Brush(f, M, M, 0, O + x * M, O + z * M, m.floorM, top), m);

  // Ściany między elementami. Pędzel krawędzi: oś x wzdłuż ściany, obrót 1 dla ścian wzdłuż z.
  const edge = (x: number, z: number, side: Side): Brush => {
    const cx = O + (x + 0.5) * M + SIDE_DX[side] * M / 2, cz = O + (z + 0.5) * M + SIDE_DZ[side] * M / 2; // środek krawędzi
    // Obrót dobrany tak, żeby +z pędzla wskazywało na zewnątrz modułu, czyli na element `b`.
    const rot = ([2, 3, 0, 1] as const)[side], along = side === 0 || side === 2;
    return new EdgeBrush(f, M, rot, along ? cx - M / 2 : cx, along ? cz : cz - M / 2, m.floorM, top);
  };
  for (let z = 0; z < layout.d; z++) for (let x = 0; x < layout.w; x++) {
    const a = at(x, z);
    if (a < 0) continue;
    for (let s = 0 as Side; s < 4; s = (s + 1) as Side) {
      const b = at(x + SIDE_DX[s], z + SIDE_DZ[s]);
      if (b === a || (b >= 0 && s !== 1 && s !== 2)) continue; // wnętrze elementu albo krawędź już narysowana
      t.edge(edge(x, z, s), m, name(a)!, name(b), { from: rngAt(5000 + a)(), to: b < 0 ? 0 : rngAt(5000 + b)() });
    }
  }
  const byId = new Map(t.presets.map((p) => [p.id, p]));
  for (const p of layout.placements) {
    const q = byId.get(p.preset)!, r = p.rot % 2 === 1, w = q.w * M, d = q.d * M, x0 = O + p.x * M, z0 = O + p.z * M;
    meta.areas.push({ preset: q.id, x0, z0, x1: x0 + (r ? d : w), z1: z0 + (r ? w : d) });
    q.build({ b: new Brush(f, w, d, p.rot, x0, z0, m.floorM, top), m, rng: rngAt(p.index), used: p.used, sector, meta });
  }
  layout.links.forEach((l, i) => t.link(edge(l.x, l.z, l.side), l, m, rngAt(1000 + i), name(l.a)!, name(l.b), meta));
  // Okno, za którym stoi ściana sąsiedniego domu, nie jest stanowiskiem strzeleckim.
  meta.posts = meta.posts.filter((s) => {
    for (let d = 0; d < 3; d += 0.05) {
      const x = s.x - Math.sin(s.yaw) * d + Math.cos(s.yaw) * 0.3, z = s.z - Math.cos(s.yaw) * d - Math.sin(s.yaw) * 0.3, y = s.y + 1.5;
      if (f.sample(x, y, z) >= 0.5 && MATERIALS[f.materialAt(x, y, z) - 1]!.id !== "glass") return false;
    }
    return true;
  });
  return { field: f, meta };
}

/** Pędzel ściany: z = 0 leży na krawędzi modułów, więc obrót idzie wokół niej (obrys o głębokości 0). */
class EdgeBrush extends Brush {
  constructor(f: DensityField, len: number, rot: 0 | 1 | 2 | 3, ox: number, oz: number, floor: number, top: number) { super(f, len, 0, rot, ox, oz, floor, top); }
}

/** Układ z jednego presetu (test i podgląd): wszystkie gniazda z `open` mają przejście w pustkę za ścianą. */
export function singleLayout(t: Theme, id: string, rot: 0 | 1 | 2 | 3, open: readonly boolean[]): Layout {
  const q = t.presets.find((p) => p.id === id)!, w = rot % 2 ? q.d : q.w, d = rot % 2 ? q.w : q.d;
  const p: Placement = { index: 0, preset: id, x: 1, z: 1, rot, used: [...open] };
  const cells = new Int16Array((w + 2) * (d + 2)).fill(-1);
  for (let z = 1; z <= d; z++) for (let x = 1; x <= w; x++) cells[x + (w + 2) * z] = 0;
  const links = q.sockets.flatMap((k, i): Link[] => {
    if (!open[i]) return [];
    const c = rotateCell(k.x, k.z, q.w, q.d, rot);
    return [{ a: 0, b: -1, x: 1 + c.x, z: 1 + c.z, side: rotateSide(k.side, rot), kind: k.kind, loop: false, style: k.kind === "hall" ? "open" : "arch" }];
  });
  return { seed: 1, w: w + 2, d: d + 2, placements: [p], links, start: 0, exit: 0, cells };
}
