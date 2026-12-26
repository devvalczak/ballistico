// Co zostaje w powietrzu po wybuchach: spójne wyspy materiału w polu, niepołączone z gruntem (po kruszeniu i odrywaniu jak w grze).
import { getWarhead, materialMap } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { ISO, materialIdFromIndex, ISO_D } from "../src/world/field";
import { CELL, HOUSE, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const target = process.argv[3] ?? "house"; // house | eu (ściana EU: pustak + tynk, stoisko 5)
import { ANCHOR_J } from "../src/world/structure";

const mats = materialMap();
const wh = getWarhead("pg7");
const f = buildRangeLab();
const { ix, iz } = HOUSE_ORIGIN();
const shots: Array<[number, number]> = (process.argv[2] ?? "60,1.3;60,1.3;50,1.0;70,1.5;60,1.2").split(";").map((s) => s.split(",").map(Number) as [number, number]);

const sliceRun = (b: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }, fn: (sb: typeof b) => void): void => {
  const dims = [b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, b.k1 - b.k0 + 1];
  const axis = dims[0]! >= dims[1]! && dims[0]! >= dims[2]! ? 0 : dims[1]! >= dims[2]! ? 1 : 2;
  const slices = Math.max(1, Math.min(dims[axis]!, Math.ceil((dims[0]! * dims[1]! * dims[2]!) / 5000)));
  for (let s = 0; s < slices; s++) {
    const lo = Math.floor((dims[axis]! * s) / slices), hi = Math.floor((dims[axis]! * (s + 1)) / slices) - 1;
    const sb = { ...b };
    if (axis === 0) { sb.i0 = b.i0 + lo; sb.i1 = b.i0 + hi; } else if (axis === 1) { sb.j0 = b.j0 + lo; sb.j1 = b.j0 + hi; } else { sb.k0 = b.k0 + lo; sb.k1 = b.k0 + hi; }
    fn(sb);
  }
};

const euX = 0.6 + 5 * 2.5;
const win = target === "eu" ? { i0: Math.round((euX - 1.5) / CELL), j0: 0, k0: Math.round(1.5 / CELL), i1: Math.min(f.nx - 2, Math.round((euX + 3.5) / CELL)), j1: 160, k1: Math.min(f.nz - 2, Math.round(7 / CELL)) } : { i0: Math.max(1, ix - 20), j0: 0, k0: Math.max(1, iz - 40), i1: Math.min(f.nx - 2, ix + HOUSE.w + 20), j1: Math.min(f.ny - 2, 160), k1: Math.min(f.nz - 2, iz + HOUSE.d + 20) };
const report = (label: string): void => {
  // Składowe (6-sąsiedztwo) wszystkich pełnych węzłów w oknie; „podparta” = dotyka gruntu (j ≤ ANCHOR_J) albo wychodzi poza okno.
  const { nx, ny } = f, nxy = nx * ny;
  const seen = new Uint8Array(f.dens.length);
  const sizes: number[] = [];
  let first: { size: number; at: string; mat: string } | null = null;
  for (let k = win.k0; k <= win.k1; k++) for (let j = win.j0; j <= win.j1; j++) for (let i = win.i0; i <= win.i1; i++) {
    const n = i + nx * (j + ny * k);
    if (seen[n] || f.dens[n]! < ISO_D) continue;
    const stack = [n]; seen[n] = 1;
    let size = 0, grounded = false, edge = false;
    let si = 0, sj = 0, sk = 0, mat = 0;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const ck = Math.floor(c / nxy), rem = c - ck * nxy, cj = Math.floor(rem / nx), ci = rem - cj * nx;
      si += ci; sj += cj; sk += ck; mat = f.material[c]!;
      if (cj <= ANCHOR_J) grounded = true;
      if (ci <= win.i0 || ci >= win.i1 || cj >= win.j1 || ck <= win.k0 || ck >= win.k1) edge = true;
      for (const [di, dj, dk] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const) {
        const ni = ci + di, nj = cj + dj, nk = ck + dk;
        if (!f.inRange(ni, nj, nk)) continue;
        const m = ni + nx * (nj + ny * nk);
        if (!seen[m] && f.dens[m]! >= ISO_D) { seen[m] = 1; stack.push(m); }
      }
    }
    if (!grounded && !edge) {
      sizes.push(size);
      if (!first || size > first.size) first = { size, at: `${((si / size) * CELL).toFixed(2)},${((sj / size) * CELL).toFixed(2)},${((sk / size) * CELL).toFixed(2)}`, mat: materialIdFromIndex(mat || 1) };
    }
  }
  sizes.sort((a, b) => a - b);
  const bin = (lo: number, hi: number) => sizes.filter((s) => s >= lo && s < hi).length;
  console.log(`${label}: wyspy w powietrzu: ${sizes.length} (1–9 węzłów: ${bin(1, 10)}, 10–39: ${bin(10, 40)}, 40–199: ${bin(40, 200)}, ≥200: ${bin(200, 1e9)}); największa ${first ? `${first.size} węzłów (${first.mat}) @ ${first.at}` : "-"}`);
};

report("przed");
shots.forEach(([dx, y], idx) => {
  const job = target === "eu" ? new BlastJob(f, mats, euX + dx * CELL, y, 3.5 - CELL, wh.blastEnergyJ) : new BlastJob(f, mats, (ix + dx) * CELL, y, iz * CELL - CELL, wh.blastEnergyJ);
  while (!job.done) job.step(Infinity);
  const b = job.result().removedBounds;
  if (!b) return;
  let around = b;
  sliceRun(b, (sb) => {
    const cr = crumbleThin(f, sb, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
    if (cr) around = { i0: Math.min(around.i0, cr.bounds.i0), j0: Math.min(around.j0, cr.bounds.j0), k0: Math.min(around.k0, cr.bounds.k0), i1: Math.max(around.i1, cr.bounds.i1), j1: Math.max(around.j1, cr.bounds.j1), k1: Math.max(around.k1, cr.bounds.k1) };
  });
  sliceRun(around, (sb) => { detachFloating(f, sb, mats); });
  report(`po strzale ${idx + 1}`);
});
