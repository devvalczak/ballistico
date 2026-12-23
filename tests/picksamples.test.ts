import { describe, expect, it } from "vitest";
import { createRng } from "../src/core";
import { pickSamples } from "../src/world/detach";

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
