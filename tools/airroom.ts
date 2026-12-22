// Pomieszczenie z kruchą ścianą frontową: ciśnienie wewnątrz i obciążenie dachu/tylnej ściany. Użycie: tsx tools/airroom.ts [kgTNT] [odległość]
import { TNT_J_PER_KG, airOverpressurePa, materialMap } from "../src/core";
import { AirPanelJob } from "../src/world/airload";
import { DensityField } from "../src/world/field";
const mats = materialMap(); const CELL = 0.025; const n = (m: number) => Math.round(m / CELL);
const kg = Number(process.argv[2] ?? 20), d = Number(process.argv[3] ?? 6);
const f = new DensityField(n(8), n(4), n(14), CELL);
f.fillBox(0, 0, 0, n(8), n(0.2), n(14), "soil");
f.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.4), "concrete");       // front
const win = process.env.WINDOW ? Number(process.env.WINDOW) : 0;           // okno (szkło w polu) o boku w m, zbijane falą
if (win > 0) f.fillPane(n(4 - win / 2), n(1), n(6), n(4 + win / 2), n(1) + n(win), n(6.4), "glass");
f.fillBox(n(2.5), n(0.2), n(9), n(5.5), n(2.7), n(9.4), "concrete");        // tył
f.fillBox(n(2.5), n(0.2), n(6), n(2.8), n(2.7), n(9.4), "concrete");       // boki
f.fillBox(n(5.2), n(0.2), n(6), n(5.5), n(2.7), n(9.4), "concrete");
f.fillBox(n(2.5), n(2.7), n(6), n(5.5), n(2.7) + n(Number(process.env.ROOF ?? 0.1)), n(9.4), process.argv[4] ?? "wood");  // dach
const c = { x: 4, y: 1, z: 6 - d };


const job = new AirPanelJob(f, mats, c, kg * TNT_J_PER_KG, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500, openings: win > 0 ? [{ center: { x: 4, y: 1 + win / 2, z: 6.07 }, areaM2: win * win, pressurePa: 2 * airOverpressurePa(kg * TNT_J_PER_KG, d), distance: d }] : [] });
while (!job.done) job.step(1000);
console.log(`${kg} kg @ ${d} m: pęka ${job.hits.length}`);
for (const h of job.hits) console.log(` [${h.mode}] oś ${h.axis} ${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm ${h.spanM.toFixed(1)} m: eq ${(h.equivalentPa / 1000).toFixed(1)} kPa vs ${(h.failPa / 1000).toFixed(1)}`);
for (const r of job.rooms) console.log(` pomieszczenie ${r.volumeM3.toFixed(1)} m³, otworów ${r.openings}, wewn. ${(r.peakPa / 1000).toFixed(1)} kPa`);
if (process.env.CONTACTS) {
  for (const cd of (job as unknown as { cands: Array<{ axis: number; materialId: string; thick: number; area: number; massKg: number; contact: () => { tensionPlus: number; tensionMinus: number; shearN: number; blockPlus: boolean; blockMinus: boolean; slipM: number; overlap: unknown[]; kinds: string[] } }> }).cands) {
    const ct = cd.contact();
    console.log(`  kontakt oś ${cd.axis} ${cd.materialId} ${(cd.thick * 100).toFixed(0)} cm, pole ${cd.area.toFixed(1)} m², masa ${cd.massKg.toFixed(0)} kg: T+ ${(ct.tensionPlus / 1000).toFixed(1)} kN, T- ${(ct.tensionMinus / 1000).toFixed(1)} kN, ścinanie ${(ct.shearN / 1000).toFixed(1)} kN, blok ${ct.blockPlus ? "+" : ""}${ct.blockMinus ? "-" : ""}, zakładka ${ct.overlap.length} kol., poślizg ${(ct.slipM * 1000).toFixed(1)} mm, ${ct.kinds.join("; ")}`);
  }
}
