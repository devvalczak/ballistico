import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AXIAL_MASS_FACTOR, BEND_MASS_FACTOR, axialStiffness, cantileverBendStiffness, contactStiffness, impactForce, materialMap, plasticBendAngle, plasticMoment } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField, ISO, ISO_D } from "../src/world/field";
import { CELL, IMPACT_FENCE, buildImpactPiece, buildRangeLab, impactDropPoints, impactFenceTop } from "../src/world/scene";

const mats = materialMap();

interface Rig {
  sys: FragmentSystem;
  f: DensityField;
  bodies: () => Array<{ frag: { mass: number; field: DensityField } }>;
  fenceSolid: () => number;
  fenceBefore: number;
}

/** Płot z betonu (1 m wysokości, 15 cm grubości, wzdłuż x) na gruncie i długi element nad nim, poprzecznie do płotu. */
function drop(material: string, side: number, length: number, height: number, onFence = true): Rig {
  const f = new DensityField(180, 120, 180, CELL);
  f.fillBox(1, 1, 1, 179, 10, 179, "soil");
  const top = onFence ? 50 * CELL : 10 * CELL;
  if (onFence) f.fillBox(50, 10, 78, 90, 50, 84, "concrete");
  const fenceSolid = () => {
    let n = 0;
    for (let k = 78; k <= 84; k++) for (let j = 10; j <= 50; j++) for (let i = 50; i <= 90; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++;
    return n;
  };
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = mats;
  const s = Math.round(side / CELL), L = Math.round(length / CELL);
  const mini = new DensityField(s + 4, s + 4, L + 4, CELL);
  mini.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + L, material);
  const frag = fragmentFromField(mini, mats);
  frag.origin = { x: 70 * CELL - (s * CELL) / 2, y: top + height, z: 81 * CELL - (L * CELL) / 2 };
  const fenceBefore = fenceSolid();
  sys.add(frag, new THREE.Vector3());
  const list = () => (sys as unknown as { bodies: Array<{ frag: { mass: number; field: DensityField }; w: THREE.Vector3 }> }).bodies;
  list()[0]!.w.set(0, 0, 0); // addBody nadaje losowy obrót (w grze: przechył przy lądowaniu); testy muszą być powtarzalne
  return { sys, f, bodies: list, fenceSolid, fenceBefore };
}

function run(sys: FragmentSystem, seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 240) sys.update(1 / 240);
}

describe("udar: wzory", () => {
  it("siła hamowania rośnie z prędkością i sztywnością, a miękki cel ją ogranicza", () => {
    const k = cantileverBendStiffness(30e9, 0.2 ** 4 / 12, 1.5);
    const hard = impactForce(6, k, BEND_MASS_FACTOR * 150, contactStiffness(30e9), Infinity);
    const soft = impactForce(6, k, BEND_MASS_FACTOR * 150, contactStiffness(0.05e9), Infinity);
    expect(hard).toBeGreaterThan(soft);
    expect(impactForce(3, k, BEND_MASS_FACTOR * 150, contactStiffness(30e9), Infinity)).toBeCloseTo(hard / 2, -2);
    expect(axialStiffness(30e9, 0.04, 1.5)).toBeGreaterThan(k);
    expect(AXIAL_MASS_FACTOR).toBeGreaterThan(0);
  });
  it("kąt zgięcia plastycznego = energia / moment plastyczny", () => {
    const z = 0.05 * 0.05 ** 2 / 6;
    const mp = plasticMoment(250e6, z);
    expect(mp).toBeCloseTo(1.5 * 250e6 * z, 3);
    expect(plasticBendAngle(580, mp)).toBeCloseTo(580 / mp, 6);
  });
});

