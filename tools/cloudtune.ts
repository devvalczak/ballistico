// Krater od głowicy w płycie z materiału (grubość 26 cm): PG-7 vs termobaryczna przy różnych (R, odsunięcie). Użycie: tsx tools/cloudtune.ts [materiał] [E_J]
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";
const mats = materialMap();
const mat = process.argv[2] ?? "brick";
const run = (E: number, R: number, off: number) => {
  const f = new DensityField(200, 140, 160, CELL);
  f.fillBox(1, 1, 80, 199, 139, 80 + 10, mat);
  const job = new BlastJob(f, mats, 2.5, 1.75, 80 * CELL - off, E, undefined, undefined, R);
  while (!job.done) job.step(Infinity);
  const r = job.result();
  return `usunięto ${r.destroyed} (${(r.destroyed * CELL ** 3 * 1000).toFixed(0)} l), uszkodzono ${r.damaged}, pył ${r.pulverized}`;
};
console.log(mat, "PG-7      ", run(getWarhead("pg7").blastEnergyJ, 0, CELL));
for (const [R, off] of [[0.6, 0.4], [0.45, 0.3], [0.35, 0.25], [0.25, 0.2], [0.15, 0.15]] as const) console.log(mat, `TBG R=${R} off=${off}`, run(+(process.argv[3] ?? 12e6), R, off));
