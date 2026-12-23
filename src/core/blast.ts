/**
 * Wybuch: energia głowicy rozchodzi się kulisto i niszczy materiał tak samo jak pocisk, czyli kosztem zależnym od wytrzymałości
 * (`strengthJPerCm3`, wybijanie jak przy udarze: objętość = SPALL_FACTOR·E/wytrzymałość). Czyste funkcje (SI), bez renderowania.
 *
 * Model promieni: energię dzielimy na N promieni o równych kątach bryłowych. Promień niesie e₀ = η·E/N i traci energię na
 * każdym kroku przez materiał: koszt = (wytrzymałość na m³) · (objętość stożka 4π r²/N · krok). Rozchodzenie się fali (1/r²)
 * wynika więc z geometrii (stożek rośnie z r²), a osłanianie z tego, że promień zużyty na bliższy materiał nie dotrze dalej.
 */
import { SPALL_FACTOR } from "./collision";

/** Ułamek energii głowicy przekazany otoczeniu jako udar (reszta: ciepło, światło, rozchodzenie w powietrzu). */
export const BLAST_COUPLING = 0.7;
/** Prędkość dźwięku w powietrzu (m/s): fala wybuchu niesie pęd = energia/c. */
export const AIR_SOUND_SPEED = 343;
export const BLAST_RAYS = 1500;

const dirCache = new Map<number, Float64Array>();
/** N jednostkowych kierunków rozłożonych równomiernie po sferze (spirala Fibonacciego); deterministyczne. */
export function blastDirections(n: number = BLAST_RAYS): Float64Array {
  const hit = dirCache.get(n);
  if (hit) return hit;
  const out = new Float64Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = golden * i;
    out[i * 3] = Math.cos(a) * r;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = Math.sin(a) * r;
  }
  dirCache.set(n, out);
  return out;
}

/** Energia (J) na jeden promień. */
/** Udział energii wybuchu niesiony przez falę powierzchniową (rozpad kruchych spoin, strefa spękań); reszta idzie w promienie kruszące. */
export const BLAST_SURFACE_SHARE = 0.25;

export function energyPerRay(blastEnergyJ: number, n: number = BLAST_RAYS): number {
  return (BLAST_COUPLING * blastEnergyJ * (1 - BLAST_SURFACE_SHARE)) / n;
}

/** Koszt (J) zniszczenia kroku `step` (m) promienia na odległości `r` w materiale o wytrzymałości `strengthJPerCm3`. */
export function blastStepCost(strengthJPerCm3: number, r: number, step: number, n: number = BLAST_RAYS): number {
  const volume = ((4 * Math.PI * r * r) / n) * step; // m³ stożka
  const jPerM3 = (strengthJPerCm3 * 1e6) / SPALL_FACTOR;
  return jPerM3 * volume;
}

/** Gęstość energii fali (J/m²) na odległości r od środka wybuchu. */
export function blastFluence(blastEnergyJ: number, r: number): number {
  return (BLAST_COUPLING * blastEnergyJ) / (4 * Math.PI * Math.max(r, 1e-3) ** 2);
}

/**
 * Energia fali (J) padająca na tarczę o polu `area` prostopadłą do kierunku od ładunku, w odległości r. Tarcza zajmuje ułamek
 * kąta bryłowego (1 − cos α)/2, gdzie tan α = R/r. Dla małej tarczy daje to F·A, ale dla ściany szerszej niż jej odległość od
 * ładunku F·A mocno przeszacowuje (większość tarczy leży dalej, gdzie F jest dużo mniejsze).
 */
export function blastIncidentEnergy(blastEnergyJ: number, r: number, area: number): number {
  const R = Math.sqrt(area / Math.PI);
  const d = Math.max(r, 1e-3);
  return BLAST_COUPLING * blastEnergyJ * 0.5 * (1 - d / Math.hypot(d, R));
}

/**
 * Impuls fali padającej (Pa·s) w odległości r: całka profilu Friedlandera (b = 1) z `airOverpressurePa` i `airPositiveDurationS`,
 * i_s = P_s·t_d·∫₀¹(1−x)e^(−x)dx = P_s·t_d/e (AF15). Sprawdzenie: 1 kg TNT naziemnie, Z = 1 m/kg^(1/3): ok. 190 kPa·ms.
 */
