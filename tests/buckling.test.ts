import { describe, expect, it } from "vitest";
import { bucklingStressPa, materialMap } from "../src/core";
import { DensityField, type Grain } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { scanSections } from "../src/world/structure";

const mats = materialMap();
const GRAIN_Y: Grain = 2;

describe("wyboczenie: naprężenie krytyczne (Euler / Johnson)", () => {
  it("smukły pręt: Euler σ = π²E/λ²; krępy: parabola Johnsona, ciągła i ≤ fc", () => {
    const E = 200e9, fc = 250e6;
    expect(bucklingStressPa(E, fc, 200)).toBeCloseTo((Math.PI * Math.PI * E) / 200 ** 2, -3); // 49 MPa, daleko poniżej granicy plastyczności
    const lamC = Math.sqrt((2 * Math.PI * Math.PI * E) / fc); // λ graniczne (σ_e = fc/2): ok. 125
    const below = bucklingStressPa(E, fc, lamC * 0.999), above = bucklingStressPa(E, fc, lamC * 1.001);
    expect(Math.abs(below - above) / fc).toBeLessThan(0.01);
    expect(bucklingStressPa(E, fc, 1) / fc).toBeGreaterThan(0.9999); // pręt bardzo krępy: zgniatanie
    expect(bucklingStressPa(E, fc, 60)).toBeLessThan(fc);
    expect(bucklingStressPa(E, fc, 60)).toBeGreaterThan(0.8 * fc);
  });
});

/** Słup drewniany 5 × 5 cm × `heightM` na gruncie z masywnym stalowym klockiem 60 × 60 cm o masie `kg` na wierzchu. */
function column(heightM: number, kg: number, post = "wood", size = 2) {
  const nCol = Math.round(heightM / CELL);
  const f = new DensityField(100, 160, 100, CELL);
  f.fillBox(1, 1, 1, 99, 10, 99, "soil");
  const c = 40;
  f.fillBox(c, 10, c, c + size, 10 + nCol, c + size, post, post === "wood" ? GRAIN_Y : 0);
  const top = 10 + nCol;
  const side = 24, hBlock = Math.max(2, 2 * Math.round(kg / (7850 * (side * CELL) ** 2) / CELL / 2));
  f.fillBox(c + 1 - side / 2, top, c + 1 - side / 2, c + 1 + side / 2, top + hBlock, c + 1 + side / 2, "steel");
  const b = { i0: c - 14, j0: 8, k0: c - 14, i1: c + 16, j1: top + hBlock + 2, k1: c + 16 };
  const secs = scanSections(f, b, mats, 1e-4, 1, 0);
  const worst = secs.filter((s) => s.neck.load && s.neck.load.axial < 0 && s.neck.center.y < (10 + nCol) * CELL).sort((a, z) => z.neck.ratio - a.neck.ratio)[0];
  return { worst, secs };
}

describe("słup ściskany: wyboczenie w analizie nośności (ten sam przekrój co ciężar)", () => {
  // Drewno E = 10 GPa, słup 5 × 5 cm, L = 1,5 m: I = 5,2e-7 m⁴, P_cr = π²EI/L² = 22,8 kN (2,3 t); zgniatanie dopiero przy 35 MPa · 25 cm² = 87,5 kN.
  const Pcr = (Math.PI ** 2 * 10e9 * (0.05 ** 4 / 12)) / 1.5 ** 2;
  it("poniżej siły krytycznej słup stoi, powyżej się wybacza (tryb buckle), choć do zgniecenia jeszcze daleko", () => {
    const light = column(1.5, 0.5 * (Pcr / 9.81), "wood");
    const heavy = column(1.5, 1.4 * (Pcr / 9.81), "wood");
    expect(light.worst?.neck.ratio ?? 0).toBeLessThan(1);
    expect(heavy.worst).toBeDefined();
    expect(heavy.worst!.neck.ratio).toBeGreaterThan(1);
    expect(heavy.worst!.neck.load?.mode).toBe("buckle");
    // iloraz ≈ P/P_cr (z dokładnością rozdzielczości 5 cm i ciężaru słupa)
    expect(heavy.worst!.neck.ratio).toBeGreaterThan(1.2);
    expect(heavy.worst!.neck.ratio).toBeLessThan(2.0);
    // naprężenie ściskające jest wciąż ułamkiem wytrzymałości materiału
    const sigma = (1.4 * Pcr) / 0.0025;
    expect(sigma).toBeLessThan(0.5 * 35e6);
  });
  it("ten sam ciężar na krótkim słupie (20 cm) nie wybacza go: krępy pręt zgniata się dopiero przy fc", () => {
    const kg = 1.4 * (Pcr / 9.81);
    const stub = column(0.2, kg, "wood");
    expect(stub.worst?.neck.ratio ?? 0).toBeLessThan(0.5); // 31 kN / 87,5 kN → 35%
    expect(stub.worst?.neck.load?.mode ?? "crush").not.toBe("buckle");
  });
  it("nośność maleje z kwadratem długości: słup dwa razy dłuższy ma ok. 4 razy większy iloraz", () => {
    const kg = 0.4 * (Pcr / 9.81);
    const a = column(1.5, kg, "wood").worst!.neck.ratio, b = column(2.5, kg, "wood").worst!.neck.ratio;
    expect(b / a).toBeGreaterThan((2.5 / 1.5) ** 2 * 0.7);
    expect(b / a).toBeLessThan((2.5 / 1.5) ** 2 * 1.4);
  });
});
