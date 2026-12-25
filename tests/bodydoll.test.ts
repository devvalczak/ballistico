import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BodyDoll, humanoidDoll, withCapsules, type PartName, type RestJoints } from "../src/core/bodydoll";
import { floorCollide } from "../src/core/ragdoll";

const META = JSON.parse(readFileSync(new URL("../public/models/zombies/bodies.json", import.meta.url), "utf8")) as { bodies: { joints: Record<string, [number, number, number]> }[] };
const REST: RestJoints = Object.fromEntries(Object.entries(META.bodies[0]!.joints).map(([k, [x, y, z]]) => [k, { x, y, z }]));
const floor = floorCollide(0);
const run = (d: BodyDoll, s: number, each?: () => void) => { let t = 0; while (t < s && !d.asleep) { d.step(1 / 60, floor); each?.(); t += 1 / 60; } return t; };

describe("ragdoll z brył sztywnych (XPBD)", () => {
  it("spadek swobodny: środek masy spada o g·t²/2, stawy się nie rozchodzą", () => {
    const d = humanoidDoll(REST, 1);
    const y0 = d.x[1]!;
    for (let i = 0; i < 30; i++) d.step(1 / 60, () => null);
    expect(y0 - d.x[1]!).toBeCloseTo((9.81 * 0.25) / 2, 1);
    expect(d.jointError()).toBeLessThan(0.002);
  });

  it("pchnięta postać pada, nie wchodzi w posadzkę, kolana i łokcie zginają się tylko we właściwą stronę, zasypia", () => {
    for (const [vx, vz] of [[0, 1.2], [0, -1.2], [1, 0], [-0.7, 0.7]] as const) {
      const d = humanoidDoll(REST, 1);
      d.holdPose(1);
      for (let i = 0; i < d.n; i++) { const y = d.x[i * 3 + 1]!; d.v[i * 3] = vx * y; d.v[i * 3 + 2] = vz * y; }
      let err = 0, lo = 9;
      const t = run(d, 10, () => {
        err = Math.max(err, d.jointError());
        for (const k of ["legLL", "legLR", "armLL", "armLR"] as const) lo = Math.min(lo, d.hingeAngle(k));
      });
      expect(d.asleep, `kierunek ${vx},${vz}`).toBe(true);
      expect(t).toBeLessThan(8);
      expect(err).toBeLessThan(0.03);
      expect(lo).toBeGreaterThan(-0.25);
      const head = d.center(d.index("head")), chest = d.center(d.index("chest"));
      expect(chest.y).toBeLessThan(0.3);
      expect(head.y).toBeLessThan(0.35);
      for (let i = 0; i < d.n; i++) expect(d.x[i * 3 + 1]!, d.names[i]).toBeGreaterThan(0.02);
    }
  });

  it("ciało upuszczone na leżące ciało zostaje na nim, a nie w nim", () => {
    const a = humanoidDoll(REST, 1);
    for (let i = 0; i < a.n; i++) a.v[i * 3 + 2] = -1.2 * a.x[i * 3 + 1]!;
    run(a, 10);
    const caps = new Float64Array(a.n * 7);
    for (let i = 0; i < a.n; i++) a.capsule(i, caps, i * 7);
    const chest = a.center(a.index("chest"));
    const both = withCapsules(floor, caps, a.n);
    expect(both(chest.x, chest.y + 0.05, chest.z, 0.05)).not.toBeNull();
    expect(both(chest.x + 5, 1, chest.z, 0.05)).toBeNull();
    const b = humanoidDoll(REST, 1), dx = chest.x - b.x[b.index("chest") * 3]!, dz = chest.z - b.x[b.index("chest") * 3 + 2]!;
    for (let i = 0; i < b.n; i++) { b.x[i * 3]! += dx; b.x[i * 3 + 2]! += dz; b.x[i * 3 + 1]! += 0.5; }
    for (let t = 0; t < 10 && !b.asleep; t += 1 / 60) b.step(1 / 60, both);
    const mine = new Float64Array(7);
    let worst = 0, who = "";
    for (let i = 0; i < b.n; i++) {
      b.capsule(i, mine, 0);
      for (const f of [0, 0.5, 1]) {
        const h = withCapsules(() => null, caps, a.n)(mine[0]! + (mine[3]! - mine[0]!) * f, mine[1]! + (mine[4]! - mine[1]!) * f, mine[2]! + (mine[5]! - mine[2]!) * f, mine[6]!);
        if (h && h.depth > worst) { worst = h.depth; who = b.names[i]!; }
      }
    }
    expect(worst, who).toBeLessThan(0.06);
  });

  it("energia nie rośnie z niczego: kinetyczna nie przekracza oddanej potencjalnej", () => {
    const d = humanoidDoll(REST, 1);
    const pot = () => { let e = 0; for (let i = 0; i < d.n; i++) e += d.mass[i]! * 9.81 * d.x[i * 3 + 1]!; return e; };
    const e0 = pot();
    let worst = -Infinity;
    run(d, 6, () => { worst = Math.max(worst, d.kinetic() + pot() - e0); });
    expect(worst).toBeLessThan(e0 * 0.03);
  });

  it("popęd pocisku: pęd całkowity zmienia się o J, trafienie poza środkiem obraca część", () => {
    const d = humanoidDoll(REST, 1);
    const c = d.center(d.index("chest"));
    d.impulse(d.index("chest"), { x: c.x + 0.15, y: c.y, z: c.z }, 0, 0, 10);
    let p = 0;
    for (let i = 0; i < d.n; i++) p += d.mass[i]! * d.v[i * 3 + 2]!;
    expect(p).toBeCloseTo(10, 6);
    expect(Math.abs(d.w[d.index("chest") * 3 + 1]!)).toBeGreaterThan(0.5);
  });

  it("oderwana ręka i ciało bez ręki to osobne, mniejsze ragdolle", () => {
    const arm = humanoidDoll(REST, 1, new Set<PartName>(["armUL", "armLL"]));
    expect(arm.names).toEqual(["armUL", "armLL"]);
    run(arm, 6);
    expect(arm.asleep).toBe(true);
    expect(arm.x[1]!).toBeLessThan(0.12);
  });
});

