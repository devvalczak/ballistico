import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { extreme, setExtremeSink, type ExtremeEvent } from "../src/core/extremes";
import { FragmentSystem } from "../src/render/fragments";
import { materialMap } from "../src/core";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const events: ExtremeEvent[] = [];
afterEach(() => { setExtremeSink(null); events.length = 0; });

describe("wartości ekstremalne (core/extremes)", () => {
  it("wartość w zakresie nie zgłasza, poza zakresem i NaN zgłaszają z danymi pomocniczymi", () => {
    setExtremeSink((e) => events.push(e));
    expect(extreme("x", 5, 0, 10)).toBe(false);
    expect(extreme("x", 11, 0, 10, () => ({ a: 1 }))).toBe(true);
    expect(extreme("x", -1, 0, 10)).toBe(true);
    expect(extreme("x", NaN, 0, 10)).toBe(true);
    expect(extreme("x", Infinity, 0, 10)).toBe(true);
    expect(events.length).toBe(4);
    expect(events[0]!.detail).toEqual({ a: 1 });
  });
  it("detail liczy się tylko wtedy, gdy wartość jest ekstremalna", () => {
    setExtremeSink((e) => events.push(e));
    let calls = 0;
    extreme("y", 1, 0, 10, () => { calls++; return {}; });
    expect(calls).toBe(0);
    extreme("y", 99, 0, 10, () => { calls++; return {}; });
    expect(calls).toBe(1);
  });
  it("bez ujścia nic się nie dzieje (testy, skrypty)", () => {
    setExtremeSink(null);
    expect(() => extreme("z", 1e9, 0, 1)).not.toThrow();
  });
});

describe("ekstrema w ciałach sztywnych", () => {
  const make = () => {
    const f = new DensityField(160, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(24, 24, 24, CELL);
    mini.fillBox(2, 2, 2, 18, 18, 18, "wood");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 2 - fr.comLocal.z };
    sys.add(fr);
    const body = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3 }> }).bodies[0]!;
    return { sys, body };
  };
  it("zwykły spadek nie zgłasza ekstremów", () => {
    setExtremeSink((e) => events.push(e));
    const { sys } = make();
    for (let i = 0; i < 60; i++) sys.update(1 / 60);
    expect(events).toEqual([]);
  });
  it("zbyt duża prędkość jest zgłaszana i ucinana, a ciało z NaN usuwane", () => {
    setExtremeSink((e) => events.push(e));
    const a = make();
    a.body.v.set(0, 300, 0);
    a.sys.update(1 / 60);
    expect(events.some((e) => e.name.includes("prędkość liniowa"))).toBe(true);
    expect(a.body.v.length()).toBeLessThanOrEqual(80 + 1e-6 + 9.81); // ucięta do 80 m/s (+ grawitacja z kroku)
    const b = make();
    b.body.pos.set(NaN, 3, 2);
    b.sys.update(1 / 60);
    expect(events.some((e) => e.name.includes("pozycja skończona"))).toBe(true);
    expect(b.sys.count).toBe(0);
  });
});

describe("prędkość kątowa: granica z prędkości punktów ciała, nie z promienia obejmującego", () => {
  const spin = (axis: THREE.Vector3): number => {
    events.length = 0;
    setExtremeSink((e) => events.push(e));
    const f = new DensityField(200, 50, 200, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const mini = new DensityField(124, 6, 6, CELL); // pręt stalowy 3 m × 5 × 5 cm wzdłuż x
    mini.fillBox(2, 2, 2, 122, 4, 4, "steel");
    const frag = fragmentFromField(mini, mats);
    frag.origin = { x: 1, y: 0.9, z: 2.5 };
    sys.add(frag, new THREE.Vector3());
    const b = (sys as unknown as { bodies: Array<{ w: THREE.Vector3 }> }).bodies[0]!;
    b.w.copy(axis).multiplyScalar(90);
    sys.update(1 / 60);
    return events.filter((e) => e.name.startsWith("ciało: prędkość kątowa")).length;
  };
  it("pręt 3 m kręcący się wokół własnej osi z 90 rad/s (punkty ok. 3 m/s) nie jest ekstremum, koziołkujący z 90 rad/s (końce 135 m/s) jest", () => {
    expect(spin(new THREE.Vector3(1, 0, 0))).toBe(0);
    expect(spin(new THREE.Vector3(0, 0, 1))).toBeGreaterThan(0);
  });
});
