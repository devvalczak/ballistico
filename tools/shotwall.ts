// Kawałek spada na wąską koronę ściany (jak oderwany fragment na pozostałą część) i dostaje strzały w różnych momentach.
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
const ammoId = process.argv[2] ?? "12ga_slug";
function trial(hitAt: number | null, from: "side" | "top") {
  const f = new DensityField(200, 120, 160, CELL);
  f.fillBox(1, 1, 1, 199, 10, 159, "soil");
  f.fillBox(40, 10, 60, 160, 50, 72, "concrete"); // ściana 3 m × 1 m × 0,3 m
  f.fillBox(80, 62, 52, 120, 82, 76, "concrete"); // kawałek 1 m × 0,5 m × 0,6 m nad ścianą, odsunięty w bok (spada krawędzią)
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  const r = detachFloating(f, { i0: 75, j0: 58, k0: 48, i1: 125, j1: 88, k1: 80 }, mats).find((x) => x.kind === "fragment");
  if (!r || r.kind !== "fragment") throw new Error("brak kawałka");
  sys.add(r.fragment);
  const b = (sys as any).bodies[0];
  b.w.set(0, 0, 0);
  const world = new CompositeWorld(new FieldWorld(f), () => sys.bodyPoses());
  const ammo = getAmmo(ammoId);
  let dvMax = 0, vyMax = 0, wMax = 0, shot = false, hits = 0, vBefore = new THREE.Vector3(), moved = 0, p0 = new THREE.Vector3();
  const trace: string[] = [];
  for (let s = 0; s < 240 * 5; s++) {
    const t = s / 240;
    if (hitAt !== null && !shot && t >= hitAt) {
      shot = true;
      const c = b.pos;
      const o = from === "side" ? v3(c.x - 3, c.y, c.z + 0.05) : v3(c.x + 0.1, c.y + 3, c.z);
      const d = from === "side" ? v3(1, 0, 0) : v3(0, -1, 0);
      const tr = simulateShot(world, ammo, createBullet(ammo, o, d, ammo.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.5, maxEvents: 8 });
      vBefore.copy(b.v);
      p0.copy(b.pos);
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
    }
    sys.update(1 / 240);
    const bodies = (sys as any).bodies as any[];
    if (!bodies.length) break;
    const bb = bodies[0];
    if (shot) {
      dvMax = Math.max(dvMax, bb.v.clone().sub(vBefore).length());
      vyMax = Math.max(vyMax, bb.v.y);
      wMax = Math.max(wMax, bb.w.length());
      moved = Math.max(moved, bb.pos.distanceTo(p0));
    }
    if (s % 48 === 0) trace.push(`${t.toFixed(2)}:y${bb.pos.y.toFixed(2)} v${bb.v.length().toFixed(1)}`);
  }
  return { hits, dvMax, vyMax, wMax, moved, mass: r.fragment.mass, left: (sys as any).bodies.length, trace };
}
const base = trial(null, "side");
console.log(`masa kawałka ${base.mass.toFixed(0)} kg; kontrola (bez strzału): ${base.trace.join("  ")}`);
for (const from of ["side", "top"] as const)
  for (const hitAt of [0.1, 0.25, 0.35, 0.5, 0.8, 1.5]) {
    const o = trial(hitAt, from);
    console.log(`${ammoId} ${from.padEnd(4)} t=${hitAt.toFixed(2)}: trafień ${o.hits}, maks. zmiana v ${o.dvMax.toFixed(2)} m/s, maks. v w górę ${o.vyMax.toFixed(2)}, maks. ω ${o.wMax.toFixed(1)} rad/s, maks. przesunięcie ${(o.moved * 100).toFixed(0)} cm`);
  }