describe("ragdoll na polu gęstości lochów", () => {
  it("ciało pchnięte na filar krypty leży na posadzce i nie wchodzi w mur", async () => {
    const { buildSector, singleLayout } = await import("../src/world/gen/sector"), { DUNGEON_THEME } = await import("../src/world/gen/themes/dungeon");
    const DUNGEON_FLOOR = DUNGEON_THEME.cfg.module.floorM;
    const { fieldCollide } = await import("../src/world/navgrid");
    const f = buildSector(DUNGEON_THEME, singleLayout(DUNGEON_THEME, "krypta", 0, []), 1, 1).field, col = fieldCollide(f);
    const d = humanoidDoll(REST, 1);
    for (let i = 0; i < d.n; i++) {
      d.x[i * 3] = d.x[i * 3]! + 0.4 + 4 + 2; d.x[i * 3 + 1] = d.x[i * 3 + 1]! + DUNGEON_FLOOR; d.x[i * 3 + 2] = d.x[i * 3 + 2]! + 0.4 + 4 + 2.7;
      d.v[i * 3 + 2] = 1.5;
    }
    let t = 0, ms = 0;
    while (t < 10 && !d.asleep) { const t0 = performance.now(); d.step(1 / 60, col); ms += performance.now() - t0; t += 1 / 60; }
    expect(d.asleep).toBe(true);
    for (let i = 0; i < d.n; i++) {
      const p = d.center(i);
      expect(f.sample(p.x, p.y, p.z), d.names[i]).toBeLessThan(0.5);
      expect(p.y).toBeGreaterThan(DUNGEON_FLOOR);
    }
    expect(ms / (t * 60)).toBeLessThan(3); // koszt na klatkę i ciało (w grze ok. 0,2 ms; zapas na równoległe testy)
  });
});
