/**
 * Analiza przekrojów ciała w osobnym wątku (udar, `FragmentSystem.impactBody`): migawka pola ciała do przesłania do workera, odtworzenie pola
 * i ta sama analiza (`scanSections`). Czyste (bez DOM i Three.js): worker `render/scanworker.ts`, testy `tests/scanjob.test.ts`.
 * Wynik z migawki musi być identyczny z analizą pola, z którego migawkę zrobiono.
 */
import type { Material } from "../core";
import { ByteStore, DensityField, type Bounds } from "./field";
import { scanSections, type ScanOptions, type Section } from "./structure";

/** Pole ciała do przesłania: tablice kopiowane (pole ciała może się zmienić, zanim analiza skończy). */
export interface FieldSnapshot {
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  density: Float32Array;
  material: Uint8Array;
  /** Słoje per węzeł albo null (pole bez słojów). */
  grain: Uint8Array | null;
  /** Uszkodzenie 0..255 per węzeł albo null. */
  damage: Uint8Array | null;
  /** Temperatura węzłów gorętszych niż otoczenie: pary [indeks, °C] albo null. */
  heat: Float64Array | null;
}

const storeToArray = (s: ByteStore, n: number): Uint8Array | null => {
  if (s.pageCount === 0) return null;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = s.get(i);
  return out;
};

export function snapshotField(f: DensityField): FieldSnapshot {
  const n = f.density.length;
  let heat: Float64Array | null = null;
  if (f.heat && f.heat.size > 0) {
    heat = new Float64Array(f.heat.size * 2);
    let i = 0;
    for (const [k, v] of f.heat) { heat[i++] = k; heat[i++] = v; }
  }
  return { nx: f.nx, ny: f.ny, nz: f.nz, cell: f.cell, density: f.density.slice(), material: f.material.slice(), grain: storeToArray(f.grain, n), damage: f.damage ? storeToArray(f.damage, n) : null, heat };
}

export function fieldFromSnapshot(s: FieldSnapshot): DensityField {
  const f = new DensityField(s.nx, s.ny, s.nz, s.cell);
  f.density.set(s.density);
  f.material.set(s.material);
  if (s.grain) for (let i = 0; i < s.grain.length; i++) if (s.grain[i]) f.grain.set(i, s.grain[i]!);
  if (s.damage) {
    f.damage = new ByteStore();
    for (let i = 0; i < s.damage.length; i++) if (s.damage[i]) f.damage.set(i, s.damage[i]!);
  }
  if (s.heat) {
    f.heat = new Map();
    for (let i = 0; i < s.heat.length; i += 2) f.heat.set(s.heat[i]!, s.heat[i + 1]!);
  }
  return f;
}

/** Zlecenie analizy (argumenty `scanSections`). */
export interface ScanRequest {
  key: number;
  field: FieldSnapshot;
  bounds: Bounds;
  minRatio: number;
  minPoints: number;
  impulse: number;
  opts: ScanOptions;
}

export function runScan(req: ScanRequest, materials: Map<string, Material>): Section[] {
  return scanSections(fieldFromSnapshot(req.field), req.bounds, materials, req.minRatio, req.minPoints, req.impulse, req.opts);
}

/** Tablice do przeniesienia (bez kopii) w zleceniu. */
export function requestTransfer(req: ScanRequest): ArrayBuffer[] {
  const f = req.field;
  const out = [f.density.buffer, f.material.buffer] as ArrayBuffer[];
  if (f.grain) out.push(f.grain.buffer as ArrayBuffer);
  if (f.damage) out.push(f.damage.buffer as ArrayBuffer);
  if (f.heat) out.push(f.heat.buffer as ArrayBuffer);
  return out;
}
