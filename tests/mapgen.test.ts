import { describe, expect, it } from "vitest";
import { Brush } from "../src/world/gen/brush";
import { generateLayout, SIDE_DX, SIDE_DZ, type Rot } from "../src/world/gen/layout";
import { FieldMemory } from "../src/world/gen/memory";
import { buildSector, sectorLayout } from "../src/world/gen/sector";
import { DUNGEON_THEME as T } from "../src/world/gen/themes/dungeon";
import { TOWN_THEME } from "../src/world/gen/themes/town";
import { DensityField, GRAIN, D_ONE } from "../src/world/field";
import { MapRaster, RASTER } from "../src/world/mapraster";
import { NavGrid, WalkColumns } from "../src/world/navgrid";

describe("generator układu", () => {
  it.each([["lochy", T], ["miasto", TOWN_THEME]] as const)("%s, 300 ziaren: bez nakładania, wszystko połączone, wyjście daleko, limity presetów, powtarzalność", (_n, T) => {
    const shapes = new Set<string>();
    for (let seed = 0; seed < 300; seed++) {
      const l = generateLayout(T.presets, T.cfg, seed);
      let area = 0;
      for (const p of l.placements) { const q = T.presets.find((x) => x.id === p.preset)!; area += q.w * q.d; }
      expect(area).toBe(l.cells.filter((c) => c >= 0).length); // żaden moduł nie ma dwóch właścicieli
      const near = new Map<number, number[]>(), dist = new Map([[l.start, 0]]);
      for (const k of l.links) {
        if (!k.loop) for (const [a, b] of [[k.a, k.b], [k.b, k.a]] as const) near.set(a, [...(near.get(a) ?? []), b]);
        expect(l.cells[k.x + l.w * k.z]).toBe(k.a);
        expect(l.cells[k.x + SIDE_DX[k.side] + l.w * (k.z + SIDE_DZ[k.side])]).toBe(k.b);
        expect(["boards", "bars"].includes(k.style) && !k.loop).toBe(false);
      }
      for (const q = [l.start]; q.length; ) { const a = q.shift()!; for (const b of near.get(a) ?? []) if (!dist.has(b)) { dist.set(b, dist.get(a)! + 1); q.push(b); } }
      expect(dist.size).toBe(l.placements.length); // cała mapa osiągalna bez pętli
      expect(dist.get(l.exit)!).toBeGreaterThanOrEqual(T.cfg.minExitSteps);
      for (const [id, r] of Object.entries(T.cfg.presets)) expect(l.placements.filter((p) => p.preset === id).length).toBeLessThanOrEqual(r.max ?? Infinity);
      shapes.add(JSON.stringify(l.placements));
    }
    expect(shapes.size).toBe(300);
    expect(generateLayout(T.presets, T.cfg, 7)).toEqual(generateLayout(T.presets, T.cfg, 7));
  });
});

describe("pędzel presetu", () => {
  it("obrót przenosi materiał i słoje, a punkt wskazuje to samo miejsce", () => {
    for (const rot of [0, 1, 2, 3] as Rot[]) {
      const f = new DensityField(80, 40, 80, 0.025), b = new Brush(f, 1, 0.5, rot, 0.5, 0.5, 0.2, 0.7);
      b.box(0.1, 0, 0.1, 0.4, 0.2, 0.2, "wood", GRAIN.x);
      const p = b.point(0.25 - 0.0125, 0.1, 0.15 - 0.0125), n = f.idx(Math.round(p.x / 0.025), Math.round(p.y / 0.025), Math.round(p.z / 0.025));
      expect(f.dAt(n), `obrót ${rot}`).toBe(1);
      expect(f.grain.get(n)).toBe(rot % 2 ? GRAIN.z : GRAIN.x);
      expect((f.dens.reduce((s, v) => s + v, 0) / D_ONE)).toBe(12 * 8 * 4);
    }
  });
});

