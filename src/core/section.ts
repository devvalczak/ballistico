import type { Material } from "./types";


/**
 * Wspólny model wytrzymałości przekroju: jedno miejsce, z którego korzystają WSZYSTKIE konstrukcje w świecie
 * (przewężenie wiszącej ściany, deska na podporach, wspornik, zawias kawałka): ta sama formuła naprężenia
 * i ta sama wytrzymałość materiału zależna od słojów. Czyste funkcje (SI), bez zależności od renderowania.
 */

/** Siły działające na przekrój: osiowa (dodatnia = rozciąganie), poprzeczna (ścinanie) i moment zginający. */
export interface SectionLoad {
  axial: number;
  shear: number;
  moment: number;
  /**
   * Wysokość zastępcza po stronie ściskanej (m), gdy przekrój nie jest symetryczny względem osi obojętnej: `depth` w `sectionStresses` jest wtedy
   * wysokością po stronie rozciąganej (6·I/(A·e_t)), a ta po stronie ściskanej (6·I/(A·e_c)). Brak = przekrój symetryczny.
   */
  compDepth?: number;
}

/**
 * Naprężenie zastępcze (Pa) w przekroju o NETTO polu `area` i wysokości `depth` w płaszczyźnie zginania (hipoteza Hubera).
 * Moduł przekroju Z = A·h/6 jest dokładny dla prostokąta (b·h²/6) i jest rozsądnym szacunkiem dla przekroju z pustkami
 * (pustak: pole netto mniejsze od brutto, więc Z też).
 */
export function sectionStress(area: number, depth: number, load: SectionLoad): number {
  if (area <= 0) return Infinity;
  const z = (area * Math.max(depth, 1e-4)) / 6;
  const sigma = Math.max(0, load.axial / area + Math.abs(load.moment) / z);
  const tau = Math.abs(load.shear) / area;
  return Math.sqrt(sigma * sigma + 3 * tau * tau);
}

/**
 * Współczynnik wytrzymałości od słojów: rozciąganie w poprzek włókien (normalna prostopadła do słojów) łatwo
 * rozdziela drewno, a wzdłuż włókien trzyma w pełni. `crossGrain` to udział wytrzymałości w poprzek włókien.
 */
export function grainFactor(grain: number, normal: { x: number; y: number; z: number }, crossGrain: number): number {
  if (grain === 0 || crossGrain >= 1) return 1;
  if (grain === 4) return (1 + crossGrain) / 2; // sklejka: włókna w obu kierunkach płaszczyzny
  const along = Math.abs(grain === 1 ? normal.x : grain === 2 ? normal.y : normal.z);
  return crossGrain + (1 - crossGrain) * along;
}

/**
 * Wytrzymałość materiału (Pa) na rozciąganie/zginanie w przekroju o danej normalnej: `flexMPa` wzdłuż włókien,
 * `crossFlexMPa` w poprzek (pośrednio według kąta normalnej do słojów; sklejka: średnia), a gdy materiał ich nie ma, `holdMPa`.
 */
export function sectionStrengthPa(m: Pick<Material, "flexMPa" | "crossFlexMPa" | "holdMPa"> | undefined, grain: number, normal: { x: number; y: number; z: number }): number {
  const flex = m?.flexMPa ?? m?.holdMPa ?? 1;
  const cross = m?.crossFlexMPa ?? flex;
  if (grain === 0) return flex * 1e6;
  if (grain === 4) return ((flex + cross) / 2) * 1e6;
  const along = Math.abs(grain === 1 ? normal.x : grain === 2 ? normal.y : normal.z);
  return (cross + (flex - cross) * along) * 1e6;
}

/** Domyślne tarcie powierzchni pęknięcia, gdy materiał go nie podaje. */
export const DEFAULT_FRICTION = 0.6;

/**
 * Uszkodzenie z pola (średnie w przekroju, 0..1; pęknięcia od wybuchu) obniża wytrzymałość: rozciąganie i zginanie niemal do zera
 * (pęknięty materiał nie niesie rozciągania), ściskanie mniej (pęknięcia zamykają się pod naciskiem).
 */
