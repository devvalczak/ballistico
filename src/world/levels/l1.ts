import { connectionSpec } from "../../core/connection";
import { bendingStrengthPa, cantilever } from "../../core/levels/cantilever";
import type { Profile, ProfileKind } from "../../core/levels/profile";
import { G } from "../../core/levels/profile";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { GRAIN, type Grain } from "../field";
import { C, MATS, blockHeightFor, blockKg, fillAlongX, matOf, n, newField, profileCells, worstSections, GROUND_M, sweepTop, failReachable } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L1: grawitacja na wspornik. Element poziomy zamocowany w ścianie na wysokości X, obciążony masą na końcu i ciężarem własnym.
 * Teoria: wspornik Eulera–Bernoulliego (core/levels/cantilever.ts); pomiar: ta sama analiza przekrojów co przy trafieniu pociskiem.
 */
const WALL_T = 0.25, WALL_W = 1.4, ZC = 1.2, BLOCK_SIDE = 12;
const MATERIALS: Array<[string, string]> = [["wood", "drewno"], ["steel", "stal"], ["concrete", "beton"], ["brick", "cegła"], ["glass", "szkło"], ["pvc", "PVC"]];
const WALLS: Array<[string, string]> = [["concrete", "beton"], ["brick", "cegła"], ["steel", "stal"], ["wood", "drewno"]];

export interface P1 { kind: ProfileKind; wCm: number; hCm: number; tMm: number; mat: string; length: number; height: number; wall: string; embedCm: number; mass: number; grain: string }
export function parse(p: Params): P1 {
  return { kind: p.kind as ProfileKind, wCm: +p.wCm!, hCm: +p.hCm!, tMm: +p.tMm!, mat: String(p.mat), length: +p.length!, height: +p.height!, wall: String(p.wall), embedCm: +p.embedCm!, mass: +p.mass!, grain: String(p.grain) };
}
const grainCode = (g: string): Grain => (g === "along" ? GRAIN.x : GRAIN.z);

export interface Geometry { built: BuiltLevel; massKg: number; leverM: number; props: ReturnType<typeof profileCells>; faceI: number; /** wysokość ściany nad spodem elementu (m): jej ciężar ściska przekrój ściany pod elementem */ wallAboveM: number; /** wymiary bloku obciążającego (m) i jego położenie względem osi elementu: dla teorii energetycznej przegubu (L5) */ block?: { side: number; heightM: number; below: boolean; beamHalfM: number } }
/** Opcje budowy: masa wisi pod elementem (stabilny układ: ramię maleje przy obrocie) zamiast leżeć na nim; szerokość bloku w komórkach. */
export interface BuildOpts { below?: boolean; side?: number; /** podnieś mocowanie tak, by element mógł obrócić się swobodnie o 90° (L5: przegub plastyczny) */ clearance?: boolean }

