import { connectionSpec } from "../../core/connection";
import { G } from "../../core/levels/profile";
import { linspace, makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { C, MAX_SWEEP_KG, blockHeightFor, blockKg, evenCells, failReachable, matOf, n, newField, sweepMass, sweepTop, worstSections, GROUND_M } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L7: połączenia (data/connections.json). Płyta z materiału A jest przytwierdzona do podpory z materiału B tylko stykiem; na płycie wisi klocek z tego
 * samego materiału (jedna bryła, więc tylko jeden styk w układzie). Odrywanie (płyta pod sufitem) i ścinanie (płyta przy ścianie, ciężar wzdłuż styku).
 * Teoria: F_max = nośność_styku·A_styku (smugowana: MPa na pole styku), `connectionSpec`. Ześlizg dopuszczalny do `slipM` jest podany informacyjnie.
 */
const MATERIALS: Array<[string, string]> = [["wood", "drewno"], ["steel", "stal"], ["brick", "cegła"], ["concrete", "beton"], ["glass", "szkło"], ["plaster", "tynk"]];
const SUPPORTS: Array<[string, string]> = [["concrete", "beton"], ["brick", "cegła"], ["wood", "drewno"], ["steel", "stal"]];
interface P7 { dir: string; mat: string; support: string; wCm: number; hCm: number; mass: number }
const parse = (p: Params): P7 => ({ dir: String(p.dir), mat: String(p.mat), support: String(p.support), wCm: +p.wCm!, hCm: +p.hCm!, mass: +p.mass! });

function buildGeometry(p: P7, mass: number) {
  const w = evenCells(p.wCm / 100), h = evenCells(p.hCm / 100);
  const g0 = n(GROUND_M);
  const side = w;
  const hb = mass > 0 ? blockHeightFor(p.mat, mass, side) : 0;
  const t = 4; // grubość płyty 10 cm (komórki)
  const f = newField(2.4, GROUND_M + 2.6 + (h + hb) * C, 1.4);
  const cx = n(1.2), cz = n(0.7);
  let area: number, win: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }, yIface: number, xIface: number;
  if (p.dir === "pull") {
    // Sufit z materiału B (belka ponad płytą na dwóch filarach z B), płyta wisi pod nim, klocek pod płytą.
    const top = g0 + hb + h + 8, ceilT = top + 12;
    f.fillBox(n(0.2), g0, cz - 12, n(0.2) + 10, ceilT, cz + 12, p.support);
    f.fillBox(f.nx - n(0.2) - 10, g0, cz - 12, f.nx - n(0.2), ceilT, cz + 12, p.support);
    f.fillBox(n(0.2), top, cz - 12, f.nx - n(0.2), ceilT, cz + 12, p.support);
    const yB = top - h;
    f.fillBox(cx - w / 2, yB, cz - w / 2, cx + w / 2, top, cz + w / 2, p.mat);
    if (hb > 0) f.fillBox(cx - side / 2, yB - hb, cz - side / 2, cx + side / 2, yB, cz + side / 2, p.mat);
    area = (w * C) ** 2;
    yIface = top;
    xIface = cx;
    win = { i0: cx - 4, j0: yB - hb, k0: cz - 4, i1: cx + 4, j1: yB - hb + 2, k1: cz + 4 };
  } else {
    // Ściana z B na gruncie; płyta A przylega do jej ściany (grubość t, wysokość h, szerokość w), klocek A wisi pod płytą.
    const x0 = n(0.4);
    f.fillBox(x0 - 20, g0, cz - 24, x0, g0 + hb + h + 20, cz + 24, p.support);
    const yTop = g0 + hb + h;
    f.fillBox(x0, yTop - h - hb, cz - w / 2, x0 + t, yTop, cz + w / 2, p.mat);
    area = h * C * (w * C);
    yIface = yTop - h / 2;
    xIface = x0;
    win = { i0: x0, j0: yTop - h - hb, k0: cz - w / 2, i1: x0 + t, j1: yTop - h - hb + 2, k1: cz + w / 2 };
  }
  const built: BuiltLevel = { field: f, windows: [win], start: { x: 1.2, y: GROUND_M + 1.2, z: 1.3, yaw: 0, pitch: 0 }, notes: [] };
  return { built, area, massKg: hb > 0 ? blockKg(p.mat, side, hb) : 0, plateKg: matOf(p.mat).densityKgM3 * area * (p.dir === "pull" ? h * C : t * C) * (p.dir === "pull" ? 1 : 1), yIface: yIface * C, xIface: xIface * C, hb };
}