describe("sektor", () => {
  it.each([[1, "lochy", T], [2, "lochy", T], [3, "lochy", T], [4, "lochy", T], [5, "lochy", T], [14, "lochy", T], [1, "miasto", TOWN_THEME], [2, "miasto", TOWN_THEME], [8, "miasto", TOWN_THEME], [10, "miasto", TOWN_THEME], [35, "miasto", TOWN_THEME], [27, "miasto", TOWN_THEME], [90, "miasto", TOWN_THEME]] as const)("ziarno %i (%s): z wejścia da się dojść do wyjścia, każdego punktu zombie i skrzyni; oprawy trzymają się ściany", (seed, _n, T) => {
    const { field: f, meta } = buildSector(T, sectorLayout(T, seed, 0), seed, 0);
    const nav = new NavGrid(new WalkColumns(f));
    nav.flow(meta.start.x, meta.start.z);
    const exit = meta.exits.find((e) => e.kind === "next")!;
    expect(meta.exits.length).toBe(1); // w pierwszym sektorze nie ma powrotu
    for (const [n, p] of [["wyjście", exit.arrive], ...meta.spawns.map((s, i) => [`zombie ${i}`, s] as const)] as const) {
      const at = nav.nearestWalkable(p.x, p.z, 2, p.y);
      expect(at, n).toBeGreaterThanOrEqual(0);
      expect(nav.dist[at]!, n).toBeLessThan(200);
    }
    for (const c of meta.chests.filter((q) => !q.shut)) { // komórka, z której gracz sięgnie do wieka
      let best = Infinity;
      for (let q = 0; q < nav.dist.length; q++) if (nav.dist[q]! < 200) best = Math.min(best, Math.hypot(nav.point(q).x - c.at.x, nav.point(q).z - c.at.z));
      expect(best, "skrzynia").toBeLessThan(1.4);
    }
    for (const t of meta.lights) expect(f.sample(t.mount.x, t.mount.y, t.mount.z)).toBeGreaterThanOrEqual(0.5);
  }, 60000);

  it("pole oddane do ponownego użycia daje identyczny sektor; zmiany wracają po odbudowie", () => {
    const a = buildSector(T, sectorLayout(T, 5, 1), 5, 1).field, mem = new FieldMemory();
    const dirty = buildSector(T, sectorLayout(T, 6, 1), 6, 1).field;
    const b = buildSector(T, sectorLayout(T, 5, 1), 5, 1, dirty).field;
    expect(b.dens).toBe(dirty.dens);
    const same = (p: DensityField, q: DensityField) => { for (let n = 0; n < p.dens.length; n++) if (p.dAt(n) !== q.dAt(n) || p.material[n] !== q.material[n] || p.grain.get(n) !== q.grain.get(n)) return n; return -1; };
    expect(same(a, b)).toBe(-1);
    const box = { i0: 200, j0: 20, k0: 200, i1: 260, j1: 90, k1: 250 };
    b.clearBox(box.i0, box.j0, box.k0, box.i1, box.j1, box.k1); b.raiseDamage(b.idx(199, 30, 210), 0.5); mem.mark(box);
    const patch = mem.capture(b);
    expect(patch.bytes).toBeLessThan(5e6);
    mem.clear(); mem.restore(a, patch);
    expect(same(a, b)).toBe(-1);
    expect(a.getDamage(a.idx(199, 30, 210))).toBeCloseTo(0.5, 2);
  }, 60000);
});

describe("minimapa z pola", () => {
  it("mur, posadzka, krata; odkrywa się tylko to, co widać, a wyburzony mur znika z mapy", () => {
    const f = new DensityField(200, 100, 200, 0.025);
    f.fillBox(0, 0, 0, 200, 8, 200, "concrete");
    f.fillBox(96, 8, 0, 104, 100, 200, "brick"); // mur w x = 2,5 m
    f.fillBox(40, 8, 40, 41, 90, 41, "steel"); // pręt
    const r = new MapRaster(f, 0.2), at = (x: number, z: number) => r.cells[Math.floor(x / r.res) + r.w * Math.floor(z / r.res)];
    expect(at(0.5, 2)).toBe(RASTER.floor); expect(at(2.5, 2)).toBe(RASTER.wall); expect(at(1.01, 1.01)).toBe(RASTER.thin);
    r.reveal(1, 2.5, 10);
    expect(r.isSeen(1.5, 2.5)).toBe(true); expect(r.isSeen(2.5, 2.5)).toBe(true); expect(r.isSeen(3.5, 2.5)).toBe(false);
    f.clearBox(96, 8, 80, 104, 100, 120);
    r.mark({ i0: 96, j0: 8, k0: 80, i1: 104, j1: 100, k1: 120 }); r.refresh();
    expect(at(2.5, 2.5)).toBe(RASTER.floor);
    r.reveal(1, 2.5, 10);
    expect(r.isSeen(3.5, 2.5)).toBe(true);
  });
});
