import * as THREE from "three";
import { FragmentSystem } from "../../render/fragments";
import { G } from "../../core/levels/profile";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { fragmentFromField } from "../detach";
import { DensityField } from "../field";
import { C, GROUND_M, MATS, evenCells, matOf, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L6: upuszczanie elementu (udar). Długi element spada poprzecznie na grunt albo płot (jak stoisko UDAR). Teoria: spadek swobodny
 * v = √(2gh), E = m·g·h; kąt zgięcia plastycznego stali θ = E_połowy/M_p. Pomiar: symulacja ciał sztywnych (`FragmentSystem`) do chwili pierwszego udaru.
 * Skutki (pęknięcie, zgięcie) to wynik modelu udaru (`core/collision.ts`), pokazany informacyjnie.
 */
const FENCE_H = 1.0, FENCE_L = 1.0, FENCE_T = 0.15;
const MATERIALS: Array<[string, string]> = [["concrete", "beton"], ["steel", "stal"], ["wood", "drewno"], ["brick", "cegła"]];
const TARGETS: Array<[string, string]> = [["soil", "grunt"], ["concrete", "płot betonowy"], ["wood", "płot drewniany"], ["brick", "płot ceglany"], ["steel", "płot stalowy"]];
interface P6 { mat: string; sideCm: number; length: number; drop: number; target: string }
const parse = (p: Params): P6 => ({ mat: String(p.mat), sideCm: +p.sideCm!, length: +p.length!, drop: +p.drop!, target: String(p.target) });

function buildGeometry(p: P6, drop = p.drop): BuiltLevel & { top: number; massKg: number } {
  const s = evenCells(p.sideCm / 100), len = n(p.length);
  const g0 = n(GROUND_M);
  const f = newField(4, GROUND_M + FENCE_H + drop + 1.2, Math.max(4.5, p.length + 1.5));
  let top = GROUND_M;
  const cx = n(2), cz = Math.round(f.nz / 2);
  if (p.target !== "soil") {
    f.fillBox(cx - n(FENCE_L) / 2, g0, cz - n(FENCE_T) / 2, cx + n(FENCE_L) / 2, g0 + n(FENCE_H), cz + n(FENCE_T) / 2, p.target);
    top = GROUND_M + FENCE_H;
  }
  const mini = new DensityField(s + 4, s + 4, len + 4, C);
  mini.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + len, p.mat);
  const massKg = matOf(p.mat).densityKgM3 * (s * C) ** 2 * (len * C);
  const origin = { x: cx * C - (s * C) / 2, y: top + drop, z: cz * C - (len * C) / 2 };
  const probe = { i0: cx - 1, j0: g0, k0: cz - 1, i1: cx + 1, j1: g0 + 2, k1: cz + 1 };
  return { field: f, windows: [probe], start: { x: 2, y: GROUND_M + 1.2, z: f.nz * C - 0.4, yaw: 0, pitch: -0.1 }, notes: [], spawn: [{ mini, origin }], top, massKg };
}

