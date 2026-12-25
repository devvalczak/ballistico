import { bagDensity } from "./shapes";
import { DensityField, GRAIN } from "./field";
import { buildBrickWall } from "./builders";

/**
 * Presety materiałów złożonych: elementy budowlane zbudowane z warstw i części (okno, żelbet, drzwi, mur z nadprożem, ...). To NIE jest
 * osobna fizyka: preset to tylko ułożenie materiałów z `data/materials.json` w polu gęstości, a pocisk, wybuch, nośność i pęknięcia
 * liczy ten sam kod co dla każdej ściany (docs/MATERIALS.md „Presety”). Wymiary w komórkach (CELL = 2,5 cm), każdy preset mieści się
 * w `PRESET_W` × (do) `PRESET_H` komórek, a (ix, iy, iz) to jego narożnik (lewo, dół, przód).
 */
export const PRESET_W = 72;

export type Fill = (i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, mat: string, grain?: 0 | 1 | 2 | 3 | 4) => void;

/**
 * Opis presetu: nazwa, krótki opis i funkcja budująca. `category`/`family`/`variant` układają go w katalogu edytora (kategoria → rodzina →
 * wariant, np. Drzwi → Drzwi drewniane → z framugą). `linear`: długi element (belka, ściana, płot), który edytor stawia dwoma kliknięciami
 * (jak ścianę), a `build` dostaje wtedy długość w komórkach jako piąty argument. `box`: rozmiar pola roboczego (komórki), gdy większy niż domyślny.
 */
export interface Preset {
  id: string;
  title: string;
  detail: string;
  build: (f: DensityField, ix: number, iy: number, iz: number, length?: number) => void;
  category?: string;
  family?: string;
  variant?: string;
  linear?: { min: number; def: number; max: number };
  box?: [number, number, number];
}

export function clear(f: DensityField, i0: number, j0: number, k0: number, i1: number, j1: number, k1: number): void {
  for (let k = k0; k < k1; k++)
    for (let j = j0; j < j1; j++)
      for (let i = i0; i < i1; i++) {
        const q = f.idx(i, j, k);
        f.density[q] = 0;
        f.material[q] = 0;
        f.grain.set(q, 0);
      }
}

export function filler(f: DensityField, ix: number, iy: number, iz: number): Fill {
  return (i0, j0, k0, i1, j1, k1, mat, grain = 0) => f.fillBox(ix + i0, iy + j0, iz + k0, ix + i1, iy + j1, iz + k1, mat, grain);
}
/** Tafla jednowarstwowa o typowej grubości materiału (szyba 4 mm jako blacha cieńsza niż komórka). */
export function paner(f: DensityField, ix: number, iy: number, iz: number) {
  return (i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, mat: string): void => f.fillPane(ix + i0, iy + j0, iz + k0, ix + i1, iy + j1, iz + k1, mat);
}
export function emptier(f: DensityField, ix: number, iy: number, iz: number) {
  return (i0: number, j0: number, k0: number, i1: number, j1: number, k1: number) => clear(f, ix + i0, iy + j0, iz + k0, ix + i1, iy + j1, iz + k1);
}

/** 1. Okno: dwie szyby z przerwą powietrzną w ramie (lewe: drewno, prawe: PVC) osadzone w betonowej ścianie 10 cm. */
export function buildWindow(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz); const pane = paner(f, ix, iy, iz);
  fill(0, 0, 0, PRESET_W, 88, 4, "concrete");
  const opening = (x0: number, frame: string, grain: 0 | 1 | 2 | 3 | 4): void => {
    empty(x0, 28, 0, x0 + 24, 64, 4);
    // Rama: pierścień 2 komórek (5 cm) na całą grubość ściany, słoje drewna wzdłuż profilu.
    fill(x0, 28, 0, x0 + 24, 30, 4, frame, grain === 0 ? 0 : GRAIN.x);
    fill(x0, 62, 0, x0 + 24, 64, 4, frame, grain === 0 ? 0 : GRAIN.x);
    fill(x0, 30, 0, x0 + 2, 62, 4, frame, grain === 0 ? 0 : GRAIN.y);
    fill(x0 + 22, 30, 0, x0 + 24, 62, 4, frame, grain === 0 ? 0 : GRAIN.y);
    // Dwie szyby (1 komórka każda) z komórką przerwy między nimi.
    pane(x0 + 2, 30, 1, x0 + 22, 62, 2, "glass");
    pane(x0 + 2, 30, 3, x0 + 22, 62, 4, "glass");
  };
  opening(6, "wood", GRAIN.x);
  opening(42, "pvc", 0);
}

