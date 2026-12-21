// Ulica: czas budowy, pamięć i stabilność statyczna (czy cokolwiek odpada albo jest przeciążone bez trafienia).
import { materialMap } from "../src/core";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { buildStreet } from "../src/world/street";
import { meshChunk, CHUNK } from "../src/world/surfaceNets";

const mats = materialMap();
const t0 = performance.now();
const f = buildStreet();
console.log(`pole ${f.nx}×${f.ny}×${f.nz} = ${((f.nx * f.ny * f.nz) / 1e6).toFixed(1)} mln, budowa ${(performance.now() - t0).toFixed(0)} ms, RSS ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
const slices: Array<[string, number, number]> = [["domy i podwórka", 1, 330], ["ulica", 330, f.nz - 1]];
for (const [name, k0, k1] of slices) {
  const b = { i0: 1, j0: 1, k0, i1: f.nx - 1, j1: f.ny - 1, k1 };
  const t = performance.now();
  const fl = detachFloating(f, b, mats);
  const ov = detachOverloaded(f, b, mats);
  console.log(name.padEnd(16), `odpada: ${fl.length}`, `przeciążone: ${ov.length}`, ov.map((r) => (r.kind === "fragment" ? `${(r.fragment.mass).toFixed(0)}kg${r.neck ? "/zawias " + r.neck.ratio.toFixed(2) : "/SPADA"}` : r.kind)).join(", "), `${(performance.now() - t).toFixed(0)} ms`);
}
let tris = 0;
const t1 = performance.now();
for (let cz = 0; cz * CHUNK < f.nz; cz++) for (let cy = 0; cy * CHUNK < f.ny; cy++) for (let cx = 0; cx * CHUNK < f.nx; cx++) { const m = meshChunk(f, cx, cy, cz, { mergeFlat: true }); if (m) tris += (m.indices.length + m.glassIndices.length) / 3; }
console.log(`siatka: ${(tris / 1e6).toFixed(2)} mln trójkątów, ${(performance.now() - t1).toFixed(0)} ms`);
