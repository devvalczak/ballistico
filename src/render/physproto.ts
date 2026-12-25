/**
 * Protokół fizyki brył w osobnym wątku (docs/PHYSICS-WORKER.md, etap F1). Ciała liczy `FragmentSystem` bez siatek w workerze
 * (`physhost.ts`), a główny wątek trzyma ich kopie tylko do rysowania i raycastu (`FragmentSystem.link`, tryb „lalki”).
 * Wszystko tu przechodzi przez `postMessage` (klon strukturalny; duże tablice przenoszone).
 */
import { fieldFromSnapshot, snapshotField, type FieldSnapshot } from "../world/scanjob";
import { DensityField, type Bounds } from "../world/field";
import type { Fragment } from "../world/detach";

/** Kawałek do przesłania: pole w migawce (dokładna kopia, także słoje, uszkodzenia, temperatura). */
export interface FragMsg {
  field: FieldSnapshot;
  origin: { x: number; y: number; z: number };
  comLocal: { x: number; y: number; z: number };
  mass: number;
  inertia: { x: number; y: number; z: number };
  samples: Float32Array;
  materialIdx: number;
  materials?: number[];
  points: number;
}

export function fragToMsg(f: Fragment): FragMsg {
  return {
    field: snapshotField(f.field), origin: { ...f.origin }, comLocal: { ...f.comLocal }, mass: f.mass, inertia: { ...f.inertia },
    samples: f.samples.slice(), materialIdx: f.materialIdx, materials: f.materials ? [...f.materials] : undefined, points: f.points,
  };
}

export function fragFromMsg(m: FragMsg): Fragment {
  return {
    field: fieldFromSnapshot(m.field), origin: { ...m.origin }, comLocal: { ...m.comLocal }, mass: m.mass, inertia: { ...m.inertia },
    samples: m.samples, materialIdx: m.materialIdx, materials: m.materials ? [...m.materials] : undefined, points: m.points,
  };
}

/** Bufory do przeniesienia razem z kawałkiem (bez kopii w `postMessage`). */
export function fragTransfer(m: FragMsg, out: ArrayBuffer[] = []): ArrayBuffer[] {
  const f = m.field;
  out.push(f.density.buffer as ArrayBuffer, f.material.buffer as ArrayBuffer, m.samples.buffer as ArrayBuffer);
  if (f.grain) out.push(f.grain.buffer as ArrayBuffer);
  if (f.damage) out.push(f.damage.buffer as ArrayBuffer);
  if (f.heat) out.push(f.heat.buffer as ArrayBuffer);
  return out;
}

/** Wycinek pola świata (węzły [i0..i1] × [j0..j1] × [k0..k1] włącznie, jak `Bounds`) po zmianie po jednej stronie. */
export interface RegionMsg {
  b: Bounds;
  snap: FieldSnapshot;
}

export function regionOf(f: DensityField, b: Bounds): RegionMsg {
  const i0 = Math.max(0, b.i0), j0 = Math.max(0, b.j0), k0 = Math.max(0, b.k0);
  const i1 = Math.min(f.nx - 1, b.i1), j1 = Math.min(f.ny - 1, b.j1), k1 = Math.min(f.nz - 1, b.k1);
  const nx = Math.max(0, i1 - i0 + 1), ny = Math.max(0, j1 - j0 + 1), nz = Math.max(0, k1 - k0 + 1);
  const r = new DensityField(nx, ny, nz, f.cell);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const src = f.idx(i0, j0 + j, k0 + k), dst = r.idx(0, j, k);
    r.density.set(f.density.subarray(src, src + nx), dst);
    r.material.set(f.material.subarray(src, src + nx), dst);
    for (let i = 0; i < nx; i++) {
      const g = f.grain.get(src + i);
      if (g) r.grain.set(dst + i, g);
      const d = f.damage ? f.damage.get(src + i) : 0;
      if (d) r.raiseDamage(dst + i, d / 255);
      const h = f.heat?.get(src + i);
      if (h !== undefined) (r.heat ??= new Map()).set(dst + i, h);
    }
  }
  return { b: { i0, j0, k0, i1, j1, k1 }, snap: snapshotField(r) };
}

/** Wpisuje wycinek w pole (te same węzły co przy `regionOf`). */
export function applyRegion(f: DensityField, m: RegionMsg): void {
  const r = fieldFromSnapshot(m.snap), { i0, j0, k0 } = m.b;
  for (let k = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) {
    const dst = f.idx(i0, j0 + j, k0 + k), src = r.idx(0, j, k);
    f.density.set(r.density.subarray(src, src + r.nx), dst);
    f.material.set(r.material.subarray(src, src + r.nx), dst);
    for (let i = 0; i < r.nx; i++) {
      f.grain.set(dst + i, r.grain.get(src + i));
      const d = r.damage ? r.damage.get(src + i) : 0;
      if (d || f.damage) { if (d) f.raiseDamage(dst + i, d / 255); else f.damage?.set(dst + i, 0); }
      const h = r.heat?.get(src + i);
      if (h !== undefined) (f.heat ??= new Map()).set(dst + i, h);
      else f.heat?.delete(dst + i);
    }
  }
}

/** Liczb na ciało w pozach: id, pozycja (3), kwaternion (4), v (3), ω (3), stan (bit 1 = śpi). */
export const POSE_W = 15;

/** Polecenia główny wątek → worker. Wykonywane w kolejności nadejścia, przed krokiem, który po nich przychodzi. */
export type PhysCmd =
  | { t: "init"; field: FieldSnapshot; stepHz: number; substeps: number; stepBudgetMs: number }
  | { t: "set"; stepHz?: number; substeps?: number; stepBudgetMs?: number }
  | { t: "add"; parts: Array<{ id: number; frag: FragMsg; v: [number, number, number]; persistent?: boolean }> }
  | { t: "kick"; id: number; at: [number, number, number]; dir: [number, number, number]; j: number }
  | { t: "remove"; id: number }
  /** Trafienie pociskiem zmieniło pole ciała w wątku głównym: worker przyjmuje nowe pole i dzieli ciało (`split`/`remesh`). */
  | { t: "hit"; id: number; field: FieldSnapshot }
  | { t: "mass"; id: number; dm: number }
  | { t: "clear" }
  | { t: "field"; region: RegionMsg }
  | { t: "step"; dt: number; viewer: [number, number, number] | null };

/** Zdarzenia worker → główny wątek, w kolejności, w jakiej zaszły; po każdym kroku pozy wszystkich ciał. */
export type PhysEvt =
  | { t: "added"; id: number; frag: FragMsg; persistent: boolean }
  | { t: "removed"; id: number }
  | { t: "reshaped"; id: number; frag: FragMsg }
  | { t: "field"; region: RegionMsg }
  | { t: "error"; message: string; stack?: string };

export interface PhysStepResult {
  events: PhysEvt[];
  poses: Float64Array;
  stepMs: number;
  stats: Record<string, number> | null;
}
