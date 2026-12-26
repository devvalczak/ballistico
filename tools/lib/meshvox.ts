/**
 * Zamiana siatki trójkątów na bryłę w siatce pola (prefab edytora). Czysta: bez plików i losowości.
 * `solid`: wnętrze części (suma znaków przecięć promienia w trzech osiach, głosowanie), gęstość z odległości od powierzchni; słoje drewna wzdłuż
 * najdłuższego boku każdej spójnej części (deski). `shell`: powłoka o grubości `t` wokół powierzchni. `sheet`: jedna warstwa węzłów o gęstości
 * blachy lub szyby o grubości `t` < komórki (jak `DensityField.fillSheet`).
 */
import { sheetNodeDensity, GRAIN } from "../../src/world/field";
import { emptyPrefab, trimPrefab, type Prefab } from "../../src/world/mapedit";
import type { Part } from "./gltf";

export interface Rule {
  /** Wyrażenia regularne na ścieżkę węzła i materiał z modelu; pierwsza pasująca reguła wygrywa. */
  node?: string; material?: string;
  mat: string | null;
  mode?: "solid" | "shell" | "sheet";
  /** Grubość powłoki lub blachy (m). */
  t?: number;
  /** Bryła: pogrubienie z każdej strony (m), gdy elementy modelu są cieńsze niż komórka. */
  pad?: number;
  grain?: boolean;
}
export interface Box3 { min: [number, number, number]; max: [number, number, number]; mat: string }
export interface VoxOpts { cell: number; rules: Rule[]; scale?: number; add?: Box3[] }
export interface VoxReport { used: Map<string, { nodes: number; volume: number }>; skipped: string[]; meshVolume: number; /** Usunięte węzły odłamków bez połączenia z resztą. */ crumbs: number }

/** Spójne części siatki po sklejeniu wierzchołków (deski jednego mebla to osobne części). */
export function components(p: Part): Part[] {
  const n = p.pos.length / 3, up = new Int32Array(n).map((_, i) => i), at = new Map<string, number>();
  const find = (a: number): number => { while (up[a] !== a) a = up[a] = up[up[a]!]!; return a; };
  for (let e = 0; e < n; e++) { const k = `${Math.round(p.pos[e * 3]! * 2e4)},${Math.round(p.pos[e * 3 + 1]! * 2e4)},${Math.round(p.pos[e * 3 + 2]! * 2e4)}`, q = at.get(k); if (q === undefined) at.set(k, e); else up[find(e)] = find(q); }
  for (let t = 0; t < p.idx.length; t += 3) { up[find(p.idx[t + 1]!)] = find(p.idx[t]!); up[find(p.idx[t + 2]!)] = find(p.idx[t]!); }
  const by = new Map<number, number[]>();
  for (let t = 0; t < p.idx.length; t += 3) { const r = find(p.idx[t]!); let l = by.get(r); if (!l) by.set(r, (l = [])); l.push(p.idx[t]!, p.idx[t + 1]!, p.idx[t + 2]!); }
  return [...by.values()].map((l) => ({ ...p, idx: Uint32Array.from(l) }));
}

/** Kwadrat odległości punktu od trójkąta (Ericson, najbliższy punkt). */
export function triDist2(p: number[], a: number[], b: number[], c: number[]): number {
  const s = (u: number[], v: number[]) => [u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!], d = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const ab = s(b, a), ac = s(c, a), ap = s(p, a), d1 = d(ab, ap), d2 = d(ac, ap);
  const at = (v: number, w: number) => { let r = 0; for (let q = 0; q < 3; q++) r += (ap[q]! - ab[q]! * v - ac[q]! * w) ** 2; return r; };
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bp = s(p, b), d3 = d(ab, bp), d4 = d(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const cp = s(p, c), d5 = d(ab, cp), d6 = d(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); return at(1 - w, w); }
  const k = 1 / (va + vb + vc);
  return Number.isFinite(k) ? at(vb * k, vc * k) : at(0, 0);
}