export const FIELD_DAMAGE_TENSION_LOSS = 0.95;
export const FIELD_DAMAGE_COMP_LOSS = 0.7;

/** Wytrzymałość na ściskanie (Pa): wzdłuż włókien `compMPa`, w poprzek `crossCompMPa` (mieszanie wg kąta normalnej do słojów jak w `sectionStrengthPa`). */
export function sectionCompStrengthPa(m: Pick<Material, "compMPa" | "crossCompMPa" | "flexMPa" | "holdMPa"> | undefined, grain: number, normal: { x: number; y: number; z: number }): number {
  const comp = m?.compMPa ?? (m?.flexMPa ?? m?.holdMPa ?? 1) * 5;
  const cross = m?.crossCompMPa ?? comp;
  if (grain === 0) return comp * 1e6;
  if (grain === 4) return ((comp + cross) / 2) * 1e6;
  const along = Math.abs(grain === 1 ? normal.x : grain === 2 ? normal.y : normal.z);
  return (cross + (comp - cross) * along) * 1e6;
}

/** Wytrzymałość na ściskanie w strefie zniszczenia. */
/**
 * Wytrzymałość na rozciąganie przy uszkodzeniu z pola (AF2): materiał osłabiają tylko rzeczywiste pęknięcia zapisane w `DensityField.damage`
 * (wybuch, strefa spękań wokół tunelu pocisku), a nie założona strefa przy oknie analizy. Plastyczny traci proporcjonalnie do kruchości.
 */
export function fieldStrengthPa(m: Pick<Material, "flexMPa" | "crossFlexMPa" | "holdMPa" | "brittleness"> | undefined, grain: number, normal: { x: number; y: number; z: number }, damage = 0): number {
  const duct = Math.min(1, (m?.brittleness ?? 0.5) / DUCTILE_BRITTLENESS);
  return sectionStrengthPa(m, grain, normal) * (1 - FIELD_DAMAGE_TENSION_LOSS * Math.min(1, Math.max(0, damage)) * duct);
}
/** Wytrzymałość na ściskanie przy uszkodzeniu z pola (pęknięcia zamykają się pod naciskiem: mniejsza strata niż w rozciąganiu). */
export function fieldCompStrengthPa(m: Pick<Material, "compMPa" | "crossCompMPa" | "flexMPa" | "holdMPa"> | undefined, grain: number, normal: { x: number; y: number; z: number }, damage = 0): number {
  return sectionCompStrengthPa(m, grain, normal) * (1 - FIELD_DAMAGE_COMP_LOSS * Math.min(1, Math.max(0, damage)));
}

/** Naprężenia w przekroju: zastępcze na rozciąganie (z ścinaniem pomniejszonym o tarcie), skrajne ściskanie, ścinanie netto. */
export interface SectionStresses {
  /** Zastępcze naprężenie rozciągające (Huber: rozciągane włókno + ścinanie netto). */
  tension: number;
  /** Naprężenie na ściskanym włóknie (N/A ściskające + M/Z). */
  compression: number;
  /** Ścinanie po odjęciu tarcia μ·σ_n (poślizg), Pa. */
  shear: number;
}

/**
 * Wspólny rozkład naprężeń w przekroju (SI). Siła osiowa N/A (dodatnia = rozciąganie) i zginanie M/Z dają włókno rozciągane
 * σ_t = N/A + M/Z (ściskanie je zmniejsza, więc ściana staje się stabilna, gdy ciężar leży nad podstawą: mimośród e < h/6)
 * oraz włókno ściskane σ_c = −N/A + M/Z. Ścinanie V/A pomniejsza tarcie powierzchni pękniętej μ·σ_n (σ_n = ściskanie średnie),
 * więc kawałek na skośnym przekroju zsuwa się dopiero, gdy tg(kąta) przekroczy μ.
 */
