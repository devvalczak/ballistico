import { describe, expect, it } from "vitest";
import { createRng } from "../src/core";
import { SENSES_CFG, createMind, inView, noiseStrength, provoke, sightGain, sightRange, stepMind, stepNoise, type Mind, type Percept } from "../src/core/senses";
import { createZombie, stepZombie, type ZombieNav } from "../src/core/zombie";
import { DensityField } from "../src/world/field";
import { NavGrid, WalkColumns } from "../src/world/navgrid";

const dt = 1 / 60, quiet: Percept = { sight: 0, steps: 0, burst: null, player: { x: 5, z: 0 }, playerAlive: true, dist: 5 };
const run = (m: Mind, p: Partial<Percept>, s: number): number => { for (let t = 0; t < s; t += dt) if (stepMind(m, { ...quiet, ...p }, dt)) return t; return Infinity; };

describe("zmysły zombie", () => {
  it("wzrok: światło, latarka, kucanie i bezruch zmieniają zasięg; za plecami nie widzi", () => {
    const v = { light: 1, flashlight: false, crouched: false, moving: true }, full = sightRange(v);
    expect(full).toBeCloseTo(SENSES_CFG.sight.rangeM);
    expect(sightRange({ ...v, light: 0 })).toBeLessThan(full * 0.4);
    expect(sightRange({ ...v, light: 0, flashlight: true })).toBeGreaterThan(full * 0.8);
    expect(sightRange({ ...v, crouched: true })).toBeLessThan(full * 0.7);
    const z = { x: 0, z: 0, heading: 0 }; // patrzy w −z
    expect(inView(z, { x: 0, z: -8 }, 8)).toBe(true);
    expect(inView(z, { x: 0, z: 8 }, 8)).toBe(false);
    expect(inView(z, { x: 2, z: 0.2 }, 2.01)).toBe(true); // z bliska kątem oka
    expect(inView(z, { x: 8, z: 0.2 }, 8)).toBe(false);
    expect(sightGain(full + 1, full, 1)).toBe(0);
    expect(sightGain(1, full, 1)).toBeGreaterThan(sightGain(10, full, 1));
    expect(sightGain(5, full, 0.5)).toBeCloseTo(sightGain(5, full, 1) / 2);
  });

  it("słuch: dalej niż zasięg nie słychać, mur tłumi, ale nie całkiem; kucając, prawie nie słychać kroków", () => {
    expect(noiseStrength(10, 12, 12)).toBe(0);
    expect(noiseStrength(30, 100, 5)).toBeCloseTo(1 - (5 * SENSES_CFG.hearing.wallFactor) / 30);
    expect(stepNoise(1.5, true, true)).toBeLessThan(1);
    expect(stepNoise(5.5, false, true)).toBeGreaterThan(2 * stepNoise(3.2, false, true));
    expect(stepNoise(0, false, true)).toBe(0);
  });

  it("skradanie nie budzi śpiącego, bieg obok i strzał budzą", () => {
    const crouch = noiseStrength(stepNoise(1.5, true, true), 1.2, 1.2), sprint = noiseStrength(stepNoise(5.5, false, true), 4, 4);
    const a = createMind("sleep"), b = createMind("sleep"), c = createMind("sleep");
    run(a, { steps: crouch, dist: 1.2 }, 30);
    expect(a.state).toBe("sleep");
    run(b, { steps: sprint, dist: 4 }, 3);
    expect(b.state).not.toBe("sleep");
    stepMind(c, { ...quiet, burst: { x: 5, z: 0, strength: noiseStrength(SENSES_CFG.noiseM.shot["9x19"]!, 3, 3) } }, dt);
    expect(c.state).not.toBe("sleep");
  });

  it("sam hałas prowadzi do szukania w miejscu dźwięku, wzrok do pościgu; po utracie szuka i się uspokaja", () => {
    const m = createMind("idle");
    stepMind(m, { ...quiet, burst: { x: 3, z: 7, strength: 0.8 } }, dt);
    stepMind(m, quiet, dt);
    expect(m.state).toBe("search");
    expect(m.target).toEqual({ x: 3, z: 7 });
    expect(m.detect).toBeLessThan(1);
    expect(run(m, { sight: 1 }, 5)).toBeLessThan(1);
    expect(m.state).toBe("chase");
    run(m, {}, SENSES_CFG.mind.loseS + 0.1);
    expect(m.state).toBe("search");
    m.stale = false; // dotarł na miejsce
    run(m, {}, SENSES_CFG.mind.searchS + 0.2);
    expect(m.state).toBe("idle");
    expect(m.detect).toBe(0);
  });

  it("krótkie mignięcie zapomina, trafiony od razu goni, w trybie fal wie zawsze", () => {
    const m = createMind("idle");
    run(m, { sight: 0.5 }, 0.7);
    expect(m.state).toBe("suspicious");
    run(m, {}, 6);
    expect(m.state).toBe("idle");
    provoke(m, { x: 1, z: 1 });
    expect(m.state).toBe("chase");
    const h = createMind();
    run(h, {}, 60);
    expect(h.state).toBe("chase");
  });
});

