// Koszt wybuchu po klatkach (przyrostowo, jak w grze): kroki frontu, potem kruszenie, szukanie oderwanych.
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const slot = Number(process.argv[2] ?? 4);
const budget = Number(process.argv[3] ?? 3);
const f = buildRangeLab();
const house = process.argv[4] === "house";
const { ix, iz } = HOUSE_ORIGIN();
const job = house ? new BlastJob(f, mats, (ix + 60) * f.cell, 1.3, iz * f.cell - f.cell, wh.blastEnergyJ) : new BlastJob(f, mats, 0.6 + slot * 2.5 + 1.0, 1.4, 3.5 - f.cell, wh.blastEnergyJ);
const frames: string[] = [];
let n = 0, worst = 0, total = 0;
while (!job.done) {
  const t0 = performance.now();
  const b = job.step(budget);
  const ms = performance.now() - t0;
  worst = Math.max(worst, ms); total += ms; n++;
  frames.push(`${ms.toFixed(1)}${b ? "" : "·"}`);
}
console.log(`front: ${n} klatek, razem ${total.toFixed(0)} ms, najgorsza ${worst.toFixed(1)} ms`);
console.log(`  ${frames.join(" ")}`);
const res = job.result();
const b = res.removedBounds!;
console.log(`granice: wszystkie ${JSON.stringify(res.bounds)}\n        usunięte ${JSON.stringify(b)}`);
const t1 = performance.now();
const crumbled = crumbleThin(f, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
console.log(`etap kruszenie: ${(performance.now() - t1).toFixed(1)} ms`);
const around = crumbled ? { i0: Math.min(b.i0, crumbled.bounds.i0), j0: Math.min(b.j0, crumbled.bounds.j0), k0: Math.min(b.k0, crumbled.bounds.k0), i1: Math.max(b.i1, crumbled.bounds.i1), j1: Math.max(b.j1, crumbled.bounds.j1), k1: Math.max(b.k1, crumbled.bounds.k1) } : b;
const t2 = performance.now();
const det = detachFloating(f, around, mats);
console.log(`etap odrywanie: ${(performance.now() - t2).toFixed(1)} ms, wyników ${det.length}`);
// Analiza przeciążeń strefy spękań (jak po wybuchu w grze: promień R komórek wokół trafienia, w obrębie granic uszkodzeń).
import { detachOverloaded } from "../src/world/detach";
const hi = Math.round(((ix + 60) * f.cell) / f.cell), hj = Math.round(1.3 / f.cell), hk = Math.round((iz * f.cell - f.cell) / f.cell);
const all = res.bounds!;
for (const R of (process.argv[5] ?? "10,14,18,24").split(",").map(Number)) {
  const g = buildRangeLab();
  // świeże pole z tym samym wybuchem, żeby każdy pomiar zaczynał od tego samego stanu
  const j2 = new BlastJob(g, mats, (ix + 60) * g.cell, 1.3, iz * g.cell - g.cell, wh.blastEnergyJ);
  while (!j2.done) j2.step(Infinity);
  const win = { i0: Math.max(all.i0, hi - R), j0: Math.max(all.j0, hj - R), k0: Math.max(all.k0, hk - R), i1: Math.min(all.i1, hi + R), j1: Math.min(all.j1, hj + R), k1: Math.min(all.k1, hk + R) };
  const t3 = performance.now();
  const ov = detachOverloaded(g, win, mats);
  console.log(`przeciążenia R=${R} (okno ${win.i1 - win.i0 + 1}×${win.j1 - win.j0 + 1}×${win.k1 - win.k0 + 1}): ${(performance.now() - t3).toFixed(1)} ms, wyników ${ov.length}`);
}
