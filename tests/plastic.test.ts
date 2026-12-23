import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { DEFAULT_ULTIMATE_RATIO, RECT_SHAPE_FACTOR, ductileRupture, plasticRatio } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { detachOverloaded } from "../src/world/detach";
import { DensityField, materialIdFromIndex } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL / 2) * 2;

describe("przegub plastyczny: wzory", () => {
  it("przekrój prostokątny: M_p = 1,5·M_y; czyste rozciąganie N_y; interakcja M/M_p + (N/N_y)²", () => {
    const A = 0.005, h = 0.05, fy = 250e6, Z = A * h / 6;
    expect(RECT_SHAPE_FACTOR).toBe(1.5);
    expect(plasticRatio(A, h, 0, fy * Z, fy)).toBeCloseTo(1 / 1.5, 9); // M_y to 2/3 nośności plastycznej
    expect(plasticRatio(A, h, 0, 1.5 * fy * Z, fy)).toBeCloseTo(1, 9);
    expect(plasticRatio(A, h, fy * A, 0, fy)).toBeCloseTo(1, 9);
    expect(plasticRatio(A, h, 0.5 * fy * A, 0.75 * 1.5 * fy * Z, fy)).toBeCloseTo(0.25 + 0.75, 9);
    expect(ductileRupture(A, 400e6 * A, 400e6)).toBeCloseTo(1, 9);
    expect(ductileRupture(A, -1e6, 400e6)).toBe(0); // ściskanie nie zrywa
    expect(DEFAULT_ULTIMATE_RATIO).toBeGreaterThan(1);
  });
});

/** Wspornik 10 × 5 cm (płasko), długość 2 m, z betonowej ściany; na końcu klocek stalowy 40 cm w rzucie o masie `kg`. */
function cantilever(mat: string, kg: number, len = 2.0) {
  const f = new DensityField(n(len + 1.4), n(6.0), n(0.8), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, 8, f.nz - 1, "soil");
  const y0 = 8, z0 = n(0.3), root = n(0.3);
  f.fillBox(0 + 2, y0, 2, root, y0 + n(4.0), f.nz - 2, "concrete");
  const yA = y0 + n(3.2), x1 = root + n(len);
  f.fillBox(root - 4, yA, z0, x1, yA + n(0.05), z0 + n(0.1), mat);
  const side = n(0.4), hh = Math.max(2, Math.round(kg / 7850 / (0.4 * 0.3) / CELL / 2) * 2);
  f.fillBox(x1 - side, yA + n(0.05), z0 - n(0.1) , x1, yA + n(0.05) + hh, z0 + n(0.2), "steel");
  const b = { i0: x1 - 3, j0: yA + n(0.05) + hh - 2, k0: z0 - 2, i1: x1 - 1, j1: yA + n(0.05) + hh, k1: z0 + 2 };
  return { f, box: b };
}

describe("stal przeciążona zginaniem: zawias plastyczny zamiast pęknięcia", () => {
  it("wspornik stalowy ponad granicą plastyczności zwisa na zawiasie (neck), a beton o tym samym przekroju odpada (failed)", () => {
    // Stal 10 × 5 cm płasko: M_y = 250 MPa · 4,17e-5 m³ = 10,4 kNm; M_p = 15,6 kNm; ramię 1,8 m → 1,0 t daje ≈ 17,6 kNm (1,7 M_y, ok. 1,1 M_p).
    const s = cantilever("steel", 1000);
    const res = detachOverloaded(s.f, s.box, mats).filter((r) => r.kind === "fragment");
    const root = res.find((r) => r.kind === "fragment" && (r.neck ?? r.failed)!.load!.mode === "tension");
    expect(root).toBeTruthy();
    if (root?.kind !== "fragment") return;
    expect(root.failed).toBeUndefined();
    expect(root.neck).toBeTruthy();
    expect(root.neck!.ratio).toBeGreaterThan(1); // sprężysty zapas przekroczony
    const c = cantilever("concrete", 1000);
    const rc = detachOverloaded(c.f, c.box, mats).filter((r) => r.kind === "fragment");
    expect(rc.some((r) => r.kind === "fragment" && r.failed)).toBe(true);
  });

  it("zawias stalowy zgina się trwale (pozycja spoczynkowa podąża za obrotem), nie pęka od razu i zachowuje zgięcie", () => {
    const s = cantilever("steel", 900);
    const root = detachOverloaded(s.f, s.box, mats).find((r) => r.kind === "fragment" && r.neck && r.neck.load!.mode === "tension");
    if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
    const m = mats.get(materialIdFromIndex(root.neck.materialIdx))!, j = m.joint!;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => s.f, () => {});
    sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 230e6, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
    let bend = 0;
    for (let t = 0; t < 12; t += 1 / 120) { sys.update(1 / 120); bend = sys.jointInfo(1)?.bend ?? bend; }
    expect(sys.jointInfo(1)).not.toBeNull(); // nadal trzyma
    expect(bend).toBeGreaterThan(0.05); // wygięty trwale, nie tylko sprężyście
    expect(bend).toBeLessThan(1.3); // ale poniżej kąta zerwania
  });

  it("silne przeciążenie (ok. 4× nośności plastycznej, wspornik 3 m): przegub przekracza zdolność obrotu (`maxBendRad`) i kawałek się zrywa, a lekkie przeciążenie tylko zgina", () => {
    const run = (kg: number, len: number) => {
      const s = cantilever("steel", kg, len);
      const root = detachOverloaded(s.f, s.box, mats).find((r) => r.kind === "fragment" && (r.neck ?? r.failed)!.load!.mode === "tension");
      if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
      const m = mats.get(materialIdFromIndex(root.neck.materialIdx))!, j = m.joint!;
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => s.f, () => {});
      sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 230e6, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
      for (let t = 0; t < 12; t += 1 / 120) sys.update(1 / 120);
      return { bend: sys.jointInfo(1)?.bend ?? -1, ratio: root.neck.ratio };
    };
    const light = run(900, 2.0), heavy = run(2200, 3.0);
    expect(heavy.ratio).toBeGreaterThan(2 * light.ratio);
    expect(light.bend).toBeGreaterThan(0.05); // ≈ 1,1 M_p: zgina się i zatrzymuje, gdy ramię się skróci (cos kąta; z bezwładnością zatrzymanie przy M₀·sin θ = M_p·θ)
    expect(light.bend).toBeLessThan(1.3);
    expect(heavy.bend).toBe(-1); // 4 M_p: nie ma równowagi przed kątem granicznym
  });

