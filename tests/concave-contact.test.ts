import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

/**
 * Styk z bryłą wklęsłą: cegła leży w otworze ramki i dotyka jej wewnętrznej krawędzi. Właściwy kierunek wypychania cegły z ramki
 * wskazuje do środka otworu, czyli w stronę środka masy ramki. Gdy styk odwracał każdą normalną skierowaną do środka masy drugiego ciała
 * (poprawka dla cienkich płyt), cegłę wpychało w ramkę: wnikała na całą głębokość i pełzła przez jej materiał (ulica, OG-7V, 2026-12-24:
 * belka w ścianie przesunięta o 42 cm w 2,5 s, sterta nie zasypiała, fizyka zwalniała do 0,1 tempa).
 */
const mats = materialMap();
type B = { id: number; pos: THREE.Vector3; asleep: boolean; meshPending?: boolean; deepStepB?: number };

function scene(gapCells: number) {
  const n = 140;
  const f = new DensityField(n, 24, n, CELL);
  f.fillBox(0, 0, 0, n, 8, n, "soil"); // grunt do y = 0,2 m
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = mats;
  // Ramka 3 m × 3 m z otworem 0,5 m przy jednym boku, grubość 10 cm (drewno), leży na gruncie. Duża bryła ma rzadkie próbki
  // do styku z innymi ciałami (512 na całą ramkę, co ok. 10 cm), więc cegłę od krawędzi odpychają głównie jej własne próbki.
  const fr = new DensityField(124, 8, 124, CELL);
  fr.fillBox(2, 2, 2, 122, 6, 12, "wood");
  fr.fillBox(2, 2, 32, 122, 6, 122, "wood");
  fr.fillBox(2, 2, 12, 12, 6, 32, "wood");
  fr.fillBox(32, 2, 12, 122, 6, 32, "wood");
  const frame = fragmentFromField(fr, mats);
  const floorY = 7.5 * CELL - 1.5 * CELL + 0.001; // powierzchnia gruntu (węzły 0..7) minus pół komórki pod dolnymi węzłami bryły
  frame.origin = { x: 0.3, y: floorY, z: 0.3 };
  // Cegła 20 × 10 × 10 cm w otworze, dosunięta do krawędzi otworu od strony −x (odstęp gapCells komórek; ujemny = zachodzi).
  const br = new DensityField(12, 8, 8, CELL);
  br.fillBox(2, 2, 2, 10, 6, 6, "brick");
  const brick = fragmentFromField(br, mats);
  brick.origin = { x: 0.3 + (10 + gapCells) * CELL, y: floorY, z: 0.3 + 18 * CELL };
  sys.add(frame);
  sys.add(brick);
  const bodies = (sys as unknown as { bodies: B[] }).bodies;
  bodies.forEach((b) => { b.meshPending = false; });
  return { sys, frame: bodies[0]!, brick: bodies[1]! };
}

describe("styk z bryłą wklęsłą (cegła w otworze ramki)", () => {
  for (const gap of [0, -0.4]) {
    it(`cegła przy wewnętrznej krawędzi (odstęp ${gap} komórki) nie jest wpychana w ramkę i zasypia`, () => {
      const { sys, frame, brick } = scene(gap);
      const b0 = brick.pos.clone(), f0 = frame.pos.clone();
      let deep = 0;
      for (let i = 0; i < 180; i++) { sys.update(1 / 60); deep += brick.deepStepB ?? 0; brick.deepStepB = 0; }
      if (process.env.DBG) console.log(gap, "dx", (brick.pos.x - b0.x).toFixed(4), "dy", (brick.pos.y - b0.y).toFixed(4), "deep", deep, "frame", frame.pos.distanceTo(f0).toFixed(4), brick.asleep, frame.asleep);
      // Wypchnięcie z zachodzenia to najwyżej kilka mm do środka otworu (+x); w stronę ramki (−x) cegła nie może się przesunąć.
      expect(brick.pos.x - b0.x).toBeGreaterThan(-0.003);
      expect(Math.abs(brick.pos.x - b0.x)).toBeLessThan(0.02);
      expect(frame.pos.distanceTo(f0)).toBeLessThan(0.01);
      expect(deep).toBe(0);
      expect(brick.asleep && frame.asleep).toBe(true);
    });
  }
});

