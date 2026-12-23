import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { sectionStresses } from "../src/core/section";
import { unpackField } from "../src/render/replay";
import { MIN_HINGE_RATIO, OVERLOAD_REACH_BLOCKS } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL, emptyBox } from "../src/world/scene";
import { scanSections } from "../src/world/structure";

const mats = materialMap();

/** Przekroje kawałków ≥ `minKg` z analizy w oknie ±R komórek wokół punktu (m) pola z raportu oderwania. */
async function heavySections(file: string, at: [number, number, number], minKg: number) {
  const d = JSON.parse(readFileSync(file, "utf8"));
  const f = await unpackField(d.region.field);
  const c = d.cell as number, R = 10;
  const ci = Math.round(at[0] / c) - d.region.i0, cj = Math.round(at[1] / c) - d.region.j0, ck = Math.round(at[2] / c) - d.region.k0;
  const b = { i0: Math.max(0, ci - R), j0: Math.max(0, cj - R), k0: Math.max(0, ck - R), i1: Math.min(f.nx - 1, ci + R), j1: Math.min(f.ny - 1, cj + R), k1: Math.min(f.nz - 1, ck + R) };
  return scanSections(f, b, mats, MIN_HINGE_RATIO, 64, undefined, { reachBlocks: OVERLOAD_REACH_BLOCKS }).filter((s) => (s.neck.load?.mass ?? 0) >= minKg);
}

describe("moduł przekroju z rozkładu materiału (przekrój pusty, niesymetryczny)", () => {
  it("σ po stronie ściskanej z osobną wysokością zastępczą (przekrój niesymetryczny)", () => {
    const load = { axial: 0, shear: 0, moment: 1000 };
    const sym = sectionStresses(0.01, 0.1, load);
    const asym = sectionStresses(0.01, 0.1, { ...load, compDepth: 0.05 });
    expect(asym.tension).toBeCloseTo(sym.tension, 6);
    expect(asym.compression).toBeCloseTo(2 * sym.compression, 6);
  });

  it("pierścień ścian ma Z większe niż pełny prostokąt tej samej obwiedni: dom na płycie z przesuniętym środkiem masy nie wisi na zawiasie", () => {
    // Skrzynka 2 × 2 m ze ścian 10 cm na płycie, z ciężkim blokiem stali przy jednej ścianie: mimośród środka masy ok. 0,4 m leży między rdzeniem
    // pełnego prostokąta (a/6 = 0,33 m) a rdzeniem cienkościennej skrzynki (a/3 = 0,67 m; Z = A·a/3 wobec A·a/6). Na styku ścian z płytą nie ma
    // więc rozciągania i dom stoi; z Z prostokąta styk był rozciągany i dom dostawał zawias.
    const f = new DensityField(100, 145, 100, 0.025);
    f.fillBox(0, 0, 0, 100, 8, 100, "concrete");
    f.fillBox(10, 8, 10, 90, 10, 90, "concrete");
    f.fillBox(10, 10, 10, 90, 110, 90, "brick");
    emptyBox(f, 14, 10, 14, 86, 110, 86);
    f.fillBox(10, 110, 10, 90, 118, 90, "concrete");
    f.fillBox(10, 118, 10, 34, 140, 90, "steel");
    const secs = scanSections(f, { i0: 0, j0: 0, k0: 0, i1: 99, j1: 144, k1: 99 }, mats, MIN_HINGE_RATIO, 64, undefined, { reachBlocks: OVERLOAD_REACH_BLOCKS });
    const heavy = secs.filter((s) => (s.neck.load?.mass ?? 0) > 5000);
    expect(heavy.map((s) => s.neck.ratio.toFixed(3))).toEqual([]);
  });

  // Raporty oderwania z gry (2026-12-23): jeden strzał w domu na ulicy odcinał cały dom jako bryłę na zawiasie.
  it("dom z cegieł 10,4 t z raportu: pierścień ścian nie jest prostokątem 570 × 54 cm (wcześniej stosunek 0,50 i zawias)", async () => {
    const s = await heavySections("tests/fixtures/detach-house-brick-ring.json", [14.3, 0.6, 0.25], 2000);
    expect(s.map((x) => `${x.neck.load!.mass.toFixed(0)} kg: ${x.neck.ratio.toFixed(3)}`)).toEqual([]);
  });

  it("dom z bali 6 t z raportu: styk drewno–beton ma płaszczyznę lic, nie przechyloną normalną frontu (wcześniej poślizg przy 0,50)", async () => {
    const s = await heavySections("tests/fixtures/detach-house-log-slab.json", [12.58, 0.6, 0.25], 2000);
    expect(s.map((x) => `${x.neck.load!.mass.toFixed(0)} kg: ${x.neck.ratio.toFixed(3)} ${x.neck.load!.mode}`)).toEqual([]);
  });

  // Raport z gry 2026-12-23 21:43 (LOG-T2): dół domu 4,6 t stoi całym spodem na ławie, a front odległości łączył wierzch ławy z pionowym
  // pasem ściany na granicy zasięgu analizy (okno + 80 bloków). Jedna ukośna płaszczyzna z obu części: dom liczony jak wspornik z tej ściany
  // (mimośród 1,66 m, stosunek 0,28, zawias). Kawałek ze środkiem masy nad płatem oparcia przenosi ciężar dociskiem, bez momentu.
  it("dom 4,6 t stojący na fundamencie z raportu: front z oparcia i pionowego pasa nie jest wspornikiem (wcześniej 0,28 i zawias)", async () => {
    const d = JSON.parse(readFileSync("tests/fixtures/detach-house-on-foundation.json", "utf8"));
    const f = await unpackField(d.region.field);
    const R = d.region, W = d.analysis.window;
    const cl = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
    const b = { i0: cl(W.i0 - R.i0, f.nx), j0: cl(W.j0 - R.j0, f.ny), k0: cl(W.k0 - R.k0, f.nz), i1: cl(W.i1 - R.i0, f.nx), j1: cl(W.j1 - R.j0, f.ny), k1: cl(W.k1 - R.k0, f.nz) };
    const s = scanSections(f, b, mats, MIN_HINGE_RATIO, 64, undefined, { reachBlocks: OVERLOAD_REACH_BLOCKS }).filter((x) => (x.neck.load?.mass ?? 0) >= 1000);
    expect(s.map((x) => `${x.neck.load!.mass.toFixed(0)} kg: ${x.neck.ratio.toFixed(3)}`)).toEqual([]);
  });

  it("kontrola: płyta przyklejona na słupku i wysunięta poza niego (środek masy poza płatem oparcia) dalej zgina się w styku i pęka", () => {
    const f = new DensityField(160, 80, 40, CELL);
    f.fillBox(1, 1, 1, 159, 10, 39, "soil");
    f.fillBox(70, 10, 12, 82, 50, 28, "concrete");
    f.fillBox(70, 50, 12, 159, 54, 28, "wood");
    const s = scanSections(f, { i0: 70, j0: 48, k0: 12, i1: 82, j1: 54, k1: 28 }, mats, 0, 1, undefined, {});
    expect(s.length).toBe(1);
    expect(s[0]!.neck.load!.moment).toBeGreaterThan(400);
    expect(s[0]!.neck.ratio).toBeGreaterThan(1);
  });
});
