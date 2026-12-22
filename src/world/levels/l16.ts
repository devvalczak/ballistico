import { G } from "../../core/levels/profile";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { C, GROUND_M, MAX_SWEEP_KG, blockHeightFor, blockKg, evenCells, failReachable, matOf, n, newField, sweepMass, sweepTop, worstSections } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L16: łączność i odrywanie. Płyta z materiału M stoi na wąskiej szyjce (pasek o szerokości w, wysokość 20 cm) z tego samego materiału, na płycie może leżeć stalowy klocek.
 * Wspólny model: ta sama analiza przekrojów co wszędzie (`scanSections`): ściskanie szyjki ciężarem kawałka nad nią. Teoria: σ = (m_płyty + m_klocka)·g/(w·d) wobec f_c.
 * Gdy szyjka nie przenosi ciężaru (stosunek > 1), kawałek odpada (`detachOverloaded`); szerokość 0 = brak połączenia (kawałek wisi w powietrzu).
 */
const MATERIALS: Array<[string, string]> = [["brick", "cegła"], ["concrete", "beton"], ["wood", "drewno"], ["gypsum", "gips"], ["insulation", "wełna"], ["pvc", "PVC"]];
interface P16 { mat: string; neckCm: number; panelCm: number; panelH: number; mass: number }
const parse = (p: Params): P16 => ({ mat: String(p.mat), neckCm: +p.neckCm!, panelCm: +p.panelCm!, panelH: +p.panelH!, mass: +p.mass! });
const NECK_H = 8, DEPTH = 8; // 20 cm wysokości szyjki, 20 cm grubości

