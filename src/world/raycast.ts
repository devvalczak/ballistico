import type { SurfaceHit, Vec3, World } from "../core";
import { v3 } from "../core";
import type { DensityField } from "./field";
import { ISO, materialIdFromIndex } from "./field";

const MAX_THICKNESS = 10;
/** Gęstość, od której krok marszu zagęszczamy: blacha cieńsza niż krok ma na węźle ledwie ponad ISO, a próbka tuż obok niej kilkanaście procent poniżej. */
const NEAR = 0.25;
/** Podkroków na krok marszu przy zagęszczeniu (c/4 / 32 ≈ 0,2 mm przy komórce 2,5 cm). */
const FINE = 32;

/** Przecięcie promienia z AABB; zwraca [tEnter, tExit] albo null. */
function clipRay(o: Vec3, d: Vec3, lo: Vec3, hi: Vec3): [number, number] | null {
  let t0 = 0;
  let t1 = Infinity;
  for (const ax of ["x", "y", "z"] as const) {
    if (Math.abs(d[ax]) < 1e-12) {
      if (o[ax] < lo[ax] || o[ax] > hi[ax]) return null;
      continue;
    }
    let a = (lo[ax] - o[ax]) / d[ax];
    let b = (hi[ax] - o[ax]) / d[ax];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/**
 * `World` z rdzenia zaimplementowany na polu gęstości: marsz promienia z
 * interpolacją trójliniową, bisekcja do punktu wejścia i wyjścia (dokładność
 * poniżej komórki). Grubość = długość ciągłej warstwy jednego materiału wzdłuż promienia;
 * bryła złożona z kilku materiałów (ściana warstwowa) daje osobne trafienie na każdą warstwę.
 */
export class FieldWorld implements World {
  constructor(readonly field: DensityField) {}

  raycast(origin: Vec3, dir: Vec3, maxDist: number): SurfaceHit | null {
    const f = this.field;
    const c = f.cell;
    const lo = v3(-c, -c, -c);
    const hi = v3((f.nx + 1) * c, (f.ny + 1) * c, (f.nz + 1) * c);
    const clip = clipRay(origin, dir, lo, hi);
    if (!clip) return null;
    const tStart = clip[0];
    const tEnd = Math.min(clip[1], maxDist);
    if (tStart > tEnd) return null;

    const step = c / 4;
    const at = (t: number) => f.sample(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t);
    const bisect = (a: number, b: number): number => {
      for (let n = 0; n < 12; n++) {
        const m = (a + b) / 2;
        if (at(m) >= ISO === at(a) >= ISO) a = m;
        else b = m;
      }
      return (a + b) / 2;
    };

    // Zagęszczony marsz po odcinku [a, b], na którego brzegach (lub w pobliżu) gęstość jest bliska ISO: pierwszy podkrok o stanie `inside` albo -1.
    const fineScan = (a: number, b: number, inside: boolean): number => {
      const h = (b - a) / FINE;
      for (let n = 1; n <= FINE; n++) if (at(a + h * n) >= ISO === inside) return a + h * n;
      return -1;
    };

    // Start wewnątrz bryły oznacza, że pocisk właśnie wyszedł z sąsiedniej warstwy innego
    // materiału (po przebiciu pozycja jest tuż za granicą). To trafienie od t = 0.
    let entry = -1;
    let entryInterface = false;
    if (at(tStart) >= ISO) {
      entry = tStart;
      entryInterface = true;
    } else {
      let t = tStart;
      while (t < tEnd) {
        const tn = Math.min(t + step, tEnd);
        const vn = at(tn);
        if (vn >= ISO) {
          entry = bisect(t, tn);
          break;
        }
        // Blacha cieńsza niż krok: oba końce kroku poniżej ISO, ale gęstość blisko — szukamy drobniej.
        if (vn >= NEAR || at(t) >= NEAR) {
          const hit = fineScan(t, tn, true);
          if (hit >= 0) { entry = bisect(Math.max(t, hit - (tn - t) / FINE), hit); break; }
        }
        t = tn;
      }
    }
    if (entry < 0) return null;

    const matAt = (tm: number) =>
      f.materialAt(origin.x + dir.x * tm, origin.y + dir.y * tm, origin.z + dir.z * tm);
    // Materiał tej warstwy: punkt tuż za wejściem, w głąb bryły.
    const mat = matAt(entry + c * (entryInterface ? 0.25 : 0.5)) || matAt(entry);
    if (mat === 0) return null;

    // Koniec warstwy: wyjście z bryły do powietrza albo zmiana materiału (granica warstw).
    const matChanged = (tm: number) => {
      const m = matAt(tm);
      return m !== 0 && m !== mat;
    };
    const bisectMat = (a: number, b: number): number => {
      for (let n = 0; n < 12; n++) {
        const m = (a + b) / 2;
        if (matChanged(m)) b = m;
        else a = m;
      }
      return (a + b) / 2;
    };
    let exit = -1;
    let exitInterface = false;
    let tt = entry + step;
    const limit = Math.min(clip[1], entry + MAX_THICKNESS);
    while (tt < limit + step) {
      const tn = Math.min(tt, limit);
      if (at(tn) < ISO) {
        // Pierwszy podkrok poza bryłą (blacha cieńsza niż krok: wejście i wyjście mieszczą się w jednym kroku).
        const a = Math.max(entry, tn - step), out = fineScan(a, tn, false);
        exit = bisect(Math.max(a, out - (tn - a) / FINE), out >= 0 ? out : tn);
        break;
      }
      if (matChanged(tn)) {
        exit = bisectMat(Math.max(entry, tn - step), tn);
        exitInterface = true;
        break;
      }
      if (tn >= limit) break;
      tt += step;
    }
    const thickness = (exit < 0 ? limit : exit) - entry;

    const point = v3(origin.x + dir.x * entry, origin.y + dir.y * entry, origin.z + dir.z * entry);
    let nx = -dir.x;
    let ny = -dir.y;
    let nz = -dir.z;
    if (!entryInterface) {
      const g = f.gradient(point.x, point.y, point.z);
      const l = Math.hypot(g[0], g[1], g[2]);
      if (l >= 1e-9) {
        nx = -g[0] / l;
        ny = -g[1] / l;
        nz = -g[2] / l;
      }
      // Normalna ma być zwrócona ku strzelcowi.
      if (nx * dir.x + ny * dir.y + nz * dir.z > 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }

    return {
      point,
      normal: v3(nx, ny, nz),
      materialId: materialIdFromIndex(mat),
      distance: entry,
      thickness,
      ...(entryInterface ? { entryInterface } : {}),
      ...(exitInterface ? { exitInterface } : {}),
    };
  }
}