export function buildGeometry(p: P1, massOverride?: number, opts: BuildOpts = {}): Geometry {
  const profile = nominal(p);
  const pc = profileCells(profile);
  const mass = massOverride ?? p.mass;
  const wall = n(WALL_T);
  const x0w = n(0.5); // początek ściany
  const face = x0w + wall; // licowanie ściany od strony elementu
  const embed = Math.min(wall - 1, n(p.embedCm / 100));
  const BLOCK = opts.side ?? BLOCK_SIDE, below = !!opts.below;
  const hb = mass > 0 ? blockHeightFor(p.mat, mass, BLOCK) : 0;
  // Masa wisząca potrzebuje miejsca pod elementem (blok + zapas na obrót): mocowanie podnosimy, gdy podana wysokość nie wystarcza.
  const heightCells = below ? Math.max(n(p.height), hb + n(1.4)) : opts.clearance ? Math.max(n(p.height), n(p.length) + n(0.8)) : n(p.height);
  const X = n(GROUND_M) + heightCells;
  const xm = 0.5 + WALL_T + p.length + 0.6, ym = GROUND_M + heightCells * C + (pc.hCells * C) + (below ? 0 : hb * C) + 0.7;
  const f = newField(xm, ym, 4.2);
  const wallTop = X + pc.hCells + (below ? 0 : hb) + n(0.5);
  f.fillBox(x0w, n(GROUND_M), n(ZC - WALL_W / 2), face, wallTop, n(ZC + WALL_W / 2), p.wall);
  const grain = p.mat === "wood" ? grainCode(p.grain) : 0;
  const k0 = n(ZC) - Math.floor(pc.wCells / 2);
  const i1 = face + n(p.length);
  fillAlongX(f, pc, face - embed, i1, X, k0, p.mat, grain);
  const bx1 = i1 - 1, bx0 = bx1 - BLOCK, cz = k0 + Math.floor(pc.wCells / 2);
  const top = X + pc.hCells + (below ? 0 : hb);
  let win;
  if (hb > 0 && below) {
    f.fillBox(bx0, X - hb, cz - BLOCK / 2, bx1, X, cz + BLOCK / 2, p.mat, grain);
    win = { i0: bx0 + 4, j0: X - hb, k0: cz - 1, i1: bx0 + 8, j1: X - hb + 2, k1: cz + 1 };
  } else if (hb > 0) {
    f.fillBox(bx0, X + pc.hCells, cz - BLOCK / 2, bx1, top, cz + BLOCK / 2, p.mat, grain);
    win = { i0: bx0 + 4, j0: top - 2, k0: cz - 1, i1: bx0 + 8, j1: top, k1: cz + 1 };
  } else {
    win = { i0: i1 - 4, j0: top - 2, k0: cz - 1, i1: i1 - 1, j1: top, k1: cz + 1 };
  }
  const leverM = hb > 0 ? (i1 - face - 1 - BLOCK / 2) * C : p.length;
  const massKg = hb > 0 ? blockKg(p.mat, BLOCK, hb) : 0;
  const notes = [...pc.warnings];
  const built: BuiltLevel = { field: f, windows: [win], start: { x: xm / 2, y: GROUND_M + heightCells * C + 0.4, z: 3.9, yaw: 0, pitch: -0.05 }, notes };
  return { built, massKg, leverM, props: pc, faceI: face, wallAboveM: (wallTop - X) * C, block: hb > 0 ? { side: BLOCK * C, heightM: hb * C, below, beamHalfM: (pc.hCells * C) / 2 } : undefined };
}

function nominal(p: P1): Profile {
  return { kind: p.kind, w: p.wCm / 100, h: p.kind === "rect" ? p.hCm / 100 : p.wCm / 100, t: p.tMm / 1000 };
}

/** Teoria dla zbudowanego elementu (przekrój i masa tak, jak są w polu). */
export function theoryFor(p: P1, g: Geometry, massKg: number) {
  const m = matOf(p.mat);
  const pc = g.props;
  const along = p.mat !== "wood" || p.grain === "along";
  let strength = bendingStrengthPa(m, along);
  let connNote = "";
  if (p.embedCm <= 0 && p.wall !== p.mat) {
    const spec = connectionSpec(m, matOf(p.wall));
    if (spec.tensionPa < strength) { strength = spec.tensionPa; connNote = `styk ${p.mat}–${p.wall} (${spec.kind})`; }
  }
  const E = (m.joint?.youngGPa ?? 10) * 1e9;
  const r = cantileverOnProps(p, g, massKg, E, strength);
  void pc;
  return { ...r, strength, connNote, E };
}

/**
 * Przekrój ściany tuż pod elementem (AF19): ściana to wspornik z gruntu, a ciężar na elemencie zgina ją momentem P·e (e od osi ściany),
 * ciężar ściany nad przekrojem i obciążenie ją ściskają. σ = M/Z − N/A wobec wytrzymałości materiału ściany. Analiza pola znajduje ten
 * przekrój, gdy jest słabszy niż element (np. stal 10×10 cm w ścianie betonowej 25 cm: 0,71 MPa przy 950 kg), więc teoria poziomu też go liczy.
 */
