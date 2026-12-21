/**
 * Śrut (nabój z wieloma kulkami): kierunki lotu kulek w stożku wzoru. Rozrzut z przewężenia lufy (cylinder): średnica wzoru około 1 cala na jard
 * odległości (≈ 2,8 cm na metr), czyli półkąt stożka ≈ 14 mrad. Kulki rozkładają się równomiernie na tarczy wzoru (dysk: promień ∝ √u), każda leci
 * własnym torem i ma własną penetrację (`simulateShot` per kulka).
 */
import type { Vec3 } from "./types";

/** Półkąt stożka wzoru (rad) dla średnicy wzoru `patternDiameterPerMeter` (m na m odległości); 1 cal/jard = 0,0254/0,9144 = 0,02778. */
export function patternHalfAngle(patternDiameterPerMeter: number): number {
  return Math.atan(patternDiameterPerMeter / 2);
}

/** Kierunki `n` kulek wokół osi `dir` (jednostkowej) w stożku o półkącie `halfAngleRad`; losowość tylko z wstrzykniętego `rng`. */
export function pelletDirections(dir: Vec3, n: number, halfAngleRad: number, rng: () => number): Vec3[] {
  // Baza prostopadła do osi (oś pionowa jako odniesienie; przy strzale pionowym oś X).
  const ref: Vec3 = Math.abs(dir.y) > 0.99 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  let rx = ref.y * dir.z - ref.z * dir.y, ry = ref.z * dir.x - ref.x * dir.z, rz = ref.x * dir.y - ref.y * dir.x; // dir × ref
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  const ux = ry * dir.z - rz * dir.y, uy = rz * dir.x - rx * dir.z, uz = rx * dir.y - ry * dir.x; // right × dir
  const out: Vec3[] = [];
  const tanMax = Math.tan(halfAngleRad);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * tanMax;
    const x = dir.x + (rx * Math.cos(a) + ux * Math.sin(a)) * r;
    const y = dir.y + (ry * Math.cos(a) + uy * Math.sin(a)) * r;
    const z = dir.z + (rz * Math.cos(a) + uz * Math.sin(a)) * r;
    const l = Math.hypot(x, y, z);
    out.push({ x: x / l, y: y / l, z: z / l });
  }
  return out;
}
