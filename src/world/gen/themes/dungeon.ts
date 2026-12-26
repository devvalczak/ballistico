import genJson from "../../../../data/mapgen.json";
import { GRAIN } from "../../field";
import { barrel } from "../brush";
import type { BuildCtx, ModuleCfg, Preset, Theme, ThemeCfg } from "../sector";
import type { Side } from "../layout";
import { bars, bunk, cask, chest, crate, lamp, loot, model, modelLoot, torch } from "./props";

/**
 * Motyw „lochy”: presety murowanych podziemi pod sklepieniami. Wszystko to zwykłe materiały w polu (mur `buildBrickWall`, stal, drewno ze
 * słojami), więc pocisk, wybuch i nośność liczy ten sam kod co na poligonie. Wymiary w układzie presetu: moduł 4 m, y od posadzki; wnętrze
 * zaczyna się 0,2 m od krawędzi modułu (połowa ściany). Wyposażenie: `props.ts`.
 */
export const DUNGEON_CFG = genJson.themes.dungeon as unknown as ThemeCfg;
const W = 0.2, S = DUNGEON_CFG.module.sizeM;

// --- korytarze ---
/** Rdzeń korytarza w module od (x0, z0): narożniki, zamknięte boki i sklepienie nad ramionami `arm` (strony z przejściem). */
function hallCore(c: BuildCtx, x0: number, z0: number, arm: readonly [boolean, boolean, boolean, boolean]): void {
  const { b, m } = c, h = m.hallM / 2, lo = S / 2 - h, hi = S / 2 + h, e = S - W, X = (v: number) => x0 + v, Z = (v: number) => z0 + v;
  for (const [cx, cz] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
    const ax = cx ? hi : W, az = cz ? hi : W, bx = cx ? e : lo, bz = cz ? e : lo, mid = (ax + bx) / 2;
    b.wall(X(ax), Z(az), X(bx), Z(bz), "x");
    b.wall(X(cx ? ax : mid), Z(az), X(cx ? mid : bx), Z(bz), "z"); // lico w stronę ramienia wzdłuż z
  }
  if (!arm[0]) b.wall(X(W), Z(W), X(e), Z(lo), "x");
  if (!arm[2]) b.wall(X(W), Z(hi), X(e), Z(e), "x");
  if (!arm[1]) b.wall(X(hi), Z(arm[0] ? W : lo), X(e), Z(arm[2] ? e : hi), "z");
  if (!arm[3]) b.wall(X(W), Z(arm[0] ? W : lo), X(lo), Z(arm[2] ? e : hi), "z");
  const alongX = arm[1] || arm[3], alongZ = arm[0] || arm[2] || !alongX;
  b.ceiling(X(W), Z(W), X(e), Z(e), (gx, gz) => {
    const x = gx - x0 - S / 2, z = gz - z0 - S / 2;
    let y = -1;
    if (alongX && Math.abs(z) < h && x > (arm[3] ? -9 : -h) && x < (arm[1] ? 9 : h)) y = barrel(z, h, m.springM, m.riseM);
    if (alongZ && Math.abs(x) < h && z > (arm[0] ? -9 : -h) && z < (arm[2] ? 9 : h)) y = Math.max(y, barrel(x, h, m.springM, m.riseM));
    return y < 0 ? null : y;
  }, "brick");
}
/** Światło korytarza: pochodnia na zamkniętym boku albo lampa na skrzyżowaniu. */
function hallLight(c: BuildCtx, arm: readonly boolean[], x0 = 0, z0 = 0): void {
  const { m } = c, h = m.hallM / 2, mid = S / 2;
  const closed = ([0, 1, 2, 3] as Side[]).filter((s) => !arm[s]);
  if (closed.length === 0) { lamp(c, x0 + mid, z0 + mid, m.springM + m.riseM, 0.85); return; }
  const s = closed[Math.floor(c.rng() * closed.length)]!;
  torch(c, x0 + mid + [0, h, 0, -h][s]!, z0 + mid + [-h, 0, h, 0][s]!, ((s + 2) % 4) as Side);
}
const hallPreset = (id: string, sides: Side[]): Preset => ({
  id, w: 1, d: 1, sockets: sides.map((side) => ({ x: 0, z: 0, side, kind: "hall" as const })),
  build(c) {
    const arm = [false, false, false, false] as [boolean, boolean, boolean, boolean];
    sides.forEach((s, i) => { arm[s] = c.used[i]!; });
    hallCore(c, 0, 0, arm);
    hallLight(c, arm);
    if (arm.filter(Boolean).length === 1) { // ślepy koniec: coś, co usprawiedliwia zejście z drogi
      const s = arm.findIndex(Boolean) as Side, far = 0.75, dx = [0, -1, 0, 1][s]!, dz = [1, 0, -1, 0][s]!, tx = [1, 0, 1, 0][s]!, tz = 1 - tx;
      cask(c.b, S / 2 + dx * far + tx * 0.8, S / 2 + dz * far + tz * 0.8);
      crate(c.b, S / 2 + dx * far - tx * 0.8 - 0.3, S / 2 + dz * far - tz * 0.8 - 0.3, 0.6);
      loot(c, S / 2 + dx * far - tx * 0.8, 0.6, S / 2 + dz * far - tz * 0.8, true);
    } else loot(c, S / 2 + 0.7, 0, S / 2 + 0.7, false);
    c.meta.spawns.push(c.b.point(S / 2, 0, S / 2));
  },
});

