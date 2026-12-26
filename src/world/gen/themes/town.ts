import { modelPrefab, type ModelId } from "../../models";
import { CELL } from "../../scene";
import { PAINTS } from "../../vehicle";
import genJson from "../../../../data/mapgen.json";
import { GRAIN } from "../../field";
import type { Brush } from "../brush";
import type { Side } from "../layout";
import type { BuildCtx, MapMeta, ModuleCfg, Preset, Theme, ThemeCfg } from "../sector";
import { bars, bench, bin, car, chest, crate, lamp, loot, model, modelLoot, streetlamp, torch, tree } from "./props";

/**
 * Motyw „miasto o zmierzchu”: ulice bez stropu, podwórka za murem, parterowe domy z płaskim dachem na belkach i piętrowa kamienica z tarasem. Ten sam generator, pędzel,
 * materiały i nośność co w lochach; różni się presetami, otoczeniem (`env`) i nazwami (`text`) z `data/mapgen.json`. Wysokości ścian zależą
 * od tego, co stoi po obu stronach: dom 3,4 m, brama 2,8 m, reszta to mur 2,2 m, przez który nie widać ani nie da się przejść.
 */
export const TOWN_CFG = genJson.themes.town as unknown as ThemeCfg;
const W = 0.2, S = TOWN_CFG.module.sizeM, ROOF = 2.75;
/** Kamienica: poziom piętra, sufit piętra, wierzch ścian piętra i attyka tarasu (m nad posadzką). */
const UP = 3.1, CEIL2 = 5.6, WALL2 = 6.0, PARAPET = 4.0;
const HOUSES = new Set(["kamienica", "dom", "sklep", "szopa", "warsztat"]), GATES = new Set(["wjazd", "wyjazd"]);
const wallH = (a: string, b: string | null): number => (a === "kamienica" || b === "kamienica" ? PARAPET : HOUSES.has(a) || (b !== null && HOUSES.has(b)) ? 3.4 : GATES.has(a) || (b !== null && GATES.has(b)) ? 2.8 : 2.2);

const doors = (list: ReadonlyArray<readonly [number, number, number]>) => list.map(([x, z, side]) => ({ x, z, side: side as Side, kind: "door" as const }));

/** Przejścia zawsze bez drzwi: ciasne miejsca z dużym obiektem na środku. */
const open = <T extends object>(list: T[]) => list.map((k) => ({ ...k, style: "arch" }));

/** Dach domu: belki sosnowe 20 × 25 cm co 1,2 m w poprzek (oś z), na nich deski. Zakres `z0`..`z1` to osie ścian, na których leżą belki. */
function roof(b: Brush, w: number, z0: number, z1: number, y = ROOF): void {
  for (let x = 0.8; x < w - 0.1; x += 1.2) b.box(x - 0.1, y, z0, x + 0.1, y + 0.25, z1, "wood", GRAIN.z);
  b.box(0.1, y + 0.25, z0 + 0.1, w - 0.1, y + 0.35, z1 - 0.1, "wood", GRAIN.x);
}
/** Okno 1,2 × 1 m w ścianie krawędzi zamiast nieużytych drzwi: nadproże z betonu, rama i szyba. */
function windows(c: BuildCtx, q: Preset): void {
  const b = c.b;
  q.sockets.forEach((k, i) => {
    if (c.used[i]) return;
    const along = k.side % 2 === 0, u = (along ? k.x : k.z) * S + S / 2, v = [k.z, k.x + 1, k.z + 1, k.x][k.side]! * S; // środek wzdłuż ściany i oś ściany
    windowAt(b, along, u, v, 1);
  });
}
/** Okno o środku `u` wzdłuż ściany, której oś leży w `v`; `sill` = parapet (m). */
function windowAt(b: Brush, along: boolean, u: number, v: number, sill: number): void {
  const at = (f: (x0: number, z0: number, x1: number, z1: number) => void, a0: number, a1: number, d0: number, d1: number) => (along ? f(u + a0, v + d0, u + a1, v + d1) : f(v + d0, u + a0, v + d1, u + a1)), s = sill;
  at((x0, z0, x1, z1) => b.clear(x0, s, z0, x1, s + 1, z1), -0.6, 0.6, -0.2, 0.2);
  at((x0, z0, x1, z1) => b.box(x0, s + 1, z0, x1, s + 1.2, z1, "concrete"), -0.8, 0.8, -0.2, 0.2);
  for (const [a0, a1] of [[-0.6, -0.55], [0.55, 0.6], [-0.025, 0.025]] as const) at((x0, z0, x1, z1) => b.box(x0, s, z0, x1, s + 1, z1, "wood", GRAIN.y), a0, a1, -0.05, 0.05);
  for (const y of [s, s + 0.95]) at((x0, z0, x1, z1) => b.box(x0, y, z0, x1, y + 0.05, z1, "wood", along ? GRAIN.x : GRAIN.z), -0.6, 0.6, -0.05, 0.05);
  for (const [a0, a1] of [[-0.55, -0.025], [0.025, 0.55]] as const) at((x0, z0, x1, z1) => b.pane(x0, s + 0.05, z0, x1, s + 0.95, z1, "glass"), a0, a1, 0, 0.025);
}

