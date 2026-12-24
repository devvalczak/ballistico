import * as THREE from "three";
import type { Bounds, DensityField } from "../world/field";
import { OcclusionGrid } from "../world/occlusion";
import { CELL } from "../world/scene";
import { CHUNK } from "../world/surfaceNets";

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

interface Entry { lo: [number, number, number]; hi: [number, number, number]; seen: number; /** `castShadow` nadany przez ChunkManager (szkło i podgląd: false). */ cast: boolean }
/** Siatki dalej niż tyle od kamery nie rzucają cienia (latarka: mapa cieni przerysowana co klatkę, zasięg światła 28 m). */
const SHADOW_M = 10;

export class OcclusionCuller {
  private grid: OcclusionGrid | null = null;
  private info = new WeakMap<THREE.Object3D, Entry>();
  private cursor = 0;
  private box = new THREE.Box3();
  enabled = true;
  /** Rysuj też sąsiadów widzianych chunków (zapas na ruch kosztem ok. 1/3 więcej siatek). */
  dilate = true;
  /** Zasięg rzucania cienia przez siatki chunków (m; Infinity = bez ograniczenia). */
  shadowM = SHADOW_M;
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
    for (const m of this.group().children) {
      m.visible = true;
      const e = this.info.get(m);
      if (e) m.castShadow = e.cast;
    }
    this.grid = null;
  }

  private entry(m: THREE.Object3D, now: number): Entry | null {
    let e = this.info.get(m);
    if (e) return e;
    const g = (m as THREE.Mesh).geometry;
    if (!g) return null;
    if (!g.boundingBox) g.computeBoundingBox();
    this.box.copy(g.boundingBox!).applyMatrix4(m.matrixWorld);
    e = { lo: [this.box.min.x, this.box.min.y, this.box.min.z], hi: [this.box.max.x, this.box.max.y, this.box.max.z], seen: now, cast: m.castShadow };
    this.info.set(m, e);
    return e;
  }

  private cycleStart = 0;
  private cycleS = 1;
  private viewCursor = 0;
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();

  /** Klucz chunka z pudełka siatki (kilka siatek na chunk: teren, szkło). */
  private key(e: Entry): number {
    const s = CHUNK * CELL;
    const kx = Math.floor((e.lo[0] + e.hi[0]) / 2 / s), ky = Math.floor((e.lo[1] + e.hi[1]) / 2 / s), kz = Math.floor((e.lo[2] + e.hi[2]) / 2 / s);
    return (kx + 512) + 1024 * ((ky + 512) + 1024 * (kz + 512));
  }

  update(camera: THREE.Camera, now: number): void {
    const meshes = this.group().children;
    const grid = this.grid;
    if (!grid || !this.enabled) {
      for (const m of meshes) { m.visible = true; const e = this.info.get(m); if (e) m.castShadow = e.cast; }
      return;
    }
    const eye = camera.position;
    const t0 = performance.now();
    const n = meshes.length;
    const hold = Math.max(HOLD_S, this.cycleS * 1.5 + 0.2);
    camera.updateMatrixWorld();
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    // 1) Najpierw ukryte siatki w polu widzenia: to one dają dziury przy ruchu i obrocie.
    let scanned = 0;
    while (scanned < n && performance.now() - t0 < BUDGET_MS / 2) {
      if (this.viewCursor >= n) this.viewCursor = 0;
      const m = meshes[this.viewCursor++]!;
      scanned++;
      const e = this.entry(m, now);
      if (!e || now - e.seen < hold) continue;
      this.box.min.set(e.lo[0], e.lo[1], e.lo[2]); this.box.max.set(e.hi[0], e.hi[1], e.hi[2]);
      if (!this.frustum.intersectsBox(this.box)) continue;
      if (grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    // 2) Reszta budżetu: wszystkie siatki po kolei (pełny obieg trwa `cycleS`), żeby widoczne nie wygasały.
    let tested = 0;
    while (tested < n && performance.now() - t0 < BUDGET_MS) {
      if (this.cursor >= n) { this.cursor = 0; this.cycleS = now - this.cycleStart; this.cycleStart = now; }
      const m = meshes[this.cursor++]!;
      tested++;
      const e = this.entry(m, now);
      if (e && grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    // 3) Widoczne: blisko, widziane niedawno albo sąsiad (26 chunków wokół) widzianego: zapas na ruch, zanim obieg dojdzie do nowej siatki.
    this.lit.clear();
    for (const m of meshes) {
      const e = this.entry(m, now);
      if (e && now - e.seen < hold) this.lit.add(this.key(e));
    }
    const S = 1024 * 1024;
    let drawn = 0;
    for (const m of meshes) {
      const e = this.entry(m, now);
      if (!e) { m.visible = true; continue; }
      let vis = dist2(e, eye) < NEAR_M * NEAR_M || now - e.seen < hold;
      if (!vis && this.dilate) {
        const k = this.key(e);
        for (let dz = -1; dz <= 1 && !vis; dz++) for (let dy = -1; dy <= 1 && !vis; dy++) for (let dx = -1; dx <= 1 && !vis; dx++) if (this.lit.has(k + dx + 1024 * dy + S * dz)) vis = true;
      }
      m.visible = vis;
      if (vis) m.castShadow = e.cast && dist2(e, eye) < this.shadowM * this.shadowM;
      if (vis) drawn++;
    }
    this.stats = { drawn, total: n, ms: performance.now() - t0 };
  }
  private lit = new Set<number>();
}

function dist2(e: Entry, p: THREE.Vector3): number {
  const dx = Math.max(e.lo[0] - p.x, 0, p.x - e.hi[0]), dy = Math.max(e.lo[1] - p.y, 0, p.y - e.hi[1]), dz = Math.max(e.lo[2] - p.z, 0, p.z - e.hi[2]);
  return dx * dx + dy * dy + dz * dz;
}
