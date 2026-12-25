import { MATERIALS } from "../core/data";
import { buildBrickWall } from "./builders";
import { DensityField, GRAIN, materialIndex, type Bounds } from "./field";

/**
 * Rdzeń edytora mapy (bez DOM i Three.js): operacje na polu gęstości, prefaby (kopiowanie, obrót, odbicie, kompresja), historia cofnij/ponów
 * i format pliku mapy. Mapa = baza (`range` – poligon, `flat` – pusta płaszczyzna) + lista operacji odtwarzanych po kolei, więc plik jest mały
 * i deterministyczny. Wszystkie współrzędne to indeksy komórek pola (jak w `scene.ts`); górne granice pudełek są wyłączne.
 */

export const EDIT_MAX_CELLS = 6_000_000;

export type Shape =
  | { k: "box"; i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }
  | { k: "sphere"; cx: number; cy: number; cz: number; r: number }
  | { k: "cyl"; cx: number; cz: number; j0: number; j1: number; r: number };

export interface PrefabData {
  w: number;
  h: number;
  d: number;
  /** Id materiałów; w danych indeks palety + 1 (0 = puste). */
  palette: string[];
  /** Base64 z RLE: powtórzenia [u16 długość, gęstość 0..255, materiał, słoje]. */
  data: string;
}

export type Op =
  | { t: "fill"; shape: Shape; mat: string; grain: number }
  | { t: "erase"; shape: Shape }
  | { t: "paint"; shape: Shape; mat: string; grain: number }
  | { t: "brick"; i: number; j: number; k: number; L: number; H: number; T: number; alongZ: boolean; plaster: boolean }
  | { t: "paste"; i: number; j: number; k: number; prefab: PrefabData; overwrite: boolean };

export const BASE_IDS = ["range", "flat", "street", "levels", "dungeon", "town"] as const;
export type BaseId = (typeof BASE_IDS)[number];

export interface MapFile {
  format: "ballistic-map";
  version: 1;
  name: string;
  base: BaseId;
  ops: Op[];
  /** Mapa generowana: ziarno i numer sektora (`world/gen`). */
  gen?: { seed: number; sector: number };
  saved?: string;
}

/** Pudełko w komórkach, górna granica wyłączna. */
export interface Box { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }

// --- kształty ---

export function shapeBox(s: Shape): Box {
  if (s.k === "box") return { i0: s.i0, j0: s.j0, k0: s.k0, i1: s.i1, j1: s.j1, k1: s.k1 };
  if (s.k === "sphere") {
    const r = Math.ceil(s.r) + 1;
    return { i0: Math.floor(s.cx) - r, j0: Math.floor(s.cy) - r, k0: Math.floor(s.cz) - r, i1: Math.floor(s.cx) + r + 1, j1: Math.floor(s.cy) + r + 1, k1: Math.floor(s.cz) + r + 1 };
  }
  const r = Math.ceil(s.r) + 1;
  return { i0: Math.floor(s.cx) - r, j0: s.j0, k0: Math.floor(s.cz) - r, i1: Math.floor(s.cx) + r + 1, j1: s.j1, k1: Math.floor(s.cz) + r + 1 };
}

/** Pokrycie węzła kształtem 0..1 (box: 0/1, kula i walec: miękka krawędź o szerokości komórki, żeby powierzchnia była gładka). */
function coverage(s: Shape, i: number, j: number, k: number): number {
  if (s.k === "box") return i >= s.i0 && i < s.i1 && j >= s.j0 && j < s.j1 && k >= s.k0 && k < s.k1 ? 1 : 0;
  if (s.k === "sphere") return clamp01(s.r + 0.5 - Math.hypot(i - s.cx, j - s.cy, k - s.cz));
  if (j < s.j0 || j >= s.j1) return 0;
  return clamp01(s.r + 0.5 - Math.hypot(i - s.cx, k - s.cz));
}
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Pudełko ograniczone do wnętrza pola (węzły 1..n-1, żeby powierzchnie na brzegu siatki były zamknięte). */
export function clampBox(f: DensityField, b: Box): Box | null {
  const c = { i0: Math.max(1, b.i0), j0: Math.max(1, b.j0), k0: Math.max(1, b.k0), i1: Math.min(f.nx - 1, b.i1), j1: Math.min(f.ny - 1, b.j1), k1: Math.min(f.nz - 1, b.k1) };
  return c.i1 > c.i0 && c.j1 > c.j0 && c.k1 > c.k0 ? c : null;
}
const volume = (b: Box): number => (b.i1 - b.i0) * (b.j1 - b.j0) * (b.k1 - b.k0);

