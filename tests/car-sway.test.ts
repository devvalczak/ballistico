import { expect, it } from "vitest";
import { materialMap } from "../src/core";
import { detachOverloaded } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { buildVehicle } from "../src/world/vehicle";
import { scanSections } from "../src/world/structure";

const N = { x: 170, y: 80, z: 90 };
function carOnGround(): DensityField {
  const f = new DensityField(N.x, N.y, N.z, 0.025);
  f.fillBox(0, 0, 0, N.x - 1, 6, N.z - 1, "concrete");
  buildVehicle((i, j, k, v, mat, grain) => f.setNode(8 + i, 7 + j, 12 + k, v, mat, grain));
  return f;
}
const all = { i0: 0, j0: 7, k0: 0, i1: N.x - 1, j1: N.y - 1, k1: N.z - 1 };

it("samochód na oponach nie jest wspornikiem z gumy: analiza po trafieniu nie wycina go w całości", () => {
  const mats = materialMap(), f = carOnGround();
  const heavy = scanSections(f, all, mats, 0.05, 60).filter((s) => s.mass > 600);
  expect(heavy.map((s) => [s.mass, s.neck.ratio])).toEqual([]);
  const r = detachOverloaded(f, all, mats).filter((d) => d.kind === "fragment" && d.fragment.mass > 600);
  expect(r).toEqual([]);
});

it("deska na sztorc nadal się kołysze po trafieniu, także z ciężarem na końcu i ze stopą w połowie bloku analizy", () => {
  const mats = materialMap();
  for (const slab of [1, 6]) for (const top of [false, true]) {
    const f = new DensityField(60, 100, 60, 0.025);
    f.fillBox(0, 0, 0, 59, slab, 59, "concrete");
    f.fillBox(20, slab + 1, 30, 31, slab + 80, 31, "wood");
    if (top) f.fillBox(16, slab + 81, 26, 35, slab + 88, 35, "wood");
    const s = scanSections(f, { i0: 0, j0: slab + 1, k0: 0, i1: 59, j1: 99, k1: 59 }, mats, 0.05, 60);
    expect([slab, top, s.length]).toEqual([slab, top, 1]);
  }
});
