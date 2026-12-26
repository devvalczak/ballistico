// Budynek doliny pod ostrzałem bez gry: npx tsx tools/valleysim.ts <rodzaj> "x,y,z;..." [energia MJ] [udział fali] [sekundy]
// Punkty w układzie domu (x wzdłuż frontu od 0, y od podłogi, z od tyłu 0). Drukuje, ile materiału zostało, co odpadło, czas pracy i ekstrema.
import { materialMap } from "../src/core";
import { setExtremeSink } from "../src/core/extremes";
import { ISO_D, materialIdFromIndex, type DensityField } from "../src/world/field";
import { HOUSES, siteBox } from "../src/world/valleyhouses";
import { SiteHost } from "../src/render/sitehost";

const kind = process.argv[2] ?? "brick", pts = (process.argv[3] ?? "2,1.2,8.6").split(";").map((s) => s.split(",").map(Number) as [number, number, number]);
const E = Number(process.argv[4] ?? 28.7) * 1e6, air = Number(process.argv[5] ?? 0.33), secs = Number(process.argv[6] ?? 5);
const mats = materialMap(), host = new SiteHost(mats, process.env.EXACT !== "1"), box = siteBox(kind, 1.5), ext = new Map<string, number>();
setExtremeSink((e) => { ext.set(e.name, (ext.get(e.name) ?? 0) + 1); if (process.env.EXT && ext.get(e.name)! <= 2) console.log("   !", e.name, +e.value.toPrecision(3), JSON.stringify(e.detail).slice(0, 700)); });
host.handle({ t: "open", id: 1, kind, under: 1.5, ground: { x0: -50, z0: -50, w: 2, d: 2, step: 200, h: new Float32Array(4).fill(1.4) } });
const site = host.sites.get(1)!, f = site.f;
/** Masa konstrukcji w polu powyżej wysokości y (m nad podłogą). */
const tons = (g: DensityField, y = -9): number => { let kg = 0; for (let k = 0; k < g.nz; k++) for (let j = Math.max(0, Math.round((y + 1.5) / g.cell)); j < g.ny; j++) for (let i = 0; i < g.nx; i++) { const n = g.idx(i, j, k); if (g.dens[n]! < ISO_D) continue; const id = materialIdFromIndex(g.material[n]!); if (id !== "soil") kg += mats.get(id)!.densityKgM3 * g.cell ** 3; } return kg / 1000; };
const all0 = tons(f), top0 = tons(f, 0);
console.log(`${HOUSES[kind]!.name}: ${all0.toFixed(1)} t (nad podłogą ${top0.toFixed(1)} t), pole ${(f.dens.length / 1e6).toFixed(1)} mln węzłów`);
for (const p of pts) {
  host.handle({ t: "blast", id: 1, c: { x: p[0] + box.ox, y: p[1] + box.oy, z: p[2] + box.oz }, energyJ: E, airJ: E * air, sourceRadiusM: 0 });
  let worst = 0, meshes = 0, doneAt = -1;
  const t0 = performance.now();
  for (let k = 0; k < secs * 60; k++) {
    const r = host.handle({ t: "step", dt: 1 / 60 })!;
    worst = Math.max(worst, r.stepMs);
    for (const e of r.sites[0]!.events) { if (e.t === "report") console.log("  raport", JSON.stringify(e, (_, v) => (typeof v === "number" ? +v.toPrecision(4) : v))); if (e.t === "chunk") meshes++; }
    if (doneAt < 0 && k > 3 && !r.sites[0]!.busy) doneAt = k / 60;
    if (k % 60 === 59) console.log(`  ${(k + 1) / 60} s (zegar ${((performance.now() - t0) / 1000).toFixed(1)} s): ciał ${site.sys.count}, zostało ${tons(f, 0).toFixed(1)} t, najgorszy krok wątku ${worst.toFixed(0)} ms, siatek ${meshes}${doneAt >= 0 ? `, następstwa skończone po ${doneAt.toFixed(1)} s` : ""}`), (worst = 0);
  }
}
console.log(ext.size ? "ekstrema: " + [...ext].map(([k, v]) => `${k} ×${v}`).join("; ") : "ekstrema: brak");
