import { expect, it } from "vitest";
import { createRng, materialMap } from "../src/core";
import { componentSizes, fragmentFromField, fragmentFromFieldGen } from "../src/world/detach";
import { DensityField, ISO_D } from "../src/world/field";

/** Części przez zwykłe zalewanie węzeł po węźle (wzorzec). */
function flood(f: DensityField): Array<{ first: number; size: number }> {
  const { nx, ny, nz } = f, seen = new Uint8Array(nx * ny * nz), out: Array<{ first: number; size: number }> = [];
  for (let n0 = 0; n0 < seen.length; n0++) {
    if (seen[n0] || f.dens[n0]! < ISO_D) continue;
    const st = [n0]; seen[n0] = 1; let size = 0;
    while (st.length) {
      const n = st.pop()!, k = Math.floor(n / (nx * ny)), j = Math.floor((n % (nx * ny)) / nx), i = n % nx; size++;
      for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
        if (!f.inRange(i + a, j + b, k + c)) continue;
        const m = f.idx(i + a, j + b, k + c);
        if (!seen[m] && f.dens[m]! >= ISO_D) { seen[m] = 1; st.push(m); }
      }
    }
    out.push({ first: n0, size });
  }
  return out;
}

it("części bryły z odcinków takie same jak z zalewania (losowe pola o różnej gęstości)", () => {
  const rng = createRng(3);
  for (const p of [0.05, 0.2, 0.31, 0.4, 0.7]) for (let t = 0; t < 6; t++) {
    const f = new DensityField(9 + t, 11, 8, 0.025);
    for (let n = 0; n < f.dens.length; n++) if (rng() < p) f.setD(n, 1);
    expect(componentSizes(f)).toEqual(flood(f));
  }
  expect(componentSizes(new DensityField(4, 4, 4, 0.025))).toEqual([]);
});

it("bryła liczona w plastrach jest ta sama co naraz", () => {
  const f = new DensityField(60, 60, 60, 0.025);
  f.fillBox(3, 3, 3, 57, 20, 57, "brick"); f.fillBox(3, 20, 3, 12, 57, 57, "concrete");
  const g = fragmentFromFieldGen(f, materialMap());
  let n = 0, r = g.next();
  while (!r.done) { n++; r = g.next(); }
  expect(n).toBeGreaterThan(2);
  expect(r.value).toEqual(fragmentFromField(f, materialMap()));
});
