// Kształt otworu po HEAT (PG-7) w murze/betonie: mapa usuniętego materiału w kilku płaszczyznach. Użycie: tsx tools/heatshape.ts [brick|concrete] [grubość m]
import { AMMO, createBullet, createRng, getWarhead, jetAmmo, materialMap, simulateShot } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded } from "../src/world/detach";
import { applyImpact } from "../src/world/damage";
import { DensityField, ISO, ISO_D } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
const mats = materialMap(); const CELL = 0.025; const n = (m: number) => Math.round(m / CELL);
const mat = process.argv[2] ?? "brick", th = Number(process.argv[3] ?? 0.25);
import { buildRangeLab } from "../src/world/scene";
const slab = mat === "concrete" ? 0 : 1;
const f = buildRangeLab();
const X0 = 0.6 + slab * 2.5, ZW = 3.5, th0 = th;
const world = new FieldWorld(f);
const wh = getWarhead("pg7"); const jet = jetAmmo(wh)!;
const o = { x: X0 + 1, y: 1.65, z: ZW - 0.1 };
const rpg = AMMO.find((a) => a.id === "rpg_heat" || a.warhead === "pg7")!;
{
  const rb = createBullet(rpg, { x: X0 + 1, y: 1.65, z: ZW - 3 }, { x: 0, y: 0, z: 1 }, rpg.muzzleVelocityMs);
  const rt = simulateShot(world, rpg, rb, { rng: createRng(1), materials: mats, maxTime: 0.2, maxEvents: 4 });
  for (const e of rt.events) if (e.kind === "impact") { const bb = applyImpact(f, e, mats); console.log("pocisk: ", e.result.outcome, "energia", e.result.energyDeposited.toFixed(0), "J, bounds", JSON.stringify(bb)); break; }
  if (process.env.STAGE === "body") { process.env.STAGE = "blast"; (globalThis as any).ONLYBODY = true; }
}
const b = createBullet(jet, o, { x: 0, y: 0, z: 1 }, jet.muzzleVelocityMs);
const tr = simulateShot(world, jet, b, { rng: createRng(3), materials: mats, maxTime: 0.05, maxEvents: 24 });
for (const e of tr.events) if (e.kind === "impact") applyImpact(f, e, mats);
if ((globalThis as any).ONLYBODY) { /* tylko pocisk */ }
const job = (globalThis as any).ONLYBODY ? { done: true, step: () => null } as unknown as BlastJob : new BlastJob(f, mats, o.x, o.y, ZW - CELL, wh.blastEnergyJ);
while (!job.done) job.step(Infinity);
const win = { i0: n(X0), j0: n(0.4), k0: n(ZW) - 6, i1: n(X0 + 2), j1: n(2.9), k1: n(ZW) + n(th) + 6 };
const stage = process.env.STAGE ?? "all";
if (stage !== "blast") {
  const solid = () => { let c = 0; for (const v of f.dens) if (v >= ISO_D) c++; return c; };
  const a = solid();
  detachFloating(f, win, mats); const b2 = solid();
  for (let r = 0; r < 4; r++) detachOverloaded(f, win, mats);
  const c2 = solid();
  console.log(`węzły: po wybuchu ${a}, po odrywaniu ${b2}, po przeciążeniach ${c2}`); void crumbleThin;
}
const k0 = n(ZW);
const show = (k: number, label: string) => {
  console.log(`--- ${label} (k=${k}, z=${(k * CELL).toFixed(3)}), x slab, co 5 cm`);
  for (let j = n(2.9); j >= n(0.4); j -= 2) { let r = ""; for (let i = n(X0); i < n(X0 + 2); i += 2) r += f.dens[f.idx(i, j, k)]! >= ISO_D ? "#" : "."; console.log(r); }
};
const ks = [0, Math.round(n(th) / 2), n(th) - 1];
for (const d of ks) show(k0 + d, `głębokość ${(d * CELL * 100).toFixed(0)} cm`);

console.log("--- uszkodzenie na powierzchni (cyfra = 0..9, . = brak, ' ' = usunięte)");
for (let j = n(2.9); j >= n(0.4); j -= 2) { let r = ""; for (let i = n(X0); i < n(X0 + 2); i += 2) { const q = f.idx(i, j, k0); r += f.dens[q]! < ISO_D ? " " : f.getDamage(q) < 0.02 ? "." : String(Math.min(9, Math.floor(f.getDamage(q) * 10))); } console.log(r); }
