/**
 * Poziomy testowe (docs/LEVELS.md): typy czyste, bez DOM. Poziom podaje parametry (formularz), tekst „co testujemy” i wynik obliczeń:
 * krzywe teoretyczne (z literatury) i pomiar z symulacji w polu gęstości, do narysowania na wykresie i porównania w teście.
 */
export type ParamSpec =
  | { id: string; label: string; kind: "number"; min: number; max: number; step: number; unit: string; def: number }
  | { id: string; label: string; kind: "select"; options: Array<[string, string]>; def: string };

export type Params = Record<string, number | string>;

export interface Curve {
  label: string;
  /** theory: linia ciągła z literatury; measured: punkty z symulacji w polu. */
  kind: "theory" | "measured";
  points: Array<[number, number]>;
}
export interface ChartSpec {
  title: string;
  xLabel: string;
  yLabel: string;
  curves: Curve[];
  /** Pionowe znaczniki (np. wartość graniczna) i pozioma granica zniszczenia. */
  vMarks?: Array<{ x: number; label: string }>;
  hMarks?: Array<{ y: number; label: string }>;
}
/** Jedno porównanie teoria–pomiar; `ok` gdy |pomiar − teoria| ≤ tol·|teoria| (lub `absTol`). */
export interface Check {
  name: string;
  theory: number;
  measured: number;
  unit: string;
  tol: number;
  absTol?: number;
  ok: boolean;
  /** Znany brak modelu (opis i wpis w TASKS.md): rozjazd teoria–pomiar jest oczekiwany, a test pilnuje, żeby nie zniknął po cichu. */
  knownGap?: string;
}
export interface LevelEval {
  /** Linie opisu oczekiwanego wyniku dla bieżących parametrów. */
  expected: string[];
  /** Ostrzeżenia o uproszczeniach (np. rura cieńsza niż komórka pola). */
  warnings: string[];
  charts: ChartSpec[];
  checks: Check[];
}

export function makeCheck(name: string, theory: number, measured: number, unit: string, tol: number, absTol = 0): Check {
  const ok = Number.isFinite(measured) && Math.abs(measured - theory) <= Math.max(tol * Math.abs(theory), absTol);
  return { name, theory, measured, unit, tol, absTol, ok };
}

/** Punkty `n + 1` równo rozmieszczone w [a, b]. */
export function linspace(a: number, b: number, n: number): number[] {
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}
