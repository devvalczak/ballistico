import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L6 upuszczanie: spadek swobodny i udar", () => {
  const L = levelById("l6")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: prędkość i energia zgodne z v = √(2gh), E = mgh`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("słup betonowy z 2 m pęka, stalowy pręt się zgina (jak stoisko UDAR)", () => {
    const concrete = L.evaluate("fence", sceneParams(L, "fence")).expected[2]!;
    const steel = L.evaluate("steel", sceneParams(L, "steel")).expected[2]!;
    expect(concrete).toContain("pęknięcie");
    expect(steel).toContain("zgięcie");
  });
});
