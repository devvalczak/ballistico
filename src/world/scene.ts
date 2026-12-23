import { DensityField, GRAIN, type Bounds, type Grain } from "./field";
import { buildBrickWall } from "./builders";
import { PRESETS, PRESET_W } from "./presets";
import { LOAD_STANDS } from "./loadstands";

/**
 * Stoiska z grup (presety materiałów złożonych i stoiska nośności) stoją ZA starą linią ścian (z ≥ 7,5 m), w trzech grupach po trzy kolumny
 * i dwa rzędy: nie ciągną się w jednej linii. Kolejność w `STANDS` = kolejność w grupach.
 */
export interface StandGroup { id: string; title: string; detail: string; ids: string[] }
export const STAND_GROUPS: StandGroup[] = [
  { id: "openings", title: "GRUPA: OSŁONY I OTWORY", detail: "okno, szyba pancerna, drzwi stalowe, samochód, worki z piaskiem", ids: ["window", "armor_glass", "steel_door", "car", "sandbags"] },
  { id: "structures", title: "GRUPA: KONSTRUKCJE", detail: "belka zbrojona, mur z nadprożem, strop, komin, ściana szkieletowa", ids: ["rc_beam", "lintel", "slab", "chimney", "frame_wall"] },
  { id: "loads", title: "GRUPA: NOŚNOŚĆ I MECHANIKA", detail: "ściskanie, zginanie, wsporniki, rozciąganie, plastyczność stali (devtools: NOŚNOŚĆ: przelicz stoiska)", ids: ["load_columns", "load_spans", "load_cantilevers", "load_rods", "load_plastic"] },
];
const ALL_STANDS = [...PRESETS, ...LOAD_STANDS];
export const STANDS = STAND_GROUPS.flatMap((g) => g.ids.map((id) => {
  const p = ALL_STANDS.find((q) => q.id === id);
  if (!p) throw new Error(`brak stoiska ${id}`);
  return p;
}));
export { buildBrickWall };

/** Rozmiar komórki siatki (m). Mniejsza = okrąglejsze dziury, ale ~8x więcej pamięci przy połowie rozmiaru. */
export const CELL = 0.025;

const n = (m: number) => Math.round(m / CELL);

// Układ sceny (m).
const GROUND = 0.4;
const WALL_W = 2.0;
const WALL_H = 2.5;
const WALL_Z = 3.5;
const WALL_X0 = (i: number) => 0.6 + i * 2.5;
/**
 * Dodatkowe stoiska za domkiem (WYBUCHY kończy się ok. x = 33 m): GRUZ (pociski vs ruchome cegły), SZKŁO (okna) i STOS (koszt solvera ciał).
 * Środek i szerokość każdego: `extraX(i)`, `EXTRA_PITCH`.
 */
export const EXTRA_X0 = 33.6;
export const EXTRA_PITCH = 2.8;
export const EXTRA_COUNT = 4;
export const extraX = (i: number) => EXTRA_X0 + i * EXTRA_PITCH;
/**
 * Układ grup stoisk: grupa = 3 kolumny co `PRESET_PITCH` (6 m) i 2 rzędy co `ROW_PITCH`; między grupami 4 m przejścia (alejka biegnie też między rzędami,
 * a za pierwszym rzędem stoi niski wał ziemny, żeby pociski nie leciały w drugi rząd). Rzędy zaczynają się dalej niż dawna linia ścian (kończy się na z = 5,3 m).
 */
export const PRESET_PITCH = 2.0;
export const GROUP_COLS = 3;
export const GROUP_X0 = 6;
export const GROUP_PITCH = GROUP_COLS * PRESET_PITCH + 4;
export const ROW_Z = [7.5, 11.3];
const STAND_DEPTH_M = 1.45; // najgłębsze stoisko (nośność): 58 komórek
const BERM_T = 0.6; // grunt zatrzymuje 5.56 na 46 cm i 7.62 na 56 cm (npm run lab): 30 cm nie wystarczało
export interface StandSlot { group: number; col: number; row: number; x: number; z: number }
export const STAND_SLOTS: StandSlot[] = STAND_GROUPS.flatMap((g, gi) => g.ids.map((_, k) => ({
  group: gi, col: k % GROUP_COLS, row: Math.floor(k / GROUP_COLS), x: GROUP_X0 + gi * GROUP_PITCH + (k % GROUP_COLS) * PRESET_PITCH, z: ROW_Z[Math.floor(k / GROUP_COLS)]!,
})));
/** Narożnik stoiska `i` (komórki pola): lewo, dół, przód; stoisko stoi w slocie z odsadzką po obu stronach. */
export function standOrigin(i: number): { ix: number; iy: number; iz: number } {
  const sl = STAND_SLOTS[i]!;
  return { ix: n(sl.x) + n((PRESET_PITCH - PRESET_W * CELL) / 2), iy: n(GROUND), iz: n(sl.z) };
}
export const standIndex = (id: string): number => STANDS.findIndex((p) => p.id === id);
/** Punkt widokowy przed grupą (m): środek grupy w alejce przed pierwszym rzędem. */
export const groupView = (gi: number): { x: number; z: number } => ({ x: GROUP_X0 + gi * GROUP_PITCH + (GROUP_COLS * PRESET_PITCH) / 2, z: ROW_Z[0]! - 2.2 });
const GROUPS_END = GROUP_X0 + STAND_GROUPS.length * GROUP_PITCH - 4;
export const WORLD_SIZE = {
  x: Math.max(EXTRA_X0 + EXTRA_COUNT * EXTRA_PITCH + 0.2, GROUPS_END + 0.4),
  y: 3.6,
  z: ROW_Z[ROW_Z.length - 1]! + STAND_DEPTH_M + 0.4,
};