const SIGNS = genJson.themes.town.signs as Record<string, string[] | undefined>;
/** Szyld z deski 5 cm na ścianie: środek (x, y) na licu `z`, wystaje w stronę `n` (0 = −z, 2 = +z). */
function sign(b: Brush, meta: MapMeta, id: string, x: number, y: number, z: number, n: 0 | 2, w: number, h: number, rng: () => number): void {
  const d = n === 2 ? 1 : -1, list = SIGNS[id]!, colors = ["#ffb45a", "#7fd8ff", "#ff6a5a", "#9dff9a"];
  b.box(x - w / 2, y - h / 2, Math.min(z, z + d * 0.05), x + w / 2, y + h / 2, Math.max(z, z + d * 0.05), "wood", GRAIN.x);
  const text = list[Math.floor(rng() * list.length)]!, color = colors[Math.floor(rng() * colors.length)]!;
  meta.signs.push({ ...b.point(x, y, z + d * 0.056), yaw: b.yaw(n), w: w - 0.08, h: h - 0.06, text, color, mount: b.point(x, y, z + d * 0.0375) });
}

// --- ulice ---
const STREET: readonly ModelId[] = ["hydrant", "utility_box", "trash_can", "wood_bench", "barrier"];
const street = (id: string, sides: Side[]): Preset => ({
  id, w: 1, d: 1, sockets: sides.map((side) => ({ x: 0, z: 0, side, kind: "hall" as const })),
  build(c) {
    const { b } = c, arm = [false, false, false, false], e = S - W, mid = S / 2;
    sides.forEach((s, i) => { arm[s] = c.used[i]!; });
    const shut = ([0, 1, 2, 3] as Side[]).filter((s) => !arm[s]);
    // Chodnik przy zamkniętych bokach (równo z jezdnią, żeby nic nie blokowało drogi).
    for (const s of shut) { const [x0, z0, x1, z1] = [[W, W, e, 0.9], [S - 0.9, W, e, e], [W, S - 0.9, e, e], [W, W, 0.9, e]][s] as [number, number, number, number]; b.box(x0, -0.1, z0, x1, 0, z1, "concrete"); }
    const side = shut[Math.floor(c.rng() * shut.length)];
    if (side !== undefined) {
      const d = 1.6, x = mid + [0, d, 0, -d][side]!, z = mid + [-d, 0, d, 0][side]!;
      streetlamp(c, x, z, ((side + 2) % 4) as Side);
      if (shut.length < 3 && c.rng() < 0.5) bin(b, x + (side % 2 ? 0 : 0.6), z + (side % 2 ? 0.6 : 0));
      // Coś przy ścianie po drugiej stronie latarni.
      if (c.rng() < 0.65) {
        const id = STREET[Math.floor(c.rng() * STREET.length)]!, turn = [0, 3, 2, 1][side]!, q = modelPrefab(id, turn), qw = q.w * CELL, qd = q.d * CELL;
        const [px, pz] = [[0.55, 0.25], [S - 0.25 - qw, 0.55], [0.55, S - 0.25 - qd], [0.25, 0.55]][side] as [number, number];
        model(b, id, px, pz, turn);
      }
    }
    if (shut.length === 3) { // ślepy zaułek: paczki i coś do znalezienia
      const s = arm.findIndex(Boolean) as Side, far = 0.9, dx = [0, -1, 0, 1][s]!, dz = [1, 0, -1, 0][s]!, tx = [1, 0, 1, 0][s]!, tz = 1 - tx;
      const px = mid + dx * far - tx * 1.1, pz = mid + dz * far - tz * 1.1;
      crate(b, px - 0.3, pz - 0.3, 0.6);
      loot(c, px, 0.6, pz, true);
    } else loot(c, mid + 0.7, 0, mid + 0.7, false);
    c.meta.spawns.push(b.point(mid, 0, mid));
  },
});

