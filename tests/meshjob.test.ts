import { describe, expect, it } from "vitest";
import { snapshotChunk, meshSnapshot, SNAP_SIZE } from "../src/world/meshjob";
import { CHUNK, meshChunk } from "../src/world/surfaceNets";
import { buildRangeLab } from "../src/world/scene";
import { DensityField } from "../src/world/field";

const same = (a: Float32Array | Uint32Array | Uint8Array, b: Float32Array | Uint32Array | Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

describe("siatkowanie z wycinka pola (worker) = siatkowanie bezpośrednie", () => {
  it("wycinek ma rozmiar chunku z marginesem", () => {
    expect(SNAP_SIZE).toBe(CHUNK + 4);
  });

  it("poligon (ściany, szkło, wał, teren) z uszkodzeniami: każdy chunk daje identyczne pozycje, normalne, kolory i indeksy", () => {
    const f = buildRangeLab();
    // Uszkodzenia (przyciemnienie) i dziura: te same dane muszą dojść do wycinka.
    for (let k = 90; k < 130; k++) for (let j = 20; j < 60; j++) for (let i = 30; i < 80; i++) f.raiseDamage(f.idx(i, j, k), 0.6);
    f.carveSphere(2.0, 1.2, 3.5, 0.3);
    let compared = 0, nonNull = 0;
    const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK);
    for (let cz = 0; cz < Math.min(ncz, 8); cz++) for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < Math.min(ncx, 7); cx++) {
      const a = meshChunk(f, cx, cy, cz, { mergeFlat: true });
      const b = meshSnapshot(snapshotChunk(f, 0, cx, cy, cz));
      compared++;
      if (!a || !b) { expect(!!a).toBe(!!b); continue; }
      nonNull++;
      expect(same(a.positions, b.positions)).toBe(true);
      expect(same(a.normals, b.normals)).toBe(true);
      expect(same(a.colors, b.colors)).toBe(true);
      expect(same(a.indices, b.indices)).toBe(true);
      expect(same(a.glassIndices, b.glassIndices)).toBe(true);
      expect(same(a.crack, b.crack)).toBe(true);
      expect(same(a.mats, b.mats)).toBe(true);
    }
    expect(compared).toBeGreaterThan(100);
    expect(nonNull).toBeGreaterThan(20);
  });

  it("chunk na brzegu świata (margines poza polem) i pole bez uszkodzeń też zgadzają się", () => {
    const f = new DensityField(40, 40, 40, 0.025);
    f.fillBox(0, 0, 0, 40, 10, 40, "concrete");
    f.fillBox(30, 10, 30, 40, 40, 40, "brick");
    for (const [cx, cy, cz] of [[0, 0, 0], [1, 0, 1], [0, 1, 0], [1, 1, 1]] as const) {
      const a = meshChunk(f, cx, cy, cz, { mergeFlat: true });
      const b = meshSnapshot(snapshotChunk(f, 0, cx, cy, cz));
      expect(!!a).toBe(!!b);
      if (a && b) { expect(same(a.positions, b.positions)).toBe(true); expect(same(a.indices, b.indices)).toBe(true); }
    }
  });
});
