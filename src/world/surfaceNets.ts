import type { DensityField } from "./field";
import { ISO, ISO_D } from "./field";
import { MATERIALS } from "../core/data";
import { colorOf } from "./palette";

/**
 * Pęknięte szkło (węzły tuż poniżej ISO, patrz `DensityField.fractureTube`) jest w siatce nadal powierzchnią, tylko z płytkim rowkiem:
 * rysa na 2,5 cm siatce nie może być dziurą szerokości komórki. Spójność fizyczna (odpadanie kawałków) liczy się po ISO.
 */
const GLASS_ISO = 0.4;

/** Indeks materiału szkła w polu (id + 1); trójkąty tylko ze szkła idą do osobnej, przezroczystej siatki. */
const GLASS_SET = new Set(MATERIALS.map((m, i) => (m.fracture === "shatter" ? i + 1 : 0)).filter((i) => i > 0));
const isGlassMat = (mat: number): boolean => GLASS_SET.has(mat);

export const CHUNK = 32;

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  /** Trójkąty, których wszystkie wierzchołki są szklane (rysowane przezroczyście); nie ma ich w `indices`. */
  glassIndices: Uint32Array;
  /** Per wierzchołek: uszkodzenie z pola 0..1 (pęknięcia po wybuchu). Szkło: biel i krycie szyby; inne materiały: rysy, kurz i okopcenie w shaderze terenu. */
  crack: Float32Array;
  /** Per wierzchołek: indeks materiału (jak w polu: pozycja w `materials.json` + 1); tekstura w shaderze terenu. */
  mats: Uint8Array;
}

// 12 krawędzi komórki jako pary indeksów narożników (bit0=x, bit1=y, bit2=z).
const EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [2, 3], [4, 5], [6, 7], // wzdłuż x
  [0, 2], [1, 3], [4, 6], [5, 7], // wzdłuż y
  [0, 4], [1, 5], [2, 6], [3, 7], // wzdłuż z
];

/**
 * Naive Surface Nets dla chunku (CHUNK³ komórek od (cx,cy,cz)·CHUNK).
 * Wierzchołki liczone wyłącznie z globalnego pola, więc sąsiednie chunki
 * dają identyczne wierzchołki na granicy (brak szwów). Chunk emituje tylko
 * ściany dla krawędzi, których punkt początkowy leży w jego zakresie.
 * Czysta funkcja – gotowa do przeniesienia do web workera.
 */
export interface MeshOptions {
  /** Początek siatkowanego obszaru w węzłach tego pola (domyślnie chunk·CHUNK): worker dostaje wycinek pola z marginesem i podaje tu jego początek. */
  origin?: { i: number; j: number; k: number };
  /** Przesunięcie (węzły) dodawane do pozycji wierzchołków: współrzędne świata, gdy pole to wycinek (`origin` w wycinku, `worldShift` = początek wycinka w świecie). */
  worldShift?: { i: number; j: number; k: number };
  /** Scala płaskie, osiowe, jednakowe kolorem czworokąty w duże prostokąty (teren, ściany: kilkakrotnie mniej trójkątów). Siatka przestaje być szczelna krawędziowo (T-złącza leżą na prostej, bez szczelin). */
  mergeFlat?: boolean;
}

/**
 * Wszystkie punkty, od których zależy chunk o początku (ox, oy, oz), są po jednej stronie progu: nie ma powierzchni (większość chunków:
 * powietrze albo wnętrze bryły). Tanie, więc woła je też kolejka przebudowy, zanim wyśle chunk do workera.
 */
export function chunkIsUniform(f: DensityField, ox: number, oy: number, oz: number): boolean {
  const { nx, ny, nz, dens: density } = f, S = CHUNK;
  const inside = ox > 0 && oy > 0 && oz > 0 && ox + S < nx && oy + S < ny && oz + S < nz;
  const first = f.get(ox - 1, oy - 1, oz - 1) >= ISO;
  if (!inside && first) return false; // chunk na brzegu obejmuje węzły poza polem, a te są puste
  const i0 = Math.max(0, ox - 1), i1 = Math.min(nx - 1, ox + S), j1 = Math.min(ny - 1, oy + S), k1 = Math.min(nz - 1, oz + S);
  for (let k = Math.max(0, oz - 1); k <= k1; k++)
    for (let j = Math.max(0, oy - 1); j <= j1; j++) {
      const a = nx * (j + ny * k);
      for (let q = a + i0; q <= a + i1; q++) if (density[q]! >= ISO_D !== first) return false;
    }
  return true;
}

