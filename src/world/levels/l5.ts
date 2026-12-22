import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import * as THREE from "three";
import { materialMap } from "../../core";
import { fieldCompStrengthPa, fieldStrengthPa } from "../../core/section";
import { plasticStopAngle, type PointWeight } from "../../core/levels/plastic";
import { hardeningFactor } from "../../core/section";
import { G } from "../../core/levels/profile";
import { FragmentSystem } from "../../render/fragments";
import { detachOverloaded } from "../detach";
import { materialIdFromIndex } from "../field";
import { matOf, sweepMass, sweepTop } from "./kit";
import { buildGeometry, measure, parse, theoryFor, type BuildOpts, type P1 } from "./l1";
import type { LevelDef, LevelScene } from "./types";

/**
 * L5: plastyczność stali. Stalowy wspornik ze wzrastającą masą na końcu: sprężyście → przegub plastyczny (trwałe zgięcie) → załamanie.
 * Teoria: M_y = f_y·Z, M_p = 1,5·M_y (prostokąt). Rozbudowa L1 (ta sama geometria), inne wykresy i klasyfikacja zachowania.
 */
export type Regime = "elastic" | "partial" | "hinge" | "collapse";
/** Reżim wg M/M_y: < 1 sprężyście; 1–1,5 częściowe uplastycznienie (zawias, statycznie trzyma); 1,5–3 przegub (trwałe zgięcie); > 3 (≈ 2 M_p) załamanie (stoisko PLASTYCZNOŚĆ STALI). */
export const REGIME_LIMITS = { yield: 1, plastic: 1.5, collapse: 3 } as const;
export function regimeOf(momentOverYield: number): Regime {
  return momentOverYield < REGIME_LIMITS.yield ? "elastic" : momentOverYield < REGIME_LIMITS.plastic ? "partial" : momentOverYield < REGIME_LIMITS.collapse ? "hinge" : "collapse";
}
export const REGIME_TEXT: Record<Regime, string> = {
  elastic: "SPRĘŻYŚCIE: ugina się i wraca, bez trwałego zgięcia",
  partial: "CZĘŚCIOWE UPLASTYCZNIENIE: wspornik trzyma, na zawiasie",
  hinge: "PRZEGUB PLASTYCZNY: trwałe zgięcie, stal nie pęka",
  collapse: "ZAŁAMANIE: kąt zgięcia ponad zdolność obrotu, klocek spada",
};

/** Zbudowanie, analiza i symulacja zawiasu: trwałe zgięcie po rzeczywistym przebiegu (FragmentSystem), jak w grze. */
function simulateBend(p: P1, massKg: number, opts: BuildOpts): { bend: number; released: boolean; mp: number } {
  const g = buildGeometry(p, massKg, opts);
  const mats = materialMap();
  const res = detachOverloaded(g.built.field, g.built.windows[0]!, mats).filter((r) => r.kind === "fragment");
  const root = res.find((r) => r.kind === "fragment" && (r.neck ?? r.failed)?.load?.mode === "tension");
  if (!root || root.kind !== "fragment") return { bend: 0, released: false, mp: 0 };
  if (!root.neck) return { bend: 0, released: true, mp: 0 };
  const mat = mats.get(materialIdFromIndex(root.neck.materialIdx))!;
  const j = mat.joint!;
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => g.built.field, () => {});
  sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: fieldStrengthPa(mat, root.neck.grain, root.neck.normal, root.neck.damage), compPa: fieldCompStrengthPa(mat, root.neck.grain, root.neck.normal, root.neck.damage), friction: mat.friction, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
  let bend = 0;
  for (let t = 0; t < 10; t += 1 / 120) {
    sys.update(1 / 120);
    const info = sys.jointInfo(1);
    if (!info) return { bend, released: true, mp: 0 };
    bend = info.bend;
  }
  return { bend, released: false, mp: 0 };
}