export function wallTheory(p: P1, g: Geometry, massKg: number) {
  const w = matOf(p.wall), m = matOf(p.mat);
  const A = WALL_W * WALL_T, Z = (WALL_W * WALL_T ** 2) / 6, half = WALL_T / 2;
  const elemKg = m.densityKgM3 * g.props.area * p.length;
  const wallKg = w.densityKgM3 * A * g.wallAboveM;
  const f = bendingStrengthPa(w, true);
  const per = (lever: number) => (lever + half) / Z - 1 / A; // σ na kg·g ciężaru o danym ramieniu od lica
  const sigma = G * (massKg * per(g.leverM) + elemKg * per(p.length / 2) - wallKg / A);
  const failMassKg = per(g.leverM) > 0 ? Math.max(0, (f / G - elemKg * per(p.length / 2) + wallKg / A) / per(g.leverM)) : Infinity;
  return { sigmaPa: sigma, ratio: Math.max(0, sigma) / f, failMassKg, strength: f };
}

/** Teoria nominalna (AF19): ten sam wspornik na prawdziwym przekroju z formularza, nie na zaokrąglonym do komórek pola. Rozjazd nominalna–siatkowa to błąd reprezentacji, siatkowa–pomiar to błąd analizy. */
export function nominalTheory(p: P1, g: Geometry, massKg: number) {
  const m = matOf(p.mat);
  const t = theoryFor(p, g, massKg);
  return cantilever({ profile: nominal(p), densityKgM3: m.densityKgM3, youngPa: t.E, lengthM: p.length, leverM: g.leverM, massKg, strengthPa: t.strength });
}

function cantileverOnProps(p: P1, g: Geometry, massKg: number, E: number, strength: number) {
  const pc = g.props;
  // Właściwości z komórek: podajemy je przez „profil zastępczy” o tym samym A, I i Z (wzory wspornika korzystają tylko z nich).
  const eq = { kind: "rect" as const, w: 0, h: 0 };
  void eq;
  const m = matOf(p.mat);
  const q = m.densityKgM3 * pc.area * G;
  const L = p.length, a = g.leverM;
  const selfM = (q * L * L) / 2;
  const momentNm = massKg * G * a + selfM;
  const sigmaPa = momentNm / pc.section;
  const tipDeflM = ((massKg * G * a * a * (3 * L - a)) / 6 + (q * L ** 4) / 8) / (E * pc.inertia);
  const failMassKg = Math.max(0, (strength * pc.section - selfM) / (G * a));
  return { momentNm, sigmaPa, ratio: sigmaPa / strength, tipDeflM, failMassKg };
}

/** Pomiar: najgorszy stosunek naprężenia do wytrzymałości w przekrojach elementu i ściany (analiza nośności pola). */
export function measure(p: P1, massOverride?: number, opts: BuildOpts = {}): { ratio: number; massKg: number; leverM: number; geom: Geometry } {
  const g = buildGeometry(p, massOverride, opts);
  const secs = worstSections(g.built.field, g.built.windows[0]!);
  // Najgorszy przekrój: w elemencie przy licu albo w ścianie pod elementem (teoria liczy oba: `theoryFor`, `wallTheory`).
  return { ratio: secs[0]?.neck.ratio ?? 0, massKg: g.massKg, leverM: g.leverM, geom: g };
}

