// Symulacja upadku paneli: detonacja przed frontem domku, każdy pęknięty panel wycinamy jak w grze (detachPoints) i raportujemy masę i czas.
import { materialMap, TNT_J_PER_KG } from "../src/core";
import { AirPanelJob } from "../src/world/airload";
import { detachPoints } from "../src/world/detach";
import { ISO, ISO_D } from "../src/world/field";
import { CELL, HOUSE, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const kg = Number(process.argv[2] ?? 3), d = Number(process.argv[3] ?? 6);
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const c = { x: (ix + HOUSE.w / 2) * CELL, y: 1.0, z: iz * CELL - d };
const E = kg * TNT_J_PER_KG;
const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }));
while (!job.done) job.step(1000);
for (const h of job.hits) {
  const alive = (h.nodes() ?? new Int32Array(0)).filter((q) => f.dens[q]! >= ISO_D);
  const t0 = performance.now();
  const r = detachPoints(f, alive, mats);
  const ms = performance.now() - t0;
  console.log(`${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm @ ${h.distance.toFixed(1)} m → ${r.kind}${r.kind === "fragment" ? ` ${r.fragment.mass.toFixed(0)} kg` : ` ${r.points} węzłów`}, ${ms.toFixed(0)} ms`);
}
