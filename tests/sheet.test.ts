import { describe, expect, it } from "vitest";
import { v3 } from "../src/core";
import { DensityField, ISO_D, D_ONE } from "../src/world/field";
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
      // Dokładność z kroku zapisu pola: δ(t/c) = δv/v² ≤ (0,5/D_ONE)/0,25, czyli ok. 1,5 µm grubości.
      expect(Math.abs(f.nodeFill(10, 6, 10) - tMm / 1000 / C)).toBeLessThanOrEqual(2 / D_ONE);
    });
  }
  it("pełny węzeł ma ułamek 1, pusty 0, a powierzchnia litej bryły od 0,5 do 1", () => {
    const f = new DensityField(10, 10, 10, C);
    f.fillBox(0, 0, 0, 10, 5, 10, "concrete");
    expect(f.nodeFill(5, 2, 5)).toBe(1);
    expect(f.nodeFill(5, 8, 5)).toBe(0);
    f.setD(f.idx(5, 5, 5), 0.75); // węzeł nad powierzchnią, pod nim pełny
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
  // AF5: wartość bezwzględna. Naprężenie w przekroju przy ścianie = M/Z z momentu, który analiza sama wyznaczyła, i Z = w·t²/6 prawdziwej blachy.
  // Przed poprawką pole dawało połowę (wysokość zastępcza liczona względem bloku 5 cm, a nie warstwy węzłów 2,5 cm).
  for (const tMm of [5, 10, 20]) {
    it(`σ = M/(w·t²/6) dla blachy ${tMm} mm (±15%)`, () => {
      const f = new DensityField(120, 80, 40, C);
      f.fillBox(1, 1, 1, 119, 10, 39, "soil");
      f.fillBox(5, 10, 5, 22, 60, 35, "concrete");
      f.fillSheet(12, 40, 12, 55, 41, 28, tMm / 1000, "steel");
      f.fillBox(49, 41, 12, 55, 47, 28, "steel"); // masa na końcu z tego samego materiału (bez styku klocek–blacha)
      const secs = scanSections(f, { i0: 5, j0: 35, k0: 5, i1: 70, j1: 55, k1: 35 }, mats, 1e-3, 1, 0);
      const s = secs.filter((x) => x.neck.load && Math.abs(x.neck.load.moment) > 0).sort((a, b) => b.neck.ratio - a.neck.ratio)[0]!;
      const w = 16 * C, t = tMm / 1000;
      const sigma = Math.abs(s.neck.load!.moment) / ((w * t * t) / 6) + s.neck.load!.axial / (w * t);
      expect(s.neck.load!.sigma / sigma).toBeGreaterThan(0.85);
      expect(s.neck.load!.sigma / sigma).toBeLessThan(1.15);
    });
  }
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

import { CATALOG, CATEGORIES } from "../src/world/catalog";
describe("katalog: blachy o zadanej grubości", () => {
  it("kategoria Blachy ma warianty 1–20 mm, a promień mierzy zadaną grubość", () => {
    expect(CATEGORIES).toContain("Blachy");
    const items = CATALOG.filter((p) => p.category === "Blachy");
    expect(items.map((p) => p.variant)).toEqual(["1 mm", "2 mm", "5 mm", "10 mm", "20 mm"]);
    for (const p of items) {
      const mm = parseFloat(p.variant!);
      const f = new DensityField(60, 80, 20, C);
      f.fillBox(0, 0, 0, 60, 10, 20, "soil");
      p.build(f, 5, 10, 5);
      const hit = new FieldWorld(f).raycast(v3(10 * C, 20 * C, 0.1), v3(0, 0, 1), 2);
      expect(hit, p.id).not.toBeNull();
      expect(hit!.thickness * 1000, p.id).toBeGreaterThan(mm * 0.85);
      expect(hit!.thickness * 1000, p.id).toBeLessThan(mm * 1.15 + 0.3);
      expect(detachFloating(f, { i0: 3, j0: 8, k0: 3, i1: 50, j1: 62, k1: 12 }, materialMap()), `${p.id} stoi`).toHaveLength(0);
    }
  });
});

import { capturePrefab, decodePrefab, encodePrefab, pastePrefab } from "../src/world/mapedit";
describe("blacha w edytorze: prefab (RLE) zachowuje grubość", () => {
  it("blacha 2 mm po zapisie, odczycie i wklejeniu ma tę samą gęstość węzłów i grubość z promienia", () => {
    const f = new DensityField(40, 40, 20, C);
    f.fillSheet(2, 2, 5, 22, 30, 6, 0.002, "steel");
    const p = decodePrefab(encodePrefab(capturePrefab(f, { i0: 0, j0: 0, k0: 0, i1: 30, j1: 40, k1: 20 })));
    const g = new DensityField(40, 40, 20, C);
    pastePrefab(g, p, 0, 0, 0, true);
    expect(g.dAt(g.idx(10, 10, 5))).toBeCloseTo(f.dAt(f.idx(10, 10, 5)), 2);
    const hit = new FieldWorld(g).raycast(v3(10 * C, 10 * C, 0.05), v3(0, 0, 1), 1);
    expect(hit!.thickness * 1000).toBeGreaterThan(1.7);
    expect(hit!.thickness * 1000).toBeLessThan(2.3);
  });
});

describe("warp: cienka warstwa nie rozmywa się przy przesunięciu o ułamek komórki", () => {
  const countSolid = (f: DensityField): number => { let n = 0; for (let q = 0; q < f.dens.length; q++) if (f.dens[q]! >= ISO_D) n++; return n; };
  for (const shift of [0.3, 0.6, 1.4]) {
    it(`blacha 4 mm, przesunięcie ${shift} komórki: liczba węzłów powierzchni zachowana, grubość z promienia nadal 4 mm`, () => {
      const f = new DensityField(40, 20, 40, C);
      f.fillSheet(2, 8, 2, 38, 9, 38, 0.004, "steel");
      const before = countSolid(f);
      f.warp(20 * C, 8 * C, 20 * C, 0.3, 0, shift * C, 0);
      expect(countSolid(f)).toBeGreaterThanOrEqual(before - 2);
      const hit = new FieldWorld(f).raycast(v3(10 * C, 0.05, 10 * C), v3(0, 1, 0), 2) ?? new FieldWorld(f).raycast(v3(30 * C, 0.05, 30 * C), v3(0, 1, 0), 2);
      expect(hit).not.toBeNull();
      expect(hit!.thickness * 1000).toBeGreaterThan(3);
      expect(hit!.thickness * 1000).toBeLessThan(5);
    });
  }
  it("gruba bryła (3 komórki) nadal przesuwa się gładko (gęstość pośrednia na powierzchni)", () => {
    const f = new DensityField(40, 20, 40, C);
    f.fillBox(2, 6, 2, 38, 9, 38, "steel");
    f.warp(20 * C, 7 * C, 20 * C, 0.3, 0, 0.4 * C, 0);
    let frac = 0;
    for (let j = 5; j < 12; j++) { const d = f.dAt(f.idx(20, j, 20)); if (d > 0.05 && d < 0.95) frac++; }
    expect(frac).toBeGreaterThan(0);
  });
});

describe("AF4: pręt cieńszy niż komórka (fillRod)", () => {
  const mats = materialMap();
  // Wspornik stalowy t × t wbity w ścianę betonową, długość 0,8 m, z kostką stalową na końcu; σ przy ścianie = M/(t³/6) z momentu analizy.
  for (const tMm of [8, 12, 20]) {
    it(`pręt ${tMm} × ${tMm} mm: pole t², σ = M/(t³/6) + N/t² (±20%)`, () => {
      const f = new DensityField(120, 80, 40, C);
      f.fillBox(1, 1, 1, 119, 10, 39, "soil");
      f.fillBox(5, 10, 5, 22, 60, 35, "concrete");
      f.fillRod(12, 40, 20, 55, 41, 21, tMm / 1000, "steel");
      f.fillBox(53, 39, 19, 56, 42, 22, "steel"); // kostka 7,5 cm na końcu
      const secs = scanSections(f, { i0: 5, j0: 35, k0: 15, i1: 70, j1: 50, k1: 25 }, mats, 1e-3, 1, 0);
      const s = secs.filter((x) => x.neck.load && Math.abs(x.neck.load.moment) > 0).sort((a, b) => b.neck.ratio - a.neck.ratio)[0]!;
      const t = tMm / 1000;
      const sigma = Math.abs(s.neck.load!.moment) / (t ** 3 / 6) + s.neck.load!.axial / (t * t);
      expect(s.neck.load!.sigma / sigma).toBeGreaterThan(0.8);
      expect(s.neck.load!.sigma / sigma).toBeLessThan(1.2);
    });
  }
});
