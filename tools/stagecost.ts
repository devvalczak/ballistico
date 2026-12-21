// Ile etapów następstw tworzy jeden wybuch PG-7 w ścianę z cegły (jak releaseFloating w main.ts) i ile trwa każdy.
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const X = 0.6 + 5 * 2.5 + 1.0, Z = 3.5 - CELL;
const job = new BlastJob(f, mats, X, 1.3, Z, wh.blastEnergyJ);
while (!job.done) job.step(Infinity);
const res = job.result();
const b = res.removedBounds ?? res.bounds!;
const dims = [b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, b.k1 - b.k0 + 1];
const vol = dims[0]! * dims[1]! * dims[2]!;
const axis = dims.indexOf(Math.max(...dims));
const slices = Math.max(1, Math.min(dims[axis]!, Math.ceil(vol / 5000)));
console.log(`removedBounds ${dims.join("×")} = ${vol} komórek → ${slices} etapów kruszenia; zniszczone ${res.destroyed}`);
const ts: number[] = [];
let around = b;
for (let s = 0; s < slices; s++) {
  const lo = Math.floor((dims[axis]! * s) / slices), hi = Math.floor((dims[axis]! * (s + 1)) / slices) - 1;
  const sb = { ...b } as typeof b;
  if (axis === 0) { sb.i0 = b.i0 + lo; sb.i1 = b.i0 + hi; } else if (axis === 1) { sb.j0 = b.j0 + lo; sb.j1 = b.j0 + hi; } else { sb.k0 = b.k0 + lo; sb.k1 = b.k0 + hi; }
  const t0 = performance.now();
  const cr = crumbleThin(f, sb, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
  ts.push(performance.now() - t0);
  if (cr) around = { i0: Math.min(around.i0, cr.bounds.i0), j0: Math.min(around.j0, cr.bounds.j0), k0: Math.min(around.k0, cr.bounds.k0), i1: Math.max(around.i1, cr.bounds.i1), j1: Math.max(around.j1, cr.bounds.j1), k1: Math.max(around.k1, cr.bounds.k1) };
}
console.log(`kruszenie: ${ts.length} etapów, razem ${ts.reduce((a, c) => a + c, 0).toFixed(0)} ms, średnio ${(ts.reduce((a, c) => a + c, 0) / ts.length).toFixed(2)} ms, max ${Math.max(...ts).toFixed(1)} ms`);
const d2 = [around.i1 - around.i0 + 1, around.j1 - around.j0 + 1, around.k1 - around.k0 + 1];
const ax2 = d2.indexOf(Math.max(...d2));
const sl2 = Math.max(1, Math.min(d2[ax2]!, Math.ceil((d2[0]! * d2[1]! * d2[2]!) / 5000)));
const t2: number[] = [];
for (let s = 0; s < sl2; s++) {
  const lo = Math.floor((d2[ax2]! * s) / sl2), hi = Math.floor((d2[ax2]! * (s + 1)) / sl2) - 1;
  const sb = { ...around } as typeof b;
  if (ax2 === 0) { sb.i0 = around.i0 + lo; sb.i1 = around.i0 + hi; } else if (ax2 === 1) { sb.j0 = around.j0 + lo; sb.j1 = around.j0 + hi; } else { sb.k0 = around.k0 + lo; sb.k1 = around.k0 + hi; }
  const t0 = performance.now();
  detachFloating(f, sb, mats);
  t2.push(performance.now() - t0);
}
console.log(`odrywanie: ${t2.length} etapów (okno ${d2.join("×")}), razem ${t2.reduce((a, c) => a + c, 0).toFixed(0)} ms, średnio ${(t2.reduce((a, c) => a + c, 0) / t2.length).toFixed(2)} ms, max ${Math.max(...t2).toFixed(1)} ms`);
