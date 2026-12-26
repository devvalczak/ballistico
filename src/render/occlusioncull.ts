import * as THREE from "three";
import type { Bounds, DensityField } from "../world/field";
import { OcclusionGrid } from "../world/occlusion";
import { CELL } from "../world/scene";
import { CHUNK } from "../world/surfaceNets";
import type { ChunkPart } from "./chunks";

/**
 * Ukrywanie siatek chunków zasłoniętych murem (tryb lochów): lochy to wiele pomieszczeń, a z jednego widać ok. 20% chunków, więc
 * bez tego rysujemy ok. 2000 siatek i 3 mln trójkątów na klatkę. Test promieniami po zgrubnej siatce `OcclusionGrid`, rozłożony na
 * klatki (budżet czasu), z zapasem: chunk widziany w ostatniej sekundzie zostaje widoczny, a chunk bliżej niż `NEAR_M` od kamery
 * jest zawsze rysowany (brak dziur przy wejściu do nowego pomieszczenia). Nowa siatka (przebudowa) jest widoczna do pierwszego testu.
 * Działa na częściach chunków (`ChunkManager.parts`: instancja we wspólnym `BatchedMesh` albo osobna siatka szyby); `release` przywraca wszystkie.
 */
const HOLD_S = 1.0;
const NEAR_M = 4;
const BUDGET_MS = 1.2;
/** Przesunięcie kamery (m), od którego widoczność liczymy od nowa. */
const MOVE_M = 0.05;

type Entry = ChunkPart;
/** Siatki dalej niż tyle od kamery nie rzucają cienia (latarka: mapa cieni przerysowana co klatkę, zasięg światła 28 m). */
const SHADOW_M = 10;

export class OcclusionCuller {
  private grid: OcclusionGrid | null = null;
  private cursor = 0;
  private box = new THREE.Box3();
  enabled = true;
  /** Rysuj też sąsiadów widzianych chunków (zapas na ruch kosztem ok. 1/3 więcej siatek). */
  dilate = true;
  /** Zasięg rzucania cienia przez siatki chunków (m; Infinity = bez ograniczenia). */
  shadowM = SHADOW_M;
  /** Diagnostyka: siatki narysowane / wszystkie w ostatniej klatce, czas testów (ms). */
  stats = { drawn: 0, total: 0, ms: 0 };

  constructor(private parts: () => readonly ChunkPart[]) {}

  enter(field: DensityField): void {
    this.grid = new OcclusionGrid(field);
    this.cursor = 0;
    this.ref = null;
    this.frozenAt = -1;
    const n = (v: number) => Math.ceil(v / CHUNK) + 2;
    this.gx = n(field.nx); this.gy = n(field.ny); this.gz = n(field.nz);
    this.lit = new Uint16Array(this.gx * this.gy * this.gz);
    this.stamp = 0;
  }

  fieldChanged(b: Bounds): void { this.grid?.update(b); this.ref = null; }

  release(): void {
    for (const p of this.parts()) p.apply(true, p.cast);
    this.grid = null;
  }

  private cycleStart = 0;
  private cycleS = 1;
  private viewCursor = 0;
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();

  /** Gęsta siatka chunków z ramką jednej komórki: stempel klatki, w której komórka sąsiaduje z widzianym chunkiem. */
  private lit = new Uint16Array(0);
  private stamp = 0;
  private gx = 0;
  private gy = 0;
  private gz = 0;
  /** Komórka chunka części (kilka części na chunk: teren, szkło); część zostaje w swoim chunku, więc liczymy ją raz. */
  private cell(e: Entry): number {
    if (e.cullCell !== undefined) return e.cullCell;
    const s = CHUNK * CELL, at = (m: 0 | 1 | 2, n: number) => Math.min(n - 2, Math.max(1, Math.floor((e.lo[m] + e.hi[m]) / 2 / s) + 1));
    return (e.cullCell = at(0, this.gx) + this.gx * (at(1, this.gy) + this.gy * at(2, this.gz)));
  }

