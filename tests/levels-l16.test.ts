import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L16 szyjka pod mimośrodową płytą", () => {
  const L = levelById("l16")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: pomiar w polu zgodny z σ = N/A ± M/Z`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("szersza szyjka obniża stosunek (Z rośnie z kwadratem szerokości)", () => {
    const r = (neckCm: number) => L.evaluate("brick", { ...sceneParams(L, "brick"), neckCm }).checks[0]!.theory;
    expect(r(20)).toBeGreaterThan(r(30));
    expect(r(30)).toBeGreaterThan(r(40));
  });
});