/** Grubsze mury boczne małych sal (m od krawędzi modułu). */
const TW = 0.5;
/** Mała sala: grube mury boczne i niskie sklepienie 3 m (70 cm muru w kluczu; 30 cm przy rozpiętości 3,6 m nie uniosłoby się samo). */
function smallRoom(c: BuildCtx): void {
  const { b, m } = c;
  b.wall(W, W, TW, S - W, "z"); b.wall(S - TW, W, S - W, S - W, "z");
  b.ceiling(TW, W, S - TW, S - W, (x) => barrel(x - S / 2, S / 2 - TW, m.springM, 0.4), "brick");
}

// --- sale ---
/** Mury sali są ścianami krawędzi; tu tylko strop, wyposażenie i światło. */
const krypta: Preset = {
  id: "krypta", w: 2, d: 2, role: "room",
  sockets: ([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 2], [0, 1, 2], [0, 1, 3], [0, 0, 3]] as const).map(([x, z, side]) => ({ x, z, side, kind: "door" as const })),
  build(c) {
    const { b, m } = c, e = 2 * S - W, mid = S, g = 0.15, half = (mid - g - W) / 2;
    // Dwa sklepienia wzdłuż x, gurt między nimi na trzech filarach.
    b.ceiling(W, W, e, mid - g, (_x, z) => barrel(z - (W + half), half, m.springM, m.riseM), "brick");
    b.ceiling(W, mid + g, e, e, (_x, z) => barrel(z - (e - half), half, m.springM, m.riseM), "brick");
    b.box(W, m.springM - 0.1, mid - g, e, b.top, mid + g, "brick");
    for (const x of [S / 2, S, 1.5 * S]) b.wall(x - 0.25, mid - 0.25, x + 0.25, mid + 0.25, "x", 0, m.springM - 0.1);
    for (const x of [S, 0.3 * S]) { torch(c, x, W, 2); torch(c, 2 * S - x, e, 0); }
    lamp(c, S, W + half, m.springM + m.riseM, 0.9);
    lamp(c, S, e - half, m.springM + m.riseM, 0.9);
    // Dwa sarkofagi (mur i kamienna płyta).
    for (const z of [2, 2 * S - 2]) { b.wall(3.1, z - 0.4, 4.9, z + 0.4, "x", 0, 0.7); b.clear(3.2, 0, z - 0.3, 4.8, 0.7, z + 0.3); b.box(3.05, 0.7, z - 0.45, 4.95, 0.8, z + 0.45, "concrete"); loot(c, 4, 0.8, z, true); }
    if (c.rng() < 0.5) chest(c, S - 0.6, W + 0.05);
    for (const [x, z] of [[1, 1], [7, 1], [1, 7], [7, 7]] as const) c.meta.spawns.push(b.point(x, 0, z));
  },
};

