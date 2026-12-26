import { DensityField, GRAIN } from "./field";
import { buildBrickWall } from "./builders";
import { roundCylinder, roundTree, type RoundPut } from "./shapes";
import { buildVehicle, type Paint } from "./vehicle";
import { buildModel, modelSize } from "./models";
import {
  PRESETS, buildFrameWall, buildSandbags, clear, emptier, filler,
  type Fill, type Preset,
} from "./presets";

/**
 * Katalog edytora: presety ułożone w kategorie (Drzwi, Okna, Ściany, Konstrukcje, Ogrodzenia, Miasto, Pojazdy) i rodziny z wariantami
 * (np. Drzwi → drewniane → z framugą / samo skrzydło). Tak jak stoiska, to tylko ułożenie materiałów z `data/materials.json`: pocisk, wybuch
 * i nośność liczy ten sam kod co dla każdej innej ściany. Wymiary w komórkach (CELL = 2,5 cm). Elementy `linear` mają długość z parametru.
 */

type Grain = 0 | 1 | 2 | 3 | 4;

const rounder = (f: DensityField, ix: number, iy: number, iz: number): RoundPut => (i, j, k, v, mat, grain) => f.roundNode(ix + i, iy + j, iz + k, v, mat, grain);
/** Walec (oś pionowa) o środku w (cx, cz) i promieniu r komórek, od y0 do y1; `mat` = null wycina. */
export function fillCyl(f: DensityField, ix: number, iy: number, iz: number, cx: number, cz: number, r: number, y0: number, y1: number, mat: string | null, grain: Grain = 0): void {
  roundCylinder(rounder(f, ix, iy, iz), cx, cz, r, 0, y0, y1, mat, grain);
}

// ---------------- drzwi ----------------

export const DOOR_LEAF = { w: 36, h: 80 } as const;
const DOOR_FRAME_D = 4;
type DoorKind = "wood" | "steel" | "cardboard";

/**
 * Drzwi 90 × 200 cm: skrzydło (drewno: deski pionowe 5 cm; stal: dwie blachy z wełną; karton: dwie okładziny z żebrami) na trzech zawiasach
 * (pręty stali w szczelinie 1 komórki) i z ryglem po prawej. Z framugą: ościeżnica stoi sama (drewno/sklejka/stal), więc drzwi można postawić
 * na terenie albo w otworze; bez framugi: samo skrzydło ze sztyftami zawiasów i rygla wchodzącymi w ścianę (wstaw w otwór 90 × 200 cm).
 */
export function buildDoor(kind: DoorKind, framed: boolean) {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    const fill = filler(f, ix, iy, iz);
    const J = kind === "steel" ? 2 : 3; // szerokość ościeżnicy
    const T = kind === "wood" ? 2 : kind === "steel" ? 4 : 3; // grubość skrzydła
    const k0 = framed ? Math.floor((DOOR_FRAME_D - T) / 2) : 0;
    const { w: LW, h: LH } = DOOR_LEAF;
    const x0 = framed ? J + 1 : 2;
    if (kind === "wood") fill(x0, 0, k0, x0 + LW, LH, k0 + T, "wood", GRAIN.y);
    else if (kind === "steel") {
      fill(x0, 0, k0, x0 + LW, LH, k0 + 1, "sheet_steel");
      fill(x0, 0, k0 + T - 1, x0 + LW, LH, k0 + T, "sheet_steel");
      fill(x0, 0, k0 + 1, x0 + LW, LH, k0 + T - 1, "insulation");
    } else {
      fill(x0, 0, k0, x0 + LW, LH, k0 + 1, "cardboard");
      fill(x0, 0, k0 + 2, x0 + LW, LH, k0 + 3, "cardboard");
      for (let x = x0; x < x0 + LW; x += 6) fill(x, 0, k0 + 1, x + 1, LH, k0 + 2, "cardboard"); // żebra komórkowe
      fill(x0 + LW - 1, 0, k0 + 1, x0 + LW, LH, k0 + 2, "cardboard");
    }
    const left = framed ? J : 0, right = x0 + LW;
    for (const y of [8, 38, 66]) fill(left, y, k0, x0, y + 3, k0 + T, "steel"); // zawiasy
    fill(right, 36, k0, right + (framed ? 1 : 2), 38, k0 + T, "steel"); // rygiel
    if (framed) {
      const mat = kind === "steel" ? "steel" : kind === "wood" ? "wood" : "plywood";
      const g = (a: Grain): Grain => (mat === "plywood" ? GRAIN.cross : a);
      const W = 2 * J + LW + 2;
      fill(0, 0, 0, J, LH + 1 + J, DOOR_FRAME_D, mat, g(GRAIN.y));
      fill(W - J, 0, 0, W, LH + 1 + J, DOOR_FRAME_D, mat, g(GRAIN.y));
      fill(J, LH + 1, 0, W - J, LH + 1 + J, DOOR_FRAME_D, mat, g(GRAIN.x));
    }
  };
}