export function meshChunk(f: DensityField, cx: number, cy: number, cz: number, opts: MeshOptions = {}): MeshData | null {
  const S = CHUNK;
  const N = S + 1; // komórki lokalne -1..S-1 => indeksy 0..S
  const ox = opts.origin ? opts.origin.i : cx * S;
  const oy = opts.origin ? opts.origin.j : cy * S;
  const oz = opts.origin ? opts.origin.k : cz * S;
  const sh = opts.worldShift ?? { i: 0, j: 0, k: 0 };
  const cell = f.cell;
  const vidx = new Int32Array(N * N * N).fill(-1);
  const checked = new Uint8Array(N * N * N);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const quads: number[] = []; // v0, v1, v2, v3, s0, klucz krawędzi (i + S·(j + S·k))·3 + oś (dla scalania)
  const isGlass: number[] = [];
  const crack: number[] = [];
  const mats: number[] = [];
  // Węzeł „pełny” dla siatki: ≥ ISO albo pęknięte szkło (≥ GLASS_ISO).
  const solidN = (dv: number, x: number, y: number, z: number): boolean =>
    dv >= ISO || (dv >= GLASS_ISO && isGlassMat(f.getMaterial(x, y, z)));
  const d = new Float32Array(8);
  const sol = new Uint8Array(8);
  let vcount = 0;

  if (chunkIsUniform(f, ox, oy, oz)) return null;

  const vertex = (gx: number, gy: number, gz: number): number => {
    const li = gx - ox + 1;
    const lj = gy - oy + 1;
    const lk = gz - oz + 1;
    const key = li + N * (lj + N * lk);
    if (checked[key]) return vidx[key]!;
    checked[key] = 1;

    let solid = 0;
    for (let c = 0; c < 8; c++) {
      const x = gx + (c & 1), y = gy + ((c >> 1) & 1), z = gz + ((c >> 2) & 1);
      d[c] = f.get(x, y, z);
      sol[c] = solidN(d[c]!, x, y, z) ? 1 : 0;
      if (sol[c]) solid++;
    }
    if (solid === 0 || solid === 8) return -1;

    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (const [a, b] of EDGES) {
      const da = d[a]!;
      const db = d[b]!;
      if (sol[a] === sol[b]) continue;
      const thr = (sol[a] && da < ISO) || (sol[b] && db < ISO) ? GLASS_ISO : ISO;
      // Krawędź szkło (pęknięte, gęstość 0,4–0,5) – sąsiedni węzeł o prawie tej samej gęstości, ale nie szklany: różnica ≈ 0 albo próg poza
      // odcinkiem dawały NaN/±Infinity w pozycji wierzchołka. Przecięcie zawsze leży na krawędzi.
      const dd = db - da;
      const t = Math.abs(dd) < 1e-6 ? 0.5 : Math.min(1, Math.max(0, (thr - da) / dd));
      sx += (a & 1) + ((b & 1) - (a & 1)) * t;
      sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
      n++;
    }
    pos.push((gx + sh.i + sx / n) * cell, (gy + sh.j + sy / n) * cell, (gz + sh.k + sz / n) * cell);

    // Normalna zewnętrzna = −gradient gęstości w komórce.
    let gxn = 0;
    let gyn = 0;
    let gzn = 0;
    for (let c = 0; c < 8; c++) {
      gxn += c & 1 ? d[c]! : -d[c]!;
      gyn += (c >> 1) & 1 ? d[c]! : -d[c]!;
      gzn += (c >> 2) & 1 ? d[c]! : -d[c]!;
    }
    const l = Math.hypot(gxn, gyn, gzn);
    if (l < 1e-6) nor.push(0, 1, 0);
    else nor.push(-gxn / l, -gyn / l, -gzn / l);

    // Materiał z najgęstszego narożnika.
    let best = 0;
    for (let c = 1; c < 8; c++) if (d[c]! > d[best]!) best = c;
    const mat = f.getMaterial(gx + (best & 1), gy + ((best >> 1) & 1), gz + ((best >> 2) & 1));
    const glassHere = isGlassMat(mat);
    isGlass.push(glassHere ? 1 : 0);
    const [r, g, b] = colorOf(mat);
    // Uszkodzenie (pęknięcia po wybuchu): kolor zostaje, wygląd strefy spękań rysuje shader (rysy, kurz, okopcenie;
    // szkło: biel i krycie w `addChunkMeshes`).
    let dmg = 0;
    if (f.damage) {
      const gi = gx + (best & 1), gj = gy + ((best >> 1) & 1), gk = gz + ((best >> 2) & 1);
      if (f.inRange(gi, gj, gk)) dmg = f.damage.get(f.idx(gi, gj, gk)) / 255;
    }
    crack.push(dmg);
    col.push(r, g, b);
    mats.push(mat);

    vidx[key] = vcount;
    return vcount++;
  };

  for (let k = 0; k < S; k++)
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const gx = ox + i;
        const gy = oy + j;
        const gz = oz + k;
        const d0 = f.get(gx, gy, gz);
        const s0 = solidN(d0, gx, gy, gz);
        for (let a = 0; a < 3; a++) {
          const d1 = f.get(gx + (a === 0 ? 1 : 0), gy + (a === 1 ? 1 : 0), gz + (a === 2 ? 1 : 0));
          if (s0 === solidN(d1, gx + (a === 0 ? 1 : 0), gy + (a === 1 ? 1 : 0), gz + (a === 2 ? 1 : 0))) continue;
          const b = (a + 1) % 3;
          const c = (a + 2) % 3;
          const p = [gx, gy, gz];
          const cellAt = (db: number, dc: number): number => {
            const q = [p[0]!, p[1]!, p[2]!];
            q[b]! -= db;
            q[c]! -= dc;
            return vertex(q[0]!, q[1]!, q[2]!);
          };
          const v0 = cellAt(0, 0);
          const v1 = cellAt(1, 0);
          const v2 = cellAt(1, 1);
          const v3 = cellAt(0, 1);
          if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) continue;
          if (opts.mergeFlat) quads.push(v0, v1, v2, v3, s0 ? 1 : 0, (i + S * (j + S * k)) * 3 + a);
          else if (s0) idx.push(v0, v1, v2, v0, v2, v3);
          else idx.push(v0, v2, v1, v0, v3, v2);
        }
      }

  if (opts.mergeFlat) mergeFlatQuads(quads, pos, nor, col, crack, isGlass, mats, cell, idx);
  if (idx.length === 0) return null;
  const solid: number[] = [];
  const glass: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!;
    const dst = isGlass[a] && isGlass[b] && isGlass[c] ? glass : solid;
    dst.push(a, b, c);
  }
  if (opts.mergeFlat) return compact(pos, nor, col, crack, mats, solid, glass);
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    colors: new Float32Array(col),
    indices: new Uint32Array(solid),
    glassIndices: new Uint32Array(glass),
    crack: new Float32Array(crack),
    mats: new Uint8Array(mats),
  };
}

