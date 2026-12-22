/**
 * Punkty z literatury do poziomów (AF18): dane zmierzone, nie wzór z gry. Źródło: FM 3-06.11 rozdz. 7 (docs/SOURCES.md, kopia
 * `docs/sources/FM-3-06-11-ch7.pdf`). Pojedynczy pocisk, trafienie prostopadłe.
 */
export const INCH = 0.0254;

/** Głębokość wnikania pocisku (m) w gruby ośrodek z danej odległości strzału. */
export interface DepthPoint { ammo: string; mat: string; rangeM: number; depthM: number; source: string }
/** Przebicie płyty o grubości `thicknessM` (true: pierwszy pocisk przechodzi, false: zatrzymany). */
export interface PerforationPoint { ammo: string; mat: string; rangeM: number; thicknessM: number; perforates: boolean; source: string }

const T73 = "FM 3-06.11 tab. 7-3 (7.62 mm ball)";
/** Tab. 7-3: sosna, suchy luźny piasek, beton; 25 / 100 / 200 m. Pustak nie ma odpowiednika materiałowego w grze. */
export const DEPTH_POINTS: DepthPoint[] = [
  { ammo: "762_fmj", mat: "wood", rangeM: 25, depthM: 13 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "wood", rangeM: 100, depthM: 18 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "wood", rangeM: 200, depthM: 41 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "sand", rangeM: 25, depthM: 5 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "sand", rangeM: 100, depthM: 4.5 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "sand", rangeM: 200, depthM: 7 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "concrete", rangeM: 25, depthM: 2 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "concrete", rangeM: 100, depthM: 2 * INCH, source: T73 },
  { ammo: "762_fmj", mat: "concrete", rangeM: 200, depthM: 2 * INCH, source: T73 },
];

/** Przebicia płyt: osłony przed 5.56 z < 50 m (beton bez zbrojenia 2″ zatrzymuje) i drzwi z miękkiej stali 3/8″ (tab. 7-2, 7-5: 1 pocisk przebija). */
export const PERFORATION_POINTS: PerforationPoint[] = [
  { ammo: "556_fmj", mat: "concrete", rangeM: 25, thicknessM: 2 * INCH, perforates: false, source: "FM 3-06.11 §7 (osłony przed 5.56 z < 50 m)" },
  { ammo: "556_fmj", mat: "steel", rangeM: 25, thicknessM: 0.375 * INCH, perforates: true, source: "FM 3-06.11 tab. 7-2 (drzwi z miękkiej stali 3/8″)" },
  { ammo: "762_fmj", mat: "steel", rangeM: 25, thicknessM: 0.375 * INCH, perforates: true, source: "FM 3-06.11 tab. 7-5 (drzwi z miękkiej stali 3/8″)" },
];

/**
 * Znane rozjazdy z literaturą (TASKS.md): poziom pokazuje je żółto, a test pilnuje, że wciąż są rozjazdami.
 * Klucz: `amunicja/materiał`.
 */
export const LITERATURE_GAPS: Record<string, string> = {
  "762_fmj/wood": "pocisk nieodkształcalny: z bliska za głęboko, z 200 m za płytko (AF7: deformacja pocisku, reżim Tate)",
  "762_fmj/sand": "pocisk nieodkształcalny: w piasku 3–4× za głęboko (AF7)",
  "556_fmj/concrete": "2″ = 5,08 cm w siatce 2,5 cm to płyta 5 cm, a model daje głębokość 5,5 cm: pocisk wychodzi z małą prędkością (granica rozdzielczości, AF4)",
  "556_fmj/steel": "płyta liczona jak ośrodek gruby, bez ścięcia korka (AF8)",
  "762_fmj/steel": "płyta liczona jak ośrodek gruby, bez ścięcia korka (AF8)",
};

/**
 * Zachowana prędkość v/v0 w locie (L9, AF18): tablice producentów dla 7.62×51 M80 147 gr FMJBT przy 2800 ft/s (24″ lufa), jardy → metry.
 * MilitarySpot (G1 0,389): 2572 / 2356 / 2151 / 1772 ft/s na 100 / 200 / 300 / 500 jd; PMC X-TAC 147 gr (BC 0,398): 2593 / 2397 / 2210 / 1866 ft/s.
 * Średnia dwóch źródeł; rozrzut między nimi to ok. 1–5% (rośnie z odległością).
 */
export interface RetentionPoint { ammo: string; rangeM: number; ratio: number; spread: number; source: string }
const M80_SRC = "tablice M80 147 gr: MilitarySpot (G1 0,389) i PMC X-TAC (0,398)";
export const RETENTION_POINTS: RetentionPoint[] = ([[100, 2572, 2593], [200, 2356, 2397], [300, 2151, 2210], [500, 1772, 1866]] as const).map(([yd, a, b]) => ({
  ammo: "762_fmj", rangeM: yd * 0.9144, ratio: (a + b) / 2 / 2800, spread: Math.abs(a - b) / 2800, source: M80_SRC,
}));
