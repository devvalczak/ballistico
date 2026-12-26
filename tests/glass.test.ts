import { ISO_D } from "../src/world/field";
import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab, glassPanes, rebuildGlassPanes } from "../src/world/scene";

const mats = materialMap();

function shoot(ammoId: string, paneIdx: number): { left: number; shards: number; pieces: number; cracked: number } {
  const f = buildRangeLab();
  const world = new FieldWorld(f);
  const g = glassPanes()[paneIdx]!;
  const count = () => { let n = 0; for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++; return n; };
  const full = count();
  const ammo = AMMO.find((a) => a.id === ammoId)!;
  const x = ((g.i0 + g.i1) / 2 + 0.3) * CELL, y = ((g.j0 + g.j1) / 2) * CELL;
  const trace = simulateShot(world, ammo, createBullet(ammo, { x, y, z: 3.0 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.05 });
  for (const e of trace.events) if (e.kind === "impact" && e.hit.materialId.endsWith("glass")) applyImpact(f, e, mats);
  const det = detachFloating(f, { i0: g.i0 - 3, j0: g.j0 - 3, k0: g.k0 - 3, i1: g.i1 + 3, j1: g.j1 + 3, k1: g.k1 + 3 }, mats);
  let cracked = 0;
  if (f.damage) for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) if (f.damage.get(f.idx(i, j, k)) >= 200) cracked++;
  return { left: count() / full, shards: det.filter((r) => r.kind === "fragment").length, pieces: det.length, cracked: cracked / full };
}

describe("szkło: dziura, pęknięcia i odpadające odłamki", () => {
  it("stoisko ma pięć szyb w ścianie (trzy zwykłe, hartowana, klejona), każda w ramie z betonu", () => {
    const f = buildRangeLab();
    const panes = glassPanes();
    expect(panes).toHaveLength(5);
    for (const g of panes) {
      const mid = f.idx(Math.floor((g.i0 + g.i1) / 2), Math.floor((g.j0 + g.j1) / 2), g.k0);
      expect(f.dAt(mid)).toBeGreaterThanOrEqual(0.5);
      expect(f.dAt(f.idx(g.i0 - 1, g.j0 + 2, g.k0))).toBeGreaterThanOrEqual(0.5); // rama obok szyby
    }
  });

  it("strzał z karabinu robi dziurę i pęknięcia, ale szyba zostaje w ramie (bez odłamków)", () => {
    for (const idx of [0, 1, 2]) {
      const r = shoot("556_fmj", idx);
      expect(r.left).toBeGreaterThan(0.55); // AF7: pocisk spłaszcza się już w szybie i oddaje jej więcej energii (dawniej > 0,8)
      expect(r.left).toBeLessThan(1);
      expect(r.shards).toBe(0);
    }
  });

  it("slug 12 ga (ok. 0,75 kJ oddane szybie wg modelu Ponceleta) tnie dużą szybę na odłamki, które odpadają", () => {
    const r = shoot("12ga_slug", 2);
    expect(r.shards).toBeGreaterThanOrEqual(2);
    expect(r.left).toBeLessThan(0.7);
  });

  it("rebuildGlassPanes przywraca całe szyby po pęknięciach", () => {
    const f = buildRangeLab();
    const g = glassPanes()[1]!;
    f.carveSphere(((g.i0 + g.i1) / 2) * CELL, ((g.j0 + g.j1) / 2) * CELL, g.k0 * CELL, 0.2);
    expect(f.dAt(f.idx(Math.floor((g.i0 + g.i1) / 2), Math.floor((g.j0 + g.j1) / 2), g.k0))).toBeLessThan(0.5);
    rebuildGlassPanes(f);
    expect(f.dAt(f.idx(Math.floor((g.i0 + g.i1) / 2), Math.floor((g.j0 + g.j1) / 2), g.k0))).toBeGreaterThanOrEqual(0.5);
  });

  it("szkło hartowane po jednym strzale z karabinu rozsypuje się w całej tafli, klejone pęka, ale trzyma się razem", () => {
    const t = shoot("556_fmj", 3);
    expect(t.pieces).toBeGreaterThan(10); // drobnica z całej tafli
    expect(t.left).toBeLessThan(0.8);
    expect(t.cracked).toBeGreaterThan(0.2);
    const l = shoot("556_fmj", 4);
    expect(l.left).toBeGreaterThan(0.95); // folia: nic nie odpada
    expect(l.pieces).toBe(0);
    expect(l.cracked).toBeGreaterThan(0.05); // ale pajęczyna jest (wybielenie)
    const plain = shoot("556_fmj", 1);
    expect(t.left).toBeLessThan(plain.left); // hartowane traci więcej niż zwykłe
  });

  it("obszar zmian po strzale w szybę hartowaną nie wychodzi poza taflę (pęknięcia promieniste mają kilka metrów, pęka tylko szyba)", () => {
    // Dawniej `fractureTube` zwracał obwiednię całej rury pęknięcia: 14,6 m × cała wysokość świata, a kruszenie, odrywanie i przebudowa
    // siatki szły po tym pasie (ponad 1 s w klatce, logs/ 2026-12-25 01:22).
    const f = buildRangeLab();
    const g = glassPanes()[3]!;
    const ammo = AMMO.find((a) => a.id === "556_fmj")!;
    const x = ((g.i0 + g.i1) / 2 + 0.3) * CELL, y = ((g.j0 + g.j1) / 2) * CELL;
    const trace = simulateShot(new FieldWorld(f), ammo, createBullet(ammo, { x, y, z: 3.0 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.05 });
    const e = trace.events.find((x) => x.kind === "impact" && x.hit.materialId === "tempered_glass");
    expect(e && e.kind === "impact").toBe(true);
    const b = applyImpact(f, e as Extract<typeof e, { kind: "impact" }>, mats)!;
    expect(b.i0).toBeGreaterThanOrEqual(g.i0 - 2); expect(b.i1).toBeLessThanOrEqual(g.i1 + 2);
    expect(b.j0).toBeGreaterThanOrEqual(g.j0 - 2); expect(b.j1).toBeLessThanOrEqual(g.j1 + 2);
  });
});

describe("drobnica ze szkła hartowanego", () => {
  it("kostki spadają na ziemię i zostają leżeć (nie znikają jak pył), a ilość rośnie z masą rozsypanej tafli", async () => {
    const THREE = await import("three");
    const { DebrisSystem } = await import("../src/render/debris");
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const d = new DebrisSystem(new THREE.Scene(), (p) => p.y < 0, rnd);
    const n = d.cullet(new THREE.Vector3(0, 1, 0), 480, [0.6, 0.8, 0.8]);
    expect(n).toBeGreaterThan(200);
    for (let t = 0; t < 8; t += 1 / 60) d.update(1 / 60);
    expect(d.count).toBe(n); // po 8 s żadna nie zniknęła
    const ys = d.positions().map((p) => p.y);
    expect(Math.max(...ys)).toBeLessThan(0.05); // leżą na ziemi
    const bigger = new DebrisSystem(new THREE.Scene(), (p) => p.y < 0, rnd);
    expect(bigger.cullet(new THREE.Vector3(0, 1, 0), 40, [1, 1, 1])).toBeLessThan(n);
    for (let t = 0; t < 80; t += 1 / 30) d.update(1 / 30);
    expect(d.count).toBe(0); // po minucie sprzątnięte
  });
});