export function sectionStresses(area: number, depth: number, load: SectionLoad, friction = DEFAULT_FRICTION): SectionStresses {
  if (area <= 0) return { tension: Infinity, compression: Infinity, shear: Infinity };
  const z = (area * Math.max(depth, 1e-4)) / 6;
  const sn = load.axial / area;
  const bend = Math.abs(load.moment) / z;
  const bendC = load.compDepth !== undefined ? Math.abs(load.moment) / ((area * Math.max(load.compDepth, 1e-4)) / 6) : bend;
  const sigT = Math.max(0, sn + bend);
  const sigC = Math.max(0, -sn + bendC);
  const tau = Math.max(0, Math.abs(load.shear) / area - friction * Math.max(0, -sn));
  return { tension: Math.sqrt(sigT * sigT + 3 * tau * tau), compression: sigC, shear: tau };
}

export type SectionFailure = "tension" | "crush" | "slide" | "buckle";

/**
 * Naprężenie krytyczne wyboczenia (Pa) pręta o smukłości λ = K·L/r (r = √(I/A)): Euler σ_e = π²·E/λ², a gdy σ_e przekracza połowę
 * wytrzymałości na ściskanie `fcPa` (pręt krępy, wyboczenie niesprężyste), parabola Johnsona σ = fc·(1 − fc/(4·σ_e)). Ciągła w σ_e = fc/2,
 * a dla λ → 0 daje `fcPa`. Jedno prawo dla słupa, ściany, deski i pręta; smukłość z geometrii kawałka, nie z progu.
 */
export function bucklingStressPa(youngPa: number, fcPa: number, slenderness: number): number {
  if (!(slenderness > 0) || !(youngPa > 0)) return fcPa;
  const sigE = (Math.PI * Math.PI * youngPa) / (slenderness * slenderness);
  return sigE >= fcPa / 2 ? fcPa * (1 - fcPa / (4 * sigE)) : sigE;
}

export interface SectionCheck {
  /** Największy z ilorazów naprężenie/wytrzymałość (> 1: przekrój zawodzi). */
  ratio: number;
  mode: SectionFailure;
  /** Naprężenie i wytrzymałość (Pa) rozstrzygającego kryterium. */
  sigma: number;
  strength: number;
  stresses: SectionStresses;
}

/**
 * Sprawdzenie przekroju: rozciąganie (zginanie + ścinanie), zgniatanie i poślizg to ta sama funkcja dla
 * ścian, słupów, wsporników i zawiasów kawałków. `mode` mówi, które kryterium przesądziło (do diagnostyki i skutków).
 * `compStrengthPa` (opcjonalnie): wytrzymałość na ściskanie przekroju złożonego, gdy materiał dominujący ją zaniża.
 */
