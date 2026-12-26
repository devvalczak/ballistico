import { AMMO, createBullet, createRng, simulateShot } from "../../core";
import { makeCheck, type ChartSpec, type LevelEval, type ParamSpec, type Params } from "../../core/levels/types";
import { applyImpact } from "../damage";
import { ARMOR_PITCH } from "../presets";
import { FieldWorld } from "../raycast";
import { C, MATS, n, newField } from "./kit";
import type { BuiltLevel, LevelDef, LevelScene } from "./types";

/**
 * L10: szyba i szyba pancerna. Pakiet warstw (komórka 2,5 cm = jedna warstwa, grubość rzeczywista wg typu) w betonowej ramie, seria trafień w trójkącie o boku 120 mm
 * (EN 1063). Teoria: klasa odporności z grubości pakietu (docs/BALLISTICS.md „Szyba pancerna”: BR2 ≈ 25–30 mm, BR5 ≈ 55–60, BR6 ≈ 70, BR7 ≈ 80 mm); pomiar: seria
 * `simulateShot` z `applyImpact` (uszkodzenia kumulują się między trafieniami).
 */
type Layer = "glass" | "tempered_glass" | "laminated_glass" | "polycarbonate";
/** Grubość rzeczywista jednej warstwy w polu (mm): szkło 4, hartowane 4, klejone 7, poliwęglan 25. */
const REAL_MM: Record<Layer, number> = { glass: 4, tempered_glass: 4, laminated_glass: 7, polycarbonate: 25 };
const PACKS: Record<string, Layer[]> = {
  single: ["glass"], tempered: ["tempered_glass"], laminated: ["laminated_glass"],
  armor: ["glass", "polycarbonate", "glass", "polycarbonate"],
  armor2: ["glass", "polycarbonate", "glass", "polycarbonate", "glass", "polycarbonate", "glass", "polycarbonate"],
};
/** Wymagana grubość rzeczywista pakietu szkło–poliwęglan (mm) dla zatrzymania amunicji w serii trzech trafień (EN 1063: BR2 25–30, BR5 55–60, BR6 70, BR7 80). */
const REQUIRED_MM: Record<string, number> = { "9x19_fmj": 25, "9x19_hp": 25, "556_fmj": 55, "12ga_slug": 50, "762_fmj": 70, "762_ap": 80, "556_ap": 70 };
const TRIANGLE: Array<[number, number]> = [[0, 0], [0.12, 0], [0.06, 0.104]];
interface P10 { pack: string; ammo: string; shots: number }
const parse = (p: Params): P10 => ({ pack: String(p.pack), ammo: String(p.ammo), shots: +p.shots! });
export const L10_SHOT = { x: 1.5, y: 1.5, z: 0.6 };
const PANE_Z = 1.1;

function build(p: P10): BuiltLevel {
  const layers = PACKS[p.pack]!;
  const f = newField(3, 3, 1.8);
  const z0 = n(PANE_Z);
  const w = n(1.2), cx = n(1.5), cy = n(1.5), z1 = z0 + layers.length * ARMOR_PITCH;
  // Betonowa rama wokół okna 1,2 × 1,2 m.
  f.fillBox(n(0.2), n(0.5), z0, cx - w / 2, n(2.8), z1, "concrete");
  f.fillBox(cx + w / 2, n(0.5), z0, f.nx - n(0.2), n(2.8), z1, "concrete");
  f.fillBox(cx - w / 2, n(0.5), z0, cx + w / 2, cy - w / 2, z1, "concrete");
  f.fillBox(cx - w / 2, cy + w / 2, z0, cx + w / 2, n(2.8), z1, "concrete");
  layers.forEach((m, k) => f.fillPane(cx - w / 2, cy - w / 2, z0 + k * ARMOR_PITCH, cx + w / 2, cy + w / 2, z0 + k * ARMOR_PITCH + 1, m));
  return { field: f, windows: [], notes: [], start: { ...L10_SHOT, yaw: Math.PI, pitch: 0 }, shot: { ammoId: p.ammo, pos: L10_SHOT, yaw: Math.PI, pitch: 0 } };
}

function theoryStops(pack: string, ammo: string): boolean {
  const mm = PACKS[pack]!.reduce((s, l) => s + REAL_MM[l], 0);
  const need = pack === "single" || pack === "tempered" || pack === "laminated" ? Infinity : REQUIRED_MM[ammo] ?? 55;
  return mm >= need;
}
/** Seria `shots` trafień (trójkąt 120 mm) w pakiet; zwraca liczbę zatrzymanych. */
function series(pack: string, ammoId: string, shots: number): number {
  const a = AMMO.find((x) => x.id === ammoId)!;
  const b = build({ pack, ammo: ammoId, shots });
  const world = new FieldWorld(b.field);
  const rng = createRng(7);
  let stopped = 0;
  for (let s = 0; s < shots; s++) {
    const [dx, dy] = TRIANGLE[s % 3]!;
    const tr = simulateShot(world, a, createBullet(a, { x: L10_SHOT.x + dx, y: L10_SHOT.y + dy, z: 0.9 }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng, materials: MATS, maxTime: 0.05 });
    let stop = false;
    for (const e of tr.events) if (e.kind === "impact") { applyImpact(b.field, e, MATS); if (e.result.outcome === "stop") stop = true; }
    if (stop) stopped++;
  }
  return stopped;
}

