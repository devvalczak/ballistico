// Stoiska nośności: pełne `detachOverloaded` (kto odpada/pęka). Użycie: tsx tools/loadstands-detach.ts
import { materialMap } from "../src/core";
import { CELL, buildRangeLab, loadStandSeeds } from "../src/world/scene";
import { detachOverloaded } from "../src/world/detach";
const mats = materialMap(); const f = buildRangeLab();
for (const st of loadStandSeeds()) for (const [q, w] of st.windows.entries()) {
  const t0 = performance.now();
  const r = detachOverloaded(f, w, mats);
  console.log(st.id, q, `${(performance.now() - t0).toFixed(0)} ms`, r.map((x) => x.kind + (x.kind === "fragment" ? `(${x.neck?.ratio?.toFixed(2)})` : "")).join(" "));
}
