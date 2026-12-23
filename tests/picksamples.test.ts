import { describe, expect, it } from "vitest";
import { createRng } from "../src/core";
import { pickSamples, SAMPLE_COVER_CELLS, surfaceSamples } from "../src/world/detach";
import { DensityField, ISO } from "../src/world/field";

/** Dawna wersja (dwa przebiegi na próbkę): wzorzec, z którym szybsza musi się zgadzać co do bitu. */
function reference(pts: number[], max: number, cover: number): Float32Array {
  const n = pts.length / 3;
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) dist[i] = pts[i * 3]! ** 2 + pts[i * 3 + 1]! ** 2 + pts[i * 3 + 2]! ** 2;
  max = Math.min(max, n);
  const out = new Float32Array(max * 3);
  let used = max;
  const far = new Float64Array(8).fill(-1), farIdx = new Int32Array(8).fill(-1), seed: number[] = [];
  for (let i = 0; i < n; i++) { const o = (pts[i * 3]! >= 0 ? 1 : 0) | (pts[i * 3 + 1]! >= 0 ? 2 : 0) | (pts[i * 3 + 2]! >= 0 ? 4 : 0); if (dist[i]! > far[o]!) { far[o] = dist[i]!; farIdx[o] = i; } }
  for (let o = 0; o < 8; o++) if (farIdx[o]! >= 0) seed.push(farIdx[o]!);
  for (let m = 0; m < max; m++) {
    let best = 0;
    if (m < seed.length) best = seed[m]!;
    else { let bd = -1; for (let i = 0; i < n; i++) if (dist[i]! > bd) { bd = dist[i]!; best = i; } if (bd < cover * cover) { used = m; break; } }
    const x = pts[best * 3]!, y = pts[best * 3 + 1]!, z = pts[best * 3 + 2]!;
    out[m * 3] = x; out[m * 3 + 1] = y; out[m * 3 + 2] = z;
    for (let i = 0; i < n; i++) { const d = (pts[i * 3]! - x) ** 2 + (pts[i * 3 + 1]! - y) ** 2 + (pts[i * 3 + 2]! - z) ** 2; if (d < dist[i]!) dist[i] = d; }
  }
  return used === max ? out : out.slice(0, used * 3);
}

describe("pickSamples (próbki powierzchni ciała, najdalszy punkt)", () => {
  it("wersja jednoprzebiegowa daje te same próbki co dawna, także z pokryciem `cover`", () => {
    const rng = createRng(7);
    for (const [n, max, cover] of [[3000, 512, 0], [5000, 256, 0.05], [900, 512, 0.1], [40, 16, 0]] as const) {
      const pts: number[] = [];
      for (let i = 0; i < n; i++) pts.push(Math.round((rng() - 0.5) * 80) * 0.025, Math.round((rng() - 0.5) * 30) * 0.025, Math.round((rng() - 0.5) * 50) * 0.025);
      expect(Array.from(pickSamples(pts, max, cover))).toEqual(Array.from(reference(pts, max, cover)));
    }
    // Płaska płyta (jedna współrzędna stała) i odcinek: pudełko o zerowej objętości.
    const flat: number[] = [], line: number[] = [];
    for (let i = 0; i < 2000; i++) { flat.push(Math.round((rng() - 0.5) * 60) * 0.025, 0.0125, Math.round((rng() - 0.5) * 60) * 0.025); line.push(i * 0.001 - 1, 0, 0); }
    expect(Array.from(pickSamples(flat, 512, 0))).toEqual(Array.from(reference(flat, 512, 0)));
    expect(Array.from(pickSamples(line, 64, 0))).toEqual(Array.from(reference(line, 64, 0)));
  });
});

describe("surfaceSamples: odczyt sąsiadów wprost z tablicy", () => {
  /** Dawny zbiór punktów powierzchni (12 wywołań `get` na węzeł), wzorzec dla szybszej wersji. */
  const surfaceRef = (f: DensityField, com: { x: number; y: number; z: number }): number[] => {
    const c = f.cell, out: number[] = [];
    for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
      if (f.density[f.idx(i, j, k)]! < ISO) continue;
      const ex = (f.get(i + 1, j, k) < ISO ? 1 : 0) - (f.get(i - 1, j, k) < ISO ? 1 : 0);
      const ey = (f.get(i, j + 1, k) < ISO ? 1 : 0) - (f.get(i, j - 1, k) < ISO ? 1 : 0);
      const ez = (f.get(i, j, k + 1) < ISO ? 1 : 0) - (f.get(i, j, k - 1) < ISO ? 1 : 0);
      const open = f.get(i + 1, j, k) < ISO || f.get(i - 1, j, k) < ISO || f.get(i, j + 1, k) < ISO || f.get(i, j - 1, k) < ISO || f.get(i, j, k + 1) < ISO || f.get(i, j, k - 1) < ISO;
      if (!open) continue;
      const el = Math.hypot(ex, ey, ez), off = el > 0 ? (0.5 * c) / el : 0;
      out.push(i * c + ex * off - com.x, j * c + ey * off - com.y, k * c + ez * off - com.z);
    }
    return out;
  };
  it("losowe bryły (także materiał na brzegu pola) dają te same próbki co do bitu", () => {
    const rng = createRng(7);
    for (let t = 0; t < 12; t++) {
      const f = new DensityField(4 + Math.floor(rng() * 20), 4 + Math.floor(rng() * 20), 4 + Math.floor(rng() * 20), 0.025);
      for (let q = 0; q < f.density.length; q++) f.density[q] = rng() < 0.6 ? 1 : rng() < 0.5 ? ISO * 0.99 : 0;
      const com = { x: rng() * 0.2, y: rng() * 0.2, z: rng() * 0.2 };
      expect(Array.from(surfaceSamples(f, com))).toEqual(Array.from(pickSamples(surfaceRef(f, com), 512, SAMPLE_COVER_CELLS * f.cell)));
    }
  });
});