export interface Label {
  lines: [string, string];
  /** Środek podpisu w metrach. */
  x: number;
  y: number;
  z: number;
}

/** Podpisy ścian na mapie "range lab" (tylko ta mapa). Kolejność zgodna z układem ścian. */
export const RANGE_LABELS: Label[] = [
  ["BETON", "lity, 30 cm"],
  ["CEGŁA", "pełna, 20 cm"],
  ["DREWNO", "lite, 10 cm"],
  ["STAL", "płyta, 5 cm"],
  ["ŚCIANA USA", "sklejka + słupki 2x4 + wełna + płyta g-k, 15 cm"],
  ["ŚCIANA EU", "pustak ceramiczny + tynk cementowy, 30 cm"],
  ["SŁUPY", "beton 15 cm + drewniana głowica (podetnij, a odpadnie)"],
  ["WAHADŁO", "stalowa tarcza na łańcuchu (wisi swobodnie)"],
  ["BELKI", "deska ze słojami wzdłuż / w poprzek + stalowa kostka (K: dołóż kostkę)"],
  ["DESKI PIONOWE", "cienkie deski 2,5 cm stojące na ziemi: słoje pionowe (lewa) / poziome (prawa); trafienie rozkołysze"],
  ["UDAR", "płot betonowy; z 2 m spada słup betonowy 3 m (pęka) i pręt stalowy (zgina się). U: zrzuć ponownie"],
  ["WYBUCHY", "domek z cegły (drewniany dach, przegroda), osłona betonowa i skrzynie do odrzutu; 8–0 = RPG-7, B: skrzynie ponownie"],
].map(([title, detail], i) => ({
  lines: [title!, detail!] as [string, string],
  x: WALL_X0(i) + WALL_W / 2,
  y: GROUND + WALL_H + 0.45,
  z: WALL_Z,
}));
RANGE_LABELS.push(
  ...([
    ["GRUZ", "N: wyrzuć cegły w górę i strzelaj do nich w locie (T: slow-mo); pocisk liczy tor od nowa, gdy cegła wejdzie mu w drogę"],
    ["SZKŁO", "na dole zwykłe szyby (promienie pęknięć, odłamki), u góry hartowana (rozsypuje się cała) i klejona (pęka, ale się trzyma); M: nowe szyby"],
    ["STOS", "P: wysyp stos cegieł (koszt solvera ciał w HUD/F3); strzelaj lub rzucaj RPG w stos"],
    ["CELE", "manekiny: głowa 120 J, tułów 450 J, noga 700 J powalają; przestrzelona noga albo wybuch przewraca też konstrukcję; H: ustaw ponownie"],
  ] as Array<[string, string]>).map(([title, detail], i) => ({ lines: [title, detail] as [string, string], x: extraX(i) + EXTRA_PITCH / 2 - 0.2, y: GROUND + WALL_H + 0.45, z: WALL_Z })),
);
RANGE_LABELS.push(
  ...STANDS.map((p, i) => ({ lines: [p.title, p.detail] as [string, string], x: STAND_SLOTS[i]!.x + PRESET_PITCH / 2 - 0.1, y: GROUND + WALL_H + 0.45, z: STAND_SLOTS[i]!.z })),
  ...STAND_GROUPS.map((g, gi) => ({ lines: [g.title, g.detail] as [string, string], x: GROUP_X0 + gi * GROUP_PITCH + (GROUP_COLS * PRESET_PITCH) / 2 - 0.1, y: GROUND + WALL_H + 1.15, z: ROW_Z[0]! })),
);

/**
 * Stoisko SZKŁO: betonowa ściana 10 cm z trzema oknami (0,5 × 0,7, 0,7 × 1,0 i 0,9 × 1,2 m) i szyba w każdym (blacha o grubości typowej dla materiału, w połowie głębokości
 * otworu). Zakres szyb w komórkach pola; `rebuildGlassPanes` wstawia je ponownie (M).
 */
