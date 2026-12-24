import * as THREE from "three";
import type { Bounds, DensityField } from "../world/field";
import { OcclusionGrid } from "../world/occlusion";

/**
 * Ukrywanie siatek chunków zasłoniętych murem (tryb lochów): lochy to wiele pomieszczeń, a z jednego widać ok. 20% chunków, więc
 * bez tego rysujemy ok. 2000 siatek i 3 mln trójkątów na klatkę. Test promieniami po zgrubnej siatce `OcclusionGrid`, rozłożony na
 * klatki (budżet czasu), z zapasem: chunk widziany w ostatniej sekundzie zostaje widoczny, a chunk bliżej niż `NEAR_M` od kamery
 * jest zawsze rysowany (brak dziur przy wejściu do nowego pomieszczenia). Nowa siatka (przebudowa) jest widoczna do pierwszego testu.
 * Zmienia tylko `mesh.visible` siatek w grupie chunków (ChunkManager tego pola nie używa); `release` przywraca wszystkie.
 */
const HOLD_S = 1.0;
const NEAR_M = 4;
const BUDGET_MS = 1.2;

interface Entry { lo: [number, number, number]; hi: [number, number, number]; seen: number }

export class OcclusionCuller {
  private grid: OcclusionGrid | null = null;
  private info = new WeakMap<THREE.Object3D, Entry>();
  private cursor = 0;
  private box = new THREE.Box3();
  enabled = true;
  /** Diagnostyka: siatki narysowane / wszystkie w ostatniej klatce, czas testów (ms). */
  stats = { drawn: 0, total: 0, ms: 0 };

  constructor(private group: () => THREE.Object3D) {}

  enter(field: DensityField): void {
    this.grid = new OcclusionGrid(field);
    this.info = new WeakMap();
    this.cursor = 0;
  }

  fieldChanged(b: Bounds): void { this.grid?.update(b); }

  release(): void {
    for (const m of this.group().children) m.visible = true;
    this.grid = null;
  }

  private entry(m: THREE.Object3D, now: number): Entry | null {
    let e = this.info.get(m);
    if (e) return e;
    const g = (m as THREE.Mesh).geometry;
    if (!g) return null;
    if (!g.boundingBox) g.computeBoundingBox();
    this.box.copy(g.boundingBox!).applyMatrix4(m.matrixWorld);
    e = { lo: [this.box.min.x, this.box.min.y, this.box.min.z], hi: [this.box.max.x, this.box.max.y, this.box.max.z], seen: now };
    this.info.set(m, e);
    return e;
  }

  private cycleStart = 0;
  private cycleS = 1;
  private nearCursor = 0;

  update(eye: THREE.Vector3, now: number): void {
    const meshes = this.group().children;
    const grid = this.grid;
    if (!grid || !this.enabled) { for (const m of meshes) m.visible = true; return; }
    const t0 = performance.now();
    const n = meshes.length;
    // Pół budżetu: wszystkie siatki po kolei (pełny obieg trwa `cycleS`); pół: ukryte siatki bliżej niż 12 m, żeby pomieszczenie
    // za drzwiami pojawiało się od razu, a nie po pełnym obiegu.
    let tested = 0;
    while (tested < n && performance.now() - t0 < BUDGET_MS / 2) {
      if (this.cursor >= n) { this.cursor = 0; this.cycleS = now - this.cycleStart; this.cycleStart = now; }
      const m = meshes[this.cursor++]!;
      tested++;
      const e = this.entry(m, now);
      if (e && grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    const hold = Math.max(HOLD_S, this.cycleS * 1.5 + 0.2);
    let scanned = 0;
    while (scanned < n && performance.now() - t0 < BUDGET_MS) {
      if (this.nearCursor >= n) this.nearCursor = 0;
      const m = meshes[this.nearCursor++]!;
      scanned++;
      const e = this.entry(m, now);
      if (!e || now - e.seen < hold) continue;
      if (dist2(e, eye) > 144) continue;
      if (grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    let drawn = 0;
    for (const m of meshes) {
      const e = this.entry(m, now);
      if (!e) { m.visible = true; continue; }
      m.visible = dist2(e, eye) < NEAR_M * NEAR_M || now - e.seen < hold;
      if (m.visible) drawn++;
    }
    this.stats = { drawn, total: n, ms: performance.now() - t0 };
  }
}

function dist2(e: Entry, p: THREE.Vector3): number {
  const dx = Math.max(e.lo[0] - p.x, 0, p.x - e.hi[0]), dy = Math.max(e.lo[1] - p.y, 0, p.y - e.hi[1]), dz = Math.max(e.lo[2] - p.z, 0, p.z - e.hi[2]);
  return dx * dx + dy * dy + dz * dz;
}
