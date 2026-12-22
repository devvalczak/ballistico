import { AIR_DENSITY, AMMO, MANNEQUIN_REGIONS, TargetState, createBullet, frontalArea, kineticEnergy, penetrationExitSpeed, resistPa, simulateShot } from "../../core";
import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { buildMannequin } from "../scene";
import { FieldWorld } from "../raycast";
import { C, GROUND_M, MATS, matOf, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L15: cele (manekin). Strzał w wybraną strefę ciała z zadanego dystansu; energia oddana strefie sumuje się do progu powalenia (`core/targets.ts`).
 * Teoria: prędkość u celu z analitycznego spadku wykładniczego v = v0·exp(−ρ·C_d·A·d/(2m)), energia oddana = E_przed − E_po przejściu strefy (Poncelet w drewnie/sklejce
 * o grubości strefy z `MANNEQUIN_REGIONS`); liczba trafień do powalenia = ⌈downJ / E_oddana⌉. Pomiar: strzał w manekina w polu gęstości (`buildMannequin`) i `TargetState`.
 */
const ZONES: Record<string, { name: string; aim: [number, number]; mat: string }> = {
  head: { name: "głowa", aim: [0, 1.6], mat: "plywood" },
  torso: { name: "tułów", aim: [0, 1.12], mat: "plywood" },
  legL: { name: "lewa noga", aim: [-0.11, 0.42], mat: "wood" },
  armL: { name: "lewa ręka", aim: [-0.25, 1.12], mat: "wood" },
};
interface P15 { zone: string; ammo: string; distance: number }
const parse = (p: Params): P15 => ({ zone: String(p.zone), ammo: String(p.ammo), distance: +p.distance! });
const FEET = { x: 1.5, z: 1.0 };

function build(p: P15): BuiltLevel {
  const f = newField(3, 2.6, 2);
  buildMannequin(f, n(FEET.x), n(GROUND_M), n(FEET.z));
  const [ax, ay] = ZONES[p.zone]!.aim;
  const pos = { x: FEET.x + ax, y: GROUND_M + ay, z: FEET.z - 0.9 };
  return { field: f, windows: [], notes: [], start: { x: FEET.x, y: 1.6, z: 0.05, yaw: Math.PI, pitch: 0 }, shot: { ammoId: p.ammo, pos, yaw: Math.PI, pitch: 0 } };
}

function theory(p: P15) {
  const a = AMMO.find((x) => x.id === p.ammo)!, z = ZONES[p.zone]!, reg = MANNEQUIN_REGIONS.find((r) => r.id === p.zone)!;
  const k = (AIR_DENSITY * a.dragCoefficient * frontalArea(a.diameterM)) / (2 * a.massKg);
  const v = a.muzzleVelocityMs * Math.exp(-k * p.distance);
  const t = reg.max[2] - reg.min[2];
  const m = matOf(z.mat);
  const vOut = penetrationExitSpeed(a.massKg, frontalArea(a.diameterM) * a.expansion, v, resistPa(m, a), m.densityKgM3, t);
  const dep = kineticEnergy(a.massKg, v) - kineticEnergy(a.massKg, vOut);
  return { v, dep, hits: reg.downJ > 0 ? Math.ceil(reg.downJ / Math.max(dep, 1e-9)) : Infinity, downJ: reg.downJ };
}
/** Pomiar: strzał z dystansu `d` (strzelec poza polem); energia oddana strefie trafiania przez każde trafienie manekina. */
function measure(p: P15, d = p.distance): number {
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const b = build(p);
  const [ax, ay] = ZONES[p.zone]!.aim;
  const tr = simulateShot(new FieldWorld(b.field), a, createBullet(a, { x: FEET.x + ax, y: GROUND_M + ay, z: FEET.z - d }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng: () => 0.999, materials: MATS, maxTime: 3, maxEvents: 6 });
  const ts = new TargetState();
  let dep = 0;
  for (const e of tr.events) if (e.kind === "impact" && (e.hit.materialId === "wood" || e.hit.materialId === "plywood")) {
    const r = ts.hit({ x: e.hit.point.x - FEET.x, y: e.hit.point.y - GROUND_M, z: e.hit.point.z - FEET.z }, e.result.energyDeposited);
    if (r) dep += e.result.energyDeposited;
  }
  return dep;
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const a = AMMO.find((x) => x.id === p.ammo)!, th = theory(p);
  const m = measure(p);
  const ammoIds = ["9x19_fmj", "9x19_hp", "556_fmj", "762_fmj", "762_ap"];
  const thPts: Array<[number, number]> = [], mePts: Array<[number, number]> = [];
  ammoIds.forEach((id, i) => { const q = { ...p, ammo: id }; thPts.push([i, theory(q).dep]); mePts.push([i, measure(q)]); });
  const charts: ChartSpec[] = [
    { title: `Energia oddana strefie „${ZONES[p.zone]!.name}” (J) i próg powalenia`, xLabel: "amunicja: 0 9mm, 1 9mm HP, 2 5.56, 3 7.62, 4 7.62 AP", yLabel: "E oddana [J]", curves: [{ label: "teoria (Poncelet)", kind: "theory", points: thPts }, { label: "pomiar w polu", kind: "measured", points: mePts }], hMarks: th.downJ > 0 ? [{ y: th.downJ, label: "próg powalenia" }] : [] },
  ];
  const checks = [makeCheck("energia oddana strefie", th.dep, m, "J", 0.25, 15)];
  if (th.downJ > 0) checks.push(makeCheck("liczba trafień do powalenia", th.hits, Math.ceil(th.downJ / Math.max(m, 1e-9)), "szt.", 0.35, 1));
  const expected = [
    `${a.name} z ${p.distance} m w ${ZONES[p.zone]!.name}: v u celu ${th.v.toFixed(0)} m/s`,
    `energia oddana strefie ≈ ${th.dep.toFixed(0)} J (próg powalenia ${th.downJ > 0 ? th.downJ + " J" : "brak: ręka nie powala"})`,
    th.downJ > 0 ? `trafień do powalenia: ${th.hits}` : "strefa nie powala",
  ];
  return { expected, warnings: ["próg powalenia z energii oddanej strefie to mechanika gry, nie fizyka: w ranoznawstwie skutek zależy od trafionej struktury (OUN, duże naczynia, kości), a nie od energii (AF20). Fizyką są tu tylko energia oddana (Poncelet) i spadek prędkości z dystansem."], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "head", title: "Głowa (próg 120 J)", hint: "9 mm powala jednym trafieniem", preset: { zone: "head", ammo: "9x19_fmj", distance: 10 } },
  { id: "torso", title: "Tułów (próg 450 J)", hint: "9 mm nie powala jednym trafieniem, 7.62 tak", preset: { zone: "torso", ammo: "9x19_fmj", distance: 10 } },
  { id: "leg", title: "Noga (próg 700 J)", hint: "wymaga karabinu", preset: { zone: "legL", ammo: "556_fmj", distance: 50 } },
];
export const L15: LevelDef = {
  id: "l15",
  title: "L15 Cele i manekiny",
  what: "Strzał w strefę ciała manekina: energia oddana strefie sumuje się do progu powalenia (głowa 120 J, tułów 450 J, noga 700 J). Sprawdza podział na strefy, energię oddaną i spadek prędkości z dystansem. Progi powalenia to umowa gry, nie wynik z literatury.",
  formula: "v = v0·exp(−ρC_dA·d/2m);  E_oddana = E_przed − E_po (Poncelet);  trafień = ⌈próg/E⌉",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "zone", label: "strefa ciała", kind: "select", options: Object.entries(ZONES).map(([id, z]) => [id, z.name] as [string, string]), def: "torso" },
      { id: "ammo", label: "amunicja", kind: "select", options: AMMO.filter((x) => !x.warhead && !x.pellets).map((x) => [x.id, x.name] as [string, string]), def: "9x19_fmj" },
      { id: "distance", label: "dystans", kind: "number", min: 1, max: 100, step: 1, unit: "m", def: 10 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
void C;
