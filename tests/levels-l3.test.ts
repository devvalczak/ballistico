import { describe, expect, it } from "vitest";
import { simpleBeam } from "../src/core/levels/beam";
import { levelById, sceneParams } from "../src/world/levels";
import { levelSweep } from "./levelsweep";

describe("L3 belka na dwóch podporach: wzory", () => {
  it("δ = PL³/48EI i M = PL/4 (podręcznik) bez ciężaru własnego", () => {
    const r = simpleBeam({ profile: { kind: "rect", w: 0.1, h: 0.1 }, densityKgM3: 0, youngPa: 200e9, spanM: 2, massKg: 1000 / 9.81, aM: 1, strengthPa: 250e6 });
    expect(r.momentNm).toBeCloseTo(500, 3);
    expect(r.deflM).toBeCloseTo((1000 * 8) / (48 * 200e9 * (0.1 ** 4 / 12)), 9);
  });
  it("próba czteropunktowa: M = PL/8", () => {
    const r = simpleBeam({ profile: { kind: "rect", w: 0.1, h: 0.1 }, densityKgM3: 0, youngPa: 200e9, spanM: 2, massKg: 1000 / 9.81, aM: 0.5, strengthPa: 250e6 });
    expect(r.momentNm).toBeCloseTo(250, 3);
  });
});

describe("L3: pomiar w polu zgodny z teorią (evalSpan)", () => {
  const L = levelById("l3")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: drewno 10×5 płasko`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("drewno na krawędzi (5×10) jest wielokrotnie mocniejsze niż płasko (10×5): Z ×2", () => {
    const p = sceneParams(L, "three");
    const flat = L.evaluate("three", { ...p, wCm: 10, hCm: 5 }).checks[0]!;
    const edge = L.evaluate("three", { ...p, wCm: 5, hCm: 10 }).checks[0]!;
    expect(edge.measured).toBeLessThan(0.65 * flat.measured);
  });
});

describe("L3: pętla po materiałach i wymiarach (AF19)", () => {
  levelSweep(levelById("l3")!, [{ wCm: 10, hCm: 5 }, { wCm: 5, hCm: 10 }, { wCm: 15, hCm: 15 }], Object.fromEntries([
    "three/concrete/10x5", "three/concrete/5x10", "three/brick/10x5", "three/brick/5x10", "three/brick/15x15", "three/glass/10x5",
    "four/concrete/10x5", "four/concrete/5x10", "four/brick/10x5", "four/brick/5x10", "four/glass/10x5",
  ].map((k) => [k, "AF2: strefa zniszczenia przy oknie analizy osłabia nietknięty materiał (małe masy: okno w środku belki)"])));
});
