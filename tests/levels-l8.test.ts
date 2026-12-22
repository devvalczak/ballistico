import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L8 penetracja w tarczy", () => {
  const L = levelById("l8")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: pomiar w polu zgodny z rozwiązaniem Ponceleta`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("5.56 FMJ: 5 cm betonu przebija, ale z dużą stratą prędkości; 10 cm zatrzymuje (FM 90-10: 2″ zatrzymuje 5.56)", () => {
    const thin = L.evaluate("concrete", { ...sceneParams(L, "concrete"), tCm: 2.5 }).checks[0]!;
    const thick = L.evaluate("concrete", { ...sceneParams(L, "concrete"), tCm: 10 }).checks[0]!;
    expect(thin.measured).toBeGreaterThan(400);
    expect(thick.measured).toBe(0);
  });
  it("kąt padania wydłuża drogę: ta sama tarcza pod 45° daje niższą prędkość niż pod 0°", () => {
    const base = { ...sceneParams(L, "wood"), tCm: 20 };
    const a = L.evaluate("wood", { ...base, angle: 0 }).checks[0]!.measured;
    const b = L.evaluate("wood", { ...base, angle: 45 }).checks[0]!.measured;
    expect(b).toBeLessThan(a);
  });
});
