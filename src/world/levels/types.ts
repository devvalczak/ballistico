import type { LevelEval, ParamSpec, Params } from "../../core/levels/types";
import type { DensityField, Bounds } from "../field";

/** Zbudowana scena poziomu: pole, okna nasiania analizy (start = analiza nośności w tych oknach), kamera, ostrzeżenia. */
export interface BuiltLevel {
  field: DensityField;
  windows: Bounds[];
  start: { x: number; y: number; z: number; yaw: number; pitch: number };
  notes: string[];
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
