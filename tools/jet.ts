// Strumień kumulacyjny PG-7 vs ściany range lab: ile materiału przebija (ten sam model penetracji co pociski).
import { createBullet, createRng, getWarhead, jetAmmo, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const jet = jetAmmo(getWarhead("pg7"))!;
const names = ["BETON 30", "CEGŁA 20", "DREWNO 10", "STAL 5", "USA 15", "EU 30"];
const X0 = (i: number) => 0.6 + i * 2.5;
for (let i = 0; i < 6; i++) {
  const f = buildRangeLab();
  const world = new FieldWorld(f);
  const b = createBullet(jet, { x: X0(i) + 1, y: 1.6, z: 3.3 }, { x: 0, y: 0, z: 1 }, jet.muzzleVelocityMs);
  const t = simulateShot(world, jet, b, { rng: createRng(1), materials: mats, maxTime: 0.05, maxEvents: 24 });
  const imp = t.events.flatMap((e) => (e.kind === "impact" ? [e] : []));
  const out = imp.map((e) => `${e.hit.materialId} ${(e.hit.thickness * 100).toFixed(0)}cm ${e.result.outcome}`).join(" → ");
  console.log(`${names[i]!.padEnd(10)} ${out || "brak trafień"}`);
}