  /** Miejsce kamery i chwila ostatniej zmiany (ruch kamery, pole, nowe siatki); null = zmiana zgłoszona. */
  private ref: { x: number; y: number; z: number; at: number; parts: number } | null = null;
  private frozenAt = -1;
  /**
   * Kamera stoi (obrót nie zmienia tego, co zasłaniają mury) i nic się nie zmieniło dłużej, niż trwa pełny obieg z zapasem: widoczność jest
   * ustalona, więc nie liczymy nic. Po wznowieniu chwile `seen` przesuwamy o czas postoju, żeby widoczne siatki nie wygasły naraz.
   */
  private still(meshes: readonly Entry[], eye: { x: number; y: number; z: number }, now: number): boolean {
    const r = this.ref;
    let same = this.grid !== null && this.enabled && r !== null && r.parts === meshes.length && Math.hypot(eye.x - r.x, eye.y - r.y, eye.z - r.z) < MOVE_M;
    if (same && this.frozenAt >= 0) for (const e of meshes) if (e.seen > this.frozenAt) { same = false; break; } // siatka dodana w czasie postoju
    if (same && this.frozenAt < 0) {
      if (now - r!.at > 2 * Math.max(HOLD_S, this.cycleS * 1.5 + 0.2)) this.frozenAt = now;
      return this.frozenAt >= 0;
    }
    if (same) return true;
    if (this.frozenAt >= 0) for (const e of meshes) if (e.seen <= this.frozenAt) e.seen += now - this.frozenAt;
    this.frozenAt = -1;
    this.ref = { x: eye.x, y: eye.y, z: eye.z, at: now, parts: meshes.length };
    return false;
  }

  update(camera: THREE.Camera, now: number): void {
    const meshes = this.parts();
    const grid = this.grid;
    if (this.still(meshes, camera.position, now)) return;
    if (!grid || !this.enabled) {
      for (const p of meshes) p.apply(true, p.cast);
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
      const e = meshes[this.viewCursor++]!;
      scanned++;
      if (now - e.seen < hold) continue;
      this.box.min.set(e.lo[0], e.lo[1], e.lo[2]); this.box.max.set(e.hi[0], e.hi[1], e.hi[2]);
      if (!this.frustum.intersectsBox(this.box)) continue;
      if (grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    // 2) Reszta budżetu: wszystkie siatki po kolei (pełny obieg trwa `cycleS`), żeby widoczne nie wygasały.
    let tested = 0;
    while (tested < n && performance.now() - t0 < BUDGET_MS) {
      if (this.cursor >= n) { this.cursor = 0; this.cycleS = now - this.cycleStart; this.cycleStart = now; }
      const e = meshes[this.cursor++]!;
      tested++;
      if (grid.boxVisible(eye.x, eye.y, eye.z, e.lo, e.hi)) e.seen = now;
    }
    // 3) Widoczne: blisko, widziane niedawno albo sąsiad (26 chunków wokół) widzianego: zapas na ruch, zanim obieg dojdzie do nowej siatki.
    // Sąsiedzi przez stemple w gęstej siatce chunków (dawniej 27 zapytań do zbioru na każdą ukrytą siatkę: ok. 1 ms na klatkę).
    const lit = this.lit, X = this.gx, Y = X * this.gy;
    if (this.dilate) {
      if (++this.stamp > 65535) { lit.fill(0); this.stamp = 1; }
      for (const e of meshes) {
        if (now - e.seen >= hold) continue;
        const k = this.cell(e);
        for (let dz = -Y; dz <= Y; dz += Y) for (let dy = -X; dy <= X; dy += X) for (let dx = -1; dx <= 1; dx++) lit[k + dx + dy + dz] = this.stamp;
      }
    }
    let drawn = 0;
    for (const e of meshes) {
      let vis = dist2(e, eye) < NEAR_M * NEAR_M || now - e.seen < hold;
      if (!vis && this.dilate) vis = lit[this.cell(e)] === this.stamp;
      e.apply(vis, vis && e.cast && dist2(e, eye) < this.shadowM * this.shadowM);
      if (vis) drawn++;
    }
    this.stats = { drawn, total: n, ms: performance.now() - t0 };
  }
}

function dist2(e: Entry, p: THREE.Vector3): number {
  const dx = Math.max(e.lo[0] - p.x, 0, p.x - e.hi[0]), dy = Math.max(e.lo[1] - p.y, 0, p.y - e.hi[1]), dz = Math.max(e.lo[2] - p.z, 0, p.z - e.hi[2]);
  return dx * dx + dy * dy + dz * dz;
}
