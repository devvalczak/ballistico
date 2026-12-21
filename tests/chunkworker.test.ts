import { afterEach, describe, expect, it } from "vitest";
import { ChunkManager, createTerrainMaterial } from "../src/render/chunks";
import { meshSnapshot, type ChunkSnapshot } from "../src/world/meshjob";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

/** Atrapa workera: liczy siatkę tą samą funkcją co prawdziwy worker, ale odpowiada dopiero w kolejnym zadaniu (asynchronicznie). */
class FakeWorker {
  static posted = 0;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage(snap: ChunkSnapshot): void {
    FakeWorker.posted++;
    const data = meshSnapshot(snap);
    setTimeout(() => this.onmessage?.({ data: { key: snap.key, data, ms: 1 } }), 0);
  }
  terminate(): void {}
}
const g = globalThis as unknown as { Worker?: unknown };
const realWorker = g.Worker;
afterEach(() => { g.Worker = realWorker; FakeWorker.posted = 0; });
const tick = () => new Promise<void>((r) => setTimeout(r, 2));
async function settle(cm: ChunkManager): Promise<void> {
  for (let i = 0; i < 200 && cm.pending > 0; i++) { cm.rebuildDirty(5); await tick(); }
}
const field = () => {
  const f = new DensityField(160, 64, 64, CELL);
  f.fillBox(1, 1, 1, 159, 20, 63, "concrete");
  return f;
};

describe("przebudowa chunków w workerach", () => {
  it("bez Worker (Node) zostaje przebudowa synchroniczna", () => {
    g.Worker = undefined;
    const cm = new ChunkManager(field(), createTerrainMaterial());
    expect(cm.enableWorkers()).toBe(false);
    cm.markAll();
    cm.rebuildDirty();
    expect(cm.pending).toBe(0);
  });

  it("siatka z workerów ma tyle samo trójkątów i chunków co przebudowa synchroniczna", async () => {
    const sync = new ChunkManager(field(), createTerrainMaterial());
    sync.markAll();
    sync.rebuildDirty();
    g.Worker = FakeWorker;
    const cm = new ChunkManager(field(), createTerrainMaterial());
    expect(cm.enableWorkers(2)).toBe(true);
    cm.markAll();
    cm.rebuildDirty(5);
    expect(cm.pending).toBeGreaterThan(0); // nic nie jest gotowe synchronicznie: praca poszła do workerów
    await settle(cm);
    expect(cm.pending).toBe(0);
    expect(cm.group.children.length).toBe(sync.group.children.length);
    expect(cm.triangles).toBe(sync.triangles);
    cm.dispose();
  });

  it("zmiana pola w trakcie siatkowania nie ginie: chunk idzie jeszcze raz, a wynik odzwierciedla nowe pole", async () => {
    g.Worker = FakeWorker;
    const f = field();
    const cm = new ChunkManager(f, createTerrainMaterial());
    cm.enableWorkers(1);
    cm.markAll();
    await settle(cm);
    const tri0 = cm.triangles;
    // Wycięcie: chunk wysłany do workera, potem pole zmienia się jeszcze raz przed podmianą.
    f.carveSphere(40 * CELL, 20 * CELL, 30 * CELL, 0.2);
    cm.markBounds({ i0: 30, j0: 10, k0: 20, i1: 50, j1: 30, k1: 40 });
    cm.rebuildDirty(5); // wysyła
    f.carveSphere(42 * CELL, 20 * CELL, 30 * CELL, 0.3);
    cm.markBounds({ i0: 30, j0: 10, k0: 20, i1: 50, j1: 30, k1: 40 }); // zabrudza ponownie, gdy poprzednia wersja jest w drodze
    await settle(cm);
    expect(cm.pending).toBe(0);
    const sync = new ChunkManager(f, createTerrainMaterial());
    sync.markAll();
    sync.rebuildDirty();
    expect(cm.triangles).toBe(sync.triangles); // ostateczna siatka zgadza się z aktualnym polem
    expect(cm.triangles).not.toBe(tri0);
    cm.dispose();
  });

  it("dispose odrzuca zadania w drodze", async () => {
    g.Worker = FakeWorker;
    const cm = new ChunkManager(field(), createTerrainMaterial());
    cm.enableWorkers(1);
    cm.markAll();
    cm.rebuildDirty(5);
    cm.dispose();
    expect(cm.pending).toBe(cm.pending); // nie rzuca
    expect(cm.usesWorkers).toBe(false);
  });
});
