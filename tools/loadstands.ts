// Stoiska nośności: wynik analizy przekrojów dla każdego stoiska (ratio, tryb, masa, położenie względem narożnika stoiska). Użycie: tsx tools/loadstands.ts
import { materialMap } from "../src/core";
import { CELL, buildRangeLab, loadStandSeeds, standIndex, standOrigin } from "../src/world/scene";
import { scanSections } from "../src/world/structure";
const mats = materialMap(); const n = (m: number) => Math.round(m / CELL);
const f = buildRangeLab();
for (const st of loadStandSeeds()) {
  const { ix, iy, iz } = standOrigin(standIndex(st.id));
  console.log(`== ${st.id}`);
  st.windows.forEach((w, q) => {
    const t0 = performance.now();
    const secs = scanSections(f, w, mats, 1e-3, 1, 0);
    console.log(` okno ${q}: ${secs.length} przekrojów, ${(performance.now() - t0).toFixed(0)} ms`);
    for (const s of secs.sort((a, b) => b.neck.ratio - a.neck.ratio).slice(0, 8)) {
      const l = s.neck.load!;
      console.log(`   ratio ${s.neck.ratio.toFixed(2)} ${l.mode} masa ${s.mass.toFixed(0)} kg  x=${(s.neck.center.x / CELL - ix).toFixed(0)} y=${(s.neck.center.y / CELL - iy).toFixed(0)} z=${(s.neck.center.z / CELL - iz).toFixed(0)}  M=${l.moment.toFixed(0)} N=${l.axial.toFixed(0)} V=${l.shear.toFixed(0)} σ=${(l.sigma / 1e6).toFixed(2)} MPa / ${(l.strength / 1e6).toFixed(2)} MPa  pole ${(s.neck.area * 1e4).toFixed(0)} cm²`);
    }
  });
}
