/** Pamięć i czas budowy pola map oraz kopii dla workera fizyki: `npx tsx tools/fieldmem.ts [baza...]`. */
import type { MapFile } from "../src/world/mapedit";
import { BASE_LIST, buildMapField } from "../src/world/maps";
import { fieldFromSnapshot, snapshotField } from "../src/world/scanjob";

const want = process.argv.slice(2);
for (const b of BASE_LIST) {
  if (want.length && !want.includes(b.id)) continue;
  const t0 = performance.now(), f = buildMapField({ format: "ballistic-map", version: 1, name: "", base: b.id, ops: [] } as MapFile), t1 = performance.now();
  const s = snapshotField(f), t2 = performance.now();
  fieldFromSnapshot(s);
  const t3 = performance.now(), n = f.nx * f.ny * f.nz;
  const mb = (process.memoryUsage().arrayBuffers / 1e6).toFixed(0);
  console.log(`${b.id}: ${f.nx}×${f.ny}×${f.nz} = ${(n / 1e6).toFixed(1)} M węzłów, słoje ${((f.grain.pageCount * 65536) / 1e6).toFixed(0)} MB, budowa ${(t1 - t0).toFixed(0)} ms, migawka ${(t2 - t1).toFixed(0)} ms, odtworzenie ${(t3 - t2).toFixed(0)} ms, bufory procesu ${mb} MB`);
}
