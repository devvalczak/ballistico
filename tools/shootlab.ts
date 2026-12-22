// Strzelanie w ściany poligonu pełnym torem jak w grze (bez renderu): szukamy wyjątków, zawieszeń i NaN.
import * as THREE from "three";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { applyImpact } from "../src/world/damage";
import { CompositeWorld } from "../src/world/composite";
import { crumbleThin, detachFloating, detachOverloaded } from "../src/world/detach";
import { ISO, materialIdFromIndex } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab } from "../src/world/scene";

// Stałe poligonu (jak w src/world/scene.ts).
const GROUND = 0.4, WALL_W = 2.0, WALL_H = 2.5, WALL_Z = 3.5;
const WALL_X0 = (i: number) => 0.6 + i * 2.5;

const mats = materialMap();
const slot = Number(process.argv[2] ?? 3);
const AMMOS = ["9x19_fmj", "556_fmj", "762_fmj", "762_ap", "12ga_slug"];
type Frag = Extract<ReturnType<typeof detachFloating>[number], { kind: "fragment" }>;
function run(ammoId: string, seed: number, shots: number) {
  const field = buildRangeLab();
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => field, () => {});
  const world = new CompositeWorld(new FieldWorld(field), () => sys.bodyPoses());
  const rng = createRng(seed);
  const ammo = getAmmo(ammoId);
  const addAll = (res: ReturnType<typeof detachFloating>) => {
    for (const r of res) {
      if (r.kind !== "fragment") continue;
      const fr = (r as Frag).fragment;
      if (r.neck) {
        const mat = mats.get(materialIdFromIndex(r.neck.materialIdx));
        const j = mat?.joint ?? { mode: "brittle" as const, omega: 50 };
        const pv = r.neck.center;
        sys.addHinged(fr, { neck: r.neck, mode: j.mode, omega: j.omega, holdPa: fieldStrengthPa(mat!, r.neck.grain, r.neck.normal, r.neck.damage), yieldPa: ((j as any).yieldMPa ?? 0.3 * (mat?.holdMPa ?? 0.3)) * 1e6, maxBend: (j as any).maxBendRad ?? 0.6, held: () => { let n = 0; for (let k = -3; k <= 3; k++) for (let b = -3; b <= 3; b++) for (let i = -3; i <= 3; i++) if (field.sample(pv.x + i * CELL, pv.y + b * CELL, pv.z + k * CELL) >= ISO) n++; return n >= 3; } });
      } else sys.add(fr, new THREE.Vector3(0, 0, 1));
    }
  };
  let maxMs = 0, bad = "";
  for (let s = 0; s < shots; s++) {
    const x = WALL_X0(slot) + 0.1 + rng() * (WALL_W - 0.2), y = GROUND + 0.1 + rng() * (WALL_H - 0.2);
    const t = simulateShot(world, ammo, createBullet(ammo, v3(x, y, WALL_Z - 3), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(seed * 100 + s), materials: mats, maxTime: 0.5, maxEvents: 8 });
    const t0 = performance.now();
    for (const e of t.events) {
      if (e.kind !== "impact") continue;
      if (e.hit.body !== undefined) {
        const local = sys.localEvent(e);
        if (local && applyImpact(local.field, local.event, mats) && !sys.split(local.id, mats)) sys.remesh(local.id);
        continue;
      }
      const b = applyImpact(field, e, mats);
      if (!b) continue;
      const cr = crumbleThin(field, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
      addAll(detachFloating(field, b, mats));
      const hi = Math.round(e.hit.point.x / CELL), hj = Math.round(e.hit.point.y / CELL), hk = Math.round(e.hit.point.z / CELL), R = 10;
      addAll(detachOverloaded(field, { i0: Math.max(b.i0, hi - R), j0: Math.max(b.j0, hj - R), k0: Math.max(b.k0, hk - R), i1: Math.min(b.i1, hi + R), j1: Math.min(b.j1, hj + R), k1: Math.min(b.k1, hk + R) }, mats));
      void cr;
    }
    maxMs = Math.max(maxMs, performance.now() - t0);
    for (let q = 0; q < 24; q++) {
      sys.update(1 / 240);
      for (const bd of (sys as any).bodies as any[]) if (![bd.pos.x, bd.pos.y, bd.pos.z, bd.v.x, bd.v.y, bd.v.z].every(Number.isFinite)) bad = "NaN";
    }
  }
  for (let q = 0; q < 240 * 3; q++) sys.update(1 / 240);
  return { maxMs, bad, bodies: (sys as any).bodies.length };
}
let problems = 0;
for (const ammo of AMMOS)
  for (const seed of [1, 2, 3]) {
    try {
      const t0 = performance.now();
      const o = run(ammo, seed, 12);
      const tot = performance.now() - t0;
      if (o.bad || o.maxMs > 400 || tot > 20000) { problems++; console.log(`PROBLEM ${ammo} seed ${seed}: ${o.bad} maks. obsługa strzału ${o.maxMs.toFixed(0)} ms, razem ${tot.toFixed(0)} ms`); }
      else console.log(`ok ${ammo} seed ${seed}: maks. obsługa strzału ${o.maxMs.toFixed(0)} ms, ciał ${o.bodies}`);
    } catch (err) {
      problems++;
      console.log(`WYJĄTEK ${ammo} seed ${seed}: ${(err as Error).stack?.split("\n").slice(0, 5).join(" | ")}`);
    }
  }
console.log(problems === 0 ? "brak problemów" : `problemów: ${problems}`);
