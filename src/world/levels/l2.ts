import { connectionSpec } from "../../core/connection";
import { rod } from "../../core/levels/tension";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { GRAIN } from "../field";
import { C, MAX_SWEEP_KG, blockHeightFor, blockKg, evenCells, failReachable, matOf, n, newField, sweepMass, sweepTop, worstSections, GROUND_M } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L2: rozciąganie pręta ciężarem. Pręt wisi pod betonowym nadprożem, na dole stalowy klocek (jak stoisko ROZCIĄGANIE I STYKI).
 * Teoria: σ = F/A wobec min(wytrzymałość materiału, nośność styku z data/connections.json) (core/levels/tension.ts).
 */
const MATERIALS: Array<[string, string]> = [["steel", "stal"], ["wood", "drewno"], ["pvc", "PVC"], ["concrete", "beton"], ["glass", "szkło"], ["brick", "cegła"]];
interface P2 { mat: string; wCm: number; dCm: number; length: number; mass: number; grain: string; embedCm: number }
const parse = (p: Params): P2 => ({ mat: String(p.mat), wCm: +p.wCm!, dCm: +p.dCm!, length: +p.length!, mass: +p.mass!, grain: String(p.grain), embedCm: +(p.embedCm ?? 0) });

function buildGeometry(p: P2, mass: number) {
  const w = evenCells(p.wCm / 100), d = evenCells(p.dCm / 100), len = n(p.length);
  const side = Math.max(14, 2 * Math.ceil(Math.sqrt(mass / (7850 * C ** 3 * 36)) / 2));
  const hb = mass > 0 ? blockHeightFor("steel", mass, side) : 0;
  const g0 = n(GROUND_M), lintelB = g0 + hb + len + 8, lintelT = lintelB + 12;
  const f = newField(2.2, (lintelT + 20) * C, 1.4);
  const cx = n(1.1), cz = n(0.7);
  f.fillBox(n(0.2), g0, cz - 8, n(0.2) + 8, lintelT, cz + 8, "concrete");
  f.fillBox(f.nx - n(0.2) - 8, g0, cz - 8, f.nx - n(0.2), lintelT, cz + 8, "concrete");
  f.fillBox(n(0.2), lintelB, cz - 8, f.nx - n(0.2), lintelT, cz + 8, "concrete");
  const yRodB = lintelB - len, x0 = cx - w / 2, z0 = cz - d / 2, emb = Math.min(n(p.embedCm / 100), 10);
  // Osadzenie (AF6): pręt wchodzi w nadproże na `embedCm` (najwyżej 25 cm z 30 cm nadproża); przyczepność na obwodzie × długość osadzenia.
  f.fillBox(x0, yRodB, z0, x0 + w, lintelB + emb, z0 + d, p.mat, p.mat === "wood" ? (p.grain === "along" ? GRAIN.y : GRAIN.x) : 0);
  if (hb > 0) f.fillBox(cx - side / 2, yRodB - hb, cz - side / 2, cx + side / 2, yRodB, cz + side / 2, "steel");
  const yw = yRodB - hb;
  const win = { i0: cx - 4, j0: yw, k0: cz - 4, i1: cx + 4, j1: yw + 2, k1: cz + 4 };
  const built: BuiltLevel = { field: f, windows: [win], start: { x: 1.1, y: (lintelB - len / 2) * C, z: 1.3, yaw: 0, pitch: 0 }, notes: [] };
  return { built, embedM: emb * C, perimeterM: 2 * (w + d) * C, areaM2: w * d * C * C, lengthM: len * C, massKg: hb > 0 ? blockKg("steel", side, hb) : 0, yLintelB: lintelB * C, yRodB: yRodB * C, hasBlock: hb > 0 };
}

