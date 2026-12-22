import { friedlanderImpulse, rockingCollapseImpulse, plateBeta, reflectedPressurePa, TNT_J_PER_KG, airOverpressurePa, airPositiveDurationS, dynamicLoadFactor, plateFailurePa, plateNaturalOmega } from "../../core";
import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { AirPanelJob } from "../airload";
import { DensityField } from "../field";
import { C, MATS, matOf, n } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L12: fala w powietrzu a panel ściany. Płyta swobodnie podparta (wysokość 2,5 m, szerokość 3 m, grubość t), obciążenie dynamiczne: p_zastępcze = 2·p_pad·DLF,
 * DLF = min(2, ω·t_d/2) (ω z płyty, t_d z Kinneya–Grahama), zniszczenie przy p_zast. ≥ σ_zg·t²/(β·a²) (β = 0,5). Teoria liczona ze wzorów rdzenia i geometrii poziomu;
 * pomiar: `AirPanelJob` wykrywa panel w polu (grubość, rozpiętość, materiał) i liczy tak samo, więc zgodność dowodzi poprawnego wykrycia panelu (ten sam wynik z pola co ze wzoru).
 */
const MATERIALS: Array<[string, string]> = [["concrete", "beton"], ["brick", "cegła"], ["wood", "drewno"], ["masonry_mortar", "cegła na zaprawie"]];
interface P12 { mat: string; tCm: number; kg: number; distance: number }
const parse = (p: Params): P12 => ({ mat: String(p.mat), tCm: +p.tCm!, kg: +p.kg!, distance: +p.distance! });
const WALL_Z = 0.8, A = 2.5, B = 3.0;

function wallField(p: P12, depthM: number, wallZ = WALL_Z): DensityField {
  const f = new DensityField(n(4), n(3), n(depthM), C);
  f.fillBox(0, 0, 0, f.nx, n(0.2), f.nz, "soil");
  const t = Math.max(2, Math.round(p.tCm / 100 / C));
  f.fillBox(n(0.5), n(0.2), n(wallZ), n(0.5) + n(B), n(0.2) + n(A), n(wallZ) + t, p.mat);
  return f;
}
function build(p: P12): BuiltLevel {
  // W grze ładunek stoi w polu (z = 0,8 m), a ściana w odległości `distance` od niego.
  const wallZ = 0.8 + p.distance;
  const depth = wallZ + p.tCm / 100 + 0.8;
  const f = wallField(p, depth, wallZ);
  return {
    field: f, windows: [], notes: [], start: { x: 2, y: 1.4, z: depth - 0.2, yaw: 0, pitch: 0 },
    blast: { pos: { x: 0.5 + B / 2, y: 1.2, z: 0.8 }, energyJ: p.kg * TNT_J_PER_KG, normal: { x: 0, y: 0, z: 1 }, crater: false, air: true },
  };
}

/** Teoria z geometrii poziomu: ciśnienie zastępcze (Pa) na panelu w odległości d i próg zniszczenia. */
function theory(p: P12, E: number, d: number) {
  const m = matOf(p.mat);
  const t = Math.max(2, Math.round(p.tCm / 100 / C)) * C;
  const young = (m.joint?.youngGPa ?? 10) * 1e9, ft = (m.flexMPa ?? m.holdMPa ?? 1) * 1e6;
  const omega = plateNaturalOmega(young, m.densityKgM3, t, B, A);
  const dur = airPositiveDurationS(E, Math.max(d, 0.5));
  const pr = reflectedPressurePa(airOverpressurePa(E, d), 1);
  const eq = pr * dynamicLoadFactor(omega, dur);
  // Ściana krucha (mur, beton bez zbrojenia) po zarysowaniu przewraca się dopiero, gdy impuls fali przekroczy m·√(g·t) (rocking, Doherty i in. 2002).
  const impulse = friedlanderImpulse(pr, dur), needImpulse = m.fracture === "crumble" ? rockingCollapseImpulse(m.densityKgM3 * t, t) : 0;
  const failPa = plateFailurePa(ft, t, Math.min(A, B), plateBeta(A, B));
  return { eq, failPa, omega, dur, impulse, needImpulse, fails: eq >= failPa && impulse >= needImpulse };
}
const theoryFar = (p: P12, E: number): number => { let far = 0; for (let d = 1; d <= 80; d += 0.5) if (theory(p, E, d).fails) far = d; return far; };

