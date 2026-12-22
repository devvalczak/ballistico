import { bendingStrengthPa } from "../../core/levels/cantilever";
import { simpleBeam, simpleBeamOnProps } from "../../core/levels/beam";
import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { GRAIN } from "../field";
import { C, blockHeightFor, blockKg, fillAlongX, matOf, n, newField, profileCells, sweepMass, worstSections, GROUND_M, sweepTop, failReachable } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L3: zginanie belki na dwóch podporach. Podpory betonowe, belka leży swobodnie, obciążenie stalowymi klockami (jak stoisko ZGINANIE NA DWÓCH
 * PODPORACH). Teoria: belka swobodnie podparta (core/levels/beam.ts); pomiar: analiza przekrojów z `evalSpan` (world/structure.ts).
 */
const SUP_W = 8, SUP_H = 0.4, ZC = 1.0;
const MATERIALS: Array<[string, string]> = [["wood", "drewno"], ["concrete", "beton"], ["steel", "stal"], ["brick", "cegła"], ["glass", "szkło"], ["pvc", "PVC"]];

interface P3 { mat: string; wCm: number; hCm: number; span: number; mass: number; load: string; grain: string }
const parse = (p: Params): P3 => ({ mat: String(p.mat), wCm: +p.wCm!, hCm: +p.hCm!, span: +p.span!, mass: +p.mass!, load: String(p.load), grain: String(p.grain) });

function buildGeometry(p: P3, mass: number) {
  const pc = profileCells({ kind: "rect", w: p.wCm / 100, h: p.hCm / 100 });
  const supH = n(SUP_H);
  const spanC = Math.round(p.span / C / 2) * 2; // w świetle podpór
  const per = mass / 2;
  // Podstawa klocka: min. 25 cm, a dla dużych mas szersza, żeby klocek nie był wieżą (wysokość ≤ ok. 0,9 m).
  const side = Math.min(Math.floor(spanC / 4), Math.max(10, 2 * Math.ceil(Math.sqrt(per / (7850 * C ** 3 * 36)) / 2)));
  const hb = per > 0 ? blockHeightFor("steel", per, side) : 0;
  const xA = n(0.6) + SUP_W, xB = xA + spanC; // wewnętrzne krawędzie podpór
  const xm = (xB + SUP_W + n(0.6)) * C;
  const f = newField(xm, GROUND_M + SUP_H + pc.hCells * C + hb * C + 0.8, 3.0);
  const g0 = n(GROUND_M), yb = g0 + supH, zw = Math.max(pc.wCells + 8, 16);
  const k0 = n(ZC) - Math.floor(pc.wCells / 2), cz = k0 + Math.floor(pc.wCells / 2);
  f.fillBox(xA - SUP_W, g0, n(ZC) - zw / 2, xA, yb, n(ZC) + zw / 2, "concrete");
  f.fillBox(xB, g0, n(ZC) - zw / 2, xB + SUP_W, yb, n(ZC) + zw / 2, "concrete");
  const grain = p.mat === "wood" ? (p.grain === "along" ? GRAIN.x : GRAIN.z) : 0;
  fillAlongX(f, pc, xA - SUP_W, xB + SUP_W, yb, k0, p.mat, grain);
  // Dwa klocki symetrycznie: w 1/4 i 3/4 rozpiętości (próba czteropunktowa) albo przy środku (z małą szczeliną; jedna siła w środku to przypadek graniczny).
  const aC = p.load === "four" ? spanC / 4 : spanC / 2 - side / 2 - 3;
  const wins = [];
  let actual = 0;
  const top = yb + pc.hCells + hb;
  for (const cx of [xA + aC, xB - aC]) {
    if (hb > 0) {
      const b0 = Math.round(cx - side / 2);
      f.fillBox(b0, yb + pc.hCells, cz - side / 2, b0 + side, top, cz + side / 2, "steel");
      actual += blockKg("steel", side, hb);
      wins.push({ i0: b0 + side / 2 - 1, j0: top - 2, k0: cz - 1, i1: b0 + side / 2 + 1, j1: top, k1: cz + 1 });
    }
  }
  if (hb === 0) wins.push({ i0: xA + spanC / 2 - 2, j0: yb + pc.hCells - 2, k0: cz - 1, i1: xA + spanC / 2, j1: yb + pc.hCells, k1: cz + 1 });
  const built: BuiltLevel = { field: f, windows: wins, start: { x: xm / 2, y: GROUND_M + SUP_H + 0.5, z: 2.7, yaw: 0, pitch: -0.1 }, notes: [...pc.warnings] };
  return { built, pc, spanM: spanC * C, aM: aC * C, massKg: actual, xA: xA * C, xB: xB * C };
}

function theory(p: P3, g: ReturnType<typeof buildGeometry>, massKg: number) {
  const m = matOf(p.mat);
  const along = p.mat !== "wood" || p.grain === "along";
  const strength = bendingStrengthPa(m, along);
  const E = (m.joint?.youngGPa ?? 10) * 1e9;
  const r = simpleBeamOnProps({ densityKgM3: m.densityKgM3, youngPa: E, spanM: g.spanM, massKg, aM: g.aM, strengthPa: strength }, g.pc.area, g.pc.inertia, g.pc.section);
  return { ...r, strength };
}

