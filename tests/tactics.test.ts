import { describe, expect, it } from "vitest";
import { createRng, type Vec3 } from "../src/core";
import { STANCE_EYE, findCover, hidden } from "../src/core/cover";
import { Match } from "../src/core/deathmatch";
import { GRENADE_CFG, aimThrow } from "../src/core/grenade";
import { createMind } from "../src/core/senses";
import { DM_CFG, createShooter, hurtShooter, stepShooter, type Foe } from "../src/core/shooter";
import { createZombie, type ZombieNav } from "../src/core/zombie";

/** Pudła zasłaniające widok i drogę: x0, z0, x1, z1, wysokość. */
type Box = readonly [number, number, number, number, number];
const world = (boxes: () => readonly Box[]) => {
  const inside = (x: number, z: number, y: number, pad = 0) => boxes().some((b) => x > b[0] - pad && x < b[2] + pad && z > b[1] - pad && z < b[3] + pad && y < b[4]);
  const line = (x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number, t: number) => boolean) => { for (let i = 0; i <= 80; i++) { const t = i / 80; if (f(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, t)) return false; } return true; };
  const nav: ZombieNav = {
    direction: () => null, floorAt: (x, z) => (inside(x, z, 0.1, 0.25) ? NaN : 0),
    lineWalkable: (a, b, c, d) => line(a, b, c, d, (x, z) => inside(x, z, 0.1, 0.25)), path: (_a, _b, x, z) => [{ x, z }],
  };
  return { nav, clear: (a: Vec3, b: Vec3) => line(a.x, a.z, b.x, b.z, (x, z, t) => inside(x, z, a.y + (b.y - a.y) * t)) };
};
const WALL: Box = [-1, -3, 1, -2.6, 2.5], CRATE: Box = [-1.2, -1.2, 1.2, -0.7, 1.3];
const foe = (x: number, z: number, visible: boolean, id = 0): Foe => ({ id, x, y: 0, z, chestM: 1.25, headM: 1.6, visible });
const soldier = () => { const b = createZombie(1, 0, 0, 0, createRng(1), undefined, 0, "soldier"); b.mode = "walk"; b.mind = createMind("idle"); b.heading = 0; b.hp = 100; return b; };

describe("osłony", () => {
  const eye = { x: 0, y: 1.6, z: -12 };
  it("za wysokim murem stoi i wychyla się w bok, za skrzynią klęka i strzela znad niej; w pustym polu nie ma osłony", () => {
    const w = world(() => [WALL]), c = findCover({ x: 2.5, y: 0, z: 0 }, eye, { ...w, rng: createRng(2) })!;
    expect(c.hideStance).toBe("stand");
    expect(hidden({ ...c.hide, y: 0 }, "stand", eye, w.clear)).toBe(true);
    expect(w.clear({ ...c.peek, y: STANCE_EYE.stand }, { ...eye, y: 1.45 })).toBe(true);
    const q = world(() => [CRATE]), k = findCover({ x: 0, y: 0, z: 0 }, eye, { ...q, rng: createRng(2) })!;
    expect(k.hideStance).toBe("crouch"); expect(k.peekStance).toBe("stand"); expect(k.peek).toEqual(k.hide);
    expect(findCover({ x: 0, y: 0, z: 0 }, eye, { ...world(() => []), rng: createRng(2) })).toBeNull();
  });
  it("trafiony chowa się, wychyla do strzału i wraca; gdy osłona zniknie, wychodzi do walki", () => {
    let boxes: readonly Box[] = [CRATE];
    const w = world(() => boxes), rng = createRng(4), b = soldier(), s = createShooter("rifle", rng), phases = new Set<string>();
    b.x = 2.5;
    const step = () => {
      const f = { x: 0, z: -10 }, seen = w.clear({ x: b.x, y: s.eyeM, z: b.z }, { x: f.x, y: 1.25, z: f.z });
      const o = stepShooter(b, s, { dt: 1 / 60, rng, nav: w.nav, clear: w.clear, foes: [foe(f.x, f.z, seen)], skill: DM_CFG.skill.normal, roam: () => null });
      if (s.cover) phases.add(s.cover.phase);
      return { o, seen };
    };
    for (let i = 0; i < 30; i++) step();
    hurtShooter(s, { x: 0, z: -10 }, () => 0);
    let shots = 0, low = 0;
    for (let i = 0; i < 60 * 14; i++) { const q = step(); if (q.o && s.eyeM > 1.3) shots++; if (!q.seen) low++; }
    expect([...phases]).toEqual(expect.arrayContaining(["go", "hide", "peek"]));
    expect(shots).toBeGreaterThan(3); expect(low).toBeGreaterThan(60);
    // Osłona wysadzona w trakcie krycia.
    for (let i = 0; i < 60 * 30 && s.cover?.phase !== "hide"; i++) { if (!s.cover) hurtShooter(s, { x: 0, z: -10 }, () => 0); step(); }
    expect(s.cover?.phase).toBe("hide");
    boxes = [];
    for (let i = 0; i < 60; i++) step();
    expect(s.cover).toBeNull();
  });
  it("ranny leczy się w ukryciu, raz", () => {
    const w = world(() => [CRATE]), rng = createRng(7), b = soldier(), s = createShooter("rifle", rng);
    b.hp = 30;
    s.cover = { hide: { x: 0, z: 0 }, hideStance: "crouch", peek: { x: 0, z: 0 }, peekStance: "stand", phase: "hide", t: 1, rounds: 0 };
    for (let i = 0; i < 60 * 4; i++) stepShooter(b, s, { dt: 1 / 60, rng, nav: w.nav, clear: w.clear, foes: [], skill: DM_CFG.skill.normal, roam: () => null });
    expect(b.hp).toBe(30 + DM_CFG.tactics.heal); expect(s.medkits).toBe(0);
  });
});

