// Głowice RPG-7 w ścianę domu na ulicy (cegła z tynkiem, 20 cm): krater, uszkodzenia, nadciśnienie w powietrzu, odłamki obudowy (liczba trafień i zniszczenie).
import { AMMO, airOverpressurePa, blastDirections, createBullet, createRng, fragmentAmmo, getWarhead, materialMap, simulateShot } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { applyImpact } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { buildStreet } from "../src/world/street";

const mats = materialMap();
const hit = { x: 2.6, y: 1.0, z: 4.4 }; // lico frontowej ściany pierwszego domu
for (const id of (process.argv[2] ?? "pg7,og7v,tbg7v").split(",")) {
  const wh = { ...getWarhead(id) };
  if (process.env.OVR) { const [r, o, e] = process.env.OVR.split(",").map(Number); wh.sourceRadiusM = r; wh.cloudOffsetM = o; if (e) wh.blastEnergyJ = e; }
  const f = buildStreet();
  const world = new FieldWorld(f);
  const t0 = performance.now();
  let c = { x: hit.x, y: hit.y, z: hit.z + f.cell };
  if (wh.cloudOffsetM) { const free = world.raycast({ x: hit.x, y: hit.y, z: hit.z + 0.02 }, { x: 0, y: 0, z: 1 }, wh.cloudOffsetM + 0.2); c = { x: hit.x, y: hit.y, z: hit.z + Math.max(f.cell, Math.min(wh.cloudOffsetM, (free ? free.distance : wh.cloudOffsetM + 0.2) - 0.2)) }; }
  // odłamki najpierw (jak w grze: lecą ze środka wybuchu, przed kraterem)
  const fa = fragmentAmmo(wh);
  let fragHits = 0, fragPen = 0, fragStop = 0, fragMiss = 0, flying = 0;
  if (fa) {
    const dirs = blastDirections(wh.fragments!.count);
    for (let k = 0; k < dirs.length / 3; k++) {
      const d = { x: dirs[k * 3]!, y: dirs[k * 3 + 1]!, z: dirs[k * 3 + 2]! };
      if (d.z < 0) continue;
      flying++;
      const tr = simulateShot(world, fa, createBullet(fa, c, d, fa.muzzleVelocityMs), { rng: createRng(k + 1), materials: mats, maxTime: 0.15, maxEvents: 6 });
      let any = false;
      for (const e of tr.events) if (e.kind === "impact") { any = true; fragHits++; if (e.result.outcome === "penetrate") fragPen++; else if (e.result.outcome === "stop") fragStop++; applyImpact(f, e, mats); }
      if (!any) fragMiss++;
    }
  }
  const tf = performance.now() - t0;
  const job = new BlastJob(f, mats, c.x, c.y, c.z, wh.blastEnergyJ, undefined, undefined, wh.sourceRadiusM ?? 0);
  while (!job.done) job.step(Infinity);
  const r = job.result();
  console.log(`${wh.name}: E=${(wh.blastEnergyJ / 1e6).toFixed(2)} MJ, środek ${c.z.toFixed(2)} m (lico 4,40)`);
  console.log(`   krater: usunięto ${r.destroyed} węzłów (${(r.destroyed * f.cell ** 3 * 1000).toFixed(0)} l), uszkodzono ${r.damaged}, pył od fali ${r.pulverized}; energia promieni ${(job.rayUsedJ / (wh.blastEnergyJ * 0.7) * 100).toFixed(0)}% puli; czas ${(performance.now() - t0 - tf).toFixed(0)} ms`);
  if (fa) console.log(`   odłamki: lecących ${flying}, trafień ${fragHits} (przebiło ${fragPen}, zatrzymało ${fragStop}), bez trafienia ${fragMiss}; ${tf.toFixed(0)} ms`);
  console.log(`   nadciśnienie w powietrzu: ${[3, 5, 10, 20].map((m) => `${m} m ${(airOverpressurePa(wh.blastEnergyJ * (wh.airBlastFraction ?? 1), m) / 1000).toFixed(1)} kPa`).join(", ")}`);
}
void AMMO;
