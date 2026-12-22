import type { LevelEval, ParamSpec, Params } from "../../core/levels/types";
import type { DensityField, Bounds } from "../field";

/** Zbudowana scena poziomu: pole, okna nasiania analizy (start = analiza nośności w tych oknach), kamera, ostrzeżenia. */
/** Ciało do zrzucenia przy starcie (np. element spadający na cel): małe pole z bryłą, położenie narożnika (m), prędkość początkowa. */
export interface LevelSpawn {
  mini: DensityField; origin: { x: number; y: number; z: number }; velocity?: { x: number; y: number; z: number };
  /** Ciało na łańcuchu (wahadło): zaczep (m), długość łańcucha (m), punkt mocowania w układzie ciała i uderzenie przy starcie (pęd N·s, punkt (m), kierunek). */
  tether?: { anchor: { x: number; y: number; z: number }; length: number; attach: { x: number; y: number; z: number }; kick?: { at: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number }; impulse: number } };
}
export interface BuiltLevel {
  field: DensityField;
  windows: Bounds[];
  start: { x: number; y: number; z: number; yaw: number; pitch: number };
  notes: string[];
  /** Ciała tworzone przy starcie (Enter), nie w polu. */
  spawn?: LevelSpawn[];
  /** Wybuch przy starcie (Enter): środek (m), energia (J), normalna powierzchni; `crater` = krater w polu (BlastJob), `air` = fala w powietrzu (szyby, panele). */
  blast?: { pos: { x: number; y: number; z: number }; energyJ: number; normal: { x: number; y: number; z: number }; crater: boolean; air: boolean };
  /** Strzał oddawany przy starcie (Enter): amunicja, miejsce i kierunek kamery. */
  shot?: { ammoId: string; pos: { x: number; y: number; z: number }; yaw: number; pitch: number };
}
export interface LevelScene { id: string; title: string; hint: string; preset?: Params }
export interface LevelDef {
  id: string;
  title: string;
  /** Krótko: co ten poziom naprawdę testuje (pokazywane w grze). */
  what: string;
  /** Wzór lub źródło teorii. */
  formula: string;
  scenes: LevelScene[];
  params(sceneId: string): ParamSpec[];
  build(sceneId: string, p: Params): BuiltLevel;
  /** Obliczenia bez grafiki: teoria + pomiar w polu (używane w panelu i testach). */
  evaluate(sceneId: string, p: Params): LevelEval;
}