describe("granaty przeciwników", () => {
  it("tor rzutu dochodzi do celu, omija niską przeszkodę górą, a przez mur pod sufit się nie da", () => {
    const from = { x: 0, y: 1.7, z: 0 }, to = { x: 0, y: 0, z: -9 };
    for (const boxes of [[], [[-3, -5, 3, -4.5, 1.6]]] as Box[][]) {
      const w = world(() => boxes), v = aimThrow(from, to, GRENADE_CFG.throwMs, w.clear)!, T = 9 / Math.hypot(v.x, v.z);
      expect(Math.hypot(v.x, v.y, v.z)).toBeLessThanOrEqual(GRENADE_CFG.throwMs + 1e-9);
      expect(from.y + v.y * T - 0.5 * 9.81 * T * T).toBeCloseTo(0, 6); expect(v.z).toBeLessThan(0);
    }
    expect(aimThrow(from, to, GRENADE_CFG.throwMs, world(() => [[-3, -5, 3, -4.5, 9]]).clear)).toBeNull();
    expect(aimThrow(from, { x: 0, y: 0, z: -60 }, GRENADE_CFG.throwMs, () => true)).toBeNull();
  });
  const chase = (mates: { x: number; z: number }[]) => {
    const w = world(() => []), b = soldier(), rng = createRng(3), s = createShooter("rifle", rng);
    let thrown = 0;
    for (let i = 0; i < 60 * 9; i++) {
      stepShooter(b, s, { dt: 1 / 60, rng, nav: { ...w.nav, path: () => [] }, clear: w.clear, mates, canThrow: () => true, foes: [foe(0, -10, i % 300 < 90)], skill: DM_CFG.skill.normal, roam: () => null });
      if (s.thrown) { thrown++; expect(s.thrown.z).toBeCloseTo(-10); s.thrown = null; }
    }
    return { thrown, s };
  };
  it("rzuca tam, gdzie zniknął cel, ale nie obok swoich", () => {
    const r = chase([]);
    expect(r.thrown).toBeGreaterThan(0); expect(r.s.grenades).toBe(DM_CFG.grenade.count - r.thrown);
    expect(chase([{ x: 2, z: -10 }]).thrown).toBe(0);
  });
  it("ucieka przed cudzym granatem", () => {
    const w = world(() => []), b = soldier(), rng = createRng(3), s = createShooter("rifle", rng), g = { x: 1, y: 0, z: 0 };
    for (let i = 0; i < 120; i++) stepShooter(b, s, { dt: 1 / 60, rng, nav: w.nav, clear: w.clear, danger: [g], foes: [foe(0, -8, true)], skill: DM_CFG.skill.normal, roam: () => null });
    expect(Math.hypot(b.x - g.x, b.z - g.z)).toBeGreaterThan(4);
  });
});

describe("drużyny", () => {
  it("trzech na trzech, punkty drużyny, koniec po limicie, swoi nietykalni", () => {
    const n = DM_CFG.teams.perSide, m = new Match(n * 2 - 1, createRng(1), DM_CFG, true);
    expect(m.fighters.filter((f) => f.team === 0)).toHaveLength(n); expect(m.fighters.filter((f) => f.team === 1)).toHaveLength(n);
    expect(m.friendly(0, 1)).toBe(true); expect(m.friendly(0, n)).toBe(false); expect(m.friendly(0, 0)).toBe(false);
    for (let i = 0; i < DM_CFG.teams.killLimit; i++) { expect(m.over).toBe(false); m.revive(n); m.kill(n, i % n, "x"); }
    expect(m.score(0)).toBe(DM_CFG.teams.killLimit); expect(m.over).toBe(true); expect(m.place).toBe(1);
    const dm = new Match(5, createRng(1));
    expect(dm.friendly(0, 1)).toBe(false); expect(new Set(dm.fighters.map((f) => f.team)).size).toBe(6);
  });
  it("nie strzela, gdy swój stoi na linii", () => {
    const run = (mates: { x: number; z: number }[]) => {
      const w = world(() => []), b = soldier(), rng = createRng(3), s = createShooter("rifle", rng);
      let n = 0;
      for (let i = 0; i < 90; i++) if (stepShooter(b, s, { dt: 1 / 60, rng, nav: { ...w.nav, lineWalkable: () => false }, clear: w.clear, mates, foes: [foe(0, -10, true)], skill: DM_CFG.skill.normal, roam: () => null })) n++;
      return n;
    };
    expect(run([])).toBeGreaterThan(0); expect(run([{ x: 0.1, z: -4 }])).toBe(0);
  });
});
