import { describe, expect, it } from "vitest";
import { createRng, MATERIALS } from "../src/core";
import { Walker } from "../src/core/walker";
import { createZombie, dropToFloor, moveOnNav, type ZombieNav } from "../src/core/zombie";
import { buildSector, sectorLayout, singleLayout } from "../src/world/gen/sector";
import { TOWN_THEME as T } from "../src/world/gen/themes/town";
import { NavGrid, WalkColumns } from "../src/world/navgrid";
import { fieldWalk } from "../src/world/walkworld";

const q = T.presets.find((p) => p.id === "kamienica")!, M = T.cfg.module, O = M.marginM + M.sizeM, F = M.floorM, UP = F + 3.1;
const house = () => buildSector(T, singleLayout(T, "kamienica", 0, q.sockets.map((_, i) => i === 0)), 1, 1);
const api = (nav: NavGrid, cols: WalkColumns): ZombieNav => ({
  direction: (x, z, y) => nav.direction(x, z, y), lineWalkable: (a, b, c, d, y0, y1) => nav.lineWalkable(a, b, c, d, y0, y1), path: (a, b, c, d, y0, y1) => nav.path(a, b, c, d, y0, y1),
  floorAt: (x, z, y) => { const c = nav.cellOf(x, z, y); return nav.walkable(c) ? cols.at(x, z, nav.floor[c]) : NaN; },
});

describe("piętra", () => {
  const { field: f } = house(), cols = new WalkColumns(f), nav = new NavGrid(cols), at = (x: number, z: number) => [O + x, O + z] as const;

  it("nad sobą są dwie podłogi, a zapytanie z wysokością stóp albo oczu trafia w swoją", () => {
    const [x, z] = at(1, 1);
    for (const h of [0, 1.62]) { expect(nav.floor[nav.cellOf(x, z, F + h)]).toBeCloseTo(F, 1); expect(nav.floor[nav.cellOf(x, z, UP + h)]).toBeCloseTo(UP, 1); }
    expect(nav.lineWalkable(x, z, ...at(1.5, 1), F, F)).toBe(true);
    expect(nav.lineWalkable(x, z, ...at(1.5, 1), F, UP)).toBe(false); // ktoś jest nad nami, nie przed nami
  });
  it("z parteru na piętro i taras prowadzą schody: droga wchodzi stopniami, nie skacze, a postać nią dochodzi", () => {
    const N = api(nav, cols), b = createZombie(1, ...([at(1, 1)[0], F, at(1, 1)[1]] as const), createRng(1)), [gx, gz] = at(2, 6.6);
    const p = nav.path(b.x, b.z, gx, gz, F, UP)!;
    expect(p).not.toBeNull(); expect(p[p.length - 1]!.y).toBeCloseTo(UP, 1);
    let top = 0;
    for (const w of p) for (let i = 0; i < 400 && Math.hypot(w.x - b.x, w.z - b.z) > 0.05; i++) {
      const l = Math.hypot(w.x - b.x, w.z - b.z), s = Math.min(0.03, l), y = b.y;
      moveOnNav(b, ((w.x - b.x) / l) * s, ((w.z - b.z) / l) * s, N, 0.25);
      top = Math.max(top, Math.abs(b.y - y));
    }
    expect(Math.hypot(b.x - gx, b.z - gz)).toBeLessThan(0.4); expect(b.y).toBeCloseTo(UP, 1); expect(top).toBeLessThan(0.3);
  });
  it("gracz wchodzi po schodach i mieści się pod stropem", () => {
    const w = new Walker(), g = fieldWalk(f), p = { x: at(2.2, 3.2)[0], y: F, z: at(2.2, 3.2)[1] };
    for (let i = 0; i < 60 * 4; i++) { w.step(p, 1.8, 0, false, 1 / 60, g); w.stance(p, "stand", 1 / 60, g); }
    expect(p.y).toBeCloseTo(UP, 1); expect(p.x).toBeGreaterThan(at(6.3, 0)[0]);
  });
  it("dziura w stropie: piętro przestaje być przejezdne w tym miejscu, a stojący tam spada na parter", () => {
    const [x, z] = at(1.6, 1.4), n = (v: number) => Math.round(v / f.cell), b = createZombie(1, x, UP, z, createRng(1));
    const box = { i0: n(x - 0.6), j0: n(UP - 0.5), k0: n(z - 0.6), i1: n(x + 0.6), j1: n(UP + 0.1), k1: n(z + 0.6) };
    f.clearBox(box.i0, box.j0, box.k0, box.i1, box.j1, box.k1);
    cols.updateBounds(box); nav.rebuildBounds(box);
    for (let i = 0; i < 60; i++) dropToFloor(b, api(nav, cols), 1 / 60);
    expect(b.y).toBeCloseTo(F, 1);
  });
});

it.each([3, 5, 6, 7])("miasto, ziarno %i: jest kamienica, a na jej piętro i taras da się wejść z ulicy", (seed) => {
  const { field: f, meta } = buildSector(T, sectorLayout(T, seed, 0), seed, 0), nav = new NavGrid(new WalkColumns(f));
  const high = meta.spawns.filter((s) => s.y > F + 2);
  expect(high.length).toBeGreaterThanOrEqual(3);
  nav.flow(meta.start.x, meta.start.z, F);
  expect(meta.posts.length).toBeGreaterThanOrEqual(7);
  for (const s of meta.posts) { // stanowisko osiągalne, z widokiem 3 m przed siebie na wysokości oczu (szyba nie zasłania)
    const c = nav.nearestWalkable(s.x, s.z, 2, s.y);
    expect(nav.floor[c]).toBeCloseTo(s.y, 1); expect(nav.dist[c]!).toBeLessThan(200);
    for (let d = 0; d < 3; d += 0.05) { // 30 cm obok środka: w osi okna stoi słupek ramy
      const x = s.x - Math.sin(s.yaw) * d + Math.cos(s.yaw) * 0.3, z = s.z - Math.cos(s.yaw) * d - Math.sin(s.yaw) * 0.3, y = s.y + 1.5;
      if (f.sample(x, y, z) >= 0.5) expect(MATERIALS[f.materialAt(x, y, z) - 1]!.id, `(${x.toFixed(2)}, ${z.toFixed(2)})`).toBe("glass");
    }
  }
  for (const s of meta.spawns) { const c = nav.nearestWalkable(s.x, s.z, 2, s.y); expect(c).toBeGreaterThanOrEqual(0); expect(nav.floor[c]).toBeCloseTo(s.y, 1); expect(nav.dist[c]!).toBeLessThan(200); }
}, 60000);