export function blastIncidentImpulse(blastEnergyJ: number, r: number): number {
  return (airOverpressurePa(blastEnergyJ, r) * airPositiveDurationS(blastEnergyJ, r)) / Math.E;
}

/**
 * Impuls (Pa·s), od którego zarysowana ściana niezbrojona przewraca się z płaszczyzny (2026-12-22). Po zarysowaniu mur nie traci nośności do zera:
 * pracuje jak sztywne bloki obracające się na rysach (rocking), a niestateczność następuje przy wychyleniu rzędu grubości ściany t
 * (Doherty, Griffith, Lam, Wilson 2002, „Displacement-based seismic analysis for out-of-plane bending of unreinforced masonry walls”).
 * Krótki impuls I nadaje ścianie o masie m na m² prędkość I/m i energię I²/(2m); praca ciężaru do wychylenia o t to ok. m·g·t/2.
 * Przewrócenie, gdy I²/(2m) > m·g·t/2, czyli I > m·√(g·t). Bez nacisku z góry (ściana tylko z ciężarem własnym), więc to dolna granica.
 */
export function rockingCollapseImpulse(massPerAreaKgM2: number, thicknessM: number): number {
  return massPerAreaKgM2 * Math.sqrt(9.81 * Math.max(thicknessM, 0));
}
/** Impuls fazy dodatniej (Pa·s) przebiegu Friedlandera o szczycie `peakPa` i czasie `durationS` (b = 1): P·t_d/e. */
export function friedlanderImpulse(peakPa: number, durationS: number): number {
  return (peakPa * durationS) / Math.E;
}

/** Prędkość frontu fali (m/s) przy nadciśnieniu P_s (Rankine–Hugoniot, γ = 1,4): U = c₀·√(1 + 6P_s/(7p₀)). */
export const shockSpeedMs = (ps: number): number => AIR_SOUND_SPEED * Math.sqrt(1 + (6 * Math.max(0, ps)) / (7 * 101325));
/** Prędkość gazu za frontem (m/s): u = 5P_s/(7p₀)·c₀/√(1 + 6P_s/(7p₀)). Ciało niesione falą nie przekroczy tej prędkości. */
export const shockParticleSpeedMs = (ps: number): number => ((5 * Math.max(0, ps)) / (7 * 101325)) * AIR_SOUND_SPEED / Math.sqrt(1 + (6 * Math.max(0, ps)) / (7 * 101325));
/** Szczytowe ciśnienie dynamiczne (Pa): q = 5P_s²/(2(P_s + 7p₀)). */
export const dynamicPressurePa = (ps: number): number => (5 * ps * ps) / (2 * (ps + 7 * 101325));
/** ∫₀¹(1−x)²e^(−2x)dx: kształt impulsu ciśnienia dynamicznego (zanika szybciej niż nadciśnienie). */
const DYNAMIC_IMPULSE_SHAPE = 0.1903;

/**
 * Pęd (N·s), jaki fala nadaje swobodnemu ciału o przekroju `area` (m², widzianym od ładunku) w odległości r (AF15, zamiast E/c i 5% energii):
 * nadwyżka odbita na przedniej ścianie (R − 1)·P_s działa do oczyszczenia t_c = 3S/U (S = połowa boku przekroju; UFC 3-340-02),
 * tył i boki dostają ciśnienie padające, więc netto zostaje (R − 1)·P_s·min(t_c, t_d)/2 plus opór C_d·i_q (C_d = 1).
 * Pole: kąt bryłowy tarczy Ω·r² (szeroka ściana blisko ładunku nie dostaje i·A, bo jej brzegi leżą dalej).
 */
export function blastBodyImpulse(blastEnergyJ: number, r: number, area: number): number {
  const d = Math.max(r, 1e-3);
  const ps = airOverpressurePa(blastEnergyJ, d), td = airPositiveDurationS(blastEnergyJ, d);
  const R = Math.sqrt(area / Math.PI);
  const aEff = 2 * Math.PI * (1 - d / Math.hypot(d, R)) * d * d;
  const tc = (3 * 0.5 * Math.sqrt(area)) / shockSpeedMs(ps);
  const perArea = ((reflectionFactor(ps) - 1) * ps * Math.min(tc, td)) / 2 + dynamicPressurePa(ps) * td * DYNAMIC_IMPULSE_SHAPE;
  return perArea * aEff;
}

