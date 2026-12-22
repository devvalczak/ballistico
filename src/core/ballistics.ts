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

/** Prędkość dźwięku w powietrzu (m/s) do liczby Macha w oporze. */
export const SOUND_SPEED_MS = 343;

/**
 * Funkcja oporu G7 (Cd wobec liczby Macha; AF9). Źródło wtórne: tablica w kodzie biblioteki ballistics-engine (docs/SOURCES.md);
 * punkt M = 1,9 (0,3221) pominięty jako niespójny z sąsiednimi (skok 0,024 na 0,1 M wobec ok. 0,01 obok), interpolacja liniowa.
 */
const G7: ReadonlyArray<readonly [number, number]> = [[0, 0.1198], [0.5, 0.1197], [0.6, 0.1202], [0.7, 0.1213], [0.8, 0.124], [0.9, 0.1294], [1.0, 0.3803], [1.1, 0.4015], [1.2, 0.4043], [1.3, 0.3956], [1.4, 0.3814], [1.5, 0.3663], [1.6, 0.352], [1.7, 0.3398], [1.8, 0.3297], [2.0, 0.298], [2.5, 0.2731], [3.0, 0.2424], [4.0, 0.2196], [5.0, 0.1618]];
export function g7Cd(mach: number): number {
  if (mach <= 0) return G7[0]![1];
  for (let i = 1; i < G7.length; i++) {
    const [m1, c1] = G7[i]!;
    if (mach <= m1) { const [m0, c0] = G7[i - 1]!; return c0 + ((c1 - c0) * (mach - m0)) / (m1 - m0); }
  }
  return G7[G7.length - 1]![1];
}

/** Współczynnik oporu pocisku przy prędkości `speed`: krzywa G7 × współczynnik kształtu albo stałe Cd. */
export function dragCoefficientAt(b: Pick<BulletState, "dragCoefficient" | "g7Form">, speed: number): number {
  return b.g7Form !== undefined ? b.g7Form * g7Cd(speed / SOUND_SPEED_MS) : b.dragCoefficient;
}

/** Prędkość po locie płaskim na odległość `rangeM` (dv/dx = −½ρ·Cd(v)·A·v/m), z tym samym Cd(M) co gra. */
export function speedAtRange(ammo: { massKg: number; diameterM: number; dragCoefficient: number; g7FormFactor?: number }, v0: number, rangeM: number): number {
  const b = { dragCoefficient: ammo.dragCoefficient, g7Form: ammo.g7FormFactor };
  const kA = (0.5 * AIR_DENSITY * frontalArea(ammo.diameterM)) / ammo.massKg;
  const steps = Math.max(1, Math.ceil(rangeM / 0.5)), dx = rangeM / steps;
  let v = v0;
  for (let i = 0; i < steps; i++) {
    // RK2 (punkt środkowy) w x: wystarcza przy kroku 0,5 m.
    const vm = v - 0.5 * dx * kA * dragCoefficientAt(b, v) * v;
    v -= dx * kA * dragCoefficientAt(b, vm) * vm;
  }
  return Math.max(0, v);
}

/** Jeden krok: grawitacja + opór kwadratowy (semi-implicit Euler). */
export function stepBullet(b: BulletState, dt: number): BulletState {
  const speed = length(b.vel);
  let vel: Vec3 = add(b.vel, v3(0, -GRAVITY * dt, 0));
  if (speed > 1e-6) {
    const dragAccel =
      (0.5 * AIR_DENSITY * dragCoefficientAt(b, speed) * frontalArea(b.diameterM) * speed * speed) / b.massKg;
    // Ogranicz, by opór nie odwrócił prędkości w jednym kroku.
    const dv = Math.min(dragAccel * dt, speed);
    vel = add(vel, scale(b.vel, -dv / speed));
  }
  return { ...b, vel, pos: add(b.pos, scale(vel, dt)) };
}