// --- domy ---
const AROUND = doors([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 2], [0, 1, 2], [0, 1, 3], [0, 0, 3]]);
const dom: Preset = {
  id: "dom", w: 2, d: 2, role: "room", sockets: AROUND,
  build(c) {
    const { b } = c, e = 2 * S - W;
    b.box(0, -0.1, 0, 2 * S, 0, 2 * S, "wood", GRAIN.x); // podłoga z desek
    // Ściana działowa z cegły pod środkiem belek, z przejściem na środku.
    b.wall(W, S - 0.1, e, S + 0.1, "x", 0, ROOF);
    b.clear(S - 0.65, 0, S - 0.1, S + 0.65, 2.2, S + 0.1);
    b.box(S - 0.85, 2.2, S - 0.1, S + 0.85, 2.4, S + 0.1, "concrete");
    roof(b, 2 * S, 0, 2 * S);
    windows(c, dom);
    lamp(c, 2.6, 2, ROOF + 0.25, 0.85); lamp(c, 5.4, 6, ROOF + 0.25, 0.85);
    // Pokój ze stołem i kredensem.
    b.box(3.8, 0.7, 1.6, 5.0, 0.75, 2.4, "wood", GRAIN.x);
    for (const x of [3.85, 4.85]) for (const z of [1.65, 2.25]) b.box(x, 0, z, x + 0.1, 0.7, z + 0.1, "wood", GRAIN.y);
    loot(c, 4.4, 0.75, 2, true);
    if (c.rng() < 0.6) chest(c, 1.5, 3.35); else { crate(b, 1.6, 3.25, 0.6); loot(c, 1.9, 0.6, 3.55, true); }
    model(b, "chair", 5.03, 1.75, 3); // przy końcu stołu; od strony drzwi zostaje przejście
    modelLoot(c, "sofa", 4.9, 3.02, 2, 0, false, 0.3, 0.4);
    modelLoot(c, "cabinet", 3.3, 7.17, 2, 0, true);
    // Sypialnia: łóżka przy ścianie działowej, z dala od drzwi.
    for (const x of [1.4, 4.85]) { for (const u of [0, 1.55]) b.box(x + u, 0, 4.15, x + u + 0.2, 0.45, 4.95, "wood", GRAIN.y); b.box(x, 0.45, 4.15, x + 1.75, 0.5, 4.95, "wood", GRAIN.x); }
    loot(c, 2.2, 0.5, 4.55, false);
    c.meta.spawns.push(b.point(1, 0, 1), b.point(7, 0, 1), b.point(1, 0, 7), b.point(7, 0, 7));
  },
};
const sklep: Preset = {
  id: "sklep", w: 2, d: 1, role: "room", sockets: doors([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 0, 2], [0, 0, 2], [0, 0, 3]]),
  build(c) {
    const { b } = c;
    b.box(0, -0.1, 0, 2 * S, 0, S, "concrete");
    roof(b, 2 * S, 0, S);
    windows(c, sklep);
    // Lada na środku i regał przy ścianie między drzwiami.
    b.box(3.6, 0, 1.35, 4.4, 0.95, 1.75, "wood", GRAIN.y); b.clear(3.65, 0, 1.4, 4.35, 0.9, 1.75);
    for (const h of [0.4, 1.1, 1.8]) b.box(3.2, h, S - W - 0.4, 4.8, h + 0.05, S - W, "wood", GRAIN.x);
    for (const x of [3.2, 3.95, 4.7]) b.box(x, 0, S - W - 0.4, x + 0.1, 1.95, S - W, "wood", GRAIN.y);
    lamp(c, 2.6, S / 2, ROOF + 0.25, 0.85); lamp(c, 5.4, S / 2, ROOF + 0.25, 0.85);
    loot(c, 3.6, 1.15, S - W - 0.2, true); loot(c, 4.4, 0.45, S - W - 0.2, true); loot(c, 4, 0.95, 1.55, true);
    modelLoot(c, "rack", 0.25, 0.25, 0, 0, true);
    if (c.rng() < 0.6) chest(c, S - 0.6, W + 0.05);
    c.meta.spawns.push(b.point(1.4, 0, 2), b.point(6.6, 0, 2.2));
  },
};
const szopa: Preset = {
  id: "szopa", w: 1, d: 1, role: "room", sockets: [{ x: 0, z: 0, side: 2, kind: "door", style: "door" }],
  build(c) {
    const { b } = c;
    roof(b, S, 0, S);
    crate(b, 0.25, 0.25, 0.6); crate(b, 0.25, 0.9, 0.5); crate(b, 0.3, 0.3, 0.45, 0.6); crate(b, S - 0.85, 0.3, 0.6);
    model(b, "steel_barrel", S - 0.86, 1.05); model(b, "propane", S - 0.65, 1.75);
    torch(c, S / 2, W, 2);
    if (c.rng() < 0.85) chest(c, S / 2 - 0.6, 0.3); else loot(c, S / 2, 0, 0.7, true);
    c.meta.spawns.push(b.point(S / 2, 0, S / 2));
  },
};

