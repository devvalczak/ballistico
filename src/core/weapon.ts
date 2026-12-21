import type { Ammo, Weapon } from "./types";

/** Pęd gazów prochowych względem pędu pocisku (typowo 1,2–1,5 razy pęd pocisku; gazy wylatują z prędkością zbliżoną do 1,5× prędkości wylotowej). */
export const GAS_MOMENTUM_FACTOR = 1.25;
/** Kąt uniesienia lufy (rad) na 1 m/s prędkości odrzutu. */
export const MUZZLE_RISE_PER_MS = 0.008;
/** Czas (s), w którym kopnięcie narasta: ramię i bark amortyzują uderzenie, więc lufa unosi się płynnie, a nie skokiem w jednej klatce. */
export const RECOIL_RISE_S = 0.06;
/** Stała czasowa powrotu lufy (s), gdy strzelec ściąga broń z powrotem. */
export const RECOIL_RECOVERY_S = 0.2;
/** Jaka część uniesienia wraca sama (reszta zostaje, strzelec musi ją skorygować myszą). */
export const RECOIL_RETURN_FRACTION = 0.7;

/** Pęd przekazany broni przy strzale (N·s): pocisk + gazy, w stosunku do sprzężenia broni (`recoilCoupling`). */
export function recoilImpulse(ammo: Pick<Ammo, "massKg" | "muzzleVelocityMs">, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling">): number {
  return ammo.massKg * ammo.muzzleVelocityMs * weapon.velocityFactor * GAS_MOMENTUM_FACTOR * weapon.recoilCoupling;
}

/** Prędkość odrzutu swobodnej broni (m/s) = pęd / masa broni. */
export function recoilVelocity(ammo: Pick<Ammo, "massKg" | "muzzleVelocityMs">, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling" | "massKg">): number {
  return recoilImpulse(ammo, weapon) / weapon.massKg;
}

/** Uniesienie lufy po strzale (rad). */
export function muzzleRise(ammo: Pick<Ammo, "massKg" | "muzzleVelocityMs">, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling" | "massKg">): number {
  return recoilVelocity(ammo, weapon) * MUZZLE_RISE_PER_MS;
}
