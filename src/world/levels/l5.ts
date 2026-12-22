import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { sweepMass, sweepTop } from "./kit";
import { buildGeometry, measure, parse, theoryFor } from "./l1";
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

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse({ tMm: 25, grain: "along", ...params, kind: "rect", mat: "steel", wall: "concrete" });
  const base = measure(p);
  const th0 = theoryFor(p, base.geom, base.massKg);
  const failMass = th0.failMassKg;
  const sw = sweepMass((mm) => { const me = measure(p, mm); return { massKg: me.massKg, measured: me.ratio, theory: theoryFor(p, me.geom, me.massKg).ratio }; }, sweepTop(failMass * REGIME_LIMITS.collapse * 1.15, p.mass, 100), 8);
  const mp = (th0.strength * base.geom.props.section * 1.5);
  const charts: ChartSpec[] = [{
    title: "Moment w utwierdzeniu względem momentu plastyczności", xLabel: "masa na końcu [kg]", yLabel: "M / M_y", curves: [{ label: "teoria (M/(f_y·Z))", kind: "theory", points: sw.theory }, { label: "pomiar w polu", kind: "measured", points: sw.measured }],
    hMarks: [{ y: REGIME_LIMITS.yield, label: "M_y (granica sprężystości)" }, { y: REGIME_LIMITS.plastic, label: "M_p = 1,5 M_y" }, { y: REGIME_LIMITS.collapse, label: "załamanie" }],
  }];
  const checks = [makeCheck("M / M_y (stosunek naprężenia do granicy plastyczności)", th0.ratio, base.ratio, "", 0.35, 0.04)];
  const reg = regimeOf(th0.ratio);
  const expected = [
    `stal ${p.wCm}×${p.hCm} cm, L = ${p.length} m, masa ${base.massKg.toFixed(0)} kg, ramię ${base.leverM.toFixed(2)} m`,
    `M = ${th0.momentNm.toFixed(0)} N·m, M_y = ${(th0.strength * base.geom.props.section).toFixed(0)} N·m, M_p = ${mp.toFixed(0)} N·m, M/M_p = ${(th0.momentNm / mp).toFixed(2)}`,
    `→ ${REGIME_TEXT[reg]}`,
  ];
  return { expected, warnings: [...base.geom.props.warnings], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "elastic", title: "Sprężyście (M ≈ 0,4 M_p)", hint: "stal 10×5 cm płasko, 1,5 m, ok. 0,5 t", preset: { mass: 500 } },
  { id: "hinge", title: "Przegub plastyczny (M ≈ 1,05 M_p)", hint: "ok. 1,25 t: trwałe zgięcie, stal nie pęka", preset: { mass: 1250 } },
  { id: "collapse", title: "Załamanie (M ≈ 2,2 M_p)", hint: "ok. 2,6 t: ponad zdolność obrotu przegubu", preset: { mass: 2600 } },
];
export const L5: LevelDef = {
  id: "l5",
  title: "L5 Plastyczność stali",
  what: "Stalowy wspornik pod rosnącym obciążeniem: sprężysty ugięcie, uplastycznienie (przegub plastyczny, trwałe zgięcie) i załamanie. Sprawdza M_y, M_p = 1,5·M_y i zdolność obrotu przegubu.",
  formula: "M_y = f_y·Z, M_p = 1,5·f_y·Z (prostokąt), σ = M/Z; reżimy: M/M_y < 1 sprężyście, 1–1,5 zawias, 1,5–3 trwałe zgięcie, > 3 załamanie",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "wCm", label: "szerokość (pozioma)", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 10 },
      { id: "hCm", label: "wysokość (pionowa)", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 5 },
      { id: "length", label: "długość od ściany", kind: "number", min: 0.6, max: 2.5, step: 0.1, unit: "m", def: 1.5 },
      { id: "height", label: "wysokość mocowania", kind: "number", min: 0, max: 2, step: 0.25, unit: "m", def: 1 },
      { id: "embedCm", label: "wbicie w ścianę betonową", kind: "number", min: 5, max: 20, step: 5, unit: "cm", def: 10 },
      { id: "mass", label: "masa na końcu", kind: "number", min: 0, max: 4000, step: 50, unit: "kg", def: 1250 },
    ];
  },
  build: (_s, p) => buildGeometry(parse({ ...p, kind: "rect", mat: "steel", wall: "concrete", tMm: 25, grain: "along" }), +p.mass!).built,
  evaluate,
};
