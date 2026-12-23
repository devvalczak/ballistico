import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { extreme, setExtremeSink, type ExtremeEvent } from "../src/core/extremes";
import { FragmentSystem } from "../src/render/fragments";
import { materialMap } from "../src/core";
import { fragmentFromField } from "../src/world/detach";
import type { Fragment } from "../src/world/detach";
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

describe("ekstrema ruchu zależne od masy: energia z niczego, spadek wolniejszy niż g, przenikanie, tempo symulacji", () => {
  type B = { v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3; id: number; frag: { mass: number } };
  /** Ściana 1,0 × 2,0 × 0,15 m (beton, 720 kg; wymiary w węzłach pola CELL) albo cegła; teren: płyta gruntu pod spodem (opcjonalnie). */
  const make = (box: [number, number, number], mat = "concrete", ground = false) => {
    events.length = 0;
    setExtremeSink((e) => events.push(e));
    const f = new DensityField(240, 200, 240, CELL); // 6 × 5 × 6 m przy CELL = 2,5 cm
    if (ground) f.fillBox(0, 0, 0, 240, 20, 240, "soil"); // grunt do 0,5 m
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const add = (x: number, y: number, z: number): B => {
      const mini = new DensityField(box[0] + 4, box[1] + 4, box[2] + 4, CELL);
      mini.fillBox(2, 2, 2, box[0] + 2, box[1] + 2, box[2] + 2, mat);
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
      sys.add(fr, new THREE.Vector3());
      const bs = (sys as unknown as { bodies: B[] }).bodies;
      return bs[bs.length - 1]!;
    };
    return { sys, f, add };
  };
  const names = () => [...new Set(events.map((e) => e.name))];

  it("ciężka ściana spadająca swobodnie i kopnięta pociskiem (energia z zewnątrz) nie zgłasza niczego", () => {
    const { sys, add } = make([40, 80, 6]);
    const b = add(3, 3, 3);
    expect(b.frag.mass).toBeGreaterThan(500);
    for (let i = 0; i < 20; i++) sys.update(1 / 60);
    sys.kick(b.id, b.pos.clone().add(new THREE.Vector3(0.4, 0.8, 0)), new THREE.Vector3(0, 0, 1), 400);
    for (let i = 0; i < 10; i++) sys.update(1 / 60);
    expect(names()).toEqual([]);
  });

  it("ściana, która sama z siebie dostaje 15 m/s i 4 rad/s (energia spoza fali, pocisku i kontaktów), zgłasza „energię z niczego”; cegła z 2 m/s nie", () => {
    const heavy = make([40, 80, 6]);
    const w = heavy.add(3, 3, 3);
    heavy.sys.update(1 / 60);
    // Pęd bez źródła w trakcie klatki (jak solver pompujący energię): bilans klatki to wychwytuje.
    const sysAny = heavy.sys as unknown as { beginEnergyFrame: () => void; checkEnergy: (dt: number) => void; clock: number };
    sysAny.beginEnergyFrame();
    w.v.y += 15; w.w.z += 4; sysAny.clock += 1 / 60;
    sysAny.checkEnergy(1 / 60);
    expect(events.some((e) => e.name.startsWith("ciało: energia z niczego") && (e.detail as { mass: number }).mass > 500)).toBe(true);
    expect(events.some((e) => e.name.startsWith("ciała: energia z niczego"))).toBe(true);
    const light = make([5, 2, 2], "brick");
    const c = light.add(3, 3, 3);
    light.sys.update(1 / 60);
    const s2 = light.sys as unknown as typeof sysAny;
    s2.beginEnergyFrame();
    c.v.y += 0.002; s2.clock += 1 / 60; // szum numeryczny: kilka mJ
    s2.checkEnergy(1 / 60);
    expect(names()).toEqual([]);
  });

  it("ciało w powietrzu spadające wolniej niż g (np. hamowane bez kontaktu) zgłasza „przyspieszenie spadku / g”", () => {
    const { sys, add } = make([4, 4, 4], "brick");
    const b = add(3, 3.5, 3);
    for (let i = 0; i < 6; i++) sys.update(1 / 60); // zwykły spadek: nic
    expect(names()).toEqual([]);
    // Klatka, w której ciało spada z 0,3 g (hamowanie bez żadnego kontaktu, jak błąd solvera): 4 kroki po 1/240 s.
    const s = sys as unknown as { beginEnergyFrame: () => void; checkEnergy: (dt: number) => void; clock: number };
    s.beginEnergyFrame();
    (b as unknown as { steps: number }).steps = 4;
    b.v.y -= 0.3 * 9.81 * 4 / 240; s.clock += 4 / 240;
    s.checkEnergy(1 / 60);
    expect(events.some((e) => e.name === "ciało swobodne: przyspieszenie spadku / g" && e.value < 0.5)).toBe(true);
  });

  it("ciało trzymane w gruncie i dwa ciała nałożone na siebie dłużej niż 0,25 s zgłaszają przenikanie", () => {
    const { sys, add } = make([8, 8, 8], "concrete", true);
    const a = add(3, 0.25, 3); // kostka 20 cm cała w gruncie (powierzchnia 0,5 m)
    const b1 = add(4.5, 3, 4.5), b2 = add(4.55, 3.02, 4.5);
    for (let i = 0; i < 30; i++) {
      sys.update(1 / 60);
      a.pos.set(3, 0.25, 3); a.v.set(0, 0, 0);
      b1.pos.set(4.5, 3, 4.5); b2.pos.set(4.55, 3.02, 4.5); b1.v.set(0, 0, 0); b2.v.set(0, 0, 0);
    }
    expect(names()).toContain("ciało: przenikanie w teren [s]");
    expect(names()).toContain("ciało: przenikanie przez inne ciało [s]");
  });

  it("budżet kroków ucinający czas symulacji przy spadających ciałach zgłasza spowolnienie (ciała opadają jak w zwolnionym tempie)", () => {
    const { sys, add } = make([4, 4, 4], "brick");
    add(3, 3.5, 3);
    sys.stepBudgetMs = 1e-9; // po pierwszym kroku budżet przekroczony: 1 krok z 4 na klatkę
    for (let i = 0; i < 40; i++) sys.update(1 / 60);
    expect(names()).toContain("ciała: tempo symulacji przy spadku (czas symulacji / czas gry, ok. 0,5 s)");
  });
});

