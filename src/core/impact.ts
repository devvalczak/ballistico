import { frontalArea, kineticEnergy, speedFromEnergy } from "./ballistics";
import type { Ammo, BulletState, ImpactResult, Material, SurfaceHit } from "./types";
import { dot, length, normalize, perturb, scale, sub, v3 } from "./vec";

const RAD = Math.PI / 180;

/**
 * Współczynnik oporu bezwładnościowego w modelu Ponceleta: ciśnienie hamujące p = S + ½·C·ρ·v². Dopasowany do głębokości
 * zatrzymania 9 mm / 5.56 / 7.62 w drewnie, cegle, betonie i piasku (tools/ponceletfit.ts, docs/BALLISTICS.md „Kalibracja do danych”).
 */
export const PONCELET_C = 1.15;

/** Głębokość zatrzymania (m) pocisku o masie m, przekroju A (m²) i prędkości v w ośrodku o oporze statycznym S (Pa) i gęstości ρ. */
export function penetrationStopDepth(massKg: number, areaM2: number, v: number, sPa: number, rho: number): number {
  const k = PONCELET_C * rho * areaM2;
  if (k < 1e-12 || v <= 0) return (0.5 * massKg * v * v) / (Math.max(sPa, 1e-3) * Math.max(areaM2, 1e-12));
  return (massKg / k) * Math.log(1 + (PONCELET_C * rho * v * v) / (2 * Math.max(sPa, 1e-3)));
}

/** Prędkość po przejściu warstwy grubości x (m); 0, gdy pocisk zatrzymany. Rozwiązanie m·v·dv/dx = −A·(S + ½Cρv²). */
export function penetrationExitSpeed(massKg: number, areaM2: number, v: number, sPa: number, rho: number, x: number): number {
  if (x >= penetrationStopDepth(massKg, areaM2, v, sPa, rho)) return 0;
  const c = PONCELET_C * rho;
  const k = (c * areaM2) / massKg;
  const p = (sPa + 0.5 * c * v * v) * Math.exp(-k * x) - sPa;
  return p <= 0 ? 0 : Math.sqrt((2 * p) / c);
}

export const inertiaRho = (m: Material): number => m.penDensityKgM3 ?? m.densityKgM3;

export const resistPa = (material: Material, ammo: Ammo): number => {
  const effPenetration = 1 + (ammo.penetration - 1) * material.hardness;
  return ((material.penResistMPa ?? material.strengthJPerCm3) / Math.max(effPenetration, 0.05)) * 1e6;
};

/**
 * Rozstrzyga zderzenie pocisku z powierzchnią: stop / przebicie / rykoszet.
 * Czysta funkcja (poza rng) – cała fizyka penetracji siedzi tutaj.
 *
 * Model Ponceleta: ciśnienie hamujące p = S + ½·C·ρ·v² działa na przekrój pocisku (· ekspansja, HP się rozpłaszcza);
 * S = `penResistMPa` materiału zmniejszony przez penetrację amunicji (zależnie od twardości). Głębokość zatrzymania i
 * prędkość wylotu są rozwiązaniem zamkniętym; przy C → 0 wraca model liniowy (strata = S·A·grubość).
 */
export function resolveImpact(
  bullet: BulletState,
  ammo: Ammo,
  hit: SurfaceHit,
  material: Material,
  rnd: () => number,
): ImpactResult {
  const speed = length(bullet.vel);
  const dir = normalize(bullet.vel);
  const eBefore = kineticEnergy(bullet.massKg, speed);

  const cosInc = Math.min(1, Math.max(0, -dot(dir, hit.normal)));
  const incidenceDeg = Math.acos(cosInc) / RAD;
  const grazingDeg = 90 - incidenceDeg;

  const radius = (ammo.diameterM / 2) * Math.sqrt(ammo.expansion);
  const baseResult = {
    energyBefore: eBefore,
    grazingAngleDeg: grazingDeg,
    tunnelRadius: radius,
  };

  // --- Rykoszet ---
  const critical = material.ricochetAngleDeg * ammo.ricochetFactor;
  if (grazingDeg < critical) {
    const p = 1 - grazingDeg / critical;
    if (rnd() < p) {
      const reflected = normalize(sub(dir, scale(hit.normal, 2 * dot(dir, hit.normal))));
      const retention = material.ricochetRetention * (0.5 + 0.5 * p);
      const eAfter = eBefore * retention;
      const vAfter = speedFromEnergy(bullet.massKg, eAfter);
      return {
        ...baseResult,
        outcome: "ricochet",
        velAfter: scale(perturb(reflected, 3 * RAD, rnd), vAfter),
        energyAfter: eAfter,
        energyDeposited: eBefore - eAfter,
        tunnelDepth: 0,
        entryCraterRadius: radius * (1 + material.brittleness),
        exitCraterRadius: 0,
      };
    }
  }

  // --- Penetracja (Poncelet: opór statyczny + bezwładnościowy) ---
  const areaM2 = frontalArea(ammo.diameterM) * ammo.expansion;
  const sPa = resistPa(material, ammo);
  const stopDepth = penetrationStopDepth(bullet.massKg, areaM2, speed, sPa, inertiaRho(material));
  const entryCrater = radius * (1 + 2 * material.brittleness);

  if (hit.thickness >= stopDepth) {
    return {
      ...baseResult,
      outcome: "stop",
      velAfter: v3(),
      energyAfter: 0,
      energyDeposited: eBefore,
      tunnelDepth: stopDepth,
      entryCraterRadius: entryCrater,
      exitCraterRadius: 0,
    };
  }

  const vExit = penetrationExitSpeed(bullet.massKg, areaM2, speed, sPa, inertiaRho(material), hit.thickness);
  const fullLoss = eBefore - kineticEnergy(bullet.massKg, vExit);
  const eAfter = eBefore - fullLoss;
  const lossFraction = fullLoss / eBefore;
  // Odchylenie po przebiciu: rośnie z oddaną energią, a ukośne wejście (pocisk „zagryza się” w warstwę)
  // odchyla go mocniej. Nawet lekko osłabiony pocisk jest wytrącony z toru (stąd człon 0.5).
  const maxDeflection = material.deflectionDeg * RAD * (0.5 + lossFraction) * (1 + 1.5 * (1 - cosInc));
  const exitDir = perturb(dir, maxDeflection, rnd);
  return {
    ...baseResult,
    outcome: "penetrate",
    velAfter: scale(exitDir, vExit),
    energyAfter: eAfter,
    energyDeposited: fullLoss,
    tunnelDepth: hit.thickness,
    entryCraterRadius: entryCrater,
    // Odprysk po stronie wyjścia rośnie z kruchością i ilością energii oddanej materiałowi.
    exitCraterRadius: radius * (1 + 4 * material.brittleness * (0.3 + lossFraction)),
  };
}

/** Maks. grubość (m), jaką pocisk przebije przy zadanej prędkości – narzędzie diagnostyczne. */
export function maxPenetrationDepth(ammo: Ammo, material: Material, speed: number): number {
  return penetrationStopDepth(ammo.massKg, frontalArea(ammo.diameterM) * ammo.expansion, speed, resistPa(material, ammo), inertiaRho(material));
}
