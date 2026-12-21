// Seria wybuchów PG-7 w domek (WYBUCHY) z pełnym odrywaniem; potem: co wisi w polu bez połączenia z gruntem.
import * as THREE from "three";
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded, detachPoints, hangingComponents } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";
import { scanSections } from "../src/world/structure";
import { FragmentSystem } from "../src/render/fragments";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
const { ix, iz } = HOUSE_ORIGIN();
const shots: Array<[number, number]> = [[60, 1.3], [100, 1.3], [80, 2.0], [60, 0.8], [118, 1.3], [90, 1.0]];
for (const [di, y] of shots) {
  const X = (ix + di) * CELL, Z = iz * CELL - CELL;
  const job = new BlastJob(f, mats, X, y, Z, wh.blastEnergyJ);
  while (!job.done) job.step(Infinity);
  const res = job.result();
  let around = res.bounds!;
  const cr = crumbleThin(f, res.removedBounds ?? around, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
  if (cr) around = { i0: Math.min(around.i0, cr.bounds.i0), j0: Math.min(around.j0, cr.bounds.j0), k0: Math.min(around.k0, cr.bounds.k0), i1: Math.max(around.i1, cr.bounds.i1), j1: Math.max(around.j1, cr.bounds.j1), k1: Math.max(around.k1, cr.bounds.k1) };
  const det = detachFloating(f, around, mats);
  const ov = detachOverloaded(f, res.bounds!, mats);
  for (const r of [...det, ...ov]) if (r.kind === "fragment") sys.add(r.fragment);
  for (let q = 0; q < 120; q++) sys.update(1 / 60);
  console.log(`strzał x+${di} y${y}: zniszczone ${res.destroyed}, oderwane ${det.length}, przeciążenia ${ov.length}`);
  const hang = hangingComponents(f, res.bounds!);
  console.log(`  wiszące w polu: ${hang.length}`, hang.slice(0, 6).map((h) => `${h.points}p/silnych ${h.strongPoints}`).join("; "));
}
const all = hangingComponents(f, { i0: ix - 5, j0: 0, k0: iz - 30, i1: ix + 150, j1: 140, k1: iz + 80 }, 0);
console.log(`razem w domku: ${all.length} wiszących; punkty: ${all.reduce((s, h) => s + h.points, 0)}; z silnymi punktami: ${all.filter((h) => h.strongPoints > 0).length}`);
console.log(all.sort((a, b) => b.points - a.points).slice(0, 12).map((h) => `  ${h.points}p silnych ${h.strongPoints} @ (${h.center.x.toFixed(2)}, ${h.center.y.toFixed(2)}, ${h.center.z.toFixed(2)})`).join("\n"));
for (let q = 0; q < 15 * 60; q++) sys.update(1 / 60);
console.log(`po 15 s: ciał ${(sys as unknown as { bodies: unknown[] }).bodies.length}`);
const fin = hangingComponents(f, { i0: ix - 5, j0: 0, k0: iz - 30, i1: ix + 150, j1: 140, k1: iz + 80 }, 0);
console.log(`PO WTOPIENIU: wiszące w polu ${fin.length}, punkty ${fin.reduce((s, h) => s + h.points, 0)}`);
console.log(fin.sort((a, b) => b.points - a.points).slice(0, 12).map((h) => `  ${h.points}p silnych ${h.strongPoints} @ (${h.center.x.toFixed(2)}, ${h.center.y.toFixed(2)}, ${h.center.z.toFixed(2)})`).join("\n"));
const whole = { i0: ix - 5, j0: 0, k0: iz - 30, i1: ix + 150, j1: 140, k1: iz + 80 };
let t0 = performance.now();
const again = detachFloating(f, whole, mats);
console.log(`ponowne detachFloating na całym domku: ${again.length} oderwanych (${(performance.now() - t0).toFixed(0)} ms)`);
t0 = performance.now();
const again2 = detachOverloaded(f, whole, mats);
console.log(`detachOverloaded na całym domku: ${again2.length} (${(performance.now() - t0).toFixed(0)} ms)`);
// Ile materiału jest w składowych o małym „przekroju”: erozja 1 komórki 6-sąsiedztwa, potem spójność z gruntem.

// Rozkład „zapasu” przekrojów: ile kawałków ma ratio (naprężenie/wytrzymałość) w przedziałach; 1 = granica odpadnięcia.
const secs = scanSections(f, whole, mats, 0.05, 12);
const buckets = [0.05, 0.2, 0.4, 0.6, 0.8, 1];
const hist = buckets.map((lo, i) => secs.filter((x) => x.neck.ratio >= lo && x.neck.ratio < (buckets[i + 1] ?? 1e9)).length);
console.log("ratio przekrojów (0.05–0.2, 0.2–0.4, 0.4–0.6, 0.6–0.8, 0.8–1, ≥1):", hist.join(", "));
console.log(secs.sort((a, b) => b.neck.ratio - a.neck.ratio).slice(0, 8).map((x) => `  ratio ${x.neck.ratio.toFixed(2)} masa ${x.mass.toFixed(1)} kg pól.przekr ${(x.neck.area * 1e4).toFixed(0)} cm² mat ${x.neck.materialIdx}`).join("\n"));

const hv = hangingComponents(f, whole, 0);
for (const h of hv) detachPoints(f, h.nodes, mats);
console.log(`audyt: wycięto ${hv.length} wiszących składowych; po wycięciu zostało ${hangingComponents(f, whole, 0).length}`);
