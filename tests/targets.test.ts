import { describe, expect, it } from "vitest";
import { AMMO, MANNEQUIN_REGIONS, TargetState, createBullet, createRng, materialMap, regionAt, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { CELL, TARGETS, buildRangeLab } from "../src/world/scene";

const mats = materialMap();

describe("cele: strefy i reguły powalenia (czyste)", () => {
  it("regionAt przypisuje punkt do strefy ciała, a poza manekinem daje null", () => {
    expect(regionAt(MANNEQUIN_REGIONS, { x: 0, y: 1.6, z: 0 })?.id).toBe("head");
    expect(regionAt(MANNEQUIN_REGIONS, { x: 0, y: 1.1, z: 0 })?.id).toBe("torso");
    expect(regionAt(MANNEQUIN_REGIONS, { x: -0.1, y: 0.4, z: 0 })?.id).toBe("legL");
    expect(regionAt(MANNEQUIN_REGIONS, { x: 0.1, y: 0.4, z: 0 })?.id).toBe("legR");
    expect(regionAt(MANNEQUIN_REGIONS, { x: 1, y: 1, z: 0 })).toBeNull();
  });
  it("energie w strefie sumują się do progu; ręka nie powala; zniszczona konstrukcja powala niezależnie od energii", () => {
    const t = new TargetState();
    t.hit({ x: 0, y: 1.1, z: 0 }, 200);
    expect(t.status().down).toBe(false);
    t.hit({ x: 0, y: 1.1, z: 0 }, 300); // razem 500 ≥ 450
    expect(t.status()).toEqual({ down: true, cause: "tułów" });
    const arm = new TargetState();
    arm.hit({ x: 0.25, y: 1.1, z: 0 }, 5000);
    expect(arm.status().down).toBe(false);
    const s = new TargetState();
    expect(s.status(new Map([["legL", 0.3]])).down).toBe(true);
    expect(s.status(new Map([["armL", 0.1]])).down).toBe(false);
  });
});

describe("cele: stoisko CELE w polu gęstości", () => {
  const f0 = buildRangeLab();
  it("stoi 4 manekiny na ziemi (głowa, tułów, nogi z materiałem w swoich strefach)", () => {
    const f = buildRangeLab();
    for (const t of TARGETS()) {
      const ox = Math.round(t.x / CELL), oy = Math.round(t.y / CELL), oz = Math.round(t.z / CELL);
      for (const r of MANNEQUIN_REGIONS) {
        const mid = [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2, (r.min[2] + r.max[2]) / 2];
        expect(f.density[f.idx(ox + Math.round(mid[0]! / CELL), oy + Math.round(mid[1]! / CELL), oz + Math.round(mid[2]! / CELL))]).toBeGreaterThanOrEqual(0.5);
      }
    }
    expect(f0.nx).toBeGreaterThan(1600);
  });

  it("seria w nogę (przecięcie kości) odcina tułów od gruntu: manekin przewraca się zwykłym odrywaniem", () => {
    const f = buildRangeLab();
    const t = TARGETS()[0]!;
    const ox = Math.round(t.x / CELL), oy = Math.round(t.y / CELL), oz = Math.round(t.z / CELL);
    // Obie nogi przecięte na wysokości kolan (usunięcie przekroju, jak po wielu trafieniach 12 ga).
    for (let k = oz - 2; k < oz + 3; k++) for (let j = oy + 14; j < oy + 18; j++) for (let i = ox - 8; i < ox + 9; i++) f.density[f.idx(i, j, k)] = 0;
    const parts = detachFloating(f, { i0: ox - 14, j0: oy, k0: oz - 6, i1: ox + 14, j1: oy + 72, k1: oz + 7 }, mats);
    expect(parts.some((p) => p.kind === "fragment" && p.fragment.mass > 15)).toBe(true); // tułów z głową i rękami (kilkadziesiąt kg)
  });

  it("strzał z karabinu w głowę oddaje energię w strefie głowy (trafienie liczy się do powalenia)", () => {
    const f = buildRangeLab();
    const t = TARGETS()[1]!;
    const ammo = AMMO.find((a) => a.id === "762_fmj")!;
    const bullet = createBullet(ammo, { x: t.x, y: t.y + 1.6, z: t.z - 3 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs);
    const trace = simulateShot(new FieldWorld(f), ammo, bullet, { rng: createRng(1), materials: mats, maxTime: 0.05 });
    const state = new TargetState();
    for (const e of trace.events) if (e.kind === "impact") {
      applyImpact(f, e, mats);
      state.hit({ x: e.hit.point.x - t.x, y: e.hit.point.y - t.y, z: e.hit.point.z - t.z }, e.result.energyDeposited);
    }
    expect(state.energy.get("head") ?? 0).toBeGreaterThan(0);
    expect(state.status().down).toBe(true); // 7,62 mm w głowę z 3 m: > 120 J
  });
});
