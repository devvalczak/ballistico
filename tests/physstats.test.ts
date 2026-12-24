import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const make = () => {
  const f = new DensityField(80, 80, 80, CELL);
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  const mini = new DensityField(14, 14, 14, CELL);
  mini.fillBox(2, 2, 2, 10, 10, 10, "brick");
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: 2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 2 - fr.comLocal.z };
  sys.add(fr);
  (sys as unknown as { bodies: Array<{ meshPending?: boolean }> }).bodies.forEach((b) => { b.meshPending = false; });
  return sys;
};

describe("bilans czasu fizyki (raport perf, „wolna grawitacja”)", () => {
  it("klatka dłuższa niż 8 kroków traci resztę czasu przez limit kroków", () => {
    const sys = make();
    sys.update(0.1); // 100 ms: symulacja nadrabia najwyżej 8 × 1/240 s ≈ 33 ms (przy 120 Hz to 4 kroki)
    const s = sys.takePhysStats()!;
    expect(s.lostClamp).toBeGreaterThan(0.6);
    expect(s.lostClamp).toBeLessThan(0.7);
    expect(s.tempo).toBeCloseTo(1 - s.lostClamp! - s.lostBudget!, 3);
    expect(s.stepsPerFrame).toBe(Math.round((8 / 240) * sys.stepHz));
  });
  it("bez strat tempo = 1; statystyki zerują się po odczycie", () => {
    const sys = make();
    for (let i = 0; i < 10; i++) sys.update(1 / 60);
    const s = sys.takePhysStats()!;
    expect(s.tempo).toBeCloseTo(1, 2);
    expect(s.lostBudget).toBe(0);
    expect(sys.takePhysStats()).toBeNull();
  });
  it("częstotliwość kroku regulowana: przy 120 Hz połowa kroków, spadek swobodny dalej z g", () => {
    const sys = make();
    sys.stepHz = 120;
    const b = (sys as unknown as { bodies: Array<{ pos: THREE.Vector3; v: THREE.Vector3 }> }).bodies[0]!;
    const y0 = b.pos.y;
    for (let i = 0; i < 12; i++) sys.update(1 / 60); // 0,2 s w powietrzu (ciało 3 m nad pustym polem)
    const s = sys.takePhysStats()!;
    expect(s.stepsPerFrame).toBe(2);
    expect(s.stepHz).toBe(120);
    expect(b.v.y).toBeCloseTo(-9.81 * 0.2, 2);
    expect(y0 - b.pos.y).toBeCloseTo(0.5 * 9.81 * 0.2 * 0.2, 1);
  });
});