/** Prędkość (m/s), jaką fala nadaje swobodnemu ciału o masie `mass` i przekroju `area` na odległości r: pęd / masa, najwyżej prędkość gazu za frontem. */
export function blastBodyVelocity(blastEnergyJ: number, r: number, area: number, mass: number): number {
  return Math.min(blastBodyImpulse(blastEnergyJ, r, area) / Math.max(mass, 1e-6), shockParticleSpeedMs(airOverpressurePa(blastEnergyJ, Math.max(r, 1e-3))));
}

/** Promień (m), na którym pojedynczy promień o energii e₀ wyczerpuje się w jednorodnym materiale (półnieskończony ośrodek, krok → 0). */
export function blastReach(blastEnergyJ: number, strengthJPerCm3: number, n: number = BLAST_RAYS): number {
  const jPerM3 = (strengthJPerCm3 * 1e6) / SPALL_FACTOR;
  return Math.cbrt((3 * n * energyPerRay(blastEnergyJ, n)) / (4 * Math.PI * jPerM3));
}

/**
 * Pęknięcia: promień, któremu zabrakło energii na kruszenie, nie umiera od razu. Dalej niesie energię przez materiał jako fala
 * pękająca: na każdym kroku płaci tylko ułamek kosztu kruszenia i zostawia uszkodzenie (e/koszt, 1 = blisko zniszczenia).
 * Stąd strefa spękań wokół krateru, która maleje z odległością.
 */
export const CRACK_COST_RATIO = 0.1;

/** Uszkodzenie poniżej tego progu jest pomijane: obniża wytrzymałość o kilka procent i jest niewidoczne, a kosztowałoby przebudowę siatki setek chunków. */
export const DAMAGE_MIN = 0.05;

/**
 * Odprysk od tyłu (spalling): fala, która dotarła do wolnej powierzchni z niewykorzystaną energią, odbija się jako rozciąganie
 * i wyrywa materiał tuż przed tą powierzchnią. Koszt wyrwania = koszt kruszenia × (wytrzymałość na rozciąganie / ściskanie),
 * więc kruchy materiał (cegła ≈ 0,17, beton ≈ 0,1) odpryskuje głęboko, a ciągliwy (drewno, stal ≈ 1) wcale.
 */
export function tensileRatio(m: { flexMPa?: number; holdMPa?: number; compMPa?: number } | undefined): number {
  const flex = m?.flexMPa ?? m?.holdMPa;
  const comp = m?.compMPa ?? (flex !== undefined ? flex * 5 : undefined);
  if (flex === undefined || comp === undefined || comp <= 0) return 0.2;
  return Math.min(1, Math.max(0.05, flex / comp));
}

/**
 * Uszkodzenie od fali padającej na powierzchnię (etap „fluencji”, `world/blast.ts`). Fala niesie gęstość energii F = η·E/(4π r²)
 * (J/m²). Warstwa materiału o grubości `BLAST_LAYER` pęka, gdy F przekroczy jej energię pękania na powierzchnię:
 * F_c = (wytrzymałość/`SPALL_FACTOR`) · (rozciąganie/ściskanie) · BLAST_LAYER. Zaprawa (rozciąganie 0,3 MPa) pęka więc dużo dalej
 * niż cegła, a stal prawie wcale. W głąb materiału fala słabnie wykładniczo (`BLAST_DECAY`).
 */
export const BLAST_LAYER = 0.03;
export const BLAST_DECAY = 0.25;
/** Stosunek fluencji do energii pękania, od którego kruchy materiał (crumble/powder) rozpada się w pył zamiast tylko pękać. */
export const BLAST_PULVERIZE = 20;

/**
 * Uszkodzenie powierzchni od fali w powietrzu (2026-12-22, zastępuje kryterium energii pękania 3 cm warstwy, które przy PG-7 dawało pełne uszkodzenie
 * w kuli o promieniu 1,5–2 m). Faza dodatnia fali trwa milisekundy, a fala naprężeń przechodzi przez ścianę w ok. 0,1 ms, więc lico jest obciążone
 * quasi-statycznie ciśnieniem odbitym p_r: materiał ściskany, bez odbicia rozciągania od tylnej powierzchni (odprysk liczą promienie, nie ten etap).
 * Mikropęknięcia w betonie i murze zaczynają się przy ok. 30–50% wytrzymałości na ściskanie (Neville, „Properties of Concrete”: początek
 * pękania na styku kruszywa przy ok. 30% f_c), zgniecenie przy f_c. Stąd uszkodzenie 0 przy p/f_c = `MICROCRACK_ONSET`, 1 przy p/f_c = 1, a rozkruszenie
 * powyżej `BLAST_CRUSH_RATIO`. W głąb ciśnienie słabnie wykładniczo (`BLAST_DECAY`).
 */
