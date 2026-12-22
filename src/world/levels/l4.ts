import { column, criticalStressPa } from "../../core/levels/column";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { GRAIN } from "../field";
import { C, blockHeightFor, blockKg, evenCells, matOf, n, newField, sweepMass, worstSections, GROUND_M, sweepTop, failReachable } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L4: ściskanie i wyboczenie słupa. Słup stoi na gruncie, na górze stalowy klocek o zadanej masie (jak stoisko ŚCISK I WYBOCZENIE).
 * Teoria: Euler/Johnson (core/levels/column.ts); pomiar: `cutCheck` → `bucklingStressPa` i zgniatanie w analizie przekrojów.
 */
const MATERIALS: Array<[string, string]> = [["wood", "drewno"], ["concrete", "beton"], ["pvc", "PVC"], ["steel", "stal"], ["brick", "cegła"], ["insulation", "wełna"]];
interface P4 { mat: string; wCm: number; dCm: number; height: number; mass: number }
const parse = (p: Params): P4 => ({ mat: String(p.mat), wCm: +p.wCm!, dCm: +p.dCm!, height: +p.height!, mass: +p.mass! });

function buildGeometry(p: P4, mass: number) {
  const w = evenCells(p.wCm / 100), d = evenCells(p.dCm / 100), h = n(p.height);
  const hb = mass > 0 ? blockHeightFor("steel", mass, 16) : 0;
  const f = newField(1.8, GROUND_M + p.height + hb * C + 0.8, 1.8);
  const g0 = n(GROUND_M), cx = n(0.9), cz = n(0.9);
  const x0 = cx - w / 2, z0 = cz - d / 2;
  f.fillBox(x0, g0, z0, x0 + w, g0 + h, z0 + d, p.mat, p.mat === "wood" ? GRAIN.y : 0);
  const top = g0 + h + hb;
  if (hb > 0) f.fillBox(cx - 8, g0 + h, cz - 8, cx + 8, top, cz + 8, "steel");
  const win = { i0: cx - 4, j0: top - 2, k0: cz - 4, i1: cx + 4, j1: top, k1: cz + 4 };
  const built: BuiltLevel = { field: f, windows: [win], start: { x: 0.9, y: GROUND_M + 1.0, z: 1.75, yaw: 0, pitch: -0.1 }, notes: [] };
  return { built, wM: w * C, dM: d * C, heightM: h * C, massKg: hb > 0 ? blockKg("steel", 16, hb) : 0 };
}

