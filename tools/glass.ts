// Stoisko SZKŁO: strzały różną amunicją w szyby; ile odłamków odpada, czy tafla zostaje w ramie, rozkład pęknięć.
import { ISO_D } from "../src/world/field";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab, glassPanes, rebuildGlassPanes } from "../src/world/scene";

const mats = materialMap();
const f = buildRangeLab();
const world = new FieldWorld(f);
const panes = glassPanes();
let crackedOf = 0;
const count = (g: (typeof panes)[number]) => { let n = 0; for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++; return n; };
for (const ammo of AMMO.filter((a) => a.id !== AMMO.find((x) => x.warhead)?.id)) {
  for (let pi = 0; pi < panes.length; pi++) {
    rebuildGlassPanes(f);
    const g = panes[pi]!;
    const full = count(g);
    const x = ((g.i0 + g.i1) / 2 + 0.3) * CELL, y = ((g.j0 + g.j1) / 2) * CELL;
    const b = createBullet(ammo, { x, y, z: 3.0 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs);
    const trace = simulateShot(world, ammo, b, { rng: createRng(5), materials: mats, maxTime: 0.05 });
    let eDep = 0;
    for (const e of trace.events) if (e.kind === "impact" && e.hit.materialId.endsWith("glass")) { eDep += e.result.energyDeposited; applyImpact(f, e, mats); }
    const bounds = { i0: g.i0 - 3, j0: g.j0 - 3, k0: g.k0 - 3, i1: g.i1 + 3, j1: g.j1 + 3, k1: g.k1 + 3 };
    const det = detachFloating(f, bounds, mats);
    const shards = det.filter((r) => r.kind === "fragment").length, dust = det.filter((r) => r.kind === "dust").length;
    console.log(`${ammo.name.padEnd(26)} ${g.name.padEnd(18)} E_dep ${eDep.toFixed(0).padStart(5)} J  zasięg ${((mats.get(g.material)?.crackReachMPerSqrtJ ?? 0) * Math.sqrt(eDep)).toFixed(2)} m  szyba po: ${((count(g) / full) * 100).toFixed(0)}%  odłamków ${shards}, pyłu ${dust}`);
  }
}
