import { G, profileProps, type Profile } from "./profile";

/**
 * Belka swobodnie podparta (L3): wzory podręcznikowe. Rozpiętość L (w świetle podpór: reakcja działa na krawędzi podpory, patrz analiza
 * przekrojów w `world/structure.ts`), ciężar własny q = ρ·A·g, dwie jednakowe siły P/2 w odległości a od podpór (a = L/2 daje jedną siłę P w środku):
 *  M = (P/2)·a + qL²/8,   δ = (P/2)·a·(3L² − 4a²)/(24EI) + 5qL⁴/(384EI)
 * Próba czteropunktowa to a = L/4 (M = PL/8), siła w środku a = L/2 (M = PL/4, δ = PL³/48EI).
 */
export interface SpanInput { densityKgM3: number; youngPa: number; spanM: number; massKg: number; aM: number; strengthPa: number }
export interface SpanResult { momentNm: number; sigmaPa: number; ratio: number; deflM: number; failMassKg: number }

export function simpleBeam(i: SpanInput & { profile: Profile }): SpanResult {
  const p = profileProps(i.profile);
  return simpleBeamOnProps(i, p.area, p.inertia, p.section);
}
/** To samo na gotowych właściwościach przekroju (np. policzonych z komórek pola). */
export function simpleBeamOnProps(i: SpanInput, area: number, inertia: number, section: number): SpanResult {
  const L = i.spanM, a = i.aM, q = i.densityKgM3 * area * G, P = i.massKg * G;
  const selfM = (q * L * L) / 8;
  const momentNm = (P / 2) * a + selfM;
  const sigmaPa = momentNm / section;
  const deflM = ((P / 2) * a * (3 * L * L - 4 * a * a) / 24 + (5 * q * L ** 4) / 384) / (i.youngPa * inertia);
  const failMassKg = Math.max(0, (2 * (i.strengthPa * section - selfM)) / (G * a));
  return { momentNm, sigmaPa, ratio: sigmaPa / i.strengthPa, deflM, failMassKg };
}