/** Pomiar: analiza paneli w polu (ładunek poza polem, droga fali bez osłon). */
function job(p: P12, E: number, d: number) {
  const f = wallField(p, WALL_Z + 2);
  const c = { x: 0.5 + B / 2, y: 1.2, z: WALL_Z - d };
  const j = new AirPanelJob(f, MATS, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 100, minPa: 300 });
  while (!j.done) j.step(1000);
  return j;
}
const measuredFar = (p: P12, E: number): number => { let far = 0; for (let d = 1; d <= 80; d += 1) if (job(p, E, d).hits.length > 0) far = d; return far; };

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const E = p.kg * TNT_J_PER_KG;
  const th = theory(p, E, p.distance);
  const j = job(p, E, p.distance);
  const tr = j.trace[0];
  const kgs = [p.kg / 4, p.kg / 2, p.kg, p.kg * 2, p.kg * 4];
  const farT = kgs.map((k) => theoryFar(p, k * TNT_J_PER_KG)), farM = kgs.map((k) => measuredFar(p, k * TNT_J_PER_KG));
  const charts: ChartSpec[] = [
    { title: "Zasięg zniszczenia panelu vs ładunek", xLabel: "ładunek [kg TNT]", yLabel: "odległość graniczna [m]", curves: [{ label: "teoria (płyta + DLF)", kind: "theory", points: kgs.map((k, i) => [k, farT[i]!] as [number, number]) }, { label: "analiza w polu", kind: "measured", points: kgs.map((k, i) => [k, farM[i]!] as [number, number]) }] },
    { title: "Obciążenie zastępcze vs próg (ładunek bieżący)", xLabel: "odległość [m]", yLabel: "p [kPa]", curves: [{ label: "p zastępcze (2·p·DLF)", kind: "theory", points: Array.from({ length: 30 }, (_, i) => [1 + i * 1.5, theory(p, E, 1 + i * 1.5).eq / 1000] as [number, number]) }, { label: "próg zniszczenia", kind: "theory", points: [[1, th.failPa / 1000], [45, th.failPa / 1000]] }], vMarks: [{ x: p.distance, label: "panel" }] },
  ];
  const checks = [
    makeCheck("próg zniszczenia panelu (analiza = płyta swobodnie podparta)", th.failPa, tr?.failPa ?? 0, "Pa", 0.03, 50),
    makeCheck("rozpiętość panelu wykryta w polu", A, tr?.spanM ?? 0, "m", 0.03, 0.05),
    makeCheck("zasięg zniszczenia", farT[2]!, farM[2]!, "m", 0.1, 1.5),
  ];
  const fails = th.fails;
  const expected = [
    `${p.mat} ${p.tCm} cm (${A} × ${B} m, swobodnie podparta), ładunek ${p.kg} kg TNT w ${p.distance} m`,
    `p_pad = ${(airOverpressurePa(E, p.distance) / 1000).toFixed(1)} kPa ×2 odbicie × DLF ${dynamicLoadFactor(th.omega, th.dur).toFixed(2)} = ${(th.eq / 1000).toFixed(1)} kPa; próg ${(th.failPa / 1000).toFixed(1)} kPa; impuls ${th.impulse.toFixed(0)} Pa·s, do przewrócenia zarysowanej ściany ${th.needImpulse.toFixed(0)} Pa·s (m·√(g·t))`,
    `${fails ? "PANEL PĘKA (wylatuje)" : th.eq >= th.failPa ? "PANEL PĘKA, ALE STOI (za mały impuls)" : "PANEL STOI"}; zasięg zniszczenia ≈ ${farT[2]!.toFixed(0)} m`,
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "concrete", title: "Ściana betonowa 10 cm", hint: "1 kg TNT w 2 m: przewraca się; w 8 m pęka, ale stoi (impuls 51 < 238 Pa·s); zasięg ≈ 3 m", preset: { mat: "concrete", tCm: 10, kg: 1, distance: 2 } },
  { id: "brick", title: "Mur ceglany 20 cm", hint: "0,5 kg TNT w 4 m: rysa od zginania, ale za mały impuls, by mur 20 cm się przewrócił", preset: { mat: "brick", tCm: 20, kg: 0.5, distance: 4 } },
  { id: "far", title: "Ściana betonowa poza zasięgiem", hint: "ten sam ładunek z 18 m: stoi", preset: { mat: "concrete", tCm: 10, kg: 1, distance: 18 } },
];
export const L12: LevelDef = {
  id: "l12",
  title: "L12 Fala w powietrzu na panele",
  what: "Fala uderzeniowa (Kinney–Graham) obciąża panel ściany jak płytę swobodnie podpartą: obciążenie dynamiczne (DLF z pulsacji płyty i czasu fazy dodatniej) wobec nośności na zginanie. Zarysowana ściana krucha przewraca się dopiero, gdy impuls fali przekroczy m·√(g·t) (rocking). Sprawdza wykrywanie panelu w polu i zasięg zniszczenia.",
  formula: "p_zast. = 2·p(Z)·DLF, DLF = min(2, ω·t_d/2);  p_kr = σ_zg·t²/(β·a²)",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "mat", label: "materiał panelu", kind: "select", options: MATERIALS, def: "concrete" },
      { id: "tCm", label: "grubość", kind: "number", min: 5, max: 40, step: 5, unit: "cm", def: 10 },
      { id: "kg", label: "ładunek", kind: "number", min: 0.05, max: 5, step: 0.05, unit: "kg TNT", def: 1 },
      { id: "distance", label: "odległość ładunku od panelu", kind: "number", min: 2, max: 20, step: 1, unit: "m", def: 8 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