const cele: Preset = {
  id: "cele", w: 2, d: 2, role: "room",
  sockets: [{ x: 0, z: 0, side: 3, kind: "hall" }, { x: 1, z: 0, side: 1, kind: "hall" }],
  build(c) {
    const { b, m } = c, e = 2 * S - W, lo = S / 2 - m.hallM / 2, hi = S / 2 + m.hallM / 2, h = m.hallM / 2, front = hi + 0.1, head = 2.3;
    // Korytarz wzdłuż x, po jednej stronie dwie cele za kratami.
    b.wall(W, W, e, lo, "x");
    for (const [i, x0, x1] of [[0, W, lo], [1, 2 * S - lo, e]] as const) if (!c.used[i]) b.wall(x0, lo, x1, hi, "z");
    b.ceiling(W, lo, e, hi, (_x, z) => barrel(z - S / 2, h, m.springM, m.riseM), "brick");
    b.box(W, head, hi, e, b.top, hi + 0.3, "brick"); // nadproże nad kratami
    b.wall(S - 0.2, hi, S + 0.2, e, "z");
    for (const [x0, x1, gate] of [[W, S - 0.2, [1.4, 2.5]], [S + 0.2, e, undefined]] as Array<[number, number, [number, number] | undefined]>) {
      const cx = (x0 + x1) / 2, half = (x1 - x0) / 2;
      b.ceiling(x0, hi + 0.3, x1, e, (x) => barrel(x - cx, half, 2.4, 0.7), "brick");
      bars(b, x0, x1, front, () => head, gate);
      bunk(b, x1 - 0.85, e - 1.85);
      torch(c, cx, e, 0);
    }
    for (const x of [S / 2, 1.5 * S]) torch(c, x, lo, 2);
    loot(c, 0.8, 0, 6.5, true); // druga cela nie ma furtki: trzeba się do niej przebić
    if (c.rng() < 0.8) chest(c, S + 0.35, e - 0.55, true); else loot(c, S + 0.9, 0, 6.5, true);
    c.meta.spawns.push(b.point(S / 2, 0, 6), b.point(S, 0, S / 2));
  },
};

const magazyn: Preset = {
  id: "magazyn", w: 2, d: 1, role: "room",
  sockets: ([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 0, 2], [0, 0, 2], [0, 0, 3]] as const).map(([x, z, side]) => ({ x, z, side, kind: "door" as const })),
  build(c) {
    const { b } = c, e = 2 * S - W, y = 2.95;
    // Strop z desek na belkach sosnowych 20 × 25 cm co 1,2 m, osadzonych w murach; bez nasypu, bo belka by go nie uniosła.
    for (let x = 0.8; x < e; x += 1.2) b.box(x - 0.1, y, 0, x + 0.1, y + 0.25, S, "wood", GRAIN.z);
    b.box(0.1, y + 0.25, 0.1, 2 * S - 0.1, y + 0.35, S - 0.1, "wood", GRAIN.x);
    cask(b, 0.5, 0.5); cask(b, 0.5, 1.15); cask(b, 7.4, 3.4);
    crate(b, 6.9, 0.3, 0.6); crate(b, 7.15, 0.95, 0.5); crate(b, 7.0, 0.35, 0.45, 0.6);
    // Regał przy murze między przejściami.
    for (const h of [0.4, 1.1, 1.8]) b.box(3.2, h, S - W - 0.4, 4.8, h + 0.05, S - W, "wood", GRAIN.x);
    for (const x of [3.2, 3.95, 4.7]) b.box(x, 0, S - W - 0.4, x + 0.1, 1.95, S - W, "wood", GRAIN.y);
    torch(c, S, W, 2);
    lamp(c, 2.6, S / 2, y + 0.25, 0.85); lamp(c, 5.4, S / 2, y + 0.25, 0.85);
    loot(c, 3.6, 1.15, S - W - 0.2, true); loot(c, 4.4, 0.45, S - W - 0.2, true); loot(c, 1.4, 0, 0.7, true);
    if (c.rng() < 0.6) chest(c, S - 0.6, W + 0.05);
    c.meta.spawns.push(b.point(1.4, 0, 2), b.point(6.6, 0, 2.2));
  },
};

const studnia: Preset = {
  id: "studnia", w: 1, d: 1, role: "room",
  sockets: ([0, 1, 2, 3] as Side[]).map((side) => ({ x: 0, z: 0, side, kind: "door" as const })),
  build(c) {
    const { b, m } = c;
    smallRoom(c);
    // Przejścia boczne przez gruby mur (reszta otworu w ścianie krawędzi).
    for (const [i, x0, x1] of [[1, S - TW, S - W], [3, W, TW]] as const) if (c.used[i]) b.clear(x0, 0, (S - m.doorM) / 2, x1, m.doorHeightM, (S + m.doorM) / 2);
    // Studnia w narożniku: na środku krzyżują się drogi między czterema przejściami.
    b.cylinder(1.0, 0.9, 0.45, 0.25, 0, 0.8, "brick");
    b.cylinder(1.0, 0.9, 0.25, 0, -0.35, 0, null); // cembrowina aż do gruntu
    for (const [x, z, n] of [[0.75, W, 2], [S - 0.75, S - W, 0]] as Array<[number, number, Side]>) torch(c, x, z, n);
    loot(c, S - 0.9, 0, S - 0.9, false);
    c.meta.spawns.push(b.point(0.9, 0, S / 2), b.point(S - 0.9, 0, S / 2));
  },
};

