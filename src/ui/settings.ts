import { LOOP_CFG, type Difficulty, type GameMode } from "../core/inventory";

/** Wygładzanie krawędzi (`render/upscale.ts`). */
export const ANTIALIAS = [["smaa", "SMAA"], ["fxaa", "FXAA"], ["msaa", "MSAA 4×"], ["off", "Wyłączone"]] as const;
export type Antialias = (typeof ANTIALIAS)[number][0];

/** Ustawienia gracza (bez DOM; zapis przez wstrzyknięty magazyn, w grze `localStorage`). */
export interface Settings {
  /** Mnożnik czułości myszy (1 = 0,0022 rad na piksel). */
  sensitivity: number;
  invertY: boolean;
  /** Pionowe pole widzenia kamery (°). */
  fov: number;
  /** Skala rozdzielczości renderu względem `devicePixelRatio` (≤ 2). */
  resolutionScale: number;
  antialias: Antialias;
  /** Obróbka obrazu: AO, poświata, bloom, krzywa filmowa (`render/postfx.ts`). */
  effects: boolean;
  /** Licznik wydajności w rogu ekranu. */
  showPerf: boolean;
  /** Podgląd toru rzutu granatu trzymanego w dłoni (H). */
  grenadeArc: boolean;
  /** HUD: minimapa (M), jej bok (px), krycie, zasięg od gracza (m) i obracanie z graczem. */
  minimap: boolean;
  minimapSize: number;
  minimapOpacity: number;
  minimapRangeM: number;
  minimapRotate: boolean;
  /** HUD: broń i magazynek, celownik, stan (zdrowie, fala). */
  showWeapon: boolean;
  showCross: boolean;
  showStatus: boolean;
  /** Zombie w lochach (Z); wyłączone = spokojne zwiedzanie. */
  zombies: boolean;
  /** Głośność dźwięku 0–1 (wzmocnienie = głośność², bliżej odczuwanej skali). */
  volume: number;
  /** Tryb gry na mapach generowanych i trudność, skończone zapasy (z bronią do znalezienia); wskaźnik wykrycia wokół celownika. */
  gameMode: GameMode;
  difficulty: Difficulty;
  limitedAmmo: boolean;
  showDetect: boolean;
}

export const BASE_SENSITIVITY_RAD_PER_PX = 0.0022;

export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, invertY: false, fov: 75, resolutionScale: 0.75, antialias: "smaa", effects: true, showPerf: true, grenadeArc: false, minimap: true, minimapSize: 200, minimapOpacity: 0.85, minimapRangeM: 12, minimapRotate: true, showWeapon: true, showCross: true, showStatus: true, zombies: true, volume: 0.7, gameMode: "clear", difficulty: "normal", limitedAmmo: true, showDetect: true };

export const SETTING_LIMITS = {
  sensitivity: { min: 0.1, max: 4, step: 0.05 },
  fov: { min: 50, max: 110, step: 1 },
  resolutionScale: { min: 0.35, max: 1, step: 0.05 },
  volume: { min: 0, max: 1, step: 0.05 },
  minimapSize: { min: 120, max: 400, step: 10 },
  minimapOpacity: { min: 0.2, max: 1, step: 0.05 },
  minimapRangeM: { min: 6, max: 40, step: 1 },
} as const;

const KEY = "ballistic-fps.settings.v1";

export interface KeyValueStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const clamp = (v: unknown, lo: number, hi: number, def: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;

/** Uzupełnia brakujące pola domyślnymi i przycina wartości do zakresów. */
export function sanitize(raw: unknown): Settings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const L = SETTING_LIMITS, D = DEFAULT_SETTINGS;
  const bool = (k: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]) => (typeof o[k] === "boolean" ? (o[k] as boolean) : D[k]);
  const num = (k: keyof typeof L) => clamp(o[k], L[k].min, L[k].max, D[k]);
  return {
    sensitivity: num("sensitivity"),
    invertY: bool("invertY"),
    fov: num("fov"),
    resolutionScale: num("resolutionScale"),
    antialias: ANTIALIAS.find(([id]) => id === o.antialias)?.[0] ?? D.antialias,
    effects: bool("effects"),
    showPerf: bool("showPerf"),
    grenadeArc: bool("grenadeArc"),
    minimap: bool("minimap"), minimapSize: num("minimapSize"), minimapOpacity: num("minimapOpacity"), minimapRangeM: num("minimapRangeM"), minimapRotate: bool("minimapRotate"),
    showWeapon: bool("showWeapon"), showCross: bool("showCross"), showStatus: bool("showStatus"), zombies: bool("zombies"),
    volume: num("volume"),
    gameMode: typeof o.gameMode === "string" && Object.hasOwn(LOOP_CFG.modes, o.gameMode) ? (o.gameMode as GameMode) : D.gameMode, difficulty: o.difficulty === "easy" || o.difficulty === "normal" || o.difficulty === "hard" ? o.difficulty : D.difficulty, limitedAmmo: bool("limitedAmmo"), showDetect: bool("showDetect"),
  };
}

export function loadSettings(store: KeyValueStore | null): Settings {
  if (!store) return { ...DEFAULT_SETTINGS };
  try {
    const s = store.getItem(KEY);
    return sanitize(s ? JSON.parse(s) : null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(store: KeyValueStore | null, s: Settings): void {
  try { store?.setItem(KEY, JSON.stringify(s)); } catch { /* tryb prywatny / brak miejsca: ustawienia tylko na tę sesję */ }
}