// ---------------- okna ----------------

/**
 * Okno 60 × 90 cm: jedna albo dwie szyby (komórka przerwy powietrznej), rama drewniana albo z PVC (pierścień 5 cm) lub same szyby (zestaw
 * szyb zespolonych: listwa dystansowa z PVC wokół przerwy).
 */
export function buildWindowUnit(panes: 1 | 2, frame: "wood" | "pvc", framed: boolean) {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    const fill = filler(f, ix, iy, iz);
    const W = 24, H = 36, D = 4;
    const ring = framed ? 2 : 0;
    if (framed) {
      const g = frame === "wood";
      fill(0, 0, 0, W, 2, D, frame, g ? GRAIN.x : 0);
      fill(0, H - 2, 0, W, H, D, frame, g ? GRAIN.x : 0);
      fill(0, 2, 0, 2, H - 2, D, frame, g ? GRAIN.y : 0);
      fill(W - 2, 2, 0, W, H - 2, D, frame, g ? GRAIN.y : 0);
    }
    const pane = (k: number): void => f.fillPane(ix + ring, iy + ring, iz + k, ix + W - ring, iy + H - ring, iz + k + 1, "glass");
    if (panes === 1) pane(1);
    else {
      pane(1);
      pane(3);
      if (!framed) fill(0, 0, 2, W, H, 3, "pvc"), clear(f, ix + 1, iy + 1, iz + 2, ix + W - 1, iy + H - 1, iz + 3); // listwa dystansowa
    }
  };
}

// ---------------- belki ----------------

/**
 * Belka na dwóch słupach: długość L (komórki), przekrój 20 × 20 cm. Zbrojona: dwa pręty stali przy spodzie (strona rozciągana) i pręty pionowe w słupach.
 */
function buildBeamOnPosts(mat: "concrete" | "wood" | "steel", rebarOn: boolean) {
  return (f: DensityField, ix: number, iy: number, iz: number, L = 96): void => {
    const fill = filler(f, ix, iy, iz);
    const P = 10, PH = 60, B = 8; // słup 25 × 20 cm, 1,5 m; belka 20 × 20 cm
    const grain = mat === "wood" ? GRAIN.x : 0;
    fill(0, 0, 0, P, PH, B, mat, mat === "wood" ? GRAIN.y : 0);
    fill(L - P, 0, 0, L, PH, B, mat, mat === "wood" ? GRAIN.y : 0);
    if (mat === "steel") {
      // dwuteownik: środnik 2 komórki, półki 1 komórka
      fill(0, PH, 3, L, PH + B, 5, "steel");
      fill(0, PH, 0, L, PH + 1, B, "steel");
      fill(0, PH + B - 1, 0, L, PH + B, B, "steel");
      return;
    }
    fill(0, PH, 0, L, PH + B, B, mat, grain);
    if (rebarOn) {
      for (const z of [1, 6]) fill(1, PH + 1, z, L - 1, PH + 2, z + 1, "steel");
      for (const x of [3, L - 4]) for (const z of [2, 5]) fill(x, 1, z, x + 1, PH + 3, z + 1, "steel");
    }
  };
}

// ---------------- ogrodzenia ----------------