/** Pręty zbrojeniowe (stal, 1 komórka) w prostopadłościanie. */
function rebar(fill: Fill, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
  fill(x0, y0, z0, x1, y1, z1, "steel");
}

/**
 * 2. Belka zbrojona: betonowy słup i dwa jednakowe wsporniki z ciężarem na końcu (sześcian betonu 30 cm): lewy z samego betonu, prawy
 * zbrojony prętami stali na rozciąganej (górnej) stronie. Pęknięcie lewego przy trafieniu, prawy trzyma się na prętach.
 */
export function buildReinforcedBeam(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(30, 0, 0, 42, 60, 8, "concrete"); // słup 30 × 20 cm, 1,5 m
  fill(10, 56, 0, 30, 60, 8, "concrete"); // lewy wspornik 10 × 20 cm, 50 cm
  fill(42, 56, 0, 62, 60, 8, "concrete"); // prawy wspornik
  fill(10, 60, 0, 22, 72, 8, "concrete"); // ciężar 30 × 30 × 20 cm na końcu lewego
  fill(50, 60, 0, 62, 72, 8, "concrete"); // i prawego
  for (const z of [1, 6]) rebar(fill, 32, 58, z, 60, 59, z + 1); // dwa pręty tuż pod górną (rozciąganą) powierzchnią prawego, zakotwiczone w słupie
}

/**
 * 3. Ściana szkieletowa z izolacją (typ USA/Kanada): deski elewacyjne | płyta OSB (sklejka) | słupki 2x6 co 40 cm z wełną | dwie płyty g-k.
 */
export function buildFrameWall(f: DensityField, ix: number, iy: number, iz: number, length: number = PRESET_W, outsideAtBack = false): void {
  const fill0 = filler(f, ix, iy, iz);
  // outsideAtBack: elewacja od strony +z (ściana frontowa domu patrzy na ulicę); warstwy w odwrotnej kolejności.
  const fill: Fill = outsideAtBack ? (i0, j0, k0, i1, j1, k1, mat, grain) => fill0(i0, j0, 10 - k1, i1, j1, 10 - k0, mat, grain) : fill0;
  const W = length, H = 88;
  fill(0, 0, 0, W, H, 1, "wood", GRAIN.y); // elewacja: deski pionowe
  fill(0, 0, 1, W, H, 2, "plywood", GRAIN.cross); // OSB
  fill(0, 0, 2, W, H, 8, "insulation"); // wełna 15 cm
  fill(0, 0, 8, W, H, 9, "gypsum"); // podwójna płyta g-k: 2 × 12,5 mm = jedna komórka 2,5 cm (AF10; wcześniej dwie komórki = 5 cm)
  fill(0, 0, 2, W, 2, 8, "wood", GRAIN.x); // podwalina
  fill(0, H - 4, 2, W, H, 8, "wood", GRAIN.x); // podwójna oczepowa
  for (let x = 0; x < W - 2; x += 16) fill(x, 0, 2, x + 2, H, 8, "wood", GRAIN.y); // słupki 5 × 15 cm
  fill(W - 2, 0, 2, W, H, 8, "wood", GRAIN.y);
}

/** Warstwy szyby pancernej od strony strzelca (jedna komórka każda): szkło, poliwęglan, szkło, poliwęglan. */
export const ARMOR_GLASS_LAYERS = ["glass", "polycarbonate", "glass", "polycarbonate"] as const;
/**
 * Odstęp warstw pakietu w komórkach: między warstwami jest pusta warstwa węzłów (szczelina powietrzna ok. 2 cm), bo tafla cieńsza niż komórka
 * (blacha o gęstości węzła poniżej 1) sąsiadująca z pełnym węzłem zlewałaby się z nim w interpolacji, a nie miała własnej grubości.
 */
export const ARMOR_PITCH = 2;

/**
 * 4. Szyba pancerna: trzy okna w betonowej ścianie, od lewej: pojedyncza szyba, szyba klejona i pakiet szkło/poliwęglan (4 komórki, 10 cm).
 */
