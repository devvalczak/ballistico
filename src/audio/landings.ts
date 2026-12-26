import { ISO_D } from "../world/field";
import type { Vec3 } from "../core";
import type { SolidBody } from "../world/bodysolids";
import type { DensityField } from "../world/field";

/** Najmniejszy skok prędkości (m/s), który słychać jako uderzenie, i energia (J). */
const MIN_DV = 0.8, MIN_J = 1.5;
/** Przerwa między dźwiękami tej samej bryły (s): seria styków jednego upadku to jedno uderzenie. */
const GAP_S = 0.18;
/** Najwięcej upadków w klatce (najgłośniejsze): lawina gruzu nie zajmuje wszystkich głosów. */
const PER_FRAME = 3;

export interface Landing { at: Vec3; massKg: number; energyJ: number; materialIdx: number }

/** Materiał, którego jest w bryle najwięcej (indeks w polu); próbkowanie co kilka węzłów dla dużych pól. */
export function mainMaterial(f: DensityField): number {
  const n = f.dens.length, step = Math.max(1, Math.floor(n / 4000)), count = new Map<number, number>();
  let best = 0, top = 0;
  for (let i = 0; i < n; i += step) {
    if (f.dens[i]! < ISO_D) continue;
    const m = f.material[i]!, c = (count.get(m) ?? 0) + 1;
    count.set(m, c);
    if (c > top) { top = c; best = m; }
  }
  return best;
}

/** Upadki i zderzenia brył z nagłej zmiany ich prędkości między klatkami (bez ciążenia). Czyste; tylko dla dźwięku. */
export class Landings {
  private last = new Map<number, { x: number; y: number; z: number; quiet: number }>();
  private mat = new WeakMap<DensityField, number>();

  update(list: readonly SolidBody[], dt: number): Landing[] {
    const out: Landing[] = [], seen = new Map<number, { x: number; y: number; z: number; quiet: number }>();
    for (const b of list) {
      const p = this.last.get(b.pose.id), quiet = Math.max(0, (p?.quiet ?? 0) - dt), v = b.v;
      const cur = { x: v.x, y: v.y, z: v.z, quiet };
      seen.set(b.pose.id, cur);
      if (!p || quiet > 0 || dt <= 0) continue;
      // Uderzenie hamuje: bryła, która tylko przyspiesza (wybuch, popchnięcie), nie „ląduje”.
      const dv = Math.hypot(v.x - p.x, v.y - p.y + 9.81 * dt, v.z - p.z), slower = Math.hypot(v.x, v.y, v.z) < Math.hypot(p.x, p.y, p.z);
      const E = 0.5 * b.massKg * dv * dv;
      if (dv < MIN_DV || E < MIN_J || !slower) continue;
      cur.quiet = GAP_S;
      let m = this.mat.get(b.field);
      if (m === undefined) this.mat.set(b.field, (m = mainMaterial(b.field)));
      out.push({ at: { x: b.pose.com.x, y: b.pose.com.y, z: b.pose.com.z }, massKg: b.massKg, energyJ: E, materialIdx: m });
    }
    this.last = seen;
    return out.sort((a, b) => b.energyJ - a.energyJ).slice(0, PER_FRAME);
  }
}
