import { meshChunk, CHUNK } from "../src/world/surfaceNets";
import { buildRangeLab, CELL, HOUSE_ORIGIN } from "../src/world/scene";
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const cs: Array<[number, number, number]> = [[Math.floor((ix + 60) / CHUNK), 1, Math.floor(iz / CHUNK)], [Math.floor((ix + 60) / CHUNK), 2, Math.floor(iz / CHUNK)], [3, 0, 3], [Math.floor((ix + 60) / CHUNK), 1, Math.floor((iz + 40) / CHUNK)]];
for (const [cx, cy, cz] of cs) {
  meshChunk(f, cx, cy, cz);
  const t0 = performance.now(); let n = 0, tri = 0;
  for (let i = 0; i < 20; i++) { const m = meshChunk(f, cx, cy, cz); n++; tri = (m?.indices.length ?? 0) / 3; }
  console.log(`chunk ${cx},${cy},${cz}: ${((performance.now() - t0) / n).toFixed(2)} ms, ${tri} trójkątów`);
}
void CELL;
