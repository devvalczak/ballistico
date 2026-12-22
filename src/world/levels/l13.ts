import { AMBIENT_C, charDepthM, fireStrengthFactor, iso834C, lumpedHeatingStepK, specificHeatAt } from "../../core/fire";
import { G } from "../../core/levels/profile";
import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { GRAIN } from "../field";
import { FireField } from "../fire";
import { C, GROUND_M, MATS, blockHeightFor, blockKg, evenCells, matOf, n, newField, worstSections } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L13: ogień. Słup z klockiem w pożarze normowym ISO 834 (kula ognia wokół słupa). Teoria: krzywa gazów 20 + 345·log10(8t+1), nagrzewanie niechronionej stali
 * modelem skupionym (EN 1993-1-2 §4.2.5.1, A_m/V = 4/bok), spadek wytrzymałości k_y(T) (tabela w materials.json), zwęglanie drewna 0,65 mm/min (EN 1995-1-2).
 * Stosunek ściskania: σ(t) = N/A(t) wobec f_c·k(T). Pomiar: `FireField` (przewodzenie w polu 2,5 cm) i ta sama analiza przekrojów (`scanSections` z `field.heat`).
 */
const MATERIALS: Array<[string, string]> = [["steel", "stal"], ["wood", "drewno"]];
interface P13 { mat: string; sideCm: number; mass: number; height: number; minutes: number }
const parse = (p: Params): P13 => ({ mat: String(p.mat), sideCm: +p.sideCm!, mass: +p.mass!, height: +p.height!, minutes: +p.minutes! });

function buildGeometry(p: P13) {
  const s = evenCells(p.sideCm / 100), h = n(p.height);
  const hb = p.mass > 0 ? blockHeightFor("steel", p.mass, 16) : 0;
  const f = newField(2.4, GROUND_M + p.height + hb * C + 0.8, 2.4);
  const g0 = n(GROUND_M), cx = n(1.2), cz = n(1.2);
  f.fillBox(cx - s / 2, g0, cz - s / 2, cx + s / 2, g0 + h, cz + s / 2, p.mat, p.mat === "wood" ? GRAIN.y : 0);
  const top = g0 + h + hb;
  if (hb > 0) f.fillBox(cx - 8, g0 + h, cz - 8, cx + 8, top, cz + 8, "steel");
  const win = { i0: cx - 4, j0: top - 2, k0: cz - 4, i1: cx + 4, j1: top, k1: cz + 4 };
  const built: BuiltLevel = { field: f, windows: [win], start: { x: 1.2, y: GROUND_M + 1, z: 2.3, yaw: 0, pitch: -0.1 }, notes: [] };
  return { built, sideM: s * C, heightM: h * C, blockKg: hb > 0 ? blockKg("steel", 16, hb) : 0, center: { x: cx * C, y: (g0 + h / 2) * C, z: cz * C } };
}

/** Teoria: temperatura stali (model skupiony), grubość zwęglenia, ratio(t) = N/A(t)/(f_c·k(T)). */
function theoryAt(p: P13, g: ReturnType<typeof buildGeometry>, tMin: number): { ratio: number; tempC: number } {
  const m = matOf(p.mat);
  const fc = (m.compMPa ?? m.holdMPa ?? 1) * 1e6;
  const N = (g.blockKg + m.densityKgM3 * g.sideM * g.sideM * g.heightM / 2) * G;
  if (p.mat === "wood") {
    const d = Math.min(charDepthM(tMin * 60), g.sideM / 2);
    const A = Math.max(g.sideM - 2 * d, 1e-6) ** 2;
    return { ratio: N / A / fc, tempC: iso834C(tMin) };
  }
  let T = AMBIENT_C;
  const am = 4 / g.sideM;
  for (let t = 0; t < tMin * 60; t++) T += lumpedHeatingStepK(am, T, iso834C(t / 60), 1, specificHeatAt(m, T), m.densityKgM3);
  const k = fireStrengthFactor(m, T);
  return { ratio: N / (g.sideM * g.sideM) / (fc * Math.max(k, 1e-3)), tempC: T };
}