export function buildArmoredGlass(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz); const pane = paner(f, ix, iy, iz);
  fill(0, 0, 0, PRESET_W, 88, ARMOR_PITCH * ARMOR_GLASS_LAYERS.length, "concrete");
  const hole = (x0: number): void => empty(x0, 28, 0, x0 + 20, 68, ARMOR_PITCH * ARMOR_GLASS_LAYERS.length);
  hole(2); hole(26); hole(50);
  pane(2, 28, 3, 22, 68, 4, "glass");
  pane(26, 28, 3, 46, 68, 4, "laminated_glass");
  ARMOR_GLASS_LAYERS.forEach((m, k) => pane(50, 28, k * ARMOR_PITCH, 70, 68, k * ARMOR_PITCH + 1, m));
}

/**
 * 5. Drzwi stalowe: skrzydło z dwóch blach (1 mm, materiał zastępczy) i rdzenia z wełny, w stalowej ościeżnicy betonowej ściany. Skrzydło wisi na trzech
 * zawiasach (pręty stali przez szczelinę po lewej) i trzyma ryglem po prawej.
 */
export function buildSteelDoor(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz);
  fill(0, 0, 0, PRESET_W, 88, 4, "concrete");
  empty(16, 0, 0, 52, 80, 4);
  fill(16, 0, 0, 17, 80, 4, "steel"); fill(51, 0, 0, 52, 80, 4, "steel"); fill(16, 79, 0, 52, 80, 4, "steel"); // ościeżnica 2,5 cm
  // Skrzydło 32 × 78 komórek (80 × 195 cm) z 1 komórką szczeliny po bokach i u góry.
  fill(18, 0, 0, 50, 78, 1, "sheet_steel");
  fill(18, 0, 3, 50, 78, 4, "sheet_steel");
  fill(18, 0, 1, 50, 78, 3, "insulation");
  for (const y of [8, 38, 66]) fill(17, y, 1, 18, y + 3, 3, "steel"); // zawiasy
  fill(50, 36, 1, 51, 38, 3, "steel"); // ryglowanie
}

/**
 * 6. Mur z nadprożem: mur z cegieł 20 cm z tynkiem i dwoma otworami; nad lewym żelbetowe nadproże (beton z prętami), nad prawym tylko
 * cegły na zaprawie. Po zniszczeniu nadproża mur nad otworem się wali.
 */
export function buildLintelWall(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz);
  buildBrickWall(f, ix, iy, iz, PRESET_W, 88, 8, false, true);
  empty(4, 0, 0, 28, 64, 8); // drzwi 60 × 160 cm
  empty(44, 24, 0, 68, 64, 8); // okno 60 × 100 cm
  // Nadproże: 8 komórek wysokości, oparte po 4 komórki na murze z każdej strony.
  empty(0, 64, 0, 32, 72, 8);
  fill(0, 64, 0, 32, 72, 8, "concrete");
  rebar(fill, 1, 65, 1, 31, 66, 2); rebar(fill, 1, 65, 6, 31, 66, 7);
}

/**
 * 7. Strop żelbetowy: płyta 15 cm z siatką prętów (dwa kierunki) na dwóch betonowych ścianach (podpory). Odbierz jedną podporę, a płyta zostaje
 * zawieszona na zbrojeniu jak balkon.
 */
export function buildSlab(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(0, 0, 0, 8, 56, 16, "concrete");
  fill(64, 0, 0, 72, 56, 16, "concrete");
  fill(0, 56, 0, PRESET_W, 62, 16, "concrete");
  for (let z = 1; z < 16; z += 5) rebar(fill, 1, 57, z, 71, 58, z + 1); // pręty wzdłuż x przy spodzie
  for (let x = 4; x < 70; x += 8) rebar(fill, x, 58, 1, x + 1, 59, 15); // pręty poprzeczne
  for (const x of [3, 68]) for (const z of [3, 12]) rebar(fill, x, 2, z, x + 1, 60, z + 1); // pręty pionowe ścian wchodzą w płytę (monolit)
}

/**
 * 8. Worki z piaskiem: mur z worków 40 × 20 × 20 cm (dwa rzędy w głąb) w wiązaniu cegiełkowym; każdy worek to piasek w płóciennej powłoce (1 komórka).
 */