/**
 * Kamienica: z przodu (z < 4) parter ze schodami i piętro z oknami na trzy strony, z tyłu izba, której płaski dach jest tarasem z attyką (wejście z
 * piętra). Ściany parteru i attyka to wspólna krawędź modułów (`edge`), ściany piętra stoją na jej wieńcu.
 */
const kamienica: Preset = {
  id: "kamienica", w: 2, d: 2, role: "room", sockets: AROUND,
  build(c) {
    const { b } = c, w = 2 * S, e = w - W, t = 0.2;
    b.box(0, -0.1, 0, w, 0, w, "wood", GRAIN.x);
    // Ściana nośna między połowami: mur, wieniec na poziomie stropu, wyżej ściana piętra z wyjściem na taras.
    b.wall(W, S - 0.1, e, S + 0.1, "x", 0, ROOF);
    b.clear(0.9, 0, S - 0.1, 2.2, 2.2, S + 0.1); b.box(0.7, 2.2, S - 0.1, 2.4, 2.4, S + 0.1, "concrete");
    roof(b, w, 0, w);
    b.box(W, ROOF, S - 0.1, e, UP, S + 0.1, "concrete");
    b.wall(W, S - 0.1, e, S + 0.1, "x", UP, CEIL2);
    b.clear(0.9, UP, S - 0.1, 2.2, UP + 2.1, S + 0.1); b.box(0.7, UP + 2.1, S - 0.1, 2.4, UP + 2.3, S + 0.1, "concrete");
    // Schody betonowe na gruncie: 15 stopni 20 × 25 cm; nad nimi otwór w stropie z wymianem, który niesie końce uciętych belek.
    for (let n = 1; n <= 15; n++) b.box(2.6 + 0.25 * (n - 1), -0.1, 2.5, 2.6 + 0.25 * n, 0.2 * n, S - 0.1, "concrete");
    b.clear(3.35, ROOF, 2.5, 6.35, UP + 0.05, S - 0.1);
    b.box(3.2, ROOF, 2.3, 6.8, ROOF + 0.25, 2.5, "wood", GRAIN.x);
    // Ściany piętra: na wieńcu z trzech stron i mur na ścianie nośnej już stoi.
    for (const [x0, z0, x1, z1, a] of [[-t, -t, w + t, t, "x"], [-t, t, t, S + 0.1, "z"], [w - t, t, w + t, S + 0.1, "z"]] as const) { b.wall(x0, z0, x1, z1, a, PARAPET, CEIL2); b.box(x0, CEIL2, z0, x1, WALL2, z1, "concrete"); }
    b.box(t, CEIL2, S - 0.1, w - t, CEIL2 + 0.35, S + 0.1, "concrete");
    roof(b, w, 0, S, CEIL2);
    windows(c, kamienica);
    for (const x of [2, 6]) windowAt(b, true, x, 0, PARAPET);
    for (const x of [0, w]) windowAt(b, false, 1.6, x, PARAPET);
    lamp(c, 2.6, 1.6, ROOF + 0.25, 0.85); lamp(c, 5.4, 6, ROOF + 0.25, 0.85); lamp(c, 2.6, 1.6, CEIL2 + 0.25, 0.85);
    // Izba z tyłu: stół; piętro: łóżko pod ścianą i skrzynia; taras: skrzynki jako osłona.
    b.box(3.5, 0.7, 5.6, 4.7, 0.75, 6.4, "wood", GRAIN.x);
    for (const x of [3.55, 4.55]) for (const z of [5.65, 6.25]) b.box(x, 0, z, x + 0.1, 0.7, z + 0.1, "wood", GRAIN.y);
    loot(c, 4.1, 0.75, 6, true);
    model(b, "shelves", 3.4, 7.2, 2);
    for (const u of [0, 1.55]) b.box(3.6 + u, UP, 0.3, 3.8 + u, UP + 0.45, 1.1, "wood", GRAIN.y);
    b.box(3.6, UP + 0.45, 0.3, 5.35, UP + 0.5, 1.1, "wood", GRAIN.x);
    loot(c, 4.4, UP + 0.5, 0.7, true);
    crate(b, 6.9, 5.2, 0.6, UP); crate(b, 5.2, 6.9, 0.6, UP); loot(c, 7.2, UP + 0.6, 5.5, true);
    c.meta.spawns.push(b.point(1, 0, 1), b.point(7, 0, 7), b.point(1, UP, 1), b.point(7.1, UP, 2), b.point(2, UP, 6.6));
    for (const [x, z, side] of [[2, 0.8, 0], [6, 0.8, 0], [0.8, 1.6, 3], [7.2, 1.6, 1], [2, 7.2, 2], [0.8, 6, 3], [7.2, 6.8, 1]] as const) c.meta.posts.push({ ...b.point(x, UP, z), yaw: b.yaw(side) });
  },
};

