import { GRAIN, type DensityField } from "./field";
import { PRESET_W, filler, type Preset } from "./presets";

/**
 * Stoiska nośności: elementy obciążone ciężarem własnym klocków stalowych. To NIE jest osobna fizyka: wszystko liczy ta sama analiza przekrojów
 * (`world/structure.ts`, `core/section.ts`) co dla ścian trafionych pociskiem. Klocki są zwykłą częścią pola (waga w masie kawałka), więc stoisko
 * pokazuje, co wytrzymałość i smukłość robią z elementami bez żadnego trafienia. Wyniki znane z obliczeń ręcznych (oczekiwany wynik w opisie
 * i w `tests/loadstands.test.ts`). Stoisko „sprawdza się” na żądanie (devtools: „NOŚNOŚĆ: przelicz stoiska”) albo po trafieniu w dowolną jego część.
 * Wymiary w komórkach (2,5 cm); (ix, iy, iz) = lewo, dół, przód.
 */

const KG_PER_CELL3: Record<string, number> = { steel: 7850 * 0.025 ** 3, wood: 600 * 0.025 ** 3, concrete: 2400 * 0.025 ** 3 };
const cells = (m: number): number => Math.round(m / 0.025);
/** Wysokość klocka stalowego (komórki, parzysta: siatka bloków 5 cm) o masie `kg` i przekroju `w × d` komórek. */
export const blockHeight = (mat: string, kg: number, w: number, d: number): number => Math.max(2, 2 * Math.round(kg / (KG_PER_CELL3[mat]! * w * d) / 2));
export const steelBlockHeight = (kg: number, w: number, d: number): number => blockHeight("steel", kg, w, d);

/** Stoisko jest wyższe i głębsze niż zwykły preset: 3,2 m × 1,45 m (ściany stoją na 3,5 m, wał ziemny za nimi zaczyna się na 5 m). */
const BOX: [number, number, number] = [PRESET_W, 128, 58];

const COL_SIDE = 16, COL_HB = steelBlockHeight(1000, COL_SIDE, COL_SIDE);
/** Słupki: przekrój w komórkach (w × d). Najcieńszy element ma 4 × 2 komórki (10 × 5 cm): węższe (5 × 5 cm) analiza łączności (5 × 5 × 5, `STRONG_SOLID_COUNT`) uznaje za nitkę, nie nośny element. */
const COLS: Array<{ mat: string; w: number; d: number; h: number }> = [
  { mat: "wood", w: 4, d: 2, h: cells(0.5) },
  { mat: "pvc", w: 4, d: 2, h: cells(2.2) },
  { mat: "concrete", w: 4, d: 4, h: cells(1.0) },
  { mat: "insulation", w: 4, d: 4, h: cells(0.5) },
];
const SPAN_SUP = 16, SPAN_BLOCK = 10, SPAN_HB = steelBlockHeight(600, SPAN_BLOCK, SPAN_BLOCK);
const CANT_BLOCK = 12, CANT_Y = cells(1.0);
const arms: Array<{ mat: string; w: number; h: number; grain: 0 | 1 | 2 | 3 | 4; kg: number }> = [
  { mat: "wood", w: 4, h: 2, grain: GRAIN.x, kg: 60 },
  { mat: "wood", w: 4, h: 2, grain: GRAIN.z, kg: 60 },
  { mat: "concrete", w: 4, h: 4, grain: 0, kg: 100 },
  { mat: "steel", w: 4, h: 4, grain: 0, kg: 120 },
];
const CANT_HB0 = blockHeight("wood", 60, CANT_BLOCK, CANT_BLOCK);

/** Każde stoisko podaje okno nasiania analizy (czubek pierwszego klocka): przekroje dalej od niego są w nietkniętym materiale (pełna wytrzymałość). */
export interface Window { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }
export interface LoadStand extends Preset {
  /** Okna (komórki pola) nasiania analizy: po jednym na każdą osobną konstrukcję stoiska (słupki są osobne, belki i wsporniki dzielą podporę). */
  seeds: (ix: number, iy: number, iz: number) => Window[];
}

/**
 * ŚCISK I WYBOCZENIE. Cztery słupki, na każdym ten sam klocek stalowy 40 × 40 × 80 cm (ok. 1 t = 9,8 kN):
 *  1. drewno 10 × 5 cm, 0,5 m: krępy; zgniecenie dopiero przy 35 MPa · 50 cm² = 175 kN → trzyma;
 *  2. PVC 10 × 5 cm, 2,2 m: smukły, siła krytyczna Eulera π²EI/L² = 6,4 kN (I wokół osi słabej 1,04e-6 m⁴) < 9,8 kN → wybacza się (ściskanie to tylko 2 MPa z 60);
 *  3. beton 10 × 10 cm, 1 m: 300 kN → trzyma;
 *  4. wełna 10 × 10 cm, 0,5 m: 0,03 MPa · 100 cm² = 0,3 kN → zgniata się.
 */
