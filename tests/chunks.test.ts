import { describe, expect, it } from "vitest";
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
    expect(cm.triangles).toBeGreaterThan(0);
    // Zmiana daleko (x ≈ 140), potem blisko (x ≈ 10): ostatnia zmiana wyznacza ognisko.
    cm.markBounds({ i0: 138, j0: 10, k0: 10, i1: 142, j1: 14, k1: 14 });
    cm.markBounds({ i0: 8, j0: 10, k0: 10, i1: 12, j1: 14, k1: 14 });
    const pendingBefore = cm.pending;
    expect(pendingBefore).toBeGreaterThanOrEqual(2);
    const applied: number[] = [];
    cm.onApply = (k) => applied.push(k);
    cm.rebuildDirty(0); // jeden chunk: najbliższy ostatniej zmianie
    expect(cm.pending).toBe(pendingBefore - 1);
    expect(applied.length).toBe(1);
    expect(cm.chunkCenter(applied[0]!)[0]).toBeLessThan(40); // przy x ≈ 10, nie przy 140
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
    const applied: number[] = [];
    cm.onApply = (k) => applied.push(k);
    for (let i = 0; i < high; i++) cm.rebuildDirty(0); // tyle kroków, ile chunków z geometrią
    expect(cm.pendingHigh).toBe(0);
    // Przebudowane zostały chunki przy kraterze (x ≈ 10), a nie ze strefy odcienia (x ≥ 100).
    expect(applied.length).toBe(high);
    for (const k of applied) expect(cm.chunkCenter(k)[0]).toBeLessThan(40);
    expect(cm.pending).toBeGreaterThan(0); // odcień dochodzi później
    cm.rebuildDirty();
    expect(cm.pending).toBe(0);
  });
  it("nieprzezroczyste chunki w jednym BatchedMesh: przebudowa w miejscu, licznik trójkątów zgodny, bufor rośnie", () => {
    const f = new DensityField(160, 64, 64, CELL);
    f.fillBox(1, 1, 1, 159, 20, 63, "concrete");
    const cm = new ChunkManager(f, createTerrainMaterial());
    cm.markAll();
    cm.rebuildDirty();
    expect(cm.batch).not.toBeNull();
    expect(cm.group.children.length).toBe(1); // bez szkła: tylko paczka
    const total = cm.triangles, parts = cm.parts.length;
    expect(parts).toBeGreaterThan(1);
    // Mały krater: chunki przebudowane w miejscu (ta sama liczba części), licznik trójkątów liczony od nowa.
    const b = f.carveSphere(43 * CELL, 20 * CELL, 23 * CELL, 3 * CELL)!;
    cm.markBounds(b);
    cm.rebuildDirty();
    expect(cm.parts.length).toBe(parts);
    expect(cm.triangles).not.toBe(total);
    // Pełna przebudowa daje ten sam licznik co świeży menedżer na tym samym polu.
    const fresh = new ChunkManager(f, createTerrainMaterial());
    fresh.markAll();
    fresh.rebuildDirty();
    expect(cm.triangles).toBe(fresh.triangles);
    // Części mają spójne indeksy na liście (usuwanie przez zamianę z ostatnim).
    cm.parts.forEach((p, i) => expect(p.slot).toBe(i));
  });
});