function theory(p: P4, g: ReturnType<typeof buildGeometry>, mass: number) {
  const m = matOf(p.mat);
  const fc = (p.mat === "wood" ? m.compMPa : m.compMPa ?? m.holdMPa)! * 1e6;
  return column({ wM: g.wM, dM: g.dM, heightM: g.heightM, densityKgM3: m.densityKgM3, youngPa: (m.joint?.youngGPa ?? 10) * 1e9, compPa: fc, massKg: mass });
}
/** Teoria nominalna (AF19): wymiary słupa z formularza zamiast zaokrąglonych do komórek pola. */
function nominalTheory(p: P4, mass: number) {
  return theory(p, { wM: p.wCm / 100, dM: p.dCm / 100, heightM: p.height } as ReturnType<typeof buildGeometry>, mass);
}
function measure(p: P4, mass: number) {
  const g = buildGeometry(p, mass);
  const s = worstSections(g.built.field, g.built.windows[0]!)[0];
  return { ratio: s?.neck.ratio ?? 0, mode: s?.neck.load?.mode, g };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p, p.mass);
  const th = theory(p, base.g, base.g.massKg);
  const nomPts: Array<[number, number]> = [];
  const sw = sweepMass((mm) => { const me = measure(p, mm); nomPts.push([me.g.massKg, nominalTheory(p, me.g.massKg).ratio]); return { massKg: me.g.massKg, measured: me.ratio, theory: theory(p, me.g, me.g.massKg).ratio }; }, sweepTop(th.failMassKg, p.mass, 50));
  nomPts.sort((a, b) => a[0] - b[0]);
  const nom = nominalTheory(p, base.g.massKg);
  const m = matOf(p.mat);
  const E = (m.joint?.youngGPa ?? 10) * 1e9, fc = (m.compMPa ?? m.holdMPa ?? 1) * 1e6;
  const rmin = Math.min(base.g.wM, base.g.dM) / Math.sqrt(12);
  const lamMax = Math.max(th.slenderness * 1.6, 120);
  const lams = linspace(10, lamMax, 40);
  const charts: ChartSpec[] = [
    { title: "Stosunek obciążenia do nośności słupa", xLabel: "masa na szczycie [kg]", yLabel: "σ / min(f_c, σ_kr)", curves: [{ label: "teoria (przekrój w polu)", kind: "theory", points: sw.theory }, { label: "teoria nominalna (wymiar z formularza)", kind: "theory", points: nomPts }, { label: "pomiar w polu", kind: "measured", points: sw.measured }], hMarks: [{ y: 1, label: "utrata nośności" }], vMarks: th.failMassKg > 0 ? [{ x: th.failMassKg, label: "masa niszcząca (teoria)" }] : [] },
    { title: "Naprężenie krytyczne vs smukłość (ten materiał)", xLabel: "smukłość λ = L/r", yLabel: "σ_kr [MPa]", curves: [{ label: "Euler / Johnson", kind: "theory", points: lams.map((l) => [l, Math.min(fc, criticalStressPa(E, fc, l)) / 1e6] as [number, number]) }], vMarks: [{ x: th.slenderness, label: `λ = ${th.slenderness.toFixed(0)}` }] },
  ];
  void rmin;
  const checks = [makeCheck("stosunek obciążenia do nośności", th.ratio, base.ratio, "", 0.4, 0.04)];
  if (Number.isFinite(sw.failMeasured) && failReachable(th.failMassKg)) checks.push(makeCheck("masa niszcząca", th.failMassKg, sw.failMeasured, "kg", 0.5, 5));
  const expected = [
    `${p.mat} ${p.wCm}×${p.dCm} cm, H = ${base.g.heightM.toFixed(2)} m, masa ${base.g.massKg.toFixed(0)} kg na szczycie`,
    `λ = ${th.slenderness.toFixed(0)}, σ_kr = ${(th.sigmaCrPa / 1e6).toFixed(1)} MPa, f_c = ${(fc / 1e6).toFixed(1)} MPa, σ = ${(th.sigmaPa / 1e6).toFixed(2)} MPa`,
    `stosunek ${th.ratio.toFixed(2)} → ${th.ratio >= 1 ? (th.mode === "buckle" ? "WYBOCZENIE" : "ZGNIECENIE") : "TRZYMA"}; masa niszcząca ${th.failMassKg.toFixed(0)} kg`,
    `teoria nominalna (${p.wCm}×${p.dCm} cm, H = ${p.height} m): stosunek ${nom.ratio.toFixed(2)}, masa niszcząca ${nom.failMassKg.toFixed(0)} kg`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "short", title: "Słup krępy (zgniatanie)", hint: "mała smukłość: rządzi wytrzymałość na ściskanie", preset: { height: 0.5, mat: "wood", wCm: 10, dCm: 10, mass: 1000 } },
  { id: "slender", title: "Słup smukły (wyboczenie)", hint: "PVC 10×5 cm, 2,2 m: rządzi siła Eulera", preset: { height: 2.2, mat: "pvc", wCm: 10, dCm: 5, mass: 1000 } },
];
export const L4: LevelDef = {
  id: "l4",
  title: "L4 Ściskanie i wyboczenie",
  what: "Klocek na szczycie słupa ściska go ciężarem. Sprawdza zgniatanie (f_c), wyboczenie wg Eulera/Johnsona (smukłość λ = L/r) i ciężar własny słupa.",
  formula: "σ = N/A;  σ_E = π²E/λ², λ = L/r, r = b_min/√12;  σ_kr = σ_E (Euler) lub f_c(1 − f_c/4σ_E) (Johnson)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał słupa", kind: "select", options: MATERIALS, def: "wood" },
      { id: "wCm", label: "szerokość", kind: "number", min: 10, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "dCm", label: "głębokość (cieńszy wymiar)", kind: "number", min: 10, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "height", label: "wysokość (min. 0,4 m: poza strefą zniszczenia okna)", kind: "number", min: 0.4, max: 3, step: 0.1, unit: "m", def: 0.5 },
      { id: "mass", label: "masa na szczycie", kind: "number", min: 0, max: 5000, step: 50, unit: "kg", def: 1000 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p), parse(p).mass).built,
  evaluate,
};
