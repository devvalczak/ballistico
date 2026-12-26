/**
 * Analiza przekrojów ciała w osobnym wątku (udar, `FragmentSystem.impactBody`): migawka pola ciała do przesłania do workera, odtworzenie pola
 * i ta sama analiza (`scanSections`). Czyste (bez DOM i Three.js): worker `render/scanworker.ts`, testy `tests/scanjob.test.ts`.
 * Wynik z migawki musi być identyczny z analizą pola, z którego migawkę zrobiono.
 */
import type { Material } from "../core";
import { ByteStore, DensityField, type Bounds, type PackedBytes } from "./field";
import { scanSections, type ScanOptions, type Section } from "./structure";

/** Pole ciała do przesłania: tablice kopiowane (pole ciała może się zmienić, zanim analiza skończy). */
export interface FieldSnapshot {
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  dens: Uint16Array;
  material: Uint8Array;
  /** Słoje per węzeł albo null (pole bez słojów). */
  grain: PackedBytes | null;
  /** Uszkodzenie 0..255 per węzeł albo null. */
  damage: PackedBytes | null;
  /** Temperatura węzłów gorętszych niż otoczenie: pary [indeks, °C] albo null. */
  heat: Float64Array | null;
}

export function snapshotField(f: DensityField): FieldSnapshot {
  const n = f.dens.length;
  let heat: Float64Array | null = null;
  if (f.heat && f.heat.size > 0) {
    heat = new Float64Array(f.heat.size * 2);
    let i = 0;
    for (const [k, v] of f.heat) { heat[i++] = k; heat[i++] = v; }
  }
  return { nx: f.nx, ny: f.ny, nz: f.nz, cell: f.cell, dens: f.dens.slice(), material: f.material.slice(), grain: f.grain.pack(n), damage: f.damage ? f.damage.pack(n) : null, heat };
}

/** Pole z migawki. Przejmuje jej tablice (bez drugiej kopii setek MB): migawki użyj tylko raz. */
export function fieldFromSnapshot(s: FieldSnapshot): DensityField {
  const f = new DensityField(s.nx, s.ny, s.nz, s.cell, undefined, s);
  if (s.grain) f.grain = ByteStore.unpack(s.grain, f.dens.length);
  if (s.damage) f.damage = ByteStore.unpack(s.damage, f.dens.length);
  if (s.heat) {
    f.heat = new Map();
    for (let i = 0; i < s.heat.length; i += 2) f.heat.set(s.heat[i]!, s.heat[i + 1]!);
  }
  return f;
}

/** Bufory migawki do przeniesienia w `postMessage` (bez kopii). */
export function snapshotBuffers(f: FieldSnapshot, out: ArrayBuffer[] = []): ArrayBuffer[] {
  out.push(f.dens.buffer as ArrayBuffer, f.material.buffer as ArrayBuffer);
  for (const p of [f.grain, f.damage]) if (p) out.push(p.keys.buffer as ArrayBuffer, p.data.buffer as ArrayBuffer);
  if (f.heat) out.push(f.heat.buffer as ArrayBuffer);
  return out;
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
  return snapshotBuffers(req.field);
}
