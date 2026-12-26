import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { DensityField, materialIdFromIndex, ISO_D } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildBrickWall } from "../src/world/scene";

const mats = materialMap();
const MI = (id: string) => [...mats.keys()].indexOf(id) + 1;
for (const plaster of [false, true]) {
  for (const id of ["556_fmj", "762_fmj", "12ga_slug"]) {
    const f = new DensityField(200, 120, 80, CELL);
    f.fillBox(0, 0, 0, 200, 4, 80, "concrete");
    buildBrickWall(f, 20, 4, 30, 140, 90, 6, false, plaster);
    const ammo = AMMO.find((a) => a.id === id)!;
    const count = (mat: string) => { let n = 0; const mi = materials().indexOf(mat) + 1; for (let k = 30; k < 36; k++) for (let j = 4; j < 94; j++) for (let i = 20; i < 160; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D && f.getMaterial(i, j, k) === mi) n++; return n; };
    const p0 = count("plaster");
    const b = createBullet(ammo, { x: 90 * CELL, y: 50 * CELL, z: 0.2 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs);
    const tr = simulateShot(new FieldWorld(f), ammo, b, { rng: createRng(5), materials: mats, maxTime: 0.05 });
    let dirty = null as null | { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number };
    for (const e of tr.events) if (e.kind === "impact") { const bb = applyImpact(f, e, mats); if (bb) dirty = dirty ? { i0: Math.min(dirty.i0, bb.i0), j0: Math.min(dirty.j0, bb.j0), k0: Math.min(dirty.k0, bb.k0), i1: Math.max(dirty.i1, bb.i1), j1: Math.max(dirty.j1, bb.j1), k1: Math.max(dirty.k1, bb.k1) } : bb; }
    const brick0 = 0;
    if (dirty) {
      crumbleThin(f, dirty, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
      detachFloating(f, dirty, mats);
    }
    console.log(`${plaster ? "z tynkiem " : "bez tynku"} ${ammo.name.padEnd(14)} tynk: ${p0}→${count("plaster")}  cegła+zaprawa po: ${count("brick")}`);
    void brick0;
  }
}
function materials(): string[] { return [...mats.keys()]; }
void MI;
