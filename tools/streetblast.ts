// Wybuch RPG-7 w narożnik domu na ulicy (jak w logu „lewitujące”): następstwa jak w grze i audyt wiszącej materii.
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded, hangingComponents } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { buildStreet } from "../src/world/street";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildStreet();
const [x, y, z] = (process.argv[2] ?? "5.44,0.89,4.39").split(",").map(Number) as [number, number, number];
const job = new BlastJob(f, mats, x, y, z, wh.blastEnergyJ);
while (!job.done) job.step(Infinity);
const res = job.result();
console.log("usunięto", res.destroyed, "granice", JSON.stringify(res.removedBounds));
const b = res.removedBounds!;
const crumble = (mi: number) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; };
let around = b;
const cr = crumbleThin(f, b, 3, undefined, crumble);
if (cr) around = { i0: Math.min(b.i0, cr.bounds.i0), j0: Math.min(b.j0, cr.bounds.j0), k0: Math.min(b.k0, cr.bounds.k0), i1: Math.max(b.i1, cr.bounds.i1), j1: Math.max(b.j1, cr.bounds.j1), k1: Math.max(b.k1, cr.bounds.k1) };
const fl = detachFloating(f, around, mats);
console.log("odrywanie:", fl.map((r) => (r.kind === "fragment" ? `${r.fragment.mass.toFixed(0)}kg${r.neck ? "/zawias" : ""}` : r.kind)).join(", "));
const ov = detachOverloaded(f, res.bounds!, mats);
console.log("przeciążenia:", ov.length);
const h = hangingComponents(f, res.bounds!, 6);
console.log("wiszące:", h.length, h.reduce((a, c) => a + c.points, 0), "węzłów");
for (const c of h.slice(0, 8)) console.log("  ", c.points, "strong", (c as any).strongPoints, JSON.stringify((c as any).center), JSON.stringify((c as any).materials ?? ""));
