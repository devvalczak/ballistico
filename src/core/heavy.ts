/** Broń ciężka: dane i rozwiązanie strzału z tym samym lotem co pocisk (`stepBullet`). Czysty kod. */
import cfg from "../../data/heavy.json";
import { stepBullet } from "./ballistics";
import type { Ammo, BulletState, Vec3 } from "./types";

export interface HeavyWeapon {
  id: string; name: string; round: string; warhead: string; massKg: number; diameterM: number; speedMs: number; flightCd: number;
  delayS: number; digM: number; burstM: number; reloadS: number; dispersionMil: number;
  /** Tor stromy (moździerz); `dropM`: zrzut z tej wysokości nad celem zamiast strzału. */
  high: boolean; dropM?: number;
}
export type Fuze = "impact" | "delay" | "air";
export const HEAVY: HeavyWeapon[] = cfg.weapons;
export const heavy = (id: string): HeavyWeapon => { const w = HEAVY.find((x) => x.id === id); if (!w) throw new Error(`broń ciężka: ${id}`); return w; };

export const heavyAmmo = (w: HeavyWeapon): Ammo => ({
  id: w.warhead, name: w.round, caliber: "heavy", type: "HE", massKg: w.massKg, diameterM: w.diameterM, muzzleVelocityMs: w.speedMs, dragCoefficient: w.flightCd, penetration: 1, expansion: 1, ricochetFactor: 0.3, warhead: w.warhead,
} as Ammo);
export const heavyState = (w: HeavyWeapon, pos: Vec3, vel: Vec3): BulletState => ({ pos, vel, massKg: w.massKg, diameterM: w.diameterM, dragCoefficient: w.flightCd });

const DT = 1 / 120;
/** Wysokość toru nad celem w odległości poziomej `range` (m) i czas lotu; null = nie dolatuje. */
function fly(w: HeavyWeapon, elev: number, range: number): { y: number; t: number } | null {
  let b = heavyState(w, { x: 0, y: 0, z: 0 }, { x: Math.cos(elev) * w.speedMs, y: Math.sin(elev) * w.speedMs, z: 0 });
  for (let t = 0; t < 90; t += DT) {
    const n = stepBullet(b, DT);
    if (n.pos.x >= range) { const k = (range - b.pos.x) / (n.pos.x - b.pos.x); return { y: b.pos.y + k * (n.pos.y - b.pos.y), t: t + k * DT }; }
    if (n.vel.y < 0 && n.pos.y < -400) return null;
    b = n;
  }
  return null;
}
/** Kąt podniesienia (rad), przy którym tor przechodzi przez cel; `high` wybiera tor stromy. Null = poza zasięgiem. */
export function solveElevation(w: HeavyWeapon, range: number, dy: number): { elev: number; t: number } | null {
  const err = (e: number): number => (fly(w, e, range)?.y ?? -1e4) - dy;
  // Najwyższy tor nad celem dzieli rozwiązanie płaskie i strome.
  let best = 0, top = -Infinity;
  for (let e = -0.5; e <= 1.5; e += 0.05) { const v = err(e); if (v > top) { top = v; best = e; } }
  if (top < 0) return null;
  let lo = w.high ? best : -0.6, hi = w.high ? 1.54 : best; // err(lo) < 0 < err(hi) dla płaskiego, odwrotnie dla stromego
  for (let n = 0; n < 40; n++) { const m = (lo + hi) / 2; if (err(m) > 0 === w.high) lo = m; else hi = m; }
  const elev = (lo + hi) / 2, f = fly(w, elev, range);
  return f ? { elev, t: f.t } : null;
}
/** Zrzut z lotu poziomego: odległość pozioma przed celem i czas spadania z wysokości `h`. */
export function solveDrop(w: HeavyWeapon, h: number): { lead: number; t: number } {
  let b = heavyState(w, { x: 0, y: h, z: 0 }, { x: w.speedMs, y: 0, z: 0 }), t = 0;
  while (b.pos.y > 0 && t < 120) { b = stepBullet(b, DT); t += DT; }
  return { lead: b.pos.x, t };
}