/** Pudełko, w którym operacja może zmienić pole (do migawki cofania i znaczenia chunków). */
export function opBox(f: DensityField, op: Op): Box | null {
  let b: Box;
  if (op.t === "brick") b = op.alongZ ? { i0: op.i, j0: op.j, k0: op.k, i1: op.i + op.T, j1: op.j + op.H, k1: op.k + op.L } : { i0: op.i, j0: op.j, k0: op.k, i1: op.i + op.L, j1: op.j + op.H, k1: op.k + op.T };
  else if (op.t === "paste") b = { i0: op.i, j0: op.j, k0: op.k, i1: op.i + op.prefab.w, j1: op.j + op.prefab.h, k1: op.k + op.prefab.d };
  else b = shapeBox(op.shape);
  const c = clampBox(f, b);
  return c && volume(c) <= EDIT_MAX_CELLS ? c : null;
}

const grainOf = (g: number): 0 | 1 | 2 | 3 | 4 => (g >= 0 && g <= 4 ? (g as 0 | 1 | 2 | 3 | 4) : 0);

function clearNode(f: DensityField, q: number): void {
  f.density[q] = 0;
  f.material[q] = 0;
  f.grain.set(q, 0);
  if (f.damage) f.damage.set(q, 0);
}

/** Ta sama operacja przesunięta o (di, dj, dk) komórek (podgląd w polu tymczasowym). */
export function shiftOp(op: Op, di: number, dj: number, dk: number): Op {
  const sh = (s: Shape): Shape => {
    if (s.k === "box") return { ...s, i0: s.i0 + di, i1: s.i1 + di, j0: s.j0 + dj, j1: s.j1 + dj, k0: s.k0 + dk, k1: s.k1 + dk };
    if (s.k === "sphere") return { ...s, cx: s.cx + di, cy: s.cy + dj, cz: s.cz + dk };
    return { ...s, cx: s.cx + di, cz: s.cz + dk, j0: s.j0 + dj, j1: s.j1 + dj };
  };
  if (op.t === "brick" || op.t === "paste") return { ...op, i: op.i + di, j: op.j + dj, k: op.k + dk };
  return { ...op, shape: sh(op.shape) };
}

