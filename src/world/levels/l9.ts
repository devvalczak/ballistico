import { AIR_DENSITY, AMMO, GRAVITY, dragCoefficientAt, WEAPONS, createBullet, frontalArea, simulateShot } from "../../core";
import { RETENTION_POINTS } from "../../core/levels/literature";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { MATS, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L9: tor lotu i rozrzut. Strzał poziomy z lufy na wysokości h; teoria: równanie ruchu z oporem kwadratowym całkowane niezależnie (RK4, krok 0,1 ms)
 * oraz parabola bez oporu; pomiar: tor z `simulateShot` (krok gry 1/240 s, Euler półjawny). Rozrzut: stożek z MOA (rozkład jednostajny w kole),
 * promień grupy r = MOA·d·√p dla frakcji p trafień. Pole poziomu jest małe (strzelnica 300 m nie mieści się w polu 2,5 cm), więc tor rysuje się
 * w grze jako smuga pocisku (strzał oddawany przy starcie), a porównanie liczy się poza polem.
 */
const MOA = 0.000290888;
interface P9 { ammo: string; moa: number; height: number; distance: number }
const parse = (p: Params): P9 => ({ ammo: String(p.ammo), moa: +p.moa!, height: +p.height!, distance: +p.distance! });

/** Niezależny całkownik RK4: y(x) toru poziomego strzału, opór kwadratowy ½ρ·C_d(M)·A·v²/m (Cd(M) z krzywej G7, AF9). */
function rk4Drop(ammoId: string, v0: number, height: number, distances: number[]): number[] {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const kA = (0.5 * AIR_DENSITY * frontalArea(a.diameterM)) / a.massKg, bd = { dragCoefficient: a.dragCoefficient, g7Form: a.g7FormFactor };
  const f = (s: number[]): number[] => { const v = Math.hypot(s[2]!, s[3]!), k = kA * dragCoefficientAt(bd, v); return [s[2]!, s[3]!, -k * v * s[2]!, -GRAVITY - k * v * s[3]!]; };
  let s = [0, height, v0, 0];
  const dt = 1e-4, out: number[] = [];
  let t = 0;
  for (const d of distances) {
    while (s[0]! < d && t < 10) {
      const k1 = f(s), k2 = f(s.map((x, i) => x + 0.5 * dt * k1[i]!)), k3 = f(s.map((x, i) => x + 0.5 * dt * k2[i]!)), k4 = f(s.map((x, i) => x + dt * k3[i]!));
      s = s.map((x, i) => x + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!));
      t += dt;
    }
    out.push(height - s[1]!);
  }
  return out;
}
function gameDrops(ammoId: string, v0: number, height: number, distances: number[]): number[] {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const tr = simulateShot({ raycast: () => null }, a, createBullet(a, { x: 0, y: height, z: 0 }, { x: 1, y: 0, z: 0 }, v0), { rng: () => 0.5, materials: MATS, maxTime: 8, minSpeed: 5 });
  return distances.map((d) => {
    for (let i = 1; i < tr.path.length; i++) {
      const p0 = tr.path[i - 1]!, p1 = tr.path[i]!;
      if (p1.x >= d) return height - (p0.y + ((d - p0.x) / Math.max(p1.x - p0.x, 1e-9)) * (p1.y - p0.y));
    }
    return NaN;
  });
}
/** Ułamek zachowanej prędkości v/v0 w grze na odległościach `distances` (krok gry stały: prędkość z długości odcinków toru). */
export function gameRetention(ammoId: string, distances: number[]): number[] {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const tr = simulateShot({ raycast: () => null }, a, createBullet(a, { x: 0, y: 1000, z: 0 }, { x: 1, y: 0, z: 0 }, a.muzzleVelocityMs), { rng: () => 0.5, materials: MATS, maxTime: 4, minSpeed: 5 });
  const seg = (i: number) => Math.hypot(tr.path[i]!.x - tr.path[i - 1]!.x, tr.path[i]!.y - tr.path[i - 1]!.y);
  const s0 = seg(2);
  return distances.map((d) => { for (let i = 2; i < tr.path.length; i++) if (tr.path[i]!.x >= d) return seg(i) / s0; return NaN; });
}
const muzzle = (id: string): number => { const a = AMMO.find((x) => x.id === id)!; return a.muzzleVelocityMs * (WEAPONS.find((w) => w.caliber === a.caliber)?.velocityFactor ?? 1); };

