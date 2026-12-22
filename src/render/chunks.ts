import * as THREE from "three";
import type { Bounds, DensityField } from "../world/field";
import { snapshotChunk } from "../world/meshjob";
import { CHUNK, meshChunk, type MeshData } from "../world/surfaceNets";

export interface RebuildStats {
  chunks: number;
  ms: number;
}

/** Materiał terenu: kolory z wierzchołków + proceduralny szum 3D (bez tekstur, brak rozciągnięć). */
export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWPos;
float h31(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x),
                 mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),
                 mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float n = 0.5*vnoise(vWPos*18.0) + 0.3*vnoise(vWPos*55.0) + 0.2*vnoise(vWPos*160.0);
diffuseColor.rgb *= 0.65 + 0.7*n;`,
      );
  };
  return mat;
}

const GLASS_CLEAR_ALPHA = 0.22;
const GLASS_CRACK_ALPHA = 0.85;

/** Szkło: półprzezroczyste, bez rzucania cienia i bez zapisu głębi (nie zasłania tego, co za szybą). */
export function createGlassMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.0, transparent: true, depthWrite: false });
}

/** Siatka z danych chunku: część nieprzezroczysta i (osobno) szklana. `place` przekształca geometrię (np. przesunięcie pivotu). */
export function addChunkMeshes(group: THREE.Group, data: MeshData, solid: THREE.Material, glass: THREE.Material | null, place?: (g: THREE.BufferGeometry) => void): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const make = (indices: Uint32Array, mat: THREE.Material, isGlass: boolean): void => {
    if (indices.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
    if (isGlass) {
      // Szyba: kolor + krycie z wierzchołka. Pęknięcie jest białe i prawie nieprzezroczyste, nieuszkodzone szkło prawie niewidoczne.
      const n = data.crack.length;
      const rgba = new Float32Array(n * 4);
      for (let v = 0; v < n; v++) {
        const k = data.crack[v]!;
        for (let q = 0; q < 3; q++) rgba[v * 4 + q] = data.colors[v * 3 + q]! * (1 - 0.85 * k) + 0.95 * 0.85 * k;
        rgba[v * 4 + 3] = GLASS_CLEAR_ALPHA + (GLASS_CRACK_ALPHA - GLASS_CLEAR_ALPHA) * k;
      }
      g.setAttribute("color", new THREE.BufferAttribute(rgba, 4));
    } else g.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    place?.(g);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = !isGlass && !place;
    mesh.receiveShadow = true;
    if (isGlass) mesh.renderOrder = 2;
    group.add(mesh);
    out.push(mesh);
  };
  make(data.indices, solid, false);
  if (glass) make(data.glassIndices, glass, true);
  else if (data.glassIndices.length > 0) make(data.glassIndices, solid, false);
  return out;
}

export class ChunkManager {
  readonly group = new THREE.Group();
  private meshes = new Map<number, THREE.Mesh[]>();
  /** Punkty próbne na szkle w każdym chunku (do fali w powietrzu): pozycje w świecie, kilka na chunk. */
  private glassSites = new Map<number, Array<{ x: number; y: number; z: number }>>();
  private dirty = new Set<number>();
  readonly ncx: number;
  readonly ncy: number;
  readonly ncz: number;
  triangles = 0;
  /** Rośnie po każdej przebudowie; render używa go do odświeżania mapy cieni. */
  version = 0;

  constructor(
    private field: DensityField,
    private material: THREE.Material,
    private glassMaterial: THREE.Material | null = null,
  ) {
    this.ncx = Math.ceil(field.nx / CHUNK);
    this.ncy = Math.ceil(field.ny / CHUNK);
    this.ncz = Math.ceil(field.nz / CHUNK);
  }

  private key(cx: number, cy: number, cz: number): number {
    return cx + this.ncx * (cy + this.ncy * cz);
  }

  /** Punkty na szkle w promieniu `radius` od `center` (do fali w powietrzu). */
  glassNear(center: { x: number; y: number; z: number }, radius: number): Array<{ x: number; y: number; z: number }> {
    const out: Array<{ x: number; y: number; z: number }> = [];
    const r2 = radius * radius;
    for (const sites of this.glassSites.values())
      for (const s of sites) if ((s.x - center.x) ** 2 + (s.y - center.y) ** 2 + (s.z - center.z) ** 2 <= r2) out.push(s);
    return out;
  }

  markAll(): void {
    for (let cz = 0; cz < this.ncz; cz++)
      for (let cy = 0; cy < this.ncy; cy++)
        for (let cx = 0; cx < this.ncx; cx++) this.dirty.add(this.key(cx, cy, cz));
  }

  /**
   * Chunk (start s) zależy od punktów [s-1, s+CHUNK], więc zmieniony punkt p
   * dotyka chunków o indeksie od ceil((p-CHUNK)/CHUNK) do floor((p+1)/CHUNK).
   */
  markBounds(b: Bounds, low = false): void {
    // Przebudowę zaczynamy od chunków najbliższych ostatniej zmianie (krater widać od środka, a nie w kolejności dodania).
    // `low`: zmiana tylko wyglądu (np. przyciemnienie od uszkodzeń): przebudowa po wszystkich chunkach z usuniętym materiałem
    // i bez wpływu na kolejność (inaczej szeroka, ledwo widoczna strefa spękań opóźniałaby krater).
    if (!low) this.focus.set((b.i0 + b.i1) / 2, (b.j0 + b.j1) / 2, (b.k0 + b.k1) / 2);
    const range = (p0: number, p1: number, n: number): [number, number] => [
      Math.max(0, Math.ceil((p0 - CHUNK) / CHUNK)),
      Math.min(n - 1, Math.floor((p1 + 1) / CHUNK)),
    ];
    const [x0, x1] = range(b.i0, b.i1, this.ncx);
    const [y0, y1] = range(b.j0, b.j1, this.ncy);
    const [z0, z1] = range(b.k0, b.k1, this.ncz);
    for (let cz = z0; cz <= z1; cz++)
      for (let cy = y0; cy <= y1; cy++)
        for (let cx = x0; cx <= x1; cx++) {
          const k = this.key(cx, cy, cz);
          if (low) {
            if (!this.dirty.has(k)) this.dirtyLow.add(k);
          } else {
            this.dirty.add(k);
            this.dirtyLow.delete(k);
          }
        }
  }

  /** Chunki czekające na przebudowę tylko ze względu na wygląd (niski priorytet). */
  private dirtyLow = new Set<number>();

  /**
   * Blokady przebudowy (D4): chunk z oczekującym wycięciem kawałka zachowuje starą siatkę, dopóki ciało kawałka nie powstanie z własną
   * siatką, więc materiał nigdy nie znika jednocześnie z siatki świata i z ciał. Klucz chunku → liczba blokad i czas najstarszej (ms).
   * Blokada starsza niż HOLD_MAX_MS wygasa (zabezpieczenie przed zgubionym zadaniem; zgłaszane przez `onHoldExpired`).
   */
  private holds = new Map<number, number[]>();
  static readonly HOLD_MAX_MS = 10_000;
  onHoldExpired: ((ageMs: number) => void) | null = null;

  /** Chunki zależne od węzłów `b` (te same co w `markBounds`). */
  private keysOf(b: Bounds): number[] {
    const range = (p0: number, p1: number, n: number): [number, number] => [Math.max(0, Math.ceil((p0 - CHUNK) / CHUNK)), Math.min(n - 1, Math.floor((p1 + 1) / CHUNK))];
    const [x0, x1] = range(b.i0, b.i1, this.ncx);
    const [y0, y1] = range(b.j0, b.j1, this.ncy);
    const [z0, z1] = range(b.k0, b.k1, this.ncz);
    const out: number[] = [];
    for (let cz = z0; cz <= z1; cz++) for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) out.push(this.key(cx, cy, cz));
    return out;
  }

  /** Wstrzymuje przebudowę chunków obejmujących węzły `b`; zwraca znacznik do `release`. */
  hold(b: Bounds): number[] {
    const keys = this.keysOf(b);
    const now = performance.now();
    // Każda blokada ma własny czas: wygasa tylko ta, która czeka dłużej niż HOLD_MAX_MS (wcześniej czas najstarszej zdejmował wszystkie naraz).
    for (const k of keys) {
      const h = this.holds.get(k);
      if (h) h.push(now);
      else this.holds.set(k, [now]);
    }
    return keys;
  }

  /** Zdejmuje blokadę (`hold`) i zabrudza jej chunki, żeby przebudowały się z bieżącym polem. */
  release(keys: number[]): void {
    for (const k of keys) {
      const h = this.holds.get(k);
      if (!h) continue;
      h.shift(); // zdejmujemy najstarszą (kolejność zdejmowania nie ma znaczenia dla liczby, a wiek liczymy z pozostałych)
      if (h.length === 0) this.holds.delete(k);
      this.dirty.add(k);
      this.dirtyLow.delete(k);
    }
  }

  /** Zdejmuje wszystkie blokady (nowa scena: zadania tworzenia ciał przepadły). */
  clearHolds(): void {
    for (const k of this.holds.keys()) this.dirty.add(k);
    this.holds.clear();
  }

  /** Liczba zablokowanych chunków (diagnostyka). */
  get held(): number {
    return this.holds.size;
  }

  private isHeld(key: number): boolean {
    const h = this.holds.get(key);
    if (!h) return false;
    const now = performance.now();
    while (h.length > 0 && now - h[0]! > ChunkManager.HOLD_MAX_MS) this.onHoldExpired?.(now - h.shift()!);
    if (h.length > 0) return true;
    this.holds.delete(key);
    return false;
  }

  /** Środek ostatniej zmiany (węzły pola); kolejność przebudowy chunków. */
  private focus = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; } };

  /** Chunki czekające na przebudowę ze zmianą geometrii (wysoki priorytet). */
  get pendingHigh(): number {
    return this.dirty.size;
  }

  /** Liczba chunków czekających na przebudowę. */
  get pending(): number {
    return this.dirty.size + this.dirtyLow.size + this.inFlight.size;
  }

  // --- Siatkowanie w web workerach (opcjonalne): wątek główny kopiuje wycinek pola, worker liczy siatkę, wynik podmienia stary chunk. ---
  private workers: Worker[] = [];
  private nextWorker = 0;
  /** Chunki wysłane do workera i jeszcze nie podmienione (zmiana pola w tym czasie zabrudza chunk ponownie: wynik się podmienia, a chunk idzie jeszcze raz). */
  private inFlight = new Set<number>();
  private ready: Array<{ key: number; data: MeshData | null }> = [];
  /** Łączny czas siatkowania w workerach (ms) i liczba gotowych siatek: diagnostyka. */
  workerMs = 0;
  workerJobs = 0;

  /** Włącza workery (zwraca false, gdy środowisko ich nie ma: wtedy przebudowa zostaje synchroniczna). */
  enableWorkers(count = Math.max(1, Math.min(3, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4) - 1))): boolean {
    if (typeof Worker === "undefined" || this.workers.length > 0) return this.workers.length > 0;
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL("./meshworker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<{ key: number; data: MeshData | null; ms: number }>) => {
        this.workerMs += e.data.ms;
        this.workerJobs++;
        if (e.data.key < 0) {
          // Siatka ciała (`meshRemote`): odpowiedź do obietnicy, poza kolejką chunków świata.
          const res = this.remote.get(e.data.key);
          this.remote.delete(e.data.key);
          res?.(e.data.data);
          return;
        }
        this.ready.push({ key: e.data.key, data: e.data.data });
      };
      this.workers.push(w);
    }
    return true;
  }

  private remote = new Map<number, (d: MeshData | null) => void>();
  private remoteSeq = 0;
  /**
   * Siatka chunku dowolnego pola (ciała: B7) w workerach chunków świata; null, gdy workerów nie ma (wtedy siatkowanie synchroniczne).
   * Klucze ujemne odróżniają te zadania od chunków świata.
   */
  meshRemote(f: DensityField, cx: number, cy: number, cz: number): Promise<MeshData | null> | null {
    if (this.workers.length === 0) return null;
    const key = -(++this.remoteSeq);
    const snap = snapshotChunk(f, key, cx, cy, cz);
    const transfer: ArrayBuffer[] = [snap.density.buffer as ArrayBuffer, snap.material.buffer as ArrayBuffer];
    if (snap.damage) transfer.push(snap.damage.buffer as ArrayBuffer);
    return new Promise((resolve) => {
      this.remote.set(key, resolve);
      this.workers[this.nextWorker++ % this.workers.length]!.postMessage(snap, transfer);
    });
  }

  /** Kończy workery i zwalnia geometrie chunków (zmiana sceny: nowy `ChunkManager`). Wyniki w drodze są odrzucane. */
  dispose(): void {
    for (const res of this.remote.values()) res(null);
    this.remote.clear();
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.inFlight.clear();
    this.ready = [];
    // Bez tego każdy reset sceny zostawiał na GPU całą siatkę starego świata (500–700 geometrii na reset).
    for (const list of this.meshes.values()) for (const m of list) { m.geometry.dispose(); this.group.remove(m); }
    this.meshes.clear();
    this.triangles = 0;
  }

  get usesWorkers(): boolean {
    return this.workers.length > 0;
  }

  private rebuildDirtyAsync(budgetMs: number): RebuildStats {
    const t0 = performance.now();
    let n = 0;
    // 1. Podmiana gotowych siatek (każda to kilka mikrosekund–ułamek ms: bufory trafiły do GPU bez kopiowania po stronie workera).
    while (this.ready.length > 0) {
      const r = this.ready.shift()!;
      this.inFlight.delete(r.key);
      this.applyMesh(r.key, r.data);
      n++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    // 2. Wysłanie kolejnych chunków (najbliższych ostatniej zmianie), do limitu zadań w locie.
    const maxInFlight = this.workers.length * 4; // kilka zadań na worker: odpowiedź wraca dopiero w kolejnej klatce, więc kolejka nie może być płytka
    while (this.inFlight.size < maxInFlight && (this.dirty.size > 0 || this.dirtyLow.size > 0)) {
      const pool = this.dirty.size > 0 ? this.dirty : this.dirtyLow;
      let best = -1, bestD = Infinity;
      for (const key of pool) {
        if (this.inFlight.has(key)) continue; // poprzednia wersja jeszcze w drodze: nowa pójdzie po jej podmianie (kolejność)
        if (this.isHeld(key)) continue; // czeka na ciało wyciętego kawałka (D4)
        const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
        const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
        if (d < bestD) { bestD = d; best = key; }
      }
      if (best < 0) {
        // Cała pula to chunki w locie: sprawdzamy drugą pulę, inaczej czekamy na wyniki.
        const other = pool === this.dirty ? this.dirtyLow : this.dirty;
        if (other.size === 0 || [...other].every((k) => this.inFlight.has(k) || this.isHeld(k))) break;
        let b2 = -1, d2 = Infinity;
        for (const key of other) {
          if (this.inFlight.has(key) || this.isHeld(key)) continue;
          const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
          const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
          if (d < d2) { d2 = d; b2 = key; }
        }
        if (b2 < 0) break;
        this.dispatch(b2);
        other.delete(b2);
        continue;
      }
      this.dispatch(best);
      pool.delete(best);
    }
    if (n > 0) this.version++;
    return { chunks: n, ms: performance.now() - t0 };
  }

  private dispatch(key: number): void {
    const cx = key % this.ncx, cy = Math.floor(key / this.ncx) % this.ncy, cz = Math.floor(key / (this.ncx * this.ncy));
    const snap = snapshotChunk(this.field, key, cx, cy, cz);
    const transfer: ArrayBuffer[] = [snap.density.buffer as ArrayBuffer, snap.material.buffer as ArrayBuffer];
    if (snap.damage) transfer.push(snap.damage.buffer as ArrayBuffer);
    this.workers[this.nextWorker++ % this.workers.length]!.postMessage(snap, transfer);
    this.inFlight.add(key);
  }

  /**
   * Przebudowuje zabrudzone chunki. Z `budgetMs` przerywa po przekroczeniu budżetu (reszta czeka
   * na kolejne klatki), żeby strzał przez ścianę nie powodował jednej długiej klatki. Chunk
   * przebudowywany zastępuje stary dopiero po zbudowaniu, więc w międzyczasie widać poprzedni stan.
   */
  rebuildDirty(budgetMs = Infinity): RebuildStats {
    if (this.workers.length > 0) return this.rebuildDirtyAsync(budgetMs);
    const t0 = performance.now();
    let n = 0;
    while (this.dirty.size > 0 || this.dirtyLow.size > 0) {
      // Najpierw chunki ze zmianą geometrii, potem tylko wyglądu; w obrębie grupy najbliższy ostatniej zmianie.
      let pool = this.dirty;
      let best = -1, bestD = Infinity;
      for (const p of [this.dirty, this.dirtyLow]) {
        for (const key of p) {
          if (this.isHeld(key)) continue; // czeka na ciało wyciętego kawałka (D4)
          const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
          const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
          if (d < bestD) { bestD = d; best = key; pool = p; }
        }
        if (best >= 0) break; // najpierw chunki ze zmianą geometrii
      }
      if (best < 0) break; // wszystkie czekające są zablokowane
      const key = best;
      const cx = key % this.ncx;
      const cy = Math.floor(key / this.ncx) % this.ncy;
      const cz = Math.floor(key / (this.ncx * this.ncy));
      this.rebuild(key, cx, cy, cz);
      pool.delete(key);
      n++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    this.version++;
    return { chunks: n, ms: performance.now() - t0 };
  }

  private rebuild(key: number, cx: number, cy: number, cz: number): void {
    this.applyMesh(key, meshChunk(this.field, cx, cy, cz, { mergeFlat: true }));
  }

  /** Podmienia siatki chunku na `data` (null = chunk pusty). */
  private applyMesh(key: number, data: MeshData | null): void {
    const old = this.meshes.get(key);
    if (old) {
      for (const m of old) {
        this.triangles -= (m.geometry.index?.count ?? 0) / 3;
        m.geometry.dispose();
        this.group.remove(m);
      }
      this.meshes.delete(key);
    }
    this.glassSites.delete(key);
    if (!data) return;
    if (data.glassIndices.length > 0) {
      const sites: Array<{ x: number; y: number; z: number }> = [];
      const tris = data.glassIndices.length / 3, step = Math.max(1, Math.floor(tris / 6));
      for (let t = 0; t < tris; t += step) {
        const v = data.glassIndices[t * 3]!;
        sites.push({ x: data.positions[v * 3]!, y: data.positions[v * 3 + 1]!, z: data.positions[v * 3 + 2]! });
      }
      this.glassSites.set(key, sites);
    }
    this.meshes.set(key, addChunkMeshes(this.group, data, this.material, this.glassMaterial));
    this.triangles += (data.indices.length + data.glassIndices.length) / 3;
  }
}