describe("udar: słup spada na płot", () => {
  it("betonowy słup 3 m z 2 m łamie się, a płot traci tylko trochę", () => {
    const r = drop("concrete", 0.2, 3, 2);
    run(r.sys, 0.75); // krótko po udarze (t ≈ 0,65 s), zanim kawałki osiądą i wtopią się w płot
    expect(r.bodies().length).toBeGreaterThanOrEqual(2);
    const lost = (r.fenceBefore - r.fenceSolid()) / r.fenceBefore;
    expect(lost).toBeGreaterThan(0);
    expect(lost).toBeLessThan(0.1);
    expect(r.sys.impactLog.some((e) => e.sections.some((s) => s.effect === "cut"))).toBe(true);
  });
  // W grze analiza przekrojów po udarze idzie w plastrach po kilka ms na klatkę (budżet solvera), bo duże ciało to 30–100 ms naraz.
  // Wynik (w układzie pola ciała) stosuje się kilka klatek później: słup nadal pęka, pomiar czasu klatek: docs/TEST-RESULTS.md.
  it("z budżetem czasu (gra) analiza udaru rozkłada się na klatki, a słup i tak pęka", () => {
    const r = drop("concrete", 0.2, 3, 2);
    r.sys.stepBudgetMs = 6;
    for (let t = 0; t < 1.2; t += 1 / 60) r.sys.update(1 / 60);
    expect(r.sys.impactLog.some((e) => e.sections.some((s) => s.effect === "cut"))).toBe(true);
    expect(r.bodies().length).toBeGreaterThanOrEqual(2);
  });
  it("stalowy pręt 3 m z 2 m zgina się, ale nie pęka", () => {
    const r = drop("steel", 0.04, 3, 2);
    run(r.sys, 0.9); // zaraz po udarze (t ≈ 0,65 s), zanim zgięty pręt się uspokoi i wtopi w świat
    expect(r.bodies().length).toBe(1);
    const log = r.sys.impactLog.flatMap((e) => e.sections);
    expect(log.some((s) => s.effect === "bend")).toBe(true);
    expect(log.some((s) => s.effect === "cut")).toBe(false);
    const fl = r.bodies()[0]!.frag.field;
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let k = 0; k < fl.nz; k++) for (let j = 0; j < fl.ny; j++) for (let i = 0; i < fl.nx; i++) if (fl.dens[fl.idx(i, j, k)]! >= ISO_D) { lo = [Math.min(lo[0]!, i), Math.min(lo[1]!, j)]; hi = [Math.max(hi[0]!, i), Math.max(hi[1]!, j)]; }
    // Prosty pręt ma ~5 cm w poprzek (układ ciała bywa obrócony wokół osi pręta); po zgięciu końce wychodzą wyraźnie poza ten pas.
    expect(Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!) * CELL).toBeGreaterThan(0.07);
  });
  it("niski spadek nie łamie słupa", () => {
    const r = drop("concrete", 0.2, 3, 0.1);
    run(r.sys, 0.4); // zaraz po lądowaniu, zanim spoczywający słup wtopi się w świat
    expect(r.bodies().length).toBe(1);
    run(r.sys, 3);
    expect(r.bodies().length).toBeLessThanOrEqual(1); // nigdy nie pęka na kawałki
    expect(r.sys.impactLog.some((e) => e.sections.some((x) => x.effect === "cut"))).toBe(false);
  });
  it("spadek na miękki grunt nie łamie słupa płasko leżącego", () => {
    const r = drop("concrete", 0.2, 3, 2, false);
    run(r.sys, 3);
    expect(r.sys.impactLog.some((e) => e.sections.some((x) => x.effect === "cut"))).toBe(false);
  });
});

describe("udar: stoisko UDAR na mapie", () => {
  it("słup betonowy pęka, a stalowy pręt się zgina (ten sam spadek 2 m na płot)", () => {
    const f = buildRangeLab();
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    for (const p of impactDropPoints()) {
      const frag = fragmentFromField(buildImpactPiece(p.material, p.side), mats);
      const c = frag.comLocal;
      frag.origin = { x: p.x - c.x, y: impactFenceTop() + IMPACT_FENCE.drop + p.side / 2 - c.y, z: p.z - c.z };
      sys.add(frag);
    }
    (sys as unknown as { bodies: Array<{ w: THREE.Vector3 }> }).bodies.forEach((b) => b.w.set(0, 0, 0));
    run(sys, 1);
    const effects = sys.impactLog.flatMap((e) => e.sections.map((x) => x.effect));
    expect(effects).toContain("cut");
    expect(effects).toContain("bend");
    const bodies = (sys as unknown as { bodies: Array<{ frag: { mass: number } }> }).bodies;
    // Pręt stalowy (~59 kg) zostaje jednym ciałem; beton rozpada się na kilka.
    expect(bodies.filter((b) => b.frag.mass > 50 && b.frag.mass < 70).length).toBe(1);
  });
});