export function sectionCheck(m: Pick<Material, "flexMPa" | "crossFlexMPa" | "holdMPa" | "brittleness" | "compMPa" | "crossCompMPa" | "friction"> | undefined, grain: number, normal: { x: number; y: number; z: number }, area: number, depth: number, load: SectionLoad, compStrengthPa?: number, damage = 0, tensStrengthPa?: number, bucklePa?: number): SectionCheck {
  const st = sectionStresses(area, depth, load, m?.friction ?? DEFAULT_FRICTION);
  const dmg = Math.min(1, Math.max(0, damage));
  // `tensStrengthPa` (przekrój złożony, np. żelbet) już zawiera uszkodzenie liczone per materiał (`compositeTensionPa`).
  const ft = tensStrengthPa ?? fieldStrengthPa(m, grain, normal, dmg);
  // Przekrój złożony (ściana szkieletowa: słupki, wełna, płyty) niesie ściskanie elementami równolegle: wytrzymałość ważona udziałem.
  const fc = (compStrengthPa ?? sectionCompStrengthPa(m, grain, normal)) * (1 - FIELD_DAMAGE_COMP_LOSS * dmg);
  const rT = st.tension / ft;
  const rC = st.compression / fc;
  // Wyboczenie: ściskanie osiowe N/A względem naprężenia krytycznego (zależnego od smukłości), plus zginanie M/Z względem fc (zależność liniowa).
  // Dotyczy tylko ściskania osiowego: bez N (czyste zginanie, wspornik) wyboczenia nie ma.
  const sn = load.axial / Math.max(area, 1e-12);
  if (bucklePa !== undefined && sn < 0) {
    const bend = Math.abs(load.moment) / ((area * Math.max(depth, 1e-4)) / 6);
    const crit = bucklePa * (1 - FIELD_DAMAGE_COMP_LOSS * dmg); // `bucklePa` liczone z wytrzymałości bez uszkodzeń pola
    const rB = -sn / crit + bend / fc;
    if (rB > rC && rB > rT) {
      // Wyboczenie sprężyste (Euler) to osobny tryb; krępy pręt (Johnson, σ_cr ≥ fc/2) zawodzi zgniataniem materiału.
      const elastic = bucklePa < 0.5 * (compStrengthPa ?? sectionCompStrengthPa(m, grain, normal));
      return { ratio: rB, mode: elastic ? "buckle" : "crush", sigma: -sn + bend, strength: elastic ? crit : fc, stresses: st };
    }
  }
  if (rC > rT) return { ratio: rC, mode: "crush", sigma: st.compression, strength: fc, stresses: st };
  // Rozciąganie przesądza „poślizg”, gdy ścinanie netto jest większą częścią naprężenia zastępczego niż zginanie.
  const slide = 3 * st.shear * st.shear > st.tension * st.tension * 0.5;
  return { ratio: rT, mode: slide ? "slide" : "tension", sigma: st.tension, strength: ft, stresses: st };
}

/** Materiał plastyczny (stal, tworzywa) nie ma mikropęknięć od wybuchu tak jak kruchy beton: uszkodzenie pola obniża jego rozciąganie proporcjonalnie do kruchości. */
export const DUCTILE_BRITTLENESS = 0.3;

/** Udział materiału w przekroju złożonym: `weight` = liczba węzłów, `m` = materiał (E z `joint.youngGPa`). */
export interface SectionPart {
  m: Pick<Material, "flexMPa" | "crossFlexMPa" | "holdMPa" | "brittleness" | "joint"> | undefined;
  weight: number;
}

/**
 * Wytrzymałość na rozciąganie/zginanie przekroju ZŁOŻONEGO (Pa): elementy dzielą obciążenie proporcjonalnie do sztywności E·A (przekrój
 * sprowadzony do jednego materiału), więc stal w betonie (E 200 vs 30 GPa) niesie wielokrotnie więcej rozciągania niż sam beton, a wełna
 * w ścianie szkieletowej nic nie wnosi (E ≈ 0,01 GPa). Uszkodzenie z pola (`damage` 0..1) obniża każdy materiał osobno: kruchy pęka,
 * plastyczny prawie nie. Dla jednego materiału wynik = `fieldStrengthPa`. Osłabia tylko uszkodzenie z pola (AF2: bez założonej strefy zniszczenia).
 */
export function compositeTensionPa(parts: SectionPart[], grain: number, normal: { x: number; y: number; z: number }, damage = 0): number {
  const dmg = Math.min(1, Math.max(0, damage));
  let num = 0, den = 0;
  for (const { m, weight } of parts) {
    if (weight <= 0) continue;
    const E = Math.max(1e-3, m?.joint?.youngGPa ?? 10);
    const duct = Math.min(1, (m?.brittleness ?? 0.5) / DUCTILE_BRITTLENESS);
    num += E * weight * sectionStrengthPa(m, grain, normal) * (1 - FIELD_DAMAGE_TENSION_LOSS * dmg * duct);
    den += E * weight;
  }
  return den > 0 ? num / den : 0;
}

/** Brak danych o wytrzymałości doraźnej: stosunek do granicy plastyczności. */
export const DEFAULT_ULTIMATE_RATIO = 1.3;
/** Współczynnik kształtu przekroju prostokątnego: M_p = 1,5 · M_y (cały przekrój płynie, nie tylko włókno skrajne). */
export const RECT_SHAPE_FACTOR = 1.5;

