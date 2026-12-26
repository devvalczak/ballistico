// Upadek paneli po fali: detonacja przed domkiem, panele pęknięte falą wycinamy (detachPoints) i puszczamy jako ciała; mierzymy czas klatek ciał sztywnych
// i ekstrema (prędkości) jak w grze. Użycie: tsx tools/panelsim.ts [kgTNT] [odległość_m] [sekundy]
import * as THREE from "three";
import { setExtremeSink } from "../src/core/extremes";
import { materialMap, TNT_J_PER_KG } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { AirPanelJob } from "../src/world/airload";
import { blastTransmission } from "../src/world/blast";
import { detachFloating, detachPoints, hangingComponents } from "../src/world/detach";
import { ISO, ISO_D } from "../src/world/field";
import { CELL, HOUSE, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const extremes = new Map<string, { n: number; worst: number; detail?: unknown }>();
setExtremeSink((e) => { const r = extremes.get(e.name) ?? { n: 0, worst: 0 }; r.n++; if (Math.abs(e.value) > Math.abs(r.worst) || !Number.isFinite(e.value)) { r.worst = e.value; r.detail = e.detail; } extremes.set(e.name, r); });
const kg = Number(process.argv[2] ?? 6), d = Number(process.argv[3] ?? 5), secs = Number(process.argv[4] ?? 10);
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const c = new THREE.Vector3((ix + HOUSE.w / 2) * CELL, 1.0, iz * CELL - d);
const E = kg * TNT_J_PER_KG;
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }));
while (!job.done) job.step(1000);
console.log(`paneli ${job.panels}, pęka ${job.hits.length}, pomieszczeń ${job.rooms.length}`);
const hang0 = (() => { const R = Math.ceil(30 / CELL); const ci = Math.round(c.x / CELL), ck = Math.round(c.z / CELL); return hangingComponents(f, { i0: Math.max(0, ci - R), j0: 0, k0: Math.max(0, ck - R), i1: Math.min(f.nx - 1, ci + R), j1: f.ny - 1, k1: Math.min(f.nz - 1, ck + R) }, 6); })();
console.log(`wiszące przed: ${hang0.length} składowych, ${hang0.reduce((s2, h) => s2 + h.points, 0)} węzłów`);
const shield = (a: THREE.Vector3, b: THREE.Vector3) => blastTransmission(f, mats, a, b, E);
let nb = 0;
for (const h of job.hits.sort((a, b) => a.distance - b.distance)) {
  const all = h.nodes();
  if (!all) continue;
  const alive = all.filter((q) => f.dens[q]! >= ISO_D);
  if (alive.length < 0.4 * all.length) continue;
  const r = detachPoints(f, alive, mats);
  if (r.kind === "fragment") { sys.addFromBlast(r.fragment, c, E, shield); nb++; }
  // jak w grze: audyt pozostałości wokół wyciętego panelu
  for (const q of detachFloating(f, r.bounds, mats)) if (q.kind === "fragment") { sys.add(q.fragment, new THREE.Vector3()); nb++; }
}
console.log(`ciał ${nb}`);
{
  const R = Math.ceil(30 / CELL);
  const ci = Math.round(c.x / CELL), cj = Math.round(c.y / CELL), ck = Math.round(c.z / CELL);
  const b = { i0: Math.max(0, ci - R), j0: 0, k0: Math.max(0, ck - R), i1: Math.min(f.nx - 1, ci + R), j1: f.ny - 1, k1: Math.min(f.nz - 1, ck + R) };
  const hang = hangingComponents(f, b, 6);
  for (const h of hang.sort((a, c2) => c2.points - a.points).slice(0, 6)) console.log('   skł.', h.points, 'strong', h.strongPoints, 'bounds', JSON.stringify(h.bounds), 'środek', h.center.x.toFixed(2), h.center.y.toFixed(2), h.center.z.toFixed(2));
  console.log(`wiszące po upadku paneli: ${hang.length} składowych, ${hang.reduce((s2, h) => s2 + h.points, 0)} węzłów; największe: ${hang.map((h) => h.points).sort((a, c2) => c2 - a).slice(0, 5).join(", ")}`);
}
const prof = new Map<string, { n: number; ms: number; max: number }>();
for (const name of ["resolveImpact", "remesh", "split", "breakPieces", "finishSplit", "step", "processImpacts", "bendPieces", "crush", "crushTerrain", "buildMesh", "gatherTerrain", "gatherBodies", "stepChains", "checkExtremes", "dissolve", "settle"]) {
  const proto = FragmentSystem.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const orig = proto[name];
  if (!orig) continue;
  proto[name] = function (this: unknown, ...a: unknown[]) { const t = performance.now(); try { return orig.apply(this, a); } finally { const dt = performance.now() - t; const r = prof.get(name) ?? { n: 0, ms: 0, max: 0 }; r.n++; r.ms += dt; r.max = Math.max(r.max, dt); prof.set(name, r); } };
}
const times: number[] = [];
for (let k = 0; k < secs * 60; k++) { const t0 = performance.now(); sys.update(1 / 60); times.push(performance.now() - t0); }
const sorted = [...times].sort((a, b) => b - a);
console.log(`klatki ciał: średnia ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)} ms, p99 ${sorted[Math.floor(times.length * 0.01)]!.toFixed(1)}, max ${sorted[0]!.toFixed(1)} ms; najgorsze 5: ${sorted.slice(0, 5).map((x) => x.toFixed(0)).join(", ")}`);
for (const [k, v] of [...prof].sort((a, b) => b[1].ms - a[1].ms)) console.log(`  ${k}: ${v.n}×, suma ${v.ms.toFixed(0)} ms, max ${v.max.toFixed(0)} ms`);
const info = sys.debugInfo();
console.log(`po ${secs} s: ciał ${info.length} (śpi ${info.filter((b) => b.asleep).length})`);
for (const [k, v] of extremes) console.log(`ekstremum ${k}: ${v.n}×, najgorsze ${typeof v.worst === "number" ? v.worst.toFixed(1) : v.worst}`, JSON.stringify(v.detail).slice(0, 200));
