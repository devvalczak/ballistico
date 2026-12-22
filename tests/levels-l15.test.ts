import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L15 cele: energia oddana strefie i próg powalenia", () => {
  const L = levelById("l15")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: pomiar w polu zgodny z teorią`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("9 mm: głowa powalona jednym trafieniem (120 J), tułów dopiero drugim (450 J); ręka nigdy nie powala", () => {
    const hits = (zone: string) => L.evaluate("torso", { zone, ammo: "9x19_fmj", distance: 10 }).checks.find((c) => c.name.includes("trafień"))?.measured;
    expect(hits("head")).toBe(1);
    expect(hits("torso")).toBe(2);
    expect(hits("armL")).toBeUndefined();
  });
  it("energia spada z dystansem (opór powietrza)", () => {
    const e = (d: number) => L.evaluate("torso", { zone: "torso", ammo: "9x19_fmj", distance: d }).checks[0]!.measured;
    expect(e(100)).toBeLessThan(e(10));
  });
});