describe("prędkość ponad bezpiecznikiem kroku: zgłoszenie wskazuje ścieżkę spoza solvera", () => {
  it("ω ustawione poza krokiem i klatka bez kroku: zgłoszenie z `lastWrite` i `stepsThisFrame` = 0", () => {
    events.length = 0;
    setExtremeSink((e) => events.push(e));
    const f = new DensityField(160, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(12, 12, 12, CELL);
    mini.fillBox(2, 2, 2, 10, 10, 10, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 2, y: 2, z: 2 };
    sys.add(fr, new THREE.Vector3());
    const b = (sys as unknown as { bodies: Array<{ id: number; pos: THREE.Vector3; w: THREE.Vector3 }> }).bodies[0]!;
    sys.update(1 / 60);
    expect(events).toEqual([]);
    sys.kick(b.id, b.pos.clone().add(new THREE.Vector3(0, 0.1, 0)), new THREE.Vector3(1, 0, 0), 1e4); // absurdalny pęd poza solverem
    sys.stepBudgetMs = 0; // klatka bez kroku: ciało nie przechodzi przez bezpiecznik
    sys.update(1 / 60);
    const e = events.find((x) => x.name.startsWith("ciało: prędkość ponad bezpiecznikiem kroku"));
    expect(e).toBeTruthy();
    expect((e!.detail as { lastWrite: string }).lastWrite).toMatch(/^kick/);
    expect((e!.detail as { stepsThisFrame: number }).stepsThisFrame).toBe(0);
  });
});

describe("ubytek materiału bez oddzielenia części: masa, środek masy i bezwładność od nowa", () => {
  it("ciało, któremu wycięto połowę, waży połowę, a nowy środek masy ma prędkość swojego punktu bryły (v + ω × d)", () => {
    const f = new DensityField(160, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const mini = new DensityField(44, 12, 12, CELL);
    mini.fillBox(2, 2, 2, 42, 10, 10, "brick"); // belka 1,0 × 0,2 × 0,2 m
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 2, y: 2, z: 2 };
    sys.add(fr, new THREE.Vector3());
    type B = { id: number; pos: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; q: THREE.Quaternion; frag: Fragment; invMass: number };
    const b = (sys as unknown as { bodies: B[] }).bodies[0]!;
    const m0 = b.frag.mass, com0 = b.pos.clone();
    b.v.set(0, 0, 0); b.w.set(0, 0, 2); // obrót wokół osi z
    const fld = b.frag.field;
    for (let k = 0; k < fld.nz; k++) for (let j = 0; j < fld.ny; j++) for (let i = 22; i < fld.nx; i++) fld.density[fld.idx(i, j, k)] = 0; // prawa połowa znika
    expect(sys.split(b.id, mats)).toBe(true);
    expect(b.frag.mass).toBeCloseTo(m0 / 2, 0);
    expect(b.invMass).toBeCloseTo(1 / b.frag.mass, 6);
    const d = b.pos.clone().sub(com0); // środek masy przesunął się o ok. 25 cm w −x
    expect(d.x).toBeLessThan(-0.2);
    const expected = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 2), d);
    expect(b.v.distanceTo(expected)).toBeLessThan(1e-9);
  });
});

