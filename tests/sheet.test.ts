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

import { meshChunk } from "../src/world/surfaceNets";
describe("cienka blacha: siatka", () => {
  for (const [mat, tMm] of [["steel", 2], ["steel", 10], ["glass", 4]] as const) {
    it(`${mat} ${tMm} mm: dwie powierzchnie w odległości t, zamknięta siatka z trójkątami po obu stronach`, () => {
      const f = new DensityField(20, 12, 20, C);
      f.fillSheet(2, 6, 2, 18, 7, 18, tMm / 1000, mat);
      const m = meshChunk(f, 0, 0, 0)!;
      expect(m).not.toBeNull();
      const pos = m.positions;
      const ys = new Set<number>();
      for (let i = 1; i < pos.length; i += 3) ys.add(+pos[i]!.toFixed(4));
      const lo = Math.min(...ys), hi = Math.max(...ys);
      expect((hi - lo) * 1000).toBeGreaterThan(tMm * 0.7);
      expect((hi - lo) * 1000).toBeLessThan(tMm * 1.3 + 0.5);
      const tris = (mat === "glass" ? m.glassIndices.length : m.indices.length) / 3;
      expect(tris).toBeGreaterThan(2 * 14 * 14); // górna i dolna ściana
      // normalne górnej i dolnej powierzchni przeciwne
      let up = 0, down = 0;
      for (let i = 1; i < m.normals.length; i += 3) { if (m.normals[i]! > 0.9) up++; if (m.normals[i]! < -0.9) down++; }
      expect(up).toBeGreaterThan(100);
      expect(down).toBeGreaterThan(100);
    });
  }
});

import { blastTransmission } from "../src/world/blast";
describe("cienka blacha: ogień i wybuch", () => {
  it("promień przez blachę 4 mm płaci za 4 mm, nie za całą komórkę (nodeExtentAlong)", () => {
    const f = sheetField(4);
    expect(f.nodeExtentAlong(10, 6, 10, 0, 1, 0)).toBeCloseTo(0.16, 2); // prostopadle do blachy
    expect(f.nodeExtentAlong(10, 6, 10, 1, 0, 0)).toBe(1); // w płaszczyźnie blachy
    expect(f.nodeExtentAlong(10, 6, 10, 0.6, 0.8, 0)).toBeGreaterThan(0.5);
  });
});

import { blastTransmission } from "../src/world/blast";
describe("cienka blacha: przepuszczanie fali wybuchu", () => {
  it("fala przechodzi przez blachę 4 mm z mniejszą stratą niż przez pełną warstwę 2,5 cm tego samego materiału", () => {
    const thin = sheetField(4), thick = new DensityField(20, 12, 20, C);
    thick.fillBox(2, 6, 2, 18, 7, 18, "concrete");
    const thinC = new DensityField(20, 12, 20, C);
    thinC.fillSheet(2, 6, 2, 18, 7, 18, 0.004, "concrete");
    const from = { x: 10 * C, y: 2 * C, z: 10 * C }, to = { x: 10 * C, y: 10 * C, z: 10 * C };
    const t1 = blastTransmission(thinC, mats3, from, to, 2e6), t2 = blastTransmission(thick, mats3, from, to, 2e6);
    expect(t1).toBeGreaterThan(t2);
    void thin;
  });
});
const mats3 = materialMap();