/** Płot drewniany: słupki 10 × 10 cm co 1,6 m, dwie poprzeczki i sztachety 10 × 2,5 cm co 15 cm (słoje pionowe). Wysokość 1,2 m. */
export function buildWoodFence(f: DensityField, ix: number, iy: number, iz: number, L = 128): void {
  const fill = filler(f, ix, iy, iz);
  const H = 48;
  const posts: number[] = [];
  for (let x = 0; x + 4 <= L; x += 64) posts.push(x);
  if (posts[posts.length - 1] !== L - 4) posts.push(L - 4);
  for (const x of posts) fill(x, 0, 0, x + 4, H + 4, 4, "wood", GRAIN.y);
  for (const y of [10, 32]) fill(0, y, 4, L, y + 3, 6, "wood", GRAIN.x);
  for (let x = 0; x + 4 <= L; x += 6) fill(x, 0, 6, x + 4, H, 7, "wood", GRAIN.y);
}
/** Płot metalowy: słupki stalowe 5 × 5 cm co 2 m, dwie poprzeczki i pręty pionowe co 10 cm. Wysokość 1,2 m. */
export function buildMetalFence(f: DensityField, ix: number, iy: number, iz: number, L = 128): void {
  const fill = filler(f, ix, iy, iz);
  const H = 48;
  const posts: number[] = [];
  for (let x = 0; x + 2 <= L; x += 80) posts.push(x);
  if (posts[posts.length - 1] !== L - 2) posts.push(L - 2);
  for (const x of posts) fill(x, 0, 0, x + 2, H + 2, 2, "steel");
  for (const y of [6, 38]) fill(0, y, 0, L, y + 2, 1, "steel");
  for (let x = 3; x + 1 <= L; x += 4) fill(x, 0, 0, x + 1, H, 1, "steel");
}
/** Płot murowany: mur z cegły (25 cm) z betonowym wieńcem na górze, 1,2 m. */
export function buildBrickFence(f: DensityField, ix: number, iy: number, iz: number, L = 128): void {
  buildBrickWall(f, ix, iy, iz, L, 46, 10, false, false);
  filler(f, ix, iy, iz)(0, 46, 0, L, 48, 10, "concrete");
}

// ---------------- blachy ----------------

/**
 * Blacha 1 × 1,2 m stojąca pionowo na terenie, o grubości `mm` (1–20 mm, cieńsza niż komórka 2,5 cm): jedna warstwa węzłów o gęstości z `sheetNodeDensity`
 * (`DensityField.fillSheet`), więc masa, przekrój, penetracja i ogień liczą prawdziwą grubość tym samym kodem co każdy inny element.
 */
export function buildSheet(mm: number, mat: string) {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    f.fillSheet(ix, iy, iz + 1, ix + 40, iy + 48, iz + 2, mm / 1000, mat);
  };
}

// ---------------- miasto ----------------

/** Skrzynka na listy: słupek drewniany 10 × 10 cm i blaszana skrzynka (ścianki 5 mm zastępczo 2 komórki) na wysokości 1 m. */
export function buildMailbox(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(8, 0, 4, 12, 40, 8, "wood", GRAIN.y);
  fill(0, 40, 0, 20, 52, 14, "sheet_steel_red");
  clear(f, ix + 2, iy + 42, iz + 2, ix + 18, iy + 50, iz + 14); // wnętrze, otwarte z przodu (z = 14)
  fill(0, 52, 3, 20, 53, 11, "sheet_steel_red"); // uniesiona klapka dachu
}
/** Kosz uliczny: walec z blachy (średnica 45 cm, wysokość 85 cm), ścianka 5 mm zastępczo 2 komórki, wnętrze puste. */
export function buildTrashBin(f: DensityField, ix: number, iy: number, iz: number): void {
  fillCyl(f, ix, iy, iz, 9, 9, 9, 0, 34, "sheet_steel");
  fillCyl(f, ix, iy, iz, 9, 9, 7, 2, 34, null);
}
/** Drzewo liściaste (`roundTree`): pień z drewna i korona z kęp liści. */
export function buildTree(f: DensityField, ix: number, iy: number, iz: number): void {
  roundTree(rounder(f, ix, iy, iz), 44, 44, f.cell);
}

