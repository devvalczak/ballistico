/**
 * Ogień i temperatura (czysty rdzeń): krzywa pożaru ISO 834, wymiana ciepła z gazów na powierzchnię, spadek wytrzymałości z temperaturą
 * (EN 1993-1-2 stal, EN 1992-1-2 beton, EN 1995-1-2 drewno) i zwęglanie drewna. Dane materiałowe (`Material.fire`) są w `data/materials.json`.
 */
import type { Material } from "./types";

export const AMBIENT_C = 20;
/** Stała Stefana–Boltzmanna (W/(m²·K⁴)). */
export const STEFAN_BOLTZMANN = 5.67e-8;
/** Współczynnik przejmowania ciepła przez konwekcję w pożarze normowym (EN 1991-1-2): 25 W/(m²·K). */
export const CONVECTION_W_M2K = 25;
/** Emisyjność wypadkowa powierzchni i płomienia (EN 1993-1-2 §2.2: ε_m·ε_f = 0,7·1,0). */
export const EMISSIVITY = 0.7;

/** Temperatura gazów w pożarze normowym ISO 834 (°C) po `tMin` minutach: 20 + 345·log10(8·t + 1). */
export function iso834C(tMin: number): number {
  return AMBIENT_C + 345 * Math.log10(8 * Math.max(0, tMin) + 1);
}

/** Interpolacja liniowa tabeli (temperatura °C, współczynnik); poza zakresem wartość skrajna. */
export function interpTable(table: ReadonlyArray<readonly [number, number]>, tempC: number): number {
  if (table.length === 0) return 1;
  if (tempC <= table[0]![0]) return table[0]![1];
  for (let i = 1; i < table.length; i++) {
    const [t1, k1] = table[i]!;
    if (tempC <= t1) {
      const [t0, k0] = table[i - 1]!;
      return k0 + ((k1 - k0) * (tempC - t0)) / (t1 - t0);
    }
  }
  return table[table.length - 1]![1];
}

/** Współczynnik wytrzymałości materiału w temperaturze `tempC` (1 = bez spadku; materiał bez tabeli nie traci wytrzymałości). */
export function fireStrengthFactor(m: Pick<Material, "fire"> | undefined, tempC: number): number {
  const t = m?.fire?.strengthTable;
  return t ? interpTable(t, tempC) : 1;
}

/** Współczynnik modułu sprężystości w temperaturze `tempC` (`youngTable`; bez niej jak wytrzymałość). */
export function fireYoungFactor(m: Pick<Material, "fire"> | undefined, tempC: number): number {
  const t = m?.fire?.youngTable ?? m?.fire?.strengthTable;
  return t ? interpTable(t, tempC) : 1;
}

/** Ciepło właściwe (J/(kg·K)) w temperaturze `tempC`: tabela `specificHeatTable` albo stała `specificHeatJkgK` (bez danych 900). */
export function specificHeatAt(m: Pick<Material, "fire"> | undefined, tempC: number): number {
  const t = m?.fire?.specificHeatTable;
  return t ? interpTable(t, tempC) : m?.fire?.specificHeatJkgK ?? 900;
}

/**
 * Strumień ciepła z gazów (temperatura `gasC`) na powierzchnię o temperaturze `surfC` (W/m²): konwekcja + promieniowanie (EN 1991-1-2 §3.1):
 * q = α_c·(θ_g − θ_s) + ε·σ·((θ_g + 273)⁴ − (θ_s + 273)⁴).
 */
export function surfaceHeatFlux(gasC: number, surfC: number): number {
  const g = gasC + 273.15, s = surfC + 273.15;
  return CONVECTION_W_M2K * (gasC - surfC) + EMISSIVITY * STEFAN_BOLTZMANN * (g ** 4 - s ** 4);
}

/**
 * Nagrzewanie stalowego przekroju niechronionego (EN 1993-1-2 §4.2.5.1, model skupiony): dθ/dt = (A_m/V)/(c·ρ)·q.
 * `sectionFactor` = A_m/V (1/m) pola nagrzewanego obwodu do objętości. Zwraca przyrost temperatury (K) w kroku `dtS`.
 */
export function lumpedHeatingStepK(sectionFactor: number, steelC: number, gasC: number, dtS: number, cJkgK = 600, rhoKgM3 = 7850): number {
  return (sectionFactor / (cJkgK * rhoKgM3)) * surfaceHeatFlux(gasC, steelC) * dtS;
}

/** Głębokość zwęglenia drewna iglastego (m) po czasie `tS` w pożarze normowym: d = β₀·t, β₀ = 0,65 mm/min (EN 1995-1-2 tab. 3.1). */
export const CHAR_RATE_M_PER_S = 0.65e-3 / 60;
export function charDepthM(tS: number): number {
  return CHAR_RATE_M_PER_S * Math.max(0, tS);
}
