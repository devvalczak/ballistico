import { describe, expect, it } from "vitest";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { OcclusionGrid } from "../src/world/occlusion";

/** Pole 4 × 2 × 4 m: mur 0,4 m w poprzek (x 1,8–2,2) i krata z prętów 2,5 cm co 15 cm (x 3,0). */
function room(): DensityField {
  const n = (m: number) => Math.round(m / CELL);
  const f = new DensityField(n(4), n(2), n(4), CELL);
  f.fillBox(n(1.8), 0, 0, n(2.2), n(2), n(4), "brick");
  for (let z = 0.1; z < 4; z += 0.15) f.fillBox(n(3.0), 0, n(z), n(3.0) + 1, n(2), n(z) + 1, "steel");
  return f;
}
const box = (x0: number, x1: number): [[number, number, number], [number, number, number]] => [[x0, 0.4, 1.6], [x1, 1.2, 2.4]];

describe("zasłanianie chunków w lochach (OcclusionGrid)", () => {
  it("mur zasłania obszar za nim, krata nie; własna powierzchnia muru jest widoczna", () => {
    const g = new OcclusionGrid(room());
    const eye: [number, number, number] = [0.5, 1, 2];
    expect(g.boxVisible(...eye, ...box(0.8, 1.6))).toBe(true); // przed murem
    expect(g.boxVisible(...eye, ...box(1.7, 2.3))).toBe(true); // sam mur (trafienie w jego lico)
    expect(g.boxVisible(...eye, ...box(2.6, 3.4))).toBe(false); // za murem
    const eye2: [number, number, number] = [2.5, 1, 2];
    expect(g.boxVisible(...eye2, ...box(3.3, 3.9))).toBe(true); // za kratą
  });

  it("dziura wybita w murze odsłania obszar po aktualizacji siatki", () => {
    const f = room();
    const g = new OcclusionGrid(f);
    const n = (m: number) => Math.round(m / CELL);
    for (let k = n(1.5); k < n(2.5); k++) for (let j = n(0.5); j < n(1.5); j++) for (let i = n(1.8); i < n(2.2); i++) f.density[f.idx(i, j, k)] = 0;
    expect(g.boxVisible(0.5, 1, 2, ...box(2.6, 3.4))).toBe(false); // siatka jeszcze stara
    g.update({ i0: n(1.8), j0: n(0.5), k0: n(1.5), i1: n(2.2), j1: n(1.5), k1: n(2.5) });
    expect(g.boxVisible(0.5, 1, 2, ...box(2.6, 3.4))).toBe(true);
  });
});
