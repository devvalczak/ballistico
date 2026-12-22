import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L17 śrut: wzór rozrzutu 1 cal na jard", () => {
  const L = levelById("l17")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: średni promień ⅔R i rozkład równomierny na dysku`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
});