function buildGeometry(p: P16, mass: number, neckCm = p.neckCm) {
  const w = evenCells(neckCm / 100), pw = evenCells(p.panelCm / 100), ph = n(p.panelH);
  const hb = mass > 0 ? blockHeightFor("steel", mass, 8) : 0;
  const f = newField(2.4, GROUND_M + 0.2 + p.panelH + hb * C + 0.8, 1.6);
  const g0 = n(GROUND_M), cx = n(1.2), cz = n(0.8);
  // Szyjka przy lewej krawędzi płyty: płyta wystaje w prawo (mimośród), więc szyjka jest ściskana i zginana.
  const xl = cx - pw / 2;
  f.fillBox(xl, g0, cz - DEPTH / 2, xl + w, g0 + NECK_H, cz + DEPTH / 2, p.mat);
  f.fillBox(xl, g0 + NECK_H, cz - DEPTH / 2, xl + pw, g0 + NECK_H + ph, cz + DEPTH / 2, p.mat);
  const top = g0 + NECK_H + ph + hb;
  const bx = xl + pw - 8; // klocek przy prawym końcu płyty (dźwignia)
  if (hb > 0) f.fillBox(bx - 4, g0 + NECK_H + ph, cz - 4, bx + 4, top, cz + 4, "steel");
  const win = { i0: bx - 3, j0: top - 2, k0: cz - 3, i1: bx + 3, j1: top, k1: cz + 3 };
  const built: BuiltLevel = { field: f, windows: [win], start: { x: 1.2, y: GROUND_M + 0.8, z: 1.55, yaw: 0, pitch: -0.05 }, notes: [] };
  const rho = matOf(p.mat).densityKgM3;
  return { built, necM: w * C, areaM2: w * C * DEPTH * C, panelKg: rho * pw * C * ph * C * DEPTH * C, blockKg: hb > 0 ? blockKg("steel", 8, hb) : 0, pwM: pw * C };
}
/** Szyjka szerokości `wM` przy lewej krawędzi płyty: N = W, M = Σ W_i·e_i względem środka szyjki; σ = N/A ± M/Z (Z = d·w²/6). */
function ratioAt(p: P16, g: ReturnType<typeof buildGeometry>, wM: number) {
  const m = matOf(p.mat);
  const fc = (m.compMPa ?? m.holdMPa ?? 1) * 1e6, ft = (m.flexMPa ?? m.holdMPa ?? 1) * 1e6;
  const d = DEPTH * C, A = wM * d, Z = d * wM * wM / 6;
  const N = (g.panelKg + g.blockKg) * G;
  const eP = g.pwM / 2 - wM / 2, eB = g.pwM - 8 * C - wM / 2;
  const M = g.panelKg * G * eP + g.blockKg * G * eB;
  const sc = N / A + M / Z, st = M / Z - N / A;
  return { sigmaCPa: sc, sigmaTPa: st, ratio: Math.max(sc / fc, st / ft), fcPa: fc, ftPa: ft, momentNm: M };
}
function theory(p: P16, g: ReturnType<typeof buildGeometry>) {
  const r = ratioAt(p, g, g.necM);
  let lo = 0.025, hi = 1;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (ratioAt(p, g, mid).ratio > 1) lo = mid; else hi = mid; }
  return { ...r, failNeckM: hi };
}
/** Masa klocka, przy której stosunek osiąga 1 (bisekcja na teorii). */
function failMassTheory(p: P16, g: ReturnType<typeof buildGeometry>): number {
  let lo = 0, hi = 8000;
  const at = (mass: number) => ratioAt(p, { ...g, blockKg: mass }, g.necM).ratio;
  if (at(hi) < 1) return hi;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (at(mid) > 1) hi = mid; else lo = mid; }
  return hi;
}
function measure(p: P16, mass: number, neckCm = p.neckCm) {
  const g = buildGeometry(p, mass, neckCm);
  const win = g.built.windows[0]!;
  const g0 = n(GROUND_M);
  // Przekrój przez szyjkę (nie w strefie zniszczenia okna, które jest na szczycie).
  const secs = worstSections(g.built.field, win).filter((s) => s.neck.center.y <= (g0 + NECK_H + 1) * C);
  return { ratio: secs[0]?.neck.ratio ?? 0, g };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p, p.mass);
  const th = theory(p, base.g);
  const necks = linspace(10, 60, 6).map((x) => evenCells(x / 100) * C * 100);
  const curveTh: Array<[number, number]> = [], curveMe: Array<[number, number]> = [];
  for (const w of necks) { const me = measure(p, p.mass, w); curveMe.push([w, me.ratio]); curveTh.push([w, ratioAt(p, me.g, me.g.necM).ratio]); }
  const sw = sweepMass((mm) => { const me = measure(p, mm); return { massKg: me.g.blockKg, measured: me.ratio, theory: ratioAt(p, me.g, me.g.necM).ratio }; }, sweepTop(failMassTheory(p, base.g), p.mass, 50));
  const charts: ChartSpec[] = [
    { title: "Stosunek naprężenia w szyjce do wytrzymałości vs szerokość szyjki", xLabel: "szerokość szyjki [cm]", yLabel: "σ / wytrzymałość", curves: [{ label: "teoria (W/(w·d)/f_c)", kind: "theory", points: curveTh }, { label: "pomiar w polu", kind: "measured", points: curveMe }], hMarks: [{ y: 1, label: "odpada" }], vMarks: [{ x: p.neckCm, label: "bieżąca" }] },
    { title: "Stosunek vs masa klocka na płycie", xLabel: "masa klocka [kg]", yLabel: "σ / wytrzymałość", curves: [{ label: "teoria", kind: "theory", points: sw.theory }, { label: "pomiar w polu", kind: "measured", points: sw.measured }], hMarks: [{ y: 1, label: "odpada" }] },
  ];
  const checks = [makeCheck("stosunek naprężenia w szyjce", th.ratio, base.ratio, "", 0.35, 0.03)];
  void MAX_SWEEP_KG; void failReachable;
  const expected = [
    `${p.mat}: płyta ${p.panelCm} × ${(p.panelH * 100).toFixed(0)} cm (${base.g.panelKg.toFixed(0)} kg) + klocek ${base.g.blockKg.toFixed(0)} kg na szyjce ${(base.g.necM * 100).toFixed(0)} × 20 cm`,
    `M = ${th.momentNm.toFixed(0)} N·m (mimośród płyty), σ_ściskające = ${(th.sigmaCPa / 1e6).toFixed(3)} MPa (f_c ${(th.fcPa / 1e6).toFixed(1)}), σ_rozciągające = ${(th.sigmaTPa / 1e6).toFixed(3)} MPa (f_t ${(th.ftPa / 1e6).toFixed(2)})`,
    `stosunek ${th.ratio.toFixed(2)} → ${th.ratio >= 1 ? "SZYJKA PĘKA, płyta odpada" : "TRZYMA"}; szyjka graniczna ${(th.failNeckM * 100).toFixed(1)} cm`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "gypsum", title: "Płyta gipsowa na wąskiej szyjce", hint: "miękki gips: wąska szyjka nie niesie mimośrodowej płyty", preset: { mat: "gypsum", neckCm: 20, panelCm: 100, panelH: 0.6, mass: 0 } },
  { id: "brick", title: "Płyta ceglana na szyjce", hint: "cegła słabo znosi rozciąganie: szyjka zginana przez wystającą płytę", preset: { mat: "brick", neckCm: 30, panelCm: 100, panelH: 0.6, mass: 100 } },
  { id: "concrete", title: "Płyta betonowa na szyjce", hint: "beton trzyma szerszą szyjkę; wąska pęka od zginania", preset: { mat: "concrete", neckCm: 30, panelCm: 100, panelH: 0.6, mass: 300 } },
];
export const L16: LevelDef = {
  id: "l16",
  title: "L16 Łączność i odrywanie",
  what: "Płyta na wąskiej szyjce przy jej krawędzi (wystaje w bok): szyjka jest ściskana i zginana ciężarem kawałka nad nią (ta sama analiza przekrojów co wszędzie). Zbyt wąska szyjka pęka, a płyta odpada i staje się ciałem.",
  formula: "N = (m_płyty + m_klocka)·g;  M = Σ W·e;  σ = N/A ± M/Z, Z = d·w²/6;  odpada, gdy σ_rozc. > f_t albo σ_ściśk. > f_c",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał", kind: "select", options: MATERIALS, def: "brick" },
      { id: "neckCm", label: "szerokość szyjki", kind: "number", min: 5, max: 60, step: 5, unit: "cm", def: 10 },
      { id: "panelCm", label: "szerokość płyty", kind: "number", min: 40, max: 160, step: 10, unit: "cm", def: 100 },
      { id: "panelH", label: "wysokość płyty", kind: "number", min: 0.4, max: 1.2, step: 0.1, unit: "m", def: 0.6 },
      { id: "mass", label: "masa klocka na płycie", kind: "number", min: 0, max: 5000, step: 50, unit: "kg", def: 200 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p), parse(p).mass).built,
  evaluate,
};