export interface GlassPane { name: string; material: string; i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }
export const GLASS_WALL_T = 4;
export function glassPanes(): GlassPane[] {
  const x0 = n(extraX(1)), iy = n(GROUND), iz = n(WALL_Z);
  // Dolny rząd: zwykłe szkło w trzech rozmiarach. Górny rząd (nad dwoma pierwszymi): hartowane i klejone.
  const specs: Array<[string, string, number, number, number, number]> = [
    ["małe 0,5×0,7", "glass", 0.1, 0.5, 0.7, 0.7],
    ["średnie 0,7×1,0", "glass", 0.85, 0.7, 1.0, 0.5],
    ["duże 0,9×1,2", "glass", 1.6, 0.9, 1.2, 0.3],
    ["hartowane 0,5×0,6", "tempered_glass", 0.1, 0.5, 0.6, 1.65],
    ["klejone 0,7×0,6", "laminated_glass", 0.85, 0.7, 0.6, 1.65],
  ];
  return specs.map(([name, material, off, w, h, sill]) => ({
    name, material, i0: x0 + n(off + 0.1), i1: x0 + n(off + 0.1 + w), j0: iy + n(sill), j1: iy + n(sill + h), k0: iz + 2, k1: iz + 3,
  }));
}
export function rebuildGlassPanes(f: DensityField): Bounds[] {
  return glassPanes().map((g) => {
    f.fillPane(g.i0, g.j0, g.k0, g.i1, g.j1, g.k1, g.material);
    if (f.damage) for (let k = g.k0; k < g.k1; k++) for (let j = g.j0; j < g.j1; j++) for (let i = g.i0; i < g.i1; i++) f.damage.set(f.idx(i, j, k), 0);
    return { i0: g.i0 - 2, j0: g.j0 - 2, k0: g.k0 - 2, i1: g.i1 + 2, j1: g.j1 + 2, k1: g.k1 + 2 };
  });
}
export function buildGlassStand(f: DensityField): void {
  const x0 = n(extraX(1)), iy = n(GROUND), iz = n(WALL_Z);
  f.fillBox(x0, iy, iz, x0 + n(2.7), iy + n(2.4), iz + GLASS_WALL_T, "concrete");
  for (const g of glassPanes()) emptyBox(f, g.i0, g.j0, iz, g.i1, g.j1, iz + GLASS_WALL_T);
  rebuildGlassPanes(f);
}

/**
 * Stoisko CELE: manekiny 1,75 m z drewna (kończyny, słoje pionowe) i sklejki (tułów, głowa), stojące na ziemi. Strefy ciała i progi
 * powalenia: `core/targets.ts` (MANNEQUIN_REGIONS). Przestrzelona noga odcina resztę od gruntu, więc manekin przewraca się zwykłym odrywaniem.
 */
export const TARGET_COUNT = 4;
export const TARGETS = (): Array<{ x: number; y: number; z: number }> =>
  Array.from({ length: TARGET_COUNT }, (_, i) => ({ x: extraX(3) + 0.4 + i * 0.65, y: GROUND, z: WALL_Z + [0, -0.4, 0.4, -0.2][i]! }));
export function buildMannequin(f: DensityField, ox: number, oy: number, oz: number): void {
  // Komórki względem stóp (ox, oy, oz): x ±, y w górę, z ±; wymiary z `MANNEQUIN_REGIONS`.
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string, grain?: Grain): void => f.fillBox(ox + x0, oy + y0, oz + z0, ox + x1, oy + y1, oz + z1, mat, grain);
  box(-8, 0, -2, -1, 34, 3, "wood", GRAIN.y); // lewa noga
  box(1, 0, -2, 8, 34, 3, "wood", GRAIN.y); // prawa noga
  box(-8, 34, -4, 8, 56, 4, "plywood"); // tułów
  box(-12, 34, -2, -8, 56, 2, "wood", GRAIN.y); // lewa ręka
  box(8, 34, -2, 12, 56, 2, "wood", GRAIN.y); // prawa ręka
  box(-2, 56, -2, 2, 60, 2, "wood", GRAIN.y); // szyja
  box(-4, 60, -4, 4, 68, 4, "plywood"); // głowa
}
/** Stawia (od nowa) wszystkie manekiny; zwraca obszary do przemeshowania. */
export function buildTargets(f: DensityField): Bounds[] {
  return TARGETS().map((t) => {
    const ox = n(t.x), oy = n(t.y), oz = n(t.z);
    emptyBox(f, ox - 14, oy, oz - 6, ox + 14, oy + 72, oz + 7);
    buildMannequin(f, ox, oy, oz);
    return { i0: ox - 15, j0: oy - 1, k0: oz - 7, i1: ox + 15, j1: oy + 73, k1: oz + 8 };
  });
}