/** Mały dom (5,2 × 4 m, ściany 20 cm: cegła z tynkiem albo bale), dach dwuspadowy z dachówki na deskowaniu, drzwi i trzy okna. Frontem do +z. */
export const HOUSE = { w: 216, h: 150, d: 172, x0: 4, z0: 6, W: 208, D: 160, Hw: 100, F: 4 } as const;
export function buildHouse(kind: "brick" | "log") {
  return (f: DensityField, ix: number, iy: number, iz: number): void => {
    const { x0, z0, W, D, Hw, F } = HOUSE;
    const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz);
    fill(x0, 0, z0, x0 + W, F, z0 + D, "concrete"); // płyta fundamentowa 10 cm
    const eave = F + Hw;
    if (kind === "brick") {
      buildBrickWall(f, ix + x0, iy + F, iz + z0, W, Hw, 8, false, true);
      buildBrickWall(f, ix + x0, iy + F, iz + z0 + D - 8, W, Hw, 8, false, true);
      buildBrickWall(f, ix + x0, iy + F, iz + z0 + 8, D - 16, Hw, 8, true, true);
      buildBrickWall(f, ix + x0 + W - 8, iy + F, iz + z0 + 8, D - 16, Hw, 8, true, true);
    } else {
      fill(x0, F, z0, x0 + W, eave, z0 + 8, "wood", GRAIN.x);
      fill(x0, F, z0 + D - 8, x0 + W, eave, z0 + D, "wood", GRAIN.x);
      fill(x0, F, z0 + 8, x0 + 8, eave, z0 + D - 8, "wood", GRAIN.z);
      fill(x0 + W - 8, F, z0 + 8, x0 + W, eave, z0 + D - 8, "wood", GRAIN.z);
    }
    // Dach dwuspadowy (kalenica wzdłuż x, nachylenie ok. 27°): deskowanie 3 komórki + dachówka 2 komórki; szczyty z materiału ścian.
    const half = D / 2 + 6, zc = z0 + D / 2;
    for (let k = z0 - 6; k < z0 + D + 6; k++) {
      const t = Math.round(0.5 * (half - Math.abs(k + 0.5 - zc)));
      const top = eave + t;
      fill(x0 - 4, top - 5, k, x0 + W + 4, top - 2, k + 1, "wood", GRAIN.x);
      fill(x0 - 4, top - 2, k, x0 + W + 4, top, k + 1, "roof_tile");
      if (k >= z0 && k < z0 + D) {
        const gable = (xa: number): void => {
          if (kind === "brick") fill(xa, eave, k, xa + 8, top - 5, k + 1, "brick");
          else fill(xa, eave, k, xa + 8, top - 5, k + 1, "wood", GRAIN.z);
        };
        gable(x0);
        gable(x0 + W - 8);
      }
    }
    // Otwory: drzwi (44 × 84 z ościeżnicą) pośrodku frontu i okna po bokach, w tylnej ścianie okno.
    const fz = z0 + D - 8;
    const door = buildDoor("wood", true);
    const xd = x0 + W / 2 - 22;
    empty(xd, F, fz, xd + 44, F + 84, fz + 8);
    door(f, ix + xd, iy + F, iz + fz + 2);
    const win = buildWindowUnit(2, kind === "brick" ? "pvc" : "wood", true);
    for (const xw of [x0 + 24, x0 + W - 48]) {
      empty(xw, F + 40, fz, xw + 24, F + 76, fz + 8);
      win(f, ix + xw, iy + F + 40, iz + fz + 2);
    }
    const xb = x0 + W / 2 - 12;
    empty(xb, F + 40, z0, xb + 24, F + 76, z0 + 8);
    win(f, ix + xb, iy + F + 40, iz + z0 + 2);
  };
}

// ---------------- katalog ----------------

const lin = (min: number, def: number, max: number) => ({ min, def, max });

const fam = (category: string, family: string, variants: Array<[string, Omit<Preset, "category" | "family" | "variant" | "title">]>, titlePrefix = family): Preset[] =>
  variants.map(([variant, p]) => ({ ...p, category, family, variant, title: `${titlePrefix}, ${variant}` }));

const DOOR_DETAIL = (what: string) => `drzwi ${what} 90 × 200 cm na zawiasach i ryglu`;
const CAR_DETAIL = "hatchback 3,8 × 1,6 m: karoseria z blachy 1 mm, szyby, silnik, osie, koła";
const buildCar = (paint: Paint) => (f: DensityField, ix: number, iy: number, iz: number): void =>
  buildVehicle((i, j, k, v, mat, grain) => f.setNode(ix + i, iy + j, iz + k, v, mat, grain), paint);
const old = (id: string): Preset => PRESETS.find((p) => p.id === id)!;

