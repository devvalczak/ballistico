import { ISO_D } from "../src/world/field";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { airBlastPlates } from "../src/world/airblast";
import { CELL, buildRangeLab, glassPanes } from "../src/world/scene";

const mats = materialMap();
const E = 1.5e6; // głowica RPG

function setup() {
  const f = buildRangeLab();
  const panes = glassPanes();
  const g = panes[1]!; // średnia szyba 0,7 × 1,0
  const mid = { x: ((g.i0 + g.i1) / 2) * CELL, y: ((g.j0 + g.j1) / 2) * CELL, z: g.k0 * CELL };
  const seeds = panes.map((p) => ({ x: ((p.i0 + p.i1) / 2) * CELL, y: ((p.j0 + p.j1) / 2) * CELL, z: p.k0 * CELL }));
  const count = () => { let n = 0; for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++; return n; };
  return { f, g, mid, seeds, count };
}

describe("fala wybuchu w powietrzu a szyby", () => {
  it("szyba blisko wybuchu pęka, a daleko (40 m) nie", () => {
    const { f, mid, seeds, count } = setup();
    const full = count();
    const near = airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - 6 }, E, seeds, () => 1);
    expect(near.length).toBeGreaterThan(0);
    const hit = near.find((h) => h.spanM < 0.8 && h.spanM > 0.6)!; // średnia
    expect(hit).toBeDefined();
    expect(hit.pressurePa).toBeGreaterThan(hit.failPa);
    expect(hit.failPa).toBeGreaterThan(1e3);
    expect(hit.failPa).toBeLessThan(2e4);
    hit.apply();
    expect(count()).toBeLessThan(full);
    const far = airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - 60 }, E, seeds, () => 1);
    expect(far).toHaveLength(0);
  });

  it("szyba pęka od małej głowicy (PG-7, 0,75 MJ w powietrzu) tylko z kilku metrów, mimo że statyczny próg ciśnienia sięga ok. 20 m; od dużej (TBG-7V) z kilkudziesięciu", () => {
    const { f, mid, seeds } = setup();
    const at = (E: number, d: number) => airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - d }, E, [seeds[1]!], () => 1);
    const small = 0.75e6, big = 23e6;
    expect(at(small, 5)).toHaveLength(1);
    expect(at(small, 12)).toHaveLength(0); // statycznie ciśnienie przekracza próg (ok. 6 kPa) jeszcze w 20 m, ale fala trwa ok. 1 ms (DLF < 1)
    expect(at(small, 5)[0]!.dlf).toBeLessThan(1);
    expect(at(big, 50)).toHaveLength(1);
    expect(at(big, 50)[0]!.dlf).toBeGreaterThan(at(small, 5)[0]!.dlf);
  });

  it("osłona (przepuszczalność 0) chroni szybę; mniejsza szyba jest wytrzymalsza od większej", () => {
    const { f, mid, seeds } = setup();
    const c = { x: mid.x, y: mid.y, z: mid.z - 6 };
    expect(airBlastPlates(f, mats, c, E, seeds, () => 0)).toHaveLength(0);
    const all = airBlastPlates(f, mats, c, E, seeds, () => 1);
    const bySpan = [...all].sort((a, b) => a.spanM - b.spanM);
    expect(bySpan.length).toBeGreaterThan(1);
    expect(bySpan[0]!.failPa).toBeGreaterThan(bySpan[bySpan.length - 1]!.failPa);
  });

  it("szkło hartowane rozsypuje się całe od fali, klejone tylko pęka (nic nie odpada)", () => {
    const { f, seeds } = setup();
    const panes = glassPanes();
    const tg = panes[3]!, lg = panes[4]!;
    const tm = { x: ((tg.i0 + tg.i1) / 2) * CELL, y: ((tg.j0 + tg.j1) / 2) * CELL, z: tg.k0 * CELL };
    const hits = airBlastPlates(f, mats, { x: tm.x, y: tm.y, z: tm.z - 3 }, E, seeds, () => 1);
    expect(hits.length).toBe(5);
    for (const h of hits) h.apply();
    const left = (g: typeof tg) => { let n = 0, tot = 0; for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) { tot++; if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++; } return n / tot; };
    expect(left(tg)).toBeLessThan(0.7); // hartowane: siatka pęknięć w całej tafli
    expect(left(lg)).toBeGreaterThan(0.95); // klejone: pęknięcia tylko osłabiają
  });
});

import { bodiesTransmission } from "../src/world/blast";