/** Stosuje operację do pola; zwraca obszar (włącznie, z zapasem 1 węzła) do przemeshowania albo null, gdy nic się nie zmieniło. */
export function applyOp(f: DensityField, op: Op): Bounds | null {
  const box = opBox(f, op);
  if (!box) return null;
  if (op.t === "brick") {
    // buildBrickWall pisze w pole bez sprawdzania granic: robimy to na tymczasowym polu i kopiujemy przycięty wynik.
    const w = op.alongZ ? op.T : op.L, d = op.alongZ ? op.L : op.T;
    const tmp = new DensityField(w + 2, op.H + 2, d + 2, f.cell);
    buildBrickWall(tmp, 1, 1, 1, op.L, op.H, op.T, op.alongZ, op.plaster);
    for (let k = box.k0; k < box.k1; k++)
      for (let j = box.j0; j < box.j1; j++)
        for (let i = box.i0; i < box.i1; i++) {
          const a = tmp.idx(i - op.i + 1, j - op.j + 1, k - op.k + 1);
          if (tmp.density[a]! <= 0) continue;
          const q = f.idx(i, j, k);
          f.density[q] = tmp.density[a]!;
          f.material[q] = tmp.material[a]!;
          f.grain.set(q, tmp.grain.get(a));
          if (f.damage) f.damage.set(q, 0);
        }
  } else if (op.t === "paste") {
    pastePrefabBox(f, decodePrefab(op.prefab), op.i, op.j, op.k, op.overwrite);
  } else {
    const s = op.shape;
    const m = op.t === "erase" ? 0 : materialIndex(op.mat);
    const g = op.t === "erase" ? 0 : grainOf(op.grain);
    for (let k = box.k0; k < box.k1; k++)
      for (let j = box.j0; j < box.j1; j++)
        for (let i = box.i0; i < box.i1; i++) {
          const v = coverage(s, i, j, k);
          if (v <= 0) continue;
          const q = f.idx(i, j, k);
          if (op.t === "erase") {
            const nd = Math.min(f.density[q]!, 1 - v);
            if (nd <= 0.001) clearNode(f, q);
            else { f.density[q] = nd; if (f.damage) f.damage.set(q, 0); }
          } else if (op.t === "fill") {
            const d0 = f.density[q]!;
            if (v >= d0) {
              f.density[q] = v;
              if (v >= 0.5 || d0 < 0.5) { f.material[q] = m; f.grain.set(q, g); }
              if (f.damage) f.damage.set(q, 0);
            }
          } else if (v >= 0.5 && f.density[q]! >= 0.5) {
            f.material[q] = m; // malowanie: tylko zmiana materiału istniejącej bryły
            f.grain.set(q, g);
          }
        }
  }
  return { i0: box.i0 - 1, j0: box.j0 - 1, k0: box.k0 - 1, i1: box.i1, j1: box.j1, k1: box.k1 };
}

// --- prefaby ---

export interface Prefab {
  w: number;
  h: number;
  d: number;
  palette: string[];
  /** Gęstość 0..255, materiał (indeks palety + 1, 0 = puste) i słoje; indeks i + w·(j + h·k). */
  dens: Uint8Array;
  mat: Uint8Array;
  grain: Uint8Array;
}

export function emptyPrefab(w: number, h: number, d: number): Prefab {
  const n = w * h * d;
  return { w, h, d, palette: [], dens: new Uint8Array(n), mat: new Uint8Array(n), grain: new Uint8Array(n) };
}

/** Kopiuje obszar pola (górna granica wyłączna) do prefabu. */
export function capturePrefab(f: DensityField, b: Box): Prefab {
  const w = b.i1 - b.i0, h = b.j1 - b.j0, d = b.k1 - b.k0;
  const p = emptyPrefab(w, h, d);
  const pal = new Map<number, number>();
  for (let k = 0; k < d; k++)
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const gi = b.i0 + i, gj = b.j0 + j, gk = b.k0 + k;
        if (!f.inRange(gi, gj, gk)) continue;
        const q = f.idx(gi, gj, gk);
        const dv = f.density[q]!;
        if (dv <= 0) continue;
        const mi = f.material[q]!;
        if (!mi) continue;
        let pi = pal.get(mi);
        if (pi === undefined) { pi = p.palette.length + 1; pal.set(mi, pi); p.palette.push(MATERIALS[mi - 1]!.id); }
        const a = i + w * (j + h * k);
        p.dens[a] = Math.max(1, Math.round(dv * 255));
        p.mat[a] = pi;
        p.grain[a] = f.grain.get(q);
      }
  return p;
}

/** Przycina prefab do najmniejszego pudełka z materiałem (puste marginesy znikają). */
export function trimPrefab(p: Prefab): Prefab {
  let i0 = p.w, j0 = p.h, k0 = p.d, i1 = -1, j1 = -1, k1 = -1;
  for (let k = 0; k < p.d; k++) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.dens[i + p.w * (j + p.h * k)]) {
    if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
  }
  if (i1 < 0) return emptyPrefab(1, 1, 1);
  const out = emptyPrefab(i1 - i0 + 1, j1 - j0 + 1, k1 - k0 + 1);
  out.palette = [...p.palette];
  for (let k = 0; k < out.d; k++) for (let j = 0; j < out.h; j++) for (let i = 0; i < out.w; i++) {
    const a = i + out.w * (j + out.h * k), s = i + i0 + p.w * (j + j0 + p.h * (k + k0));
    out.dens[a] = p.dens[s]!; out.mat[a] = p.mat[s]!; out.grain[a] = p.grain[s]!;
  }
  return out;
}