function evaluate(_scene: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p);
  const el0 = theoryFor(p, base.geom, base.massKg);
  const wall0 = wallTheory(p, base.geom, base.massKg);
  // Rządzi słabszy z przekroju elementu przy ścianie i przekroju ściany pod elementem (ta sama analiza w polu zwraca najgorszy).
  const th0 = wall0.ratio > el0.ratio ? { ...el0, ratio: wall0.ratio, failMassKg: Math.min(el0.failMassKg, wall0.failMassKg) } : { ...el0, failMassKg: Math.min(el0.failMassKg, wall0.failMassKg) };
  const wallGoverns = wall0.ratio > el0.ratio;
  const warnings = [...base.geom.props.warnings];
  const failTh = th0.failMassKg;
  const top = sweepTop(failTh, p.mass);
  const masses = linspace(0, top, 6);
  const measured: Array<[number, number]> = [], theory: Array<[number, number]> = [], nominalPts: Array<[number, number]> = [], defl: Array<[number, number]> = [];
  for (const mm of masses) {
    const me = measure(p, mm);
    measured.push([me.massKg, me.ratio]);
    const t = theoryFor(p, me.geom, me.massKg);
    theory.push([me.massKg, Math.max(t.ratio, wallTheory(p, me.geom, me.massKg).ratio)]);
    nominalPts.push([me.massKg, Math.max(nominalTheory(p, me.geom, me.massKg).ratio, wallTheory(p, me.geom, me.massKg).ratio)]);
    defl.push([me.massKg, t.tipDeflM * 1000]);
  }
  theory.sort((x, y) => x[0] - y[0]);
  nominalPts.sort((x, y) => x[0] - y[0]);
  const nom0 = nominalTheory(p, base.geom, base.massKg);
  // Pomiar masy zniszczenia: interpolacja liniowa między punktami sąsiadującymi z ratio = 1 (naprężenie rośnie liniowo z masą).
  let failMeasured = Infinity;
  for (let i = 1; i < measured.length; i++) {
    const [m0, r0] = measured[i - 1]!, [m1, r1] = measured[i]!;
    if (r0 < 1 && r1 >= 1) { failMeasured = m0 + ((1 - r0) / (r1 - r0)) * (m1 - m0); break; }
  }
  const charts: ChartSpec[] = [
    { title: "Stosunek naprężenia do wytrzymałości w utwierdzeniu", xLabel: "masa na końcu [kg]", yLabel: "σ / wytrzymałość", curves: [{ label: "teoria (σ = M/Z, przekrój w polu)", kind: "theory", points: theory }, { label: "teoria nominalna (wymiar z formularza)", kind: "theory", points: nominalPts }, { label: "pomiar w polu", kind: "measured", points: measured }], hMarks: [{ y: 1, label: "zniszczenie" }], vMarks: Number.isFinite(failTh) && failTh > 0 ? [{ x: failTh, label: "masa niszcząca (teoria)" }] : [] },
    { title: "Ugięcie końca wspornika (tylko teoria)", xLabel: "masa na końcu [kg]", yLabel: "δ [mm]", curves: [{ label: "δ = P·a²(3L−a)/6EI + qL⁴/8EI", kind: "theory", points: defl }] },
  ];
  const checks = [makeCheck("stosunek naprężenia do wytrzymałości", th0.ratio, base.ratio, "", 0.3, 0.03)];
  if (th0.connNote) {
    checks[0]!.knownGap = "styk na styk (bez wbicia) nie jest oceniany jako łącznik: przekrój analizy leży w pierwszej warstwie elementu (TASKS.md: L1)";
    warnings.push(checks[0]!.knownGap);
  }
  if (!th0.connNote && Number.isFinite(failMeasured) && failReachable(failTh)) checks.push(makeCheck("masa niszcząca", failTh, failMeasured, "kg", 0.4, 2));
  if (p.kind === "round") {
    // Rura od 2026-12-23 zgodna (moduł przekroju z rozkładu materiału, `blockShape`/`thinDepthM`: ±14%); pręt okrągły 10 cm nadal ok. −31%.
    const gap = "pręt okrągły: przekrój analizy tnie pręt ukośnie (front odległości), naprężenie zaniżone o ok. 30% przy średnicy 10 cm (TASKS.md: L1)";
    for (const c of checks) c.knownGap ??= gap;
    warnings.push(gap);
  }
  const dim = (p.kind === "rect" ? `${p.wCm}×${p.hCm} cm` : `Ø${p.wCm} cm${p.kind === "tube" ? `, ścianka ${p.tMm} mm` : ""}`);
  const expected = [
    `${p.mat} ${dim}, L = ${p.length} m na wysokości ${p.height} m, masa ${base.massKg.toFixed(1)} kg w odległości ${base.leverM.toFixed(2)} m od ściany`,
    `M = ${th0.momentNm.toFixed(0)} N·m, σ = ${(th0.sigmaPa / 1e6).toFixed(2)} MPa, wytrzymałość ${(th0.strength / 1e6).toFixed(2)} MPa${th0.connNote ? ` (rządzi ${th0.connNote})` : ""}`,
    `przekrój ściany pod elementem (${p.wall} ${WALL_W * 100}×${WALL_T * 100} cm): σ = M/Z − N/A = ${(wall0.sigmaPa / 1e6).toFixed(2)} MPa, stosunek ${wall0.ratio.toFixed(2)}${wallGoverns ? " (RZĄDZI ŚCIANA)" : ""}`,
    `stosunek ${th0.ratio.toFixed(2)} → ${th0.ratio >= 1 ? (wallGoverns ? "PĘKA ŚCIANA" : "PĘKA przy ścianie") : "TRZYMA"}; ugięcie końca ${(th0.tipDeflM * 1000).toFixed(1)} mm; masa niszcząca ${failTh.toFixed(0)} kg`,
    `teoria nominalna (wymiar z formularza): stosunek ${nom0.ratio.toFixed(2)}, masa niszcząca ${nom0.failMassKg.toFixed(0)} kg${Math.abs(nom0.ratio - th0.ratio) > 0.02 * th0.ratio ? ` (różnica ${((th0.ratio / Math.max(nom0.ratio, 1e-9) - 1) * 100).toFixed(0)}% to zaokrąglenie przekroju do siatki)` : " (przekrój w polu = nominalny)"}`,
  ];
  return { expected, warnings, charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "embedded", title: "Element wbity w ścianę", hint: "koniec elementu wchodzi w ścianę; zginanie przy licowaniu", preset: { embedCm: 15, wall: "concrete" } },
  { id: "bolted", title: "Element przykręcony do ściany", hint: "element tylko przylega; nośność styku z data/connections.json", preset: { embedCm: 0, wall: "concrete" } },
  { id: "welded", title: "Element przyspawany do stalowej ściany", hint: "stal do stali: jedna bryła, bez osłabienia na styku", preset: { embedCm: 0, wall: "steel", mat: "steel" } },
];