describe("zrzut do odtworzenia (render/replay.ts, tools/replay.ts)", () => {
  it("ekstremum ciała daje zrzut klatki, a odtworzenie ze zrzutu powtarza tę klatkę (wycinek terenu, kilka ciał na sobie)", async () => {
    setExtremeSink((e) => events.push(e));
    const f = new DensityField(160, 60, 160, CELL);
    f.fillBox(0, 0, 0, 160, 8, 160, "concrete"); // grunt do y = 0,2 m
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const brick = (x: number, y: number, z: number): void => {
      const mini = new DensityField(16, 12, 12, CELL);
      mini.fillBox(2, 2, 2, 13, 9, 9, "brick");
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
      sys.add(fr);
    };
    brick(2, 0.3, 2); brick(2.05, 0.5, 2); brick(2.5, 0.3, 2.1);
    for (let i = 0; i < 30; i++) sys.update(1 / 60);
    const dumps: Array<Promise<import("../src/render/replay").ReplayDump>> = [];
    sys.onReplay = (p) => dumps.push(p);
    type B = { id: number; pos: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3 };
    const bodies = (sys as unknown as { bodies: B[] }).bodies;
    sys.kick(bodies[1]!.id, bodies[1]!.pos.clone(), new THREE.Vector3(0, 1, 0), 4000); // ponad 100 m/s: ekstremum prędkości
    sys.update(1 / 60);
    expect(dumps.length).toBe(1);
    const d = JSON.parse(JSON.stringify(await dumps[0]!)) as import("../src/render/replay").ReplayDump;
    expect(d.extreme.bodyId).toBe(bodies[1]!.id);
    expect(d.bodies.length).toBe(3); // stykające się ciała w grupie
    expect(d.events.some((e) => e.what.startsWith("kick"))).toBe(true);
    expect(Object.keys(d.contacts).length).toBeGreaterThan(0);
    // Odtworzenie w nowym układzie: położenia po klatce te same (z dokładnością do przesunięcia wycinka terenu).
    const terrain = await (await import("../src/render/replay")).unpackField(d.terrain.field);
    const sys2 = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => terrain, () => {});
    sys2.materials = mats;
    const warn = await sys2.restoreReplay(d);
    expect(warn).toEqual([]);
    sys2.update(d.frame.dt);
    const c = CELL, ox = d.terrain.i0 * c, oy = d.terrain.j0 * c, oz = d.terrain.k0 * c;
    for (const b of bodies) {
      const r = (sys2 as unknown as { bodies: B[] }).bodies.find((x) => x.id === b.id)!;
      expect(Math.abs(r.pos.x + ox - b.pos.x) + Math.abs(r.pos.y + oy - b.pos.y) + Math.abs(r.pos.z + oz - b.pos.z)).toBeLessThan(1e-4);
      expect(r.w.distanceTo(b.w)).toBeLessThan(1e-3);
    }
  });
});