export const MICROCRACK_ONSET = 0.3;
export const BLAST_CRUSH_RATIO = 1;
/** Wytrzymałość na ściskanie (Pa): `compMPa`, bez danych 5 × zginanie, bez niczego 10 MPa. */
export function compressiveStrengthPa(m: { compMPa?: number; flexMPa?: number; holdMPa?: number } | undefined): number {
  return ((m?.compMPa ?? ((m?.flexMPa ?? m?.holdMPa) !== undefined ? 5 * (m?.flexMPa ?? m?.holdMPa)! : 10)) * 1e6);
}
/** Stosunek ciśnienia na głębokości `depth` pod licem do wytrzymałości na ściskanie. */
export function surfacePressureRatio(pressurePa: number, compPa: number, depth: number): number {
  return (pressurePa * Math.exp(-Math.max(depth, 0) / BLAST_DECAY)) / Math.max(compPa, 1);
}
/** Uszkodzenie 0..1 z `surfacePressureRatio`: liniowo od progu mikropęknięć do zgniecenia. */
export function pressureDamage(ratio: number): number {
  return Math.min(1, Math.max(0, (ratio - MICROCRACK_ONSET) / (1 - MICROCRACK_ONSET)));
}

/** Energia pękania na powierzchnię (J/m²) materiału o wytrzymałości `strengthJPerCm3` i stosunku rozciąganie/ściskanie `tensile`. */
export function crackFluence(strengthJPerCm3: number, tensile: number): number {
  return ((strengthJPerCm3 * 1e6) / SPALL_FACTOR) * tensile * BLAST_LAYER;
}

/** Uszkodzenie (bez ograniczenia do 1; ≥ BLAST_PULVERIZE oznacza rozpad) na głębokości `depth` pod powierzchnią trafioną falą o fluencji `fluence`. */
export function surfaceDamageRatio(fluence: number, crackFl: number, depth: number): number {
  return (fluence * Math.exp(-Math.max(depth, 0) / BLAST_DECAY)) / Math.max(crackFl, 1e-9);
}

/**
 * Chmura pyłu po wybuchu. Sproszkowany materiał (objętość `powderM3`, m³ litej bryły) spulchnia się i zawisa w powietrzu:
 * objętość chmury = objętość materiału × `DUST_BULKING`. Zwraca promień chmury (m) i liczbę kłębów do narysowania.
 */
export const DUST_BULKING = 60;

/** Jaka część rozkruszonego materiału staje się pyłem (reszta to gruz i odłamki): proszek w całości, kruchy materiał w ok. 30%, reszta wcale. */
export function powderFraction(fracture: string | undefined): number {
  return fracture === "powder" ? 1 : fracture === "crumble" ? 0.3 : fracture === "shatter" ? 0.05 : 0;
}
export function dustCloud(powderM3: number): { radius: number; puffs: number } {
  if (powderM3 <= 0) return { radius: 0, puffs: 0 };
  const radius = Math.cbrt((3 * powderM3 * DUST_BULKING) / (4 * Math.PI));
  return { radius, puffs: Math.min(60, Math.max(2, Math.round(2 + 55 * Math.cbrt(powderM3)))) };
}

/** Dym (gorące gazy) z ładunku o energii `blastEnergyJ`: promień chmury (m) rośnie z pierwiastkiem sześciennym energii. */
export function smokeCloud(blastEnergyJ: number): { radius: number; puffs: number } {
  const k = Math.cbrt(Math.max(blastEnergyJ, 0) / 1e6);
  return { radius: 0.9 * k, puffs: Math.min(60, Math.max(6, Math.round(24 * k))) };
}

/** Energia 1 kg trotylu (J): przelicznik ładunku na równoważnik TNT do wzorów nadciśnienia. */
export const TNT_J_PER_KG = 4.184e6;

/** Wybuch na powierzchni (ziemia, ściana) odbija falę do półprzestrzeni: równoważny ładunek swobodny jest 1,8× większy (Kingery–Bulmash, Kinney–Graham). */
export const SURFACE_BURST_FACTOR = 1.8;