/** Cegła jako ciało (25 × 7,5 × 12,5 cm; pole z marginesem na rampę gęstości). */
export function buildBrickBody(): DensityField {
  const f = new DensityField(10 + 4, 3 + 4, 5 + 4, CELL);
  f.fillBox(2, 2, 2, 12, 5, 7, "brick");
  return f;
}
/** Punkt startu wyrzutni stoiska GRUZ (świat, m): przy lewej krawędzi, tuż nad ziemią. */
export const GRUZ_LAUNCH = () => ({ x: extraX(0) - 0.2, y: GROUND + 0.3, z: WALL_Z - 0.6 });
/** Środek stosu (stoisko STOS) i wymiary: cegły ułożone w ścianę ze złożonymi warstwami (wiązanie), spadają z kilku wysokości. */
export const STOS_ORIGIN = () => ({ x: extraX(2) + 0.2, y: GROUND, z: WALL_Z - 0.4 });

/**
 * Stoisko do testów odrywania: dwa niezależne słupy betonowe 15×15 cm, 1,6 m wysokości, każdy z drewnianą
 * głowicą 40×10 cm na wierzchu (słoje wzdłuż x). Po przestrzeleniu słupa przy podstawie górna część
 * z głowicą odpada. Słupy nie są niczym połączone, więc jeden można ściąć bez wpływu na drugi.
 * ix,iy,iz = narożnik przedni-dolny, W=80 komórek szerokości.
 */
export function buildGate(f: DensityField, ix: number, iy: number, iz: number, W = 80): void {
  const post = 6; // 15 cm
  const height = 64; // 1,6 m
  const cap = 16; // głowica 40 cm
  for (const cx of [W * 0.25, W * 0.75]) {
    const x0 = ix + Math.round(cx - post / 2);
    f.fillBox(x0, iy, iz, x0 + post, iy + height, iz + post, "concrete");
    const c0 = ix + Math.round(cx - cap / 2);
    f.fillBox(c0, iy + height, iz, c0 + cap, iy + height + 4, iz + post, "wood", GRAIN.x);
  }
}

/**
 * Wahadło: tarcza (okrąg) ze stali zawieszona na stalowym łańcuchu pod drewnianym wysięgnikiem betonowego słupa.
 * Tarcza nie należy do pola świata: jest od początku ciałem sztywnym z więzem łańcucha (patrz FragmentSystem).
 */
export const PENDULUM = {
  slot: 7,
  /** Punkt zaczepienia łańcucha: spód wysięgnika (m). */
  anchor: { x: WALL_X0(7) + WALL_W / 2, y: GROUND + 1.9, z: WALL_Z + 0.25 },
  /** Długość łańcucha od zaczepu do górnej krawędzi tarczy (m). */
  length: 0.8,
  /** Promień tarczy (m) i grubość (jedna komórka: cienka blacha 2,5 cm). */
  radius: 0.2,
  thickness: CELL,
};

/** Słup betonowy 15 cm i wysięgnik drewniany 10 cm (1,2 m) wystający ku strzelcowi; ix,iy,iz = narożnik przedni-dolny. */
export function buildPendulumStand(f: DensityField, ix: number, iy: number, iz: number, W = 80): void {
  const mid = ix + W / 2;
  f.fillBox(mid - 3, iy, iz + 42, mid + 3, iy + 80, iz + 48, "concrete"); // słup 15×15 cm, 2 m
  f.fillBox(mid - 2, iy + 76, iz, mid + 2, iy + 80, iz + 48, "wood", GRAIN.z); // wysięgnik 10 cm, słoje wzdłuż
}

/** Pole tarczy wahadła (stal), oś tarczy wzdłuż z; margines komórek wokół na rampę gęstości. */
export function buildPendulumDisc(): DensityField {
  const r = Math.round(PENDULUM.radius / CELL);
  const t = Math.max(1, Math.round(PENDULUM.thickness / CELL));
  const f = new DensityField(2 * r + 5, 2 * r + 5, t + 4, CELL);
  const c = r + 2;
  for (let j = 0; j < f.ny; j++)
    for (let i = 0; i < f.nx; i++)
      if ((i - c) ** 2 + (j - c) ** 2 <= r * r) f.fillBox(i, j, 2, i + 1, j + 1, 2 + t, "steel");
  return f;
}

/**
 * Stoisko „BELKI”: dwie niskie ściany betonowe (0,5 m) równolegle do osi z, w odstępie 1,4 m, a na nich dwie deski (30 cm
 * × 2,5 cm × 1,7 m) ułożone w poprzek: pierwsza ze słojami wzdłuż rozpiętości, druga w poprzek. Na każdej leży stalowa kostka
 * (25 cm, ok. 120 kg, osobne ciało). Deska jest belką swobodnie podpartą: wygina się pod obciążeniem (wzory belki),
 * a po przekroczeniu wytrzymałości na zginanie pęka i spada razem z kostką; w poprzek włókien wytrzymałość jest
 * rzędu 15 razy mniejsza, więc ta deska pęka od razu (patrz render/beams.ts).
 */
