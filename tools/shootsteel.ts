// Strzelanie w stal (tarcza wahadła na łańcuchu, stalowa kostka): szukamy wyjątków, NaN i zawieszeń.
import * as THREE from "three";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { applyImpact } from "../src/world/damage";
import { CompositeWorld } from "../src/world/composite";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, PENDULUM, buildPendulumDisc, buildSteelCube } from "../src/world/scene";

const mats = materialMap();
const AMMOS = ["9x19_fmj", "9x19_hp", "556_fmj", "556_ap", "762_fmj", "762_ap", "12ga_slug"];
function trial(target: "disc" | "cube", ammoId: string, offx: number, offy: number, seed: number) {
  const f = new DensityField(200, 100, 200, CELL);
  f.fillBox(1, 1, 1, 199, 10, 199, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  if (target === "disc") {
    const a = new THREE.Vector3(2.5, 2.4, 2.5);
    sys.addTethered(fragmentFromField(buildPendulumDisc(), mats), { anchor: a, length: PENDULUM.length, attach: { x: 0, y: PENDULUM.radius, z: 0 }, held: () => true });
  } else {
    const fr = fragmentFromField(buildSteelCube(), mats);
    fr.origin = { x: 2.5, y: 0.5, z: 2.5 };
    sys.addPersistent(fr);
  }
  const bodies = () => (sys as any).bodies as any[];
  for (let s = 0; s < 240; s++) sys.update(1 / 240); // uspokojenie
  const world = new CompositeWorld(new FieldWorld(f), () => sys.bodyPoses());
  const ammo = getAmmo(ammoId);
  const c = bodies()[0].pos;
  const tr = simulateShot(world, ammo, createBullet(ammo, v3(c.x + offx, c.y + offy, c.z - 3), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(seed), materials: mats, maxTime: 0.5, maxEvents: 8 });
  let hits = 0;
  for (const e of tr.events) {
    if (e.kind !== "impact" || e.hit.body === undefined) continue;
    hits++;
    const local = sys.localEvent(e)!;
    if (applyImpact(local.field, local.event, mats) && !sys.split(local.id, mats)) sys.remesh(local.id);
    const m = ammo.massKg, va = e.result.velAfter;
    const vIn = Math.sqrt((2 * (e.result.energyDeposited + 0.5 * m * (va.x ** 2 + va.y ** 2 + va.z ** 2))) / m);
    const imp = new THREE.Vector3(e.dir.x * vIn - va.x, e.dir.y * vIn - va.y, e.dir.z * vIn - va.z).multiplyScalar(m);
    const j = imp.length();
    if (j > 1e-6) sys.kick(local.id, new THREE.Vector3(e.hit.point.x, e.hit.point.y, e.hit.point.z), imp.clone().divideScalar(j), j);
  }
  const t0 = performance.now();
  let bad = "";
  for (let s = 0; s < 240 * 3 && !bad; s++) {
    sys.update(1 / 240);
    for (const b of bodies()) if (![b.pos.x, b.pos.y, b.pos.z, b.v.x, b.v.y, b.v.z, b.w.x, b.w.y, b.w.z].every(Number.isFinite)) bad = `NaN w kroku ${s}`;
  }
  return { hits, ms: performance.now() - t0, bad, bodies: bodies().length };
}
let problems = 0;
for (const target of ["disc", "cube"] as const)
  for (const ammo of AMMOS)
    for (const [ox, oy] of [[0, 0], [0.1, 0.05], [-0.15, 0.1], [0.19, 0], [0, -0.18], [0.05, 0.12]] as const)
      for (const seed of [1, 2]) {
        try {
          const o = trial(target, ammo, ox, oy, seed);
          if (o.bad || o.ms > 400) { problems++; console.log(`PROBLEM ${target} ${ammo} (${ox},${oy}) seed ${seed}: ${o.bad || ""} ${o.ms.toFixed(0)} ms, trafień ${o.hits}, ciał ${o.bodies}`); }
        } catch (err) {
          problems++;
          console.log(`WYJĄTEK ${target} ${ammo} (${ox},${oy}) seed ${seed}: ${(err as Error).stack?.split("\n").slice(0, 4).join(" | ")}`);
        }
      }
console.log(problems === 0 ? "brak problemów" : `problemów: ${problems}`);