/**
 * Nadciśnienie padającej fali w powietrzu (Pa) w odległości r (m) od ładunku o energii `blastEnergyJ` leżącego na powierzchni.
 * Wzór Kinneya–Grahama (1985): Ps = p0 · 808·[1+(Z/4,5)²] / √([1+(Z/0,048)²]·[1+(Z/0,32)²]·[1+(Z/1,35)²]), Z = r/W^(1/3)
 * (m/kg^(1/3)), W = 1,8 · masa TNT (wybuch naziemny). Obowiązuje w całym zakresie Z (zastąpił wzór Millsa, który w polu bliskim
 * zawyżał ciśnienie 1,5–2×, a w dalekim zaniżał względem wybuchu naziemnego o 15–25%). Poniżej Z = 0,3 trzymamy wartość z Z = 0,3.
 */
export function airOverpressurePa(blastEnergyJ: number, r: number): number {
  const w = (SURFACE_BURST_FACTOR * Math.max(blastEnergyJ, 1)) / TNT_J_PER_KG;
  const z = Math.max(r / Math.cbrt(w), 0.3);
  const num = 808 * (1 + (z / 4.5) ** 2);
  const den = Math.sqrt((1 + (z / 0.048) ** 2) * (1 + (z / 0.32) ** 2) * (1 + (z / 1.35) ** 2));
  return (num / den) * 101325;
}

/** Czas dojścia fali do odległości r (s): prędkość dźwięku (przy słabej fali), bo to wystarcza do kolejności zdarzeń. */
export const airArrivalS = (r: number): number => r / AIR_SOUND_SPEED;

/**
 * Współczynnik odbicia normalnego fali od sztywnej przegrody (Rankine–Hugoniot, gaz doskonały γ = 1,4):
 * P_r/P_s = 2·(7p₀ + 4P_s)/(7p₀ + P_s). Słaba fala ok. 2 (akustycznie), 100 kPa 2,75, granica silnej fali 8 (AF13; wcześniej stała 2).
 */
export function reflectionFactor(incidentPa: number): number {
  const p0 = 101325, ps = Math.max(0, incidentPa);
  return (2 * (7 * p0 + 4 * ps)) / (7 * p0 + ps);
}

/**
 * Ciśnienie na przegrodzie (Pa) przy kącie padania o cosinusie `cosInc` względem normalnej: od padającego (fala ślizgowa, cos = 0) do odbitego
 * normalnie (cos = 1), liniowo w cos. Przybliżenie: pomija odbicie Macha (kąty 40–55°, gdzie P_r bywa wyższe niż normalne).
 */
export function reflectedPressurePa(incidentPa: number, cosInc: number): number {
  return incidentPa * (1 + (reflectionFactor(incidentPa) - 1) * Math.min(1, Math.max(0, cosInc)));
}

/** β prostokątnej płyty swobodnie podpartej pod równomiernym ciśnieniem (Roark, tab. 11.4 przypadek 1a, ν = 0,3): σ_max = β·q·b²/t², b = krótszy bok. */
const ROARK_BETA: ReadonlyArray<readonly [number, number]> = [[1, 0.2874], [1.2, 0.3762], [1.4, 0.453], [1.6, 0.5172], [1.8, 0.5688], [2, 0.6102], [3, 0.7134], [4, 0.741], [5, 0.7476], [1e9, 0.75]];
export function plateBeta(longSideM: number, shortSideM: number): number {
  const r = Math.max(1, Math.max(longSideM, shortSideM) / Math.max(1e-6, Math.min(longSideM, shortSideM)));
  for (let i = 1; i < ROARK_BETA.length; i++) {
    const [r1, b1] = ROARK_BETA[i]!;
    if (r <= r1) { const [r0, b0] = ROARK_BETA[i - 1]!; return b0 + ((b1 - b0) * (r - r0)) / (r1 - r0); }
  }
  return 0.75;
}

/**
 * Równomierne ciśnienie (Pa), przy którym prostokątna płyta swobodnie podparta o krótszym boku `span` i grubości `thickness`
 * przekracza wytrzymałość na zginanie: σ = β·q·(b/t)² (Roark; β z `plateBeta(a, b)`: 0,287 kwadrat … 0,75 pas; AF14, wcześniej stałe 0,5).
 */