describe("ciało sztywne to jedna spójna bryła", () => {
  it("kawałek z rozłącznymi częściami dzieli się na osobne ciała, a okruchy znikają jako pył", () => {
    const f = new DensityField(80, 40, 80, CELL);
    f.fillBox(0, 0, 0, 80, 8, 80, "soil");
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    // Dwie cegły 20 × 10 × 10 cm w odstępie 1 m i trzy pojedyncze węzły (okruchy) daleko od nich, w jednym polu kawałka.
    const m = new DensityField(60, 10, 30, CELL);
    m.fillBox(2, 2, 2, 10, 6, 6, "brick");
    m.fillBox(48, 2, 2, 56, 6, 6, "brick");
    m.fillBox(30, 2, 25, 31, 3, 26, "brick");
    m.fillBox(20, 7, 20, 21, 8, 21, "brick");
    m.fillBox(40, 3, 15, 41, 4, 16, "brick");
    const fr = fragmentFromField(m, mats);
    fr.origin = { x: 0.2, y: 0.5, z: 0.5 };
    const massAll = fr.mass;
    expect(sys.add(fr)).toBe(true);
    const bodies = (sys as unknown as { bodies: Array<{ frag: { mass: number }; radius: number; pos: THREE.Vector3 }> }).bodies;
    expect(bodies.length).toBe(2);
    for (const b of bodies) expect(b.radius).toBeLessThan(0.2); // promień cegły, nie całego pola
    const brickKg = bodies[0]!.frag.mass;
    expect(bodies[1]!.frag.mass).toBeCloseTo(brickKg, 3);
    expect(2 * brickKg).toBeLessThan(massAll); // okruchy (3 węzły) odpadły jako pył
    // Każda cegła została w swoim miejscu świata (środek masy pierwszej: origin + (2..9) · komórka ≈ 0,2 + 5,5 · 0,025).
    const xs = bodies.map((b) => b.pos.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0.2 + 5.5 * CELL, 2);
    expect(xs[1]).toBeCloseTo(0.2 + 51.5 * CELL, 2);
  });
});

describe("wykrywacz: duża bryła przenika przez sąsiada", () => {
  it("cegła tkwiąca wewnątrz płyty 400 kg zgłasza `duża bryła przenika przez sąsiada`, a cegła obok płyty nie", async () => {
    const { setExtremeSink } = await import("../src/core/extremes");
    const run = (inside: boolean): string[] => {
      const names: string[] = [];
      setExtremeSink((e) => names.push(e.name));
      const f = new DensityField(100, 60, 100, CELL);
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      sys.materials = mats;
      // Płyta 1,5 × 1,5 m, 10 cm (cegła, ok. 400 kg) i cegła 20 × 10 × 10 cm; bez gruntu, w powietrzu (spadają razem, bez styku z terenem).
      const pf = new DensityField(64, 8, 64, CELL);
      pf.fillBox(2, 2, 2, 62, 6, 62, "brick");
      const plate = fragmentFromField(pf, mats);
      plate.origin = { x: 0.2, y: 1.0, z: 0.2 };
      const bf = new DensityField(12, 8, 8, CELL);
      bf.fillBox(2, 2, 2, 10, 6, 6, "brick");
      const brick = fragmentFromField(bf, mats);
      brick.origin = inside ? { x: 0.2 + 20 * CELL, y: 1.0, z: 0.2 + 20 * CELL } : { x: 0.2 + 20 * CELL, y: 1.0 + 12 * CELL, z: 0.2 + 20 * CELL };
      sys.add(plate);
      sys.add(brick);
      (sys as unknown as { bodies: Array<{ meshPending?: boolean }> }).bodies.forEach((b) => { b.meshPending = false; });
      for (let i = 0; i < 30; i++) sys.update(1 / 60);
      setExtremeSink(null);
      return names;
    };
    expect(run(true)).toContain("ciało: duża bryła przenika przez sąsiada [s]");
    expect(run(false)).not.toContain("ciało: duża bryła przenika przez sąsiada [s]");
  });
});