describe("sprzężenie jednostronne decyduje para ciał (zrzut z gry: kostka 122,7 kg na złamanej desce, logs/ 2026-12-23 18:48)", () => {
  it("kostka na kawałku deski o stykach sprzecznych kierunków nie dostaje energii z niczego", async () => {
    setExtremeSink((e) => events.push(e));
    const { readFileSync } = await import("node:fs");
    const { unpackField } = await import("../src/render/replay");
    const d = JSON.parse(readFileSync("tests/fixtures/replay-beam-cube-pump.json", "utf8")) as import("../src/render/replay").ReplayDump;
    const terrain = await unpackField(d.terrain.field);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => terrain, () => {});
    sys.materials = mats;
    await sys.restoreReplay(d);
    type B = { id: number; v: THREE.Vector3; w: THREE.Vector3 };
    let vmax = 0;
    for (let f = 0; f < 30; f++) {
      sys.update(d.frame.dt);
      sys.stepLimit = Infinity;
      const cube = (sys as unknown as { bodies: B[] }).bodies.find((b) => b.id === d.extreme.bodyId)!;
      vmax = Math.max(vmax, cube.v.length());
    }
    // Dawniej (styki pary raz jednostronne, raz dwustronne) kostka ruszała w jednym kroku z 0,96 m/s w górę (+101 J).
    expect(vmax).toBeLessThan(0.1);
    expect(events.filter((e) => e.name.includes("energia z niczego"))).toEqual([]);
  });

  // Zrzut z gry (logs/ 2026-12-23 19:48, ulica): dom 10,3 t oderwany w całości i belka 172 kg uśpiona pod nim. Ciało budzone w pętli kroku po tym,
  // jak dom przygotował z nim styki: w masie efektywnej styku belka była nieruchoma, w iteracjach dostawała impulsy jak ruchoma (długa, lekka:
  // ×300 na iterację). Gra (kolejność ciał wg powstania) dawała w jednym kroku 4,6·10¹⁸ N·s i wszystkie ciała przy bezpieczniku 100 m/s.
  it("ciało budzone w kroku nie rozbiega solvera (zrzut z gry: dom 10,3 t i uśpiona belka 172 kg, kolejność ciał jak w grze)", async () => {
    const events: { name: string }[] = [];
    setExtremeSink((e) => events.push(e));
    const { readFileSync } = await import("node:fs");
    const { unpackField } = await import("../src/render/replay");
    const d = JSON.parse(readFileSync("tests/fixtures/replay-house-beam-wake.json", "utf8")) as import("../src/render/replay").ReplayDump;
    const terrain = await unpackField(d.terrain.field);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => terrain, () => {});
    sys.materials = mats;
    await sys.restoreReplay(d);
    type B = { id: number; v: THREE.Vector3; w: THREE.Vector3 };
    let vmax = 0;
    for (let f = 0; f < 10; f++) {
      sys.update(d.frame.dt);
      for (const b of (sys as unknown as { bodies: B[] }).bodies) vmax = Math.max(vmax, b.v.length());
    }
    expect(vmax).toBeLessThan(1);
    expect(events.filter((e) => e.name.includes("energia z niczego") || e.name.includes("prędkość"))).toEqual([]);
  });
});