export function buildSandbags(f: DensityField, ix: number, iy: number, iz: number, length: number = PRESET_W): void {
  const fill = filler(f, ix, iy, iz);
  const BX = 16, BY = 8, BZ = 8, COURSES = 6, ROWS = 2;
  const x1 = Math.max(BX, Math.floor((length - BX / 2) / BX) * BX);
  fill(0, 0, 0, x1 + BX / 2 + 0, COURSES * BY, ROWS * BZ, "sand");
  for (let c = 0; c < COURSES; c++) {
    const off = c % 2 === 0 ? 0 : BX / 2;
    for (let r = 0; r < ROWS; r++) {
      for (let x = -off; x < x1 + BX / 2; x += BX) {
        const a = Math.max(0, x), b = Math.min(x1 + BX / 2, x + BX);
        if (b <= a) continue;
        const y0 = c * BY, z0 = r * BZ;
        fill(a, y0, z0, b, y0 + 1, z0 + BZ, "fabric"); // spód worka
        fill(a, y0, z0, a + 1, y0 + BY, z0 + BZ, "fabric"); // lewy bok
        fill(a, y0, z0, b, y0 + BY, z0 + 1, "fabric"); // przód
        if (r === ROWS - 1) fill(a, y0, z0 + BZ - 1, b, y0 + BY, z0 + BZ, "fabric"); // tył muru
        if (c === COURSES - 1) fill(a, y0 + BY - 1, z0, b, y0 + BY, z0 + BZ, "fabric"); // góra muru
        if (b === x1 + BX / 2) fill(b - 1, y0, z0, b, y0 + BY, z0 + BZ, "fabric");
      }
    }
  }
  // Kształt worków: szwy na odsłoniętych powierzchniach wklęsłe (`bagDensity`).
  const W = x1 + BX / 2, H = COURSES * BY, D = ROWS * BZ;
  for (let k = 0; k < D; k++) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const e = Math.min(i, W - 1 - i, k, D - 1 - k, H - 1 - j) + 0.5;
    if (e >= 3) continue;
    const c = Math.floor(j / BY), u = (i + (c % 2 ? BX / 2 : 0)) % BX, v = j % BY;
    const top = H - 1 - j + 0.5 === e, d = Math.min(u, BX - 1 - u, top ? Math.min(k % BZ, BZ - 1 - (k % BZ)) : Math.min(c > 0 ? v : BY, BY - 1 - v)) + 0.5;
    f.setNode(ix + i, iy + j, iz + k, bagDensity(e, d), "fabric");
  }
}

/**
 * 9. Karoseria: z lewej drzwi samochodu (blacha zewnętrzna, pusta komora, wewnętrzna blacha z tapicerką z tworzywa i szyba hartowana
 * w górnej połowie, na progu i słupkach z blachy), z prawej blok silnika (stalowa skrzynia ze ścianami 5 cm) pod błotnikiem.
 */
export function buildCarBody(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz); const pane = paner(f, ix, iy, iz);
  // Próg, słupki A i B oraz dach nad oknem: pełne profile z blachy zastępczej (4 komórki = zastępcze ścianki skrzynkowe).
  fill(0, 0, 0, 44, 6, 8, "sheet_steel"); // próg
  fill(0, 6, 0, 4, 60, 8, "sheet_steel"); // słupek A
  fill(40, 6, 0, 44, 60, 8, "sheet_steel"); // słupek B
  fill(0, 54, 0, 44, 60, 8, "sheet_steel"); // dach nad oknem
  // Drzwi: blacha zewnętrzna (k=1), komora (k=2..4), blacha wewnętrzna (k=5), tapicerka z tworzywa (k=6).
  fill(4, 6, 1, 40, 54, 2, "sheet_steel");
  fill(4, 6, 5, 40, 54, 6, "sheet_steel");
  fill(4, 6, 6, 40, 54, 7, "pvc");
  // Okno w górnej części: wycięcie w obu blachach i tapicerce, szyba hartowana w komorze (k=3).
  clear(f, ix + 6, iy + 28, iz + 1, ix + 38, iy + 52, iz + 2);
  clear(f, ix + 6, iy + 28, iz + 5, ix + 38, iy + 52, iz + 7);
  // Rama szyby w komorze drzwi: słupki boczne, parapet i górna belka z blachy; szyba osadzona w niej.
  fill(4, 6, 2, 6, 54, 5, "sheet_steel"); fill(38, 6, 2, 40, 54, 5, "sheet_steel");
  fill(4, 6, 2, 40, 28, 5, "sheet_steel"); fill(4, 52, 2, 40, 54, 5, "sheet_steel");
  pane(6, 28, 3, 38, 52, 4, "tempered_glass");
  // Silnik: skrzynia 50 × 60 × 40 cm, ściany 2 komórki (5 cm); błotnik (blacha) przed nią, maska na górze.
  fill(48, 0, 4, 68, 24, 20, "steel");
  clear(f, ix + 50, iy + 2, iz + 6, ix + 66, iy + 22, iz + 18);
  fill(46, 0, 0, 72, 40, 1, "sheet_steel"); // błotnik
  fill(46, 39, 0, 72, 40, 22, "sheet_steel"); // maska
  fill(70, 0, 0, 72, 40, 22, "sheet_steel"); // bok osłony (podpiera maskę)
  fill(46, 0, 0, 48, 40, 22, "sheet_steel"); // przegroda
}

