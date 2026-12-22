import * as THREE from "three";
import { FragmentSystem } from "../../render/fragments";
import { G } from "../../core/levels/profile";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { fragmentFromField } from "../detach";
import { DensityField } from "../field";
import { C, MATS, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L14: wahadło (tarcza na łańcuchu). Teoria wahadła fizycznego: d = długość łańcucha + promień, I_p = m(r²/4 + d²), ω₀ = √(g·d/(r²/4 + d²)), T = 2π/ω₀;
 * uderzenie poziome pędem J w środek tarczy daje amplitudę kątową θ₀ = J·d/(I_p·ω₀). Pomiar: `FragmentSystem` (ciało na łańcuchu Verleta), kąt z pozycji ciała.
 */
const MATERIALS: Array<[string, string]> = [["steel", "stal"], ["wood", "drewno"], ["concrete", "beton"]];
interface P14 { mat: string; rCm: number; length: number; impulse: number }
const parse = (p: Params): P14 => ({ mat: String(p.mat), rCm: +p.rCm!, length: +p.length!, impulse: +p.impulse! });
const ANCHOR = { x: 1.5, y: 2.9, z: 1.5 };

function disc(p: P14): DensityField {
  const r = Math.round(p.rCm / 100 / C);
  const f = new DensityField(2 * r + 5, 2 * r + 5, 5 + 4, C);
  const c = r + 2;
  for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) if ((i - c) ** 2 + (j - c) ** 2 <= r * r) f.fillBox(i, j, 2, i + 1, j + 1, 3, p.mat);
  return f;
}
const rM = (p: P14): number => Math.round(p.rCm / 100 / C) * C;

function build(p: P14): BuiltLevel {
  const f = newField(3, 3.4, 3);
  f.fillBox(n(1.2), n(ANCHOR.y), n(1.2), n(1.8), n(ANCHOR.y) + 4, n(1.8), "steel"); // wysięgnik nad zaczepem
  const r = rM(p), mini = disc(p);
  const d = p.length + r;
  return {
    field: f, windows: [], notes: [], start: { x: 1.5, y: 1.4, z: 0.2, yaw: Math.PI, pitch: 0 },
    spawn: [{
      mini, origin: { x: 0, y: 0, z: 0 },
      tether: { anchor: ANCHOR, length: p.length, attach: { x: 0, y: r, z: 0 }, kick: { at: { x: ANCHOR.x, y: ANCHOR.y - d, z: ANCHOR.z }, dir: { x: 0, y: 0, z: 1 }, impulse: p.impulse } },
    }],
  };
}

function theory(p: P14, massKg: number) {
  const r = rM(p), d = p.length + r;
  const Ip = massKg * (r * r / 4 + d * d);
  const w0 = Math.sqrt((G * d) / (r * r / 4 + d * d));
  return { T: (2 * Math.PI) / w0, w0, theta0: (p.impulse * d) / (Ip * w0), massKg };
}

