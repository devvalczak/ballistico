import { plateBeta, reflectedPressurePa, airOverpressurePa, airPositiveDurationS, dynamicLoadFactor, plateFailurePa, plateNaturalOmega } from "../core/blast";
import type { Material } from "../core";
import { shatterPlate } from "./damage";
import { extreme } from "../core/extremes";
import { ISO, materialIdFromIndex, type Bounds, type DensityField } from "./field";

export interface PlateHit {
  center: { x: number; y: number; z: number };
  /** Ciśnienie na tafli (Pa), z odbiciem i osłonięciem. */
  pressurePa: number;
  /** Ciśnienie, przy którym tafla pęka (Pa). */
  failPa: number;
  /** Współczynnik obciążenia dynamicznego (ten sam wzór co dla paneli ścian, `dynamicLoadFactor`): krótka fala małej głowicy obciąża szybę słabiej niż statyczne ciśnienie. */
  dlf: number;
  spanM: number;
  areaM2: number;
  /** Odległość od środka wybuchu (m) i czas dojścia fali (s). */
  distance: number;
  /** Zastosowanie zniszczeń (po dojściu fali): pęknięcia w polu, zwraca obszar do przemeshowania. */
  apply: () => Bounds | null;
}

const MAX_PLATE_NODES = 40000;
const SEED_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [[0, 0, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];

/**
 * Fala uderzeniowa w powietrzu a cienkie szyby: dla każdej tafli (spójny płat materiału `shatter`, znaleziony zalewaniem od punktów
 * startowych `seeds`) liczymy nadciśnienie na jej środku (wzór Kinneya–Grahama, odbicie ×2, osłonięcie `transmission` 0..1: ściany i ciała
 * na drodze) i porównujemy z ciśnieniem pękania płyty o jej rozpiętości i rzeczywistej grubości (`plateFailurePa`). Pęknięta tafla
 * dostaje pęknięcia o energii p·A·(b/100) skalowanej do kwadratu przekroczenia progu, więc daleko pęka lekko, blisko rozsypuje się.
 * Obciążenie jest dynamiczne jak dla paneli ścian (`airload.ts`): ciśnienie ekwiwalentne = p·DLF, gdzie DLF zależy od pulsacji własnej
 * tafli i czasu trwania fazy dodatniej fali; mała głowica (ok. 1 ms) łamie szybę dużo bliżej niż wynika z samego progu statycznego.
 */
export function airBlastPlates(
  f: DensityField,
  materials: Map<string, Material>,
  center: { x: number; y: number; z: number },
  blastEnergyJ: number,
  seeds: ReadonlyArray<{ x: number; y: number; z: number }>,
  route: (to: { x: number; y: number; z: number }) => number | { t: number; length: number },
): PlateHit[] {
  const c = f.cell;
  const seen = new Set<number>();
  const out: PlateHit[] = [];
  const isPlate = (n: number): boolean => {
    if (f.density[n]! < 0.4) return false; // pęknięte szkło (0,46) nadal należy do tafli
    const mi = f.material[n]!;
    return mi > 0 && materials.get(materialIdFromIndex(mi))?.fracture === "shatter";
  };
  for (const s of seeds) {
    // Punkt startowy pochodzi z siatki (wierzchołek leży na powierzchni tafli, ±pół komórki od węzła), więc szukamy węzła szkła
    // w jego sąsiedztwie (sam węzeł i sześciu sąsiadów).
    let i0 = Math.round(s.x / c), j0 = Math.round(s.y / c), k0 = Math.round(s.z / c);
    let found = false;
    for (const [di, dj, dk] of SEED_OFFSETS) {
      const a = i0 + di, b = j0 + dj, k = k0 + dk;
      if (f.inRange(a, b, k) && isPlate(f.idx(a, b, k))) { i0 = a; j0 = b; k0 = k; found = true; break; }
    }
    if (!found) continue;
    const start = f.idx(i0, j0, k0);
    if (seen.has(start)) continue;
    // Zalewanie 6-sąsiedztwem po węzłach szkła.
    const stack = [i0, j0, k0];
    seen.add(start);
    let nNodes = 0, sx = 0, sy = 0, sz = 0, fillSum = 0, intact = 0;
    let lo = [i0, j0, k0], hi = [i0, j0, k0];
    while (stack.length > 0 && nNodes < MAX_PLATE_NODES) {
      const k = stack.pop()!, j = stack.pop()!, i = stack.pop()!;
      nNodes++;
      const fill = f.nodeFill(i, j, k);
      fillSum += fill;
      if (fill > 0) intact++;
      sx += i; sy += j; sz += k;
      if (i < lo[0]!) lo[0] = i; if (j < lo[1]!) lo[1] = j; if (k < lo[2]!) lo[2] = k;
      if (i > hi[0]!) hi[0] = i; if (j > hi[1]!) hi[1] = j; if (k > hi[2]!) hi[2] = k;
      for (let a = 0; a < 6; a++) {
        const ni = i + (a === 0 ? 1 : a === 1 ? -1 : 0), nj = j + (a === 2 ? 1 : a === 3 ? -1 : 0), nk = k + (a === 4 ? 1 : a === 5 ? -1 : 0);
        if (!f.inRange(ni, nj, nk)) continue;
        const n = f.idx(ni, nj, nk);
        if (seen.has(n) || !isPlate(n)) continue;
        seen.add(n);
        stack.push(ni, nj, nk);
      }
    }
    if (nNodes < 8) continue;
    const dims = [hi[0]! - lo[0]! + 1, hi[1]! - lo[1]! + 1, hi[2]! - lo[2]! + 1].map((d) => d * c);
    const order = [0, 1, 2].sort((a, b) => dims[a]! - dims[b]!);
    const tAxis = order[0]!, thick = dims[tAxis]!, span = dims[order[1]!]!;
    const area = (nNodes * c ** 3) / thick;
    // Tafla, której wszystkie węzły już pękły (gęstość 0,46 < ISO), jest rozbita: nie pęka drugi raz. Wcześniej jej grubość wychodziła 0,
    // próg 0 Pa i DLF = NaN (0/0 w pulsacji płyty), więc „pękała” od każdej fali (D7, log 2026-12-22 11:17).
    if (intact === 0) continue;
    // Rzeczywista grubość z ułamków wypełnienia nietkniętych węzłów (szyba 4 mm w komórce 2,5 cm); pęknięte węzły zmniejszają nośność
    // przez rozpiętość i obszar, a nie przez uśrednienie grubości z zerami.
    const realThick = (fillSum / intact) * thick;
    const cx = (sx / nNodes) * c, cy = (sy / nNodes) * c, cz = (sz / nNodes) * c;
    const mat = materials.get(materialIdFromIndex(f.material[start]!));
    if (!mat) continue;
    const dist = Math.hypot(cx - center.x, cy - center.y, cz - center.z);
    // Cel drogi fali: punkt tuż przed licem tafli od strony wybuchu (sama szyba nie osłania samej siebie).
    const toBlast = [center.x - cx, center.y - cy, center.z - cz];
    const face = toBlast[tAxis]! >= 0 ? 1 : -1;
    const aim = { x: cx, y: cy, z: cz };
    if (tAxis === 0) aim.x += face * (thick * 0.5 + 1.5 * c); else if (tAxis === 1) aim.y += face * (thick * 0.5 + 1.5 * c); else aim.z += face * (thick * 0.5 + 1.5 * c);
    const rt = route(aim);
    const t = typeof rt === "number" ? rt : rt.t;
    const pathLen = typeof rt === "number" ? dist : Math.max(dist, rt.length);
    if (t <= 0.02) continue;
    const flexPa = (mat.flexMPa ?? 40) * 1e6;
    const failPa = plateFailurePa(flexPa, realThick, span, plateBeta(dims[order[2]!]!, span));
    // Fala dociera do tafli z kierunku wybuchu; odbicie ×2 tylko dla składowej prostopadłej do tafli.
    const nrm = [0, 0, 0];
    nrm[tAxis] = 1;
    const to = [cx - center.x, cy - center.y, cz - center.z];
    const cosInc = Math.abs((to[0]! * nrm[0]! + to[1]! * nrm[1]! + to[2]! * nrm[2]!) / Math.max(dist, 1e-6));
    const p = reflectedPressurePa(airOverpressurePa(blastEnergyJ, pathLen) * t, cosInc);
    const longSide = dims[order[2]!]!;
    const omega = plateNaturalOmega((mat.joint?.youngGPa ?? 70) * 1e9, mat.densityKgM3, realThick, longSide, span);
    const dlf = dynamicLoadFactor(omega, airPositiveDurationS(blastEnergyJ, Math.max(pathLen, 0.5)));
    if (extreme("fala na szybę: DLF", dlf, 0, 2, () => ({ realThickMm: +(realThick * 1000).toFixed(2), spanM: +span.toFixed(2), omega, intact, nNodes }))) continue;
    const eq = p * dlf;
    if (eq < failPa) continue;
    const over = eq / failPa;
    const energy = p * area * (span / 100) * over * over;
    const sign = (to[tAxis]! >= 0 ? 1 : -1);
    const inward = { x: nrm[0]! * sign, y: nrm[1]! * sign, z: nrm[2]! * sign };
    const origin = { x: cx - inward.x * thick * 0.5, y: cy - inward.y * thick * 0.5, z: cz - inward.z * thick * 0.5 };
    out.push({
      center: { x: cx, y: cy, z: cz }, pressurePa: p, failPa, dlf, spanM: span, areaM2: area, distance: dist,
      apply: () => shatterPlate(f, origin, inward, thick, energy, mat, Math.floor(cx * 1000 + cy * 31 + cz * 7)),
    });
  }
  return out;
}

void ISO;
