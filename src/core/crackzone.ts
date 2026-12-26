import type { Material } from "./types";

/**
 * Strefa spękań wokół tunelu pocisku (AF2). Pocisk rozpycha wnękę cylindryczną o promieniu `a` ciśnieniem równym oporowi penetracji
 * materiału `p` (ten sam `penResistMPa`, który go hamuje). W ośrodku sprężystym naprężenie obwodowe wokół wnęki cylindrycznej maleje jak
 * σ_θ(r) = p·(a/r)² (Lamé, rura grubościenna z nieskończonym promieniem zewnętrznym). Materiał pęka promieniowo tam, gdzie σ_θ > f_t
 * (wytrzymałość na rozciąganie), czyli do promienia c = a·√(p/f_t). Uszkodzenie w strefie: d = 1 − f_t/σ_θ = 1 − (r/c)² (izotropowe
 * uszkodzenie kruche: przy odkształceniu ε > ε_t sztywność i nośność spadają jak ε_t/ε; Mazars 1984, Lemaitre). Forrestal i Tzou (1997)
 * opisują tę samą strefę (sproszkowaną i spękaną) w teorii rozszerzania wnęki dla betonu.
 *
 * Beton (p = 168 MPa, f_t = 3 MPa): c ≈ 7,5·a, dla zgrzybkowanego 5.56 (a ≈ 4,5 mm) ok. 3,4 cm; drewno w poprzek włókien (33 / 2,5 MPa): c ≈ 3,6·a.
 */
export function crackZoneRadiusM(tunnelRadiusM: number, cavityPa: number, tensilePa: number): number {
  if (!(tunnelRadiusM > 0) || !(tensilePa > 0) || !(cavityPa > tensilePa)) return 0;
  return tunnelRadiusM * Math.sqrt(cavityPa / tensilePa);
}

/** Uszkodzenie (0..1) w odległości `r` od osi tunelu przy promieniu strefy spękań `c`: 1 − (r/c)², poza strefą 0. */
export function crackZoneDamage(r: number, c: number): number {
  if (!(c > 0) || r >= c) return 0;
  return 1 - (r / c) ** 2;
}

/** Ciśnienie rozszerzania wnęki (Pa) i wytrzymałość na rozciąganie (Pa, słabszy kierunek: pęknięcia promieniowe biegną wzdłuż słojów). */
export function crackZoneStrengths(m: Pick<Material, "penResistMPa" | "solidFraction" | "flexMPa" | "crossFlexMPa" | "holdMPa">): { cavityPa: number; tensilePa: number } {
  const flex = m.flexMPa ?? m.holdMPa ?? 0;
  const ft = Math.min(flex, m.crossFlexMPa ?? flex) || (m.holdMPa ?? 0);
  return { cavityPa: (m.penResistMPa ?? 0) * (m.solidFraction ?? 1) * 1e6, tensilePa: ft * 1e6 };
}