describe("sprężyna zawiasu: ugięcie sprężyste wg M/k", () => {
  it("stalowy wspornik 2 m z klockiem 300 kg ugina się sprężyście o kilka stopni (M/k, k = 3EI/L), a nie o kilkanaście–kilkadziesiąt", () => {
    const s = cantilever("steel", 300, 2.0);
    const root = detachOverloaded(s.f, s.box, mats).find((r) => r.kind === "fragment" && r.neck && r.neck.load!.mode === "tension");
    if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
    const m = mats.get(materialIdFromIndex(root.neck.materialIdx))!, j = m.joint!;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => s.f, () => {});
    sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 230e6, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
    for (let t = 0; t < 8; t += 1 / 240) sys.update(1 / 240);
    const info = sys.jointInfo(1)!;
    expect(info.sag).toBeGreaterThan(0.01);
    expect(info.sag).toBeLessThan(0.25);
    expect(info.bend).toBeLessThan(0.01); // poniżej granicy plastyczności: bez trwałego zgięcia
  });
});
});

import { HARDEN_ROT_RAD, hardeningFactor } from "../src/core/section";
import { plasticStopAngle as stopAngle } from "../src/core/levels/plastic";
describe("umocnienie stali w przegubie plastycznym", () => {
  it("nośność rośnie liniowo od f_y do f_u wraz z obrotem plastycznym i nasyca się po HARDEN_ROT_RAD", () => {
    expect(hardeningFactor(250e6, 400e6, 0)).toBe(1);
    expect(hardeningFactor(250e6, 400e6, HARDEN_ROT_RAD / 2)).toBeCloseTo(1.3, 6);
    expect(hardeningFactor(250e6, 400e6, HARDEN_ROT_RAD)).toBeCloseTo(1.6, 6);
    expect(hardeningFactor(250e6, 400e6, 5)).toBeCloseTo(1.6, 6);
    expect(hardeningFactor(250e6, 250e6, 0.2)).toBe(1); // brak umocnienia
  });
  it("kąt zatrzymania z umocnieniem jest mniejszy niż przy idealnej plastyczności, a obciążenie ponad f_u/f_y·M_p zgina się ponad dwukrotnie bardziej (ramię maleje dopiero przy dużym kącie)", () => {
    const w = 15000, dx = 1, mp = 0.7 * w * dx; // M₀ = 1,43·M_p
    const pts = [{ weightN: w, dx, dy: 0 }];
    const ideal = stopAngle(pts, mp);
    const hard = stopAngle(pts, (rot) => mp * hardeningFactor(250e6, 400e6, rot));
    expect(hard).toBeLessThan(ideal);
    expect(hard).toBeGreaterThan(0);
    const heavy = [{ weightN: w * 1.3, dx, dy: 0 }]; // M₀ = 1,86·M_p > 1,6·M_p
    expect(stopAngle(heavy, (rot) => mp * hardeningFactor(250e6, 400e6, rot))).toBeGreaterThan(2 * hard);
  });
});

import { ductileRotationCapacity } from "../src/core/section";
describe("zdolność obrotu przegubu a rozciąganie osiowe", () => {
  it("bez rozciągania pełna zdolność, przy połowie wytrzymałości doraźnej połowa, przy zerwaniu zero", () => {
    expect(ductileRotationCapacity(1.3, 0)).toBe(1.3);
    expect(ductileRotationCapacity(1.3, 0.5)).toBeCloseTo(0.65, 9);
    expect(ductileRotationCapacity(1.3, 1)).toBe(0);
    expect(ductileRotationCapacity(1.3, 3)).toBe(0);
    expect(ductileRotationCapacity(1.3, -1)).toBe(1.3);
  });
});