export const BEAM_SLOT = 8;
/** Stoisko „DESKI PIONOWE”: dwie cienkie deski stojące na ziemi (słoje pionowe i poziome); wspornik zakotwiczony w gruncie. */
export const BOARD_SLOT = 9;
export function buildBoardStand(f: DensityField): void {
  const n = (m: number) => Math.round(m / CELL);
  const x0 = n(WALL_X0(BOARD_SLOT)), iy = n(GROUND), iz = n(WALL_Z) + 20;
  const w = n(0.2), t = 1, h = n(1.6); // deska 20 cm × 2,5 cm × 1,6 m
  f.fillBox(x0 + n(0.45), iy, iz, x0 + n(0.45) + w, iy + h, iz + t, "wood", GRAIN.y);
  f.fillBox(x0 + n(1.3), iy, iz, x0 + n(1.3) + w, iy + h, iz + t, "wood", GRAIN.x);
}
/**
 * Stoisko „UDAR”: niski płot betonowy (80 cm, 15 cm grubości, wzdłuż x) i dwa długie elementy zrzucane z 2 m poprzecznie na płot:
 * słup betonowy 20×20 cm × 3 m (kruchy: ma się złamać, płot tylko lekko uszkodzić) i pręt stalowy 5×5 cm × 3 m (ciągliwy:
 * ma się zgiąć, nie pęknąć). Elementy są wolnymi ciałami (`buildImpactPiece`), a płot częścią terenu.
 */
export const IMPACT_SLOT = 10;
export const IMPACT_FENCE = { height: 0.8, thickness: 0.15, drop: 2.0, length: 3.0 };
export function buildImpactStand(f: DensityField): void {
  const x0 = n(WALL_X0(IMPACT_SLOT)), iy = n(GROUND), iz = n(WALL_Z);
  f.fillBox(x0 + n(0.2), iy, iz, x0 + n(1.8), iy + n(IMPACT_FENCE.height), iz + n(IMPACT_FENCE.thickness), "concrete");
}
/** Element do zrzutu (pole z marginesem na rampę gęstości): długi prostopadłościan wzdłuż z. */
export function buildImpactPiece(material: string, sideM: number): DensityField {
  const s = Math.round(sideM / CELL), L = Math.round(IMPACT_FENCE.length / CELL);
  const f = new DensityField(s + 4, s + 4, L + 4, CELL);
  f.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + L, material);
  return f;
}
/** Środek płotu w świecie (x środkowy, z środkowy) i wysokość jego wierzchu; do ustawienia zrzucanych elementów. */
export function impactDropPoints(): Array<{ material: string; side: number; x: number; z: number }> {
  const x0 = WALL_X0(IMPACT_SLOT), z = WALL_Z + IMPACT_FENCE.thickness / 2;
  return [
    { material: "concrete", side: 0.2, x: x0 + 0.6, z },
    { material: "steel", side: 0.05, x: x0 + 1.4, z },
  ];
}
export const impactFenceTop = () => GROUND + IMPACT_FENCE.height;
export const groundY = () => GROUND;

/**
 * Stoisko „WYBUCHY” (slot 11, szerokie: 4 m domku + osłona): domek 4,0 × 2,4 m z cegieł na zaprawie (mur wiązany, spoiny 2,5 cm; ściany 20 cm) na betonowej płycie, wysokość 2,4 m,
 * drzwi i dwa okna z betonowymi nadprożami, drewniana przegroda (deski pionowe) i drewniany dach z okapem (słoje wzdłuż z).
 * Przed domkiem stoi betonowa osłona 1,2 m, a za nią i obok skrzynie (ciała trwałe: drewno, beton, stal) do porównania odrzutu.
 */
