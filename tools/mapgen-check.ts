import { materialMap } from "../src/core";
import { hangingComponents } from "../src/world/detach";
import { buildSector, sectorLayout, singleLayout } from "../src/world/gen/sector";
import { DUNGEON_THEME } from "../src/world/gen/themes/dungeon";
import { TOWN_THEME } from "../src/world/gen/themes/town";
import { scanSections } from "../src/world/structure";

// npx tsx tools/mapgen-check.ts <preset> | sektor <ziarno> [sektor]: czas budowy, luźne bryły i przekroje powyżej 50% nośności.
const T = process.env.THEME === "town" ? TOWN_THEME : DUNGEON_THEME; // THEME=town: miasto
const [id, a, b] = process.argv.slice(2);
const l = id === "sektor" ? sectorLayout(T, Number(a ?? 1), Number(b ?? 0)) : singleLayout(T, id!, 0, T.presets.find((p) => p.id === id)!.sockets.map(() => true));
const t0 = performance.now(), { field: f, meta } = buildSector(T, l, 1, 1), t1 = performance.now();
// Okno bez gruntu dookoła: brzeg okna liczy się jako oparcie, a przelanie całego gruntu trwa ponad 10 s.
const all = { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 };
const loose = hangingComponents(f, all, 0), t2 = performance.now();
const secs = scanSections(f, all, materialMap(), 0.5, 64), t3 = performance.now();
console.log(id, `${f.nx}x${f.ny}x${f.nz}`, "budowa", Math.round(t1 - t0), "ms, luźne", Math.round(t2 - t1), "ms, przekroje", Math.round(t3 - t2), "ms, światła", meta.lights.length, "zombie", meta.spawns.length);
for (const h of loose) console.log("  luźne", h.points, h.center);
for (const s of secs) console.log("  przekrój", s.neck.ratio.toFixed(2), s.neck.center, "materiał", s.neck.materialIdx, "kg", s.neck.load?.mass.toFixed(0));
if (id === "sektor") for (let z = 0; z < l.d; z++) console.log(Array.from({ length: l.w }, (_, x) => { const c = l.cells[x + l.w * z]!; return (c < 0 ? "." : l.placements[c]!.preset).padEnd(13); }).join(""));
