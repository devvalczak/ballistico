/** Rysowanie stanowisk doliny: nietknięte budynki jako instancje wspólnej siatki, naruszone jako własna siatka z podmienianymi kaflami i bryłami. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { DensityField } from "../../world/field";
import { CHUNK, type MeshData } from "../../world/surfaceNets";
import type { PlacedSite } from "../../world/valley";
import { addChunkMeshes } from "../chunks";
import { POSE_W } from "../physproto";
import type { SiteBodyMsg } from "../sitehost";

export type Mesher = (f: DensityField, cx: number, cy: number, cz: number) => Promise<MeshData | null>;
/** Siatka całego budynku: indeksy pogrupowane kaflami (`ranges`: klucz kafla → [początek, liczba]). */
interface Merged { geo: THREE.BufferGeometry; ranges: Map<number, [number, number]> }
export interface HouseMesh { solid: Merged | null; glass: Merged | null }

export async function meshHouse(f: DensityField, mesher: Mesher, solidMat: THREE.Material, glassMat: THREE.Material): Promise<HouseMesh> {
  const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK), jobs: Array<Promise<{ key: number; d: MeshData | null }>> = [];
  for (let k = 0; k < ncz; k++) for (let j = 0; j < ncy; j++) for (let i = 0; i < ncx; i++) { const key = i + ncx * (j + ncy * k); jobs.push(mesher(f, i, j, k).then((d) => ({ key, d }))); }
  const parts = { solid: [] as Array<[number, THREE.BufferGeometry]>, glass: [] as Array<[number, THREE.BufferGeometry]> };
  for (const { key, d } of await Promise.all(jobs)) {
    if (!d) continue;
    for (const m of addChunkMeshes(new THREE.Group(), d, solidMat, glassMat)) parts[m.material === glassMat ? "glass" : "solid"].push([key, m.geometry]);
  }
  const merge = (l: Array<[number, THREE.BufferGeometry]>): Merged | null => {
    if (l.length === 0) return null;
    const ranges = new Map<number, [number, number]>();
    let at = 0;
    for (const [key, g] of l) { ranges.set(key, [at, g.index!.count]); at += g.index!.count; }
    const geo = mergeGeometries(l.map((q) => q[1]));
    if (!geo) return null;
    geo.computeBoundingSphere();
    for (const [, g] of l) g.dispose();
    return { geo, ranges };
  };
  return { solid: merge(parts.solid), glass: merge(parts.glass) };
}

interface Body { g: THREE.Group; p0: THREE.Vector3; p1: THREE.Vector3; q0: THREE.Quaternion; q1: THREE.Quaternion; fresh: boolean; mass: number; materialIdx: number; v: number }
/** Własna siatka naruszonego stanowiska. */
export class OpenSite {
  readonly group = new THREE.Group();
  readonly bodies = new Map<number, Body>();
  private readonly chunks = new Map<number, THREE.Mesh[]>();
  private readonly merged: Array<{ mesh: THREE.Mesh; ranges: Merged["ranges"] }> = [];
  private since = 0;
  private span = 1 / 60;

  constructor(readonly site: PlacedSite, house: HouseMesh, private solid: THREE.Material, private glass: THREE.Material) {
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(siteMatrix(site));
    this.group.matrixWorldNeedsUpdate = true;
    for (const [m, mat] of [[house.solid, solid], [house.glass, glass]] as const) {
      if (!m) continue;
      const g = new THREE.BufferGeometry();
      for (const [n, a] of Object.entries(m.geo.attributes)) g.setAttribute(n, a);
      g.setIndex(new THREE.BufferAttribute((m.geo.index!.array as Uint32Array).slice(), 1));
      g.boundingSphere = m.geo.boundingSphere;
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = mat === solid; mesh.receiveShadow = true;
      if (mat === glass) mesh.renderOrder = 2;
      this.group.add(mesh);
      this.merged.push({ mesh, ranges: m.ranges });
    }
  }

  chunk(key: number, d: MeshData | null): void {
    for (const m of this.merged) {
      const r = m.ranges.get(key);
      if (!r) continue;
      m.ranges = new Map(m.ranges); m.ranges.delete(key);
      const ix = m.mesh.geometry.index!;
      (ix.array as Uint32Array).fill(0, r[0], r[0] + r[1]);
      ix.addUpdateRange(r[0], r[1]); ix.needsUpdate = true;
    }
    for (const m of this.chunks.get(key) ?? []) { this.group.remove(m); m.geometry.dispose(); }
    this.chunks.set(key, d ? addChunkMeshes(this.group, d, this.solid, this.glass) : []);
  }

  body(b: SiteBodyMsg): void {
    const old = this.bodies.get(b.id), g = old?.g ?? new THREE.Group();
    for (const c of [...g.children]) { g.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    for (const d of b.meshes) for (const m of addChunkMeshes(g, d, this.solid, this.glass)) m.castShadow = b.mass > 60;
    if (!old) { this.bodies.set(b.id, { g, p0: new THREE.Vector3(), p1: new THREE.Vector3(), q0: new THREE.Quaternion(), q1: new THREE.Quaternion(), fresh: true, mass: b.mass, materialIdx: b.materialIdx, v: 0 }); this.group.add(g); }
    else { old.mass = b.mass; old.materialIdx = b.materialIdx; }
  }
  gone(id: number): void {
    const b = this.bodies.get(id);
    if (!b) return;
    this.group.remove(b.g);
    for (const c of b.g.children) (c as THREE.Mesh).geometry.dispose();
    this.bodies.delete(id);
  }
  /** Nowe pozy z wątku; `landed` dostaje bryły, które gwałtownie zwolniły (uderzenie: dźwięk i kurz). */
  poses(a: Float64Array, landed: (at: THREE.Vector3, mass: number, materialIdx: number, dv: number) => void): void {
    this.span = Math.min(0.25, Math.max(1 / 120, this.since)); this.since = 0;
    for (let o = 0; o < a.length; o += POSE_W) {
      const b = this.bodies.get(a[o]!);
      if (!b) continue;
      b.p0.copy(b.g.position); b.q0.copy(b.g.quaternion);
      b.p1.set(a[o + 1]!, a[o + 2]!, a[o + 3]!); b.q1.set(a[o + 4]!, a[o + 5]!, a[o + 6]!, a[o + 7]!);
      if (b.fresh) { b.p0.copy(b.p1); b.q0.copy(b.q1); b.g.position.copy(b.p1); b.g.quaternion.copy(b.q1); b.fresh = false; }
      const v = Math.hypot(a[o + 8]!, a[o + 9]!, a[o + 10]!);
      if (b.v - v > 1.5 && b.mass > 15) landed(b.p1, b.mass, b.materialIdx, b.v - v);
      b.v = v;
    }
  }
  smooth(dt: number): void {
    this.since += dt;
    const k = Math.min(1, this.since / this.span);
    for (const b of this.bodies.values()) { b.g.position.lerpVectors(b.p0, b.p1, k); b.g.quaternion.slerpQuaternions(b.q0, b.q1, k); }
  }
  dispose(): void {
    for (const id of [...this.bodies.keys()]) this.gone(id);
    for (const l of this.chunks.values()) for (const m of l) m.geometry.dispose();
    for (const m of this.merged) m.mesh.geometry.index = null;
  }
}

/** Układ pola stanowiska → świat. */
export function siteMatrix(s: PlacedSite): THREE.Matrix4 {
  const o = s.toWorld({ x: 0, y: 0, z: 0 });
  return new THREE.Matrix4().makeRotationY(s.yaw).setPosition(o.x, o.y, o.z);
}
