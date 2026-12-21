// Ostrzał presetu: tabela amunicja × punkt (cele w komórkach względem narożnika presetu). Wynik: czy pocisk wyszedł z drugiej strony.
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab, standIndex, standOrigin } from "../src/world/scene";
import { PRESET_W, PRESETS } from "../src/world/presets";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL);
const id = process.argv[2]!;
const pts = process.argv.slice(3).map((s) => s.split(",").map(Number) as [number, number]);
const i = standIndex(id);
for (const [px, py] of pts) {
  const row: string[] = [];
  for (const a of AMMO) {
    if (a.id === "rpg_he") continue;
    const f = buildRangeLab();
    const { ix: ox, iy: oy, iz: oz } = standOrigin(i);
    const world = new FieldWorld(f);
    const x = (ox + px + 0.5) * CELL, y = (oy + py + 0.5) * CELL;
    const t = simulateShot(world, a, createBullet(a, { x, y, z: 3.0 }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng: createRng(7), materials: mats, maxTime: 0.05, maxEvents: 24 });
    let through = true, last = "", stopAt = "";
    const seq: string[] = [];
    for (const e of t.events) {
      if (e.kind === "impact") { applyImpact(f, e, mats); seq.push(e.hit.materialId.slice(0, 4) + (e.result.outcome === "stop" ? "■" : e.result.outcome === "ricochet" ? "↗" : "")); if (e.result.outcome === "stop" && e.hit.point.z / CELL - oz < 24) { through = false; stopAt = (e.hit.point.z / CELL - oz).toFixed(1); } }
      else last = e.reason;
    }
    row.push(`${a.id}:${through ? "PRZEBIJA" : "stop@" + stopAt}[${seq.join(">")}]`);
  }
  console.log(`(${px},${py})`, row.join("  "));
}
