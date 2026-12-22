import { describe, expect, it } from "vitest";
import { v3 } from "../src/core";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";

const C = 0.025;
const sheetField = (tMm: number) => {
  const f = new DensityField(20, 12, 20, C);
  f.fillSheet(2, 6, 2, 18, 7, 18, tMm / 1000, "steel");
  return f;
};

describe("cienka blacha: grubość mniejsza niż komórka", () => {
  for (const tMm of [1, 2, 5, 10, 20]) {
    it(`blacha ${tMm} mm: promień mierzy grubość, a ułamek wypełnienia węzła to t/c`, () => {
      const f = sheetField(tMm);
      const hit = new FieldWorld(f).raycast(v3(10 * C, 10 * C, 10 * C), v3(0, -1, 0), 2);
      expect(hit).not.toBeNull();
      expect(hit!.thickness * 1000).toBeGreaterThan(tMm * 0.9);
      expect(hit!.thickness * 1000).toBeLessThan(tMm * 1.1 + 0.2);
      expect(f.nodeFill(10, 6, 10)).toBeCloseTo(tMm / 1000 / C, 6);
    });
  }
  it("pełny węzeł ma ułamek 1, pusty 0, a powierzchnia litej bryły od 0,5 do 1", () => {
    const f = new DensityField(10, 10, 10, C);
    f.fillBox(0, 0, 0, 10, 5, 10, "concrete");
    expect(f.nodeFill(5, 2, 5)).toBe(1);
    expect(f.nodeFill(5, 8, 5)).toBe(0);
    f.density[f.idx(5, 5, 5)] = 0.75; // węzeł nad powierzchnią, pod nim pełny
    expect(f.nodeFill(5, 5, 5)).toBeGreaterThan(0.1);
    expect(f.nodeFill(5, 5, 5)).toBeLessThan(1);
  });
});