/**
 * Umocnienie odkształceniowe przegubu plastycznego: nośność rośnie liniowo od M_p (granica plastyczności) do M_p·f_u/f_y (wytrzymałość doraźna) wraz z kątem
 * obrotu plastycznego, który osiąga wartość `HARDEN_ROT_RAD`. Oszacowanie: odkształcenie graniczne stali ε_u ≈ 15% przy długości przegubu rzędu wysokości
 * przekroju daje obrót ≈ 2·ε_u ≈ 0,3 rad. Wspólne dla gry (`FragmentSystem.updateJoint`) i teorii poziomu L5.
 */
export const HARDEN_ROT_RAD = 0.3;
export function hardeningFactor(yieldPa: number, ultimatePa: number, plasticRotRad: number): number {
  if (!(yieldPa > 0) || !(ultimatePa > yieldPa)) return 1;
  return 1 + (ultimatePa / yieldPa - 1) * Math.min(1, Math.max(0, plasticRotRad) / HARDEN_ROT_RAD);
}

/**
 * Wykorzystanie nośności plastycznej przekroju prostokątnego (materiał ciągliwy, bez umocnienia: M_p; z umocnieniem `hardeningFactor`): M/M_p + (N/N_y)² ≤ 1,
 * M_p = 1,5·f_y·Z, Z = A·h/6. Powyżej 1 tworzy się przegub plastyczny: przekrój obraca się, nie niosąc więcej (kawałek zwisa i zgina się),
 * a pęka dopiero przy wytrzymałości doraźnej (`ductileRupture`) albo po dużym kącie (`maxBendRad`).
 */
export function plasticRatio(area: number, depth: number, axial: number, moment: number, yieldPa: number): number {
  if (!(area > 0) || !(yieldPa > 0)) return 0;
  const z = area * depth / 6;
  const n = Math.abs(axial) / (area * yieldPa);
  return Math.abs(moment) / (RECT_SHAPE_FACTOR * yieldPa * z) + n * n;
}

/** Zerwanie ciągliwego przekroju: rozciąganie osiowe ponad wytrzymałość doraźną (zginanie samo nie zrywa, tylko obraca przegub). */
export function ductileRupture(area: number, axial: number, ultimatePa: number): number {
  return area > 0 && axial > 0 && ultimatePa > 0 ? axial / (area * ultimatePa) : 0;
}

/**
 * Zdolność obrotu przegubu plastycznego maleje z osiowym rozciąganiem: część odkształcenia granicznego zużywa już rozciąganie, więc na zginanie zostaje
 * (1 − N/N_u) · `maxBendRad` (N/N_u = `ductileRupture`, 0 bez rozciągania, 1 przy zerwaniu). Przegub pęka, gdy obrót plastyczny przekroczy tę wartość.
 */
export function ductileRotationCapacity(maxBendRad: number, tensionUtilization: number): number {
  return maxBendRad * Math.max(0, 1 - Math.min(1, Math.max(0, tensionUtilization)));
}

/** Stosunek bezwładności zastępczej pierwszego modu giętnego wspornika (masa zastępcza 33/140·m wg Rayleigha, ramię L) do sztywnego obrotu wokół zawiasu (m·L²/3). */
export const RAYLEIGH_INERTIA = (33 / 140) * 3;

/**
 * Pulsacja (rad/s) pierwszego modu wspornika zastąpionego sztywnym kawałkiem na sprężynie obrotowej w zawiasie: k_θ = 3·E·I/L, bezwładność kawałka
 * względem zawiasu `inertiaHinge` (kg·m²) skorygowana o kształt modu (`RAYLEIGH_INERTIA`). Dla jednorodnego pręta (I_h = m·L²/3) daje
 * ω = 3,57·√(E·I/(m·L³)), tj. wzór dokładny 3,516·√(E·I/(m·L³)) z błędem 1,6%.
 */
export function hingeOmega(youngPa: number, iSection: number, reachM: number, inertiaHinge: number): number {
  return Math.sqrt((3 * youngPa * iSection) / (reachM * inertiaHinge * RAYLEIGH_INERTIA));
}