const karcer: Preset = {
  id: "karcer", w: 1, d: 1, role: "room", sockets: [{ x: 0, z: 0, side: 2, kind: "door", style: "grate" }],
  build(c) {
    const { b } = c;
    smallRoom(c);
    bunk(b, TW + 0.05, 0.4); bunk(b, S - TW - 0.85, 0.4);
    torch(c, S / 2, W, 2);
    if (c.rng() < 0.8) chest(c, S / 2 - 0.6, 0.3); else loot(c, S / 2, 0, 0.7, true);
    c.meta.spawns.push(b.point(S / 2, 0, S / 2));
  },
};

/** Sklepienie nad salą głębokości jednego modułu, wzdłuż x. */
const longVault = (c: BuildCtx, w: number): void => c.b.ceiling(W, W, w * S - W, S - W, (_x, z) => barrel(z - S / 2, S / 2 - W, c.m.springM, c.m.riseM), "brick");

/** Winiarnia: beczki pod ścianami i skrzynia. */
const winiarnia: Preset = {
  id: "winiarnia", w: 2, d: 1, role: "room",
  sockets: ([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 0, 2], [0, 0, 2], [0, 0, 3]] as const).map(([x, z, side]) => ({ x, z, side, kind: "door" as const })),
  build(c) {
    const { b, m } = c;
    longVault(c, 2);
    // Rogi i środek ścian: otwarte skrzydła drzwi sięgają 1,35 m w głąb.
    for (const x of [0.25, 2.75, 4.45, 7.0]) model(b, "wine_barrel", x, 2.98, 2);
    for (const x of [0.25, 2.75, 7.0]) model(b, "wine_barrel", x, 0.25);
    modelLoot(c, "wood_crate", 3.6, 0.25, 1, 0, true);
    torch(c, S, W, 2); torch(c, S, S - W, 0);
    lamp(c, 2, S / 2, m.springM + m.riseM, 0.9); lamp(c, 6, S / 2, m.springM + m.riseM, 0.9);
    loot(c, 4, 0, 3.3, true);
    c.meta.spawns.push(b.point(1.2, 0, 2), b.point(6.6, 0, 2));
  },
};
/** Kaplica: figura i skrzynia za zamkniętą żelazną bramą między murkami; trzeba ją rozbić. */
const kaplica: Preset = {
  id: "kaplica", w: 2, d: 1, role: "room",
  sockets: ([[0, 0, 0], [0, 0, 2], [0, 0, 3]] as const).map(([x, z, side]) => ({ x, z, side, kind: "door" as const })),
  build(c) {
    const { b, m } = c, g = 0.82, h = 2.4;
    longVault(c, 2);
    b.wall(4, W, 4.25, g, "z", 0, h); b.wall(4, S - g, 4.25, S - W, "z", 0, h);
    model(b, "iron_gate", 4.075, 0.8, 1);
    model(b, "statue", 6.1, 1.2, 1); // twarzą do bramy
    for (const z of [0.3, 2.52]) modelLoot(c, "wood_bench", 2.75, z, 1, 0, false);
    chest(c, 4.6, W + 0.05, true);
    loot(c, 5.4, 0, 2, true);
    for (const x of [3.2, 5.2]) for (const [z, n] of [[W, 2], [S - W, 0]] as Array<[number, Side]>) torch(c, x, z, n);
    lamp(c, 1.6, S / 2, m.springM + m.riseM, 0.9);
    c.meta.spawns.push(b.point(1.2, 0, 2), b.point(2.2, 0, 2));
  },
};
/** Korytarz ze skrzynią wojskową pod ścianą. */
const sklad: Preset = {
  id: "korytarz_sklad", w: 1, d: 1, sockets: [0, 2].map((side) => ({ x: 0, z: 0, side: side as Side, kind: "hall" as const })),
  build(c) {
    const lo = S / 2 - c.m.hallM / 2;
    hallCore(c, 0, 0, [c.used[0]!, false, c.used[1]!, false]);
    hallLight(c, [c.used[0]!, false, c.used[1]!, false]);
    modelLoot(c, "military_crate", lo + 0.02, 1.38, 1, 0, true); // między skrzydłami drzwi z obu końców
    c.meta.spawns.push(c.b.point(S / 2, 0, S / 2));
  },
};

