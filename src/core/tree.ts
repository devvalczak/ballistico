/**
 * Drzewo pod falą wybuchu (docs/VALLEY.md): pień jako wspornik, korona zbiera impuls ciśnienia dynamicznego. Fala trwa milisekundy, a drzewo kołysze
 * się sekundami, więc liczy się impuls: energia ruchu z impulsu wobec pracy potrzebnej do złamania pnia. Czyste funkcje.
 */
import { airOverpressurePa, airPositiveDurationS } from "./blast";

/** Wytrzymałość świeżego drewna na zginanie (Pa), rzędu 40 MPa dla świerka i buka [P]; kąt wygięcia pnia przy złamaniu (rad) [P]. */
export const TREE = { morPa: 40e6, bendRad: 0.35, dragCd: 0.4, densityKgM3: 850, crownPerH2: 0.045 };

/** Masa pnia i korony (kg): stożek o średnicy `d` przy ziemi i 35% na koronę. */
export const treeMassKg = (h: number, d: number): number => TREE.densityKgM3 * ((Math.PI * d * d) / 4) * h * 0.4 * 1.35;

/**
 * Stosunek energii nadanej do energii złamania (> 1 = pęka u podstawy). `coverM2` domyślnie rzut korony ∝ h².
 * Impuls dynamiczny: q·t_d/3 (przybliżenie trójkątne), q z zależności Rankine'a–Hugoniota.
 */
export function treeBlastRatio(energyJ: number, r: number, h: number, d: number): number {
  const p = airOverpressurePa(energyJ, Math.max(r, 0.3)), P0 = 101325, q = (2.5 * p * p) / (7 * P0 + p), i = (q * airPositiveDurationS(energyJ, Math.max(r, 0.3))) / 3;
  const area = TREE.crownPerH2 * h * h + d * h * 0.5, L = i * TREE.dragCd * area * 0.6 * h; // moment pędu względem podstawy
  const I = (treeMassKg(h, d) * h * h) / 6, work = 0.5 * ((TREE.morPa * Math.PI * d ** 3) / 32) * TREE.bendRad;
  return (0.5 * L * L) / I / work;
}
/** Ładunek przy samym pniu przecina go: odległość (m) rośnie z pierwiastkiem sześciennym masy TNT [P]. */
export const severRadiusM = (energyJ: number): number => 0.5 * Math.cbrt(energyJ / 4.184e6);
/** Przyspieszenie kątowe padającego pnia (rad/s²) przy wychyleniu `a` od pionu: pręt obracany wokół podstawy. */
export const fallAccel = (h: number, a: number): number => (1.5 * 9.81 * Math.sin(a)) / h;
