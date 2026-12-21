import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { CELL, STANDS, WORLD_SIZE, buildRangeLab, loadStandSeeds, standIndex, standOrigin } from "../src/world/scene";
import { scanSections, type Section } from "../src/world/structure";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL);
const f = buildRangeLab();
const origin = (id: string) => standOrigin(standIndex(id));
const analyse = (id: string): Section[] => {
  const seed = loadStandSeeds().find((s) => s.id === id)!;
  return seed.windows.flatMap((w) => scanSections(f, w, mats, 1e-3, 1, 0));
};
/** Najgorszy przekrój, którego środek leży w pasie z elementu `slot` (szerokość `pitch` komórek wzdłuż osi `axis`). */
const worstIn = (secs: Section[], id: string, axis: "x" | "z", slot: number, pitch: number, lo = 0, hi = 1e9) => {
  const o = origin(id);
  const base = axis === "x" ? o.ix : o.iz;
  return secs
    .filter((s) => {
      const c = (axis === "x" ? s.neck.center.x : s.neck.center.z) / CELL - base;
      const a = (axis === "x" ? s.neck.center.z : s.neck.center.x) / CELL;
      void a;
      return c >= slot * pitch - 1 && c < (slot + 1) * pitch - 1 && s.neck.center.y / CELL - o.iy >= lo && s.neck.center.y / CELL - o.iy < hi;
    })
    .sort((a, b) => b.neck.ratio - a.neck.ratio)[0];
};

describe("stoiska nośności: wyniki znane z obliczeń ręcznych (ta sama analiza przekrojów co przy trafieniu)", () => {
  it("jest ich pięć i wszystkie mieszczą się w polu sceny", () => {
    expect(loadStandSeeds().map((s) => s.id)).toEqual(["load_columns", "load_spans", "load_cantilevers", "load_rods", "load_plastic"]);
    for (let i = 0; i < STANDS.length; i++) {
      const o = standOrigin(i);
      expect((o.ix + 72) * CELL).toBeLessThan(WORLD_SIZE.x);
      expect((o.iz + 58) * CELL).toBeLessThan(WORLD_SIZE.z);
    }
  });

  it("ŚCISK I WYBOCZENIE: drewno krótkie i beton trzymają, PVC 2 m wybacza się (buckle), wełna się zgniata (crush)", () => {
    const secs = analyse("load_columns");
    const wood = worstIn(secs, "load_columns", "x", 0, 18), pvc = worstIn(secs, "load_columns", "x", 1, 18);
    const concrete = worstIn(secs, "load_columns", "x", 2, 18), wool = worstIn(secs, "load_columns", "x", 3, 18);
    // Siła krytyczna Eulera dla PVC 10 × 5 cm, L = 2,2 m: π²·3 GPa·1,04e-6 m⁴ / 4,84 = 6,4 kN; ciężar klocka 9,8 kN → ok. 1,5 (z tolerancją rozdzielczości 5 cm)
    expect(pvc?.neck.ratio).toBeGreaterThan(1.1);
    expect(pvc?.neck.ratio).toBeLessThan(2.6);
    expect(pvc?.neck.load?.mode).toBe("buckle");
    // wełna: 9,8 kN / (0,03 MPa · 100 cm²) ≈ 30× (z uszkodzeniem), to zgniecenie, nie wyboczenie
    expect(wool?.neck.ratio).toBeGreaterThan(5);
    expect(wool?.neck.load?.mode).toBe("crush");
    // krępe słupki: ułamek wytrzymałości
    expect(wood?.neck.ratio ?? 0).toBeLessThan(0.4); // 9,8 kN / 87,5 kN ≈ 0,11 (z zapasem na sprawdzenie przy klocku)
    expect(concrete?.neck.ratio ?? 0).toBeLessThan(0.1);
  });

  it("ZGINANIE NA DWÓCH PODPORACH: drewno płasko i beton pękają w środku rozpiętości, drewno na krawędzi i stal trzymają", () => {
    const secs = analyse("load_spans");
    const o = origin("load_spans");
    const beam = (i: number) => secs.filter((s) => { const z = s.neck.center.z / CELL - o.iz; return z >= 14 * i && z < 14 * (i + 1); }).sort((a, b) => b.neck.ratio - a.neck.ratio)[0];
    const wood = beam(0), edge = beam(1), concrete = beam(2), steel = beam(3);
    expect(wood?.neck.ratio).toBeGreaterThan(1); // 600 kg wobec 495 kg nośności
    expect(concrete?.neck.ratio).toBeGreaterThan(2); // ≈ 3,5× (170 kg nośności)
    expect(edge?.neck.ratio ?? 0).toBeLessThan(1);
    expect(steel?.neck.ratio ?? 0).toBeLessThan(0.3);
    // pęknięcie w środkowej części rozpiętości (podpory kończą się na 0,2 i 1,4 m od lewego końca)
    for (const b of [wood, concrete]) {
      const x = b!.neck.center.x / CELL - o.ix;
      expect(x).toBeGreaterThan(24);
      expect(x).toBeLessThan(48);
    }
  });

  it("WSPORNIKI: drewno wzdłuż włókien i stal trzymają, drewno w poprzek włókien i beton pękają przy korzeniu", () => {
    const secs = analyse("load_cantilevers");
    const o = origin("load_cantilevers");
    const arm = (i: number) => secs.filter((s) => { const z = s.neck.center.z / CELL - o.iz; return z >= 14 * i && z < 14 * (i + 1); }).sort((a, b) => b.neck.ratio - a.neck.ratio)[0];
    expect(arm(0)?.neck.ratio ?? 0).toBeLessThan(1);
    expect(arm(1)?.neck.ratio).toBeGreaterThan(1);
    expect(arm(2)?.neck.ratio).toBeGreaterThan(1);
    expect(arm(3)?.neck.ratio ?? 0).toBeLessThan(0.3);
  });

  it("ROZCIĄGANIE I STYKI: pręty drewniany i PVC odpadają na styku z betonem (rządzi połączenie), pręt betonowy trzyma", () => {
    const secs = analyse("load_rods");
    const o = origin("load_rods");
    const rod = (i: number) => secs.filter((s) => { const x = s.neck.center.x / CELL - o.ix; return x >= 13 + 16 * i - 8 && x < 13 + 16 * i + 8; }).sort((a, b) => b.neck.ratio - a.neck.ratio)[0];
    expect(rod(0)?.neck.ratio).toBeGreaterThan(2);
    expect(rod(1)?.neck.ratio).toBeGreaterThan(2);
    expect(rod(2)?.neck.ratio).toBeGreaterThan(1);
    expect(rod(3)?.neck.ratio ?? 0).toBeLessThan(1);
    expect(rod(0)?.neck.load?.mode).toBe("tension");
  });
});
