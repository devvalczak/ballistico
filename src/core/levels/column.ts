import { G } from "./profile";

/**
 * Słup ściskany (L4): naprężenie krytyczne wyboczenia (Euler dla smukłych, parabola Johnsona dla krępych), końce przegubowe (K = 1).
 *  λ = L/r, r = b_min/√12 (przekrój prostokątny),  σ_E = π²E/λ²,
 *  σ_cr = σ_E                      gdy σ_E < f_c/2 (Euler),
 *  σ_cr = f_c·(1 − f_c/(4σ_E))     w przeciwnym razie (Johnson).
 * Nośność = min(f_c, σ_cr); obciążenie N = (m + ρ·A·L)·g w podstawie.
 */
export interface ColumnInput { wM: number; dM: number; heightM: number; densityKgM3: number; youngPa: number; compPa: number; massKg: number }
export interface ColumnResult { slenderness: number; sigmaCrPa: number; capacityPa: number; sigmaPa: number; ratio: number; mode: "buckle" | "crush"; failMassKg: number }

export const eulerStressPa = (youngPa: number, lambda: number): number => (Math.PI * Math.PI * youngPa) / (lambda * lambda);
export function criticalStressPa(youngPa: number, compPa: number, lambda: number): number {
  const sE = eulerStressPa(youngPa, lambda);
  return sE >= compPa / 2 ? compPa * (1 - compPa / (4 * sE)) : sE;
}

export function column(i: ColumnInput): ColumnResult {
  const A = i.wM * i.dM, rmin = Math.min(i.wM, i.dM) / Math.sqrt(12);
  const lambda = i.heightM / rmin;
  const sigmaCr = criticalStressPa(i.youngPa, i.compPa, lambda);
  const capacity = Math.min(i.compPa, sigmaCr);
  const selfN = i.densityKgM3 * A * i.heightM * G;
  const sigma = (i.massKg * G + selfN) / A;
  return { slenderness: lambda, sigmaCrPa: sigmaCr, capacityPa: capacity, sigmaPa: sigma, ratio: sigma / capacity, mode: sigmaCr < i.compPa ? "buckle" : "crush", failMassKg: Math.max(0, (capacity * A - selfN) / G) };
}