export const BLAST_SLOT = 11;
export const HOUSE = { w: 160, d: 96, h: 96, t: 8 };
export const HOUSE_ORIGIN = () => ({ ix: n(WALL_X0(BLAST_SLOT)) + n(0.2), iz: n(2.9) });
export function emptyBox(f: DensityField, i0: number, j0: number, k0: number, i1: number, j1: number, k1: number): void {
  for (let k = k0; k < k1; k++)
    for (let j = j0; j < j1; j++)
      for (let i = i0; i < i1; i++) {
        const q = f.idx(i, j, k);
        f.density[q] = 0;
        f.material[q] = 0;
        f.grain.set(q, 0);
        // Pusty obszar nie pamięta pęknięć ani temperatury: bez tego odbudowa presetu (np. szyby pancernej) dziedziczyła uszkodzenia po poprzednich
        // strzałach i kolejne trafienia przebijały pakiet (e2e „trzy trafienia” zależne od kolejności, 2026-12-23).
        if (f.damage && f.getDamage(q) > 0) f.damage.set(q, 0);
        if (f.heat) f.heat.delete(q);
      }
}
export function buildBlastStand(f: DensityField): void {
  const iy = n(GROUND);
  const { ix, iz } = HOUSE_ORIGIN();
  const { w, d, h, t } = HOUSE;
  // Wał ziemny za ścianami nie może stać w domku.
  emptyBox(f, ix - 8, iy, iz - 8, ix + w + 8, n(2.5), iz + d + 8);
  f.fillBox(ix - 4, iy, iz - 4, ix + w + 4, iy + 4, iz + d + 4, "concrete"); // płyta: 10 cm, z odsadzką
  const y0 = iy + 4;
  buildBrickWall(f, ix, y0, iz, w, h, t, false, true); // front
  buildBrickWall(f, ix, y0, iz + d - t, w, h, t, false, true); // tył
  buildBrickWall(f, ix, y0, iz + t, d - 2 * t, h, t, true, true); // lewa
  buildBrickWall(f, ix + w - t, y0, iz + t, d - 2 * t, h, t, true, true); // prawa
  // Otwory z betonowymi nadprożami (15 cm, oparcie 10 cm z każdej strony).
  const opening = (x0: number, x1: number, j0: number, j1: number, z0: number) => {
    emptyBox(f, ix + x0, y0 + j0, z0, ix + x1, y0 + j1, z0 + t);
    f.fillBox(ix + x0 - 4, y0 + j1, z0, ix + x1 + 4, y0 + j1 + 6, z0 + t, "concrete");
  };
  opening(100, 136, 0, 80, iz); // drzwi (0,9 × 2,0 m)
  opening(16, 56, 28, 56, iz); // okno w froncie (1,0 × 0,7 m)
  opening(60, 100, 28, 56, iz + d - t); // okno z tyłu
  // Przegroda: deski pionowe 5 cm w połowie domku, od podłogi do dachu.
  f.fillBox(ix + w / 2, y0, iz + t, ix + w / 2 + 2, y0 + h, iz + d - t, "wood", GRAIN.y);
  // Dach: pokrycie z desek 5 cm (jak w rzeczywistości), słoje wzdłuż z (rozpiętość między frontem a tyłem), okap 15 cm z przodu
  // i tyłu, 10 cm z boków. W poprzek słojów (rozpiętość 4 m między bocznymi ścianami) jest dużo słabsze: patrz tools/roof.ts.
  f.fillBox(ix - 4, y0 + h, iz - 6, ix + w + 4, y0 + h + 2, iz + d + 6, "wood", GRAIN.z);
  // Betonowa osłona przed domkiem: 1,2 m szer. × 1,2 m wys. × 20 cm.
  const bx = ix + n(0.4), bz = iz - n(1.3);
  f.fillBox(bx, iy, bz, bx + n(1.2), iy + n(1.2), bz + 8, "concrete");
}

/** Skrzynia o boku `sideM` z jednego materiału (pole z marginesem na rampę gęstości); ciało do odrzutu. */
export function buildCrate(sideM: number, material: string): DensityField {
  const s = Math.round(sideM / CELL);
  const f = new DensityField(s + 4, s + 4, s + 4, CELL);
  f.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + s, material);
  return f;
}
/** Skrzynie stoiska: za osłoną (z jej cienia) i w otwartym polu, w tych samych odległościach od domku. */
export function blastCrateSpecs(): Array<{ material: string; side: number; x: number; z: number; where: string }> {
  const { ix, iz } = HOUSE_ORIGIN();
  const x0 = ix * CELL, zf = iz * CELL;
  return [
    { material: "wood", side: 0.4, x: x0 + 0.9, z: zf - 0.7, where: "za osłoną" },
    { material: "concrete", side: 0.4, x: x0 + 1.5, z: zf - 0.7, where: "za osłoną" },
    { material: "wood", side: 0.4, x: x0 + 2.6, z: zf - 0.7, where: "otwarte" },
    { material: "concrete", side: 0.4, x: x0 + 3.2, z: zf - 0.7, where: "otwarte" },
    { material: "steel", side: 0.25, x: x0 + 3.8, z: zf - 0.7, where: "otwarte" },
  ];
}

export interface BeamSpec {
  name: string;
  /** Komórki deski: i0..i1 wzdłuż rozpiętości (x), j wiersz (grubość 1 komórka), k0..k1 szerokość (z); końce wyłączone. */
  i0: number; i1: number; j: number; k0: number; k1: number;
  grain: Grain;
  /** Położenie wewnętrznych krawędzi podpór wzdłuż x (m) oraz środek deski (m) i górna powierzchnia (m). */
  supportL: number; supportR: number; centerX: number; centerZ: number; topY: number;
}
const BEAM_LEN = 68, BEAM_WALL = 6, BEAM_HEIGHT = 20, BEAM_W = 12;
export const BEAMS: BeamSpec[] = [
  { name: "słoje wzdłuż", grain: GRAIN.x, kOff: 0 },
  { name: "słoje w poprzek", grain: GRAIN.z, kOff: 24 },
].map(({ name, grain, kOff }) => {
  const i0 = n(WALL_X0(BEAM_SLOT)), j = n(GROUND) + BEAM_HEIGHT, k0 = n(WALL_Z) + kOff;
  return {
    name, grain: grain as Grain, i0, i1: i0 + BEAM_LEN, j, k0, k1: k0 + BEAM_W,
    supportL: (i0 + BEAM_WALL) * CELL, supportR: (i0 + BEAM_LEN - BEAM_WALL) * CELL,
    centerX: (i0 + BEAM_LEN / 2) * CELL, centerZ: (k0 + BEAM_W / 2) * CELL, topY: (j + 0.5) * CELL, // powierzchnia (ISO) jednokomórkowej płyty leży pół komórki nad jej punktami
  };
});

