// Pomiar kosztu etapów trafienia i wybuchu na stoisku (jak w grze): applyImpact, detachOverloaded, BlastJob, AirPanelJob.
import { AMMO, createBullet, createRng, getWarhead, jetAmmo, materialMap, simulateShot, airOverpressurePa } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { detachOverloaded, detachFloating } from "../src/world/detach";
import { applyImpact } from "../src/world/damage";
import { AirPanelJob } from "../src/world/airload";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab } from "../src/world/scene";
const mats = materialMap();
const f = buildRangeLab();
const world = new FieldWorld(f);
const euX = 0.6 + 5 * 2.5;
const T = <R>(name: string, fn: () => R): R => { const t = performance.now(); const r = fn(); console.log(`${name}: ${(performance.now() - t).toFixed(1)} ms`); return r; };
const which = process.argv[2] ?? "556";
const ammo = AMMO.find((a) => a.id === (which === "556" ? "556_fmj" : which))!;
console.log("pole", f.nx, f.ny, f.nz);
const orig = process.env.FROM ? process.env.FROM.split(",").map(Number) : null; // x,y,z,yaw,pitch jak w logu
for (let i = 0; i < 3; i++) {
  let o = { x: euX + 1 + i * 0.3, y: 1.2, z: 3.3 }, d = { x: 0, y: 0, z: 1 };
  if (orig) { const [x, y, z, yaw, pitch] = orig as [number, number, number, number, number]; o = { x, y, z }; d = { x: -Math.sin(yaw) * Math.cos(pitch + i * 0.02), y: Math.sin(pitch + i * 0.02), z: -Math.cos(yaw) * Math.cos(pitch + i * 0.02) }; }
  const bl = createBullet(ammo, o, d, ammo.muzzleVelocityMs);
  const tr = simulateShot(world, ammo, bl, { rng: createRng(5 + i), materials: mats, maxTime: 0.05, maxEvents: 24 });
  for (const e of tr.events) {
    if (e.kind !== "impact") continue;
    const b = T(`applyImpact ${e.hit.materialId}`, () => applyImpact(f, e, mats));
    if (!b) continue;
    console.log("  bounds", JSON.stringify(b), "vol", (b.i1-b.i0+1)*(b.j1-b.j0+1)*(b.k1-b.k0+1));
    T("  detachFloating", () => detachFloating(f, b, mats));
    const c = e.hit.point, R = 10, hi = Math.round(c.x / CELL), hj = Math.round(c.y / CELL), hk = Math.round(c.z / CELL);
    const win = { i0: Math.max(b.i0, hi - R), j0: Math.max(b.j0, hj - R), k0: Math.max(b.k0, hk - R), i1: Math.min(b.i1, hi + R), j1: Math.min(b.j1, hj + R), k1: Math.min(b.k1, hk + R) };
    console.log("  okno", JSON.stringify(win), "trafienie", c.x.toFixed(2), c.y.toFixed(2), c.z.toFixed(2));
    T("  detachOverloaded", () => detachOverloaded(f, win, mats));
  }
}
if (process.argv[3] === "blast") {
  const wh = getWarhead("pg7");
  const job = new BlastJob(f, mats, euX + 1, 1.2, 3.5 - CELL, wh.blastEnergyJ);
  T("BlastJob całość", () => { while (!job.done) job.step(Infinity); });
  const c = { x: euX + 1, y: 1.2, z: 3.5 };
  const pj = T("AirPanelJob", () => { const j = new AirPanelJob(f, mats, c, wh.blastEnergyJ, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) })); while (!j.done) j.step(1e9); return j; });
  void airOverpressurePa; void jetAmmo; console.log("panele", pj.panels, "hits", pj.hits.length, "rooms", pj.rooms.length);
}
