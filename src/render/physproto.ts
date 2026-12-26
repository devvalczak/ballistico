/**
 * Protokół fizyki brył w osobnym wątku (docs/PHYSICS-WORKER.md, etap F1). Ciała liczy `FragmentSystem` bez siatek w workerze
 * (`physhost.ts`), a główny wątek trzyma ich kopie tylko do rysowania i raycastu (`FragmentSystem.link`, tryb „lalki”).
 * Wszystko tu przechodzi przez `postMessage` (klon strukturalny; duże tablice przenoszone).
 */
import { fieldFromSnapshot, snapshotBuffers, snapshotField, type FieldSnapshot } from "../world/scanjob";
import { DamageStore, DensityField, type Bounds } from "../world/field";
import type { Fragment } from "../world/detach";
import type { BlastResult } from "../world/blast";
import type { BodyBlastDone, HeldProbe, HingeSpec, ImpactReport } from "./fragments";
import type { AirPanelJob, AirPanelOpts, PanelHit } from "../world/airload";
import * as THREE from "three";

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
  out.push(m.samples.buffer as ArrayBuffer);
  return snapshotBuffers(m.field, out);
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
    r.dens.set(f.dens.subarray(src, src + nx), dst);
    r.material.set(f.material.subarray(src, src + nx), dst);
    f.grain.copyInto(src, nx, () => r.grain, dst);
    f.damage?.copyInto(src, nx, () => (r.damage ??= new DamageStore(r.dens.length)), dst);
    if (f.heat?.size) for (let i = 0; i < nx; i++) {
      const h = f.heat.get(src + i);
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
    f.dens.set(r.dens.subarray(src, src + r.nx), dst);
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

/** Liczb na ciało w pozach: id, pozycja (3), kwaternion (4), v (3), ω (3), stan (bity `POSE_*`). */
export const POSE_W = 15;
export const POSE_ASLEEP = 1, POSE_HINGED = 2, POSE_TETHERED = 4;

/** Polecenia główny wątek → worker. Wykonywane w kolejności nadejścia, przed krokiem, który po nich przychodzi. */
export type PhysCmd =
  | { t: "init"; field: FieldSnapshot; stepHz: number; substeps: number; stepBudgetMs: number }
  | { t: "set"; stepHz?: number; substeps?: number; stepBudgetMs?: number }
  /** `blast`: kawałek oderwany przez wybuch dostaje w workerze pęd od fali (`addFromBlast`: środek i energia wybuchu). */
  | { t: "add"; parts: Array<{ id: number; frag: FragMsg; v: [number, number, number]; persistent?: boolean }>; blast?: { c: [number, number, number]; energyJ: number } }
  /** Wybuch w ciałach (`FragmentSystem.blast`): zniszczenia i pęd liczy worker, koniec w każdym ciele wraca zdarzeniem `blastDone` z tym samym `bid`. */
  | { t: "blast"; bid: number; c: [number, number, number]; energyJ: number; sourceRadiusM: number }
  | { t: "kick"; id: number; at: [number, number, number]; dir: [number, number, number]; j: number }
  | { t: "remove"; id: number }
  /** Trafienie pociskiem zmieniło pole ciała w wątku głównym: worker przyjmuje nowe pole i dzieli ciało (`split`/`remesh`). */
  | { t: "hit"; id: number; field: FieldSnapshot }
  | { t: "mass"; id: number; dm: number }
  | { t: "clear" }
  | { t: "field"; region: RegionMsg }
  | { t: "step"; dt: number; viewer: [number, number, number] | null }
  /** Ciało na łańcuchu (`addTethered`): id ciała i łańcucha z wątku głównego, warunek zaczepu jako dane. */
  | { t: "tether"; id: number; chainId: number; frag: FragMsg; anchor: [number, number, number]; length: number; attach: [number, number, number]; probe?: HeldProbe }
  /** Kawałek na zawiasie (`addHinged`) bez funkcji `held` (warunek w `spec.probe`). */
  | { t: "hinge"; id: number; frag: FragMsg; spec: Omit<HingeSpec, "held"> }
  /** Trafienie w ogniwo (`hitChain`): zerwanie, szarpnięcie, pęd pocisku na zawieszone ciało. */
  | { t: "chainHit"; chainId: number; seg: number; broke: boolean; kick: [number, number, number]; imp: [number, number, number] | null }
  /** Obszary belek (po 6 liczb: x0, x1, y0, y1, z0, z1): impulsy styków w nich wracają sumą na krok (`contactSink`). */
  | { t: "sink"; boxes: number[] }
  /** Podsumowanie fizyki (`takePhysStats`) w następnym wyniku kroku. */
  | { t: "stats" }
  /** Panele pod falą w powietrzu (`world/airload.ts`) na lustrze pola: wyniki wracają osobno, nie z krokiem (`PanelMsg`). */
  | { t: "panels"; bid: number; c: [number, number, number]; energyJ: number }
  /** Zbite szyby (otwory pomieszczeń): bez nich analiza czeka przed przebiegiem pomieszczeń. */
  | { t: "panelOpenings"; bid: number; list: NonNullable<AirPanelOpts["openings"]> };

/** Nowe wyniki analizy paneli jednego wybuchu (`hits`, `bends`: przyrost od poprzedniej wiadomości); `done` = koniec. */
export interface PanelMsg {
  bid: number;
  hits: PanelHitMsg[];
  bends: AirPanelJob["bends"];
  done: boolean;
  panels: number;
  rooms: AirPanelJob["rooms"];
  ms: number;
  evalMs: number;
  error?: string;
}
/** `PanelHit` z policzonymi węzłami (indeksy pola świata). */
export type PanelHitMsg = Omit<PanelHit, "nodes"> & { nodes: Int32Array | null };

/** Zdarzenia worker → główny wątek, w kolejności, w jakiej zaszły; po każdym kroku pozy wszystkich ciał. */
export type PhysEvt =
  | { t: "added"; id: number; frag: FragMsg; persistent: boolean }
  | { t: "removed"; id: number; dissolved?: { at: [number, number, number]; mass: number; materialIdx: number } }
  | { t: "jointBreak"; at: [number, number, number]; materialIdx: number }
  /** Ekstremum z workera (ujście `setExtremeSink` tam) i zrzut do odtworzenia (`onReplay`). */
  | { t: "extreme"; name: string; value: number; lo: number; hi: number; detail?: Record<string, unknown> }
  | { t: "replay"; dump: object }
  /** Udar rozstrzygnięty w workerze (`impactLog`, raport po kroku, z wynikiem przekrojów). */
  | { t: "impact"; report: ImpactReport }
  | { t: "reshaped"; id: number; frag: FragMsg }
  | { t: "field"; region: RegionMsg }
  | { t: "blastDone"; bid: number; d: BodyBlastMsg }
  | { t: "error"; message: string; stack?: string };

/** `BodyBlastDone` w wiadomości: wektory jako tablice, `byMaterial` jako pary. */
export interface BodyBlastMsg {
  bodyId: number;
  massKg: number;
  result: Omit<BlastResult, "byMaterial"> & { byMaterial: Array<[number, number]> };
  crater: [number, number, number] | null;
  crumbled: { removed: number; materialIdx: number; center: [number, number, number] } | null;
  parts: number;
  ms: number;
  slices: number;
}

const v3 = (v: { x: number; y: number; z: number }): [number, number, number] => [v.x, v.y, v.z];

export function blastDoneToMsg(d: BodyBlastDone): BodyBlastMsg {
  return {
    bodyId: d.bodyId, massKg: d.massKg, result: { ...d.result, byMaterial: [...d.result.byMaterial] },
    crater: d.crater ? v3(d.crater) : null,
    crumbled: d.crumbled ? { removed: d.crumbled.removed, materialIdx: d.crumbled.materialIdx, center: v3(d.crumbled.center) } : null,
    parts: d.parts, ms: d.ms, slices: d.slices,
  };
}

export function blastDoneFromMsg(m: BodyBlastMsg): BodyBlastDone {
  return {
    bodyId: m.bodyId, massKg: m.massKg, result: { ...m.result, byMaterial: new Map(m.result.byMaterial) },
    crater: m.crater ? new THREE.Vector3(...m.crater) : null,
    crumbled: m.crumbled ? { removed: m.crumbled.removed, materialIdx: m.crumbled.materialIdx, center: new THREE.Vector3(...m.crumbled.center) } : null,
    parts: m.parts, ms: m.ms, slices: m.slices,
  };
}

export interface PhysStepResult {
  events: PhysEvt[];
  poses: Float64Array;
  stepMs: number;
  stats: Record<string, number> | null;
  /** Zegar symulacji i spowolnienie (jak `FragmentSystem.clock`/`slowdown` w workerze). */
  clock?: number;
  slowdown?: number;
  /** Łańcuchy zmienione w kroku: pozycje cząstek i zerwane ogniwa. */
  chains?: Array<{ id: number; version: number; pos: Float64Array; broken: Uint8Array; startHeld: boolean }>;
  /** Suma impulsów styków na obszar belki (`sink`), w kolejności obszarów. */
  sink?: number[];
}