/** Teoria: punkty ciężaru (belka równomiernie, blok ze swoim położeniem) względem zawiasu na licu ściany i nośność plastyczna M_p = 1,5·f_y·Z. */
function plasticTheory(p: P1, g: ReturnType<typeof buildGeometry>) {
  const steel = matOf("steel");
  const fy = (steel.joint?.yieldMPa ?? 250) * 1e6;
  const mpNm = 1.5 * fy * g.props.section;
  const beamKg = steel.densityKgM3 * g.props.area * p.length;
  const pts: PointWeight[] = [{ weightN: beamKg * G, dx: p.length / 2, dy: 0 }];
  if (g.block && g.massKg > 0) {
    const dy = (g.block.below ? -1 : 1) * (g.block.beamHalfM + g.block.heightM / 2);
    pts.push({ weightN: g.massKg * G, dx: g.leverM, dy });
  }
  const maxBend = steel.joint?.maxBendRad ?? 1.3;
  const fu = (steel.joint?.ultimateMPa ?? 400) * 1e6;
  const energyStop = plasticStopAngle(pts, (rot) => mpNm * hardeningFactor(fy, fu, rot), Math.PI / 2);
  // Masa wisząca podczas obrotu zbliża dolny narożnik do ściany (x' = x·cosθ − |y|·sinθ): przy x' = 0 blok opiera się o ścianę i obrót się kończy.
  let wallStop = Infinity;
  if (g.block && g.block.below && g.massKg > 0) wallStop = Math.atan2(g.leverM - g.block.side / 2, g.block.beamHalfM + g.block.heightM);
  const stop = Math.min(energyStop, wallStop);
  return { mpNm, maxBend, stop, energyStop, wallStop, collapse: energyStop > maxBend && wallStop > maxBend, m0: pts.reduce((s, q) => s + q.weightN * q.dx, 0) };
}