const paint = (c: BuildCtx) => PAINTS[Math.floor(c.rng() * PAINTS.length)]!;

// --- pod gołym niebem ---
const podworko: Preset = {
  id: "podworko", w: 2, d: 2, role: "room", sockets: AROUND,
  build(c) {
    const { b } = c;
    b.box(W, -0.1, W, 2 * S - W, 0, 2 * S - W, "soil"); // trawnik
    for (const [x, z] of [[4, 2.2], [2.4, 4.2]] as const) tree(b, x, z);
    streetlamp(c, 4.2, 4.2, 1);
    bench(b, 4.9, 2.6);
    if (c.rng() < 0.5) car(b, 2.1, 5.3, paint(c));
    loot(c, 5.6, 0.45, 2.8, false); loot(c, 3.2, 0, 4.9, true);
    c.meta.spawns.push(b.point(1.2, 0, 1.2), b.point(6.8, 0, 1.2), b.point(6.8, 0, 6.8), b.point(1.2, 0, 6.8));
  },
};
const parking: Preset = {
  id: "parking", w: 2, d: 1, role: "room", sockets: doors([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 2], [0, 0, 3]]),
  build(c) {
    const { b } = c;
    car(b, 3.0, 2.15, paint(c)); // za nim pas 1,9 m
    streetlamp(c, 4, 0.4, 2);
    bin(b, 4.6, 0.5);
    loot(c, 7.2, 0, 3.2, true); loot(c, 4, 0, 1.2, false);
    if (c.rng() < 0.5) crate(b, 7.15, 0.3, 0.5);
    c.meta.spawns.push(b.point(1.6, 0, 1.6), b.point(6.4, 0, 1.4));
  },
};
const skwer: Preset = {
  id: "skwer", w: 1, d: 1, role: "room", sockets: doors([[0, 0, 0], [0, 0, 1], [0, 0, 2], [0, 0, 3]]),
  build(c) {
    const { b } = c;
    b.box(W, -0.1, W, S - W, 0, S - W, "soil");
    tree(b, 0.8, 0.8, true);
    streetlamp(c, S - 0.45, S - 0.45, 3);
    loot(c, S - 0.9, 0, 0.9, false);
    c.meta.spawns.push(b.point(S / 2, 0, S / 2));
  },
};

