// Ostrzał presetu serią trafień i skan nośności: czy coś odpada / wisi na zawiasie. Użycie: tsx tools/presetfall.ts id ammo "x,y x,y ..."  [rpg: x,y,z]
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab, standIndex, standOrigin } from "../src/world/scene";
import { PRESET_W, PRESETS } from "../src/world/presets";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL);
const [id, ammoId, spec] = process.argv.slice(2) as [string, string, string];
const i = standIndex(id);
const f = buildRangeLab();
const { ix: ox, iy: oy, iz: oz } = standOrigin(i);
const b = { i0: ox - 6, j0: oy, k0: oz - 6, i1: ox + PRESET_W + 6, j1: oy + 100, k1: oz + 40 };
const ammo = AMMO.find((a) => a.id === ammoId)!;
const world = new FieldWorld(f);
let seed = 1;
for (const p of spec.split(" ")) {
  const [px, py] = p.split(",").map(Number) as [number, number];
  const t = simulateShot(world, ammo, createBullet(ammo, { x: (ox + px + 0.5) * CELL, y: (oy + py + 0.5) * CELL, z: 3.0 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs), { rng: createRng(seed++), materials: mats, maxTime: 0.05, maxEvents: 24 });
  for (const e of t.events) if (e.kind === "impact") applyImpact(f, e, mats);
}
const fl = detachFloating(f, b, mats);
const ov = detachOverloaded(f, b, mats);
const desc = (rs: typeof fl) => rs.map((r) => (r.kind === "fragment" ? `frag(m=${(r.fragment as any).mass?.toFixed?.(0)},r=${r.neck?.ratio?.toFixed(2) ?? "swob"})` : `pył(${(r as any).points})`)).join(" ");
console.log("odpadające:", fl.length, desc(fl));
console.log("przeciążone:", ov.length, desc(ov));
for (const r of ov) if (r.kind === "fragment" && r.neck) { const k = r.neck; console.log("  szyjka", JSON.stringify({ ratio: +k.ratio.toFixed(2), mode: k.load?.mode, sigmaMPa: +((k.load?.sigma ?? 0) / 1e6).toFixed(2), strengthMPa: +((k.load?.strength ?? 0) / 1e6).toFixed(2), area: +k.area.toFixed(4), c: [k.center.x, k.center.y, k.center.z].map((v) => +(v / CELL).toFixed(0)), o: [ox, oy, oz] })); }