/** Pomiar: pole z ogniem co 1 min do `minutes`; ratio z analizy przekrojów poniżej okna (poza strefą zniszczenia). */
function measureSeries(p: P13, times: number[]): Array<{ ratio: number; tempC: number }> {
  const g = buildGeometry(p);
  const f = g.built.field;
  const fire = new FireField(f, MATS);
  fire.ignite(g.center.x, g.center.y, g.center.z, 0.9);
  const win = g.built.windows[0]!, g0 = n(GROUND_M);
  void MATS;
  const out: Array<{ ratio: number; tempC: number }> = [];
  let t = 0;
  for (const target of times) {
    while (t < target * 60 - 1e-6) { const dt = Math.min(30, target * 60 - t); fire.step(dt); t += dt; }
    const secs = worstSections(f, win).filter((s) => s.neck.center.y <= (g0 + n(p.height) + 1) * C);
    const mid = f.idx(Math.floor(g.center.x / C), Math.floor(g.center.y / C), Math.floor(g.center.z / C));
    out.push({ ratio: secs[0]?.neck.ratio ?? 0, tempC: fire.temperature(mid) });
  }
  return out;
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const g = buildGeometry(p);
  const times = [0, p.minutes * 0.25, p.minutes * 0.5, p.minutes * 0.75, p.minutes];
  const ms = measureSeries(p, times);
  const th = times.map((t) => theoryAt(p, g, t));
  const charts: ChartSpec[] = [
    { title: "Stosunek ściskania słupa w pożarze ISO 834", xLabel: "czas [min]", yLabel: "σ / (f_c·k)", curves: [{ label: "teoria", kind: "theory", points: times.map((t, i) => [t, th[i]!.ratio] as [number, number]) }, { label: "pomiar w polu", kind: "measured", points: times.map((t, i) => [t, ms[i]!.ratio] as [number, number]) }], hMarks: [{ y: 1, label: "zawalenie" }] },
    { title: "Temperatura słupa (środek) i gazów", xLabel: "czas [min]", yLabel: "T [°C]", curves: [{ label: "gazy ISO 834", kind: "theory", points: times.map((t) => [t, iso834C(t)] as [number, number]) }, { label: p.mat === "steel" ? "stal (model skupiony)" : "teoria środek", kind: "theory", points: times.map((t, i) => [t, th[i]!.tempC] as [number, number]) }, { label: "pole (środek)", kind: "measured", points: times.map((t, i) => [t, ms[i]!.tempC] as [number, number]) }] },
  ];
  const last = times.length - 1;
  const checks = [makeCheck("stosunek na końcu pożaru", th[last]!.ratio, ms[last]!.ratio, "", 0.3, 0.03)];
  if (p.mat === "steel") checks.push(makeCheck("temperatura stali na końcu", th[last]!.tempC, ms[last]!.tempC, "°C", 0.15, 25));
  const warnings: string[] = [];
  if (p.mat === "wood") {
    const gap = "zwęglenie drewna ma rozdzielczość jednej komórki 2,5 cm (≈ 38 min), więc teoria ciągła 0,65 mm/min porównuje się tylko orientacyjnie";
    checks[0]!.knownGap = gap;
    warnings.push(gap);
  }
  const expected = [
    `${p.mat} ${p.sideCm}×${p.sideCm} cm, H = ${p.height} m, klocek ${g.blockKg.toFixed(0)} kg; pożar ISO 834 przez ${p.minutes} min (gazy ${iso834C(p.minutes).toFixed(0)} °C)`,
    p.mat === "steel" ? `stal: ${th[last]!.tempC.toFixed(0)} °C po ${p.minutes} min, k_y = ${fireStrengthFactor(matOf("steel"), th[last]!.tempC).toFixed(2)}` : `zwęglenie ${((charDepthM(p.minutes * 60)) * 1000).toFixed(1)} mm po ${p.minutes} min (0,65 mm/min)`,
    `stosunek na starcie ${th[0]!.ratio.toFixed(2)} → po pożarze ${th[last]!.ratio.toFixed(2)} ${th[last]!.ratio >= 1 ? "(ZAWALENIE)" : "(trzyma)"}`,
  ];
  return { expected, warnings, charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "steel", title: "Słup stalowy w pożarze", hint: "stal traci wytrzymałość od 400 °C: k_y(600 °C) = 0,47", preset: { mat: "steel", sideCm: 5, mass: 6000, height: 0.5, minutes: 20 } },
  { id: "wood", title: "Słup drewniany w pożarze", hint: "zwęglenie 0,65 mm/min zmniejsza przekrój", preset: { mat: "wood", sideCm: 10, mass: 8000, height: 0.5, minutes: 40 } },
];
export const L13: LevelDef = {
  id: "l13",
  title: "L13 Ogień",
  what: "Słup w pożarze normowym ISO 834: nagrzewanie (stal modelem skupionym), spadek wytrzymałości z temperaturą (EN 1993-1-2) i zwęglanie drewna (EN 1995-1-2). Sprawdza `FireField` i wpływ temperatury w analizie nośności.",
  formula: "T_g = 20 + 345·log10(8t+1);  ΔT = k_sh·(A_m/V)/(cρ)·q·Δt;  σ/(f_c·k_y(T));  zwęglenie 0,65 mm/min",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał słupa", kind: "select", options: MATERIALS, def: "steel" },
      { id: "sideCm", label: "bok przekroju", kind: "number", min: 5, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "mass", label: "masa klocka na szczycie", kind: "number", min: 0, max: 8000, step: 100, unit: "kg", def: 3000 },
      { id: "height", label: "wysokość słupa", kind: "number", min: 0.4, max: 1.5, step: 0.1, unit: "m", def: 0.5 },
      { id: "minutes", label: "czas pożaru", kind: "number", min: 5, max: 60, step: 5, unit: "min", def: 30 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p)).built,
  evaluate,
};