const warsztat: Preset = {
  id: "warsztat", w: 2, d: 1, role: "room",
  sockets: open(doors([[0, 0, 0], [1, 0, 1], [0, 0, 2], [0, 0, 3]])), // samochód: przy otwartym skrzydle zostawało 0,8 m przejścia
  build(c) {
    const { b } = c;
    b.box(0, -0.1, 0, 2 * S, 0, S, "concrete");
    roof(b, 2 * S, 0, S);
    windows(c, warsztat);
    car(b, 3.0, 2.15, paint(c)); // na stanowisku; między nim a stołem przejście 1,3 m
    // Stół warsztatowy ze stalowym blatem pod ścianą.
    for (const x of [4.6, 6.1]) b.box(x, 0, W + 0.05, x + 0.1, 0.8, W + 0.55, "wood", GRAIN.y);
    b.box(4.5, 0.8, W, 6.3, 0.875, W + 0.6, "wood", GRAIN.x); b.box(4.5, 0.875, W, 6.3, 0.9, W + 0.6, "steel");
    modelLoot(c, "rack", 6.55, 0.23, 0, 0, true); model(b, "generator", 0.25, 0.25); model(b, "steel_barrel", 0.25, 3.1); model(b, "propane", 0.9, 3.35);
    lamp(c, 2.6, 1.2, ROOF + 0.25, 0.85); lamp(c, 5.4, 1.5, ROOF + 0.25, 0.85);
    loot(c, 4.9, 0.9, W + 0.3, true); loot(c, 5.8, 0.9, W + 0.3, true); loot(c, 7.3, 0, 2.6, false);
    if (c.rng() < 0.6) chest(c, 2.9, W + 0.05);
    c.meta.spawns.push(b.point(1.5, 0, 2), b.point(7.4, 0, 1.4));
  },
};
/** Zaplecze: samochód sportowy na środku, dookoła agregat, butle, beczki i skrzynie. */
const zaplecze: Preset = {
  id: "zaplecze", w: 2, d: 2, role: "room", sockets: AROUND,
  build(c) {
    const { b } = c, e = 2 * S - 0.25;
    b.box(W, -0.1, W, 2 * S - W, 0, 2 * S - W, "concrete");
    model(b, "sports_car", 1.7, 2.7, 1); // z obu końców zostaje przejście
    // W rogach i między przejściami: otwarte skrzydło drzwi sięga 1,35 m w głąb.
    for (const [x, z] of [[0.25, 0.25], [0.25, 7.1], [7.1, 7.1]] as const) model(b, "steel_barrel", x, z);
    model(b, "generator", 2.8, 0.25); for (const x of [3.8, 4.25]) model(b, "propane", x, 0.25);
    modelLoot(c, "military_crate", 3.4, e - 0.58, 0, 0, true);
    model(b, "trash_can", 7.05, 0.3);
    streetlamp(c, 4.9, 0.45, 2); streetlamp(c, 3.0, 2 * S - 0.45, 0);
    loot(c, 6.9, 0, 4, true);
    c.meta.spawns.push(b.point(1.2, 0, 2), b.point(6.9, 0, 1.6), b.point(6.9, 0, 6.6), b.point(1.2, 0, 6.6));
  },
};
/** Ogródek ze stołem piknikowym. */
const ogrodek: Preset = {
  id: "ogrodek", w: 2, d: 1, role: "room", sockets: open(doors([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 2], [0, 0, 3]])),
  build(c) {
    const { b } = c;
    b.box(W, -0.1, W, 2 * S - W, 0, S - W, "soil");
    modelLoot(c, "picnic_table", 2.8, 1.5, 1, 0, true);
    model(b, "trash_can", 0.3, 0.3);
    tree(b, 0.7, 3.3, true);
    streetlamp(c, S * 2 - 0.45, 0.5, 3);
    loot(c, 7.2, 0, 1.2, false);
    c.meta.spawns.push(b.point(1.6, 0, 1.6), b.point(6.8, 0, 1.4));
  },
};
/** Plac z fontanną: niecka z betonu, słup na środku, ławki. */
const plac: Preset = {
  id: "plac", w: 2, d: 2, role: "room", sockets: AROUND,
  build(c) {
    const { b } = c, m = S;
    b.box(1.3, -0.05, 1.3, 2 * S - 1.3, 0, 2 * S - 1.3, "concrete");
    b.cylinder(m, m, 1.3, 0, 0, 0.5, "concrete"); b.cylinder(m, m, 1.1, 0, 0.1, 0.5, null);
    b.cylinder(m, m, 0.2, 0, 0.1, 1.3, "concrete"); b.cylinder(m, m, 0.5, 0, 1.3, 1.45, "concrete"); b.cylinder(m, m, 0.15, 0, 1.45, 1.9, "concrete");
    bench(b, 1.5, 3.6); bench(b, 5.0, 4.0);
    for (const [x, z] of [[2.3, 2.3], [5.7, 5.7]] as const) tree(b, x, z, true);
    streetlamp(c, 5.7, 2.3, 3); streetlamp(c, 2.3, 5.7, 1);
    loot(c, 2.2, 0.45, 3.8, false); loot(c, m, 0, m - 1.7, true);
    c.meta.spawns.push(b.point(1, 0, 1), b.point(7, 0, 1), b.point(7, 0, 7), b.point(1, 0, 7));
  },
};
/** Kiosk z desek w rogu małego placu, z ladą od frontu. */
const kiosk: Preset = {
  id: "kiosk", w: 1, d: 1, role: "room", sockets: doors([[0, 0, 1], [0, 0, 2]]),
  build(c) {
    const { b } = c, x0 = 0.35, z0 = 0.35, x1 = 1.75, z1 = 1.35, t = 0.05, H = 2.3;
    b.box(x0, 0, z0, x1, H, z1, "wood", GRAIN.y);
    b.clear(x0 + t, 0, z0 + t, x1 - t, H - t, z1 - t);
    b.box(x0 - 0.1, H - t, z0 - 0.1, x1 + 0.1, H, z1 + 0.3, "wood", GRAIN.z);
    b.clear(x0 + 0.2, 1.0, z1 - t, x1 - 0.2, 1.8, z1); // okienko
    b.box(x0 + 0.1, 0.95, z1 - t, x1 - 0.1, 1.0, z1 + 0.2, "wood", GRAIN.x); // lada
    sign(c.b, c.meta, "kiosk", (x0 + x1) / 2, 2.05, z1, 2, 1.1, 0.25, c.rng);
    streetlamp(c, S - 0.45, 0.5, 3);
    loot(c, 0.8, 1.0, z1 + 0.05, true); loot(c, 3, 0, 1.2, false);
    c.meta.spawns.push(b.point(S / 2 + 0.5, 0, S / 2 + 0.3));
  },
};

