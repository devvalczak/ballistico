// Panele ścienne pod falą w powietrzu: ładunek o energii E (J) w odległości d przed frontem domku na stoisku (bez osłonięcia).
// Użycie: tsx tools/airpanels.ts [E_J] [odległość_m ...]
import { materialMap, TNT_J_PER_KG } from "../src/core";
import { AirPanelJob } from "../src/world/airload";
import { CELL, HOUSE, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const E = Number(process.argv[2] ?? 3 * TNT_J_PER_KG);
const dists = process.argv.slice(3).map(Number);
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const front = { x: (ix + HOUSE.w / 2) * CELL, y: 1.0, z: iz * CELL };
for (const d of dists.length ? dists : [4, 6, 8, 12, 16, 24]) {
  const c = { x: front.x, y: front.y, z: front.z - d };
  const t0 = performance.now();
  const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }));
  let worst = 0;
  while (!job.done) { const s0 = performance.now(); job.step(0.001); worst = Math.max(worst, performance.now() - s0); }
  const ms = performance.now() - t0;
  console.log(`d=${d} m (E=${(E / TNT_J_PER_KG).toFixed(1)} kg TNT): paneli ${job.panels}, pęka ${job.hits.length}, ${ms.toFixed(0)} ms, najdłuższy plaster ${worst.toFixed(1)} ms`);
  for (const t of job.trace.filter((x) => x.axis === 1)) console.log(`   [poziomy] ${t.materialId} grub ${(t.thicknessM * 100).toFixed(0)} cm, rozpiętość ${t.spanM.toFixed(1)} m, ${t.areaM2.toFixed(1)} m²: ${(t.equivalentPa / 1000).toFixed(1)} kPa vs próg ${(t.failPa / 1000).toFixed(1)} kPa @ ${t.distance.toFixed(1)} m`);
  for (const h of job.hits.slice(0, 8)) console.log(`   [${h.mode}] ${h.materialId} ${h.axis === 0 ? "x" : "z"} grub ${(h.thicknessM * 100).toFixed(0)} cm, rozpiętość ${h.spanM.toFixed(1)} m, pole ${h.areaM2.toFixed(1)} m², p ${(h.pressurePa / 1000).toFixed(1)} kPa ×DLF ${h.dlf.toFixed(2)} = ${(h.equivalentPa / 1000).toFixed(1)} kPa vs próg ${(h.failPa / 1000).toFixed(1)} kPa, t_d ${(h.durationS * 1000).toFixed(1)} ms, ${h.nodes()?.length} węzłów @ ${h.distance.toFixed(1)} m`);
}
if (process.env.CENTERS) {
  const c = { x: front.x, y: 1.0, z: front.z - (dists[0] ?? 8) };
  const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }));
  while (!job.done) job.step(1000);
  for (const h of job.hits) console.log(`axis ${h.axis} ${h.materialId} grub ${(h.thicknessM * 100).toFixed(0)} cm, ${h.areaM2.toFixed(1)} m² rozp ${h.spanM.toFixed(1)} @ (${h.center.x.toFixed(1)}, ${h.center.y.toFixed(1)}, ${h.center.z.toFixed(1)})`);
}
