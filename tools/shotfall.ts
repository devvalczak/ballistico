// Trafienie w spadający ciężki kawałek pełnym torem gry (CompositeWorld → applyImpact → split/remesh → kick).
import * as THREE from "three";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { applyImpact } from "../src/world/damage";
import { CompositeWorld } from "../src/world/composite";
import { detachFloating } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL } from "../src/world/scene";

const mats = materialMap();
function trial(ammoId: string, hitAt: number, from: "side" | "top" | "none", dims = [40, 12, 40], burst = 1) {
  const f = new DensityField(160, 100, 160, CELL);
  f.fillBox(1, 1, 1, 159, 10, 159, "soil");
  f.fillBox(60, 50, 60, 60 + dims[0]!, 50 + dims[1]!, 60 + dims[2]!, "concrete");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  const r = detachFloating(f, { i0: 55, j0: 45, k0: 55, i1: 110, j1: 70, k1: 110 }, mats).find((x) => x.kind === "fragment");
  if (!r || r.kind !== "fragment") throw new Error("brak kawałka");
  sys.add(r.fragment);
  const b = (sys as any).bodies[0];
  b.w.set(0, 0, 0);
  const world = new CompositeWorld(new FieldWorld(f), () => sys.bodyPoses());
  const ammo = getAmmo(ammoId);
  let vmax = 0, hits = 0, kickSum = 0, split = false, speedChange = 0;
  for (let s = 0; s < 240 * 4; s++) {
    if (from !== "none" && s >= Math.round(hitAt * 240) && (s - Math.round(hitAt * 240)) % 6 === 0 && (s - Math.round(hitAt * 240)) / 6 < burst && (sys as any).bodies.length) {
      const bd = (sys as any).bodies[0]; const c = bd.pos;
      const o = from === "side" ? v3(c.x - 3, c.y, c.z + 0.1) : v3(c.x + 0.1, c.y + 3, c.z);
      const d = from === "side" ? v3(1, 0, 0) : v3(0, -1, 0);
      const t = simulateShot(world, ammo, createBullet(ammo, o, d, ammo.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.5, maxEvents: 8 });
      const vBefore = b.v.clone();
      for (const e of t.events) {
        if (e.kind !== "impact" || e.hit.body === undefined) continue;
        hits++;
        const local = sys.localEvent(e)!;
        if (applyImpact(local.field, local.event, mats) && !sys.split(local.id, mats)) sys.remesh(local.id);
        else split = true;
        const m = ammo.massKg, va = e.result.velAfter;
        const vIn = Math.sqrt((2 * (e.result.energyDeposited + 0.5 * m * (va.x ** 2 + va.y ** 2 + va.z ** 2))) / m);
        const imp = new THREE.Vector3(e.dir.x * vIn - va.x, e.dir.y * vIn - va.y, e.dir.z * vIn - va.z).multiplyScalar(m);
        const j = imp.length();
        kickSum += j;
        if (j > 1e-6) sys.kick(local.id, new THREE.Vector3(e.hit.point.x, e.hit.point.y, e.hit.point.z), imp.clone().divideScalar(j), j);
      }
      speedChange = b.v.clone().sub(vBefore).length();
    }
    sys.update(1 / 240);
    const bodies = (sys as any).bodies as any[];
    for (const bb of bodies) { if (s > hitAt * 240) { vmax = Math.max(vmax, bb.v.y); } }
  }
  return { hits, kickSum, speedChange, vmax, bodies: (sys as any).bodies.length, split, mass: r.fragment.mass };
}
const cases: Array<[string, number[], number]> = [["płyta 1×0,1×1", [40, 4, 40], 1], ["płyta 1×0,1×1, seria 6", [40, 4, 40], 6], ["blok 1×0,3×1, seria 6", [40, 12, 40], 6], ["słup 0,3×1×0,3", [12, 40, 12], 6]];
for (const [name, dims, burst] of cases) {
  for (const ammo of ["762_fmj", "12ga_slug"]) {
    for (const from of ["side", "top"] as const) {
      const o = trial(ammo, 0.2, from, dims, burst);
      console.log(`${name.padEnd(24)} ${ammo.padEnd(9)} ${from.padEnd(4)}: masa ${o.mass.toFixed(0)} kg, trafień ${o.hits}, impuls ${o.kickSum.toFixed(0)} kg·m/s, maks. v w górę ${o.vmax.toFixed(2)} m/s${o.split ? " (podział)" : ""}`);
    }
  }
}