/** Odbicie w osi X (najpierw), potem obrót o `rot`·90° wokół osi pionowej. Słoje w osiach x i z zamieniają się przy każdym obrocie. */
export function transformPrefab(p: Prefab, rot: number, flip: boolean): Prefab {
  let cur = p;
  if (flip) {
    const o = emptyPrefab(cur.w, cur.h, cur.d);
    o.palette = [...cur.palette];
    for (let k = 0; k < cur.d; k++) for (let j = 0; j < cur.h; j++) for (let i = 0; i < cur.w; i++) {
      const s = i + cur.w * (j + cur.h * k), t = cur.w - 1 - i + cur.w * (j + cur.h * k);
      o.dens[t] = cur.dens[s]!; o.mat[t] = cur.mat[s]!; o.grain[t] = cur.grain[s]!;
    }
    cur = o;
  }
  for (let r = ((rot % 4) + 4) % 4; r > 0; r--) {
    const o = emptyPrefab(cur.d, cur.h, cur.w);
    o.palette = [...cur.palette];
    for (let k = 0; k < cur.d; k++) for (let j = 0; j < cur.h; j++) for (let i = 0; i < cur.w; i++) {
      const s = i + cur.w * (j + cur.h * k);
      const t = cur.d - 1 - k + o.w * (j + o.h * i); // (x, z) → (d−1−z, x)
      o.dens[t] = cur.dens[s]!; o.mat[t] = cur.mat[s]!;
      const g = cur.grain[s]!;
      o.grain[t] = g === GRAIN.x ? GRAIN.z : g === GRAIN.z ? GRAIN.x : g;
    }
    cur = o;
  }
  return cur;
}

/** Wkleja prefab w pole (narożnik i,j,k). `overwrite`: puste komórki prefabu też czyszczą pole (wycinają otwory). Zwraca zmieniony obszar (włącznie). */
export function pastePrefab(f: DensityField, p: Prefab, i: number, j: number, k: number, overwrite: boolean): Bounds | null {
  return applyOp(f, { t: "paste", i, j, k, prefab: encodePrefab(p), overwrite });
}
function pastePrefabBox(f: DensityField, p: Prefab, i0: number, j0: number, k0: number, overwrite: boolean): void {
  const ids = p.palette.map((id) => materialIndex(id));
  for (let k = 0; k < p.d; k++)
    for (let j = 0; j < p.h; j++)
      for (let i = 0; i < p.w; i++) {
        const gi = i0 + i, gj = j0 + j, gk = k0 + k;
        if (gi < 1 || gj < 1 || gk < 1 || gi >= f.nx - 1 || gj >= f.ny - 1 || gk >= f.nz - 1) continue;
        const a = i + p.w * (j + p.h * k);
        const q = f.idx(gi, gj, gk);
        if (!p.dens[a]) { if (overwrite) clearNode(f, q); continue; }
        f.density[q] = p.dens[a]! / 255;
        f.material[q] = ids[p.mat[a]! - 1] ?? 0;
        f.grain.set(q, p.grain[a]!);
        if (f.damage) f.damage.set(q, 0);
      }
}

