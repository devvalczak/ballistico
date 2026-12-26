// Analiza raportu oderwania (logs/*-detach.json): wycinek pola sprzed wycięcia dużej bryły i węzły tej bryły. Odpowiada na pytanie,
// dlaczego bryła została uznana za oderwaną: czym jeszcze stykała się z resztą (materiały, uszkodzenia, wytrzymałe punkty), czy przez
// resztę da się dojść do gruntu i czy dzisiejsze `findFloating` na tym samym polu też ją odcina. Czyste (bez DOM i Three.js).
import type { Material } from "../core";
import { ISO, materialIdFromIndex, type DensityField, ISO_D } from "./field";
import { ANCHOR_J, findFloating, STRONG_SOLID_COUNT, solidCount5 } from "./detach";

export interface DetachAnalysis {
  pieceNodes: number;
  pieceMassKg: number;
  /** Granice bryły (indeksy wycinka). */
  bounds: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number };
  /** Styk bryły z resztą materiału: pary sąsiednich węzłów (6-sąsiedztwo), wg materiału reszty, ile z nich to punkty wytrzymałe, średnie uszkodzenie. */
  contact: { pairs: number; byMaterial: Record<string, number>; strongPairs: number; meanDamage: number; lowestJ: number | null };
  /** Przez resztę materiału (bez bryły) od jej styku da się dojść do dna wycinka (j ≤ `ANCHOR_J`: grunt lub fundament poniżej bryły). */
  groundReachable: boolean;
  /** Dzisiejsze `findFloating` na tym samym polu: ile węzłów bryły leży w składowych uznanych za oderwane (ułamek) i ile jest tych składowych. */
  floatingNow: { comps: number; pieceShare: number; floatingNodes: number };
  /** Materiał bryły wg liczby węzłów. */
  pieceMaterials: Record<string, number>;
}

const DI = [1, -1, 0, 0, 0, 0], DJ = [0, 0, 1, -1, 0, 0], DK = [0, 0, 0, 0, 1, -1];

/** `piece`: maska węzłów bryły w wycinku `f` (1 = bryła). Dno wycinka (j ≤ `ANCHOR_J`) jest traktowane jak grunt (tak samo robi `findFloating`). */
export function analyzeDetach(f: DensityField, piece: Uint8Array, materials: Map<string, Material>): DetachAnalysis {
  const { nx, ny, nz } = f, nxy = nx * ny, vol = f.cell ** 3;
  let pieceNodes = 0, mass = 0, i0 = nx, j0 = ny, k0 = nz, i1 = -1, j1 = -1, k1 = -1;
  const pieceMaterials: Record<string, number> = {};
  const byMaterial: Record<string, number> = {};
  let pairs = 0, strongPairs = 0, dmgSum = 0, lowestJ: number | null = null;
  const front: number[] = [];
  const seen = new Uint8Array(nx * ny * nz);
  const strong = (i: number, j: number, k: number): boolean => solidCount5(f, i, j, k, STRONG_SOLID_COUNT) >= STRONG_SOLID_COUNT;
  for (let n = 0; n < piece.length; n++) {
    if (!piece[n]) continue;
    pieceNodes++;
    const id = materialIdFromIndex(f.material[n]!) ?? "?";
    pieceMaterials[id] = (pieceMaterials[id] ?? 0) + 1;
    mass += (materials.get(id)?.densityKgM3 ?? 2000) * vol;
    const k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / nx), i = rem - j * nx;
    if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
    for (let d = 0; d < 6; d++) {
      const a = i + DI[d]!, b = j + DJ[d]!, c = k + DK[d]!;
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
      const m = a + nx * (b + ny * c);
      if (piece[m] || f.dens[m]! < ISO_D) continue;
      pairs++;
      const om = materialIdFromIndex(f.material[m]!) ?? "?";
      byMaterial[om] = (byMaterial[om] ?? 0) + 1;
      dmgSum += f.damage ? f.damage.get(m) / 255 : 0;
      if (strong(a, b, c)) strongPairs++;
      if (lowestJ === null || b < lowestJ) lowestJ = b;
      if (!seen[m]) { seen[m] = 1; front.push(m); }
    }
  }
  // Dojście do dna wycinka przez resztę materiału (bez bryły).
  let groundReachable = false;
  for (let s = 0; s < front.length && !groundReachable; s++) {
    const n = front[s]!;
    const k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / nx), i = rem - j * nx;
    if (j <= ANCHOR_J) { groundReachable = true; break; }
    for (let d = 0; d < 6; d++) {
      const a = i + DI[d]!, b = j + DJ[d]!, c = k + DK[d]!;
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
      const m = a + nx * (b + ny * c);
      if (seen[m] || piece[m] || f.dens[m]! < ISO_D) continue;
      seen[m] = 1;
      front.push(m);
    }
  }
  const comps = pieceNodes > 0 ? findFloating(f, { i0, j0, k0, i1, j1, k1 }) : [];
  let inPiece = 0, floatingNodes = 0;
  for (const c of comps) { floatingNodes += c.length; for (const n of c) if (piece[n]) inPiece++; }
  return {
    pieceNodes, pieceMassKg: mass, bounds: { i0, j0, k0, i1, j1, k1 },
    contact: { pairs, byMaterial, strongPairs, meanDamage: pairs > 0 ? dmgSum / pairs : 0, lowestJ },
    groundReachable,
    floatingNow: { comps: comps.length, pieceShare: pieceNodes > 0 ? inPiece / pieceNodes : 0, floatingNodes },
    pieceMaterials,
  };
}