describe("sprężyna zawiasu: całkowanie stabilne przy każdej sztywności", () => {
  it("sztywny zawias (√(k/I_min)·dt ≈ 4, ponad granicą jawnego Eulera) nie rozkołysuje ciała z niczego (logs/ 2026-12-23: ściana 468 kg, 65 rad/s)", () => {
    const s = cantilever("steel", 300);
    const root = detachOverloaded(s.f, s.box, mats).find((r) => r.kind === "fragment" && r.neck && r.neck.load!.mode === "tension");
    if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
    const m = mats.get(materialIdFromIndex(root.neck.materialIdx))!, j = m.joint!;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => s.f, () => {});
    sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 1e12, yieldPa: 1e12, ultimatePa: 1e12, maxBend: 10, held: () => true });
    const b = (sys as unknown as { bodies: Array<{ w: THREE.Vector3; invI: THREE.Vector3; joint: { stiffness: number; q0: THREE.Quaternion } | null }> }).bodies[0]!;
    const dt = 1 / 240, iMax = Math.max(b.invI.x, b.invI.y, b.invI.z);
    b.joint!.stiffness = (4 / dt) ** 2 / iMax; // najszybsza oś: √(k·I⁻¹)·dt = 4
    b.w.set(0.3, 0.3, 0.3);
    let wMax = 0;
    for (let t = 0; t < 2; t += 1 / 60) { sys.update(1 / 60); wMax = Math.max(wMax, b.w.length()); }
    expect(b.joint).not.toBeNull();
    expect(wMax).toBeLessThan(1); // drgania gasną; jawny Euler: 800 rad/s (bezpiecznik MAX_OMEGA)
  });
});

describe("zrzut do odtworzenia z ciałem na zawiasie (render/replay.ts)", () => {
  it("zawias z początku klatki jest zapisany i odtworzony: odtworzenie daje te same położenia i zgięcie przez 30 klatek", async () => {
    const s = cantilever("steel", 900);
    const root = detachOverloaded(s.f, s.box, mats).find((r) => r.kind === "fragment" && r.neck && r.neck.load!.mode === "tension");
    if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
    const m = mats.get(materialIdFromIndex(root.neck.materialIdx))!, j = m.joint!;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => s.f, () => {});
    sys.materials = mats;
    sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 230e6, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
    for (let i = 0; i < 40; i++) sys.update(1 / 60);
    const dumps: Array<Promise<import("../src/render/replay").ReplayDump>> = [];
    sys.onReplay = (p) => dumps.push(p);
    let asked = false;
    sys.onStepEnd = () => { if (!asked) { asked = true; (sys as unknown as { wantReplay: (n: string, v: number, id: number) => void }).wantReplay("test", 0, 1); } };
    sys.update(1 / 60);
    sys.onStepEnd = null;
    const track = (x: FragmentSystem, frames: number) => { const out: number[][] = []; for (let i = 0; i < frames; i++) { x.update(1 / 60); x.stepLimit = Infinity; const b = (x as unknown as { bodies: Array<{ pos: THREE.Vector3 }> }).bodies[0]!; out.push([b.pos.x, b.pos.y, b.pos.z, x.jointInfo(1)?.bend ?? -1]); } return out; };
    expect(dumps.length).toBe(1);
    const d = JSON.parse(JSON.stringify(await dumps[0]!)) as import("../src/render/replay").ReplayDump;
    expect(d.bodies[0]!.state.jointData).toBeTruthy();
    // Oryginał od początku zapisanej klatki: nowy układ z tego samego stanu co przed zrzutem.
    const { unpackField } = await import("../src/render/replay");
    const terrain = await unpackField(d.terrain.field);
    const sys2 = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => terrain, () => {});
    sys2.materials = mats;
    const warn = await sys2.restoreReplay(d);
    expect(warn.some((w) => w.includes("swobodne"))).toBe(false);
    const ox = d.terrain.i0 * CELL, oy = d.terrain.j0 * CELL, oz = d.terrain.k0 * CELL;
    // Klatka zrzutu w oryginale już się odbyła: porównujemy stan po niej (sys) z odtworzeniem tej klatki (sys2), potem kolejne klatki obu.
    const a = (sys as unknown as { bodies: Array<{ pos: THREE.Vector3 }> }).bodies[0]!.pos.clone();
    const r = track(sys2, 1)[0]!;
    expect(Math.abs(r[0]! + ox - a.x) + Math.abs(r[1]! + oy - a.y) + Math.abs(r[2]! + oz - a.z)).toBeLessThan(1e-4);
    const A = track(sys, 30), B = track(sys2, 30);
    for (let i = 0; i < 30; i++) {
      expect(Math.abs(B[i]![1]! + oy - A[i]![1]!)).toBeLessThan(1e-3);
      expect(Math.abs(B[i]![3]! - A[i]![3]!)).toBeLessThan(1e-3);
    }
  });
});