describe("osłanianie fali przez ruchome ciała", () => {
  // Płyta o grubości `t` w płaszczyźnie z = 0,3 (jak ciało, które promień przecina).
  const plate = (t: number, body: number, material: string) => ({
    raycast: (o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number) => {
      if (d.z <= 1e-9) return null;
      const dist = (0.3 - o.z) / d.z;
      return dist >= 0 && dist <= max ? { distance: dist, thickness: t, materialId: material, body } : null;
    },
  });
  const a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 4 };
  it("beton na drodze osłania mocniej niż deska; bez ciała fala przechodzi całkowicie", () => {
    const none = { raycast: () => null };
    expect(bodiesTransmission(none, mats, a, b, E, 1)).toBe(1);
    const plaster = bodiesTransmission(plate(0.01, 1, "plaster"), mats, a, b, E, 1);
    const wood = bodiesTransmission(plate(0.02, 1, "wood"), mats, a, b, E, 1);
    const concrete = bodiesTransmission(plate(0.1, 1, "concrete"), mats, a, b, E, 1);
    expect(plaster).toBeLessThan(1);
    expect(plaster).toBeGreaterThan(0.5); // cienki tynk ledwo osłabia
    expect(wood).toBeLessThan(plaster); // deska już mocno
    expect(concrete).toBe(0); // beton odcina falę całkowicie
  });
  it("ciało, do którego liczymy, nie osłania samo siebie; przepuszczalność terenu 0 daje 0", () => {
    expect(bodiesTransmission(plate(0.2, 7, "concrete"), mats, a, b, E, 1, 7)).toBe(1);
    expect(bodiesTransmission(plate(0.2, 7, "concrete"), mats, a, b, E, 0)).toBe(0);
    expect(bodiesTransmission(plate(0.2, 7, "concrete"), mats, a, b, E, 0.5)).toBeLessThanOrEqual(0.5);
  });
});

import { airRoute, blastTransmission } from "../src/world/blast";
import { airOverpressurePa } from "../src/core";

describe("dyfrakcja: wybuch za ścianą z szybami", () => {
  it("fala omija betonową ścianę: szyby pękają także, gdy wybuch jest po drugiej stronie ściany (3 i 5 m)", () => {
    const { f, mid, seeds } = setup();
    const shield = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => blastTransmission(f, mats, a, b, E);
    for (const dz of [3, 5]) {
      const c = { x: mid.x - 2, y: mid.y, z: mid.z + dz }; // za ścianą, z boku od szyb
      const straight = airBlastPlates(f, mats, c, E, seeds, (to) => shield(c, to));
      const routed = airBlastPlates(f, mats, c, E, seeds, (to) => airRoute(shield, c, to, (l) => airOverpressurePa(E, l)));
      expect(routed.length).toBeGreaterThan(straight.length); // objazd daje trafienia, których linia prosta nie ma
      expect(routed.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("objazd jest słabszy niż linia prosta o tej samej długości, a bez przeszkody nic się nie zmienia", () => {
    const open = () => 1;
    const a = { x: 0, y: 1, z: 0 }, b = { x: 0, y: 1, z: 10 };
    expect(airRoute(open, a, b, (l) => 1 / l)).toEqual({ t: 1, length: 10 });
    // Ściana w płaszczyźnie z = 5 szeroka na ±3 m: objazd przez punkt obok niej, z utratą połowy ciśnienia.
    const wall = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => {
      if ((p.z - 5) * (q.z - 5) >= 0) return 1;
      const u = (5 - p.z) / (q.z - p.z);
      const x = p.x + (q.x - p.x) * u;
      return Math.abs(x) <= 3 ? 0 : 1;
    };
    const r = airRoute(wall, a, b, (l) => 1 / l);
    expect(r.t).toBeGreaterThan(0);
    expect(r.t).toBeLessThanOrEqual(0.5);
    expect(r.length).toBeGreaterThan(10);
  });
});

describe("punkty startowe z siatki", () => {
  it("wierzchołki siatki leżą na powierzchni tafli (±pół komórki od węzła), a szyby i tak są znajdowane", () => {
    const { f, seeds } = setup();
    const c0 = { x: seeds[1]!.x, y: seeds[1]!.y, z: seeds[1]!.z - 3 };
    for (const dz of [0.5, -0.5, 0.49, -0.51]) {
      const surface = seeds.map((s) => ({ x: s.x + 0.2 * CELL, y: s.y, z: s.z + dz * CELL }));
      expect(airBlastPlates(f, mats, c0, E, surface, () => 1).length).toBe(5);
    }
  });
});

describe("D7: tafla już pęknięta (gęstość 0,46) a fala w powietrzu", () => {
  const crack = (f: ReturnType<typeof buildRangeLab>, g: ReturnType<typeof glassPanes>[number], every: number) => {
    let n = 0;
    for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) {
      const q = f.idx(i, j, k);
      if (f.dens[q]! >= ISO_D && n++ % every === 0) f.setD(q, 0.46); // pęknięty węzeł zostaje w tafli, ale nie ma już materiału (< ISO)
    }
  };
  it("całkiem pęknięta tafla nie „pęka” ponownie z progiem 0 i DLF = NaN (log 2026-12-22 11:17)", () => {
    const { f, mid, seeds } = setup();
    crack(f, glassPanes()[1]!, 1);
    const hits = airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - 10.8 }, 1.5e6, [seeds[1]!], () => 1);
    for (const h of hits) {
      expect(Number.isFinite(h.dlf)).toBe(true);
      expect(h.failPa).toBeGreaterThan(0);
    }
    expect(hits).toHaveLength(0);
  });
  it("częściowo pęknięta tafla ma grubość z nietkniętych węzłów (próg i DLF skończone, jak dla całej szyby)", () => {
    const { f, mid, seeds } = setup();
    const whole = airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - 5 }, 1.5e6, [seeds[1]!], () => 1)[0]!;
    crack(f, glassPanes()[1]!, 3);
    const part = airBlastPlates(f, mats, { x: mid.x, y: mid.y, z: mid.z - 5 }, 1.5e6, [seeds[1]!], () => 1)[0]!;
    expect(Number.isFinite(part.dlf)).toBe(true);
    expect(part.failPa).toBeCloseTo(whole.failPa, 0);
  });
});