export const CATALOG: Preset[] = [
  ...fam("Drzwi", "Drzwi drewniane", [
    ["z framugą", { id: "door_wood_framed", detail: DOOR_DETAIL("drewniane (deski 5 cm)") + " w drewnianej ościeżnicy", build: buildDoor("wood", true), box: [48, 90, 8] }],
    ["samo skrzydło", { id: "door_wood", detail: DOOR_DETAIL("drewniane") + ", sztyfty wchodzą w ścianę po obu stronach otworu", build: buildDoor("wood", false), box: [48, 90, 8] }],
  ]),
  ...fam("Drzwi", "Drzwi stalowe", [
    ["z framugą", { id: "door_steel_framed", detail: DOOR_DETAIL("stalowe (dwie blachy z wełną)") + " w stalowej ościeżnicy", build: buildDoor("steel", true), box: [48, 90, 8] }],
    ["samo skrzydło", { id: "door_steel", detail: DOOR_DETAIL("stalowe") + ", sztyfty wchodzą w ścianę", build: buildDoor("steel", false), box: [48, 90, 8] }],
  ]),
  ...fam("Drzwi", "Drzwi kartonowe", [
    ["z framugą", { id: "door_card_framed", detail: DOOR_DETAIL("z kartonu (okładziny i żebra)") + " w ościeżnicy ze sklejki", build: buildDoor("cardboard", true), box: [48, 90, 8] }],
    ["samo skrzydło", { id: "door_card", detail: DOOR_DETAIL("kartonowe") + ", sztyfty wchodzą w ścianę", build: buildDoor("cardboard", false), box: [48, 90, 8] }],
  ]),
  { ...old("steel_door"), category: "Drzwi", family: "Zestawy w ścianie", variant: "stalowe w betonie", title: "DRZWI STALOWE w betonie" },

  ...fam("Okna", "Okno z dwiema szybami", [
    ["rama drewniana", { id: "win2_wood", detail: "dwie szyby z przerwą, rama drewniana 60 × 90 cm", build: buildWindowUnit(2, "wood", true), box: [30, 42, 8] }],
    ["rama PVC", { id: "win2_pvc", detail: "dwie szyby z przerwą, rama PVC 60 × 90 cm", build: buildWindowUnit(2, "pvc", true), box: [30, 42, 8] }],
    ["bez ramy", { id: "win2_bare", detail: "zespolone szyby z listwą dystansową, bez ramy (wstaw w otwór)", build: buildWindowUnit(2, "pvc", false), box: [30, 42, 8] }],
  ]),
  ...fam("Okna", "Okno z pojedynczą szybą", [
    ["rama drewniana", { id: "win1_wood", detail: "jedna szyba, rama drewniana 60 × 90 cm", build: buildWindowUnit(1, "wood", true), box: [30, 42, 8] }],
    ["rama PVC", { id: "win1_pvc", detail: "jedna szyba, rama PVC 60 × 90 cm", build: buildWindowUnit(1, "pvc", true), box: [30, 42, 8] }],
    ["bez ramy", { id: "win1_bare", detail: "sama szyba (wstaw w otwór)", build: buildWindowUnit(1, "wood", false), box: [30, 42, 8] }],
  ]),
  { ...old("window"), category: "Okna", family: "Zestawy w ścianie", variant: "okna w betonie", title: "OKNA w betonowej ścianie" },
  { ...old("armor_glass"), category: "Okna", family: "Zestawy w ścianie", variant: "szyby pancerne", title: "SZYBY PANCERNE (3 typy)" },

  { id: "frame_wall_l", category: "Ściany", family: "Ściana szkieletowa", variant: "długa", title: "ŚCIANA SZKIELETOWA", detail: "deski, OSB, słupki z wełną, płyty g-k; ustaw dwoma kliknięciami (długość z odległości)", build: (f: DensityField, ix: number, iy: number, iz: number, L = 72) => buildFrameWall(f, ix, iy, iz, L), linear: lin(16, 72, 800), box: [72, 100, 12] },
  { id: "sandbags_l", category: "Ściany", family: "Worki z piaskiem", variant: "długi mur", title: "WORKI Z PIASKIEM", detail: "mur z worków 40 × 20 × 20 cm; dwa kliknięcia", build: (f: DensityField, ix: number, iy: number, iz: number, L = 72) => buildSandbags(f, ix, iy, iz, L), linear: lin(24, 72, 800), box: [72, 56, 20] },
  { ...old("lintel"), category: "Ściany", family: "Mur z nadprożem", variant: "z otworami", title: "MUR Z NADPROŻEM" },

  { id: "beam_rc", category: "Konstrukcje", family: "Belka na słupach", variant: "żelbetowa", title: "BELKA ŻELBETOWA", detail: "beton z prętami stali przy spodzie, słupy zbrojone; dwa kliknięcia = długość", build: buildBeamOnPosts("concrete", true), linear: lin(40, 96, 600), box: [96, 76, 16] },
  { id: "beam_concrete", category: "Konstrukcje", family: "Belka na słupach", variant: "betonowa", title: "BELKA BETONOWA", detail: "sam beton bez zbrojenia; dwa kliknięcia = długość", build: buildBeamOnPosts("concrete", false), linear: lin(40, 96, 600), box: [96, 76, 16] },
  { id: "beam_wood", category: "Konstrukcje", family: "Belka na słupach", variant: "drewniana", title: "BELKA DREWNIANA", detail: "drewno ze słojami wzdłuż belki; dwa kliknięcia = długość", build: buildBeamOnPosts("wood", false), linear: lin(40, 96, 600), box: [96, 76, 16] },
  { id: "beam_steel", category: "Konstrukcje", family: "Belka na słupach", variant: "stalowa (dwuteownik)", title: "BELKA STALOWA", detail: "dwuteownik na stalowych słupach; dwa kliknięcia = długość", build: buildBeamOnPosts("steel", false), linear: lin(40, 96, 600), box: [96, 76, 16] },
  { ...old("rc_beam"), category: "Konstrukcje", family: "Wsporniki (stoisko)", variant: "zwykły i zbrojony", title: "WSPORNIKI: zwykły i zbrojony" },
  { ...old("slab"), category: "Konstrukcje", family: "Strop", variant: "żelbetowy na ścianach", title: "STROP ŻELBETOWY" },
  { ...old("chimney"), category: "Konstrukcje", family: "Komin", variant: "z paleniskiem", title: "KOMIN" },

  { id: "fence_wood", category: "Ogrodzenia", family: "Płot", variant: "drewniany", title: "PŁOT DREWNIANY", detail: "słupki, poprzeczki i sztachety; dwa kliknięcia = długość", build: buildWoodFence, linear: lin(8, 128, 800), box: [128, 56, 10] },
  { id: "fence_metal", category: "Ogrodzenia", family: "Płot", variant: "metalowy", title: "PŁOT METALOWY", detail: "słupki i pręty ze stali; dwa kliknięcia = długość", build: buildMetalFence, linear: lin(8, 128, 800), box: [128, 56, 6] },
  { id: "fence_brick", category: "Ogrodzenia", family: "Płot", variant: "murowany", title: "PŁOT MUROWANY", detail: "mur z cegły z betonowym wieńcem; dwa kliknięcia = długość", build: buildBrickFence, linear: lin(10, 128, 800), box: [128, 56, 14] },

  { id: "sheet_steel_1", category: "Blachy", family: "Blacha stalowa", variant: "1 mm", title: "BLACHA STALOWA 1 mm", detail: "pionowa blacha 1 × 1,2 m ze stali, grubość 1 mm (cieńsza niż komórka siatki)", build: buildSheet(1, "steel"), box: [40, 48, 3] },
  { id: "sheet_steel_2", category: "Blachy", family: "Blacha stalowa", variant: "2 mm", title: "BLACHA STALOWA 2 mm", detail: "pionowa blacha 1 × 1,2 m ze stali, grubość 2 mm (cieńsza niż komórka siatki)", build: buildSheet(2, "steel"), box: [40, 48, 3] },
  { id: "sheet_steel_5", category: "Blachy", family: "Blacha stalowa", variant: "5 mm", title: "BLACHA STALOWA 5 mm", detail: "pionowa blacha 1 × 1,2 m ze stali, grubość 5 mm (cieńsza niż komórka siatki)", build: buildSheet(5, "steel"), box: [40, 48, 3] },
  { id: "sheet_steel_10", category: "Blachy", family: "Blacha stalowa", variant: "10 mm", title: "BLACHA STALOWA 10 mm", detail: "pionowa blacha 1 × 1,2 m ze stali, grubość 10 mm (cieńsza niż komórka siatki)", build: buildSheet(10, "steel"), box: [40, 48, 3] },
  { id: "sheet_steel_20", category: "Blachy", family: "Blacha stalowa", variant: "20 mm", title: "BLACHA STALOWA 20 mm", detail: "pionowa blacha 1 × 1,2 m ze stali, grubość 20 mm (cieńsza niż komórka siatki)", build: buildSheet(20, "steel"), box: [40, 48, 3] },

  { id: "jersey_barrier", category: "Miasto", family: "Bariera drogowa", variant: "z modelu 3D", title: "BARIERA BETONOWA", detail: "1,6 × 1,1 m, ok. 1 t betonu", build: buildModel("barrier"), box: modelSize("barrier") },
  { id: "steel_barrel", category: "Wyposażenie", family: "Beczka", variant: "stalowa", title: "BECZKA STALOWA", detail: "pusta beczka 200 l z blachy", build: buildModel("steel_barrel"), box: modelSize("steel_barrel") },
  { id: "wine_barrel", category: "Wyposażenie", family: "Beczka", variant: "dębowa na wino", title: "BECZKA NA WINO", detail: "klepki ze słojami w pionie", build: buildModel("wine_barrel"), box: modelSize("wine_barrel") },
  { id: "wood_crate", category: "Wyposażenie", family: "Skrzynia", variant: "drewniana", title: "SKRZYNIA DREWNIANA", detail: "skrzynia z desek z wiekiem", build: buildModel("wood_crate"), box: modelSize("wood_crate") },
  { id: "military_crate", category: "Wyposażenie", family: "Skrzynia", variant: "wojskowa", title: "SKRZYNIA WOJSKOWA", detail: "1,25 m, z desek", build: buildModel("military_crate"), box: modelSize("military_crate") },
  { id: "shelves", category: "Wyposażenie", family: "Regał", variant: "stalowy wysoki", title: "REGAŁ STALOWY", detail: "2,2 m, blacha", build: buildModel("shelves"), box: modelSize("shelves") },
  { id: "rack", category: "Wyposażenie", family: "Regał", variant: "zużyty", title: "REGAŁ ZUŻYTY", detail: "1,95 m, blacha", build: buildModel("rack"), box: modelSize("rack") },
  { id: "picnic_table", category: "Wyposażenie", family: "Stół", variant: "piknikowy", title: "STÓŁ PIKNIKOWY", detail: "z ławkami, deski i kantówki", build: buildModel("picnic_table"), box: modelSize("picnic_table") },
  { id: "low_table", category: "Wyposażenie", family: "Stół", variant: "niski", title: "STÓŁ NISKI", detail: "1,8 m, drewno", build: buildModel("low_table"), box: modelSize("low_table") },
  { id: "propane", category: "Wyposażenie", family: "Butla z gazem", variant: "mała", title: "BUTLA Z GAZEM", detail: "pusta butla z blachy, nie wybucha", build: buildModel("propane"), box: modelSize("propane") },
  { id: "generator", category: "Wyposażenie", family: "Agregat", variant: "przenośny", title: "AGREGAT PRĄDOTWÓRCZY", detail: "obudowa z blachy na ramie", build: buildModel("generator"), box: modelSize("generator") },
  { id: "statue", category: "Wyposażenie", family: "Figura", variant: "gotycka", title: "FIGURA GOTYCKA", detail: "ok. 0,5 t, odlew z betonu", build: buildModel("statue"), box: modelSize("statue") },
  { id: "castle_door", category: "Wyposażenie", family: "Brama", variant: "drewniana dwuskrzydłowa", title: "DRZWI ZAMKOWE", detail: "1,5 × 2,2 m, grube deski", build: buildModel("castle_door"), box: modelSize("castle_door") },
  { id: "iron_gate", category: "Wyposażenie", family: "Brama", variant: "żelazna", title: "BRAMA ŻELAZNA", detail: "2,4 × 2,4 m, pręty stalowe", build: buildModel("iron_gate"), box: modelSize("iron_gate") },
  { id: "trash_can", category: "Wyposażenie", family: "Kosz", variant: "na śmieci", title: "KOSZ NA ŚMIECI", detail: "ocynkowany, z blachy", build: buildModel("trash_can"), box: modelSize("trash_can") },
  { id: "utility_box", category: "Wyposażenie", family: "Skrzynka", variant: "uliczna", title: "SKRZYNKA ULICZNA", detail: "rozdzielnica z blachy", build: buildModel("utility_box"), box: modelSize("utility_box") },
  { id: "hydrant", category: "Wyposażenie", family: "Hydrant", variant: "uliczny", title: "HYDRANT", detail: "żeliwo liczone jak stal", build: buildModel("hydrant"), box: modelSize("hydrant") },
  { id: "wood_bench", category: "Wyposażenie", family: "Ławka", variant: "malowana", title: "ŁAWKA MALOWANA", detail: "1,2 m, drewno", build: buildModel("wood_bench"), box: modelSize("wood_bench") },
  { id: "sofa", category: "Wyposażenie", family: "Sofa", variant: "z drewnianą ramą", title: "SOFA", detail: "1,8 m, drewno i tkanina", build: buildModel("sofa"), box: modelSize("sofa") },
  { id: "chair", category: "Wyposażenie", family: "Krzesło", variant: "malowane", title: "KRZESŁO", detail: "drewno", build: buildModel("chair"), box: modelSize("chair") },
  { id: "cabinet", category: "Wyposażenie", family: "Szafka", variant: "z modelu 3D", title: "SZAFKA DREWNIANA", detail: "z drzwiczkami i czterema szufladami, słoje wzdłuż desek", build: buildModel("cabinet"), box: modelSize("cabinet") },
  { id: "mailbox", category: "Miasto", family: "Skrzynka na listy", variant: "na słupku", title: "SKRZYNKA NA LISTY", detail: "blaszana skrzynka na drewnianym słupku", build: buildMailbox, box: [24, 60, 18] },
  { id: "bin", category: "Miasto", family: "Kosz uliczny", variant: "blaszany", title: "KOSZ ULICZNY", detail: "walec z blachy, średnica 45 cm", build: buildTrashBin, box: [24, 40, 24] },
  { id: "tree", category: "Miasto", family: "Drzewo", variant: "liściaste", title: "DRZEWO", detail: "pień z drewna i korona z liści, ~ 4,5 m", build: buildTree, box: [96, 175, 96] },
  { id: "house_brick", category: "Miasto", family: "Dom", variant: "ceglany z tynkiem", title: "DOM CEGLANY", detail: "5,2 × 4 m, ściany 20 cm z cegły z tynkiem, dach z dachówki, drzwi i trzy okna", build: buildHouse("brick"), box: [HOUSE.w, HOUSE.h, HOUSE.d] },
  { id: "house_log", category: "Miasto", family: "Dom", variant: "z bali", title: "DOM Z BALI", detail: "5,2 × 4 m, ściany z drewna 20 cm, dach z dachówki, drzwi i trzy okna", build: buildHouse("log"), box: [HOUSE.w, HOUSE.h, HOUSE.d] },

  ...fam("Pojazdy", "Samochód", [
    ["czerwony", { id: "car_red", detail: CAR_DETAIL, build: buildCar("sheet_steel_red"), box: [156, 62, 66] }],
    ["niebieski", { id: "car_blue", detail: CAR_DETAIL, build: buildCar("sheet_steel_blue"), box: [156, 62, 66] }],
    ["szary", { id: "car_gray", detail: CAR_DETAIL, build: buildCar("sheet_steel"), box: [156, 62, 66] }],
  ]),
  { id: "sports_car", category: "Pojazdy", family: "Samochód sportowy", variant: "z modelu 3D", title: "SAMOCHÓD SPORTOWY", detail: "2,3 × 4,3 m, ok. 1,2 t: karoseria z blachy, szyby, fotele, silnik, koła", build: buildModel("sports_car"), box: modelSize("sports_car") },
  { ...old("car"), category: "Pojazdy", family: "Karoseria (stoisko)", variant: "drzwi i silnik", title: "KAROSERIA: drzwi i silnik" },
]; 

export const CATEGORIES = [...new Set(CATALOG.map((p) => p.category!))];
export type { Fill };
