import { describe, expect, it } from "vitest";
import { GRAIN } from "../src/world/field";
import { voxelize } from "../tools/lib/meshvox";
import type { Part } from "../tools/lib/gltf";

const C = 0.025;
/** Prostopadłościan z normalnymi na zewnątrz. */
function box(name: string, a: number[], b: number[]): Part {
  const pos = new Float64Array(24), idx = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  for (let v = 0; v < 8; v++) for (let q = 0; q < 3; q++) pos[v * 3 + q] = (v >> q) & 1 ? b[q]! : a[q]!;
  return { node: name, material: "", pos, idx: Uint32Array.from(idx) };
}

describe("model 3D → bryła", () => {
  it("pełna bryła ma objętość modelu, a słoje biegną wzdłuż najdłuższego boku deski", () => {
    const { prefab: p } = voxelize([box("a", [0, 0, 0], [0.5, 0.1, 0.2]), box("b", [0.6, 0, 0], [0.7, 0.8, 0.1])], { cell: C, rules: [{ mat: "wood", grain: true }] });
    const n = p.dens.filter((d) => d >= 128).length * C ** 3;
    expect(Math.abs(n / (0.5 * 0.1 * 0.2 + 0.1 * 0.8 * 0.1) - 1)).toBeLessThan(0.05);
    const at = (i: number, j: number, k: number) => p.grain[i + p.w * (j + p.h * k)];
    expect(at(10, 2, 4)).toBe(GRAIN.x);
    expect(at(p.w - 2, 20, 2)).toBe(GRAIN.y);
  });

  it("dwie szyby co 4 mm to jedna warstwa węzłów bez dziur, pominięta część znika", () => {
    const { prefab: p, report } = voxelize([box("glass", [0, 0, 0], [0.5, 0.5, 0.004]), box("logo", [0, 0, 0.3], [0.1, 0.1, 0.4])], { cell: C, rules: [{ node: "logo", mat: null }, { mat: "tempered_glass", mode: "sheet", t: 0.004 }] });
    let holes = 0, twice = 0;
    for (let j = 2; j < 18; j++) for (let i = 2; i < 18; i++) { let c = 0; for (let k = 0; k < p.d; k++) if (p.dens[i + p.w * (j + p.h * k)]! >= 128) c++; if (c === 0) holes++; if (c > 1) twice++; }
    expect([holes, twice]).toEqual([0, 0]);
    expect(report.skipped).toHaveLength(1);
  });

  it("ukośna powłoka i ukośna szyba są szczelne: pusta przestrzeń po obu stronach nie łączy się przez ściany węzłów", () => {
    const s = 0.5, slope: Part = { node: "x", material: "", pos: Float64Array.from([0, 0, 0, s, 0.7 * s, 0, 0, 0.6 * s, s, s, 1.3 * s, s]), idx: Uint32Array.from([0, 1, 2, 1, 3, 2]) };
    for (const rule of [{ mat: "sheet_steel", mode: "shell", t: 0.025 }, { mat: "tempered_glass", mode: "sheet", t: 0.004 }] as const) {
      const { prefab: p } = voxelize([slope], { cell: C, rules: [rule] }), solid = (i: number, j: number, k: number) => p.dens[i + p.w * (j + p.h * k)]! >= 128;
      // Zalewanie od góry w środku płata: nie może zejść pod płat (brzegi pominięte).
      const lo = 4, hi = 16, seen = new Set<number>(), q = [[10, p.h - 1, 10]];
      let below = 0;
      while (q.length) {
        const [i, j, k] = q.pop() as [number, number, number], n = i + 100 * (j + 100 * k);
        if (i < lo || k < lo || i > hi || k > hi || j < 0 || j >= p.h || seen.has(n) || solid(i, j, k)) continue;
        seen.add(n);
        if ((j + 0.5) * C < 0.7 * (i + 0.5) * C + 0.6 * (k + 0.5) * C - 0.06) below++;
        q.push([i + 1, j, k], [i - 1, j, k], [i, j + 1, k], [i, j - 1, k], [i, j, k + 1], [i, j, k - 1]);
      }
      expect(seen.size).toBeGreaterThan(50);
      expect(below, rule.mode).toBe(0);
    }
  });
});