interface DropResult { speed: number; energyJ: number; massKg: number; log: string[]; bendDeg: number | null; clock: number }
/** Symulacja do pierwszego udaru (albo do 3 s): prędkość zbliżania, energia z modelu, skutki z analizy przekrojów. */
function simulate(p: P6, drop: number): DropResult {
  const b = buildGeometry(p, drop);
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => b.field, () => undefined);
  sys.materials = MATS;
  const sp = b.spawn![0]!;
  const frag = fragmentFromField(sp.mini, MATS);
  frag.origin = { ...sp.origin };
  const mass = frag.mass;
  sys.add(frag, new THREE.Vector3());
  const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3 }> }).bodies;
  bodies[0]!.w.set(0, 0, 0);
  let vmax = 0, t = 0;
  for (let k = 0; k < 240 * 3 && sys.impactLog.length === 0; k++) {
    sys.update(1 / 240);
    t += 1 / 240;
    const body = bodies[0];
    if (!body) break;
    vmax = Math.max(vmax, -body.v.y);
    if (body.v.y > -0.05 && t > 0.05 && vmax > 0.5) break; // wyhamował bez zgłoszenia udaru (zbyt wolny: < IMPACT_MIN_SPEED)
  }
  // Czas na rozstrzygnięcie okna udaru (30 ms) i skutki.
  for (let k = 0; k < 24; k++) sys.update(1 / 240);
  const r = sys.impactLog[0];
  const log = r ? r.sections.slice(0, 4).map((s) => `${s.effect === "cut" ? "pęknięcie" : s.effect === "bend" ? `zgięcie ${s.bendDeg?.toFixed(1)}°` : "bez skutku"} (ratio ${s.ratio.toFixed(1)}, ${s.mode})`) : [];
  const bends = r?.sections.filter((s) => s.effect === "bend").map((s) => s.bendDeg ?? 0) ?? [];
  return { speed: vmax, energyJ: r?.energy ?? 0.5 * mass * vmax * vmax, massKg: mass, log, bendDeg: bends.length ? bends.reduce((a, c) => a + c, 0) / bends.length : null, clock: t };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = simulate(p, p.drop);
  const vTh = Math.sqrt(2 * G * p.drop);
  const hs = linspace(Math.max(0.1, p.drop / 4), Math.max(p.drop * 1.5, 0.5), 5);
  const measV: Array<[number, number]> = [], measE: Array<[number, number]> = [];
  for (const h of hs) { const r = simulate(p, h); measV.push([h, r.speed]); measE.push([h, 0.5 * r.massKg * r.speed * r.speed]); }
  const hCurve = linspace(0, hs[hs.length - 1]!, 30);
  const charts: ChartSpec[] = [
    { title: "Prędkość uderzenia", xLabel: "wysokość spadku [m]", yLabel: "v [m/s]", curves: [{ label: "teoria v = √(2gh)", kind: "theory", points: hCurve.map((h) => [h, Math.sqrt(2 * G * h)] as [number, number]) }, { label: "symulacja ciał", kind: "measured", points: measV }], vMarks: [{ x: p.drop, label: "bieżąca" }] },
    { title: "Energia kinetyczna przy udarze", xLabel: "wysokość spadku [m]", yLabel: "E [J]", curves: [{ label: "teoria m·g·h", kind: "theory", points: hCurve.map((h) => [h, base.massKg * G * h] as [number, number]) }, { label: "½·m·v² z symulacji", kind: "measured", points: measE }] },
  ];
  const checks = [makeCheck("prędkość uderzenia", vTh, base.speed, "m/s", 0.05, 0.1), makeCheck("energia udaru (model)", base.massKg * G * p.drop, base.energyJ, "J", 0.12, 5)];
  const warnings: string[] = [];
  const m = matOf(p.mat);
  if (m.joint?.mode === "ductile" && base.bendDeg !== null) {
    // Stal: energia kinetyczna połowy (m/2·v²/2) rozprasza się w przegubie plastycznym: θ = E/(2·M_p), M_p = 1,5·f_y·Z.
    const sM = evenCells(p.sideCm / 100) * C, Z = (sM ** 3) / 6, Mp = 1.5 * (m.flexMPa ?? 250) * 1e6 * Z;
    const thetaDeg = (((base.massKg * G * p.drop) / 2) / Mp) * (180 / Math.PI);
    checks.push(makeCheck("kąt zgięcia plastycznego", thetaDeg, base.bendDeg, "°", 0.35, 0.5));
  }
  const expected = [
    `${p.mat} ${p.sideCm}×${p.sideCm} cm × ${p.length} m (masa ${base.massKg.toFixed(0)} kg) spada z ${p.drop} m na ${p.target === "soil" ? "grunt" : `płot ${p.target}`}`,
    `v = √(2gh) = ${vTh.toFixed(2)} m/s, E = m·g·h = ${(base.massKg * G * p.drop).toFixed(0)} J`,
    `model udaru: ${base.log.length ? base.log.join("; ") : base.speed < 2 ? "brak udaru (v poniżej 2 m/s)" : "żaden przekrój nie zawodzi: element i cel wytrzymują udar"}`,
  ];
  return { expected, warnings, charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "ground", title: "Spadek na grunt", hint: "beton 20×20 cm × 3 m z 0,5 m na ziemię", preset: { target: "soil", drop: 0.5, mat: "concrete", sideCm: 20, length: 3 } },
  { id: "fence", title: "Spadek na płot betonowy", hint: "słup spada poprzecznie na płot (jak stoisko UDAR): pęka", preset: { target: "concrete", drop: 2, mat: "concrete", sideCm: 20, length: 3 } },
  { id: "steel", title: "Stalowy pręt na płot", hint: "5×5 cm × 3 m: zgina się plastycznie i nie pęka", preset: { target: "concrete", drop: 2, mat: "steel", sideCm: 5, length: 3 } },
];
export const L6: LevelDef = {
  id: "l6",
  title: "L6 Upuszczanie i udar",
  what: "Długi element spada z zadanej wysokości na grunt albo płot. Sprawdza spadek swobodny, energię udaru, siłę hamowania wspornika (zderzenie ciała z przeszkodą), pęknięcie kruchego i zgięcie plastyczne ciągliwego materiału.",
  formula: "v = √(2gh), E = m·g·h; siła V = v·√(k·m_eff); stal: θ = E_połowy/M_p, M_p = 1,5·f_y·Z",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał elementu", kind: "select", options: MATERIALS, def: "concrete" },
      { id: "sideCm", label: "bok przekroju", kind: "number", min: 5, max: 30, step: 5, unit: "cm", def: 20 },
      { id: "length", label: "długość", kind: "number", min: 1, max: 4, step: 0.5, unit: "m", def: 3 },
      { id: "drop", label: "wysokość spadku", kind: "number", min: 0.25, max: 4, step: 0.25, unit: "m", def: 2 },
      { id: "target", label: "cel", kind: "select", options: TARGETS, def: "concrete" },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p)),
  evaluate,
};