function footless(p: Prefab): Prefab {
  // Spód: warstwy bez ani jednego pełnego węzła odcinamy, inaczej przedmiot stoi o komórkę nad ziemią i dla łączności wisi.
  let j0 = 0;
  const full = (j: number): boolean => { for (let k = 0; k < p.d; k++) for (let i = 0; i < p.w; i++) if (p.dens[i + p.w * (j + p.h * k)]! >= 128) return true; return false; };
  while (j0 < p.h - 1 && !full(j0)) j0++;
  if (!j0) return p;
  const o = emptyPrefab(p.w, p.h - j0, p.d);
  o.palette = [...p.palette];
  for (let k = 0; k < p.d; k++) for (let j = j0; j < p.h; j++) for (let i = 0; i < p.w; i++) { const s = i + p.w * (j + p.h * k), q = i + p.w * (j - j0 + o.h * k); o.dens[q] = p.dens[s]!; o.mat[q] = p.mat[s]!; o.grain[q] = p.grain[s]!; }
  return o;
}
/** Usuwa odłamki (do 60 węzłów) bez połączenia z największą bryłą i rzadkie węzły bez pełnego sąsiada; większa luźna część to błąd opisu, zostaje. */
function cleanup(p: Prefab): number {
  const W = p.w, S = [1, W, W * p.h], N = p.dens.length, lab = new Int32Array(N), groups: number[][] = [];
  for (let s = 0; s < N; s++) if (p.dens[s]! >= 128 && !lab[s]) {
    const g = [s]; lab[s] = groups.push(g);
    for (let h = 0; h < g.length; h++) for (const d of S) for (const e of [g[h]! + d, g[h]! - d]) if (p.dens[e]! >= 128 && !lab[e]) { lab[e] = lab[s]!; g.push(e); }
  }
  let gone = 0;
  const big = Math.max(0, ...groups.map((g) => g.length));
  for (const g of groups) if (g.length < big && g.length <= 60) { gone += g.length; for (const n of g) p.dens[n] = 0; }
  for (let n = 0; n < N; n++) if (p.dens[n]! > 0 && p.dens[n]! < 128 && !S.some((d) => p.dens[n + d]! >= 128 || p.dens[n - d]! >= 128)) p.dens[n] = 0;
  for (let n = 0; n < N; n++) if (!p.dens[n]) { p.mat[n] = 0; p.grain[n] = 0; }
  return gone;
}

