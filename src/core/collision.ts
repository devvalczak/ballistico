/**
 * Udar (obciążenie dynamiczne): ten sam rachunek przekrojów co dla ciężaru (`section.ts`), tylko siłą zastępczą jest siła
 * hamowania kawałka, a nie jego ciężar. Czyste funkcje (SI), bez zależności od renderowania.
 *
 * Kawałek za przekrojem, który zderza się z przeszkodą z prędkością v, jest hamowany przez przekrój jak wspornik
 * (sprężyna o sztywności k i masie zastępczej m_eff): szczytowa siła V = v·√(k·m_eff) (energia ½·m_eff·v² zamienia się
 * w energię sprężystą ½·k·a², a = v/ω). To dokładnie ten sam model co kołysanie wspornika po trafieniu (`SWAY_IMPULSE`).
 */

/**
 * Masa zastępcza kawałka, który cały naraz uderza z prędkością v (wspornik z masą rozłożoną wzdłuż długości).
 * Udział pierwszej postaci drgań: Γ = ∫φdm / ∫φ²dm, masa zastępcza = Γ²·m_modalna.
 * Zginanie (wspornik): Γ = 1,66, m_modalna = 0,236·m, czyli 0,65·m. Osiowo (pręt): Γ = 1,5, m_modalna = m/3, czyli 0,75·m.
 */
export const BEND_MASS_FACTOR = 0.65;
export const AXIAL_MASS_FACTOR = 0.75;
/** Długość (m), na której przeszkoda przyjmuje nacisk: sztywność kontaktu celu = E·ℓ. */
export const CONTACT_LENGTH = 0.1;
/** Ułamek energii zderzenia, który rozbija materiał w miejscu kontaktu, w jednostkach „energii wybicia” `strengthJPerCm3` (odpryski). */
export const SPALL_FACTOR = 6;
/** Prędkość zbliżania (m/s), od której zderzenie jest udarem (analiza przekrojów, zniszczenia); wolniejsze to zwykłe leżenie i toczenie. */
export const IMPACT_MIN_SPEED = 2;

/** Sztywność zastępcza kawałka (N/m) jako wspornik: zginanie 3EI/L³ (obciążenie poprzeczne) albo ściskanie EA/L (osiowe). */
export function cantileverBendStiffness(youngPa: number, inertia: number, length: number): number {
  return (3 * youngPa * inertia) / Math.max(length, 1e-3) ** 3;
}
export function axialStiffness(youngPa: number, area: number, length: number): number {
  return (youngPa * area) / Math.max(length, 1e-3);
}

/** Sztywność kontaktu celu (N/m): materiał o module E przyjmuje nacisk na długości `CONTACT_LENGTH`. */
export function contactStiffness(youngPa: number): number {
  return youngPa * CONTACT_LENGTH;
}

/**
 * Szczytowa siła hamowania (N) kawałka o sztywności `k`, masie zastępczej `mEff` i prędkości `v` zderzającego się z celem
 * o sztywności kontaktu `kTarget` (sprężyny szeregowo: k·kt/(k+kt)) i masie `partnerMass` (lekkie ciało nie wywoła dużej siły).
 */
export function impactForce(v: number, k: number, mEff: number, kTarget: number, partnerMass = Infinity): number {
  if (v <= 0 || k <= 0 || mEff <= 0) return 0;
  const kSeries = (k * kTarget) / (k + kTarget);
  const mSeries = Number.isFinite(partnerMass) ? (mEff * partnerMass) / (mEff + partnerMass) : mEff;
  return v * Math.sqrt(kSeries * mSeries);
}

/** Masa zredukowana dwóch ciał (kg); przy celu nieskończenie ciężkim (teren) równa masie ciała. */
export function reducedMass(m1: number, m2 = Infinity): number {
  return Number.isFinite(m2) ? (m1 * m2) / (m1 + m2) : m1;
}

/** Energia (J) rozproszona w zderzeniu o prędkości zbliżania `v` i restytucji `e`: ½·μ·v²·(1 − e²). */
export function collisionEnergy(muRed: number, v: number, restitution: number): number {
  return 0.5 * muRed * v * v * (1 - restitution * restitution);
}