function theory(p: P2, g: ReturnType<typeof buildGeometry>, mass: number) {
  const m = matOf(p.mat), lintel = matOf("concrete");
  const along = p.mat !== "wood" || p.grain === "along";
  const tens = ((along ? m.flexMPa : m.crossFlexMPa ?? m.flexMPa) ?? m.holdMPa ?? 0) * 1e6;
  // Dwa styki niosą ciężar: pręt–nadproże i klocek–pręt (klocek stalowy); słabszy rządzi.
  const top = p.mat === "concrete" ? null : connectionSpec(m, lintel);
  const bottom = g.hasBlock && p.mat !== "steel" ? connectionSpec(m, matOf("steel")) : null;
  // Osadzony pręt: styk z nadprożem trzyma czołem i przyczepnością na obwodzie × L_e (`bondMPa`), przeliczone na pole pręta.
  const topPa = top ? top.tensionPa + (top.bondPa * g.perimeterM * g.embedM) / g.areaM2 : Infinity;
  const spec0 = top && bottom ? (topPa <= bottom.tensionPa ? top : bottom) : top ?? bottom;
  const spec = spec0 ? { ...spec0, tensionPa: spec0 === top ? topPa : spec0.tensionPa } : spec0;
  return { ...rod({ areaM2: g.areaM2, lengthM: g.lengthM, densityKgM3: m.densityKgM3, youngPa: (m.joint?.youngGPa ?? 10) * 1e9, tensilePa: tens, jointPa: spec ? spec.tensionPa : Infinity, massKg: mass }), kind: spec?.kind };
}
/** Teoria nominalna (AF19): pole przekroju i długość z formularza zamiast zaokrąglonych do komórek. */
function nominalTheory(p: P2, g: ReturnType<typeof buildGeometry>, mass: number) {
  return theory(p, { ...g, areaM2: (p.wCm * p.dCm) / 1e4, lengthM: p.length, perimeterM: (2 * (p.wCm + p.dCm)) / 100, embedM: p.embedCm / 100 }, mass);
}
function measure(p: P2, mass: number) {
  const g = buildGeometry(p, mass);
  // Przekroje w strefie zniszczenia okna nasiania (≤ 6 bloków = 30 cm) mają osłabioną wytrzymałość (z założenia): mierzymy poza nią.
  const win = g.built.windows[0]!;
  const secs = worstSections(g.built.field, win).filter((s) => s.neck.center.y <= g.yLintelB + 2 * C && (s.neck.center.y >= (win.j1 + 14) * C || Math.abs(s.neck.center.y - g.yRodB) <= 3 * C));
  return { ratio: secs[0]?.neck.ratio ?? 0, mode: secs[0]?.neck.load?.mode, g };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p, p.mass);
  const th0 = theory(p, base.g, base.g.massKg);
  // Masa niszcząca dotyczy pręta z klockiem: wtedy niesie też styk klocek–pręt (scena bez klocka go nie ma, a masa niszcząca bez niego była zawyżona 3–5×, AF19).
  const th = base.g.hasBlock ? th0 : { ...th0, failMassKg: theory(p, { ...base.g, hasBlock: true }, base.g.massKg).failMassKg };
  const nomPts: Array<[number, number]> = [];
  const sw = sweepMass((mm) => { const me = measure(p, mm); nomPts.push([me.g.massKg, nominalTheory(p, me.g, me.g.massKg).ratio]); return { massKg: me.g.massKg, measured: me.ratio, theory: theory(p, me.g, me.g.massKg).ratio }; }, sweepTop(th.failMassKg, p.mass, 50));
  nomPts.sort((a, b) => a[0] - b[0]);
  const nom = nominalTheory(p, base.g, base.g.massKg);
  const xs = linspace(0, Math.min(MAX_SWEEP_KG, Math.max(th.failMassKg * 1.4, p.mass * 1.2, 50)), 20);
  const charts: ChartSpec[] = [
    { title: "Stosunek naprężenia do nośności (pręt lub styk)", xLabel: "masa zawieszona [kg]", yLabel: "σ / nośność", curves: [{ label: "teoria (F/A, przekrój w polu)", kind: "theory", points: sw.theory }, { label: "teoria nominalna (wymiar z formularza)", kind: "theory", points: nomPts }, { label: "pomiar w polu", kind: "measured", points: sw.measured }], hMarks: [{ y: 1, label: "zerwanie / odpadnięcie" }], vMarks: failReachable(th.failMassKg) ? [{ x: th.failMassKg, label: "masa niszcząca (teoria)" }] : [] },
    { title: "Wydłużenie pręta (tylko teoria)", xLabel: "masa zawieszona [kg]", yLabel: "ΔL [mm]", curves: [{ label: "ΔL = F·L/(E·A)", kind: "theory", points: xs.map((x) => [x, rod({ areaM2: base.g.areaM2, lengthM: base.g.lengthM, densityKgM3: matOf(p.mat).densityKgM3, youngPa: (matOf(p.mat).joint?.youngGPa ?? 10) * 1e9, tensilePa: 1e12, jointPa: 1e12, massKg: x }).elongationM * 1000] as [number, number]) }] },
  ];
  const checks = [makeCheck("stosunek naprężenia do nośności", th.ratio, base.ratio, "", 0.3, 0.04)];
  if (Number.isFinite(sw.failMeasured) && failReachable(th.failMassKg)) checks.push(makeCheck("masa niszcząca", th.failMassKg, sw.failMeasured, "kg", 0.4, 3));
  const expected = [
    `${p.mat} ${p.wCm}×${p.dCm} cm, L = ${base.g.lengthM.toFixed(2)} m, wisi ${base.g.massKg.toFixed(0)} kg`,
    `σ = ${(th.sigmaPa / 1e6).toFixed(3)} MPa, nośność ${(th.capacityPa / 1e6).toFixed(3)} MPa (rządzi ${th.governs === "styk" ? `styk: ${th.kind}` : "materiał pręta"}; wisi na dwóch stykach (nadproże, klocek))`,
    `stosunek ${th.ratio.toFixed(2)} → ${th.ratio >= 1 ? (th.governs === "styk" ? "ODPADA od nadproża" : "ZRYWA SIĘ") : "TRZYMA"}; ΔL = ${(th.elongationM * 1000).toFixed(2)} mm; masa niszcząca ${th.failMassKg.toFixed(0)} kg`,
    `teoria nominalna (${p.wCm}×${p.dCm} cm, L = ${p.length} m): stosunek ${nom.ratio.toFixed(2)}, masa niszcząca ${nom.failMassKg.toFixed(0)} kg`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "steel", title: "Pręt stalowy pod nadprożem", hint: "stal–beton: rządzi nośność styku (data/connections.json)", preset: { mat: "steel", wCm: 10, dCm: 10, mass: 500 } },
  { id: "wood", title: "Pręt drewniany pod nadprożem", hint: "drewno–beton: styk (10 kPa) słabszy niż materiał; pręt bez klocka niesie tylko własny ciężar", preset: { mat: "wood", wCm: 10, dCm: 10, mass: 0 } },
  { id: "embedded", title: "Pręt stalowy osadzony w nadprożu na 20 cm (AF6)", hint: "stal–beton: czoło + przyczepność f_bd = 2,25 MPa na obwodzie × L_e (EC2 8.4.2)", preset: { mat: "steel", wCm: 10, dCm: 10, mass: 3000, embedCm: 20 } },
  { id: "concrete", title: "Pręt betonowy (jedna bryła z nadprożem)", hint: "ten sam materiał: rządzi wytrzymałość betonu na rozciąganie", preset: { mat: "concrete", wCm: 10, dCm: 10, mass: 500 } },
];
export const L2: LevelDef = {
  id: "l2",
  title: "L2 Rozciąganie",
  what: "Klocek wisi na pręcie pod nadprożem. Sprawdza rozciąganie przekroju (σ = F/A), słoje drewna i nośność styku pręt–nadproże (łączniki na pole, data/connections.json).",
  formula: "σ = (m·g + ρ·A·L·g)/A;  ΔL = F·L/(E·A);  nośność = min(R_materiału, nośność styku)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał pręta", kind: "select", options: MATERIALS, def: "steel" },
      { id: "wCm", label: "szerokość (min. 10 cm: rozdzielczość styku 5 cm)", kind: "number", min: 10, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "dCm", label: "głębokość", kind: "number", min: 10, max: 30, step: 5, unit: "cm", def: 10 },
      { id: "grain", label: "słoje drewna", kind: "select", options: [["along", "wzdłuż pręta (pionowo)"], ["across", "w poprzek"]], def: "along" },
      { id: "length", label: "długość pręta", kind: "number", min: 0.5, max: 1.5, step: 0.1, unit: "m", def: 0.8 },
      { id: "embedCm", label: "osadzenie w nadprożu (AF6)", kind: "number", min: 0, max: 25, step: 5, unit: "cm", def: 0 },
      { id: "mass", label: "masa klocka", kind: "number", min: 0, max: 5000, step: 5, unit: "kg", def: 500 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p), parse(p).mass).built,
  evaluate,
};
