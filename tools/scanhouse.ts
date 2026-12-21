// Skan nośności nietkniętego domku (stoisko WYBUCHY): musi stać bez przeciążeń.
import { materialMap } from "../src/core";
import { scanSections } from "../src/world/structure";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const b = { i0: ix - 8, j0: 0, k0: iz - 10, i1: ix + 170, j1: 150, k1: iz + 110 };
const t0 = performance.now();
const secs = scanSections(f, b, mats, 1e-6, 1, 0).sort((a, c) => c.neck.ratio - a.neck.ratio);
console.log(`${(performance.now() - t0).toFixed(0)} ms, sekcji ${secs.length}`);
for (const s of secs.slice(0, 6)) console.log(`${(s.neck.ratio * 100).toFixed(1)}% ${s.neck.load?.mode} ${s.mass.toFixed(0)} kg @ ${(s.neck.center.x).toFixed(2)},${s.neck.center.y.toFixed(2)},${s.neck.center.z.toFixed(2)} mat ${s.neck.materialIdx}`);
void CELL;