/**
 * Scala płaskie czworokąty siatki w prostokąty: czworokąt jest „płaski”, gdy jego cztery wierzchołki leżą w jednej płaszczyźnie
 * prostopadłej do osi (normalne zgodne z osią), mają ten sam kolor i nie są szkłem ani pęknięciem. Czworokąty tej samej płaszczyzny,
 * koloru i zwrotu łączymy zachłannie w największe prostokąty; reszta idzie bez zmian. Wynik trafia do `out` (trójkąty).
 * Klucze są liczbami (bez napisów): scalanie kosztuje ułamek czasu samego meshowania.
 */
function mergeFlatQuads(quads: number[], pos: number[], nor: number[], col: number[], crack: number[], isGlass: number[], mats: number[], cell: number, out: number[]): void {
  const eps = 1e-4;
  const rest: number[] = []; // czworokąty niepłaskie: scalanie pasów o stałym profilu
  const emit = (q: number): void => { for (let i = 0; i < 6; i++) rest.push(quads[q + i]!); };
  const L = 8192; // zakres współrzędnej siatki w półkomórkach
  const groupIds = new Map<number, number>();
  const cellsOf: Array<Map<number, number>> = []; // grupa → (u*L+w → indeks czworokąta)
  const groupKeyOf: number[] = [];
  const lattice = new Map<number, number>(); // (gid*L+u)*L+w → wierzchołek
  const at = (v: number, k: number): number => pos[v * 3 + k]!;
  const q8 = (x: number): number => Math.max(0, Math.min(255, Math.round(x * 255)));
  const us = [0, 0, 0, 0], ws = [0, 0, 0, 0];
  const uq: number[] = [], wq: number[] = [];
  for (let q = 0; q < quads.length; q += 6) {
    const v0 = quads[q]!, v1 = quads[q + 1]!, v2 = quads[q + 2]!, v3 = quads[q + 3]!, s0 = quads[q + 4]!;
    const vs = [v0, v1, v2, v3];
    let flat = !(isGlass[v0] || isGlass[v1] || isGlass[v2] || isGlass[v3]) && !(crack[v0]! > 0 || crack[v1]! > 0 || crack[v2]! > 0 || crack[v3]! > 0);
    let axis = -1;
    if (flat) {
      for (let a = 0; a < 3; a++) if (Math.abs(nor[v0 * 3 + a]!) > 1 - eps) axis = a;
      if (axis < 0) flat = false;
      else {
        for (let i = 1; i < 4 && flat; i++) {
          const x = vs[i]!;
          for (let a = 0; a < 3; a++) if (Math.abs(nor[x * 3 + a]! - nor[v0 * 3 + a]!) > eps) flat = false;
          for (let k = 0; k < 3; k++) if (Math.abs(col[x * 3 + k]! - col[v0 * 3 + k]!) > eps) flat = false;
          if (mats[x] !== mats[v0]) flat = false; // tekstura wg materiału: prostokąt nie może łączyć dwóch materiałów
          if (Math.abs(at(x, axis) - at(v0, axis)) > eps * cell) flat = false;
        }
      }
    }
    if (!flat) { emit(q); continue; }
    const b = (axis + 1) % 3, c = (axis + 2) % 3;
    let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
    for (let i = 0; i < 4; i++) {
      us[i] = Math.round((at(vs[i]!, b) / cell) * 2);
      ws[i] = Math.round((at(vs[i]!, c) / cell) * 2);
      if (us[i]! < u0) u0 = us[i]!;
      if (us[i]! > u1) u1 = us[i]!;
      if (ws[i]! < w0) w0 = ws[i]!;
      if (ws[i]! > w1) w1 = ws[i]!;
    }
    if (u1 - u0 !== 2 || w1 - w0 !== 2 || u0 < 0 || w0 < 0 || u1 >= L || w1 >= L) { emit(q); continue; }
    const sign = nor[v0 * 3 + axis]! > 0 ? 1 : 0;
    const plane = Math.round((at(v0, axis) / cell) * 1000) + 2e6;
    const colorKey = (q8(col[v0 * 3]!) * 256 + q8(col[v0 * 3 + 1]!)) * 256 + q8(col[v0 * 3 + 2]!);
    const key = (((plane * 2 + s0) * 2 + sign) * 3 + axis) * 16777216 + colorKey;
    let gid = groupIds.get(key);
    if (gid === undefined) { gid = cellsOf.length; groupIds.set(key, gid); cellsOf.push(new Map()); groupKeyOf.push(axis); }
    cellsOf[gid]!.set(u0 * L + w0, q);
    for (let i = 0; i < 4; i++) lattice.set((gid * L + us[i]!) * L + ws[i]!, vs[i]!);
  }
  for (let gid = 0; gid < cellsOf.length; gid++) {
    const g = cellsOf[gid]!;
    const done = new Set<number>();
    uq.length = 0; wq.length = 0;
    const keys = [...g.keys()].sort((x, y) => (x % L) - (y % L) || x - y); // wg w, potem u
    for (const k0 of keys) {
      if (done.has(k0)) continue;
      const u = Math.floor(k0 / L), w = k0 % L;
      let wd = 1;
      while (g.has((u + 2 * wd) * L + w) && !done.has((u + 2 * wd) * L + w)) wd++;
      let ht = 1;
      grow: for (;;) {
        for (let i = 0; i < wd; i++) {
          const kk = (u + 2 * i) * L + w + 2 * ht;
          if (!g.has(kk) || done.has(kk)) break grow;
        }
        ht++;
      }
      for (let j = 0; j < ht; j++) for (let i = 0; i < wd; i++) done.add((u + 2 * i) * L + w + 2 * j);
      const U1 = u + 2 * wd, W1 = w + 2 * ht;
      const c00 = lattice.get((gid * L + u) * L + w), c10 = lattice.get((gid * L + U1) * L + w), c11 = lattice.get((gid * L + U1) * L + W1), c01 = lattice.get((gid * L + u) * L + W1);
      if (c00 === undefined || c10 === undefined || c11 === undefined || c01 === undefined) {
        // Nie powinno się zdarzyć (narożniki prostokąta to wierzchołki skrajnych czworokątów): bez scalania.
        for (let j = 0; j < ht; j++) for (let i = 0; i < wd; i++) {
          emit(g.get((u + 2 * i) * L + w + 2 * j)!);
        }
        continue;
      }
      // Zwrot: iloczyn wektorowy trójkąta (c00, c10, c11) ma zgadzać się z normalną wierzchołka.
      const ax = at(c10, 0) - at(c00, 0), ay = at(c10, 1) - at(c00, 1), az = at(c10, 2) - at(c00, 2);
      const bx = at(c11, 0) - at(c00, 0), by = at(c11, 1) - at(c00, 1), bz = at(c11, 2) - at(c00, 2);
      const dot = (ay * bz - az * by) * nor[c00 * 3]! + (az * bx - ax * bz) * nor[c00 * 3 + 1]! + (ax * by - ay * bx) * nor[c00 * 3 + 2]!;
      if (dot >= 0) out.push(c00, c10, c11, c00, c11, c01);
      else out.push(c00, c11, c10, c00, c01, c11);
    }
  }
  void groupKeyOf;
  mergeRuns(rest, pos, nor, col, crack, isGlass, mats, cell, out);
}

