import { describe, expect, it } from "vitest";
import { HUM, Ragdoll, floorCollide, humanoidRagdoll, type HumPoint, type RagdollPoint } from "../src/core/ragdoll";

function standing(x = 0, y = 0, z = 0): Record<HumPoint, RagdollPoint> {
  const P = (px: number, py: number, pz = 0) => ({ x: x + px, y: y + py, z: z + pz });
  return {
    shL: P(-0.2, 1.45), shR: P(0.2, 1.45), hipL: P(-0.1, 0.92), hipR: P(0.1, 0.92), head: P(0, 1.68),
    elL: P(-0.22, 1.15), handL: P(-0.22, 0.85), elR: P(0.22, 1.15), handR: P(0.22, 0.85),
    knL: P(-0.1, 0.5), footL: P(-0.1, 0.06), knR: P(0.1, 0.5), footR: P(0.1, 0.06),
  };
}

describe("ragdoll (Verlet, więzy, tarcie)", () => {
  it("punkt spada swobodnie z przyspieszeniem g", () => {
    const r = new Ragdoll([{ x: 0, y: 10, z: 0 }], 0.05, { drag: 0 });
    for (let i = 0; i < 60; i++) r.step(1 / 60, () => null);
    // s = g t² / 2 = 4,905 m po 1 s (Verlet z krokiem 1/120: błąd rzędu g·h·t/2).
    expect(10 - r.point(0).y).toBeCloseTo(4.905, 1);
  });

  it("postać pchnięta w tył pada na posadzkę, nie przenika jej, długości więzów zachowane, zasypia", () => {
    const rd = humanoidRagdoll(standing());
    for (let i = 0; i < rd.n; i++) rd.setVelocity(i, 0, 0, 0.4 + rd.point(i).y * 0.8);
    const floor = floorCollide(0);
    let t = 0;
    while (t < 6 && !rd.asleep) { rd.step(1 / 60, floor); t += 1 / 60; }
    expect(rd.asleep).toBe(true);
    for (let i = 0; i < rd.n; i++) expect(rd.point(i).y).toBeGreaterThan(rd.radius[i]! - 0.02);
    // Leży: głowa nisko i za biodrami (pchnięcie w +z).
    expect(rd.point(HUM.head).y).toBeLessThan(0.3);
    expect(rd.point(HUM.head).z).toBeGreaterThan(rd.point(HUM.hipL).z);
    for (const l of rd.links) {
      if (l.minOnly) continue;
      const a = rd.point(l.a), b = rd.point(l.b);
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (l.stiff === 1) expect(Math.abs(d - l.len)).toBeLessThan(0.03);
    }
  });

  it("tarcie zatrzymuje ślizg po posadzce", () => {
    const r = new Ragdoll([{ x: 0, y: 0.05, z: 0 }], 0.05, { friction: 0.6 });
    r.setVelocity(0, 3, 0, 0);
    for (let i = 0; i < 120; i++) r.step(1 / 60, floorCollide(0));
    // Droga hamowania v²/(2 μ g) ≈ 0,76 m.
    expect(r.point(0).x).toBeGreaterThan(0.4);
    expect(r.point(0).x).toBeLessThan(1.2);
    expect(Math.abs(r.velocity(0).x)).toBeLessThan(0.05);
  });

  it("odcięta ręka: brak więzów dla punktów kończyny", () => {
    const full = humanoidRagdoll(standing());
    const cut = humanoidRagdoll(standing(), new Set<HumPoint>(["elL", "handL"]));
    expect(cut.links.length).toBe(full.links.length - 3);
  });
});

describe("ragdoll na polu gęstości lochów", () => {
  it("ciało pada na posadzkę krypty i zostaje nad nią (fieldCollide), bez przenikania w mur", async () => {
    const { buildDungeon, DUNGEON_FLOOR } = await import("../src/world/dungeon");
    const { fieldCollide } = await import("../src/world/navgrid");
    const f = buildDungeon();
    const col = fieldCollide(f);
    // Postać tuż przy filarze krypty, pchnięta w jego stronę.
    const rd = humanoidRagdoll(standing(2.2, DUNGEON_FLOOR - 0.0, 3.0));
    for (let i = 0; i < rd.n; i++) rd.setVelocity(i, 0, 0, 1.5);
    let t = 0;
    while (t < 6 && !rd.asleep) { rd.step(1 / 60, col); t += 1 / 60; }
    expect(rd.asleep).toBe(true);
    for (let i = 0; i < rd.n; i++) {
      const p = rd.point(i);
      expect(f.sample(p.x, p.y, p.z), `punkt ${i}`).toBeLessThan(0.5);
      expect(p.y).toBeGreaterThan(DUNGEON_FLOOR - 0.03);
    }
  });
});

describe("model zombie (geometria w kodzie)", () => {
  it("każdy wariant buduje gładkie części z kolorem wierzchołków, w rozsądnym czasie", async () => {
    const { buildGeoms, makeVariant } = await import("../src/render/zombiemodel");
    let s = 1;
    const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const t0 = performance.now();
    for (let i = 0; i < 4; i++) {
      const g = buildGeoms(makeVariant(rng, i));
      for (const [k, geo] of Object.entries(g)) {
        const pos = geo.getAttribute("position");
        expect(pos.count, k).toBeGreaterThan(50);
        expect(geo.getAttribute("color").count, k).toBe(pos.count);
        for (let j = 0; j < pos.array.length; j++) expect(Number.isFinite(pos.array[j]), k).toBe(true);
        geo.computeBoundingBox();
        const b = geo.boundingBox!;
        expect(b.max.x - b.min.x, k).toBeLessThan(0.5);
      }
    }
    expect((performance.now() - t0) / 4).toBeLessThan(400); // w grze 8 wariantów ≈ 90 ms; zapas na równoległe testy
  });
});