export function buildColumns(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  COLS.forEach((c, i) => {
    // Słupek leży na siatce bloków 5 cm (początek parzysty), klocek wyśrodkowany nad nim: bez mimośrodu od połówek bloków.
    const x0 = 8 + 18 * i, z0 = 14;
    fill(x0, 0, z0, x0 + c.w, c.h, z0 + c.d, c.mat, c.mat === "wood" ? GRAIN.y : 0);
    const bx0 = x0 + c.w / 2 - COL_SIDE / 2, bz0 = z0 + c.d / 2 - COL_SIDE / 2;
    fill(bx0, c.h, bz0, bx0 + COL_SIDE, c.h + COL_HB, bz0 + COL_SIDE, "steel");
  });
}

/**
 * ZGINANIE NA DWÓCH PODPORACH (próba czteropunktowa). Cztery belki 1,2 m między betonowymi podporami, na każdej dwa klocki po 600 kg w 1/4 i 3/4
 * rozpiętości (w środku szczelina: klocki nie pracują jako część belki). M = P·0,3 m w środku rozpiętości:
 *  1. drewno 10 × 5 cm płasko, słoje wzdłuż: M_kr = 35 MPa (włókno ściskane) · 41,7 cm³ → 1,46 kNm ≈ 495 kg na siłę → łamie się (600 kg);
 *  2. drewno 5 × 10 cm na krawędzi (dwa razy większy Z): trzyma (60% nośności);
 *  3. beton 10 × 10 cm bez zbrojenia (3 MPa): M_kr = 0,5 kNm ≈ 170 kg → łamie się (3,5×);
 *  4. stal 10 × 10 cm (250 MPa): 6% nośności, trzyma.
 */
export function buildSpans(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  const sup = SPAN_SUP; // podpory 40 cm
  fill(0, 0, 0, 8, sup, 56, "concrete");
  fill(56, 0, 0, 64, sup, 56, "concrete");
  const beams: Array<{ mat: string; w: number; h: number; grain: 0 | 1 | 2 | 3 | 4 }> = [
    { mat: "wood", w: 4, h: 2, grain: GRAIN.x },
    { mat: "wood", w: 2, h: 4, grain: GRAIN.x },
    { mat: "concrete", w: 4, h: 4, grain: 0 },
    { mat: "steel", w: 4, h: 4, grain: 0 },
  ];
  const block = SPAN_BLOCK, hb = SPAN_HB;
  beams.forEach((b, i) => {
    const z0 = 6 + 14 * i, cz = z0 + b.w / 2; // początek belki parzysty (siatka bloków 5 cm)
    fill(0, sup, z0, 64, sup + b.h, z0 + b.w, b.mat, b.grain);
    for (const frac of [0.25, 0.75]) {
      const cx = Math.round(8 + 48 * frac);
      fill(cx - block / 2, sup + b.h, cz - block / 2, cx + block / 2, sup + b.h + hb, cz + block / 2, "steel");
    }
  });
}

/**
 * WSPORNIKI Z OBCIĄŻENIEM NA KOŃCU. Cztery wsporniki 1,2 m zakotwione w ścianie betonowej, na końcu klocek z tego samego materiału (30 × 30 cm):
 *  1. drewno 10 × 5 cm płasko, słoje wzdłuż, klocek 60 kg: M ≈ 0,6 kNm wobec M_kr ≈ 1,46 kNm (włókno ściskane 35 MPa) → trzyma;
 *  2. to samo, słoje w poprzek (rozciąganie w poprzek włókien 2,5 MPa, M_kr ≈ 0,1 kNm): łamie się;
 *  3. beton 10 × 10 cm, klocek 100 kg: M ≈ 1,0 kNm wobec M_kr ≈ 0,5 kNm (3 MPa) → łamie się;
 *  4. stal 10 × 10 cm, klocek 120 kg: ≈ 3% nośności, trzyma.
 */
export function buildCantilevers(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(0, 0, 0, 8, cells(1.6), 56, "concrete"); // ściana-podpora 20 cm
  arms.forEach((a, i) => {
    const z0 = 6 + 14 * i, cz = z0 + a.w / 2;
    fill(4, CANT_Y, z0, 8 + 48, CANT_Y + a.h, z0 + a.w, a.mat, a.grain); // wspornik wchodzi w ścianę (zakotwiony), nie tylko do niej przylega
    // Klocek z tego samego materiału co wspornik: styk różnych materiałów byłby osobnym połączeniem (`data/connections.json`), a stoisko ma pokazać sam wspornik.
    const hb = blockHeight(a.mat, a.kg, CANT_BLOCK, CANT_BLOCK), cx = 8 + 48 - CANT_BLOCK / 2 - 1;
    fill(cx - CANT_BLOCK / 2, CANT_Y + a.h, cz - CANT_BLOCK / 2, cx + CANT_BLOCK / 2, CANT_Y + a.h + hb, cz + CANT_BLOCK / 2, a.mat, a.mat === "wood" ? a.grain : 0);
  });
}

