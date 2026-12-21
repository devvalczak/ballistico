// Pocisk w slow-mo (25 m/s) leci do miejsca, w którym cegła była przy strzale; cegła w tym czasie spada/leci. Czy trafienie jest liczone na jej aktualnym położeniu?
import * as THREE from "three";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { ProjectileSystem, type FlightHooks, type ImpactEvent } from "../src/render/projectile";
import { CompositeWorld } from "../src/world/composite";
import { fragmentFromField } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { buildBrickBody, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const f = buildRangeLab();
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
const frag = fragmentFromField(buildBrickBody(), mats);
frag.origin = { x: 5 - frag.comLocal.x, y: 1.2 - frag.comLocal.y, z: 3 - frag.comLocal.z };
sys.add(frag, new THREE.Vector3(4, 0, 0)); // leci w bok 4 m/s
const world = new CompositeWorld(new FieldWorld(f), () => sys.bodyPoses());
const only = new CompositeWorld({ raycast: () => null }, () => sys.bodyPoses());
const ammo = AMMO.find((a) => a.caliber === "5.56x45")!;
const baseFrom = { x: 5, y: 1.14, z: 0.8 }; // strzał prosto w miejsce, gdzie cegła jest teraz (aimX = przesunięcie: celowanie z wyprzedzeniem)
const run = (withHooks: boolean, aimX = 5): { hitBody: number | null; retraces: number; z: number | null } => {
  const s2 = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  s2.materials = mats;
  const fr = fragmentFromField(buildBrickBody(), mats);
  fr.origin = { x: 5 - fr.comLocal.x, y: 1.2 - fr.comLocal.y, z: 3 - fr.comLocal.z };
  s2.add(fr, new THREE.Vector3(4, 0, 0));
  const w = new CompositeWorld(new FieldWorld(f), () => s2.bodyPoses());
  const o2 = new CompositeWorld({ raycast: () => null }, () => s2.bodyPoses());
  const trace = simulateShot(w, ammo, createBullet(ammo, { ...baseFrom, x: aimX }, { x: 0, y: 0, z: 1 }, 900), { rng: createRng(1), materials: mats, maxTime: 0.2 });
  const ps = new ProjectileSystem(new THREE.Scene(), () => true);
  ps.spawn(trace, ammo, 25, 900);
  let retraces = 0, hitBody: number | null = null, hz: number | null = null;
  const hooks: FlightHooks = {
    sweep: (a, b) => { const d = b.clone().sub(a), len = d.length(); const h = o2.raycast({ x: a.x, y: a.y, z: a.z }, { x: d.x / len, y: d.y / len, z: d.z / len }, len); return h && h.body !== undefined ? { distance: h.distance, body: h.body } : null; },
    retrace: (fr0, dir, speed, am) => { retraces++; return simulateShot(w, am, createBullet(am, { x: fr0.x, y: fr0.y, z: fr0.z }, { x: dir.x, y: dir.y, z: dir.z }, speed), { rng: createRng(2), materials: mats, maxTime: 0.2 }); },
  };
  for (let i = 0; i < 6 * 60; i++) {
    s2.update(1 / 60);
    ps.update(1 / 60, (e: ImpactEvent) => { if (hitBody === null && e.hit.body !== undefined) { hitBody = e.hit.body; hz = e.hit.point.z; } }, withHooks ? hooks : undefined);
  }
  return { hitBody, retraces, z: hz };
};
void sys; void world; void only;
console.log("celowanie w miejsce, gdzie cegła BYŁA: bez zaczepów", JSON.stringify(run(false)), " z zaczepami", JSON.stringify(run(true)));
console.log("celowanie z wyprzedzeniem (cegła tam dopiero będzie): bez zaczepów", JSON.stringify(run(false, 5.35)), " z zaczepami", JSON.stringify(run(true, 5.35)));