export function plateFailurePa(flexStrengthPa: number, thicknessM: number, spanM: number, beta = 0.5): number {
  return (flexStrengthPa * thicknessM * thicknessM) / (beta * Math.max(spanM, 1e-3) ** 2);
}

/**
 * Czas trwania fazy dodatniej fali (s) w odległości r od ładunku leżącego na powierzchni (Kinney–Graham, wybuch naziemny jak w
 * `airOverpressurePa`): t/W^(1/3) = 980·[1+(Z/0,54)^10] / ([1+(Z/0,02)³]·[1+(Z/0,74)^6]·√[1+(Z/6,9)²]) ms/kg^(1/3).
 * Stałe zapisane z pamięci i sprawdzone tylko punktem kontrolnym (Swisdak: ok. 3,4 ms/kg^(1/3) przy Z = 4,5 wobec 2,3 ze wzoru, ±30%).
 */
export function airPositiveDurationS(blastEnergyJ: number, r: number): number {
  const w = (SURFACE_BURST_FACTOR * Math.max(blastEnergyJ, 1)) / TNT_J_PER_KG;
  const z = Math.max(r / Math.cbrt(w), 0.3);
  const ms = (980 * (1 + (z / 0.54) ** 10)) / ((1 + (z / 0.02) ** 3) * (1 + (z / 0.74) ** 6) * Math.sqrt(1 + (z / 6.9) ** 2));
  return (ms * Math.cbrt(w)) / 1000;
}

/**
 * Pulsacja podstawowa (rad/s) prostokątnej płyty a × b swobodnie podpartej: ω = π²·(1/a² + 1/b²)·√(D/(ρ·t)), D = E·t³/(12(1−ν²)).
 */
export function plateNaturalOmega(youngPa: number, rho: number, thicknessM: number, a: number, b: number, poisson = 0.2): number {
  const d = (youngPa * thicknessM ** 3) / (12 * (1 - poisson * poisson));
  return Math.PI ** 2 * (1 / (a * a) + 1 / (b * b)) * Math.sqrt(d / (rho * thicknessM));
}

/**
 * Współczynnik obciążenia dynamicznego układu o jednym stopniu swobody (płyta) pod trójkątnym impulsem o czasie trwania `durationS`:
 * krótki impuls (ω·t_d ≪ 1) działa jak przekazany pęd (ekwiwalent statyczny = I·ω, czyli ω·t_d/2 · p), długi jak obciążenie
 * statyczne z amplifikacją najwyżej 2×.
 */
export function dynamicLoadFactor(omega: number, durationS: number): number {
  return Math.min(2, (omega * durationS) / 2);
}

/** Ciśnienie padające w czasie (profil Friedlandera, b = 1): Ps·(1 − t/t_d)·e^(−t/t_d); po t_d ssanie (faza ujemna). Dla t < 0 zero. */
export function friedlanderPa(peakPa: number, durationS: number, t: number): number {
  if (t < 0) return 0;
  const x = t / durationS;
  return peakPa * (1 - x) * Math.exp(-x);
}

/** Wejście do pomieszczenia: powierzchnia otworu, chwila otwarcia (s od wybuchu) i ciśnienie padające na otwór (szczyt, czas trwania, chwila dojścia fali). */
export interface InteriorOpening { areaM2: number; openS: number; peakPa: number; durationS: number; arrivalS: number }

const GAMMA_P0 = 1.4 * 101325;
const AIR_DENSITY = 1.2;
const DISCHARGE = 0.6;

/**
 * Nadciśnienie wewnątrz zamkniętego pomieszczenia o kubaturze V, napełnianego przez otwory (zbite okna, wyrwane ściany):
 * dp/dt = γ·p0/V · Σ Q, Q = Cd·A·sgn(Δ)·√(2|Δ|/ρ), Δ = p_zewn(t) − p_wewn. Zwraca próbki co `dtS` do `endS`.
 */
export function interiorPressureSeries(volumeM3: number, openings: InteriorOpening[], dtS: number, endS: number): Float64Array {
  const n = Math.ceil(endS / dtS) + 1;
  const out = new Float64Array(n);
  let p = 0;
  for (let i = 1; i < n; i++) {
    const t = i * dtS;
    let q = 0;
    for (const o of openings) {
      if (t < o.openS) continue;
      const d = friedlanderPa(o.peakPa, o.durationS, t - o.arrivalS) - p;
      q += DISCHARGE * o.areaM2 * Math.sign(d) * Math.sqrt((2 * Math.abs(d)) / AIR_DENSITY);
    }
    p += (GAMMA_P0 / volumeM3) * q * dtS;
    out[i] = p;
  }
  return out;
}