export function buildBeamStand(f: DensityField): void {
  const iy = n(GROUND), iz = n(WALL_Z);
  const x0 = BEAMS[0]!.i0;
  for (const wx of [x0, x0 + BEAM_LEN - BEAM_WALL]) f.fillBox(wx, iy, iz - 2, wx + BEAM_WALL, iy + BEAM_HEIGHT, iz + 40, "concrete");
  for (const b of BEAMS) f.fillBox(b.i0, b.j, b.k0, b.i1, b.j + 1, b.k1, "wood", b.grain);
}

/** Stalowa kostka o boku `sizeM` (pole z marginesem na rampę gęstości); osobne ciało, leży na deskach. */
export function buildSteelCube(sizeM = 0.25): DensityField {
  const s = Math.round(sizeM / CELL);
  const f = new DensityField(s + 4, s + 4, s + 4, CELL);
  f.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + s, "steel");
  return f;
}

/**
 * Amerykańska ściana szkieletowa (komórki; ix,iy,iz = narożnik przedni-dolny, W=80 × H=100 × 6):
 * sklejka (poszycie) 1 | rama 4: słupki 2x4 co ~40 cm + płyty (podwójna górna) + wełna | płyta g-k 1.
 * Grubości warstw są zaokrąglone do komórki 2,5 cm; poszycie ma w danych obniżoną wytrzymałość (realne 12 mm), płyta g-k jest blachą
 * 12,5 mm (`fillPane`, `typicalThicknessM`; AF10).
 */
export function buildUsWall(f: DensityField, ix: number, iy: number, iz: number, W = 80, H = 100): void {
  f.fillBox(ix, iy, iz, ix + W, iy + H, iz + 1, "plywood", GRAIN.cross);
  f.fillBox(ix, iy, iz + 1, ix + W, iy + H, iz + 5, "insulation");
  f.fillPane(ix, iy, iz + 5, ix + W, iy + H, iz + 6, "gypsum"); // płyta g-k 12,5 mm jako blacha (AF10)
  // Płyta dolna i podwójna płyta górna.
  f.fillBox(ix, iy, iz + 1, ix + W, iy + 2, iz + 5, "wood", GRAIN.x); // płyty: słoje poziome
  f.fillBox(ix, iy + H - 4, iz + 1, ix + W, iy + H, iz + 5, "wood", GRAIN.x);
  // Słupki 2x4 (5 × 10 cm) co 40 cm, ostatni przy końcu ściany.
  const studs = [];
  for (let x = 0; x < W - 2; x += 16) studs.push(x);
  studs.push(W - 2);
  for (const sx of studs) f.fillBox(ix + sx, iy, iz + 1, ix + sx + 2, iy + H, iz + 5, "wood", GRAIN.y); // słupki: słoje pionowe
}

/**
 * Europejska ściana z pustaka ceramicznego (komórki; W=80 × H=100 × 12):
 * tynk cementowy 1 | pustak 10 (komory przelotowe, ścianki 1 komórki) | tynk 1.
 * Warstwy pustaka co 10 komórek (9 pustak + 1 zaprawa wzdłużna), przesunięte o pół bloku.
 */
export function buildEuWall(f: DensityField, ix: number, iy: number, iz: number, W = 80, H = 100): void {
  f.fillBox(ix, iy, iz, ix + W, iy + H, iz + 1, "mortar");
  f.fillBox(ix, iy, iz + 11, ix + W, iy + H, iz + 12, "mortar");
  const courses = Math.floor(H / 10);
  for (let c = 0; c < courses; c++) {
    const y0 = iy + c * 10;
    f.fillBox(ix, y0 + 9, iz + 1, ix + W, y0 + 10, iz + 11, "mortar"); // spoina wzdłużna
    for (let x = 0; x < W; x++) {
      const xm = (x + (c % 2) * 3) % 14; // blok 14 komórek (35 cm), żebra przesunięte co drugą warstwę
      const web = xm === 0 || xm === 7; // żebra poprzeczne: 2 na blok (komórka 2,5 cm i tak je pogrubia ~2,5x)
      for (let zr = 0; zr < 10; zr++) {
        const shellOrWeb = zr === 0 || zr === 3 || zr === 6 || zr === 9; // ścianki zewn. i wewn.
        if (web || shellOrWeb) f.fillBox(ix + x, y0, iz + 1 + zr, ix + x + 1, y0 + 9, iz + 2 + zr, "brick");
      }
    }
  }
}