/** Schody: podest 45 cm z drzwiami w głębi. Wejście prowadzi do poprzedniego sektora, wyjście do następnego. */
const stairs = (role: "start" | "exit"): Preset => ({
  id: role === "start" ? "wejscie" : "wyjscie", w: 1, d: 1, role, sockets: [{ x: 0, z: 0, side: 2, kind: "door" }],
  build(c) {
    const { b, sector } = c, land = 0.45, back = 1.7;
    smallRoom(c);
    for (let s = 0; s < 3; s++) b.box(W, 0, W, S - W, 0.15 * (s + 1), back + 0.3 * (2 - s), "brick");
    // Dwuskrzydłowe drzwi z grubych desek (model), w licu muru; w pierwszym sektorze wejście jest zabite deskami.
    const dead = role === "start" && sector === 0;
    if (dead) b.box(1.45, land, W, 2.55, land + 2.0, W + 0.05, "wood", GRAIN.y);
    if (dead) for (const y of [0.4, 1.0, 1.6]) b.box(1.3, land + y, W + 0.05, 2.7, land + y + 0.2, W + 0.1, "wood", GRAIN.x);
    else model(b, "castle_door", 1.25, W, 0, land);
    torch(c, 0.95, W, 2, 2.2); torch(c, S - 0.95, W, 2, 2.2);
    const arrive = { ...b.point(S / 2, land, 1.0), yaw: b.yaw(2) };
    if (role === "start") c.meta.start = arrive;
    if (!dead) c.meta.exits.push({ kind: role === "start" ? "prev" : "next", at: b.point(S / 2, land, 0.7), arrive, label: role === "start" ? `Wróć na poziom ${sector}` : `Zejdź na poziom ${sector + 2}` });
  },
});

/** Mapa składa się wyłącznie z tych presetów; częstości i limity są w `data/mapgen.json`. */
const PRESETS: readonly Preset[] = [
  stairs("start"), stairs("exit"),
  hallPreset("korytarz", [0, 2]), hallPreset("zakret", [1, 2]), hallPreset("rozwidlenie", [1, 2, 3]), hallPreset("skrzyzowanie", [0, 1, 2, 3]),
  krypta, cele, magazyn, studnia, karcer, winiarnia, kaplica, sklad,
];

const doorHead = (m: ModuleCfg) => (u: number) => m.doorHeightM - m.doorM / 2 + Math.sqrt(Math.max(0, (m.doorM / 2) ** 2 - u * u));

export const DUNGEON_THEME: Theme = {
  cfg: DUNGEON_CFG,
  presets: PRESETS,
  base(b, size) {
    b.box(0.025, -0.375, 0.025, size.x - 0.025, -0.1, size.z - 0.025, "soil");
    b.box(0.025, -0.1, 0.025, size.x - 0.025, 0, size.z - 0.025, "concrete");
  },
  solid(b) { b.box(0, 0, 0, S, b.top, S, "soil"); },
  edge(b, m) { const t = m.wallM / 2; b.wall(-t, -t, S + t, t, "x"); },
  link(b, l, m, rng) {
    const t = m.wallM / 2, c = S / 2, h = m.hallM / 2;
    const vault = (u: number) => barrel(u, h, m.springM, m.riseM), arch = doorHead(m), side = m.doorM / 2;
    const wide = l.kind === "hall" && l.style !== "door";
    if (wide) b.opening(c, m.hallM, -t, t, vault); else b.opening(c, m.doorM, -t, t, arch);
    if (l.style === "grate") {
      if (wide) bars(b, c - h, c + h, 0, (x) => vault(x - c), rng() < 0.5 ? [c - 1.15, c + 0.15] : [c - 0.15, c + 1.15]);
      else bars(b, c - side, c + side, 0, (x) => arch(x - c), [c - side + 0.05, c + side - 0.05]);
    } else if (l.style === "bars") bars(b, c - side, c + side, 0, (x) => arch(x - c));
    else if (l.style === "boards") for (const y of [0.15, 0.6, 1.05, 1.5]) b.box(c - side - 0.075, y, -0.025, c + side + 0.075, y + 0.25, 0.025, "wood", GRAIN.x);
    else if (l.style === "door") { // skrzydło otwarte na oścież, zawiasy w murze przy ościeży; zawsze z tej samej ręki: dwa skrzydła nie zamkną rogu sali
      const x = c + side;
      b.box(x, 0.025, t - 0.1, x + 0.05, 2.0, t + 1.15, "wood", GRAIN.y);
    }
  },
};
