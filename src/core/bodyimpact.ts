// Uderzenie bryły (gruzu, belki) w stojącą postać: popęd w styku, przewrócenie i śmiertelność uderzenia tępego. Czyste, bez DOM i Three.js.
// Wspólne dla zombie i gracza; opis i źródła: docs/BALLISTICS.md „Bryła uderza w postać”.

export type BluntRegion = "head" | "thorax" | "abdomen" | "limbs";

/**
 * Prawdopodobieństwo śmierci po uderzeniu tępym o energii E w strefę ciała: rozkład log-normalny przez dwa punkty modelu szwajcarskiego z NATO
 * AASTP-4, odczytane z tabeli 2 w van der Voort i in. (TNO, 2026): 79 J → 20 / 5 / 0,1 / 0,01%, 300 J → 99,9 / 70 / 50 / 10%
 * (głowa / klatka piersiowa / brzuch / kończyny). `e50` i `s` to te same punkty zapisane jako mediana (J) i odchylenie ln E.
 */
export const BLUNT: Record<BluntRegion, { e50: number; s: number }> = {
  head: { e50: 105.1, s: 0.3394 },
  thorax: { e50: 217.3, s: 0.6151 },
  abdomen: { e50: 300, s: 0.4317 },
  limbs: { e50: 604.9, s: 0.5474 },
};
export function bluntLethality(region: BluntRegion, energyJ: number): number {
  if (energyJ <= 0) return 0;
  const { e50, s } = BLUNT[region];
  return normCdf(Math.log(energyJ / e50) / s);
}

/** Dystrybuanta rozkładu normalnego (Abramowitz i Stegun 26.2.17, błąd < 7,5e-8). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const p = 0.3989422804 * Math.exp((-x * x) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

/** Postać jako bryła: masa, wysokość środka masy nad stopami, moment bezwładności względem niego (pręt jednorodny m·H²/12). */
export interface ActorBody { massKg: number; comM: number; inertia: number }
export const standingBody = (massKg: number, heightM: number): ActorBody => ({ massKg, comM: 0.55 * heightM, inertia: (massKg * heightM * heightM) / 12 });

/**
 * Popęd styku plastycznego (bez odbicia: ciało człowieka pochłania uderzenie) i energia stracona w styku. `vn` = prędkość zbliżania (m/s),
 * `invBody` = odwrotność masy efektywnej bryły w punkcie styku (1/kg), `hM` = wysokość uderzenia nad stopami. Postać też jest bryłą:
 * trafiona z boku daleko od środka masy ustępuje łatwiej (`side` = pozioma część kierunku, 0–1); cios z góry idzie wzdłuż kręgosłupa, bez ramienia.
 */
export function actorContact(vn: number, invBody: number, a: ActorBody, hM: number, side = 1): { impulse: number; energyJ: number } {
  if (vn <= 0) return { impulse: 0, energyJ: 0 };
  const arm = (hM - a.comM) * side, mu = 1 / (invBody + 1 / a.massKg + (arm * arm) / a.inertia);
  return { impulse: mu * vn, energyJ: 0.5 * mu * vn * vn };
}

/**
 * Najmniejszy moment pędu względem stóp (N·m·s), który przewraca postać: odwrócone wahadło musi podnieść środek masy nad krawędź podparcia
 * oddaloną o `baseM`: ½·I·ω² = m·g·(√(l² + b²) − l). Podparcie to połowa stopy (0,12 m: poniżej stoi) albo jeden krok ratunkowy
 * (0,4 m: poniżej tylko się zatacza, powyżej upada).
 */
export function toppleMomentum(a: ActorBody, baseM: number): number {
  const l = a.comM, up = 9.81 * a.massKg * (Math.hypot(l, baseM) - l);
  return Math.sqrt(2 * up * (a.inertia + a.massKg * l * l));
}
export const FOOT_BASE_M = 0.12;
export const STEP_BASE_M = 0.4;

/** Suma ostatnich uderzeń: moment pędu gaśnie w czasie reakcji równowagi (`BALANCE_S`), więc seria drobnych kamieni nie działa jak jedna belka. */
export const BALANCE_S = 0.3;
export class Balance {
  private l = 0;
  constructor(private a: ActorBody) {}
  step(dt: number): void { this.l *= Math.exp(-dt / BALANCE_S); }
  /** `impulse`: pozioma część popędu (N·s). */
  hit(impulse: number, hM: number): "stand" | "stagger" | "fall" {
    this.l += impulse * Math.max(0, hM);
    if (this.l >= toppleMomentum(this.a, STEP_BASE_M)) { this.l = 0; return "fall"; }
    return this.l >= toppleMomentum(this.a, FOOT_BASE_M) ? "stagger" : "stand";
  }
}
