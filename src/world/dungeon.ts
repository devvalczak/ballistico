import { DensityField, GRAIN } from "./field";
import { buildBrickWall } from "./builders";
import { clear } from "./presets";
import { CELL } from "./scene";

/**
 * Lochy: podziemia 24 × 14 m pod sklepieniami z cegły (scena „Lochy”, `world/maps.ts`). Krypta z filarami, korytarz, cztery cele z kratami,
 * magazyn ze stropem drewnianym na belkach (beczki, skrzynie, studnia) i schody na podest z zabitymi drzwiami. Wszystko to zwykłe materiały w polu
 * gęstości (mur z cegieł i spoin `buildBrickWall`, stal, drewno ze słojami), więc pocisk, wybuch i nośność liczy ten sam kod co na poligonie:
 * przestrzelony filar może zrzucić sklepienie. Oprawy światła (uchwyty pochodni, lampy na prętach) też są w polu: zestrzelone gasną
 * (`render/ambience.ts` sprawdza materiał w punkcie oprawy). Pamięć pola: 960 × 160 × 560 ≈ 86 mln komórek (jak ulica).
 */
export const DUNGEON_SIZE = { x: 24, y: 4, z: 14 };
/** Wierzch posadzki (m). */
export const DUNGEON_FLOOR = 0.4;
const TOP = 3.7;
const n = (m: number) => Math.round(m / CELL);

export interface LightFixture {
  kind: "torch" | "lamp";
  /** Środek płomienia / żarnika (m). */
  x: number; y: number; z: number;
  /** Punkt materiału oprawy: gdy zniknie z pola (zestrzelony), światło gaśnie. */
  mount: { x: number; y: number; z: number };
}

/** Punkty, w których pojawiają się zombie (m, na posadzce). */
export const DUNGEON_SPAWNS: ReadonlyArray<{ x: number; z: number }> = [
  { x: 20.5, z: 1.5 }, { x: 21.5, z: 6.8 }, { x: 1.4, z: 1.4 }, { x: 13.2, z: 1.2 }, { x: 22.6, z: 12.4 }, { x: 5.4, z: 11.9 },
];

export const DUNGEON_START = { x: 1.6, y: DUNGEON_FLOOR + 1.7, z: 9.9, yaw: -Math.PI / 2, pitch: 0 };

const FIXTURES: LightFixture[] = [];
export const DUNGEON_LIGHTS: readonly LightFixture[] = FIXTURES;