// --- kodowanie prefabu (RLE + base64) ---

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
function fromBase64(str: string): Uint8Array {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function encodePrefab(p: Prefab): PrefabData {
  const n = p.w * p.h * p.d;
  const out: number[] = [];
  for (let a = 0; a < n; ) {
    const d = p.dens[a]!, m = p.mat[a]!, g = p.grain[a]!;
    let run = 1;
    while (a + run < n && run < 65535 && p.dens[a + run] === d && p.mat[a + run] === m && p.grain[a + run] === g) run++;
    out.push(run & 255, run >> 8, d, m, g);
    a += run;
  }
  return { w: p.w, h: p.h, d: p.d, palette: [...p.palette], data: toBase64(Uint8Array.from(out)) };
}

export function decodePrefab(data: PrefabData): Prefab {
  const p = emptyPrefab(data.w, data.h, data.d);
  p.palette = [...data.palette];
  const bytes = fromBase64(data.data);
  const n = p.w * p.h * p.d;
  let a = 0;
  for (let i = 0; i + 4 < bytes.length && a < n; i += 5) {
    const run = bytes[i]! | (bytes[i + 1]! << 8);
    for (let r = 0; r < run && a < n; r++, a++) { p.dens[a] = bytes[i + 2]!; p.mat[a] = bytes[i + 3]!; p.grain[a] = bytes[i + 4]!; }
  }
  return p;
}

// --- umiejscowienie pod kursorem ---

/**
 * Pudełko `size` (w komórkach) postawione na powierzchni trafionej promieniem: wzdłuż normalnej zaczyna się tuż nad (albo pod) powierzchnią,
 * w pozostałych osiach narożnik jest wyrównany do siatki `snap`, a środek pudełka leży pod kursorem. `lift` przesuwa pudełko w pionie.
 */
export function placementBox(hit: { point: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number } }, size: [number, number, number], cell: number, snap: number, lift: number): Box {
  const p = [hit.point.x / cell, hit.point.y / cell, hit.point.z / cell];
  const nrm = [hit.normal.x, hit.normal.y, hit.normal.z];
  let axis = 0;
  for (let a = 1; a < 3; a++) if (Math.abs(nrm[a]!) > Math.abs(nrm[axis]!)) axis = a;
  const s = nrm[axis]! >= 0 ? 1 : -1;
  const lo = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    if (a === axis) lo[a] = s > 0 ? Math.floor(p[a]!) + 1 : Math.ceil(p[a]!) - size[a]!;
    else lo[a] = Math.round((Math.round(p[a]!) - Math.floor(size[a]! / 2)) / snap) * snap;
  }
  lo[1]! += lift;
  return { i0: lo[0]!, j0: lo[1]!, k0: lo[2]!, i1: lo[0]! + size[0]!, j1: lo[1]! + size[1]!, k1: lo[2]! + size[2]! };
}

// --- migawki i historia ---

export interface Snapshot {
  box: Box;
  density: Float32Array;
  material: Uint8Array;
  grain: Uint8Array;
  damage: Uint8Array | null;
}

export function takeSnapshot(f: DensityField, b: Box): Snapshot {
  const n = volume(b);
  const s: Snapshot = { box: b, density: new Float32Array(n), material: new Uint8Array(n), grain: new Uint8Array(n), damage: f.damage ? new Uint8Array(n) : null };
  let a = 0;
  for (let k = b.k0; k < b.k1; k++) for (let j = b.j0; j < b.j1; j++) for (let i = b.i0; i < b.i1; i++, a++) {
    const q = f.idx(i, j, k);
    s.density[a] = f.density[q]!; s.material[a] = f.material[q]!; s.grain[a] = f.grain.get(q);
    if (s.damage) s.damage[a] = f.damage!.get(q);
  }
  return s;
}

export function restoreSnapshot(f: DensityField, s: Snapshot): Bounds {
  const b = s.box;
  let a = 0;
  for (let k = b.k0; k < b.k1; k++) for (let j = b.j0; j < b.j1; j++) for (let i = b.i0; i < b.i1; i++, a++) {
    const q = f.idx(i, j, k);
    f.density[q] = s.density[a]!; f.material[q] = s.material[a]!; f.grain.set(q, s.grain[a]!);
    if (f.damage) f.damage.set(q, s.damage ? s.damage[a]! : 0);
  }
  return { i0: b.i0 - 1, j0: b.j0 - 1, k0: b.k0 - 1, i1: b.i1, j1: b.j1, k1: b.k1 };
}

