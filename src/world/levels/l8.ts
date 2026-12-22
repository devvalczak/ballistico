import { AIR_DENSITY, AMMO, frontalArea, penetrationExitSpeed, penetrationStopDepth, resistPa, createRng, createBullet, simulateShot } from "../../core";
import { DEPTH_POINTS, LITERATURE_GAPS, PERFORATION_POINTS } from "../../core/levels/literature";
import { linspace, makeCheck, type ChartSpec, type Check, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { FieldWorld } from "../raycast";
import { C, MATS, matOf, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L8: penetracja pocisku w tarczy. Tarcza (płyta grubości t) z jednego materiału, strzał pod kątem. Teoria: rozwiązanie zamknięte modelu Ponceleta
 * (v_wylot(t/cos θ)) oraz punkty z literatury (docs/BALLISTICS.md „Kalibracja do danych”); pomiar: `simulateShot` na polu gęstości (marsz promienia,
 * rozdzielczość 2,5 cm). Rykoszet losowy wyłączony (stały rng), więc pomiar dotyczy przebicia.
 */
const MATERIALS: Array<[string, string]> = [["wood", "drewno"], ["brick", "cegła"], ["concrete", "beton"], ["steel", "stal"], ["sand", "piasek"], ["soil", "grunt"], ["plywood", "sklejka"], ["pvc", "PVC"]];
interface P8 { ammo: string; mat: string; tCm: number; angle: number }
const parse = (p: Params): P8 => ({ ammo: String(p.ammo), mat: String(p.mat), tCm: +p.tCm!, angle: +p.angle! });
export const L8_SHOT = { x: 1.6, y: 1.5, z: 0.6 };
const SLAB_Z = 1.6;

function buildGeometry(p: P8): BuiltLevel & { tM: number } {
  const t = Math.max(1, n(p.tCm / 100));
  const f = newField(3.2, 3, SLAB_Z + t * C + 1.2);
  const z0 = n(SLAB_Z);
  // Płyta cieńsza niż komórka (drzwi stalowe 3/8″): jedna warstwa węzłów z prawdziwą grubością (`fillSheet`), jak blacha w grze.
  if (p.tCm / 100 < C * 0.75) f.fillSheet(n(0.2), n(0.5), z0, f.nx - n(0.2), n(2.8), z0 + 1, p.tCm / 100, p.mat);
  else f.fillBox(n(0.2), n(0.5), z0, f.nx - n(0.2), n(2.8), z0 + t, p.mat);
  const built: BuiltLevel = {
    field: f, windows: [], notes: [], start: { x: L8_SHOT.x, y: L8_SHOT.y, z: L8_SHOT.z, yaw: Math.PI + (p.angle * Math.PI) / 180, pitch: 0 },
    shot: { ammoId: p.ammo, pos: L8_SHOT, yaw: Math.PI + (p.angle * Math.PI) / 180, pitch: 0 },
  };
  return { ...built, tM: t * C };
}

function theoryExit(p: P8, tM: number): number {
  const a = AMMO.find((x) => x.id === p.ammo)!, m = matOf(p.mat);
  const cos = Math.cos((p.angle * Math.PI) / 180);
  return penetrationExitSpeed(a.massKg, frontalArea(a.diameterM) * a.expansion, a.muzzleVelocityMs, resistPa(m, a), m.densityKgM3, tM / cos);
}
function stopDepth(p: P8): number {
  const a = AMMO.find((x) => x.id === p.ammo)!, m = matOf(p.mat);
  return penetrationStopDepth(a.massKg, frontalArea(a.diameterM) * a.expansion, a.muzzleVelocityMs, resistPa(m, a), m.densityKgM3) * Math.cos((p.angle * Math.PI) / 180);
}
/** Prędkość pocisku po locie na odległość `rangeM` (opór kwadratowy gry, lot płaski): v = v0·e^(−k·d), k = ½ρC_dA/m. */
export function velocityAtRange(ammoId: string, rangeM: number): number {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const k = (0.5 * AIR_DENSITY * a.dragCoefficient * frontalArea(a.diameterM)) / a.massKg;
  return a.muzzleVelocityMs * Math.exp(-k * rangeM);
}
/** Pomiar: strzał w polu; zwraca prędkość za tarczą (0 = utknął) i głębokość wejścia. `v0` = prędkość przy tarczy (domyślnie wylotowa). */
function shootField(p: P8, v0?: number): { vExit: number; depth: number } {
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const b = buildGeometry(p);
  const ang = (p.angle * Math.PI) / 180;
  const dir = { x: Math.sin(ang), y: 0, z: Math.cos(ang) };
  const bullet = createBullet(a, { ...L8_SHOT }, dir, v0 ?? a.muzzleVelocityMs);
  const tr = simulateShot(new FieldWorld(b.field), a, bullet, { rng: () => 0.999, materials: MATS, maxTime: 0.5, maxEvents: 6 });
  const imp = tr.events.filter((e) => e.kind === "impact");
  const last = imp[imp.length - 1];
  if (!last || last.kind !== "impact") return { vExit: a.muzzleVelocityMs, depth: 0 };
  const v = Math.hypot(last.result.velAfter.x, last.result.velAfter.y, last.result.velAfter.z);
  return { vExit: last.result.outcome === "penetrate" ? v : 0, depth: last.result.tunnelDepth };
}

/**
 * Porównanie z literaturą (AF18): głębokość w grubym ośrodku z odległości strzału (FM 3-06.11 tab. 7-3) i przebicie płyt. Teoria tu to dane
 * zmierzone, nie wzór z gry; rozjazdy znane z audytu mają `knownGap` (AF7, AF8).
 */
export function literatureChecks(ammo: string, mat: string): { checks: Check[]; chart?: ChartSpec } {
  const gap = LITERATURE_GAPS[`${ammo}/${mat}`];
  const checks: Check[] = [];
  const depth = DEPTH_POINTS.filter((d) => d.ammo === ammo && d.mat === mat);
  const lit: Array<[number, number]> = [], sim: Array<[number, number]> = [];
  for (const d of depth) {
    const got = shootField({ ammo, mat, tCm: Math.max(d.depthM * 4, 0.6) * 100, angle: 0 }, velocityAtRange(ammo, d.rangeM)).depth;
    lit.push([d.rangeM, d.depthM * 100]); sim.push([d.rangeM, got * 100]);
    const c = makeCheck(`głębokość z ${d.rangeM} m (${d.source})`, d.depthM, got, "m", 0.3, C);
    checks.push(gap ? { ...c, knownGap: gap } : c);
  }
  for (const pp of PERFORATION_POINTS.filter((x) => x.ammo === ammo && x.mat === mat)) {
    const v = shootField({ ammo, mat, tCm: pp.thicknessM * 100, angle: 0 }, velocityAtRange(ammo, pp.rangeM)).vExit;
    const c = makeCheck(`${pp.perforates ? "przebija" : "zatrzymuje"} ${(pp.thicknessM * 1000).toFixed(1)} mm (${pp.source}): 1 = przebicie`, pp.perforates ? 1 : 0, v > 0 ? 1 : 0, "", 0);
    checks.push(gap ? { ...c, knownGap: gap } : c);
  }
  const chart: ChartSpec | undefined = depth.length
    ? { title: "Głębokość wnikania kontra odległość strzału (literatura)", xLabel: "odległość [m]", yLabel: "głębokość [cm]", curves: [{ label: "FM 3-06.11 tab. 7-3", kind: "theory", points: lit }, { label: "symulacja w polu", kind: "measured", points: sim }] }
    : undefined;
  return { checks, chart };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const tM = Math.max(1, n(p.tCm / 100)) * C;
  const stop = stopDepth(p);
  const tmax = Math.max(stop * 1.6, 0.1);
  const ts = linspace(C, tmax, 9).map((t) => Math.max(1, Math.round(t / C)) * C);
  const theory: Array<[number, number]> = linspace(0.002, tmax, 40).map((t) => [t * 100, theoryExit(p, t)]);
  const measured: Array<[number, number]> = ts.map((t) => [t * 100, shootField({ ...p, tCm: t * 100 }).vExit]);
  const base = shootField(p);
  // Najcieńsza tarcza, która zatrzymuje pocisk: pomiar z siatki (pierwsza grubość z v = 0).
  let stopMeasured = Infinity;
  for (const [tc, v] of measured) if (v === 0) { stopMeasured = tc / 100; break; }
  const charts: ChartSpec[] = [
    { title: "Prędkość pocisku za tarczą", xLabel: "grubość tarczy [cm]", yLabel: "v wylot [m/s]", curves: [{ label: "teoria (Poncelet)", kind: "theory", points: theory }, { label: "symulacja w polu", kind: "measured", points: measured }], vMarks: [{ x: stop * 100, label: "głębokość zatrzymania" }] },
  ];
  const vTh = theoryExit(p, tM);
  const checks = [makeCheck("prędkość za tarczą", vTh, base.vExit, "m/s", 0.12, 15)];
  const lit = literatureChecks(p.ammo, p.mat);
  if (lit.chart) charts.push(lit.chart);
  if (Number.isFinite(stopMeasured)) checks.push(makeCheck("grubość zatrzymująca", stop, stopMeasured, "m", 0.35, C * 1.5));
  checks.push(...lit.checks);
  const warnings: string[] = [];
  if (p.angle > 55) warnings.push("kąt padania > 55°: możliwy rykoszet (w poziomie wyłączony losowo, w grze działa)");
  const expected = [
    `${a.name} (${a.muzzleVelocityMs} m/s) w ${p.mat}, tarcza ${(tM * 100).toFixed(1)} cm pod kątem ${p.angle}°`,
    `głębokość zatrzymania (pod tym kątem): ${(stop * 100).toFixed(1)} cm (wzór Ponceleta, docs/BALLISTICS.md)`,
    vTh > 0 ? `PRZEBIJA: v za tarczą ${vTh.toFixed(0)} m/s` : "ZATRZYMANY w tarczy",
  ];
  return { expected, warnings, charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "concrete", title: "5.56 w ścianie betonowej", hint: "FM 90-10: 2″ betonu zatrzymuje 5.56", preset: { ammo: "556_fmj", mat: "concrete", tCm: 5, angle: 0 } },
  { id: "wood", title: "7.62 w drewnie", hint: "kilkadziesiąt cm drewna", preset: { ammo: "762_fmj", mat: "wood", tCm: 30, angle: 0 } },
  { id: "angle", title: "9 mm w cegle pod kątem", hint: "kąt padania wydłuża drogę o 1/cos θ", preset: { ammo: "9x19_fmj", mat: "brick", tCm: 5, angle: 30 } },
  { id: "fm-sand", title: "FM 3-06.11: 7.62 w piasku", hint: "literatura: 13 cm z 25 m, 18 cm z 200 m (pocisk się odkształca; znany rozjazd AF7)", preset: { ammo: "762_fmj", mat: "sand", tCm: 50, angle: 0 } },
  { id: "fm-steel", title: "FM 3-06.11: drzwi stalowe 3/8″", hint: "literatura: 1 pocisk 5.56 przebija 9,5 mm miękkiej stali (znany rozjazd AF8)", preset: { ammo: "556_fmj", mat: "steel", tCm: 2.5, angle: 0 } },
];
export const L8: LevelDef = {
  id: "l8",
  title: "L8 Penetracja",
  what: "Pocisk w tarczy z jednego materiału: opór statyczny + bezwładnościowy (Poncelet). Sprawdza głębokość zatrzymania względem danych z literatury, prędkość za tarczą i wpływ kąta padania.",
  formula: "x_stop = m/(C·ρ·A) · ln(1 + C·ρ·v²/(2S)); v_wylot z rozwiązania m·v·dv/dx = −A(S + ½Cρv²)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "ammo", label: "amunicja", kind: "select", options: AMMO.filter((a) => !a.warhead && !a.pellets).map((a) => [a.id, a.name] as [string, string]), def: "556_fmj" },
      { id: "mat", label: "materiał tarczy", kind: "select", options: MATERIALS, def: "concrete" },
      { id: "tCm", label: "grubość tarczy", kind: "number", min: 2.5, max: 100, step: 2.5, unit: "cm", def: 5 },
      { id: "angle", label: "kąt padania (od normalnej)", kind: "number", min: 0, max: 70, step: 5, unit: "°", def: 0 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p)),
  evaluate,
};