function theory(p: P7, g: ReturnType<typeof buildGeometry>, mass: number) {
  const spec = connectionSpec(matOf(p.mat), matOf(p.support));
  const cap = p.dir === "pull" ? spec.tensionPa : spec.shearPa;
  const plateKg = g.plateKg;
  const F = (g.massKg + plateKg) * G, forceN = p.mass > 0 || mass > 0 ? F : plateKg * G;
  const capN = cap * g.area;
  const failKg = Math.max(0, capN / G - plateKg);
  return { spec, capPa: cap, areaM2: g.area, forceN, sigmaPa: forceN / g.area, ratio: forceN / capN, failMassKg: failKg, capN };
}
function measure(p: P7, mass: number) {
  const g = buildGeometry(p, mass);
  const secs = worstSections(g.built.field, g.built.windows[0]!);
  return { ratio: secs[0]?.neck.ratio ?? 0, mode: secs[0]?.neck.load?.mode, g };
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const base = measure(p, p.mass);
  const th = theory(p, base.g, p.mass);
  const sw = sweepMass((mm) => { const me = measure(p, mm); return { massKg: me.g.massKg, measured: me.ratio, theory: theory(p, me.g, mm).ratio }; }, sweepTop(th.failMassKg, p.mass, 50));
  const xs = linspace(0, Math.min(MAX_SWEEP_KG, Math.max(th.failMassKg * 1.4, p.mass * 1.2, 50)), 20);
  const charts: ChartSpec[] = [
    { title: "Stosunek obciążenia do nośności styku", xLabel: "masa klocka [kg]", yLabel: "F / F_max", curves: [{ label: "teoria (τ·A)", kind: "theory", points: sw.theory }, { label: "pomiar w polu", kind: "measured", points: sw.measured }], hMarks: [{ y: 1, label: "zerwanie styku" }] },
    { title: `Siła w styku i nośność ${p.dir === "pull" ? "(odrywanie)" : "(ścinanie)"}`, xLabel: "masa klocka [kg]", yLabel: "F [kN]", curves: [{ label: "siła w styku", kind: "theory", points: xs.map((m) => [m, (m + th.forceN / G - base.g.massKg) * G / 1000] as [number, number]) }, { label: "nośność styku", kind: "theory", points: xs.map((m) => [m, th.capN / 1000] as [number, number]) }] },
  ];
  const checks = [makeCheck("stosunek obciążenia do nośności styku", th.ratio, base.ratio, "", 0.35, 0.05)];
  if (Number.isFinite(sw.failMeasured) && failReachable(th.failMassKg)) checks.push(makeCheck("masa niszcząca styk", th.failMassKg, sw.failMeasured, "kg", 0.4, 3));
  const warnings: string[] = [];
  if (p.dir === "shear") {
    const gap = "ścinanie styku pionowego (płyta przy ścianie) nie jest oceniane przez analizę przekrojów: znany brak (TASKS.md); nośność i wykres to teoria z connections.json";
    for (const c of checks) c.knownGap = gap;
    warnings.push(gap);
  }
  const expected = [
    `${p.mat} (płyta ${p.wCm}×${p.hCm} cm) na ${p.support}: ${th.spec.kind}`,
    `${p.dir === "pull" ? "odrywanie" : "ścinanie"}: nośność ${(th.capPa / 1e6).toFixed(3)} MPa × pole ${(th.areaM2 * 1e4).toFixed(0)} cm² = ${(th.capN / 1000).toFixed(2)} kN; siła ${(th.forceN / 1000).toFixed(2)} kN`,
    `stosunek ${th.ratio.toFixed(2)} → ${th.ratio >= 1 ? "STYK PUSZCZA" : "TRZYMA"}; masa niszcząca ${th.failMassKg.toFixed(0)} kg; ześlizg do ${(th.spec.slipM * 1000).toFixed(0)} mm`,
  ];
  return { expected, warnings, charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "pull", title: "Płyta pod sufitem (odrywanie)", hint: "drewno na betonie: gwoździe/kotwy, nośność na pole styku", preset: { dir: "pull", mat: "wood", support: "concrete", wCm: 20, hCm: 20, mass: 5 } },
  { id: "shear", title: "Płyta na ścianie (ścinanie)", hint: "ciężar działa wzdłuż styku, nośność ścinania jest większa od odrywania", preset: { dir: "shear", mat: "wood", support: "brick", wCm: 20, hCm: 30, mass: 10 } },
];
export const L7: LevelDef = {
  id: "l7",
  title: "L7 Połączenia",
  what: "Płyta przytwierdzona do podpory tylko stykiem (gwoździe, kotwy, zaprawa, spoina): nośność liczona na pole styku z data/connections.json, a nie wytrzymałością materiału. Odrywanie od sufitu i ścinanie przy ścianie.",
  formula: "F_max = nośność_styku [MPa] · A_styku;  odrywanie: τ_rozc.;  ścinanie: τ_ścin.",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "dir", label: "kierunek obciążenia", kind: "select", options: [["pull", "odrywanie (płyta pod sufitem)"], ["shear", "ścinanie (płyta na ścianie)"]], def: "pull" },
      { id: "mat", label: "materiał płyty", kind: "select", options: MATERIALS, def: "wood" },
      { id: "support", label: "materiał podpory", kind: "select", options: SUPPORTS, def: "concrete" },
      { id: "wCm", label: "szerokość płyty", kind: "number", min: 10, max: 40, step: 5, unit: "cm", def: 20 },
      { id: "hCm", label: "wysokość płyty (ścinanie) / grubość (odrywanie)", kind: "number", min: 10, max: 60, step: 5, unit: "cm", def: 20 },
      { id: "mass", label: "masa klocka", kind: "number", min: 0, max: 5000, step: 5, unit: "kg", def: 5 },
    ];
  },
  build: (_s, p) => buildGeometry(parse(p), parse(p).mass).built,
  evaluate,
};
