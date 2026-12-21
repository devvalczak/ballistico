// Ile chunków trzeba przebudować po wybuchu na ścianie EU i ile to trwa: opóźniona przebudowa zostawia na ekranie starą geometrię
// (usunięty materiał „wisi” w powietrzu, dopóki jego chunk nie zostanie zmeshowany).
import * as THREE from "three";
import { getWarhead, materialMap } from "../src/core";
import { ChunkManager } from "../src/render/chunks";
import { BlastJob } from "../src/world/blast";
import { buildRangeLab, CELL } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const cm = new ChunkManager(f, new THREE.MeshBasicMaterial());
cm.markAll();
cm.rebuildDirty();
const euX = 0.6 + 5 * 2.5;
const dxs = (process.argv[2] ?? "1.0,1.3").split(",").map(Number);
const job = new BlastJob(f, mats, euX + dxs[0]!, dxs[1]!, 3.5 - CELL, wh.blastEnergyJ);
let frames = 0;
let union: ReturnType<typeof job.step> = null;
while (!job.done) {
  const b = job.step(3);
  frames++;
  if (b) { if (job.lastRemoved) cm.markBounds(job.lastRemoved); cm.markBounds(b, true); }
}
const r = job.result();
console.log(`front: ${frames} kroków; po froncie czeka ${cm.pending} chunków do przebudowy (w tym ${cm.pending - cm.pendingHigh} tylko ze względu na wygląd)`);
const sz = (b: NonNullable<typeof r.bounds>) => `${b.i1 - b.i0 + 1}×${b.j1 - b.j0 + 1}×${b.k1 - b.k0 + 1}`;
console.log(`granice wszystkie ${sz(r.bounds!)} węzłów, usunięte ${sz(r.removedBounds!)}; uszkodzonych ${r.damaged}, usuniętych ${r.destroyed}`);
const t0 = performance.now();
const st = cm.rebuildDirty();
console.log(`przebudowa wszystkiego: ${st.chunks} chunków, ${(performance.now() - t0).toFixed(0)} ms (${(st.ms / Math.max(1, st.chunks)).toFixed(2)} ms/chunk)`);
void union;