/**
 * 10. Komin z cegły szamotowej: trzon z cegły, palenisko (komora wyłożona szamotem, otwarta z przodu, nadproże ze stali) i przewód kominowy
 * ze szamotową wykładziną.
 */
export function buildChimney(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz), empty = emptier(f, ix, iy, iz);
  const x0 = 20, W = 32, D = 24, H = 88;
  fill(x0, 0, 0, x0 + W, H, D, "brick"); // trzon 80 × 60 cm
  fill(x0 + 4, 0, 4, x0 + 28, 18, 20, "fireclay"); // obudowa paleniska (ściany i sklepienie 2 komórki)
  empty(x0 + 6, 0, 4, x0 + 26, 16, 18); // komora paleniska
  empty(x0 + 6, 0, 0, x0 + 26, 16, 4); // otwór frontu
  fill(x0 + 4, 16, 0, x0 + 28, 18, 4, "steel"); // stalowe nadproże nad otworem
  fill(x0 + 9, 18, 6, x0 + 23, H, 20, "fireclay"); // wykładzina przewodu
  empty(x0 + 10, 16, 7, x0 + 22, H, 19); // przewód 30 × 30 cm od paleniska do góry
}

export const PRESETS: Preset[] = [
  { id: "window", title: "OKNO", detail: "dwie szyby z przerwą w ramie: drewno (lewe) i PVC (prawe); wybuch łamie szyby zewnętrzne, strzał robi dziurę w obu", build: buildWindow },
  { id: "rc_beam", title: "BELKA ZBROJONA", detail: "dwa wsporniki z ciężarem na końcu: lewy sam beton, prawy z prętami stali (trafiony lewy pęka, prawy wisi na zbrojeniu)", build: buildReinforcedBeam },
  { id: "frame_wall", title: "ŚCIANA SZKIELETOWA", detail: "deski, OSB, słupki 2x6 z wełną, podwójna płyta g-k", build: buildFrameWall },
  { id: "armor_glass", title: "SZYBA PANCERNA", detail: "pojedyncza, klejona i pakiet szkło/poliwęglan/szkło/poliwęglan (20 cm, warstwy co 5 cm)", build: buildArmoredGlass },
  { id: "steel_door", title: "DRZWI STALOWE", detail: "dwie blachy 1 mm z wełną, zawiasy i rygiel ze stali w ościeżnicy", build: buildSteelDoor },
  { id: "lintel", title: "MUR Z NADPROŻEM", detail: "cegła z tynkiem; nad lewym otworem żelbetowe nadproże, nad prawym tylko cegły", build: buildLintelWall },
  { id: "slab", title: "STROP ŻELBETOWY", detail: "płyta 15 cm ze zbrojeniem na dwóch ścianach; wysadź jedną podporę", build: buildSlab },
  { id: "sandbags", title: "WORKI Z PIASKIEM", detail: "mur z worków 40 × 20 × 20 cm: piasek w płóciennej powłoce", build: buildSandbags },
  { id: "car", title: "KAROSERIA", detail: "drzwi samochodu (blacha, szyba hartowana, tapicerka) i blok silnika pod błotnikiem", build: buildCarBody },
  { id: "chimney", title: "KOMIN", detail: "cegła z paleniskiem i przewodem z szamotu, stalowe nadproże", build: buildChimney },
];