/**
 * Scena testowa "range lab": ziemia, sześć ścian obok siebie (beton 30 cm, cegła 20 cm, drewno 10 cm,
 * stal 5 cm, ściana amerykańska, ściana europejska) i ziemny wał za nimi. Wymiary w metrach, więc zmiana
 * CELL nie zmienia geometrii. Treść zaczyna się od punktu 1, żeby powierzchnie na brzegu siatki były zamknięte.
 */
/** Stawia (od nowa) wszystkie presety; zwraca obszary do przemeshowania. Czyści też resztki po zniszczeniach (strefa 12 cm wokół i ponad presetem). */
export function buildPresets(f: DensityField): Bounds[] {
  const out = STANDS.map((p, i) => {
    const { ix, iy, iz } = standOrigin(i);
    const [, h, d] = p.box ?? [PRESET_W, 100, 24];
    emptyBox(f, ix - 2, iy, iz - 6, ix + PRESET_W + 2, iy + Math.max(100, h), iz + Math.max(24, d));
    p.build(f, ix, iy, iz);
    return { i0: ix - 3, j0: iy - 1, k0: iz - 7, i1: ix + PRESET_W + 3, j1: iy + Math.max(100, h) + 1, k1: iz + Math.max(24, d) + 1 };
  });
  // Wał ziemny za pierwszym rzędem każdej grupy (za najgłębszym stoiskiem): zatrzymuje pociski, które przeszły przez stoisko.
  STAND_GROUPS.forEach((_, gi) => {
    const x0 = n(GROUP_X0 + gi * GROUP_PITCH) - 4, x1 = n(GROUP_X0 + gi * GROUP_PITCH + GROUP_COLS * PRESET_PITCH) + 4;
    const z0 = n(ROW_Z[0]! + STAND_DEPTH_M) + 2;
    f.fillBox(x0, n(GROUND), z0, x1, n(2.0), z0 + n(BERM_T), "soil");
    out.push({ i0: x0 - 1, j0: n(GROUND) - 1, k0: z0 - 1, i1: x1 + 1, j1: n(2.0) + 1, k1: z0 + n(BERM_T) + 1 });
  });
  return out;
}
/** Okna nasiania analizy nośności stoisk obciążeniowych (komórki pola): `world/loadstands.ts`. */
export function loadStandSeeds(): Array<{ id: string; windows: Array<{ i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }> }> {
  return LOAD_STANDS.map((p) => {
    const { ix, iy, iz } = standOrigin(standIndex(p.id));
    return { id: p.id, windows: p.seeds(ix, iy, iz) };
  });
}

/** Pusta mapa do budowania w edytorze: płaska ziemia (24 × 12 m, wysokość 4 m). */
export const FLAT_SIZE = { x: 24, y: 4, z: 12 };
export function buildFlatLab(): DensityField {
  const f = new DensityField(n(FLAT_SIZE.x), n(FLAT_SIZE.y), n(FLAT_SIZE.z), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, n(GROUND), f.nz - 1, "soil");
  return f;
}

export function buildRangeLab(): DensityField {
  const f = new DensityField(n(WORLD_SIZE.x), n(WORLD_SIZE.y), n(WORLD_SIZE.z), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, n(GROUND), f.nz - 1, "soil");

  const solid: Array<[string, number]> = [
    ["concrete", 0.3],
    ["brick", 0.2],
    ["wood", 0.1],
    ["steel", 0.05],
  ];
  solid.forEach(([mat, thick], i) => {
    const x0 = n(WALL_X0(i));
    // Lite drewno to deski pionowe: słoje biegną w osi y.
    const grain = mat === "wood" ? GRAIN.y : GRAIN.none;
    f.fillBox(x0, n(GROUND), n(WALL_Z), x0 + n(WALL_W), n(GROUND + WALL_H), n(WALL_Z) + Math.max(1, n(thick!)), mat!, grain);
  });
  buildUsWall(f, n(WALL_X0(4)), n(GROUND), n(WALL_Z));
  buildEuWall(f, n(WALL_X0(5)), n(GROUND), n(WALL_Z));
  buildGate(f, n(WALL_X0(6)), n(GROUND), n(WALL_Z));
  buildPendulumStand(f, n(WALL_X0(7)), n(GROUND), n(WALL_Z));
  buildBeamStand(f);
  buildBoardStand(f);
  buildImpactStand(f);
  buildGlassStand(f);
  buildTargets(f);
  buildPresets(f);

  // Wał ziemny za ścianami, żeby przebite pociski zostawiały ślad.
  f.fillBox(1, n(GROUND), n(5.0), f.nx - 1, n(2.0), n(5.5), "soil");
  buildBlastStand(f); // po wale: usuwa jego fragment spod domku
  return f;
}
