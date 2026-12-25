import type { Bounds, DensityField } from "../field";

/** Bok bloku zapamiętywanych zmian (węzły). */
const S = 16;
export interface FieldPatch { blocks: Array<{ i: number; j: number; k: number; density: Float32Array; material: Uint8Array; grain: Uint8Array; damage: Uint8Array | null }>; bytes: number }

/**
 * Zmiany mapy, którą da się zbudować od nowa (generator, baza): zapamiętuje tylko bloki zmienione od budowy, więc opuszczony sektor zajmuje
 * megabajty, a nie setki. `mark` woła gra przy każdej zmianie pola (`ChunkManager.onMark`).
 */
export class FieldMemory {
  private dirty = new Set<number>();
  mark(b: Bounds): void {
    for (let k = Math.max(0, b.k0 - 1) >> 4; k <= (b.k1 + 1) >> 4; k++) for (let j = Math.max(0, b.j0 - 1) >> 4; j <= (b.j1 + 1) >> 4; j++) for (let i = Math.max(0, b.i0 - 1) >> 4; i <= (b.i1 + 1) >> 4; i++) this.dirty.add(i + 1024 * (j + 1024 * k));
  }
  clear(): void { this.dirty.clear(); }

  capture(f: DensityField): FieldPatch {
    const out: FieldPatch = { blocks: [], bytes: 0 };
    for (const key of this.dirty) {
      const i = (key % 1024) * S, j = (Math.floor(key / 1024) % 1024) * S, k = Math.floor(key / 1048576) * S;
      if (i >= f.nx || j >= f.ny || k >= f.nz) continue;
      const q = { i, j, k, density: new Float32Array(S ** 3), material: new Uint8Array(S ** 3), grain: new Uint8Array(S ** 3), damage: f.damage ? new Uint8Array(S ** 3) : null };
      each(f, i, j, k, (n, o) => { q.density[o] = f.density[n]!; q.material[o] = f.material[n]!; q.grain[o] = f.grain.get(n); if (q.damage) q.damage[o] = f.damage!.get(n); });
      out.blocks.push(q);
      out.bytes += S ** 3 * (q.damage ? 7 : 6);
    }
    return out;
  }
  /** Nakłada zmiany na świeżo zbudowane pole i pamięta je dalej (kolejne wyjście z sektora zapisze wszystko). */
  restore(f: DensityField, p: FieldPatch): void {
    for (const q of p.blocks) {
      each(f, q.i, q.j, q.k, (n, o) => { f.density[n] = q.density[o]!; f.material[n] = q.material[o]!; f.grain.set(n, q.grain[o]!); if (q.damage?.[o]) f.raiseDamage(n, q.damage[o]! / 255); });
      this.dirty.add(q.i / S + 1024 * (q.j / S + 1024 * (q.k / S)));
    }
  }
}
function each(f: DensityField, i0: number, j0: number, k0: number, fn: (n: number, o: number) => void): void {
  for (let k = 0; k < S && k0 + k < f.nz; k++) for (let j = 0; j < S && j0 + j < f.ny; j++) for (let i = 0; i < S && i0 + i < f.nx; i++) fn(f.idx(i0 + i, j0 + j, k0 + k), i + S * (j + S * k));
}