/** Brama w murze między kwartałami: za graczem z powrotem, przed nim dalej. */
const gate = (role: "start" | "exit"): Preset => ({
  id: role === "start" ? "wjazd" : "wyjazd", w: 1, d: 1, role, sockets: [{ x: 0, z: 0, side: 2, kind: "door" }],
  build(c) {
    const { b, sector } = c, dead = role === "start" && sector === 0;
    // Dwa skrzydła z blachy na ramie; w pierwszym kwartale brama wjazdowa jest zabita deskami.
    b.box(1.1, 0, W, 2.9, 2.3, W + 0.05, dead ? "wood" : "sheet_steel", GRAIN.y);
    for (const y of [0.2, 1.1, 2.0]) b.box(1.1, y, W + 0.05, 2.9, y + 0.1, W + 0.1, dead ? "wood" : "steel", GRAIN.x);
    for (const x of [1.0, 2.9]) b.box(x, 0, W, x + 0.1, 2.4, W + 0.1, "steel");
    streetlamp(c, 0.6, 0.5, 1);
    if (role === "start") streetlamp(c, S - 0.5, S - 0.6, 3);
    const arrive = { ...b.point(S / 2, 0, 1.0), yaw: b.yaw(2) };
    if (role === "start") c.meta.start = arrive;
    if (!dead) c.meta.exits.push({ kind: role === "start" ? "prev" : "next", at: b.point(S / 2, 0, 0.7), arrive, label: role === "start" ? `Wróć do kwartału ${sector}` : `Idź do kwartału ${sector + 2}` });
  },
});