function build(p: P9): BuiltLevel {
  const f = newField(2, 2, 2);
  return { field: f, windows: [], notes: [], start: { x: 1, y: p.height, z: 0.6, yaw: Math.PI, pitch: 0 }, shot: { ammoId: p.ammo, pos: { x: 1, y: p.height, z: 0.6 }, yaw: Math.PI, pitch: 0 } };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const v0 = muzzle(p.ammo);
  const dmax = Math.max(100, p.distance * 1.2);
  const ds = linspace(10, dmax, 12);
  const th = rk4Drop(p.ammo, v0, p.height, ds), gm = gameDrops(p.ammo, v0, p.height, ds);
  const parab = ds.map((d) => 0.5 * GRAVITY * (d / v0) ** 2);
  const pts = (ys: number[]) => ds.map((d, i) => [d, ys[i]!] as [number, number]);
  const [thD] = rk4Drop(p.ammo, v0, p.height, [p.distance]);
  const [gmD] = gameDrops(p.ammo, v0, p.height, [p.distance]);
  const R90 = (d: number) => p.moa * MOA * d * Math.sqrt(0.9) * 100;
  const charts: ChartSpec[] = [
    { title: "Opadanie toru (strzał poziomy)", xLabel: "dystans [m]", yLabel: "spadek [m]", curves: [{ label: "parabola bez oporu", kind: "theory", points: pts(parab) }, { label: "RK4 z oporem (teoria)", kind: "theory", points: pts(th) }, { label: "tor w grze", kind: "measured", points: pts(gm) }], vMarks: [{ x: p.distance, label: "dystans celu" }] },
    { title: "Promień grupy (90% trafień)", xLabel: "dystans [m]", yLabel: "r90 [cm]", curves: [{ label: `${p.moa} MOA`, kind: "theory", points: ds.map((d) => [d, R90(d)] as [number, number]) }] },
  ];
  const checks = [
    makeCheck("opadanie toru na dystansie celu", thD!, gmD!, "m", 0.03, 0.01),
  ];
  // AF18: dane zmierzone (tablice producentów), nie to samo równanie: zachowana prędkość v/v0 na 100–500 jd.
  const ret = RETENTION_POINTS.filter((r) => r.ammo === p.ammo);
  if (ret.length) {
    const got = gameRetention(p.ammo, ret.map((r) => r.rangeM));
    charts.push({ title: "Zachowana prędkość v/v0 (tablice producentów)", xLabel: "dystans [m]", yLabel: "v/v0", curves: [{ label: "tablice M80 (średnia 2 źródeł)", kind: "theory", points: ret.map((r) => [r.rangeM, r.ratio] as [number, number]) }, { label: "lot w grze", kind: "measured", points: ret.map((r, i) => [r.rangeM, got[i]!] as [number, number]) }] });
    ret.forEach((r, i) => checks.push(makeCheck(`v/v0 na ${r.rangeM.toFixed(0)} m (${r.source})`, r.ratio, got[i]!, "", 0.05, r.spread)));
  }
  const expected = [
    `${a.name}: v0 = ${v0.toFixed(0)} m/s, lufa ${p.height} m nad gruntem, strzał poziomy`,
    `spadek na ${p.distance} m: ${thD!.toFixed(2)} m (z oporem; bez oporu ${(0.5 * GRAVITY * (p.distance / v0) ** 2).toFixed(2)} m)`,
    `rozrzut ${p.moa} MOA: 90% trafień w promieniu ${R90(p.distance).toFixed(1)} cm na ${p.distance} m`,
  ];
  return { expected, warnings: ["pole poziomu jest małe: tor liczony poza polem (smuga pocisku w grze), porównanie dwóch całkowań tego samego równania"], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "556", title: "5.56 FMJ: 300 m", hint: "spadek toru i rozrzut karabinu", preset: { ammo: "556_fmj", moa: 1, height: 1.5, distance: 300 } },
  { id: "9mm", title: "9 mm: 100 m", hint: "pistolet: duży spadek na 100 m", preset: { ammo: "9x19_fmj", moa: 4, height: 1.5, distance: 100 } },
  { id: "762", title: "7.62 FMJ: 300 m", hint: "cięższy pocisk, mniejszy wpływ oporu", preset: { ammo: "762_fmj", moa: 1, height: 1.5, distance: 300 } },
];
export const L9: LevelDef = {
  id: "l9",
  title: "L9 Trajektoria i rozrzut",
  what: "Tor pocisku z grawitacją i oporem kwadratowym (całkowanie gry kontra niezależne RK4) oraz rozrzut stożkowy w MOA. Sprawdza spadek toru wraz z dystansem i promień grupy.",
  formula: "dv/dt = −g − (½ρC_dA/m)·v·v;  rozrzut: r = MOA·d·√p",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "ammo", label: "amunicja", kind: "select", options: AMMO.filter((a) => !a.warhead && !a.pellets).map((a) => [a.id, a.name] as [string, string]), def: "556_fmj" },
      { id: "moa", label: "rozrzut broni", kind: "number", min: 0.25, max: 20, step: 0.25, unit: "MOA", def: 1 },
      { id: "height", label: "wysokość lufy", kind: "number", min: 0.5, max: 3, step: 0.1, unit: "m", def: 1.5 },
      { id: "distance", label: "dystans celu", kind: "number", min: 25, max: 500, step: 25, unit: "m", def: 300 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