export function buildDungeon(): DensityField {
  const f = new DensityField(n(DUNGEON_SIZE.x), n(DUNGEON_SIZE.y), n(DUNGEON_SIZE.z), CELL);
  FIXTURES.length = 0;
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string, grain: 0 | 1 | 2 | 3 | 4 = 0): void =>
    f.fillBox(n(x0), n(y0), n(z0), n(x1), n(y1), n(z1), mat, grain);
  const empty = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void =>
    clear(f, Math.max(0, n(x0)), Math.max(0, n(y0)), Math.max(0, n(z0)), Math.min(f.nx, n(x1)), Math.min(f.ny, n(y1)), Math.min(f.nz, n(z1)));
  /** Mur z cegieł od posadzki do `y1`: wzdłuż x (z0..z1 = grubość) albo wzdłuż z. */
  const wallX = (x0: number, x1: number, z0: number, z1: number, y1 = TOP): void =>
    buildBrickWall(f, n(x0), n(DUNGEON_FLOOR), n(z0), n(x1) - n(x0), n(y1) - n(DUNGEON_FLOOR), n(z1) - n(z0), false);
  const wallZ = (z0: number, z1: number, x0: number, x1: number, y1 = TOP): void =>
    buildBrickWall(f, n(x0), n(DUNGEON_FLOOR), n(z0), n(z1) - n(z0), n(y1) - n(DUNGEON_FLOOR), n(x1) - n(x0), true);
  /** Sklepienie kolebkowe wzdłuż x: dolna powierzchnia y(z) = wezgłowie + strzałka·√(1 − ((z − zc)/półrozpiętość)²), cegła do stropu. */
  const vaultX = (x0: number, x1: number, z0: number, z1: number, spring: number, rise: number): void => {
    const zc = (z0 + z1) / 2, half = (z1 - z0) / 2;
    for (let k = n(z0); k < n(z1); k++) {
      const z = (k + 0.5) * CELL;
      const u = (z - zc) / half;
      const y = spring + rise * Math.sqrt(Math.max(0, 1 - u * u));
      f.fillBox(n(x0), n(y), k, n(x1), n(TOP), k + 1, "brick");
    }
  };
  /** Drzwi łukowe w murze: prostokąt do `h` z półkolistym nadprożem. */
  const archOpening = (x0: number, x1: number, z0: number, z1: number, h: number, alongX: boolean): void => {
    const w = alongX ? x1 - x0 : z1 - z0, r = w / 2;
    const base = DUNGEON_FLOOR + h - r;
    if (alongX) empty(x0, DUNGEON_FLOOR, z0, x1, base, z1);
    else empty(x0, DUNGEON_FLOOR, z0, x1, base, z1);
    const steps = n(w);
    for (let s = 0; s < steps; s++) {
      const u = ((s + 0.5) * CELL - r) / r;
      const top = base + r * Math.sqrt(Math.max(0, 1 - u * u));
      if (alongX) empty(x0 + s * CELL, base, z0, x0 + (s + 1) * CELL, top, z1);
      else empty(x0, base, z0 + s * CELL, x1, top, z0 + (s + 1) * CELL);
    }
  };
  // Oprawy budujemy na indeksach węzłów (środek = węzeł `n(x)`), żeby punkt mocowania trafiał w materiał bez błędów zaokrąglenia.
  // Mocowania mają przekrój ≥ 5 × 10 cm: cieńsze elementy są dla analizy łączności „nitką” (`STRONG_SOLID_COUNT`) i oprawa odpadłaby
  // jako luźna bryła przy pierwszym audycie w pobliżu.
  const torch = (x: number, y: number, z: number, nx: number, nz: number): void => {
    // Uchwyt ze stali 5 × 10 cm wystający 12,5 cm ze ściany i drewniany kij 5 × 5 × 25 cm; płomień nad kijem.
    const ci = n(x), cj = n(y), ck = n(z);
    const along = nx !== 0;
    for (let s = 0; s < 6; s++) {
      const i = ci + nx * s, k = ck + nz * s;
      if (along) f.fillBox(i, cj - 4, ck - 1, i + 1, cj, ck + 1, "steel"); else f.fillBox(ci - 1, cj - 4, k, ci + 1, cj, k + 1, "steel");
    }
    const ti = ci + nx * 5, tk = ck + nz * 5;
    f.fillBox(ti - 1, cj - 4, tk - 1, ti + 1, cj + 6, tk + 1, "wood", GRAIN.y);
    const c = CELL;
    FIXTURES.push({ kind: "torch", x: (ti - 0.5) * c, y: (cj + 9) * c, z: (tk - 0.5) * c, mount: { x: (ti - 0.5) * c, y: (cj + 2) * c, z: (tk - 0.5) * c } });
  };
  const lamp = (x: number, z: number, ceil: number, drop: number): void => {
    // Wieszak z płaskownika stalowego 5 × 10 cm ze sklepienia i latarnia: daszek i podstawa z blachy, szyby szklane po bokach.
    const ci = n(x), ck = n(z), jb = n(ceil - drop), jt = n(ceil) + 3;
    f.fillBox(ci - 1, jb + 9, ck - 2, ci + 1, jt, ck + 2, "steel");
    f.fillBox(ci - 4, jb + 8, ck - 4, ci + 4, jb + 10, ck + 4, "sheet_steel");
    f.fillBox(ci - 4, jb, ck - 4, ci + 4, jb + 1, ck + 4, "sheet_steel");
    f.fillPane(ci - 4, jb + 1, ck - 4, ci + 4, jb + 8, ck - 3, "glass");
    f.fillPane(ci - 4, jb + 1, ck + 3, ci + 4, jb + 8, ck + 4, "glass");
    f.fillPane(ci - 4, jb + 1, ck - 4, ci - 3, jb + 8, ck + 4, "glass");
    f.fillPane(ci + 3, jb + 1, ck - 4, ci + 4, jb + 8, ck + 4, "glass");
    const c = CELL;
    FIXTURES.push({ kind: "lamp", x: (ci - 0.5) * c, y: (jb + 4.5) * c, z: (ck - 0.5) * c, mount: { x: (ci - 0.5) * c, y: (jb + 12) * c, z: (ck - 0.5) * c } });
  };

  // Grunt i posadzka z kamienia (beton) 10 cm.
  box(0.025, 0.025, 0.025, 23.975, 0.3, 13.975, "soil");
  box(0.025, 0.3, 0.025, 23.975, DUNGEON_FLOOR, 13.975, "concrete");
  // Mury obwodowe 40 cm.
  wallX(0.1, 23.9, 0.1, 0.5);
  wallX(0.1, 23.9, 13.5, 13.9);
  wallZ(0.5, 13.5, 0.1, 0.5);
  wallZ(0.5, 13.5, 23.5, 23.9);

  // --- Krypta (x 0,5–14, z 0,5–8,5): dwa sklepienia wzdłuż x, filary na osi z = 4,5 pod gurtem.
  vaultX(0.5, 14, 0.5, 4.4, 2.3, 1.0);
  vaultX(0.5, 14, 4.6, 8.5, 2.3, 1.0);
  box(0.5, 2.1, 4.4, 14, TOP, 4.6, "brick"); // gurt między sklepieniami
  for (const x of [3, 6, 9, 12]) buildBrickWall(f, n(x - 0.25), n(DUNGEON_FLOOR), n(4.25), n(0.5), n(2.1) - n(DUNGEON_FLOOR), n(0.5), false);
  // Ściana krypta | magazyn z przejściem łukowym.
  wallZ(0.5, 8.5, 14, 14.4);
  archOpening(14, 14.4, 3.5, 4.7, 2.1, false);
  // Ściana krypta | korytarz z dwoma przejściami łukowymi.
  wallX(0.5, 23.5, 8.5, 8.9);
  archOpening(2.5, 3.7, 8.5, 8.9, 2.1, true);
  archOpening(10, 11.2, 8.5, 8.9, 2.1, true);
  archOpening(19, 20.2, 8.5, 8.9, 2.1, true); // do magazynu

  // --- Korytarz (z 8,9–10,9) pod sklepieniem.
  vaultX(0.5, 23.5, 8.9, 10.9, 2.2, 0.75);

  // --- Cele (x 0,5–14, z 11–13,5): ściany działowe, strop płaski, front z krat.
  box(0.5, 2.6, 11, 14.4, TOP, 13.5, "brick");
  for (const x of [3.85, 7.2, 10.55]) wallZ(11, 13.5, x, x + 0.25, 2.6);
  wallZ(10.9, 13.5, 14, 14.4);
  box(0.5, 2.2, 10.9, 14, 2.6, 11.1, "brick"); // nadproże nad kratami
  for (let x = 0.62; x < 14; x += 0.15) {
    if (x > 4.9 && x < 5.75) continue; // otwarte drzwi celi nr 2
    if ([3.85, 7.2, 10.55].some((w) => x > w - 0.05 && x < w + 0.3)) continue;
    box(x, DUNGEON_FLOOR, 10.975, x + 0.025, 2.2, 11.0, "steel");
  }
  for (const y of [0.55, 1.4, 2.15]) box(0.5, y, 10.975, 14, y + 0.025, 11.0, "steel");
  empty(4.9, DUNGEON_FLOOR, 10.9, 5.75, 2.2, 11.05);
  // Skrzydło drzwi celi otwarte do korytarza (pręty w płaszczyźnie x = 4,9).
  for (let z = 10.1; z < 10.9; z += 0.15) box(4.875, DUNGEON_FLOOR + 0.05, z, 4.9, 2.15, z + 0.025, "steel");
  for (const y of [0.55, 1.4, 2.1]) box(4.875, y, 10.1, 4.9, y + 0.025, 10.9, "steel");
  // Prycze w celach (deski na murku).
  for (const x of [0.7, 4.1, 7.45, 10.8]) {
    box(x, DUNGEON_FLOOR, 12.6, x + 0.1, DUNGEON_FLOOR + 0.45, 13.4, "brick");
    box(x, DUNGEON_FLOOR + 0.45, 12.6, x + 1.8, DUNGEON_FLOOR + 0.5, 13.4, "wood", GRAIN.x);
    box(x + 1.7, DUNGEON_FLOOR, 12.6, x + 1.8, DUNGEON_FLOOR + 0.45, 13.4, "brick");
  }

  // --- Magazyn (x 14,4–23,5, z 0,5–8,5): strop z desek na belkach sosnowych 20 × 25 cm co 1,2 m, oparty na murach (bez nasypu: belka 8 m pod 75 cm ziemi miałaby σ ≈ 54 MPa > wytrzymałość sosny).
  for (let x = 15.2; x < 23.4; x += 1.2) box(x - 0.1, 2.6, 0.1, x + 0.1, 2.85, 8.9, "wood", GRAIN.z);
  box(14.4, 2.85, 0.5, 23.5, 2.95, 8.5, "wood", GRAIN.x);
  // Beczki (drewno, oś pionowa), skrzynie, regał, studnia.
  const barrel = (x: number, z: number, h = 0.9, r = 0.3): void => {
    for (let k = n(z - r); k <= n(z + r); k++)
      for (let i = n(x - r); i <= n(x + r); i++) {
        const dx = (i + 0.5) * CELL - x, dz = (k + 0.5) * CELL - z;
        const d = Math.hypot(dx, dz);
        if (d <= r) f.fillBox(i, n(DUNGEON_FLOOR), k, i + 1, n(DUNGEON_FLOOR + h), k + 1, "wood", GRAIN.y);
        if (d <= r - 0.05) clear(f, i, n(DUNGEON_FLOOR + 0.05), k, i + 1, n(DUNGEON_FLOOR + h - 0.05), k + 1); // pusta w środku
      }
  };
  for (const [x, z] of [[22.8, 0.95], [22.15, 0.95], [22.8, 1.6], [16, 7.9], [16.65, 7.9]] as const) barrel(x, z);
  const crate = (x: number, z: number, s: number, y = DUNGEON_FLOOR): void => {
    box(x, y, z, x + s, y + s, z + s, "wood", GRAIN.x);
    empty(x + 0.025, y + 0.025, z + 0.025, x + s - 0.025, y + s - 0.025, z + s - 0.025);
  };
  crate(15, 0.7, 0.6); crate(15.65, 0.7, 0.6); crate(15.3, 0.7, 0.5, DUNGEON_FLOOR + 0.6); crate(21.4, 7.6, 0.7);
  for (const y of [0.4, 1.1, 1.8]) box(23.0, DUNGEON_FLOOR + y, 2.6, 23.5, DUNGEON_FLOOR + y + 0.05, 6.4, "wood", GRAIN.z); // półki regału
  for (const z of [2.6, 4.45, 6.3]) box(23.0, DUNGEON_FLOOR, z, 23.5, DUNGEON_FLOOR + 2.0, z + 0.1, "wood", GRAIN.y);
  // Studnia: pierścień z cegły (zewn. 0,8 m, wewn. 0,55 m), 0,8 m nad posadzką, w środku ciemna głębia (pusta aż do gruntu).
  for (let k = n(4.5 - 0.8); k <= n(4.5 + 0.8); k++)
    for (let i = n(19 - 0.8); i <= n(19 + 0.8); i++) {
      const d = Math.hypot((i + 0.5) * CELL - 19, (k + 0.5) * CELL - 4.5);
      if (d <= 0.8 && d > 0.55) f.fillBox(i, n(DUNGEON_FLOOR), k, i + 1, n(DUNGEON_FLOOR + 0.8), k + 1, "brick");
      if (d <= 0.55) clear(f, i, 1, k, i + 1, n(DUNGEON_FLOOR), k + 1);
    }

  // --- Klatka schodowa (x 14,4–23,5, z 10,9–13,5): strop płaski, sześć stopni na podest 0,9 m i drzwi zabite deskami we wschodnim murze
  // (tędy wchodzą zombie). Podest pod stropem 3,3 m ma 2 m prześwitu.
  box(14.4, 3.3, 10.9, 23.5, TOP, 13.5, "brick");
  const steps = 6, rise = 0.15, run = 0.3;
  for (let s = 0; s < steps; s++) {
    const x0 = 19.6 + s * run;
    box(x0, DUNGEON_FLOOR, 11.4, s === steps - 1 ? 23.5 : x0 + run, DUNGEON_FLOOR + (s + 1) * rise, 13.5, "brick");
  }
  const land = DUNGEON_FLOOR + steps * rise;
  empty(23.5, land, 11.9, 23.9, land + 2.0, 13.0); // otwór drzwi w murze obwodowym
  for (let y = land + 0.05; y < land + 1.95; y += 0.32) box(23.55, y, 11.85, 23.6, y + 0.22, 13.05, "wood", GRAIN.z); // deski na krzyż
  box(23.6, land, 11.9, 23.9, land + 2.0, 13.0, "soil"); // za drzwiami zasypany korytarz

  // --- Światła: pochodnie na ścianach (uchwyt w murze), lampy na prętach ze sklepień i belek.
  const ty = DUNGEON_FLOOR + 1.55;
  for (const x of [2, 7.5, 12.5]) torch(x, ty, 0.5, 0, 1);
  for (const x of [4.5, 13.2]) torch(x, ty, 8.5, 0, -1);
  torch(0.5, ty, 6.5, 1, 0);
  for (const x of [8.5, 16.5, 21.5]) torch(x, ty, 8.9, 0, 1);
  torch(23.5, ty, 7.3, -1, 0);
  torch(14.4, ty, 12.6, 1, 0);
  lamp(4.5, 2.45, 3.3, 0.9);
  lamp(10.5, 6.55, 3.3, 0.9);
  lamp(19.6, 4.5, 2.85, 0.8);
  lamp(6.2, 9.9, 2.95, 0.6);
  return f;
}
