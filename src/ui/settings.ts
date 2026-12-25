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
  /** Głośność dźwięku 0–1 (wzmocnienie = głośność², bliżej odczuwanej skali). */
  volume: number;
}

export const BASE_SENSITIVITY_RAD_PER_PX = 0.0022;

export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, invertY: false, fov: 75, resolutionScale: 0.75, antialias: "smaa", effects: true, showPerf: true, grenadeArc: false, volume: 0.7 };

export const SETTING_LIMITS = {
  sensitivity: { min: 0.1, max: 4, step: 0.05 },
  fov: { min: 50, max: 110, step: 1 },
  resolutionScale: { min: 0.35, max: 1, step: 0.05 },
  volume: { min: 0, max: 1, step: 0.05 },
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
  return {
    sensitivity: clamp(o.sensitivity, L.sensitivity.min, L.sensitivity.max, D.sensitivity),
    invertY: typeof o.invertY === "boolean" ? o.invertY : D.invertY,
    fov: clamp(o.fov, L.fov.min, L.fov.max, D.fov),
    resolutionScale: clamp(o.resolutionScale, L.resolutionScale.min, L.resolutionScale.max, D.resolutionScale),
    antialias: ANTIALIAS.find(([id]) => id === o.antialias)?.[0] ?? D.antialias,
    effects: typeof o.effects === "boolean" ? o.effects : D.effects,
    showPerf: typeof o.showPerf === "boolean" ? o.showPerf : D.showPerf,
    grenadeArc: typeof o.grenadeArc === "boolean" ? o.grenadeArc : D.grenadeArc,
    volume: clamp(o.volume, L.volume.min, L.volume.max, D.volume),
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
