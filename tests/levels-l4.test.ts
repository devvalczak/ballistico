import { describe, expect, it } from "vitest";
import { column, criticalStressPa, eulerStressPa } from "../src/core/levels/column";
import { levelById, sceneParams } from "../src/world/levels";
import { levelSweep } from "./levelsweep";

describe("L4 słup: wzory", () => {
  it("Euler: PVC 10×5 cm, L = 2,2 m, E = 3 GPa → F_kr = π²EI/L² ≈ 6,4 kN (jak w stoisku)", () => {
    const I = 0.1 * 0.05 ** 3 / 12;
    expect((Math.PI ** 2 * 3e9 * I) / 2.2 ** 2).toBeCloseTo(6.4e3, -2);
    const r = column({ wM: 0.05, dM: 0.1, heightM: 2.2, densityKgM3: 0, youngPa: 3e9, compPa: 50e6, massKg: 1000 });
    expect(r.mode).toBe("buckle");
    expect(r.sigmaCrPa * 0.005).toBeCloseTo(6.4e3, -2);
  });
  it("Johnson łączy się z Eulerem w σ_E = f_c/2 i dla λ → 0 daje f_c", () => {
    const E = 200e9, fc = 250e6;
    const lamC = Math.sqrt((2 * Math.PI ** 2 * E) / fc);
    expect(criticalStressPa(E, fc, lamC)).toBeCloseTo(eulerStressPa(E, lamC), -3);
    expect(criticalStressPa(E, fc, 1e-3)).toBeCloseTo(fc, -3);
  });
});

describe("L4: pomiar w polu zgodny z teorią", () => {
  const L = levelById("l4")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("słup smukły PVC wybocza się (stosunek > 1), krępy drewniany trzyma", () => {
    const slender = levelById("l4")!.evaluate("slender", sceneParams(L, "slender")).checks[0]!;
    const short = levelById("l4")!.evaluate("short", sceneParams(L, "short")).checks[0]!;
    expect(slender.measured).toBeGreaterThan(1);
    expect(short.measured).toBeLessThan(0.4);
  });
});

describe("L4: pętla po materiałach i wymiarach (AF19)", () => {
  levelSweep(levelById("l4")!, [{ wCm: 10, dCm: 10 }, { wCm: 15, dCm: 10 }, { wCm: 20, dCm: 20 }], {});
});

describe("AF1: wyboczenie z momentu bezwładności komórek i długości członka", () => {
  const L = levelById("l4")!;
  // Audyt §1.3: przed poprawką pole dawało stal 5×5 cm 6×, drewno 3,5×, PVC 10×10 2,9× teorii (r z obwiedni bloków, długość z obwiedni z klockiem).
  for (const mat of ["steel", "wood", "pvc"]) for (const w of [5, 10, 15]) for (const height of [1.0, 2.2]) {
    it(`${mat} ${w}×${w} cm, H = ${height} m: stosunek w polu = Euler/Johnson ±15%`, () => {
      const ev = L.evaluate("slender", { ...sceneParams(L, "slender"), mat, wCm: w, dCm: w, height, mass: 1000 });
      const c = ev.checks[0]!;
      expect(Math.abs(c.measured - c.theory), `teoria ${c.theory}, pomiar ${c.measured}`).toBeLessThanOrEqual(Math.max(0.15 * c.theory, 0.01));
    });
  }
});
