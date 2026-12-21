import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { DensityField, type Grain } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { scanSections } from "../src/world/structure";

const mats = materialMap();
const GRAIN_Y: Grain = 2;

/** Grunt, słupek 10 × 10 cm × 50 cm z materiału `post` i płyta betonowa 60 × 60 × 20 cm (173 kg) na nim. */
function postWithSlab(post: string, grain: Grain = 0, postSize = 4) {
  const f = new DensityField(80, 60, 80, CELL);
  f.fillBox(1, 1, 1, 79, 10, 79, "soil");
  const c = 40, h = 20; // 50 cm
  f.fillBox(c, 10, c, c + postSize, 10 + h, c + postSize, post, grain);
  f.fillBox(c - 10, 10 + h, c - 10, c + postSize + 10, 10 + h + 8, c + postSize + 10, "concrete");
  const b = { i0: c - 12, j0: 8, k0: c - 12, i1: c + postSize + 12, j1: 10 + h + 10, k1: c + postSize + 12 };
  return scanSections(f, b, mats, 1e-4, 1, 0);
}

describe("stabilność oparcia w polu gęstości (ten sam model co ściany i zawiasy)", () => {
  it("ta sama płyta betonowa (173 kg) na słupku 10 × 10 cm: wełna się zgniata, cegła, drewno i beton trzymają", () => {
    const worst = (secs: ReturnType<typeof postWithSlab>) => secs.reduce((m, s) => Math.max(m, s.neck.ratio), 0);
    const wool = postWithSlab("insulation");
    expect(worst(wool)).toBeGreaterThan(1); // 0,17 MPa wobec ok. 0,02 MPa osłabionej wełny
    expect(wool.find((s) => s.neck.ratio > 1)?.neck.load?.mode).toBe("crush");
    for (const post of ["brick", "concrete", "mortar"]) expect(worst(postWithSlab(post))).toBeLessThan(0.05);
    expect(worst(postWithSlab("wood", GRAIN_Y))).toBeLessThan(0.05);
  });

  it("zgniatanie zależy od słojów: ten sam słupek drewniany niesie wzdłuż włókien 7 razy więcej niż w poprzek (35 / 5 MPa)", () => {
    const post = (grain: Grain) => postWithSlab("wood", grain).filter((s) => s.neck.load?.mode === "crush").sort((a, b) => b.neck.ratio - a.neck.ratio)[0]!.neck;
    // Idealnie 35/5 = 7; analiza ma bloki 5 cm, a blok przy płycie dokłada do przekroju trochę betonu, stąd tolerancja.
    const k = post(1).ratio / post(GRAIN_Y).ratio;
    expect(k).toBeGreaterThan(4.5);
    expect(k).toBeLessThan(7.5);
  });

  it("ciężar niesiony przekrojem: iloraz × pole = W / f_c niezależnie od grubości słupka", () => {
    const post = (size: number) => postWithSlab("insulation", 0, size).filter((s) => s.neck.load?.mode === "crush").sort((a, b) => b.neck.ratio - a.neck.ratio)[0]!.neck;
    const a = post(2), b = post(4);
    expect(a.ratio).toBeGreaterThan(b.ratio); // węższy słupek jest bardziej obciążony
    expect((a.ratio * a.area) / (b.ratio * b.area)).toBeGreaterThan(0.75); // rozdzielczość 5 cm: słupek 5 cm to jeden blok
    expect((a.ratio * a.area) / (b.ratio * b.area)).toBeLessThan(1.33);
  });
});
