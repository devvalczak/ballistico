import { describe, expect, it } from "vitest";
import { rod } from "../src/core/levels/tension";
import { levelById, sceneParams } from "../src/world/levels";
import { levelSweep } from "./levelsweep";

describe("L2 pręt rozciągany: wzory", () => {
  it("stal 5×5 cm, L = 0,4 m, 2000 kg: σ = F/A = 7,85 MPa, ΔL = F·L/(E·A) ≈ 0,016 mm", () => {
    const r = rod({ areaM2: 0.0025, lengthM: 0.4, densityKgM3: 0, youngPa: 200e9, tensilePa: 250e6, jointPa: 1e12, massKg: 2000 });
    expect(r.sigmaPa).toBeCloseTo((2000 * 9.81) / 0.0025, 0);
    expect(r.elongationM * 1000).toBeCloseTo(0.01570, 4);
  });
  it("rządzi słabszy z materiału i styku", () => {
    expect(rod({ areaM2: 0.01, lengthM: 1, densityKgM3: 0, youngPa: 1e10, tensilePa: 45e6, jointPa: 6e3, massKg: 10 }).governs).toBe("styk");
  });
});

describe("L2: pomiar w polu zgodny z teorią", () => {
  const L = levelById("l2")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
});

describe("L2: pętla po materiałach i wymiarach (AF19)", () => {
  levelSweep(levelById("l2")!, [{ wCm: 10, dCm: 10 }, { wCm: 15, dCm: 10 }, { wCm: 20, dCm: 20 }], {});
});
