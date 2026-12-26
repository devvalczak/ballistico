import { expect, it } from "vitest";
import { createRng } from "../src/core";
import { regionOf } from "../src/render/physproto";
import { DensityField, ISO } from "../src/world/field";
import { fieldFromSnapshot } from "../src/world/scanjob";
import { CHUNK, chunkIsUniform } from "../src/world/surfaceNets";

it("wycinek pola dla fizyki: słoje, uszkodzenia i temperatura węzeł po węźle, także przez granicę stron i brzeg pola", () => {
  const f = new DensityField(90, 60, 50, 0.025), rng = createRng(3);
  f.fillBox(5, 5, 5, 85, 55, 45, "wood");
  for (let q = 0; q < 4000; q++) {
    const n = Math.floor(rng() * f.dens.length);
    f.grain.set(n, 1 + Math.floor(rng() * 3));
    if (q % 2) f.raiseDamage(n, rng());
    if (q % 20 === 0) (f.heat ??= new Map()).set(n, 100 + q);
  }
  const m = regionOf(f, { i0: 3, j0: -4, k0: 7, i1: 95, j1: 58, k1: 49 }), r = fieldFromSnapshot(m.snap);
  let diff = 0;
  for (let k = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++) {
    const a = r.idx(i, j, k), b = f.idx(i + m.b.i0, j + m.b.j0, k + m.b.k0);
    if (r.dens[a] !== f.dens[b] || r.material[a] !== f.material[b] || r.grain.get(a) !== f.grain.get(b) || r.damage!.get(a) !== f.damage!.get(b) || r.heat!.get(a) !== f.heat!.get(b)) diff++;
  }
  expect([r.nx, r.ny, r.nz, diff]).toEqual([87, 59, 43, 0]);
});

it("chunk jednorodny: ten sam wynik co przegląd węzeł po węźle, także na brzegu pola", () => {
  const S = CHUNK, f = new DensityField(3 * S - 5, 3 * S, 2 * S + 3, 0.025);
  f.fillBox(0, 0, 0, f.nx, S + 9, f.nz, "soil");
  f.fillBox(S + 4, S + 9, 6, S + 8, 2 * S + 4, 12, "brick");
  let uniform = 0, checked = 0;
  for (let z = 0; z * S < f.nz; z++) for (let y = 0; y * S < f.ny; y++) for (let x = 0; x * S < f.nx; x++) {
    const first = f.get(x * S - 1, y * S - 1, z * S - 1) >= ISO;
    let same = true;
    for (let k = -1; same && k <= S; k++) for (let j = -1; same && j <= S; j++) for (let i = -1; i <= S; i++) if (f.get(x * S + i, y * S + j, z * S + k) >= ISO !== first) { same = false; break; }
    expect(chunkIsUniform(f, x * S, y * S, z * S)).toBe(same);
    checked++; if (same) uniform++;
  }
  expect(uniform).toBeGreaterThan(0);
  expect(uniform).toBeLessThan(checked);
});