export function voxelize(parts: Part[], o: VoxOpts): { prefab: Prefab; report: VoxReport } {
  const c = o.cell, sc = o.scale ?? 1, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const pick = (p: Part) => o.rules.find((r) => (!r.node || new RegExp(r.node).test(p.node)) && (!r.material || new RegExp(r.material).test(p.material)));
  const skipped: string[] = [], jobs: { p: Part; r: Rule }[] = [];
  for (const p of parts) { const r = pick(p); if (!r || !r.mat) skipped.push(`${p.node.split("/").pop()} [${p.material}]`); else jobs.push({ p: { ...p, pos: p.pos.map((v) => v * sc) }, r }); }
  const grow = (x: number[] | Float64Array, e: number) => { for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q]!, x[e + q]!); hi[q] = Math.max(hi[q]!, x[e + q]!); } };
  for (const { p } of jobs) for (const e of p.idx) grow(p.pos, e * 3);
  for (const b of o.add ?? []) { grow(b.min, 0); grow(b.max, 0); }
  // Węzeł leży w środku swojej komórki, spód modelu na granicy komórek: model stoi na gruncie bez szczeliny.
  const M = 3, dim = lo.map((v, q) => Math.ceil((hi[q]! - v) / c - 1e-6) + 2 * M) as [number, number, number], [W, H, D] = dim;
  const org = lo.map((v, q) => (q === 1 ? v : (v + hi[q]!) / 2 - ((dim[q]! - 2 * M) * c) / 2) - (M - 0.5) * c);
  const report = { crumbs: 0 };
  const out = emptyPrefab(W, H, D), pal = new Map<string, number>(), best = new Float32Array(W * H * D), used: VoxReport["used"] = new Map();
  const put = (n: number, v: number, mat: string, grain: number, exact = false): void => {
    if (v <= 0 || v <= best[n]!) return;
    let m = pal.get(mat);
    if (m === undefined) { out.palette.push(mat); pal.set(mat, (m = out.palette.length)); }
    best[n] = v; out.dens[n] = Math.max(1, exact ? Math.round(Math.min(1, v) * 255) : Math.min(255, Math.round(v * 32) * 8)); out.mat[n] = m; out.grain[n] = grain;
  };
  const tri = (p: Part, t: number): [number[], number[], number[]] => [0, 1, 2].map((q) => { const e = p.idx[t + q]! * 3; return [(p.pos[e]! - org[0]!) / c, (p.pos[e + 1]! - org[1]!) / c, (p.pos[e + 2]! - org[2]!) / c]; }) as [number[], number[], number[]];
  const cross = (a: number[], b: number[], e: number[]): number[] => [0, 1, 2].map((q) => { const r = (q + 1) % 3, s = (q + 2) % 3; return (b[r]! - a[r]!) * (e[s]! - a[s]!) - (b[s]! - a[s]!) * (e[r]! - a[r]!); });
  const step = [1, W, W * H] as const;
  /** Węzły w odległości do `band` komórek od trójkąta `t`. */
  const near = (p: Part, t: number, band: number, fn: (n: number, d: number) => void): void => {
    const [a, b, e] = tri(p, t), q = [0, 0, 0], l = [0, 1, 2].map((q) => Math.max(0, Math.ceil(Math.min(a[q]!, b[q]!, e[q]!) - band))), h = [0, 1, 2].map((q) => Math.min(dim[q]! - 1, Math.floor(Math.max(a[q]!, b[q]!, e[q]!) + band)));
    for (let k = l[2]!; k <= h[2]!; k++) for (let j = l[1]!; j <= h[1]!; j++) for (let i = l[0]!; i <= h[0]!; i++) {
      q[0] = i; q[1] = j; q[2] = k;
      const d = triDist2(q, a, b, e);
      if (d <= band * band) fn(i + W * (j + H * k), Math.sqrt(d));
    }
  };
  /** Odległość od powierzchni części w pasie `band`. */
  const distance = (p: Part, band: number): Map<number, number> => {
    const ds = new Map<number, number>();
    for (let t = 0; t < p.idx.length; t += 3) near(p, t, band, (n, d) => { if (d < (ds.get(n) ?? Infinity)) ds.set(n, d); });
    return ds;
  };
  /** Punkty przecięć kolumn siatki wzdłuż osi `ax` z trójkątami: wywołanie (kolumna, położenie, znak normalnej). */
  const columns = (p: Part, ax: number, eps: number, fn: (col: number, at: number, sign: number, dominant: boolean) => void): void => {
    const u = (ax + 1) % 3, v = (ax + 2) % 3;
    for (let t = 0; t < p.idx.length; t += 3) {
      const [a, b, e] = tri(p, t), n = cross(a, b, e);
      const ar = n[ax]!;
      if (Math.abs(ar) < 1e-12) continue;
      const dom = Math.abs(ar) >= Math.max(...n.map(Math.abs)) - 1e-9;
      for (let y = Math.max(0, Math.ceil(Math.min(a[v]!, b[v]!, e[v]!) - eps)); y <= Math.min(dim[v]! - 1, Math.floor(Math.max(a[v]!, b[v]!, e[v]!) - eps)); y++)
        for (let x = Math.max(0, Math.ceil(Math.min(a[u]!, b[u]!, e[u]!) - eps * 1.37)); x <= Math.min(dim[u]! - 1, Math.floor(Math.max(a[u]!, b[u]!, e[u]!) - eps * 1.37)); x++) {
          const X = x + eps * 1.37, Y = y + eps, f = (g: number[], h: number[]) => (h[u]! - g[u]!) * (Y - g[v]!) - (h[v]! - g[v]!) * (X - g[u]!);
          const wa = f(b, e) / ar, wb = f(e, a) / ar, wc = f(a, b) / ar;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          fn(x * step[u]! + y * step[v]!, a[ax]! * wa + b[ax]! * wb + e[ax]! * wc, Math.sign(ar), dom);
        }
    }
  };
  let meshVolume = 0;
  for (const { p, r } of jobs) {
    const mode = r.mode ?? "solid", mat = r.mat!, t = (r.t ?? c) / c;
    if (mode === "shell") {
      // Ukośna warstwa o grubości jednej komórki styka się tylko krawędziami i narożnikami węzłów (dziurki w siatce, brak łączności po ścianach):
      // szczelna jest dopiero od grubości |nx| + |ny| + |nz| komórek (1 dla płaszczyzny siatki, 1,73 dla przekątnej).
      const val = new Map<number, number>();
      for (let q = 0; q < p.idx.length; q += 3) {
        const [a, b, e] = tri(p, q), n = cross(a, b, e), len = Math.hypot(...n);
        if (len < 1e-12) continue;
        const half = Math.max(t, (1.08 * (Math.abs(n[0]!) + Math.abs(n[1]!) + Math.abs(n[2]!))) / len) / 2;
        near(p, q, half + 0.5, (g, d) => { const v = 0.5 + half - d; if (v > (val.get(g) ?? 0)) val.set(g, v); });
      }
      for (const [n, v] of val) put(n, v, mat, 0);
      continue;
    }
    if (mode === "sheet") {
      const v = sheetNodeDensity(r.t ?? 0.004, c);
      for (let ax = 0; ax < 3; ax++) {
        const hit = new Map<number, number[]>();
        columns(p, ax, 1e-4, (col, at, _s, dom) => { if (dom) { let l = hit.get(col); if (!l) hit.set(col, (l = [])); l.push(at); } });
        // Szyba modelowana dwiema powierzchniami co kilka milimetrów to nadal jedna warstwa węzłów.
        const layer = new Map<number, number[]>();
        for (const [col, l] of hit) { l.sort((x, y) => x - y); const h: number[] = []; for (let q = 0; q < l.length; ) { let e = q; while (e + 1 < l.length && l[e + 1]! - l[q]! < 1.6) e++; h.push(Math.round((l[q]! + l[e]!) / 2)); q = e + 1; } layer.set(col, h); }
        // Schodek między sąsiednimi kolumnami domyka węzeł w jednej z nich: warstwa jest spójna po ścianach.
        for (const [col, hs] of layer) for (const h of hs) {
          put(col + h * step[ax]!, v, mat, 0, true);
          for (const s of [step[(ax + 1) % 3]!, step[(ax + 2) % 3]!]) for (const g of layer.get(col + s) ?? []) if (Math.abs(g - h) >= 1 && Math.abs(g - h) <= 2) for (let q = h; q !== g; ) { q += Math.sign(g - h); put(col + q * step[ax]!, v, mat, 0, true); }
        }
      }
      continue;
    }
    for (const q of components(p)) {
      const votes = new Map<number, number>(), pad = (r.pad ?? 0) / c;
      for (let ax = 0; ax < 3; ax++) {
        const hit = new Map<number, [number, number][]>();
        columns(q, ax, 3e-3, (col, at, s) => { let l = hit.get(col); if (!l) hit.set(col, (l = [])); l.push([at, s]); });
        for (const [col, l] of hit) { l.sort((x, y) => x[0] - y[0]); let w = 0; for (let e = 0; e + 1 < l.length; e++) { w += l[e]![1]; if (w !== 0) for (let g = Math.max(0, Math.ceil(l[e]![0])); g <= Math.min(dim[ax]! - 1, Math.floor(l[e + 1]![0])); g++) { const n = col + g * step[ax]!; votes.set(n, (votes.get(n) ?? 0) | (1 << ax)); } } }
      }
      let grain = 0;
      const l = [Infinity, Infinity, Infinity], h = [-Infinity, -Infinity, -Infinity];
      for (const e of q.idx) for (let a = 0; a < 3; a++) { l[a] = Math.min(l[a]!, q.pos[e * 3 + a]!); h[a] = Math.max(h[a]!, q.pos[e * 3 + a]!); }
      if (r.grain) { const s = h.map((v, a) => v - l[a]!); grain = s[1]! >= s[0]! && s[1]! >= s[2]! ? GRAIN.y : s[0]! >= s[2]! ? GRAIN.x : GRAIN.z; }
      for (let e = 0; e < q.idx.length; e += 3) { const [A, B, C] = [0, 1, 2].map((a) => q.idx[e + a]! * 3) as [number, number, number], x = q.pos; meshVolume += (x[A]! * (x[B + 1]! * x[C + 2]! - x[B + 2]! * x[C + 1]!) - x[A + 1]! * (x[B]! * x[C + 2]! - x[B + 2]! * x[C]!) + x[A + 2]! * (x[B]! * x[C + 1]! - x[B + 1]! * x[C]!)) / 6; }
      const inside = (n: number) => { const b = votes.get(n) ?? 0; return (b & 1) + ((b >> 1) & 1) + (b >> 2) >= 2; };
      const ds = distance(q, 0.5 + pad + 0.01);
      for (const [n, d] of ds) put(n, 0.5 + (inside(n) ? d : -d) + pad, mat, grain);
      for (const n of votes.keys()) if (!ds.has(n) && inside(n)) put(n, 1, mat, grain);
    }
  }
  for (const b of o.add ?? []) for (let k = 0; k < D; k++) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = [i, j, k].map((g, q) => g * c + org[q]!);
    if (x.every((v, q) => v >= b.min[q]! && v < b.max[q]!)) put(i + W * (j + H * k), 1.001, b.mat, 0);
  }
  report.crumbs = cleanup(out);
  for (let n = 0; n < out.mat.length; n++) if (out.dens[n]! >= 128) { const m = out.palette[out.mat[n]! - 1]!, u = used.get(m) ?? { nodes: 0, volume: 0 }; u.nodes++; used.set(m, u); }
  return { prefab: footless(trimPrefab(out)), report: { used, skipped, meshVolume, crumbs: report.crumbs } };
}
