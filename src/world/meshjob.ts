/**
 * Siatkowanie chunku poza wątkiem głównym: wątek główny kopiuje z pola wycinek chunku z marginesem (`snapshotChunk`), worker liczy z niego siatkę
 * (`meshSnapshot` = ten sam `meshChunk`), a wynik trafia z powrotem jako tablice przenoszone bez kopiowania. Czysty kod (bez DOM i Three.js), więc
 * testy porównują wynik z siatkowaniem bezpośrednim.
 */
import { DamageStore, DensityField } from "./field";
import { CHUNK, meshChunk, type MeshData } from "./surfaceNets";

/** Margines wycinka (węzły) wokół chunku: siatka czyta węzły od −1 do CHUNK (+ sąsiedzi narożników). */
export const SNAP_MARGIN = 2;
export const SNAP_SIZE = CHUNK + 2 * SNAP_MARGIN;

export interface ChunkSnapshot {
  key: number;
  cx: number;
  cy: number;
  cz: number;
  cell: number;
  /** Gęstość w zapisie pola (`D_ONE`). */
  dens: Uint16Array;
  material: Uint8Array;
  /** Uszkodzenie 0..255 per węzeł wycinka albo null (pole nie ma uszkodzeń w tym wycinku). */
  damage: Uint8Array | null;
}

/** Kopia wycinka pola wokół chunku (poza polem: puste węzły, jak `DensityField.get`). */
export function snapshotChunk(f: DensityField, key: number, cx: number, cy: number, cz: number): ChunkSnapshot {
  const N = SNAP_SIZE;
  const dens = new Uint16Array(N * N * N);
  const material = new Uint8Array(N * N * N);
  let damage: Uint8Array | null = null;
  const wx = cx * CHUNK - SNAP_MARGIN, wy = cy * CHUNK - SNAP_MARGIN, wz = cz * CHUNK - SNAP_MARGIN;
  const { nx, ny, nz, dens: fd, material: fm, damage: fx } = f, lo = Math.max(0, -wx), hi = Math.min(N, nx - wx);
  for (let k = 0; k < N; k++) {
    const gz = wz + k;
    if (gz < 0 || gz >= nz) continue;
    for (let j = 0; j < N; j++) {
      const gy = wy + j;
      if (gy < 0 || gy >= ny) continue;
      const row = wx + nx * (gy + ny * gz), out = N * (j + N * k);
      for (let i = lo; i < hi; i++) {
        const q = row + i, l = out + i, d = fd[q]!;
        if (d === 0) continue;
        dens[l] = d;
        material[l] = fm[q]!;
        if (fx) {
          const dm = fx.get(q);
          if (dm) { if (!damage) damage = new Uint8Array(N * N * N); damage[l] = dm; }
        }
      }
    }
  }
  return { key, cx, cy, cz, cell: f.cell, dens, material, damage };
}

/** Siatka chunku z wycinka: pole pomocnicze o rozmiarze wycinka, początek siatkowania na marginesie, pozycje przesunięte do współrzędnych świata. */
export function meshSnapshot(s: ChunkSnapshot): MeshData | null {
  const N = SNAP_SIZE;
  const sub = new DensityField(N, N, N, s.cell);
  sub.dens.set(s.dens);
  sub.material.set(s.material);
  if (s.damage) {
    sub.damage = new DamageStore(sub.dens.length);
    for (let l = 0; l < s.damage.length; l++) if (s.damage[l]) sub.damage.set(l, s.damage[l]!);
  }
  return meshChunk(sub, 0, 0, 0, {
    mergeFlat: true,
    origin: { i: SNAP_MARGIN, j: SNAP_MARGIN, k: SNAP_MARGIN },
    worldShift: { i: s.cx * CHUNK - SNAP_MARGIN, j: s.cy * CHUNK - SNAP_MARGIN, k: s.cz * CHUNK - SNAP_MARGIN },
  });
}
