// Pomiar kosztu świata: npm run bench
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { applyTrace } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { buildRangeLab } from "../src/world/scene";
import { CHUNK, meshChunk } from "../src/world/surfaceNets";

let t = performance.now();
const f = buildRangeLab();
console.log(`siatka ${f.nx}x${f.ny}x${f.nz} (${(f.nx * f.ny * f.nz / 1e6).toFixed(1)} M punktów, ${((f.density.byteLength + f.material.byteLength) / 1e6).toFixed(0)} MB), budowa ${(performance.now() - t).toFixed(0)} ms`);

const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK);
t = performance.now();
let tris = 0, nonEmpty = 0;
for (let cz = 0; cz < ncz; cz++) for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < ncx; cx++) {
  const m = meshChunk(f, cx, cy, cz);
  if (m) { tris += m.indices.length / 3; nonEmpty++; }
}
console.log(`pełne meshowanie: ${(performance.now() - t).toFixed(0)} ms, ${nonEmpty}/${ncx * ncy * ncz} chunków, ${tris.toLocaleString()} trójkątów`);

const world = new FieldWorld(f), mats = materialMap();
for (const [ammoId, x] of [["556_fmj", 1.6], ["556_fmj", 4.1], ["762_ap", 6.6], ["762_ap", 9.1], ["556_fmj", 11.6], ["556_fmj", 14.1]] as const) {
  const ammo = getAmmo(ammoId);
  const b = createBullet(ammo, v3(x, 1.7, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs);
  t = performance.now();
  const trace = simulateShot(world, ammo, b, { rng: createRng(7), materials: mats, maxTime: 0.5 });
  const sim = performance.now() - t;
  t = performance.now();
  const bounds = applyTrace(f, trace.events, mats)!;
  const carve = performance.now() - t;
  t = performance.now();
  const touched = new Set<string>();
  const lo = (p: number) => Math.max(0, Math.ceil((p - CHUNK) / CHUNK)), hi = (p: number, n: number) => Math.min(n - 1, Math.floor((p + 1) / CHUNK));
  let rebuilt = 0;
  for (let cz = lo(bounds.k0); cz <= hi(bounds.k1, ncz); cz++) for (let cy = lo(bounds.j0); cy <= hi(bounds.j1, ncy); cy++) for (let cx = lo(bounds.i0); cx <= hi(bounds.i1, ncx); cx++) { meshChunk(f, cx, cy, cz); rebuilt++; touched.add(`${cx},${cy},${cz}`); }
  const mesh = performance.now() - t;
  const ev = trace.events.filter((e) => e.kind === "impact").map((e) => e.kind === "impact" ? `${e.hit.materialId}:${e.result.outcome}` : "").join(" ");
  console.log(`${ammoId} -> ${ev || "chybiony"} | symulacja ${sim.toFixed(1)} ms, wygryzanie ${carve.toFixed(1)} ms, meshowanie ${rebuilt} chunków ${mesh.toFixed(1)} ms`);
}
