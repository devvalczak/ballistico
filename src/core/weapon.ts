import type { Ammo, Weapon } from "./types";

/** Mnożnik pędu pocisku dla amunicji bez `chargeMassKg` (pocisk + gazy; zastępczo). */
export const GAS_MOMENTUM_FACTOR = 1.25;
/** Prędkość wylotu gazów prochowych (m/s) w bilansie pędu odrzutu: reguła kciuka 4700 ft/s (≈ 1433 m/s) dla prochów bezdymnych (AF11, docs/BALLISTICS.md „Odrzut”). */
export const POWDER_GAS_VELOCITY_MS = 1433;

type RecoilAmmo = Pick<Ammo, "massKg" | "muzzleVelocityMs"> & { chargeMassKg?: number; pellets?: number };

/** Pęd gazów i pocisku (N·s) przy prędkości wylotowej v: m_b·v + m_c·v_g (bilans pędu jak w metodzie SAAMI; śrut: m_b = masa wszystkich kulek), bez masy prochu: m_b·v·1,25. */
export function shotMomentum(ammo: RecoilAmmo, v: number): number {
  const m = ammo.massKg * (ammo.pellets ?? 1); // śrut: `massKg` to jedna kulka, odrzut daje cały ładunek
  return ammo.chargeMassKg !== undefined ? m * v + ammo.chargeMassKg * POWDER_GAS_VELOCITY_MS : m * v * GAS_MOMENTUM_FACTOR;
}
/** Kąt uniesienia lufy (rad) na 1 m/s prędkości odrzutu. */
export const MUZZLE_RISE_PER_MS = 0.008;
/** Czas (s), w którym kopnięcie narasta: ramię i bark amortyzują uderzenie, więc lufa unosi się płynnie, a nie skokiem w jednej klatce. */
export const RECOIL_RISE_S = 0.06;
/** Stała czasowa powrotu lufy (s), gdy strzelec ściąga broń z powrotem. */
export const RECOIL_RECOVERY_S = 0.2;
/** Jaka część uniesienia wraca sama (reszta zostaje, strzelec musi ją skorygować myszą). */
export const RECOIL_RETURN_FRACTION = 0.7;

/** Pęd przekazany broni przy strzale (N·s): pocisk + gazy, w stosunku do sprzężenia broni (`recoilCoupling`). */
export function recoilImpulse(ammo: RecoilAmmo, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling">): number {
  return shotMomentum(ammo, ammo.muzzleVelocityMs * weapon.velocityFactor) * weapon.recoilCoupling;
}

/** Prędkość odrzutu swobodnej broni (m/s) = pęd / masa broni. */
export function recoilVelocity(ammo: RecoilAmmo, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling" | "massKg">): number {
  return recoilImpulse(ammo, weapon) / weapon.massKg;
}

/** Uniesienie lufy po strzale (rad). */
export function muzzleRise(ammo: RecoilAmmo, weapon: Pick<Weapon, "velocityFactor" | "recoilCoupling" | "massKg">): number {
  return recoilVelocity(ammo, weapon) * MUZZLE_RISE_PER_MS;
}
