// Seria trafień RPG w front domku (stoisko WYBUCHY) z pełnym łańcuchem następstw jak w grze:
// wybuch → kruszenie cienkich resztek → odrywanie niepodpartych → analiza przeciążeń (uszkodzenia obniżają wytrzymałość).
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded } from "../src/world/detach";
import { ISO, materialIdFromIndex, materialIndex, ISO_D } from "../src/world/field";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const brick = materialIndex("brick"), mortar = materialIndex("masonry_mortar");
const wallCount = () => { let n = 0; for (let k = iz; k < iz + 8; k++) for (let j = 0; j < f.ny; j++) for (let i = ix; i < ix + 160; i++) { const q = f.idx(i, j, k); if (f.dens[q]! >= ISO_D && (f.material[q] === brick || f.material[q] === mortar)) n++; } return n; };
const damagedCount = () => { let n = 0; if (f.damage) for (let q = 0; q < f.dens.length; q++) if (f.damage.get(q) > 40) n++; return n; };
const shots: Array<[number, number]> = (process.argv[2] ?? "60,1.3;60,1.3;50,1.0;70,1.5;60,1.2").split(";").map((s) => s.split(",").map(Number) as [number, number]);
const front = wallCount();
console.log(`ściana frontowa: ${front} węzłów cegły+zaprawy`);
shots.forEach(([dxCells, y], idx) => {
  const x = (ix + dxCells) * CELL, z = iz * CELL - CELL;
  const t0 = performance.now();
  const job = new BlastJob(f, mats, x, y, z, wh.blastEnergyJ);
  while (!job.done) job.step(Infinity);
  const res = job.result();
  let b = res.bounds;
  let out = `strzał ${idx + 1}: zniszczone ${res.destroyed} (pył od fali ${res.pulverized}), uszkodzone ${res.damaged}, odprysk ${res.spalled}`;
  if (b) {
    const cr = crumbleThin(f, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
    if (cr) b = { i0: Math.min(b.i0, cr.bounds.i0), j0: Math.min(b.j0, cr.bounds.j0), k0: Math.min(b.k0, cr.bounds.k0), i1: Math.max(b.i1, cr.bounds.i1), j1: Math.max(b.j1, cr.bounds.j1), k1: Math.max(b.k1, cr.bounds.k1) };
    const det = detachFloating(f, b, mats);
    const frags = det.filter((r) => r.kind === "fragment").length;
    const dust = det.filter((r) => r.kind === "dust").length;
    // Analiza przeciążeń: okno wokół trafienia (jak queueOverload: 10 komórek), ale w obrębie uszkodzonej okolicy.
    const hi = Math.round(x / CELL), hj = Math.round(y / CELL), hk = Math.round(z / CELL), R = 40;
    const win = { i0: Math.max(b.i0, hi - R), j0: Math.max(b.j0, hj - R), k0: Math.max(b.k0, hk - R), i1: Math.min(b.i1, hi + R), j1: Math.min(b.j1, hj + R), k1: Math.min(b.k1, hk + R) };
    const ov = win.i0 <= win.i1 ? detachOverloaded(f, win, mats) : [];
    const ovFrag = ov.filter((r) => r.kind === "fragment");
    out += `; po kruszeniu odpadło ${frags} brył + ${dust} pyłu; przeciążenia: ${ovFrag.length} brył (${ovFrag.reduce((s, r) => s + (r.kind === "fragment" ? r.fragment.points : 0), 0)} węzłów, maks. ${Math.max(0, ...ovFrag.map((r) => (r.kind === "fragment" ? r.fragment.mass : 0))).toFixed(0)} kg)`;
  }
  console.log(out + ` [${(performance.now() - t0).toFixed(0)} ms]`);
  console.log(`   ściana: ${wallCount()} węzłów (${(100 * wallCount() / front).toFixed(1)}%), uszkodzonych węzłów ${damagedCount()}`);
});