/**
 * Odpowiedź płyty (układ o jednym stopniu swobody, ω) na obciążenie netto p(t) = p_zewn(t − arrival) − p_wewn(t): całkowanie numeryczne,
 * zwraca największe obciążenie statyczne równoważne ugięciu (= ρ·t·ω²·|x|max, w Pa). Ogólny przypadek `dynamicLoadFactor`.
 */
export function plateEquivalentPa(omega: number, load: (t: number) => number, endS: number): number {
  return plateResponse(omega, load, endS).peakPa;
}

/** Jak `plateEquivalentPa`, a dodatkowo pierwsza chwila (s), w której obciążenie równoważne ugięciu osiąga `failPa` (Infinity, gdy nie osiąga). */
/**
 * Odpowiedź sprężysto-idealnie plastyczna płyty (układ o jednym stopniu swobody, Biggs 1964 rozdz. 2; UFC 3-340-02 rozdz. 3): opór rośnie liniowo
 * (sztywność ω² na jednostkę masy) do nośności `ruPa`, potem płyta płynie przy stałym oporze i wraca sprężyście. `u` = m·y (jak w `plateResponse`),
 * ugięcie rzeczywiste y = u / `arealKgM2`. `failS`: chwila, w której ugięcie przekracza `limitDeflM` (obrót podpory ponad granicę materiału).
 * Po końcu całkowania płyta, która dalej płynie, zatrzymuje się po drodze v²/(2·r_u) (opór stały).
 */
export function plasticPlateResponse(omega: number, load: (t: number) => number, endS: number, ruPa: number, arealKgM2: number, limitDeflM: number, loadEndS = endS): { maxDeflM: number; failS: number } {
  const dt = Math.min(endS / 400, 0.05 / omega);
  const steps = Math.min(20000, Math.ceil(endS / dt));
  const h = endS / steps;
  const w2 = omega * omega;
  const limitU = limitDeflM * arealKgM2;
  let u = 0, v = 0, up = 0, peak = 0, failS = Infinity, r = 0;
  for (let i = 0; i < steps; i++) {
    const t = i * h;
    r = w2 * (u - up);
    if (r > ruPa) { r = ruPa; up = u - ruPa / w2; } else if (r < -ruPa) { r = -ruPa; up = u + ruPa / w2; }
    v += ((t < loadEndS ? load(t) : 0) - r) * h;
    u += v * h;
    peak = Math.max(peak, Math.abs(u));
    if (failS === Infinity && peak >= limitU) failS = (i + 1) * h;
  }
  if (Math.abs(r) >= ruPa * 0.999 && Math.sign(v) === Math.sign(r) && v !== 0) {
    const extra = Math.abs(u) + (v * v) / (2 * ruPa);
    if (extra > peak) { peak = extra; if (failS === Infinity && peak >= limitU) failS = endS; }
  }
  return { maxDeflM: peak / arealKgM2, failS };
}

export function plateResponse(omega: number, load: (t: number) => number, endS: number, failPa = Infinity, loadEndS = endS): { peakPa: number; failS: number } {
  const dt = Math.min(endS / 400, 0.05 / omega);
  const steps = Math.min(20000, Math.ceil(endS / dt));
  const h = endS / steps;
  let x = 0, v = 0, peak = 0, failS = Infinity;
  // x'' = p(t) − ω²·x (po podzieleniu przez masę powierzchniową; x w jednostkach „Pa/ω²”): sympleksyczny Euler.
  for (let i = 0; i < steps; i++) {
    // Po `loadEndS` obciążenie jest zerowe (drgania swobodne), więc nie wołamy `load` (kilkanaście wykładników na krok przy panelu z 18 punktami).
    const t = i * h;
    v += ((t < loadEndS ? load(t) : 0) - omega * omega * x) * h;
    x += v * h;
    peak = Math.max(peak, Math.abs(omega * omega * x));
    if (failS === Infinity && peak >= failPa) failS = (i + 1) * h;
  }
  return { peakPa: peak, failS };
}
