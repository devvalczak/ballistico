import { buildSector, sectorLayout } from "../src/world/gen/sector";
import { DUNGEON_THEME } from "../src/world/gen/themes/dungeon";
import { TOWN_THEME } from "../src/world/gen/themes/town";
import { NavGrid, WalkColumns } from "../src/world/navgrid";

// npx tsx tools/mapgen-plan.ts <ziarno> [sektor]: plan przejezdności w znakach (# nieprzejezdne, . droga z wejścia, o przejezdne, ale odcięte; S start, E wyjście, z zombie).
const T = process.env.THEME === "town" ? TOWN_THEME : DUNGEON_THEME; // THEME=town: miasto
const seed = Number(process.argv[2] ?? 1), sector = Number(process.argv[3] ?? 0);
const { field, meta } = buildSector(T, sectorLayout(T, seed, sector), seed, sector), nav = new NavGrid(new WalkColumns(field, 1.6), 0.25, 0.42);
nav.flow(meta.start.x, meta.start.z);
const rows: string[][] = Array.from({ length: nav.h }, (_, z) => Array.from({ length: nav.w }, (_, x) => (!nav.walkable(x + nav.w * z) ? "#" : nav.dist[x + nav.w * z]! < 1e6 ? "." : "o")));
const put = (p: { x: number; z: number }, c: string) => { rows[Math.floor(p.z / nav.res)]![Math.floor(p.x / nav.res)] = c; };
for (const s of meta.spawns) put(s, "z");
for (const e of meta.exits) put(e.arrive, e.kind === "next" ? "E" : "P");
put(meta.start, "S");
console.log(rows.map((r) => r.join("")).join("\n"));
