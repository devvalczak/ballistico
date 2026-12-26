/** Pomieszczenie wokół ładunku w polu gęstości: kubatura i otwory. Przejścia węższe niż ok. 1,4 m (okna, drzwi) są otworami, nie dalszą częścią pokoju. */
import { ISO_D, materialIdFromIndex, type DensityField } from "./field";
import type { Material } from "../core";

export interface GasRoom { volumeM3: number; ventM2: number; inside: (p: { x: number; y: number; z: number }) => boolean }
const CELL = 0.2, CLEAR = 4; // przejście węższe niż 7 komórek (1,4 m) to otwór
const N26: Array<[number, number, number]> = [];
for (let e = -1; e <= 1; e++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (a || b || e) N26.push([a, b, e]);

/** null = ładunek na otwartej przestrzeni (zalewanie dochodzi do brzegu pola) albo w materiale. */
export function gasRoom(f: DensityField, materials: Map<string, Material>, c: { x: number; y: number; z: number }): GasRoom | null {
  const s = Math.max(1, Math.round(CELL / f.cell)), h = s * f.cell, w = Math.floor(f.nx / s), t = Math.floor(f.ny / s), d = Math.floor(f.nz / s), N = w * t * d;
  /** 0 powietrze, 1 przegroda, 2 szyba (pęka od razu: otwór). */
  const kind = new Uint8Array(N), glass = new Uint8Array(256);
  for (let m = 1; m < 256; m++) { try { if (materials.get(materialIdFromIndex(m))?.fracture === "shatter") glass[m] = 1; } catch { break; } }
  for (let k = 0; k < d * s; k++) for (let j = 0; j < t * s; j++) {
    let n = f.idx(0, j, k); const o = w * (Math.floor(j / s) + t * Math.floor(k / s));
    for (let i = 0; i < w * s; i++, n++) if (f.dens[n]! >= ISO_D) { const q = o + Math.floor(i / s); if (glass[f.material[n]!]) kind[q] ||= 2; else kind[q] = 1; }
  }
  // Odległość (Czebyszewa) od przegród i szyb, w komórkach, do `CLEAR`.
  const dist = new Uint8Array(N);
  for (let q = 0; q < N; q++) if (kind[q]) dist[q] = 1;
  for (let r = 1; r < CLEAR; r++) for (let k = 0; k < d; k++) for (let j = 0; j < t; j++) for (let i = 0; i < w; i++) {
    const q = i + w * (j + t * k);
    if (dist[q]) continue;
    for (const [a, b, e] of N26) {
      const x = i + a, y = j + b, z = k + e;
      if (x >= 0 && y >= 0 && z >= 0 && x < w && y < t && z < d && dist[x + w * (y + t * z)] === r) { dist[q] = r + 1; break; }
    }
  }
  const at = (p: { x: number; y: number; z: number }): number => { const i = Math.floor(p.x / h), j = Math.floor(p.y / h), k = Math.floor(p.z / h); return i < 0 || j < 0 || k < 0 || i >= w || j >= t || k >= d ? -1 : i + w * (j + t * k); };
  // Start: najbliższa wolna komórka z zapasem (ładunek bywa przy samej ścianie).
  let start = -1, best = Infinity;
  const i0 = Math.floor(c.x / h), j0 = Math.floor(c.y / h), k0 = Math.floor(c.z / h);
  for (let e = -4; e <= 4; e++) for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) {
    const i = i0 + a, j = j0 + b, k = k0 + e, r = a * a + b * b + e * e;
    if (i < 0 || j < 0 || k < 0 || i >= w || j >= t || k >= d || dist[i + w * (j + t * k)] || r >= best) continue;
    // Bez przeskakiwania przez ścianę: prosta od ładunku musi być wolna.
    let free = true;
    for (let u = 1; u < 8 && free; u++) { const q = i0 + Math.round((a * u) / 8) + w * (j0 + Math.round((b * u) / 8) + t * (k0 + Math.round((e * u) / 8))); if (kind[q] === 1) free = false; }
    if (free) { best = r; start = i + w * (j + t * k); }
  }
  if (start < 0) return null;
  const room = new Uint8Array(N), stack = [start];
  room[start] = 1;
  const nb = (q: number, fn: (n: number) => void): boolean => {
    const i = q % w, j = Math.floor(q / w) % t, k = Math.floor(q / (w * t));
    if (i === 0 || j === 0 || k === 0 || i === w - 1 || j === t - 1 || k === d - 1) return false;
    fn(q - 1); fn(q + 1); fn(q - w); fn(q + w); fn(q - w * t); fn(q + w * t);
    return true;
  };
  while (stack.length) if (!nb(stack.pop()!, (n) => { if (!dist[n] && !room[n]) { room[n] = 1; stack.push(n); } })) return null;
  let front: number[] = [];
  for (let q = 0; q < N; q++) if (room[q]) front.push(q);
  // Z powrotem do lica ścian (o jedną komórkę mniej niż zapas): otwór zostaje poza pokojem, a jego przekrój to ujście.
  const n26 = N26.map(([a, b, e]) => a + w * (b + t * e));
  for (let r = 1; r < CLEAR; r++) { const next: number[] = []; for (const q of front) for (const o of n26) { const n = q + o; if (n >= 0 && n < N && !room[n] && !kind[n]) { room[n] = 1; next.push(n); } } front = next; }
  let cells = 0, vents = 0;
  for (let q = 0; q < N; q++) if (room[q]) { cells++; nb(q, (n) => { if (!room[n] && kind[n] !== 1) vents++; }); }
  return { volumeM3: cells * h ** 3, ventM2: vents * h * h, inside: (p) => { const q = at(p); return q >= 0 && room[q] === 1; } };
}