/** Pomiar: ciało na łańcuchu po uderzeniu; kąt wychylenia co 1/120 s. */
function simulate(p: P14, seconds: number): { t: number[]; theta: number[]; massKg: number } {
  const b = build(p);
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => b.field, () => undefined);
  sys.materials = MATS;
  const frag = fragmentFromField(b.spawn![0]!.mini, MATS);
  const r = rM(p);
  sys.addTethered(frag, { anchor: ANCHOR, length: p.length, attach: { x: 0, y: r, z: 0 }, held: () => true });
  const id = sys.debugInfo().at(-1)!.id;
  const d = p.length + r;
  sys.kick(id, new THREE.Vector3(ANCHOR.x, ANCHOR.y - d, ANCHOR.z), new THREE.Vector3(0, 0, 1), p.impulse);
  const dt = 1 / 120, t: number[] = [], theta: number[] = [];
  for (let s = 0; s < seconds; s += dt) {
    sys.update(dt);
    const pos = sys.poses()[0]!.pos;
    t.push(s + dt);
    theta.push(Math.atan2(pos.z - ANCHOR.z, ANCHOR.y - pos.y));
  }
  return { t, theta, massKg: frag.mass };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const probe = fragmentFromField(disc(p), MATS);
  const th = theory(p, probe.mass);
  const seconds = Math.min(30, th.T * 4.5);
  const sim = simulate(p, seconds);
  // Okres: odstępy między kolejnymi przejściami przez zero w górę; amplituda: pierwsze maksimum.
  const ups: number[] = [];
  for (let i = 1; i < sim.theta.length; i++) if (sim.theta[i - 1]! < 0 && sim.theta[i]! >= 0) ups.push(sim.t[i]!);
  const period = ups.length >= 2 ? (ups[ups.length - 1]! - ups[0]!) / (ups.length - 1) : NaN;
  const firstHalf = sim.theta.slice(0, Math.max(2, Math.floor(sim.theta.length / 4.5 / 2)));
  const amp = Math.max(...firstHalf);
  const ts = linspace(0, seconds, 120);
  const charts: ChartSpec[] = [
    { title: "Kąt wychylenia tarczy po uderzeniu", xLabel: "czas [s]", yLabel: "θ [°]", curves: [{ label: "teoria θ₀·sin(ω₀t)", kind: "theory", points: ts.map((t) => [t, (th.theta0 * Math.sin(th.w0 * t) * 180) / Math.PI] as [number, number]) }, { label: "ciało na łańcuchu", kind: "measured", points: sim.t.filter((_, i) => i % 6 === 0).map((t, i) => [t, (sim.theta[i * 6]! * 180) / Math.PI] as [number, number]) }] },
  ];
  const checks = [makeCheck("okres wahań", th.T, period, "s", 0.1, 0.05), makeCheck("amplituda pierwszego wychylenia", th.theta0, amp, "rad", 0.25, 0.01)];
  const expected = [
    `${p.mat}: tarcza R = ${p.rCm} cm (${th.massKg.toFixed(1)} kg) na łańcuchu ${p.length} m, uderzenie ${p.impulse} N·s`,
    `T = 2π·√((r²/4 + d²)/(g·d)) = ${th.T.toFixed(2)} s (d = ${(p.length + rM(p)).toFixed(2)} m)`,
    `amplituda θ₀ = J·d/(I·ω₀) = ${((th.theta0 * 180) / Math.PI).toFixed(1)}°`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "steel", title: "Tarcza stalowa", hint: "okres zależy od długości łańcucha, nie od masy", preset: { mat: "steel", rCm: 20, length: 0.8, impulse: 3 } },
  { id: "long", title: "Długi łańcuch", hint: "dłuższy łańcuch: dłuższy okres (T ∝ √d)", preset: { mat: "steel", rCm: 20, length: 1.5, impulse: 3 } },
  { id: "wood", title: "Tarcza drewniana", hint: "ta sama geometria, mniejsza masa: ten sam okres", preset: { mat: "wood", rCm: 20, length: 0.8, impulse: 1 } },
];
export const L14: LevelDef = {
  id: "l14",
  title: "L14 Wahadło i łańcuch",
  what: "Tarcza na łańcuchu po uderzeniu: okres wahań wahadła fizycznego (niezależny od masy) i amplituda z pędu uderzenia. Sprawdza ciało na łańcuchu (Verlet) i bryłę sztywną.",
  formula: "T = 2π·√((r²/4 + d²)/(g·d)), d = L + r;  θ₀ = J·d/(I·ω₀), I = m(r²/4 + d²)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał tarczy", kind: "select", options: MATERIALS, def: "steel" },
      { id: "rCm", label: "promień tarczy", kind: "number", min: 10, max: 30, step: 5, unit: "cm", def: 20 },
      { id: "length", label: "długość łańcucha", kind: "number", min: 0.4, max: 2, step: 0.1, unit: "m", def: 0.8 },
      { id: "impulse", label: "pęd uderzenia", kind: "number", min: 0.5, max: 10, step: 0.5, unit: "N·s", def: 3 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
