import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

// Z8 (2026-12-25): podpory uśpionego kawałka i faza szeroka par (`buildBroad`).
const mats = materialMap();
type B = { id: number; pos: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; asleep: boolean; meshPending?: boolean; wokeBy?: string; restOn: { bodies: Array<{ b: B }> } | null };
const bodiesOf = (sys: FragmentSystem) => (sys as unknown as { bodies: B[] }).bodies;

/** Pole 4 × 4 m z gruntem do 0,5 m (górna powierzchnia ok. 0,49 m) i kostki ceglane 25 cm w podanych środkach (m). */
const n = (m: number) => Math.round(m / CELL);
const scene = (at: Array<[number, number, number]>, size = 4) => {
  const f = new DensityField(n(size), n(3), n(size), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, n(0.5), f.nz - 1, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  for (const [x, y, z] of at) {
    const mini = new DensityField(14, 14, 14, CELL);
    mini.fillBox(2, 2, 2, 12, 12, 12, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
    sys.add(fr);
  }
  sys.materials = mats;
  return sys;
};
const run = (sys: FragmentSystem, s: number) => { for (let i = 0; i < Math.round(s * 60); i++) sys.update(1 / 60); };

describe("faza szeroka par (sortowanie po x)", () => {
  it("ten sam wynik co przegląd wszystkich par (położenia co do bitu)", () => {
    // Stos i rozrzucone kostki: pary bliskie, dalekie i przemiatanie przy upadku.
    const at: Array<[number, number, number]> = [];
    for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) at.push([1 + i * 0.26, 0.64 + k * 0.27, 2]);
    at.push([3.3, 1.5, 0.6], [0.5, 2.2, 3.4], [1.3, 1.6, 2.05]);
    const a = scene(at), b = scene(at);
    b.broadPhase = false;
    for (let t = 0; t < 4; t++) {
      run(a, 0.5); run(b, 0.5);
      const pa = bodiesOf(a).map((x) => x.pos.toArray()), pb = bodiesOf(b).map((x) => x.pos.toArray());
      expect(pa).toEqual(pb);
    }
    // Kostki leżą na gruncie i na sobie (styki były): żadna nie przeleciała przez grunt.
    for (const x of bodiesOf(a)) expect(x.pos.y).toBeGreaterThan(0.55);
  });
});

describe("podpory uśpionego kawałka (ruch sąsiada leżącego na nim go nie budzi)", () => {
  const settle = () => {
    // Kostka dolna na gruncie, górna na niej.
    const sys = scene([[2, 0.63, 2], [2, 0.885, 2]]);
    run(sys, 3);
    const [lo, hi] = bodiesOf(sys);
    return { sys, lo: lo!, hi: hi! };
  };
  it("dolna kostka nie liczy górnej jako podpory, górna liczy dolną", () => {
    const { lo, hi } = settle();
    expect(lo.asleep).toBe(true);
    expect(hi.asleep).toBe(true);
    expect(lo.restOn!.bodies.map((s) => s.b.id)).not.toContain(hi.id);
    expect(hi.restOn!.bodies.map((s) => s.b.id)).toContain(lo.id);
  });
  it("zdjęcie górnej kostki nie budzi dolnej; usunięcie dolnej budzi górną", () => {
    const { sys, lo, hi } = settle();
    // Górna kostka przesunięta w bok i w górę (jak zrzucona przez inny kawałek): dolna leży dalej.
    hi.pos.x += 0.3; hi.pos.y += 0.1; hi.asleep = false;
    run(sys, 0.5);
    expect(lo.asleep).toBe(true);
    // Druga para: usunięcie podpory (np. limit ciał rozsypał ją w pył) budzi kawałek, który na niej leżał.
    const s2 = settle();
    (s2.sys as unknown as { remove(b: B): void }).remove(s2.lo);
    run(s2.sys, 0.2);
    expect(s2.hi.asleep).toBe(false);
    expect(s2.hi.wokeBy).toMatch(/^podpora: #\d+ zniknęło/);
  });
});