/** Teoria nominalna (AF19): prawdziwy przekrój i rozpiętość z formularza zamiast zaokrąglonych do komórek pola. */
function nominalTheory(p: P3, g: ReturnType<typeof buildGeometry>, massKg: number) {
  const m = matOf(p.mat);
  const along = p.mat !== "wood" || p.grain === "along";
  return simpleBeam({ profile: { kind: "rect", w: p.wCm / 100, h: p.hCm / 100 }, densityKgM3: m.densityKgM3, youngPa: (m.joint?.youngGPa ?? 10) * 1e9, spanM: p.span, massKg, aM: Math.min(g.aM, p.span / 2), strengthPa: bendingStrengthPa(m, along) });
}

function measure(p: P3, mass: number) {
  const g = buildGeometry(p, mass);
  let worst = 0;
  for (const w of g.built.windows) for (const s of worstSections(g.built.field, w)) {
    const x = s.neck.center.x;
    if (x >= g.xA && x <= g.xB) worst = Math.max(worst, s.neck.ratio); // przekroje między osiami podpór
  }
  return { ratio: worst, g };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p, p.mass);
  const th = theory(p, base.g, base.g.massKg);
  const nomPts: Array<[number, number]> = [];
  const sw = sweepMass((mm) => { const me = measure(p, mm); nomPts.push([me.g.massKg, nominalTheory(p, me.g, me.g.massKg).ratio]); return { massKg: me.g.massKg, measured: me.ratio, theory: theory(p, me.g, me.g.massKg).ratio }; }, sweepTop(th.failMassKg, p.mass));
  nomPts.sort((a, b) => a[0] - b[0]);
  const nom = nominalTheory(p, base.g, base.g.massKg);
  const charts: ChartSpec[] = [
    { title: "Stosunek naprężenia do wytrzymałości w środku rozpiętości", xLabel: "masa łączna [kg]", yLabel: "σ / wytrzymałość", curves: [{ label: "teoria (σ = M/Z, przekrój w polu)", kind: "theory", points: sw.theory }, { label: "teoria nominalna (wymiar z formularza)", kind: "theory", points: nomPts }, { label: "pomiar w polu", kind: "measured", points: sw.measured }], hMarks: [{ y: 1, label: "zniszczenie" }], vMarks: th.failMassKg > 0 ? [{ x: th.failMassKg, label: "masa niszcząca (teoria)" }] : [] },
  ];
  const checks = [makeCheck("stosunek naprężenia do wytrzymałości", th.ratio, base.ratio, "", 0.35, 0.04)];
  if (Number.isFinite(sw.failMeasured) && failReachable(th.failMassKg)) checks.push(makeCheck("masa niszcząca", th.failMassKg, sw.failMeasured, "kg", 0.45, 3));
  const expected = [
    `${p.mat} ${p.wCm}×${p.hCm} cm, rozpiętość w świetle ${base.g.spanM.toFixed(2)} m, ${p.load === "mid" ? "obciążenie przy środku" : "dwie siły w 1/4 i 3/4"} (a = ${base.g.aM.toFixed(2)} m od podpór), masa ${base.g.massKg.toFixed(0)} kg`,
    `M = ${th.momentNm.toFixed(0)} N·m, σ = ${(th.sigmaPa / 1e6).toFixed(2)} MPa, wytrzymałość ${(th.strength / 1e6).toFixed(2)} MPa`,
    `stosunek ${th.ratio.toFixed(2)} → ${th.ratio >= 1 ? "PĘKA w środku rozpiętości" : "TRZYMA"}; ugięcie ${(th.deflM * 1000).toFixed(1)} mm; masa niszcząca ${th.failMassKg.toFixed(0)} kg`,
    `teoria nominalna (${p.wCm}×${p.hCm} cm, rozpiętość ${p.span} m): stosunek ${nom.ratio.toFixed(2)}, masa niszcząca ${nom.failMassKg.toFixed(0)} kg`,
  ];
  return { expected, warnings: [...base.g.built.notes], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "three", title: "Obciążenie przy środku rozpiętości", hint: "dwa klocki tuż przy środku belki (jak jedna siła w środku)", preset: { load: "mid" } },
  { id: "four", title: "Próba czteropunktowa", hint: "dwa klocki w 1/4 i 3/4: stały moment w środku", preset: { load: "four" } },
];

export const L3: LevelDef = {
  id: "l3",
  title: "L3 Zginanie na dwóch podporach",
  what: "Belka leży na dwóch podporach i jest obciążona klockami. Sprawdza zginanie w środku rozpiętości (analiza belki między podporami), słoje, kruchość i wysokość przekroju.",
  formula: "M = (P/2)·a + qL²/8, δ = (P/2)·a(3L²−4a²)/24EI + 5qL⁴/384EI; a = L/4 (4 punkty), a ≈ L/2 (środek); σ = M/Z",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał belki", kind: "select", options: MATERIALS, def: "wood" },
      { id: "wCm", label: "szerokość (min. 5 cm: klocek na pręcie opiera się na jednej linii węzłów, TASKS AF4)", kind: "number", min: 5, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "hCm", label: "wysokość", kind: "number", min: 0.1, max: 30, step: 0.1, unit: "cm", def: 5 },
      { id: "grain", label: "słoje drewna", kind: "select", options: [["along", "wzdłuż belki"], ["across", "w poprzek"]], def: "along" },
      { id: "span", label: "rozpiętość w świetle podpór", kind: "number", min: 0.6, max: 2.4, step: 0.2, unit: "m", def: 1.4 },
      { id: "mass", label: "masa obciążenia", kind: "number", min: 0, max: 1500, step: 25, unit: "kg", def: 600 },
      { id: "load", label: "obciążenie", kind: "select", options: [["mid", "w środku"], ["four", "dwa punkty"]], def: "mid" },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p), parse(p).mass).built,
  evaluate,
};
