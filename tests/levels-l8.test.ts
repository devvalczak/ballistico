import { describe, expect, it } from "vitest";
import { LITERATURE_GAPS } from "../src/core/levels/literature";
import { levelById, sceneParams } from "../src/world/levels";
import { literatureChecks } from "../src/world/levels/l8";

describe("L8 penetracja w tarczy", () => {
  const L = levelById("l8")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: pomiar w polu zgodny z rozwiązaniem Ponceleta`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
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
  it("AF18: literatura (FM 3-06.11): 7.62 w betonie z 25/100/200 m zgodne ±30%; 5.56 staje w 2″ betonu, drzwi 3/8″ przebite; znane rozjazdy (sosna z 200 m, piasek ze 100 m) wciąż są rozjazdami", () => {
    for (const c of literatureChecks("762_fmj", "concrete").checks) expect(c.ok, c.name).toBe(true);
    for (const [a, m] of [["556_fmj", "concrete"], ["556_fmj", "steel"], ["762_fmj", "steel"]] as const) { const ch = literatureChecks(a, m).checks; expect(ch.length).toBeGreaterThan(0); for (const c of ch) expect(c.ok, c.name).toBe(true); }
    for (const key of Object.keys(LITERATURE_GAPS)) {
      const [ammo, mat] = key.split("/") as [string, string];
      const ch = literatureChecks(ammo, mat).checks;
      expect(ch.length, key).toBeGreaterThan(0);
      expect(ch.every((c) => c.knownGap), key).toBe(true);
      expect(ch.some((c) => !c.ok), `${key}: rozjazd zniknął, usuń wpis z LITERATURE_GAPS i odnotuj w TASKS.md`).toBe(true);
    }
  });
});