/** Objętość (m³) materiału rozbitego w miejscu kontaktu przez energię `energyJ` w materiale o energii wybicia `strengthJPerCm3`. */
export function crushedVolume(energyJ: number, strengthJPerCm3: number): number {
  return (SPALL_FACTOR * Math.max(energyJ, 0)) / Math.max(strengthJPerCm3, 1e-6) * 1e-6;
}

/** Moment graniczny plastycznego zawiasu przekroju o module Z (m³) i granicy plastyczności `yieldPa`: M_p = 1,5·σ_y·Z (prostokąt). */
export function plasticMoment(yieldPa: number, z: number): number {
  return 1.5 * yieldPa * z;
}

/** Kąt (rad) plastycznego zgięcia: energia kinetyczna kawałka zamieniona w pracę M_p·θ. */
export function plasticBendAngle(kineticJ: number, mp: number): number {
  return mp > 0 ? Math.max(kineticJ, 0) / mp : Infinity;
}

/**
 * Impuls (kg·m/s) przekazany celowi przez pocisk: pęd wlotowy minus wylotowy. Prędkość wlotową odtwarzamy z energii
 * oddanej celowi i energii kinetycznej pocisku po zdarzeniu (Ek_przed = E_oddana + Ek_po), więc pocisk zatrzymany oddaje cały pęd
 * (m·v), przebijający tylko część, a odbity więcej niż m·v (zmiana kierunku).
 */
export function projectileImpulse(massKg: number, energyDepositedJ: number, dir: { x: number; y: number; z: number }, velAfter: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const m = Math.max(massKg, 1e-9);
  const vIn = Math.sqrt((2 * (energyDepositedJ + 0.5 * m * (velAfter.x ** 2 + velAfter.y ** 2 + velAfter.z ** 2))) / m);
  return { x: m * (dir.x * vIn - velAfter.x), y: m * (dir.y * vIn - velAfter.y), z: m * (dir.z * vIn - velAfter.z) };
}

/** Współczynnik nośności N_c gruntu spoistego (φ = 0) pod pasem fundamentowym (Prandtl 1921, Terzaghi): q_ult = N_c·c = (π + 2)·c = 5,14·c. */
export const BEARING_NC = Math.PI + 2;

/**
 * Nośność graniczna gruntu (Pa) pod płytkim fundamentem lub stykiem: q_ult = (π + 2)·c, spójność c = połowa wytrzymałości na jednoosiowe ściskanie
 * (c = q_u/2). Grunt miękki (q_u 0,3 MPa) daje 0,77 MPa (ok. 77 t/m²), ponad tym styk się zapada, a nie przenosi większej siły.
 */
export function soilBearingCapacityPa(unconfinedCompressionPa: number): number {
  return BEARING_NC * 0.5 * unconfinedCompressionPa;
}

/**
 * Największa siła, jaką styk o polu `areaM2` przeniesie na grunt o nośności `bearingPa` (N). Siła hamowania ciała uderzającego w teren nie przekroczy
 * jej: grunt płynie plastycznie (zapadanie), więc udar nie obciąża ciała bardziej, niż grunt wytrzyma.
 */
export function maxSoilContactForce(bearingPa: number, areaM2: number): number {
  return Math.max(0, bearingPa) * Math.max(0, areaM2);
}

/**
 * Energia (J), przy której tępy przedmiot łamie kruchą płytę zginaniem: płyta kołowa swobodnie podparta o promieniu `a`, siła skupiona w środku
 * (Timoshenko): σ = 3F/(2πt²)·[(1+ν)·ln(a/r₀) + 1], w = F·a²(3+ν)/(16πD(1+ν)), U = F·w/2; r₀ = 0,325·t (styk punktowy). Quasi-statycznie, bez drgań tafli.
 */
export function plateImpactEnergyJ(thicknessM: number, radiusM: number, strengthPa: number, youngPa: number, nu = 0.22): number {
  const t = thicknessM, a = Math.max(radiusM, t);
  const F = (strengthPa * 2 * Math.PI * t * t) / (3 * ((1 + nu) * Math.log(a / (0.325 * t)) + 1));
  const D = (youngPa * t ** 3) / (12 * (1 - nu * nu));
  return (F * F * a * a * (3 + nu)) / (32 * Math.PI * D * (1 + nu));
}
