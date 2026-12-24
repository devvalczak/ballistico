import { dragCoefficientAt, stepBullet } from "./ballistics";
import { resolveImpact } from "./impact";
import type { Ammo, BulletState, Material, TraceEvent, Vec3, World } from "./types";
import { add, length, normalize, scale } from "./vec";

export interface SimOptions {
  dt?: number;
  maxTime?: number;
  maxEvents?: number;
  minSpeed?: number;
  rng: () => number;
  materials: Map<string, Material>;
}

export interface ShotTrace {
  /** Punkty toru lotu (do overlay debug). */
  path: Vec3[];
  events: TraceEvent[];
}

export function createBullet(ammo: Ammo, pos: Vec3, dir: Vec3, speed: number): BulletState {
  return {
    pos,
    vel: scale(normalize(dir), speed),
    massKg: ammo.massKg,
    diameterM: ammo.diameterM,
    dragCoefficient: ammo.dragCoefficient,
    g7Form: ammo.g7FormFactor,
  };
}

/**
 * Symuluje pojedynczy pocisk do zatrzymania. Każdy krok jest sprawdzany
 * raycastem (sweep) od poprzedniej do nowej pozycji, więc pocisk nie tuneluje
 * przez cienkie przeszkody niezależnie od dt.
 */
export function simulateShot(world: World, ammo: Ammo, start: BulletState, opts: SimOptions): ShotTrace {
  const dt = opts.dt ?? 1 / 240;
  const maxTime = opts.maxTime ?? 6;
  const maxEvents = opts.maxEvents ?? 16;
  const minSpeed = opts.minSpeed ?? 20;

  let b = start;
  const path: Vec3[] = [b.pos];
  const events: TraceEvent[] = [];
  let impacts = 0;

  for (let t = 0; t < maxTime; t += dt) {
    const next = stepBullet(b, dt);
    const seg = add(next.pos, scale(b.pos, -1));
    const segLen = length(seg);
    const hit = segLen > 0 ? world.raycast(b.pos, normalize(seg), segLen) : null;

    if (!hit) {
      b = next;
      path.push(b.pos);
      if (length(b.vel) < minSpeed) {
        events.push({ kind: "end", reason: "slow", pos: b.pos, speed: length(b.vel) });
        return { path, events };
      }
      continue;
    }

    const material = opts.materials.get(hit.materialId);
    if (!material) throw new Error(`Unknown material: ${hit.materialId}`);

    // Pocisk w momencie uderzenia: prędkość z kroku, pozycja w punkcie trafienia.
    const atHit: BulletState = { ...next, pos: hit.point };
    const result = resolveImpact(atHit, ammo, hit, material, opts.rng);
    events.push({ kind: "impact", hit, result, dir: normalize(seg) });
    path.push(hit.point);
    impacts++;

    if (result.outcome === "stop") return { path, events };
    if (impacts >= maxEvents) {
      events.push({ kind: "end", reason: "max_events", pos: hit.point, speed: 0 });
      return { path, events };
    }

    const dirAfter = normalize(result.velAfter);
    const eps = 1e-3;
    const exitPos =
      result.outcome === "penetrate"
        ? add(hit.point, scale(normalize(seg), hit.thickness + eps))
        : add(hit.point, scale(hit.normal, eps));
    // Po przebiciu pocisk jest wytrącony z równowagi (koziołkuje): większy opór, tym większy, im więcej energii oddał.
    const lossFrac = result.energyBefore > 0 ? result.energyDeposited / result.energyBefore : 0;
    // Po przebiciu pocisk jest zdeformowany lub koziołkuje: nie leci już po krzywej G7, tylko ze stałym Cd z chwili trafienia, zwiększonym ze stratą.
    const cdNow = dragCoefficientAt(next, length(next.vel));
    const drag = result.outcome === "penetrate" ? Math.min(2.0, cdNow * (1 + 1.2 * lossFrac)) : cdNow;
    const ba = result.bulletAfter;
    b = { ...next, pos: exitPos, vel: result.velAfter, dragCoefficient: drag, g7Form: undefined, ...(ba ? { massKg: ba.massKg, mediumPathM: ba.mediumPathM, mediumEntryMs: ba.mediumEntryMs, yawed: ba.yawed, fragmented: ba.fragmented } : {}) };
    path.push(b.pos);
    void dirAfter;
    if (length(b.vel) < minSpeed) {
      events.push({ kind: "end", reason: "slow", pos: b.pos, speed: length(b.vel) });
      return { path, events };
    }
  }

  events.push({ kind: "end", reason: "range", pos: b.pos, speed: length(b.vel) });
  return { path, events };
}
