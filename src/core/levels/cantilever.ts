import type { Material } from "../types";
import { G, profileProps, type Profile } from "./profile";

/**
 * Wspornik obciążony ciężarem własnym i masą na końcu (L1): wzory podręcznikowe (Euler–Bernoulli), niezależne od symulacji.
 *  M = g·(m·a + ρ·A·L²/2),  σ = M/Z,  δ = (m·g·a²·(3L − a)/6 + ρ·A·g·L⁴/8)/(E·I)  (masa w odległości a od utwierdzenia)
 */
export interface CantileverInput {
  profile: Profile;
  densityKgM3: number;
  youngPa: number;
  /** Długość wspornika od licowania ściany (m) i odległość środka masy na końcu od utwierdzenia (m). */
  lengthM: number;
  leverM: number;
  massKg: number;
  /** Wytrzymałość graniczna włókna (Pa): mniejsza z rozciągania i ściskania. */
  strengthPa: number;
}

export interface CantileverResult { momentNm: number; sigmaPa: number; ratio: number; tipDeflM: number; failMassKg: number }

export function cantilever(i: CantileverInput): CantileverResult {
  const p = profileProps(i.profile);
  const q = i.densityKgM3 * p.area * G; // N/m
  const selfM = (q * i.lengthM ** 2) / 2;
  const momentNm = i.massKg * G * i.leverM + selfM;
  const sigmaPa = momentNm / p.section;
  const a = i.leverM, L = i.lengthM;
  const tipDeflM = ((i.massKg * G * a * a * (3 * L - a)) / 6 + (q * L ** 4) / 8) / (i.youngPa * p.inertia);
  const failMassKg = Math.max(0, (i.strengthPa * p.section - selfM) / (G * i.leverM));
  return { momentNm, sigmaPa, ratio: sigmaPa / i.strengthPa, tipDeflM, failMassKg };
}

/**
 * Wytrzymałość zginania włókna (Pa): rozciąganie i ściskanie z danych materiału; kierunek słojów względem osi wspornika
 * (`along` = włókna wzdłuż, inaczej w poprzek). Dla materiałów bez słojów oba kierunki są takie same.
 */
export function bendingStrengthPa(m: Pick<Material, "flexMPa" | "crossFlexMPa" | "compMPa" | "crossCompMPa" | "holdMPa">, along: boolean): number {
  const ft = (along ? m.flexMPa : m.crossFlexMPa ?? m.flexMPa) ?? m.holdMPa ?? 0;
  const fc = (along ? m.compMPa : m.crossCompMPa ?? m.compMPa) ?? ft;
  return Math.min(ft, fc) * 1e6;
}
