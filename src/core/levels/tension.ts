import { G } from "./profile";

/**
 * Pręt rozciągany ciężarem (L2): σ = F/A, wydłużenie ΔL = F·L/(E·A), zerwanie przy σ = R. Gdy pręt jest przytwierdzony tylko stykiem
 * (poszycie, kotwa, klej), nośność ogranicza wytrzymałość połączenia na jednostkę pola styku (`data/connections.json`), nie materiał pręta.
 */
export interface RodInput { areaM2: number; lengthM: number; densityKgM3: number; youngPa: number; tensilePa: number; jointPa: number; massKg: number }
export interface RodResult { sigmaPa: number; capacityPa: number; ratio: number; elongationM: number; governs: "material" | "styk"; failMassKg: number }

export function rod(i: RodInput): RodResult {
  const selfN = i.densityKgM3 * i.areaM2 * i.lengthM * G;
  const F = i.massKg * G + selfN;
  const sigma = F / i.areaM2;
  const capacity = Math.min(i.tensilePa, i.jointPa);
  return {
    sigmaPa: sigma, capacityPa: capacity, ratio: sigma / capacity,
    elongationM: (F * i.lengthM) / (i.youngPa * i.areaM2),
    governs: i.jointPa < i.tensilePa ? "styk" : "material",
    failMassKg: Math.max(0, (capacity * i.areaM2 - selfN) / G),
  };
}
