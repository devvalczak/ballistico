import * as THREE from "three";
import { DensityField } from "../world/field";
import { CHUNK, meshChunk } from "../world/surfaceNets";

/** Maksymalna liczba komórek pola podglądu; większe elementy dostają tylko obrys. */
export const GHOST_MAX_CELLS = 6_000_000;

/** Półprzezroczysta siatka z prawdziwymi kolorami materiałów: podgląd tego, co postawi narzędzie (blok, kula, ściana, preset, prefab). */
export class GhostMesh {
  readonly mesh: THREE.Mesh;
  private key = "";
  private lastBuild = 0;

  constructor(opacity = 0.55) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.renderOrder = 997;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  hide(): void { this.mesh.visible = false; }

  /**
   * Pokazuje podgląd o treści `key` w obszarze `dims` (komórki) z narożnikiem w węźle (i0, j0, k0). `fill` wypełnia pole tymczasowe
   * (treść ma leżeć od węzła 1, margines 1 komórki z każdej strony) i jest wołane tylko przy zmianie klucza; przy szybkiej zmianie
   * (przeciąganie długiej ściany) stara siatka zostaje na kilka klatek, żeby nie liczyć siatki co klatkę.
   */
  show(key: string, dims: [number, number, number], at: [number, number, number], cell: number, fill: (tmp: DensityField) => void): boolean {
    const cells = (dims[0] + 2) * (dims[1] + 2) * (dims[2] + 2);
    if (cells > GHOST_MAX_CELLS) { this.hide(); return false; }
    const now = performance.now();
    if (key !== this.key) {
      if (this.mesh.visible && now - this.lastBuild < 70) { this.place(at, cell); return true; }
      this.key = key;
      this.lastBuild = now;
      const tmp = new DensityField(dims[0] + 2, dims[1] + 2, dims[2] + 2, cell);
      fill(tmp);
      this.setGeometry(this.build(tmp));
    }
    this.place(at, cell);
    this.mesh.visible = true;
    return true;
  }

  private place(at: [number, number, number], cell: number): void {
    this.mesh.position.set((at[0] - 1) * cell, (at[1] - 1) * cell, (at[2] - 1) * cell);
  }

  private setGeometry(g: THREE.BufferGeometry): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }

  private build(f: DensityField): THREE.BufferGeometry {
    const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
    for (let cz = 0; cz * CHUNK < f.nz; cz++)
      for (let cy = 0; cy * CHUNK < f.ny; cy++)
        for (let cx = 0; cx * CHUNK < f.nx; cx++) {
          const m = meshChunk(f, cx, cy, cz, { mergeFlat: true });
          if (!m) continue;
          const base = pos.length / 3;
          for (let i = 0; i < m.positions.length; i++) { pos.push(m.positions[i]!); nor.push(m.normals[i]!); col.push(m.colors[i]!); }
          for (const i of m.indices) idx.push(base + i);
          for (const i of m.glassIndices) idx.push(base + i);
        }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
