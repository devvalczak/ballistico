// Czas symulacji strumienia kumulacyjnego PG-7 (to samo wywołanie co w main.ts: detonate) przez różne ściany stoisk.
import { createBullet, createRng, getWarhead, jetAmmo, materialMap, simulateShot } from "../src/core";
import { FieldWorld } from "../src/world/raycast";
import { HOUSE_ORIGIN, CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const jet = jetAmmo(getWarhead("pg7"))!;
const f = buildRangeLab();
const world = new FieldWorld(f);
const { ix, iz } = HOUSE_ORIGIN();
const cases: Array<[string, number, number, number]> = [["dom (ceramika/cegła)", (ix + 60) * CELL, 1.3, iz * CELL - 0.05], ["EU", 0.6 + 5 * 2.5 + 1, 1.3, 3.45], ["beton", 0.6 + 1 * 2.5 + 1, 1.3, 3.45], ["cegła 20", 0.6 + 2 * 2.5 + 1, 1.3, 3.45]];
for (const [name, x, y, z] of cases) {
  const ts: number[] = [];
  for (let k = 0; k < 5; k++) {
    const b = createBullet(jet, { x, y: y + k * 0.01, z }, { x: 0, y: 0, z: 1 }, jet.muzzleVelocityMs);
    const t0 = performance.now();
    simulateShot(world, jet, b, { rng: createRng(3 + k), materials: mats, maxTime: 0.05, maxEvents: 24 });
    ts.push(performance.now() - t0);
  }
  console.log(`${name.padEnd(22)} strumień: ${ts.map((v) => v.toFixed(1)).join(", ")} ms`);
}
