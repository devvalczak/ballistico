// Audyt wiszących brył na froncie fali (co 60 ms, jak w main.ts): koszt jednego audytu i kiedy odpadają kolejne bryły.
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { detachPoints, hangingComponents } from "../src/world/detach";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const job = new BlastJob(f, mats, (ix + 60) * CELL, 1.3, iz * CELL - CELL, wh.blastEnergyJ);
let pending: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number } | null = null;
let steps = 0, simMs = 0, nextAudit = 0, total = 0, cut = 0, worst = 0;
const log: string[] = [];
while (!job.done) {
  const t0 = performance.now();
  const b = job.step(3);
  simMs += 3; steps++;
  if (job.lastRemoved) { const l = job.lastRemoved; pending = pending ? { i0: Math.min(pending.i0, l.i0), j0: Math.min(pending.j0, l.j0), k0: Math.min(pending.k0, l.k0), i1: Math.max(pending.i1, l.i1), j1: Math.max(pending.j1, l.j1), k1: Math.max(pending.k1, l.k1) } : { ...l }; }
  if (pending && simMs >= nextAudit) {
    const ta = performance.now();
    const hang = hangingComponents(f, pending, 6);
    for (const h of hang) { detachPoints(f, h.nodes, mats); cut += h.points; }
    const dt = performance.now() - ta;
    worst = Math.max(worst, dt); total += dt;
    if (hang.length) log.push(`  t≈${simMs} ms: ${hang.length} brył (${hang.reduce((s, h) => s + h.points, 0)} węzłów), audyt ${dt.toFixed(1)} ms`);
    pending = null; nextAudit = simMs + 60;
  }
  void b; void t0;
}
console.log(`kroków ${steps} (≈${simMs} ms symulowanych kroków po 3 ms), audyty razem ${total.toFixed(0)} ms, najdłuższy ${worst.toFixed(1)} ms, wycięto ${cut} węzłów`);
console.log(log.join("\n") || "  (brak wiszących brył w trakcie)");
