import type { BulletState, Vec3 } from "./types";
import { add, length, scale, v3 } from "./vec";

export const GRAVITY = 9.81;
export const AIR_DENSITY = 1.225;

export function frontalArea(diameterM: number): number {
  return Math.PI * (diameterM / 2) ** 2;
}

export function kineticEnergy(massKg: number, speed: number): number {
  return 0.5 * massKg * speed * speed;
}

export function speedFromEnergy(massKg: number, energy: number): number {
  return Math.sqrt((2 * Math.max(energy, 0)) / massKg);
}

/** Jeden krok: grawitacja + opór kwadratowy (semi-implicit Euler). */
export function stepBullet(b: BulletState, dt: number): BulletState {
  const speed = length(b.vel);
  let vel: Vec3 = add(b.vel, v3(0, -GRAVITY * dt, 0));
  if (speed > 1e-6) {
    const dragAccel =
      (0.5 * AIR_DENSITY * b.dragCoefficient * frontalArea(b.diameterM) * speed * speed) / b.massKg;
    // Ogranicz, by opór nie odwrócił prędkości w jednym kroku.
    const dv = Math.min(dragAccel * dt, speed);
    vel = add(vel, scale(b.vel, -dv / speed));
  }
  return { ...b, vel, pos: add(b.pos, scale(vel, dt)) };
}