describe("ruch według świadomości", () => {
  const C = 0.025, n = (v: number) => Math.round(v / C);
  /** Sala 8 × 4 m z murem w poprzek i przejściem przy z = 3–4 m. */
  const f = new DensityField(n(8), n(3), n(4), C);
  f.fillBox(1, 1, 1, f.nx - 1, n(0.2), f.nz - 1, "concrete");
  f.fillBox(n(4), n(0.2), 1, n(4.25), n(3), n(2.8), "brick");
  const cols = new WalkColumns(f), nav = new NavGrid(cols);
  const api: ZombieNav = { direction: (x, z) => nav.direction(x, z), lineWalkable: (a, b, c, d) => nav.lineWalkable(a, b, c, d), floorAt: (x, z) => nav.floor[nav.cellOf(x, z)] ?? NaN, path: (a, b, c, d) => nav.path(a, b, c, d) };

  it("droga omija mur: długość jak w polu odległości, odcinki przejezdne; za murem bez przejścia null", () => {
    const p = nav.path(1, 1, 7, 1)!;
    let l = 0, q = { x: 1, z: 1 };
    for (const r of p) { expect(nav.lineWalkable(q.x, q.z, r.x, r.z)).toBe(true); l += Math.hypot(r.x - q.x, r.z - q.z); q = r; }
    nav.flow(7, 1);
    expect(l).toBeGreaterThan(6.5);
    expect(l).toBeLessThan(nav.dist[nav.cellOf(1, 1)]! + 0.3);
    const near = nav.reach(1, 1, 2);
    expect(near[nav.cellOf(2, 1)]!).toBeLessThan(1.3);
    expect(near[nav.cellOf(7, 1)]).toBe(Infinity);
  });

  it("śpiący leży, czuwający nie atakuje gracza za plecami, szukający dochodzi do hałasu za murem i nie goni", () => {
    const rng = createRng(3), player = { x: 1.6, y: 0.2, z: 1 }, step = (z: ReturnType<typeof createZombie>, s: number, burst?: Percept["burst"]) => {
      const ev: string[] = [];
      for (let t = 0; t < s; t += dt) {
        stepMind(z.mind, { ...quiet, player, dist: 9, burst: t === 0 ? burst ?? null : null }, dt);
        ev.push(...stepZombie(z, { nav: api, player, others: [z], rng, dt, playerAlive: true }).map((e) => e.kind));
      }
      return ev;
    };
    const a = createZombie(1, 1, 0.2, 1, rng); a.mind = createMind("sleep");
    step(a, 20);
    expect([a.mode, a.x, a.z]).toEqual(["rise", 1, 1]);
    const b = createZombie(2, 1, 0.2, 1, rng); b.mind = createMind("idle"); b.mode = "walk"; b.mind.roam = 99;
    expect(step(b, 10)).toEqual([]);
    const c = createZombie(3, 1, 0.2, 1, rng); c.mind = createMind("idle"); c.mode = "walk"; c.speed = 1;
    step(c, 14, { x: 6.5, z: 1, strength: 0.8 });
    expect(Math.hypot(c.x - 6.5, c.z - 1)).toBeLessThan(1);
    expect(c.mind.state).not.toBe("chase");
  });
});
