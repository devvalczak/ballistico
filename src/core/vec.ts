import type { Vec3 } from "./types";

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => v3(a.x * s, a.y * s, a.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3=>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  return l === 0 ? v3() : scale(a, 1 / l);
};

/** Losowo odchyla kierunek (jednostkowy) o kąt do maxRad. */
export function perturb(dir: Vec3, maxRad: number, rnd: () => number): Vec3 {
  if (maxRad <= 0) return dir;
  const helper = Math.abs(dir.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const u = normalize(cross(dir, helper));
  const w = cross(dir, u);
  const angle = rnd() * maxRad;
  const phi = rnd() * Math.PI * 2;
  const side = add(scale(u, Math.cos(phi)), scale(w, Math.sin(phi)));
  return normalize(add(scale(dir, Math.cos(angle)), scale(side, Math.sin(angle))));
}
