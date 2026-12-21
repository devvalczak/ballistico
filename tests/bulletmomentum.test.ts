import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { projectileImpulse, materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const dir = { x: 0, y: 0, z: 1 };

describe("pęd pocisku oddany ciału", () => {
  it("zatrzymany pocisk oddaje cały pęd m·v, przebijający część, odbity więcej niż m·v", () => {
    const m = 0.004, v = 900, e0 = 0.5 * m * v * v;
    const stop = projectileImpulse(m, e0, dir, { x: 0, y: 0, z: 0 });
    expect(stop.z).toBeCloseTo(m * v, 6);
    // Przebicie: pocisk wylatuje z 600 m/s, cel dostał różnicę energii.
    const through = projectileImpulse(m, e0 - 0.5 * m * 600 * 600, dir, { x: 0, y: 0, z: 600 });
    expect(through.z).toBeCloseTo(m * (v - 600), 6);
    // Odbicie wstecz z 300 m/s: pęd = m(v + 300).
    const back = projectileImpulse(m, e0 - 0.5 * m * 300 * 300, dir, { x: 0, y: 0, z: -300 });
    expect(back.z).toBeCloseTo(m * (v + 300), 6);
    expect(back.z).toBeGreaterThan(stop.z);
  });

  it("utknięty pocisk dodaje masę ciału, a całkowity pęd się zachowuje", () => {
    const f = new DensityField(20, 20, 20, CELL);
    f.fillBox(4, 4, 4, 16, 16, 16, "brick");
    const frag = fragmentFromField(f, mats);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => new DensityField(20, 20, 20, CELL), () => {});
    sys.add(frag, new THREE.Vector3(0, 0, 2));
    const b = (sys as unknown as { bodies: Array<{ id: number; v: THREE.Vector3; frag: { mass: number } }> }).bodies[0]!;
    const m0 = b.frag.mass, p0 = m0 * b.v.z;
    sys.addMass(b.id, 0.01);
    expect(b.frag.mass).toBeCloseTo(m0 + 0.01, 9);
    expect(b.frag.mass * b.v.z).toBeCloseTo(p0, 6);
  });
});