/** Wiszące pręty: rozciąganie ciężarem klocka 2 t. Rama betonowa (dwa słupy i nadproże), pręty zawieszone pod nadprożem, klocek na dole. */
const ROD_BLOCK = 14, ROD_TOP = 104, ROD_LEN = 16;
const RODS: Array<{ mat: string; w: number; d: number; grain: 0 | 1 | 2 | 3 | 4 }> = [
  { mat: "wood", w: 4, d: 2, grain: GRAIN.y },
  { mat: "wood", w: 4, d: 2, grain: GRAIN.x },
  { mat: "pvc", w: 4, d: 2, grain: 0 },
  { mat: "concrete", w: 4, d: 4, grain: 0 },
];
const ROD_HB = steelBlockHeight(2000, ROD_BLOCK, ROD_BLOCK);
/**
 * ROZCIĄGANIE (pręty wiszące pod nadprożem betonowym, klocek 2 t = 19,6 kN na dole, 4,4 MPa w pręcie 10 × 5 cm): w pręcie z drewna i z PVC rządzi
 * styk z betonem (`data/connections.json`: nośność styku na jednostkę pola, nie wytrzymałość materiału pręta), więc oba odpadają od nadproża
 * (drewno wzdłuż i w poprzek włókien tak samo: łańcuch jest tak mocny, jak najsłabsze ogniwo); pręt betonowy jest jedną bryłą z nadprożem
 * (3 MPa wobec 2 MPa) i trzyma.
 */
export function buildRods(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(0, 0, 4, 4, ROD_TOP + 8, 16, "concrete");
  fill(68, 0, 4, 72, ROD_TOP + 8, 16, "concrete");
  fill(0, ROD_TOP, 4, 72, ROD_TOP + 8, 16, "concrete");
  RODS.forEach((r, i) => {
    const cx = 13 + 16 * i, x0 = cx - r.w / 2, z0 = 8;
    const y1 = ROD_TOP - ROD_LEN;
    fill(x0, y1, z0, x0 + r.w, ROD_TOP, z0 + r.d, r.mat, r.grain);
    const bx = cx - ROD_BLOCK / 2, bz = z0 + r.d / 2 - ROD_BLOCK / 2;
    fill(bx, y1 - ROD_HB, bz, bx + ROD_BLOCK, y1, bz + ROD_BLOCK, "steel");
  });
}

/**
 * PLASTYCZNOŚĆ STALI. Trzy identyczne wsporniki stalowe 10 × 5 cm (płasko), 1,5 m, w betonowej ścianie; na końcu klocek stalowy 40 × 40 cm o rosnącej masie.
 * M_y = 250 MPa · Z = 10,4 kNm, M_p = 1,5·M_y = 15,6 kNm (przekrój prostokątny), ramię do środka klocka ok. 1,3 m:
 *  1. ok. 0,5 t: M ≈ 0,4 M_p: wspornik tylko ugina się sprężyście i wraca (żadnego zgięcia trwałego);
 *  2. ok. 1,25 t: M ≈ 1,05 M_p: przegub plastyczny, wspornik zgina się trwale i zostaje wygięty (stal jest ciągliwa: nie pęka);
 *  3. ok. 2,6 t: M ≈ 2,2 M_p: przegub przekracza zdolność obrotu (`maxBendRad`), wspornik załamuje się i klocek spada.
 */