const UNDO_MAX = 100;
const UNDO_MAX_CELLS = 40_000_000;

/** Lista operacji mapy z cofaniem i ponawianiem (migawki obszarów sprzed operacji). */
export class MapHistory {
  private undoStack: Array<{ snap: Snapshot }> = [];
  private redoStack: Op[] = [];
  /** Bieżąca lista operacji (to ona trafia do pliku mapy); może wskazywać tablicę z `MapFile`. */
  readonly ops: Op[];

  constructor(readonly field: DensityField, ops: Op[] = []) {
    this.ops = ops;
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get count(): number { return this.ops.length; }

  /** Wykonuje operację; zwraca obszar do przemeshowania (null, gdy operacja nic nie zmienia). */
  do(op: Op): Bounds | null {
    const box = opBox(this.field, op);
    if (!box) return null;
    const snap = takeSnapshot(this.field, box);
    const b = applyOp(this.field, op);
    if (!b) return null;
    this.ops.push(op);
    this.undoStack.push({ snap });
    this.redoStack = [];
    let cells = 0;
    for (const u of this.undoStack) cells += volume(u.snap.box);
    while (this.undoStack.length > UNDO_MAX || (cells > UNDO_MAX_CELLS && this.undoStack.length > 1)) cells -= volume(this.undoStack.shift()!.snap.box);
    return b;
  }

  undo(): Bounds | null {
    const u = this.undoStack.pop();
    if (!u) return null;
    const op = this.ops.pop()!;
    this.redoStack.push(op);
    return restoreSnapshot(this.field, u.snap);
  }

  redo(): Bounds | null {
    const op = this.redoStack.pop();
    if (!op) return null;
    const box = opBox(this.field, op)!;
    const snap = takeSnapshot(this.field, box);
    const b = applyOp(this.field, op);
    this.ops.push(op);
    this.undoStack.push({ snap });
    return b;
  }
}

// --- plik mapy ---

export function newMapFile(name: string, base: BaseId): MapFile {
  return { format: "ballistic-map", version: 1, name, base, ops: [] };
}

/** Sprawdza i wczytuje plik mapy (JSON); zwraca błąd tekstem, gdy format się nie zgadza. */
export function parseMapFile(text: string): MapFile | string {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return "to nie jest plik JSON"; }
  const m = o as Partial<MapFile>;
  if (!m || m.format !== "ballistic-map") return "to nie jest plik mapy (brak format: ballistic-map)";
  if (m.version !== 1) return `nieobsługiwana wersja pliku (${String(m.version)})`;
  if (!BASE_IDS.includes(m.base as BaseId)) return "nieznana baza mapy";
  if (!Array.isArray(m.ops)) return "brak listy operacji";
  const ids = new Set(MATERIALS.map((x) => x.id));
  for (const op of m.ops as Op[]) {
    if (!op || typeof op !== "object" || !["fill", "erase", "paint", "brick", "paste"].includes(op.t)) return "nieznana operacja w pliku";
    if ((op.t === "fill" || op.t === "paint") && !ids.has(op.mat)) return `nieznany materiał: ${op.mat}`;
    if (op.t === "paste" && op.prefab.palette.some((p) => !ids.has(p))) return "prefab ma nieznany materiał";
  }
  return { format: "ballistic-map", version: 1, name: String(m.name ?? "mapa"), base: m.base as BaseId, ops: m.ops as Op[], ...(m.gen && Number.isSafeInteger(m.gen.seed) && Number.isSafeInteger(m.gen.sector) && m.gen.sector >= 0 ? { gen: { seed: m.gen.seed, sector: m.gen.sector } } : {}), saved: m.saved };
}

/** Odtwarza operacje na polu (po zbudowaniu bazy). */
export function replayOps(f: DensityField, ops: Op[]): void {
  for (const op of ops) applyOp(f, op);
}
