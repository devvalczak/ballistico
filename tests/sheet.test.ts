import { describe, expect, it } from "vitest";
import { v3 } from "../src/core";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { materialMap } from "../src/core";
import { scanSections } from "../src/world/structure";
import { detachFloating, detachOverloaded } from "../src/world/detach";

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

describe("cienka blacha: przekrój wspornika (wspólna analiza)", () => {
  const mats = materialMap();
  const ratioFor = (tMm: number): number => {
    const f = new DensityField(120, 80, 40, C);
    f.fillBox(1, 1, 1, 119, 10, 39, "soil");
    f.fillBox(5, 10, 5, 22, 60, 35, "concrete");
    f.fillSheet(12, 40, 12, 55, 41, 28, tMm / 1000, "steel"); // wbita w ścianę, wspornik 0,8 m, szerokość 40 cm
    f.fillBox(49, 41, 12, 55, 47, 28, "concrete"); // masa na końcu
    const secs = scanSections(f, { i0: 5, j0: 35, k0: 5, i1: 70, j1: 55, k1: 35 }, mats, 1e-3, 1, 0) as Array<{ neck: { ratio: number } }>;
    return Math.max(...secs.map((s) => s.neck.ratio));
  };
  it("naprężenie zginające rośnie jak 1/t² (Z = w·t²/6): blacha 2 mm vs 5 mm", () => {
    const r2 = ratioFor(2), r5 = ratioFor(5);
    expect(r2 / r5).toBeGreaterThan(6.25 * 0.8);
    expect(r2 / r5).toBeLessThan(6.25 * 1.25);
  });
});

describe("cienka blacha: łączność i nośność mostka", () => {
  const mats2 = materialMap();
  const build = (block: boolean): DensityField => {
    const f = new DensityField(120, 80, 40, C);
    f.fillBox(1, 1, 1, 119, 10, 39, "soil");
    f.fillBox(5, 10, 5, 22, 60, 35, "concrete");
    f.fillSheet(12, 40, 12, 55, 41, 28, 0.002, "steel");
    if (block) f.fillBox(49, 41, 12, 55, 47, 28, "concrete");
    return f;
  };
  const win = { i0: 5, j0: 35, k0: 5, i1: 70, j1: 55, k1: 35 };
  it("blacha 2 mm wbita w ścianę z ciężarem na końcu nie jest „oderwana” (łączność przez słaby mostek), o jej losie rozstrzyga przekrój", () => {
    const f = build(true);
    expect(detachFloating(f, win, mats2)).toHaveLength(0);
    const res = detachOverloaded(f, win, mats2).filter((r) => r.kind === "fragment");
    expect(res).toHaveLength(1);
    const r = res[0]!;
    if (r.kind !== "fragment") throw new Error();
    expect((r.failed ?? r.neck)!.ratio).toBeGreaterThan(10); // ciężar 40 kg na blasze 2 mm: daleko ponad granicą (stal przejdzie w zawias plastyczny)
  });
  it("sama lekka blacha stoi: przekrój niedociążony", () => {
    const f = build(false);
    expect(detachFloating(f, win, mats2)).toHaveLength(0);
    const res = detachOverloaded(f, win, mats2).filter((r) => r.kind === "fragment");
    for (const r of res) if (r.kind === "fragment") expect((r.failed ?? r.neck)!.ratio).toBeLessThan(1);
  });
});