/** Trzy wsporniki 10×5 cm (1,5 m): masa wisi pod nimi (stabilny przegub: ramię maleje z obrotem) albo leży na nich (niestabilny: ramię rośnie). */
const PL_BLOCK = 16, PL_BLOCK_TOP = 20, PL_Y = cells(1.8), PL_ARM_END = 68, PL_WALL = 8;
const PL_MASSES = [500, 1500, 2500];
const PL_ON_TOP = [false, false, true];
const PL_Z0 = [8, 28, 48];
const plSide = (i: number): number => (PL_ON_TOP[i] ? PL_BLOCK_TOP : PL_BLOCK);
const plHb = (i: number): number => steelBlockHeight(PL_MASSES[i]!, plSide(i), plSide(i));
/** Wysokość (komórki) górnej krawędzi bryły (klocek na belce) albo dolnej (klocek wiszący): tu leży okno analizy. */
const plWindowY = (i: number): number => (PL_ON_TOP[i] ? PL_Y + 2 + plHb(i) - 2 : PL_Y - plHb(i));
export function buildPlastic(f: DensityField, ix: number, iy: number, iz: number): void {
  const fill = filler(f, ix, iy, iz);
  fill(0, 0, 0, PL_WALL, PL_Y + 2 + cells(1.2), 58, "concrete");
  PL_MASSES.forEach((_kg, i) => {
    const z0 = PL_Z0[i]!, cz = z0 + 2, sd = plSide(i), hb = plHb(i);
    const bx = PL_ARM_END - sd / 2 - 1;
    fill(4, PL_Y, z0, PL_ARM_END, PL_Y + 2, z0 + 4, "steel");
    if (PL_ON_TOP[i]) fill(bx - sd / 2, PL_Y + 2, cz - sd / 2, bx + sd / 2, PL_Y + 2 + hb, cz + sd / 2, "steel");
    else fill(bx - sd / 2, PL_Y - hb, cz - sd / 2, bx + sd / 2, PL_Y, cz + sd / 2, "steel");
  });
}

export const LOAD_STANDS: LoadStand[] = [
  {
    id: "load_columns", title: "ŚCISK I WYBOCZENIE",
    detail: "ten sam klocek 1 t na słupkach: drewno krótkie trzyma, PVC 2 m wybacza się (Euler), beton trzyma, wełna się zgniata",
    build: buildColumns, box: BOX, category: "Nośność", family: "Słupki",
    seeds: (ix, iy, iz) => COLS.map((c, i) => {
      const top = c.h + COL_HB;
      return { i0: ix + 18 * i + 6, j0: iy + top - 2, k0: iz + 12, i1: ix + 18 * i + 14, j1: iy + top, k1: iz + 20 };
    }),
  },
  {
    id: "load_spans", title: "ZGINANIE NA DWÓCH PODPORACH",
    detail: "cztery belki 1,2 m, dwa klocki po 600 kg: drewno płasko pęka, drewno na krawędzi trzyma, beton pęka, stal trzyma",
    build: buildSpans, box: BOX, category: "Nośność", family: "Belki",
    seeds: (ix, iy, iz) => [{ i0: ix + 19, j0: iy + SPAN_SUP + 2 + SPAN_HB - 2, k0: iz + 7, i1: ix + 21, j1: iy + SPAN_SUP + 2 + SPAN_HB, k1: iz + 9 }],
  },
  {
    id: "load_cantilevers", title: "WSPORNIKI Z OBCIĄŻENIEM",
    detail: "klocek na końcu wspornika 1,2 m: drewno wzdłuż włókien trzyma, w poprzek pęka, beton pęka, stal trzyma",
    build: buildCantilevers, box: BOX, category: "Nośność", family: "Wsporniki",
    seeds: (ix, iy, iz) => [{ i0: ix + 47, j0: iy + CANT_Y + 2 + CANT_HB0 - 2, k0: iz + 7, i1: ix + 49, j1: iy + CANT_Y + 2 + CANT_HB0, k1: iz + 9 }],
  },
  {
    id: "load_rods", title: "ROZCIĄGANIE I STYKI",
    detail: "klocek 2 t na prętach pod nadprożem: drewno i PVC odpadają na styku z betonem, pręt betonowy (jedna bryła) trzyma",
    build: buildRods, box: BOX, category: "Nośność", family: "Pręty",
    seeds: (ix, iy, iz) => RODS.map((r, i) => {
      const cx = 13 + 16 * i, y0 = ROD_TOP - ROD_LEN - ROD_HB;
      return { i0: ix + cx - 4, j0: iy + y0, k0: iz + 7, i1: ix + cx + 4, j1: iy + y0 + 2, k1: iz + 11 };
    }),
  },
  {
    id: "load_plastic", title: "PLASTYCZNOŚĆ STALI",
    detail: "stalowy wspornik 1,5 m: masa 0,5 t wisząca ugina się i wraca, 1,5 t wisząca zgina go na stałe (przegub), 1,8 t leżąca na belce załamuje go (ramię rośnie przy obrocie)",
    build: buildPlastic, box: BOX, category: "Nośność", family: "Plastyczność",
    seeds: (ix, iy, iz) => PL_MASSES.map((_kg, i) => {
      const bx = PL_ARM_END - plSide(i) / 2 - 1, y = plWindowY(i);
      return { i0: ix + bx - 1, j0: iy + y, k0: iz + PL_Z0[i]! + 1, i1: ix + bx + 1, j1: iy + y + 2, k1: iz + PL_Z0[i]! + 3 };
    }),
  },
];