const optsOf = (p: Params): BuildOpts => ({ below: p.mount !== "on", side: 24, clearance: true });

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse({ tMm: 25, grain: "along", ...params, kind: "rect", mat: "steel", wall: "concrete" });
  const opts = optsOf(params);
  const base = measure(p, undefined, opts);
  const th0 = theoryFor(p, base.geom, base.massKg);
  const failMass = th0.failMassKg;
  const sw = sweepMass((mm) => { const me = measure(p, mm, opts); return { massKg: me.massKg, measured: me.ratio, theory: theoryFor(p, me.geom, me.massKg).ratio }; }, sweepTop(failMass * REGIME_LIMITS.collapse * 1.15, p.mass, 100), 8);
  const pt0 = plasticTheory(p, base.geom);
  const charts: ChartSpec[] = [{
    title: "Moment w utwierdzeniu względem momentu plastyczności", xLabel: "masa na końcu [kg]", yLabel: "M / M_y", curves: [{ label: "teoria (M/(f_y·Z))", kind: "theory", points: sw.theory }, { label: "pomiar w polu", kind: "measured", points: sw.measured }],
    hMarks: [{ y: REGIME_LIMITS.yield, label: "M_y (granica sprężystości)" }, { y: REGIME_LIMITS.plastic, label: "M_p = 1,5 M_y" }],
  }];
  // Trwałe zgięcie: teoria energetyczna (core/levels/plastic.ts) wobec symulacji przegubu w FragmentSystem; ponad zdolność obrotu = załamanie.
  const bendTheory: Array<[number, number]> = [], bendSim: Array<[number, number]> = [];
  const top = sweepTop(failMass * REGIME_LIMITS.collapse * 1.15, p.mass, 100);
  const cap = (x: number, mx: number): number => Math.min(x, mx);
  for (let i = 0; i <= 8; i++) {
    const mm = (top * i) / 8;
    const g = buildGeometry(p, mm, opts);
    const t = plasticTheory(p, g);
    bendTheory.push([g.massKg, (cap(t.stop, t.maxBend * 1.15) * 180) / Math.PI]);
    const sim = simulateBend(p, mm, opts);
    bendSim.push([g.massKg, ((sim.released ? t.maxBend * 1.15 : sim.bend) * 180) / Math.PI]);
  }
  bendTheory.sort((x, y) => x[0] - y[0]); bendSim.sort((x, y) => x[0] - y[0]);
  charts.push({
    title: "Trwałe zgięcie przegubu (teoria energetyczna sztywno-plastyczna)", xLabel: "masa na końcu [kg]", yLabel: "kąt zgięcia [°]; ponad zdolność obrotu = załamanie",
    curves: [{ label: "teoria: M₀·sinθ = M_p·θ", kind: "theory", points: bendTheory }, { label: "symulacja przegubu", kind: "measured", points: bendSim }],
    hMarks: [{ y: (pt0.maxBend * 180) / Math.PI, label: "zdolność obrotu (maxBendRad)" }],
  });
  const sim0 = simulateBend(p, p.mass, opts);
  const thBend = Math.min(pt0.stop, pt0.maxBend), simBend = sim0.released ? pt0.maxBend : sim0.bend;
  const checks = [
    makeCheck("M / M_y (stosunek naprężenia do granicy plastyczności)", th0.ratio, base.ratio, "", 0.35, 0.04),
    makeCheck("trwałe zgięcie przegubu (załamanie liczone jako zdolność obrotu)", thBend, simBend, "rad", 0.4, 0.1),
  ];
  const mp = pt0.mpNm;
  const regime = pt0.m0 <= mp ? (th0.ratio < 1 ? "elastic" : "partial") : pt0.collapse ? "collapse" : "hinge";
  const expected = [
    `stal ${p.wCm}×${p.hCm} cm, L = ${p.length} m, masa ${base.massKg.toFixed(0)} kg ${opts.below ? "wisi pod elementem" : "leży na elemencie"}, ramię ${base.leverM.toFixed(2)} m`,
    `M₀ = ${pt0.m0.toFixed(0)} N·m, M_y = ${(th0.strength * base.geom.props.section).toFixed(0)} N·m, M_p = ${mp.toFixed(0)} N·m, M₀/M_p = ${(pt0.m0 / mp).toFixed(2)}`,
    `→ ${REGIME_TEXT[regime as Regime]}${regime === "hinge" ? ` (teoria: ${(thBend * 180 / Math.PI).toFixed(0)}°)` : ""}`,
  ];
  return { expected, warnings: [...base.geom.props.warnings], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "elastic", title: "Sprężyście (M₀ ≈ 0,35 M_p)", hint: "masa wisi pod stalowym wspornikiem 10×5 cm, ok. 0,5 t: ugina się i wraca", preset: { mass: 500, mount: "below" } },
  { id: "hinge", title: "Przegub plastyczny (M₀ ≈ 1,3 M_p)", hint: "ta sama belka, masa wisi pod nią, ok. 1,5 t: trwałe zgięcie, stal nie pęka", preset: { mass: 1500, mount: "below" } },
  { id: "collapse", title: "Załamanie (masa na belce)", hint: "ok. 2,5 t leży NA belce: ramię rośnie przy obrocie, nic nie zatrzymuje obrotu (ta masa wisząca zgięłaby belkę tylko do ściany)", preset: { mass: 2500, mount: "on" } },
];
export const L5: LevelDef = {
  id: "l5",
  title: "L5 Plastyczność stali",
  what: "Stalowy wspornik pod rosnącą masą: sprężyste ugięcie, przegub plastyczny (trwałe zgięcie, stal nie pęka) i załamanie. Masa wisząca pod belką daje stabilny przegub (ramię maleje z obrotem), ta sama masa na belce jest niestabilna (ramię rośnie). Sprawdza M_y, M_p = 1,5·M_y i kąt zgięcia z bilansu energii.",
  formula: "M_y = f_y·Z, M_p = 1,5·f_y·Z; kąt zatrzymania θ z Σ wᵢ(dxᵢ sinθ + dyᵢ(1−cosθ)) = M_p·θ; załamanie, gdy θ > maxBendRad",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "wCm", label: "szerokość (pozioma)", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 10 },
      { id: "hCm", label: "wysokość (pionowa)", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 5 },
      { id: "length", label: "długość od ściany", kind: "number", min: 0.6, max: 2.5, step: 0.1, unit: "m", def: 1.5 },
      { id: "height", label: "wysokość mocowania (min.; wisząca masa podnosi)", kind: "number", min: 0, max: 2, step: 0.25, unit: "m", def: 1 },
      { id: "embedCm", label: "wbicie w ścianę betonową", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 10 },
      { id: "mass", label: "masa na końcu", kind: "number", min: 0, max: 4000, step: 50, unit: "kg", def: 1500 },
      { id: "mount", label: "położenie masy", kind: "select", options: [["below", "wisi pod elementem"], ["on", "leży na elemencie"]], def: "below" },
    ];
  },
  build: (_s, p) => buildGeometry(parse({ ...p, kind: "rect", mat: "steel", wall: "concrete", tMm: 25, grain: "along" }), +p.mass!, optsOf(p)).built,
  evaluate,
};
