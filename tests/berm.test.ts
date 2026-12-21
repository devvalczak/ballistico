import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { FieldWorld } from "../src/world/raycast";
import { buildRangeLab, ROW_Z } from "../src/world/scene";

/** Wał ziemny za pierwszym rzędem stoisk ma zatrzymywać pociski karabinowe (docs/BALLISTICS.md, grunt: 5.56 ≈ 46 cm, 7.62 ≈ 56 cm). */
describe("wał za pierwszym rzędem", () => {
  const f = buildRangeLab();
  const world = new FieldWorld(f);
  const mats = materialMap();
  // Wał: pierwsza komórka gruntu na osi x = 9 m, y = 1,0 m, patrząc od z = ROW_Z[0] + 1,5 m w głąb sceny.
  let zStart = ROW_Z[0]! + 1.5;
  while (f.sample(9, 1.0, zStart) < 0.5 && zStart < ROW_Z[1]!) zStart += 0.0125;
  const zFront = zStart - 0.1;

  for (const id of ["556_fmj", "762_fmj", "762_ap", "9x19_fmj"]) {
    it(`${id} nie wychodzi z drugiej strony wału`, () => {
      const ammo = AMMO.find((a) => a.id === id)!;
      const b = createBullet(ammo, { x: 9, y: 1.0, z: zFront }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs);
      const t = simulateShot(world, ammo, b, { rng: createRng(1), materials: mats, maxTime: 0.2, maxEvents: 8 });
      const impacts = t.events.flatMap((e) => (e.kind === "impact" ? [e] : []));
      expect(impacts.length).toBeGreaterThan(0);
      const last = impacts[impacts.length - 1]!;
      expect(last.result.outcome).toBe("stop");
      expect(last.hit.materialId).toBe("soil");
    });
  }
});
