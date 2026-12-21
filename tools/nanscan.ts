import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { CHUNK, meshChunk } from "../src/world/surfaceNets";
import { buildRangeLab, extraX } from "../src/world/scene";
const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const scan = (label: string, merge: boolean): void => {
  let bad = 0, tot = 0, badDens = 0;
  for (let q = 0; q < f.density.length; q++) if (!Number.isFinite(f.density[q]!)) badDens++;
  for (let cz = 0; cz < Math.ceil(f.nz / CHUNK); cz++) for (let cy = 0; cy < Math.ceil(f.ny / CHUNK); cy++) for (let cx = 0; cx < Math.ceil(f.nx / CHUNK); cx++) {
    const m = meshChunk(f, cx, cy, cz, { mergeFlat: merge });
    if (!m) continue;
    tot++;
    for (const a of [m.positions, m.normals]) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) { bad++; console.log(label, "NaN w chunku", cx, cy, cz, a === m.positions ? "pozycje" : "normalne"); break; }
  }
  console.log(label, "chunków", tot, "z NaN", bad, "węzłów NaN w gęstości", badDens);
};
const shots: Array<[number, number, number]> = [[31.85, 2.57, 2.89], [29.04, 0.52, 2.89], [6.98, 1.34, 3.49], [extraX(1) + 1, 1.2, 3.5]];
for (const [x, y, z] of shots) { const job = new BlastJob(f, mats, x, y, z, wh.blastEnergyJ); while (!job.done) job.step(Infinity); }
scan("po 4 wybuchach, scalone", true);
scan("po 4 wybuchach, bez scalania", false);