/**
 * Scala pasy o stałym profilu: powierzchnia, która wzdłuż osi siatki się nie zmienia (rowek między warstwami cegieł, sklepienie wzdłuż korytarza,
 * pręt, listwa), nie potrzebuje podziału co komórkę. Czworokąt jest „niezmienny” wzdłuż osi, gdy oba jego boki w tym kierunku to dokładnie jedna
 * komórka w linii prostej, a normalna, kolor, materiał i uszkodzenie na ich końcach są takie same. Kolejne takie czworokąty mają wspólny bok, więc
 * cały ich szereg to jeden czworokąt o tym samym kształcie i cieniowaniu (bezstratnie). Lochy: większość trójkątów to właśnie takie pasy, a przy
 * trójkątach mniejszych od piksela GPU cieniuje każdy piksel kilka razy (bloki 2×2).
 */
function mergeRuns(quads: number[], pos: number[], nor: number[], col: number[], crack: number[], isGlass: number[], mats: number[], cell: number, out: number[]): void {
  const eps = 1e-3, n = quads.length / 6;
  const step = [3, CHUNK * 3, CHUNK * CHUNK * 3], span = CHUNK;
  /** Boki w → v (wzdłuż osi `ax`) są jedną komórką bez żadnej zmiany. */
  const same = (v: number, w: number, ax: number): boolean => {
    if (isGlass[v] || isGlass[w] || mats[v] !== mats[w] || Math.abs(crack[v]! - crack[w]!) > eps) return false;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(pos[v * 3 + k]! - pos[w * 3 + k]! - (k === ax ? cell : 0)) > eps * cell) return false;
      if (Math.abs(nor[v * 3 + k]! - nor[w * 3 + k]!) > eps || Math.abs(col[v * 3 + k]! - col[w * 3 + k]!) > eps) return false;
    }
    return true;
  };
  const at = new Map<number, number>();
  const inv = new Uint8Array(n); // bit 0: niezmienny wzdłuż b, bit 1: wzdłuż c
  for (let i = 0; i < n; i++) {
    const q = i * 6, a = quads[q + 5]! % 3, b = (a + 1) % 3, c = (a + 2) % 3;
    const v0 = quads[q]!, v1 = quads[q + 1]!, v2 = quads[q + 2]!, v3 = quads[q + 3]!;
    inv[i] = (same(v0, v1, b) && same(v3, v2, b) ? 1 : 0) | (same(v0, v3, c) && same(v1, v2, c) ? 2 : 0);
    at.set(quads[q + 5]!, i);
  }
  const done = new Uint8Array(n);
  /** Najdalszy czworokąt szeregu z `i` w kierunku `dir` wzdłuż osi `ax` i liczba kroków. */
  const walk = (i: number, ax: number, bit: number, dir: number): [number, number] => {
    let key = quads[i * 6 + 5]!, len = 0;
    const s0 = quads[i * 6 + 4]!, u = Math.floor(Math.floor(key / 3) / (step[ax]! / 3)) % span;
    for (let w = u + dir; w >= 0 && w < span; w += dir) {
      const j = at.get(key + dir * step[ax]!);
      if (j === undefined || done[j] || !(inv[j]! & bit) || quads[j * 6 + 4] !== s0) break;
      key += dir * step[ax]!; i = j; len++;
    }
    return [i, len];
  };
  for (let i = 0; i < n; i++) {
    if (done[i]) continue;
    const q = i * 6, a = quads[q + 5]! % 3, s0 = quads[q + 4]!;
    let lo = i, hi = i, best = 0, bit = 0, axis = 0;
    for (const [b, ax] of [[1, (a + 1) % 3], [2, (a + 2) % 3]] as const) {
      if (!(inv[i]! & b)) continue;
      const [l, nl] = walk(i, ax, b, -1), [h, nh] = walk(i, ax, b, 1);
      if (nl + nh > best) { best = nl + nh; lo = l; hi = h; bit = b; axis = ax; }
    }
    // Szereg od `lo` do `hi`: przy ruchu wzdłuż b początek to bok (v1, v2), koniec (v0, v3); wzdłuż c: (v3, v2) i (v0, v1).
    const A = lo * 6, B = hi * 6;
    const v0 = quads[B]!, v2 = quads[A + 2]!, v1 = quads[(bit === 2 ? B : A) + 1]!, v3 = quads[(bit === 2 ? A : B) + 3]!;
    if (bit) for (let key = quads[A + 5]!, m = 0; m <= best; m++, key += step[axis]!) done[at.get(key)!] = 1;
    done[i] = 1;
    if (s0) out.push(v0, v1, v2, v0, v2, v3);
    else out.push(v0, v2, v1, v0, v3, v2);
  }
}

/** Dane siatki bez wierzchołków, których po scalaniu nie używa żaden trójkąt. */
function compact(pos: number[], nor: number[], col: number[], crack: number[], mats: number[], solid: number[], glass: number[]): MeshData {
  const map = new Int32Array(mats.length).fill(-1), keep: number[] = [];
  const remap = (src: number[]): Uint32Array => {
    const r = new Uint32Array(src.length);
    for (let i = 0; i < src.length; i++) { const v = src[i]!; if (map[v]! < 0) { map[v] = keep.length; keep.push(v); } r[i] = map[v]!; }
    return r;
  };
  const indices = remap(solid), glassIndices = remap(glass), n = keep.length;
  const pick3 = (src: number[]): Float32Array => { const r = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) r[i * 3 + k] = src[keep[i]! * 3 + k]!; return r; };
  return { positions: pick3(pos), normals: pick3(nor), colors: pick3(col), indices, glassIndices, crack: Float32Array.from(keep, (v) => crack[v]!), mats: Uint8Array.from(keep, (v) => mats[v]!) };
}
