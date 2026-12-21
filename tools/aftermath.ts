// Koszt następstw wybuchu po etapach (jak w grze: warstwy kruszenia po ≤5000 komórek, potem wycinanie brył po jednej).
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const job = new BlastJob(f, mats, (ix + 60) * f.cell, 1.3, iz * f.cell - f.cell, wh.blastEnergyJ);
while (!job.done) job.step(Infinity);
const b = job.result().removedBounds!;
const dims = [b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, b.k1 - b.k0 + 1];
const axis = dims[0]! >= dims[1]! && dims[0]! >= dims[2]! ? 0 : dims[1]! >= dims[2]! ? 1 : 2;
const slices = Math.max(1, Math.min(dims[axis]!, Math.ceil((dims[0]! * dims[1]! * dims[2]!) / 5000)));
const times: string[] = [];
for (let s = 0; s < slices; s++) {
  const lo = Math.floor((dims[axis]! * s) / slices), hi = Math.floor((dims[axis]! * (s + 1)) / slices) - 1;
  const sb = { ...b };
  if (axis === 0) { sb.i0 = b.i0 + lo; sb.i1 = b.i0 + hi; } else if (axis === 1) { sb.j0 = b.j0 + lo; sb.j1 = b.j0 + hi; } else { sb.k0 = b.k0 + lo; sb.k1 = b.k0 + hi; }
  const t = performance.now();
  crumbleThin(f, sb, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
  times.push((performance.now() - t).toFixed(1));
}
console.log(`kruszenie: ${slices} warstw (${dims.join("×")}): ${times.join(" ")} ms`);
const dd = [b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, b.k1 - b.k0 + 1];
const ax = dd[0]! >= dd[1]! && dd[0]! >= dd[2]! ? 0 : dd[1]! >= dd[2]! ? 1 : 2;
const ns = Math.max(1, Math.min(dd[ax]!, Math.ceil((dd[0]! * dd[1]! * dd[2]!) / 5000)));
const dt: string[] = [];
let count = 0;
for (let s = 0; s < ns; s++) {
  const lo = Math.floor((dd[ax]! * s) / ns), hi = Math.floor((dd[ax]! * (s + 1)) / ns) - 1;
  const sb = { ...b };
  if (ax === 0) { sb.i0 = b.i0 + lo; sb.i1 = b.i0 + hi; } else if (ax === 1) { sb.j0 = b.j0 + lo; sb.j1 = b.j0 + hi; } else { sb.k0 = b.k0 + lo; sb.k1 = b.k0 + hi; }
  const t = performance.now();
  count += detachFloating(f, sb, mats).length;
  dt.push((performance.now() - t).toFixed(1));
}
console.log(`odrywanie: ${ns} warstw: ${dt.join(" ")} ms, wyników ${count}`);