export const L1: LevelDef = {
  id: "l1",
  title: "L1 Grawitacja na wspornik",
  what: "Ciężar własny i masa na końcu zginają element zamocowany w ścianie. Sprawdza przekrój (naprężenia M/Z), słoje, styk ze ścianą i ugięcie.",
  formula: "M = m·g·a + ρ·A·g·L²/2, σ = M/Z, δ = P·a²(3L−a)/(6EI) + qL⁴/(8EI)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "kind", label: "profil", kind: "select", options: [["rect", "prostokąt"], ["round", "pręt okrągły"], ["tube", "rura"]], def: "rect" },
      { id: "mat", label: "materiał elementu", kind: "select", options: MATERIALS, def: "wood" },
      { id: "wCm", label: "szerokość / średnica (prostokąt od 1 mm: pręt lub pas blachy)", kind: "number", min: 0.1, max: 30, step: 0.1, unit: "cm", def: 10 },
      { id: "hCm", label: "wysokość (prostokąt)", kind: "number", min: 0.1, max: 30, step: 0.1, unit: "cm", def: 10 },
      { id: "tMm", label: "ścianka rury", kind: "number", min: 2, max: 50, step: 1, unit: "mm", def: 25 },
      { id: "grain", label: "słoje drewna", kind: "select", options: [["along", "wzdłuż elementu"], ["across", "poziomo w poprzek"]], def: "along" },
      { id: "length", label: "długość od ściany", kind: "number", min: 0.4, max: 2.5, step: 0.1, unit: "m", def: 1.2 },
      { id: "height", label: "wysokość mocowania", kind: "number", min: 0, max: 3, step: 0.25, unit: "m", def: 1 },
      { id: "wall", label: "materiał ściany", kind: "select", options: WALLS, def: "concrete" },
      { id: "embedCm", label: "wbicie w ścianę", kind: "number", min: 0, max: 20, step: 5, unit: "cm", def: 15 },
      { id: "mass", label: "masa na końcu", kind: "number", min: 0, max: 500, step: 10, unit: "kg", def: 60 },
    ];
  },
  build(_scene, p) { return buildGeometry(parse(p)).built; },
  evaluate,
};
void MATS;
