import { describe, expect, it } from "vitest";
import type * as THREE from "three";
import { ChunkManager, createTerrainMaterial } from "../src/render/chunks";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

describe("przebudowa chunków", () => {
  it("najpierw chunk najbliższy ostatniej zmianie, niezależnie od kolejności znaczenia", () => {
    const f = new DensityField(160, 64, 64, CELL);
    f.fillBox(1, 1, 1, 159, 20, 63, "concrete");
    const cm = new ChunkManager(f, createTerrainMaterial());
    cm.markAll();
    cm.rebuildDirty();
    const before = cm.group.children.length;
    expect(before).toBeGreaterThan(0);
    // Zmiana daleko (x ≈ 140), potem blisko (x ≈ 10): ostatnia zmiana wyznacza ognisko.
    cm.markBounds({ i0: 138, j0: 10, k0: 10, i1: 142, j1: 14, k1: 14 });
    cm.markBounds({ i0: 8, j0: 10, k0: 10, i1: 12, j1: 14, k1: 14 });
    const pendingBefore = cm.pending;
    expect(pendingBefore).toBeGreaterThanOrEqual(2);
    const meshes = [...cm.group.children];
    cm.rebuildDirty(0); // jeden chunk: najbliższy ostatniej zmianie
    expect(cm.pending).toBe(pendingBefore - 1);
    const replaced = meshes.filter((m) => !cm.group.children.includes(m));
    expect(replaced.length).toBe(1);
    const mid = (replaced[0] as THREE.Mesh).geometry.boundingBox!;
    expect((mid.min.x + mid.max.x) / 2).toBeLessThan(40 * CELL); // przy x ≈ 10, nie przy 140
  });
  it("zmiana samego wyglądu (niski priorytet) czeka na chunki z geometrią i nie przestawia ogniska", () => {
    const f = new DensityField(160, 64, 64, CELL);
    f.fillBox(1, 1, 1, 159, 20, 63, "concrete");
    const cm = new ChunkManager(f, createTerrainMaterial());
    cm.markAll();
    cm.rebuildDirty();
    // Szeroka strefa tylko odcieniowa wokół x ≈ 140 (niski priorytet), a krater (geometria) przy x ≈ 10.
    cm.markBounds({ i0: 100, j0: 5, k0: 5, i1: 150, j1: 20, k1: 60 }, true);
    cm.markBounds({ i0: 8, j0: 10, k0: 10, i1: 12, j1: 14, k1: 14 });
    expect(cm.pendingHigh).toBeGreaterThan(0);
    expect(cm.pending).toBeGreaterThan(cm.pendingHigh);
    const high = cm.pendingHigh;
    const meshes = [...cm.group.children];
    for (let i = 0; i < high; i++) cm.rebuildDirty(0); // tyle kroków, ile chunków z geometrią
    expect(cm.pendingHigh).toBe(0);
    // Przebudowane zostały chunki przy kraterze (x ≈ 10), a nie ze strefy odcienia (x ≥ 100).
    const replaced = meshes.filter((m) => !cm.group.children.includes(m)) as THREE.Mesh[];
    expect(replaced.length).toBe(high);
    for (const m of replaced) expect((m.geometry.boundingBox!.min.x + m.geometry.boundingBox!.max.x) / 2).toBeLessThan(40 * CELL);
    expect(cm.pending).toBeGreaterThan(0); // odcień dochodzi później
    cm.rebuildDirty();
    expect(cm.pending).toBe(0);
  });
});
