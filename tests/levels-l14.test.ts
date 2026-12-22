import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L14 wahadło: okres wahadła fizycznego", () => {
  const L = levelById("l14")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: okres i amplituda zgodne z teorią`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("okres nie zależy od masy (stal i drewno, ta sama geometria), a rośnie z długością łańcucha", () => {
    const T = (mat: string, length: number) => L.evaluate("steel", { ...sceneParams(L, "steel"), mat, length }).checks[0]!.measured;
    expect(Math.abs(T("steel", 0.8) - T("wood", 0.8))).toBeLessThan(0.1);
    expect(T("steel", 1.5)).toBeGreaterThan(T("steel", 0.8) * 1.2);
  });
});
