import { TNT_J_PER_KG, airOverpressurePa, airPositiveDurationS, materialMap } from "../../core";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { blastField } from "../blast";
import { ISO, ISO_D } from "../field";
import { C, MATS, n } from "./kit";
import { DensityField } from "../field";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L11: wybuch. Ładunek przy ścianie (masywie) z jednego materiału. Teoria (skalowanie Hopkinsona–Cranza): objętość krateru jest proporcjonalna do energii ładunku
 * (promień ∝ W^(1/3)), a nadciśnienie fali zależy od Z = R/W^(1/3) (Kinney–Graham, `airOverpressurePa`). Pomiar: `blastField` na polu gęstości, objętość usunięta dla ładunków
 * W/4 i 4W; nachylenie log–log objętości względem masy ma wynosić 1 ± 0,2 (beton 1,5 i grunt 0,65 są dziś poza tolerancją: AF17).
 * Brak kalibracji absolutnej krateru do danych z literatury (docs/BALLISTICS.md: krater dostrojony do rzędu wielkości) — ten poziom pilnuje skalowania, nie liczby.
 */
void materialMap;
const MATERIALS: Array<[string, string]> = [["concrete", "beton"], ["brick", "cegła"], ["wood", "drewno"], ["soil", "grunt"]];
interface P11 { mat: string; kg: number }
const parse = (p: Params): P11 => ({ mat: String(p.mat), kg: +p.kg! });
const FACE = 40;

function field(mat: string): DensityField {
  const f = new DensityField(160, 100, 160, C);
  f.fillBox(1, 1, FACE, 159, 99, FACE + 40, mat);
  return f;
}
const solid = (f: DensityField): number => { let c = 0; for (let i = 0; i < f.dens.length; i++) if (f.dens[i]! >= ISO_D) c++; return c; };
const centre = { x: 2.0, y: 1.25, z: (FACE - 1) * C };

function build(p: P11): BuiltLevel {
  return { field: field(p.mat), windows: [], notes: [], start: { x: 2, y: 1.25, z: 0.5, yaw: Math.PI, pitch: 0 }, blast: { pos: { ...centre }, energyJ: p.kg * TNT_J_PER_KG, normal: { x: 0, y: 0, z: -1 }, crater: true, air: false } };
}
export function craterVolumeCm3(mat: string, kg: number): number {
  const f = field(mat);
  const before = solid(f);
  blastField(f, MATS, centre.x, centre.y, centre.z, kg * TNT_J_PER_KG);
  return (before - solid(f)) * C ** 3 * 1e6;
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const kgs = [p.kg / 4, p.kg / 2, p.kg, p.kg * 2, p.kg * 4];
  const vols = kgs.map((k) => craterVolumeCm3(p.mat, k));
  const slope = Math.log(vols[4]! / Math.max(vols[0]!, 1)) / Math.log(16);
  const vRef = vols[2]!;
  const rs = linspace(1, 40, 40);
  const E = p.kg * TNT_J_PER_KG;
  const charts: ChartSpec[] = [
    { title: "Objętość krateru vs masa ładunku (skalowanie V ∝ W)", xLabel: "ładunek [kg TNT]", yLabel: "V [cm³]", curves: [{ label: "teoria V ∝ W (od środka)", kind: "theory", points: kgs.map((k) => [k, (vRef * k) / p.kg] as [number, number]) }, { label: "blastField", kind: "measured", points: kgs.map((k, i) => [k, vols[i]!] as [number, number]) }] },
    { title: "Nadciśnienie fali w powietrzu (Kinney–Graham, wybuch naziemny)", xLabel: "odległość [m]", yLabel: "p [kPa]", curves: [{ label: `${p.kg} kg TNT`, kind: "theory", points: rs.map((r) => [r, airOverpressurePa(E, r) / 1000] as [number, number]) }], hMarks: [{ y: 7, label: "7 kPa: częściowa rozbiórka domu (TNO)" }, { y: 1, label: "1 kPa: szyby" }] },
  ];
  // Tolerancja ±0,2 (AF19; wcześniej ±0,55 przepuszczała grunt 0,65 i beton 1,5). Grunt i beton są poza nią: AF17 (kalibracja krateru).
  const checks = [makeCheck("nachylenie log–log objętości względem masy", 1, slope, "", 0.2)];
  const dur = airPositiveDurationS(E, 5);
  const expected = [
    `${p.kg} kg TNT przy powierzchni (${p.mat}): krater ${(vRef).toFixed(0)} cm³ (promień zastępczy ${(Math.cbrt((3 * vRef) / (4 * Math.PI * 1e6) * 1e6) * 1).toFixed(1)} cm)`,
    `skalowanie: krater ×${(vols[4]! / Math.max(vols[0]!, 1)).toFixed(1)} dla ładunku ×16 (teoria ×16: V ∝ W)`,
    `fala: p(5 m) = ${(airOverpressurePa(E, 5) / 1000).toFixed(1)} kPa, faza dodatnia ${(dur * 1000).toFixed(1)} ms; 7 kPa na ${(() => { let r = 1; while (r < 200 && airOverpressurePa(E, r) > 7000) r += 0.5; return r; })().toFixed(0)} m`,
  ];
  return { expected, warnings: ["brak kalibracji absolutnej krateru do literatury (docs/BALLISTICS.md): poziom pilnuje skalowania i fali"], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "concrete", title: "Ładunek przy betonie", hint: "0,4 kg TNT", preset: { mat: "concrete", kg: 0.4 } },
  { id: "brick", title: "Ładunek przy murze ceglanym", hint: "miękki materiał: większy krater", preset: { mat: "brick", kg: 0.4 } },
  { id: "soil", title: "Ładunek przy gruncie", hint: "grunt: krater największy", preset: { mat: "soil", kg: 0.4 } },
];
export const L11: LevelDef = {
  id: "l11",
  title: "L11 Wybuch",
  what: "Ładunek przy ścianie z jednego materiału: krater rośnie proporcjonalnie do energii (V ∝ W), a fala w powietrzu słabnie z odległością skalowaną Z = R/W^(1/3) (Kinney–Graham, wybuch naziemny).",
  formula: "V ∝ W (kruszenie, energia/wytrzymałość);  Z = R/W^(1/3);  p = f(Z) (Kinney–Graham ×1,8 dla wybuchu naziemnego)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał ściany", kind: "select", options: MATERIALS, def: "concrete" },
      { id: "kg", label: "ładunek", kind: "number", min: 0.05, max: 2, step: 0.05, unit: "kg TNT", def: 0.4 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
void n;
