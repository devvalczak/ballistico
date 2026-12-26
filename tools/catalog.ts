// Katalog edytora: każdy preset (z domyślną długością) na gruncie – czy coś odpada albo jest przeciążone bez trafienia, ile komórek, czy mieści się w `box`.
import { materialMap } from "../src/core";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { DensityField, ISO_D } from "../src/world/field";
import { CATALOG } from "../src/world/catalog";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const only = process.argv[2];
for (const p of CATALOG) {
  if (only && p.id !== only) continue;
  const f = new DensityField(300, 220, 240, CELL);
  f.fillBox(1, 1, 1, f.nx - 1, 17, f.nz - 1, "soil");
  const L = p.linear?.def;
  const t0 = performance.now();
  p.build(f, 20, 16, 20, L);
  const ms = performance.now() - t0;
  let n = 0, i0 = 1e9, j0 = 1e9, k0 = 1e9, i1 = -1, j1 = -1, k1 = -1;
  for (let k = 18; k < f.nz - 1; k++) for (let j = 17; j < f.ny - 1; j++) for (let i = 1; i < f.nx - 1; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) { n++; i0 = Math.min(i0, i); j0 = Math.min(j0, j); k0 = Math.min(k0, k); i1 = Math.max(i1, i); j1 = Math.max(j1, j); k1 = Math.max(k1, k); }
  const dims = [i1 - i0 + 1, j1 - j0 + 1, k1 - k0 + 1];
  const b = { i0: 10, j0: 17, k0: 10, i1: 290, j1: 215, k1: 235 };
  const fl = detachFloating(f, b, mats);
  const ov = detachOverloaded(f, b, mats);
  const bx = p.box;
  const over = bx && (dims[0]! > bx[0] || dims[1]! > bx[1] || dims[2]! > bx[2]) ? "  !!ZA DUŻY dla box " + bx.join("x") : "";
  console.log(p.id.padEnd(16), `${dims.join("×")}`.padEnd(12), `${n} kom.`.padEnd(12), `${ms.toFixed(0)} ms`.padEnd(8), "odpada:", fl.length, "przeciążone:", ov.length, ov.map((r) => (r.kind === "fragment" && r.neck ? r.neck.ratio.toFixed(2) : "-")).join(","), over);
}
