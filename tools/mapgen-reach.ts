import { buildSector, sectorLayout } from "../src/world/gen/sector";
import { DUNGEON_THEME } from "../src/world/gen/themes/dungeon";
import { TOWN_THEME } from "../src/world/gen/themes/town";
import { NavGrid, WalkColumns } from "../src/world/navgrid";
import type { DensityField } from "../src/world/field";

// THEME=town npx tsx tools/mapgen-reach.ts <od> <do>: czy z wejścia da się dojść do wyjścia, zombie, skrzyń i przedmiotów; ile czego jest w sektorze.
const T = process.env.THEME === "town" ? TOWN_THEME : DUNGEON_THEME, [a, z] = process.argv.slice(2).map(Number) as [number, number];
let old: DensityField | undefined, bad = 0;
const chests: number[] = [];
for (let seed = a; seed <= z; seed++) {
  const l = sectorLayout(T, seed, seed % 4), { field, meta } = buildSector(T, l, seed, seed % 4, old), nav = new NavGrid(new WalkColumns(field, 1.6), 0.25, 0.42);
  old = field;
  nav.flow(meta.start.x, meta.start.z);
  const area = (p: { x: number; z: number }) => meta.areas.find((q) => p.x >= q.x0 && p.x < q.x1 && p.z >= q.z0 && p.z < q.z1)?.preset;
  const check = (what: string, p: { x: number; z: number }, r: number) => { 
    let ok = false; // jakakolwiek dostępna komórka w zasięgu: przedmiot na stole stoi obok, a nie na przejeździe
    for (let q = 0; q < nav.dist.length && !ok; q++) ok = nav.dist[q]! < 200 && Math.hypot(((q % nav.w) + 0.5) * nav.res - p.x, (Math.floor(q / nav.w) + 0.5) * nav.res - p.z) < r;
    if (!ok) { bad++; console.log(`ziarno ${seed}: ${what} w ${area(p)} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) nieosiągalne`); } };
  for (const e of meta.exits) check(e.kind, e.at, 1);
  for (const s of meta.spawns) check("zombie", s, 0.6);
  for (const c of meta.chests) if (!c.shut) check("skrzynia", c.at, 1.3);
  for (const p of meta.loot) check("przedmiot", p, 1.05);
  chests.push(meta.chests.length);
}
console.log(`ziarna ${a}-${z}: nieosiągalne ${bad}, skrzyń średnio ${(chests.reduce((s, v) => s + v, 0) / chests.length).toFixed(1)}, sektorów bez skrzyni ${chests.filter((v) => !v).length}/${chests.length}`);