describe("nośność gruntu (Prandtl–Terzaghi, grunt spoisty φ = 0)", () => {
  it("q_ult = (π + 2)·c = 5,14·c, c = q_u/2: q_u = 100 kPa daje 257 kPa; siła graniczna = q_ult·pole", async () => {
    const { BEARING_NC, soilBearingCapacityPa, maxSoilContactForce } = await import("../src/core/collision");
    expect(BEARING_NC).toBeCloseTo(5.14, 2);
    expect(soilBearingCapacityPa(100e3)).toBeCloseTo(257e3, -3);
    expect(maxSoilContactForce(soilBearingCapacityPa(100e3), 0.5)).toBeCloseTo(128.5e3, -2);
    expect(maxSoilContactForce(-1, 1)).toBe(0);
  });
  it("grunt w grze (q_u = 0,3 MPa): nośność 0,77 MPa, czyli stopa 20×20 cm przenosi najwyżej ok. 31 kN (3,1 t)", async () => {
    const { soilBearingCapacityPa, maxSoilContactForce } = await import("../src/core/collision");
    const soil = mats.get("soil")!;
    const q = soilBearingCapacityPa(soil.compMPa! * 1e6);
    expect(q).toBeGreaterThan(0.7e6);
    expect(q).toBeLessThan(0.85e6);
    expect(maxSoilContactForce(q, 0.04)).toBeGreaterThan(28e3);
    expect(maxSoilContactForce(q, 0.04)).toBeLessThan(34e3);
  });
});

describe("udar o grunt: siła styku ograniczona nośnością gruntu", () => {
  it("słup betonowy 20×20 cm × 3 m uderzający pionowo z 7 m/s w grunt: siła hamowania to najwyżej nośność gruntu × pole (31 kN), więc naprężenie ściskające jest kilka razy mniejsze niż bez limitu", async () => {
    const { scanSections } = await import("../src/world/structure");
    const { soilBearingCapacityPa, maxSoilContactForce } = await import("../src/core/collision");
    const f = new DensityField(60, 200, 60, CELL);
    f.fillBox(20, 10, 20, 28, 130, 28, "concrete"); // 20×20 cm, 3 m: samo ciało (jak pole ciała w grze), podpora to okolica punktów styku
    const pts: Array<{ x: number; y: number; z: number }> = [];
    for (let k = 20; k < 28; k++) for (let i = 20; i < 28; i++) pts.push({ x: (i + 0.5) * CELL, y: 10 * CELL, z: (k + 0.5) * CELL });
    const bounds = { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 };
    const cap = maxSoilContactForce(soilBearingCapacityPa(mats.get("soil")!.compMPa! * 1e6), 0.04);
    const run = (maxForceN?: number) => scanSections(f, bounds, mats, 0.0001, 10, 0, {
      anchors: { points: pts, radius: 0.05 },
      impact: { dir: { x: 0, y: -1, z: 0 }, speed: 7, targetYoungPa: 5e7, maxForceN },
    }).reduce((m, s) => Math.max(m, s.neck.ratio), 0);
    const free = run(), capped = run(cap);
    expect(free).toBeGreaterThan(0.05); // udar jest liczony (siła rzędu 200 kN)
    expect(capped).toBeLessThan(0.6 * free);
    expect(capped).toBeLessThan(0.1); // 31 kN / 0,04 m² = 0,8 MPa wobec 35 MPa
  });
});

describe("udar nie zależy od tempa klatek", () => {
  it("słup betonowy L6 z 2 m na płot: te same części przy 60, 30 i 10 Hz (udar rozpatrywany w kroku, w którym mija okno)", async () => {
    const { levelById, sceneParams } = await import("../src/world/levels");
    const L = levelById("l6")!;
    const parts = (dt: number): string => {
      const b = L.build("fence", sceneParams(L, "fence"));
      const f = b.field;
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      sys.materials = mats;
      const sp = b.spawn![0]!;
      const frag = fragmentFromField(sp.mini, mats);
      frag.origin = { ...sp.origin };
      sys.add(frag, new THREE.Vector3());
      const list = () => (sys as unknown as { bodies: Array<{ frag: { mass: number }; w: THREE.Vector3 }> }).bodies;
      list()[0]!.w.set(0, 0, 0); // bez losowego obrotu przy dodaniu
      // Ten sam czas symulacji (przy 10 Hz klatka daje najwyżej 8 kroków po 1/240 s, więc zegar symulacji idzie wolniej niż ścienny).
      while ((sys as unknown as { clock: number }).clock < 2.5) sys.update(dt);
      return list().map((x) => x.frag.mass.toFixed(1)).sort().join(",");
    };
    const at60 = parts(1 / 60);
    expect(at60.split(",").length).toBeGreaterThan(1); // pęka
    expect(parts(1 / 30)).toBe(at60);
    expect(parts(0.1)).toBe(at60);
  });
});