export const TOWN_THEME: Theme = {
  cfg: TOWN_CFG,
  presets: [gate("start"), gate("exit"), street("ulica", [0, 2]), street("zakret", [1, 2]), street("rozwidlenie", [1, 2, 3]), street("skrzyzowanie", [0, 1, 2, 3]), dom, sklep, szopa, podworko, parking, skwer, warsztat, plac, kiosk, kamienica, zaplecze, ogrodek],
  base(b, size) {
    b.box(0.025, -0.375, 0.025, size.x - 0.025, -0.1, size.z - 0.025, "soil");
    b.box(0.025, -0.1, 0.025, size.x - 0.025, 0, size.z - 0.025, "asphalt");
    // Mur na granicy mapy: za nim nie ma już pola.
    const t = 0.175, H = 2.9, x1 = size.x - 0.025, z1 = size.z - 0.025;
    for (const [a, c, d, e] of [[0.025, 0.025, x1, 0.025 + t], [0.025, z1 - t, x1, z1], [0.025, 0.025, 0.025 + t, z1], [x1 - t, 0.025, x1, z1]] as const) b.box(a, 0, c, d, H, e, "concrete");
  },
  /** Niedostępna działka: trawnik z drzewem za murem. */
  solid(b) { b.box(0, -0.1, 0, S, 0, S, "soil"); tree(b, S / 2, S / 2); },
  edge(b, m, a, to, style) {
    const t = m.wallM / 2, H = wallH(a, to);
    if (H < 3) { b.box(-t, 0, -t, S + t, H, t, "concrete"); return; } // mur ulicy z betonu, domy z cegły
    b.wall(-t, -t, S + t, t, "x", 0, H - 0.1);
    b.box(-t, H - 0.1, -t, S + t, H, t, "concrete"); // wieniec
    // Elewacja od strony ulicy: tynk zamiast zewnętrznych 2,5 cm muru; barwa stała dla domu, co czwarty dom zostaje z cegły.
    const home = (id: string | null) => id !== null && HOUSES.has(id), coat = (k: number, id: string | null) => id === "kamienica" ? "" : ["", "plaster", "plaster_ochre", "plaster_blue"][Math.floor(k * 4)]!;
    if (home(a) && !home(to) && coat(style.from, a)) b.box(-t, 0, t - 0.025, S + t, H - 0.1, t, coat(style.from, a));
    if (home(to) && !home(a) && coat(style.to, to)) b.box(-t, 0, -t, S + t, H - 0.1, -t + 0.025, coat(style.to, to));
  },
  link(b, l, m: ModuleCfg, rng, a, to, meta) {
    const t = m.wallM / 2, c = S / 2, h = m.hallM / 2, side = m.doorM / 2, H = wallH(a, to);
    if (l.kind === "hall" && l.style !== "door") {
      b.clear(c - h, 0, -t, c + h, b.top, t);
      if (l.style === "grate") bars(b, c - h, c + h, 0, () => 2.3, [c - 0.65, c + 0.65]); // na środku: furty dwóch sąsiednich krat się nie stykają
      return;
    }
    if (H > 3) { b.clear(c - side, 0, -t, c + side, m.doorHeightM, t); b.box(c - side - 0.2, m.doorHeightM, -t, c + side + 0.2, m.doorHeightM + 0.2, t, "concrete"); }
    else b.clear(c - side, 0, -t, c + side, H, t); // przerwa w murze
    // Szyld nad drzwiami po stronie ulicy.
    if (SIGNS[a] && HOUSES.has(a) && !HOUSES.has(to ?? "")) sign(b, meta, a, c, 2.625, t, 2, 1.5, 0.35, rng);
    else if (to && SIGNS[to] && HOUSES.has(to) && !HOUSES.has(a)) sign(b, meta, to, c, 2.625, -t, 0, 1.5, 0.35, rng);
    if (l.style === "bars") bars(b, c - side, c + side, 0, () => (H > 3 ? m.doorHeightM : 2.2));
    else if (l.style === "boards") for (const y of [0.15, 0.6, 1.05, 1.5]) b.box(c - side - 0.075, y, -0.025, c + side + 0.075, y + 0.25, 0.025, "wood", GRAIN.x);
    else if (l.style === "door") { // skrzydło otwarte na oścież, zawsze z tej samej ręki: dwa skrzydła nie zamkną rogu pokoju
      const x = c + side;
      b.box(x, 0.025, t - 0.1, x + 0.05, 2.0, t + 1.15, "wood", GRAIN.y);
    }
  },
};
