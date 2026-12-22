import { AMMO, createBullet, createRng, patternHalfAngle, pelletDirections, simulateShot } from "../../core";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { DensityField } from "../field";
import { FieldWorld } from "../raycast";
import { C, MATS, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L17: śrut. Wzór rozrzutu naboju wielokulkowego: średnica ≈ 1 cal na jard (0,0278 m/m; `patternDiameterPerMeter`), kulki rozłożone równomiernie na dysku
 * (promień ∝ √u). Teoria: średnia odległość od środka wzoru = ⅔·R, R = ½·0,0278·d; frakcja kulek w promieniu r = (r/R)². Pomiar: tysiąc kulek
 * (kierunki z `pelletDirections`, tor z `simulateShot` w polu gęstości z blachą) i położenia pierwszych trafień względem środka wzoru.
 */
interface P17 { ammo: string; distance: number }
const parse = (p: Params): P17 => ({ ammo: String(p.ammo), distance: +p.distance! });
const SHOOTER_Z = 0.6;

function build(p: P17): BuiltLevel {
  const f = newField(3, 3, p.distance + SHOOTER_Z + 1);
  const z = n(p.distance + SHOOTER_Z);
  f.fillBox(n(0.2), n(0.5), z, f.nx - n(0.2), n(2.8), z + 1, "steel");
  const pos = { x: 1.5, y: 1.5, z: SHOOTER_Z };
  return { field: f, windows: [], notes: [], start: { ...pos, yaw: Math.PI, pitch: 0 }, shot: { ammoId: p.ammo, pos, yaw: Math.PI, pitch: 0 } };
}

/** Pomiar: tysiąc kulek w polu z jedną blachą na dystansie `d` (strzelec poza polem, bo promień jest przycinany do pola). */
function measure(ammoId: string, d: number, count = 1000): { radii: number[]; hits: number } {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const f = new DensityField(n(3), n(3), 6, C);
  f.fillBox(n(0.2) - n(0.1), n(0.5), 2, f.nx - n(0.2), n(2.8), 3, "steel");
  const dirs = pelletDirections({ x: 0, y: 0, z: 1 }, count, patternHalfAngle(a.patternDiameterPerMeter!), createRng(12345));
  const world = new FieldWorld(f);
  const pts: Array<[number, number]> = [];
  for (const dir of dirs) {
    const origin = { x: 1.5, y: 1.5, z: 2 * C - d };
    const tr = simulateShot(world, { ...a, pellets: undefined }, createBullet(a, origin, dir, a.muzzleVelocityMs), { rng: () => 0.999, materials: MATS, maxTime: 2, maxEvents: 1 });
    const hit = tr.events.find((e) => e.kind === "impact");
    if (hit && hit.kind === "impact") pts.push([hit.hit.point.x, hit.hit.point.y]);
  }
  const cx = pts.reduce((s, p) => s + p[0], 0) / Math.max(pts.length, 1);
  // Środek wzoru: oś lufy z poprawką na opadanie (średnia pionowa), więc promień liczymy od środka trafień.
  const cy = pts.reduce((s, p) => s + p[1], 0) / Math.max(pts.length, 1);
  return { radii: pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)), hits: pts.length };
}
const mean = (a: number[]): number => a.reduce((s, x) => s + x, 0) / Math.max(a.length, 1);

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const k = a.patternDiameterPerMeter!;
  const R = (d: number) => (k * d) / 2;
  const m = measure(p.ammo, p.distance);
  const ds = [5, 10, 15, 20, 30, 40];
  const meas = ds.map((d) => [d, 2 * (mean(measure(p.ammo, d, 400).radii) * 1.5)] as [number, number]);
  const inside = (r: number) => m.radii.filter((x) => x <= r).length / Math.max(m.radii.length, 1);
  const rs = linspace(0.02, R(p.distance), 12);
  const charts: ChartSpec[] = [
    { title: "Średnica wzoru śrutu", xLabel: "dystans [m]", yLabel: "średnica [cm]", curves: [{ label: "teoria (1 cal/jard)", kind: "theory", points: linspace(2, 40, 20).map((d) => [d, 2 * R(d) * 100] as [number, number]) }, { label: "pomiar (2·1,5·śr. promień)", kind: "measured", points: meas.map(([d, v]) => [d, v * 100] as [number, number]) }], vMarks: [{ x: p.distance, label: "dystans" }] },
    { title: "Frakcja kulek w promieniu r", xLabel: "r [cm]", yLabel: "frakcja", curves: [{ label: "teoria (r/R)²", kind: "theory", points: rs.map((r) => [r * 100, (r / R(p.distance)) ** 2] as [number, number]) }, { label: "pomiar", kind: "measured", points: rs.map((r) => [r * 100, inside(r)] as [number, number]) }] },
  ];
  const checks = [
    makeCheck("średni promień od środka wzoru", (2 / 3) * R(p.distance), mean(m.radii), "m", 0.06, 0.01),
    makeCheck("frakcja kulek w połowie promienia", 0.25, inside(R(p.distance) / 2), "", 0.15, 0.03),
    makeCheck("kulki w tarczy (trafienia)", 1000, m.hits, "szt.", 0.01, 5),
  ];
  const expected = [
    `${a.name}: ${a.pellets} kulek, wzór ${(k * 100).toFixed(1)} cm na metr (1 cal na jard)`,
    `na ${p.distance} m: średnica wzoru ${(2 * R(p.distance) * 100).toFixed(0)} cm, średni promień ${((2 / 3) * R(p.distance) * 100).toFixed(1)} cm`,
    `w tarczy ${a.pellets} kulek rozkłada się równomiernie na dysku (¼ kulek w połowie promienia)`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "5", title: "Śrut 5 m", hint: "wzór ok. 14 cm", preset: { ammo: "12ga_00buck", distance: 5 } },
  { id: "15", title: "Śrut 15 m", hint: "wzór ok. 42 cm", preset: { ammo: "12ga_00buck", distance: 15 } },
  { id: "30", title: "Śrut 30 m", hint: "wzór ok. 83 cm", preset: { ammo: "12ga_00buck", distance: 30 } },
];
export const L17: LevelDef = {
  id: "l17",
  title: "L17 Śrut",
  what: "Nabój wielokulkowy: wzór rozrzutu rośnie liniowo z dystansem (1 cal na jard), kulki leżą równomiernie na dysku. Sprawdza `pelletDirections` i niezależny tor każdej kulki.",
  formula: "d_wzoru = 0,0278·d;  r_śr = ⅔·R;  P(r) = (r/R)²",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "ammo", label: "amunicja", kind: "select", options: AMMO.filter((a) => a.pellets).map((a) => [a.id, a.name] as [string, string]), def: "12ga_00buck" },
      { id: "distance", label: "dystans", kind: "number", min: 2, max: 30, step: 1, unit: "m", def: 15 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
