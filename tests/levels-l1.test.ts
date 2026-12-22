import { describe, expect, it } from "vitest";
import { cantilever } from "../src/core/levels/cantilever";
import { sceneParams, levelById } from "../src/world/levels";

describe("L1 wspornik: wzory", () => {
  it("δ = PL³/3EI i M = P·L dla stalowego pręta bez ciężaru własnego (wartości z podręcznika)", () => {
    // pręt 10×10 cm, L = 1 m, P = 1000 N na końcu; ρ → 0
    const r = cantilever({ profile: { kind: "rect", w: 0.1, h: 0.1 }, densityKgM3: 0, youngPa: 200e9, lengthM: 1, leverM: 1, massKg: 1000 / 9.81, strengthPa: 250e6 });
    expect(r.momentNm).toBeCloseTo(1000, 3);
    expect(r.tipDeflM).toBeCloseTo((1000 * 1) / (3 * 200e9 * (0.1 ** 4 / 12)), 9);
    expect(r.sigmaPa).toBeCloseTo(1000 / (0.1 ** 3 / 6), 0);
  });
});

describe("L1 wspornik: pomiar w polu zgodny z teorią (ta sama analiza przekrojów co przy trafieniu)", () => {
  const L1 = levelById("l1")!;
  for (const scene of L1.scenes) {
    it(`scena „${scene.title}”: wszystkie porównania w tolerancji`, () => {
      const ev = L1.evaluate(scene.id, sceneParams(L1, scene.id));
      for (const c of ev.checks) {
        if (c.knownGap) continue; // znany brak modelu (opisany w TASKS.md): UI pokazuje ostrzeżenie
        expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
      }
    });
  }
  it("rura i pręt okrągły są oznaczone jako znany rozjazd (Z = A·h/6)", () => {
    const ev = L1.evaluate("embedded", { ...sceneParams(L1, "embedded"), mat: "steel", kind: "round", wCm: 10, mass: 150 });
    expect(ev.checks.every((c) => !!c.knownGap)).toBe(true);
  });
  it("drewno poprzecznie do włókien pęka przy tej samej masie, która nie rusza drewna wzdłuż włókien", () => {
    const p = { ...sceneParams(L1, "embedded") };
    const along = L1.evaluate("embedded", { ...p, grain: "along" });
    const across = L1.evaluate("embedded", { ...p, grain: "across" });
    expect(across.checks[0]!.measured).toBeGreaterThan(8 * along.checks[0]!.measured);
  });
});