function evaluate(_s: string, params: Params): LevelEval {
  const p = parse(params);
  const a = AMMO.find((x) => x.id === p.ammo)!;
  const stopsTh = theoryStops(p.pack, p.ammo);
  const got = series(p.pack, p.ammo, p.shots);
  const ammoIds = ["9x19_fmj", "556_fmj", "12ga_slug", "762_fmj", "762_ap"];
  const th: Array<[number, number]> = [], me: Array<[number, number]> = [];
  ammoIds.forEach((id, i) => { th.push([i, theoryStops(p.pack, id) ? 1 : 0]); me.push([i, series(p.pack, id, 3) === 3 ? 1 : 0]); });
  const mm = PACKS[p.pack]!.reduce((s, l) => s + REAL_MM[l], 0);
  const charts: ChartSpec[] = [
    { title: "Czy pakiet zatrzymuje serię 3 trafień (0 = przebity, 1 = zatrzymany)", xLabel: "amunicja: 0 9mm, 1 5.56, 2 slug, 3 7.62, 4 7.62 AP", yLabel: "zatrzymany", curves: [{ label: "teoria (klasa wg grubości pakietu)", kind: "theory", points: th }, { label: "symulacja w polu", kind: "measured", points: me }] },
  ];
  const checks = [makeCheck("seria zatrzymana (liczba trafień)", stopsTh ? p.shots : 0, got, "szt.", 0.01, 0.5)];
  if (stopsTh && p.ammo === "762_ap") checks[0]!.knownGap = "hartowany rdzeń AP w modelu nie pęka na szkle, więc wchodzi w poliwęglan za głęboko (TASKS.md: AF7b)";
  const expected = [
    `pakiet „${p.pack}”: ${PACKS[p.pack]!.length} warstw, rzeczywista grubość ${mm} mm`,
    `${a.name}, seria ${p.shots} trafień w trójkącie 120 mm (EN 1063)`,
    stopsTh ? `ZATRZYMA (wymagane ${REQUIRED_MM[p.ammo] ?? "—"} mm, jest ${mm} mm)` : "PRZEBIJE (pakiet zbyt cienki dla tej amunicji)",
  ];
  return { expected, warnings: [], charts, checks };
}

const SCENES: LevelScene[] = [
  { id: "single", title: "Zwykła szyba 4 mm", hint: "nie zatrzymuje żadnej amunicji", preset: { pack: "single", ammo: "9x19_fmj", shots: 1 } },
  { id: "armor", title: "Szyba pancerna BR5 (58 mm)", hint: "zatrzymuje 9 mm i 5.56, nie 7.62", preset: { pack: "armor", ammo: "556_fmj", shots: 3 } },
  { id: "armor_rifle", title: "Szyba pancerna kontra 7.62", hint: "58 mm to za mało na BR6 (70 mm)", preset: { pack: "armor", ammo: "762_fmj", shots: 1 } },
];
export const L10: LevelDef = {
  id: "l10",
  title: "L10 Szkło i szyby pancerne",
  what: "Pakiet warstw szkło/poliwęglan w betonowej ramie, seria trafień w trójkącie 120 mm. Sprawdza klasy odporności (EN 1063 / UL 752) względem grubości pakietu i kumulację uszkodzeń.",
  formula: "klasa wg grubości: BR2 ≈ 25–30 mm, BR5 ≈ 55–60, BR6 ≈ 70, BR7 ≈ 80 mm",
  scenes: SCENES,
  params(): ParamSpec[] {
    return [
      { id: "pack", label: "pakiet", kind: "select", options: [["single", "zwykła 4 mm"], ["tempered", "hartowana"], ["laminated", "klejona 7 mm"], ["armor", "pancerna 58 mm"], ["armor2", "pancerna podwójna 116 mm"]], def: "armor" },
      { id: "ammo", label: "amunicja", kind: "select", options: AMMO.filter((x) => !x.warhead && !x.pellets).map((x) => [x.id, x.name] as [string, string]), def: "556_fmj" },
      { id: "shots", label: "liczba trafień w serii", kind: "number", min: 1, max: 3, step: 1, unit: "szt.", def: 3 },
    ];
  },
  build: (_s, p) => build(parse(p)),
  evaluate,
};
