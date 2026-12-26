import type { Material } from "../core";
import { sectionStress, grainFactor, ductileRupture, DEFAULT_ULTIMATE_RATIO, type SectionFailure } from "../core/section";
import { DensityField, ISO, materialIdFromIndex, type Bounds, ISO_D, D_ONE } from "./field";
import { ANCHOR_J, scanSections, scanSectionsGen } from "./structure";

export { ANCHOR_J };
/** Po tylu odwiedzonych punktach bryłę uznajemy za podpartą (ogromne bryły, np. teren, nie odpadają). */
const MAX_SEARCH = 600_000;
/** Odcięte kawałki mniejsze niż tyle punktów (~0,6 l) rozsypują się w pył zamiast spadać jako ciało. */
export const MIN_FRAGMENT_POINTS = 40;
/** Górny limit próbek kolizji (2026-12-22: 128 → 512). Przy 128 ściana 2 × 2,5 m miała próbkę co ok. 29 cm: leżąc na gruzie, opierała się na 1–3 punktach i kołysała bez końca. 512: co ok. 14 cm, +10 ms przy tworzeniu dużego ciała. */
const MAX_SAMPLES = 512;
/**
 * Duże ciało (LOG-T1): liczba próbek z pola powierzchni, tak żeby odstęp nie przekraczał `SAMPLE_SPACING_M`. Teren i inne ciała sprawdzamy tylko w próbkach,
 * więc element cieńszy niż odstęp mieści się między nimi: płyta 5 × 4 m z 512 próbkami (odstęp ok. 29 cm) spadła na ścianę 12,5 cm i ściana przeszła
 * przez całe 20 cm płyty (dach przenikający przez ścianę w grze). Odstęp 10 cm to mniej niż najcieńsza ściana z cegły na sztorc (12 cm).
 */
export const SAMPLE_SPACING_M = 0.1;
export const MAX_SAMPLES_BIG = 4096;
/** Liczba próbek ciała o `n` punktach powierzchni (komórka `c`): pole ≈ n·c², odstęp ≤ `SAMPLE_SPACING_M`, od 512 do 4096. */
export const sampleBudget = (n: number, c: number): number => Math.max(MAX_SAMPLES, Math.min(MAX_SAMPLES_BIG, Math.ceil((n * c * c) / (SAMPLE_SPACING_M * SAMPLE_SPACING_M))));
/** Próbki kolizji pokrywają powierzchnię z rozstawem do tylu komórek (mała cegła ma ich wtedy kilkadziesiąt, a nie ponad sto). */
export const SAMPLE_COVER_CELLS = 2;
/** Powyżej tylu punktów powierzchni najpierw równomiernie przerzedzamy, żeby wybór najdalszych punktów był tani. */
const MAX_SAMPLE_POOL = 6000;

/**
 * Wybiera punkty kolizji metodą najdalszych punktów: zaczyna od najdalszego od środka masy (róg, krawędź), potem
 * zawsze bierze punkt najbardziej oddalony od już wybranych. Rogi i krawędzie dużego bloku nigdy nie wypadają
 * z zestawu (co n-ty punkt w kolejności skanowania pomijał całe krawędzie, więc blok wnikał w teren między próbkami).
 * Wejście: x,y,z względem środka masy.
 */
export function pickSamples(surface: number[], max = MAX_SAMPLES, cover = 0): Float32Array {
  let pts = surface;
  let n = pts.length / 3;
  if (n <= max && cover <= 0) return Float32Array.from(pts);
  if (n <= 8) return Float32Array.from(pts);
  const pool = Math.max(MAX_SAMPLE_POOL, 4 * max); // pula wielokrotnie większa niż liczba próbek, inaczej przerzedzenie co n-ty punkt wyznacza rozstaw
  if (n > pool) {
    const stride = Math.ceil(n / pool);
    const thin: number[] = [];
    for (let s = 0; s < n; s += stride) thin.push(pts[s * 3]!, pts[s * 3 + 1]!, pts[s * 3 + 2]!);
    pts = thin;
    n = pts.length / 3;
  }
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) dist[i] = pts[i * 3]! ** 2 + pts[i * 3 + 1]! ** 2 + pts[i * 3 + 2]! ** 2; // odległość od środka masy
  max = Math.min(max, n);
  const out = new Float32Array(max * 3);
  const cover2 = cover * cover;
  let used = max;
  // Ziarno: najdalszy punkt z każdego oktantu (narożniki bryły). Sam wybór najdalszych punktów potrafi pominąć narożnik,
  // który leży blisko innego (np. dolny obok górnego), a bryła spada właśnie na narożnik.
  const seed: number[] = [];
  const far = new Float64Array(8).fill(-1);
  const farIdx = new Int32Array(8).fill(-1);
  for (let i = 0; i < n; i++) {
    const o = (pts[i * 3]! >= 0 ? 1 : 0) | (pts[i * 3 + 1]! >= 0 ? 2 : 0) | (pts[i * 3 + 2]! >= 0 ? 4 : 0);
    if (dist[i]! > far[o]!) { far[o] = dist[i]!; farIdx[o] = i; }
  }
  for (let o = 0; o < 8; o++) if (farIdx[o]! >= 0) seed.push(farIdx[o]!);
  // Przyspieszenie (wynik identyczny co do bitu z prostą wersją O(max·n), tests/picksamples.test.ts): punkty w kubełkach przestrzennych (ok. 32 na
  // kubełek). Kubełek, którego pudełko leży od nowej próbki dalej niż jego największa odległość, nie może się zmienić i jest pomijany; najdalszy punkt
  // to maksimum z maksimów kubełków (remis: najmniejszy indeks, jak w przeglądzie po kolei). pickSamples to większość kosztu podziału ciała
  // i przebudowy po kruszeniu (do 25 ms w klatce).
  const P = Float64Array.from(pts);
  let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity;
  for (let i = 0, q = 0; i < n; i++, q += 3) {
    lx = Math.min(lx, P[q]!); ly = Math.min(ly, P[q + 1]!); lz = Math.min(lz, P[q + 2]!);
    hx = Math.max(hx, P[q]!); hy = Math.max(hy, P[q + 1]!); hz = Math.max(hz, P[q + 2]!);
  }
  const vol = Math.max((hx - lx) * (hy - ly) * (hz - lz), 1e-12);
  // Płaska bryła (płyta, deska) ma objętość pudełka bliską zeru: kubełek nie mniejszy niż 1/48 największego wymiaru (siatka ≤ 49³).
  const h = Math.max(Math.cbrt((vol * 32) / n), Math.max(hx - lx, hy - ly, hz - lz) / 48, 1e-6);
  const gx = Math.max(1, Math.ceil((hx - lx) / h + 1e-9)), gy = Math.max(1, Math.ceil((hy - ly) / h + 1e-9)), gz = Math.max(1, Math.ceil((hz - lz) / h + 1e-9));
  const cellOf = new Int32Array(n);
  const counts = new Int32Array(gx * gy * gz);
  for (let i = 0, q = 0; i < n; i++, q += 3) {
    const cx = Math.min(gx - 1, Math.floor((P[q]! - lx) / h)), cy = Math.min(gy - 1, Math.floor((P[q + 1]! - ly) / h)), cz = Math.min(gz - 1, Math.floor((P[q + 2]! - lz) / h));
    const c = cx + gx * (cy + gy * cz);
    cellOf[i] = c; counts[c]!++;
  }
  // Niepuste kubełki: indeksy punktów rosnąco, pudełko z punktów, maksimum odległości i jego (najmniejszy) indeks.
  const map = new Int32Array(gx * gy * gz).fill(-1);
  let nb = 0;
  for (let c = 0; c < counts.length; c++) if (counts[c]! > 0) map[c] = nb++;
  const start = new Int32Array(nb + 1);
  for (let c = 0; c < counts.length; c++) if (map[c]! >= 0) start[map[c]! + 1] = counts[c]!;
  for (let b = 0; b < nb; b++) start[b + 1]! += start[b]!;
  const fill = start.slice(0, nb);
  const members = new Int32Array(n);
  for (let i = 0; i < n; i++) { const b = map[cellOf[i]!]!; members[fill[b]!++] = i; }
  const bmin = new Float64Array(nb * 3).fill(Infinity), bmax = new Float64Array(nb * 3).fill(-Infinity);
  const bMaxD = new Float64Array(nb).fill(-1), bMaxI = new Int32Array(nb).fill(0x7fffffff);
  for (let b = 0; b < nb; b++) for (let t = start[b]!; t < start[b + 1]!; t++) {
    const i = members[t]!, q = i * 3;
    for (let a = 0; a < 3; a++) { bmin[b * 3 + a] = Math.min(bmin[b * 3 + a]!, P[q + a]!); bmax[b * 3 + a] = Math.max(bmax[b * 3 + a]!, P[q + a]!); }
    if (dist[i]! > bMaxD[b]! || (dist[i] === bMaxD[b] && i < bMaxI[b]!)) { bMaxD[b] = dist[i]!; bMaxI[b] = i; }
  }
  const argmax = (): number => {
    let bd = -1, bi = 0x7fffffff;
    for (let b = 0; b < nb; b++) { const d = bMaxD[b]!; if (d > bd || (d === bd && bMaxI[b]! < bi)) { bd = d; bi = bMaxI[b]!; } }
    return bi;
  };
  for (let m = 0; m < max; m++) {
    let best = 0;
    if (m < seed.length) best = seed[m]!;
    else {
      best = argmax();
      // Powierzchnia jest pokryta: każdy punkt leży bliżej niż `cover` od któregoś z wybranych, więcej próbek nic nie wnosi.
      if (dist[best]! < cover2) { used = m; break; }
    }
    const x = P[best * 3]!, y = P[best * 3 + 1]!, z = P[best * 3 + 2]!;
    out[m * 3] = x; out[m * 3 + 1] = y; out[m * 3 + 2] = z;
    for (let b = 0; b < nb; b++) {
      const o = b * 3;
      const ex = Math.max(bmin[o]! - x, 0, x - bmax[o]!), ey = Math.max(bmin[o + 1]! - y, 0, y - bmax[o + 1]!), ez = Math.max(bmin[o + 2]! - z, 0, z - bmax[o + 2]!);
      if (ex * ex + ey * ey + ez * ez >= bMaxD[b]!) continue; // żaden punkt kubełka nie jest bliżej nowej próbki niż dotychczasowej
      let md = -1, mi = 0x7fffffff;
      for (let t = start[b]!; t < start[b + 1]!; t++) {
        const i = members[t]!, q = i * 3;
        const d = (P[q]! - x) ** 2 + (P[q + 1]! - y) ** 2 + (P[q + 2]! - z) ** 2;
        if (d < dist[i]!) dist[i] = d;
        const di = dist[i]!;
        if (di > md || (di === md && i < mi)) { md = di; mi = i; }
      }
      bMaxD[b] = md; bMaxI[b] = mi;
    }
  }
  return used === max ? out : out.slice(0, used * 3);
}

/**
 * Punkt jest „wytrzymały” (może przenosić obciążenie), gdy w kostce 5×5×5 wokół niego jest co najmniej tyle punktów bryły:
 * pręt 2×2 komórki (20) i cieńsze mostki nie, pręt 3×3 (45) i litą bryłę tak. Kawałek wiszący na samych słabych
 * punktach jest oderwany: mostek przecina się w połowie, a kawałek spada.
 */
export const STRONG_SOLID_COUNT = 36;

/** Stany węzłów `findFloating` (0–4), po dwa w bajcie: na mapie miasta 109 zamiast 218 MB. */
interface Scratch {
  st: Uint8Array;
}
const scratch = new WeakMap<DensityField, Scratch>();

function scratchFor(f: DensityField): Scratch {
  let sc = scratch.get(f);
  if (!sc) {
    sc = { st: new Uint8Array((f.nx * f.ny * f.nz + 1) >> 1) };
    scratch.set(f, sc);
  }
  return sc;
}

/** Alokuje bufor roboczy z góry (68 MB na scenie poligonu), żeby pierwszy strzał nie powodował zacięcia. */
export function warmDetach(f: DensityField): void {
  scratchFor(f);
}
// Sześciu sąsiadów; kolejność ma znaczenie: ostatni (−y) jest przeszukiwany pierwszy (stos LIFO).
const DI = [1, -1, 0, 0, 0, 0];
const DJ = [0, 0, 0, 0, 1, -1];
const DK = [0, 0, 1, -1, 0, 0];

/** Liczy punkty bryły w kostce 5×5×5 wokół (i,j,k), przerywając po osiągnięciu `limit`. */
export function solidCount5(f: DensityField, i: number, j: number, k: number, limit: number): number {
  const { nx, ny, nz, dens: density } = f;
  const i0 = Math.max(0, i - 2), i1 = Math.min(nx - 1, i + 2);
  const j0 = Math.max(0, j - 2), j1 = Math.min(ny - 1, j + 2);
  const k0 = Math.max(0, k - 2), k1 = Math.min(nz - 1, k + 2);
  // Punkty poza siatką są puste; ograniczona kostka czyta tablicę bezpośrednio (to najgorętsza pętla przeszukiwania dużych brył).
  let n = 0;
  for (let kk = k0; kk <= k1; kk++)
    for (let jj = j0; jj <= j1; jj++) {
      const row = nx * (jj + ny * kk);
      for (let ii = i0; ii <= i1; ii++) if (density[row + ii]! >= ISO_D && ++n >= limit) return n;
    }
  return n;
}

/**
 * Liczba punktów bryły w kostce 5×5×5 wokół każdego punktu okna [i0,i0+wx) × [j0,j0+wy) × [k0,k0+wz).
 * Punkty poza siatką liczą się jako puste. Wartości mieszczą się w bajcie (maks. 125).
 */
function boxCount5(f: DensityField, i0: number, j0: number, k0: number, wx: number, wy: number, wz: number): Uint8Array {
  const mx = wx + 4, my = wy + 4, mz = wz + 4;
  const mask = new Uint8Array(mx * my * mz);
  const dens = f.dens, nxf = f.nx, nyf = f.ny, nzf = f.nz;
  const iLo = Math.max(0, 2 - i0), iHi = Math.min(mx, nxf - i0 + 2); // zakres i, w którym punkt leży w siatce
  for (let k = 0; k < mz; k++) {
    const kk = k0 - 2 + k;
    if (kk < 0 || kk >= nzf) continue;
    for (let j = 0; j < my; j++) {
      const jj = j0 - 2 + j;
      if (jj < 0 || jj >= nyf) continue;
      const row = nxf * (jj + nyf * kk) + i0 - 2, mrow = mx * (j + my * k);
      for (let i = iLo; i < iHi; i++) if (dens[row + i]! >= ISO_D) mask[mrow + i] = 1;
    }
  }
  const ax = new Uint8Array(wx * my * mz);
  for (let k = 0; k < mz; k++)
    for (let j = 0; j < my; j++) {
      const row = mx * (j + my * k);
      const out = wx * (j + my * k);
      for (let i = 0; i < wx; i++) ax[out + i] = mask[row + i]! + mask[row + i + 1]! + mask[row + i + 2]! + mask[row + i + 3]! + mask[row + i + 4]!;
    }
  const ay = new Uint8Array(wx * wy * mz);
  for (let k = 0; k < mz; k++)
    for (let j = 0; j < wy; j++)
      for (let i = 0; i < wx; i++) {
        const o = i + wx * (j + my * k);
        ay[i + wx * (j + wy * k)] = ax[o]! + ax[o + wx]! + ax[o + 2 * wx]! + ax[o + 3 * wx]! + ax[o + 4 * wx]!;
      }
  const out = new Uint8Array(wx * wy * wz);
  const sz = wx * wy;
  for (let k = 0; k < wz; k++)
    for (let ji = 0; ji < sz; ji++) {
      const o = ji + sz * k;
      out[ji + sz * k] = ay[o]! + ay[o + sz]! + ay[o + 2 * sz]! + ay[o + 3 * sz]! + ay[o + 4 * sz]!;
    }
  return out;
}

/**
 * Szuka brył, które po zniszczeniu przestały być podparte. Podparcie to ścieżka do fundamentu (punkty przy dnie
 * świata) przez punkty wytrzymałe (`STRONG_SOLID_COUNT`), więc kawałek wiszący na cienkim strzępie jest oderwany.
 * Przeszukiwanie w głąb z preferencją ruchu w dół: podparta bryła znajduje fundament po kilkudziesięciu krokach,
 * tylko oderwana jest przeszukiwana w całości. Sprawdzane są punkty w sąsiedztwie `b`, ale składowe w całości.
 * Do oderwanego kawałka należą też cienkie punkty przy nim, które nie przylegają do żadnej innej wytrzymałej
 * bryły (mostek jest przecinany w połowie). Odizolowane drobiny (same słabe punkty) są osobnymi wynikami.
 * Zwraca listy płaskich indeksów punktów każdej oderwanej bryły.
 */
/**
 * Kryterium „wytrzymałego” punktu: liczba punktów bryły w kostce 5×5×5 ≥ `level`, a przy `erode` > 0 dodatkowo erozja zbioru
 * wytrzymałych o `erode` kroków (6-sąsiedztwo, tylko od strony pełnego, ale słabego materiału). Erozja pozwala wykrywać szersze przewężenia (także w cienkich płytach,
 * gdzie liczba w kostce nigdy nie przekracza 25 × grubość): szyjka węższa niż ok. 4 + 2·erode komórki znika ze zbioru.
 */
export function findFloating(f: DensityField, b: Bounds, maxSearch = MAX_SEARCH, strong = STRONG_SOLID_COUNT, islands = true): Int32Array[] {
  const { st } = scratchFor(f);
  const sg = (n: number): number => (st[n >>> 1]! >>> ((n & 1) << 2)) & 15;
  const ss = (n: number, v: number): void => { const h = (n & 1) << 2, q = n >>> 1; st[q] = (st[q]! & (240 >>> h)) | (v << h); };
  const wk = new Map<number, number>(); // pamięć podręczna wytrzymałości poza oknem (na jedno wywołanie; dawna tablica na całe pole kosztowała 136 MB)
  // Stany st: 0 nieodwiedzony, 1 w bieżącym przeszukiwaniu, 2 podparty, 3 oderwany (zebrany), 4 przypisany do kawałka.
  // wk: 0 nieznane, 1 wytrzymały, 2 słaby (pamięć podręczna, czyszczona na końcu).
  const touched: number[] = [];
  const { nx, ny, nz } = f;
  const nxy = nx * ny;
  const dens = f.dens;
  const i0 = Math.max(0, b.i0 - 2), j0 = Math.max(0, b.j0 - 2), k0 = Math.max(0, b.k0 - 2);
  const i1 = Math.min(nx - 1, b.i1 + 2), j1 = Math.min(ny - 1, b.j1 + 2), k1 = Math.min(nz - 1, b.k1 + 2);
  // Tablica liczb punktów bryły w kostce 5×5×5 dla całego okna (filtr separowalny: 3 przebiegi po jednej osi),
  // żeby test wytrzymałości kosztował O(1) na punkt okna zamiast kilkudziesięciu odczytów.
  const wx = i1 - i0 + 1, wy = j1 - j0 + 1, wz = k1 - k0 + 1;
  const tbl = boxCount5(f, i0, j0, k0, wx, wy, wz);
  const isStrong = (i: number, j: number, k: number, n: number): boolean => {
    if (i >= i0 && i <= i1 && j >= j0 && j <= j1 && k >= k0 && k <= k1) {
      const o = i - i0 + wx * (j - j0 + wy * (k - k0));
      return dens[n]! >= ISO_D && tbl[o]! >= strong;
    }
    let w = wk.get(n) ?? 0;
    if (w === 0) {
      w = dens[n]! >= ISO_D && solidCount5(f, i, j, k, strong) >= strong ? 1 : 2;
      wk.set(n, w);
    }
    return w === 1;
  };
  const comps: number[][] = [];

  // Przejście 1: składowe punktów wytrzymałych. Od dołu do góry: najniższe punkty znajdują fundament najszybciej,
  // wyższe trafiają na oznaczone ścieżki.
  for (let j = j0; j <= j1; j++)
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const n = i + nx * (j + ny * k);
        if (dens[n]! < ISO_D || sg(n) !== 0 || !isStrong(i, j, k, n)) continue;
        // Szybka ścieżka: wytrzymały punkt przylegający do podpartego jest podparty (bez przeszukiwania).
        let adj = false;
        for (let d = 0; d < 6; d++) {
          const ni = i + DI[d]!, nj = j + DJ[d]!, nk = k + DK[d]!;
          if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz) continue;
          if (sg(ni + nx * (nj + ny * nk)) === 2) {
            adj = true;
            break;
          }
        }
        if (adj) {
          ss(n, 2);
          touched.push(n);
          continue;
        }
        const visited: number[] = [n];
        const stack: number[] = [n];
        ss(n, 1);
        touched.push(n);
        let anchored = false;
        search: while (stack.length > 0) {
          const c = stack.pop()!;
          const ck = Math.floor(c / nxy);
          const rem = c - ck * nxy;
          const cj = Math.floor(rem / nx);
          const ci = rem - cj * nx;
          if (cj <= ANCHOR_J || visited.length > maxSearch) {
            anchored = true;
            break;
          }
          for (let d = 0; d < 6; d++) {
            const ni = ci + DI[d]!, nj = cj + DJ[d]!, nk = ck + DK[d]!;
            if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz) continue;
            const m = ni + nx * (nj + ny * nk);
            if (dens[m]! < ISO_D) continue;
            const s = sg(m);
            if (s === 2) {
              anchored = true;
              break search;
            }
            if (s !== 0) continue; // mostek słaby też przewodzi łączność: o jego nośności rozstrzyga analiza przekrojów (`detachOverloaded`), nie próg liczby węzłów
            ss(m, 1);
            touched.push(m);
            visited.push(m);
            stack.push(m);
          }
        }
        const code = anchored ? 2 : 3;
        for (const v of visited) ss(v, code);
        if (!anchored) comps.push(visited);
      }

  // Rozszerzenie oderwanych kawałków o cienkie punkty przy nich (do 2 kroków), o ile nie przylegają do innej
  // wytrzymałej bryły: mostek zostaje przecięty w połowie.
  for (const comp of comps) {
    // Kopia: iterujemy po froncie, a nowe punkty dopisujemy do `comp` (to nie może być ta sama tablica).
    let frontier = comp.slice();
    for (let hop = 0; hop < 2 && frontier.length > 0; hop++) {
      const next: number[] = [];
      for (const c of frontier) {
        const ck = Math.floor(c / nxy);
        const rem = c - ck * nxy;
        const cj = Math.floor(rem / nx);
        const ci = rem - cj * nx;
        for (let d = 0; d < 6; d++) {
          const ni = ci + DI[d]!, nj = cj + DJ[d]!, nk = ck + DK[d]!;
          if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz) continue;
          const m = ni + nx * (nj + ny * nk);
          if (dens[m]! < ISO_D || sg(m) !== 0 || isStrong(ni, nj, nk, m)) continue;
          // Przylega do wytrzymałego punktu spoza tego kawałka (podparty teren lub inny kawałek)? Wtedy zostaje tam.
          let other = false;
          for (let e = 0; e < 6; e++) {
            const qi = ni + DI[e]!, qj = nj + DJ[e]!, qk = nk + DK[e]!;
            if (qi < 0 || qj < 0 || qk < 0 || qi >= nx || qj >= ny || qk >= nz) continue;
            const q = qi + nx * (qj + ny * qk);
            if (dens[q]! >= ISO_D && sg(q) !== 3 && sg(q) !== 4 && isStrong(qi, qj, qk, q)) {
              other = true;
              break;
            }
          }
          if (other) continue;
          ss(m, 4);
          touched.push(m);
          comp.push(m);
          next.push(m);
        }
      }
      frontier = next;
    }
  }

  // Przejście 2: odizolowane drobiny samych słabych punktów (nie dotykają żadnego punktu wytrzymałego ani fundamentu).
  // Tylko na poziomie podstawowym: na wyższych progach prawie wszystko jest „słabe” i przeszukiwanie całych ścian byłoby kosztowne.
  if (islands)
  for (let j = j0; j <= j1; j++)
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const n = i + nx * (j + ny * k);
        if (dens[n]! < ISO_D || sg(n) !== 0 || isStrong(i, j, k, n)) continue;
        let touchesStrong = false;
        for (let d = 0; d < 6 && !touchesStrong; d++) {
          const ni = i + DI[d]!, nj = j + DJ[d]!, nk = k + DK[d]!;
          if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz) continue;
          const m = ni + nx * (nj + ny * nk);
          if (dens[m]! >= ISO_D && (sg(m) === 2 || sg(m) === 3 || sg(m) === 4 || isStrong(ni, nj, nk, m))) touchesStrong = true;
        }
        if (touchesStrong) {
          ss(n, 2);
          touched.push(n);
          continue;
        }
        const visited: number[] = [n];
        const stack: number[] = [n];
        ss(n, 1);
        touched.push(n);
        let attached = false;
        search2: while (stack.length > 0) {
          const c = stack.pop()!;
          const ck = Math.floor(c / nxy);
          const rem = c - ck * nxy;
          const cj = Math.floor(rem / nx);
          const ci = rem - cj * nx;
          if (cj <= ANCHOR_J || visited.length > maxSearch) {
            attached = true;
            break;
          }
          for (let d = 0; d < 6; d++) {
            const ni = ci + DI[d]!, nj = cj + DJ[d]!, nk = ck + DK[d]!;
            if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz) continue;
            const m = ni + nx * (nj + ny * nk);
            if (dens[m]! < ISO_D) continue;
            const s = sg(m);
            if (s === 2 || s === 3 || s === 4 || isStrong(ni, nj, nk, m)) {
              attached = true; // dotyka wytrzymałej bryły albo kawałka: to nie drobina
              break search2;
            }
            if (s !== 0) continue;
            ss(m, 1);
            touched.push(m);
            visited.push(m);
            stack.push(m);
          }
        }
        for (const v of visited) ss(v, attached ? 2 : 3);
        if (!attached) comps.push(visited);
      }

  for (const t of touched) ss(t, 0);
  return comps.map((c) => Int32Array.from(c));
}

/** Oderwany kawałek jako osobne pole gęstości wraz z parametrami bryły sztywnej. */
export interface Fragment {
  /** Pole kawałka (ta sama komórka co świat); współrzędne lokalne = świat − origin. */
  field: DensityField;
  /** Położenie początku pola w świecie (m). */
  origin: { x: number; y: number; z: number };
  /** Środek masy w układzie pola (m). */
  comLocal: { x: number; y: number; z: number };
  mass: number;
  /** Główne momenty bezwładności względem osi siatki przez środek masy. */
  inertia: { x: number; y: number; z: number };
  /** Punkty powierzchni względem środka masy (x,y,z kolejno) do kolizji ze światem. */
  samples: Float32Array;
  /** Najczęstszy materiał (zapasowy przy wtapianiu). */
  materialIdx: number;
  /** Indeksy materiałów w polu kawałka przy jego tworzeniu (pole potem tylko traci materiał, więc to nadzbiór). */
  materials?: number[];
  points: number;
}

export type DetachResult =
  | { kind: "fragment"; fragment: Fragment; bounds: Bounds; /** Gdy kawałek wciąż trzyma się reszty wąskim przekrojem: parametry zawiasu. */ neck?: Neck; /** Przekrój, który nie wytrzymał (kawałek odpadł od razu): do diagnostyki. */ failed?: Neck }
  | { kind: "dust"; center: { x: number; y: number; z: number }; materialIdx: number; points: number; bounds: Bounds };

/**
 * Znajduje oderwane bryły w okolicy `b`, wycina je ze świata i zwraca jako kawałki (albo pył).
 * `bounds` w wyniku to obszar świata do ponownego zmeshowania.
 */
export function detachFloating(f: DensityField, b: Bounds, materials: Map<string, Material>, why = "brak połączenia z gruntem"): DetachResult[] {
  const results: DetachResult[] = [];
  // Kawałki bez wytrzymałego połączenia z fundamentem odpadają zawsze.
  for (const idxs of findFloating(f, b)) results.push(extract(f, idxs, materials, `${why} (findFloating)`));
  return results;
}

/**
 * Kawałki trzymane tylko wąskim, osłabionym przekrojem. Gdy naprężenie od ciężaru przekracza wytrzymałość (`ratio` > 1),
 * odpadają od razu; w przeciwnym razie zostają jako kawałki z zawiasem (`neck`): ruchome ciała przytrzymane w przekroju,
 * które uginają się, bujają i pękają dopiero pod obciążeniem (patrz `FragmentSystem.addHinged`). Droższe niż
 * `detachFloating`, więc gra wywołuje to z opóźnieniem po strzale.
 */
/**
 * Materiał ciągliwy (stal) przeciążony zginaniem nie pęka od razu: tworzy się przegub plastyczny (M = M_p = 1,5·M_y), kawałek zwisa na zawiasie
 * i wygina się trwale (`FragmentSystem.updateJoint`). Odpada od razu tylko wtedy, gdy zawiodło coś innego niż zginanie/rozciąganie
 * (zgniatanie, wyboczenie, poślizg) albo rozciąganie osiowe przekracza wytrzymałość doraźną.
 */
export function ductileHolds(neck: Neck, materials: Map<string, Material>): boolean {
  const m = materials.get(materialIdFromIndex(neck.materialIdx));
  const ld = neck.load;
  if (!m || m.fracture !== "ductile" || m.joint?.mode !== "ductile" || !ld) return false;
  if (ld.mode !== undefined && ld.mode !== "tension") return false;
  const fy = ld.strength;
  const uts = (m.joint.ultimateMPa ? m.joint.ultimateMPa * 1e6 : fy * DEFAULT_ULTIMATE_RATIO);
  if (ductileRupture(neck.area, ld.axial, uts) >= 1) return false;
  return true; // zawias niesie kawałek, dopóki płynie plastycznie; zwolni go dopiero kąt `maxBendRad` albo zerwanie (`updateJoint`)
}

/** Zasięg analizy poza oknem zniszczeń (bloki 5 cm = 4 m): dalej konstrukcję uznajemy za podpartą (koszt analizy rośnie z rozmiarem budynku). */
export const OVERLOAD_REACH_BLOCKS = 80;
/** Analiza przeciążeń w plastrach (generator): wołający wykonuje `next()` w budżecie klatki; wynik to wartość zwrócona. */
/** Ile razy analiza przeciążeń liczy przekroje od nowa, gdy pole w jej obszarze zmienia się w trakcie; potem rezygnuje (`StaleCheck.gaveUp`). */
export const OVERLOAD_MAX_RESCANS = 3;
/**
 * Sprawdzanie aktualności analizy rozłożonej na klatki (LOG-T2): `changed(b)` mówi, czy pole w obszarze `b` (kawałek do wycięcia z jego
 * przekrojem) zmieniło się od startu ostatniego skanu (`restart`), inną drogą: wybuch, kruszenie, inne odrywanie. Wtedy przekroje liczymy od nowa
 * na bieżącym polu; po `OVERLOAD_MAX_RESCANS` razach analiza kończy się bez dalszych wycięć i ustawia `gaveUp` (wołający ponawia zadanie później).
 * Tylko kawałek i przekrój (LOG-T2b): zmiana dalej (sąsiednia ściana) nie zmienia masy, środka masy ani przekroju tego kawałka, a utrata podpory
 * gdzie indziej ma własne zadanie analizy od tej zmiany. Wcześniej obszar okno ± 4 m: 8 z 10 analiz w grze porzuconych przy ciągłym ostrzale.
 */
export interface StaleCheck { changed: (b: Bounds) => boolean; restart: () => void; rescans: number; gaveUp: boolean }
/** Obwiednia kawałka (komórki) poszerzona o margines: obejmuje przekrój na jego granicy. */
function pointsBounds(f: DensityField, pts: Int32Array, margin: number): Bounds {
  let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -Infinity, j1 = -Infinity, k1 = -Infinity;
  const nx = f.nx, nxy = f.nx * f.ny;
  for (const n of pts) {
    const k = Math.floor(n / nxy), r = n - k * nxy, j = Math.floor(r / nx), i = r - j * nx;
    if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
  }
  return { i0: Math.max(0, i0 - margin), j0: Math.max(0, j0 - margin), k0: Math.max(0, k0 - margin), i1: Math.min(f.nx - 1, i1 + margin), j1: Math.min(f.ny - 1, j1 + margin), k1: Math.min(f.nz - 1, k1 + margin) };
}
/** `onCut`: wołane zaraz po wycięciu każdego kawałka z pola (np. blokada przebudowy siatki świata do czasu utworzenia ciała, D4). */
export function* detachOverloadedGen(f: DensityField, b: Bounds, materials: Map<string, Material>, onCut?: (r: DetachResult) => void, why = "przeciążenie", stale?: StaleCheck): Generator<void, DetachResult[], void> {
  const results: DetachResult[] = [];
  let sections = yield* scanSectionsGen(f, b, materials, MIN_HINGE_RATIO, MIN_FRAGMENT_POINTS, undefined, { reachBlocks: OVERLOAD_REACH_BLOCKS });
  for (let si = 0; si < sections.length; si++) {
    // Wynik policzony na polu, które już się zmieniło: przekroje od nowa (bez kawałków już wyciętych: ich nie ma w polu).
    if (stale?.changed(pointsBounds(f, sections[si]!.points, 4))) {
      if (stale.rescans >= OVERLOAD_MAX_RESCANS) { stale.gaveUp = true; break; }
      stale.rescans++;
      stale.restart();
      sections = yield* scanSectionsGen(f, b, materials, MIN_HINGE_RATIO, MIN_FRAGMENT_POINTS, undefined, { reachBlocks: OVERLOAD_REACH_BLOCKS });
      si = -1;
      continue;
    }
    const sec = sections[si]!;
    const nk = sec.neck, ld = nk.load;
    const r = extract(f, sec.points, materials, `${why} (scanSections): stosunek ${nk.ratio.toFixed(2)}${nk.ratio > 1 ? " (pęka)" : " (zawias)"}, przekrój ${(nk.area * 1e4).toFixed(0)} cm² (${(nk.width * 100).toFixed(0)} × ${(nk.thickness * 100).toFixed(0)} cm), uszkodzenie ${(nk.damage ?? 0).toFixed(2)}${ld ? `, tryb ${ld.mode ?? "rozciąganie"}, σ ${(ld.sigma / 1e6).toFixed(2)} MPa wobec ${(ld.strength / 1e6).toFixed(2)} MPa, masa ${ld.mass.toFixed(0)} kg` : ""}, środek przekroju [${nk.center.x.toFixed(2)}, ${nk.center.y.toFixed(2)}, ${nk.center.z.toFixed(2)}]`);
    onCut?.(r);
    if (sec.neck.ratio > 1 && r.kind === "fragment" && !ductileHolds(sec.neck, materials)) results.push({ ...r, failed: sec.neck });
    else if (r.kind !== "fragment") results.push(r);
    else results.push({ ...r, neck: sec.neck });
    yield;
  }
  return results;
}
export function detachOverloaded(f: DensityField, b: Bounds, materials: Map<string, Material>, why?: string): DetachResult[] {
  const g = detachOverloadedGen(f, b, materials, undefined, why);
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}

/** Przewężenie łączące kawałek z resztą świata (współrzędne świata, SI). */
export interface Neck {
  /** Pole najwęższego przekroju (m²) oraz jego rozpiętość: szerokość i grubość (m). */
  area: number;
  width: number;
  thickness: number;
  /** Środek przekroju: punkt zawiasu. */
  center: { x: number; y: number; z: number };
  /** Normalna przekroju skierowana od kawałka ku reszcie (jednostkowa). */
  normal: { x: number; y: number; z: number };
  /** Najczęstszy materiał kawałka (indeks) i kierunek jego słojów (0 brak, 1–3 oś, 4 sklejka). */
  materialIdx: number;
  grain: number;
  /** Stosunek statycznego naprężenia (ciężar) do wytrzymałości materiału (z uszkodzeniem z pola); > 1 = pęka od razu. */
  ratio: number;
  /** Średnie uszkodzenie z pola w przekroju (0..1): wytrzymałość zawiasu (`fieldStrengthPa`). */
  damage?: number;
  /** Obciążenie przekroju (diagnostyka, tryb debugowania): środek masy kawałka (m), masa, siły i naprężenie. */
  load?: { com: { x: number; y: number; z: number }; mass: number; axial: number; shear: number; moment: number; sigma: number; strength: number;
    /** Które kryterium przesądziło: rozciąganie/zginanie, zgniatanie albo poślizg (ścinanie z tarciem). */
    mode?: SectionFailure;
    /** Udar: energia kinetyczna kawałka poprzecznie do przekroju (J) i oś plastycznego zgięcia (jednostkowa, współrzędne pola). */
    ke?: number;
    axis?: { x: number; y: number; z: number } };
}

/** Naprężenie w przekroju (wspólny model: `core/section.ts`); `depth` domyślnie √A (przekrój zbliżony do kwadratu). */
export function neckStress(area: number, tensionForce: number, shearForce: number, bendMoment: number, depth = Math.sqrt(area)): number {
  return sectionStress(area, depth, { axial: tensionForce, shear: shearForce, moment: bendMoment });
}
export { grainFactor };

/** Najmniejszy stosunek naprężenia do wytrzymałości, od którego kawałek wiszący na przekroju dostaje zawias (poniżej to zwykła część konstrukcji). */
export const MIN_HINGE_RATIO = 0.05;

/** Wycina podany zbiór punktów ze świata i zwraca go jako kawałek (np. połówki złamanej belki). */
export function detachPoints(f: DensityField, idxs: Int32Array, materials: Map<string, Material>, why = "wycięcie zbioru punktów"): DetachResult {
  return extract(f, idxs, materials, why);
}
/** To samo w plastrach (generator): wołający wykonuje `next()` w budżecie klatki. Wycięcie z pola dzieje się atomowo na końcu; wcześniejsze etapy tylko czytają. */
export function* detachPointsGen(f: DensityField, idxs: Int32Array, materials: Map<string, Material>, why = "wycięcie zbioru punktów"): Generator<void, DetachResult, void> {
  return yield* extractGen(f, idxs, materials, why);
}

/**
 * Sonda oderwania: wołana przed wycięciem każdej bryły z pola (pole jeszcze niezmienione), z węzłami bryły, ich granicami i powodem
 * (która droga ją odcina i z jakim wynikiem analizy). Gra zapisuje przez nią raport przy oderwaniu dużej bryły (`logs/*-detach.json`).
 */
export type DetachProbe = (f: DensityField, idxs: Int32Array, bounds: Bounds, why: string) => void;
let detachProbe: DetachProbe | null = null;
export function setDetachProbe(p: DetachProbe | null): void { detachProbe = p; }

function extract(f: DensityField, idxs: Int32Array, materials: Map<string, Material>, why = "wycięcie zbioru punktów"): DetachResult {
  const g = extractGen(f, idxs, materials, why);
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}

const EXTRACT_SLICE_POINTS = 8192;
/** Węzły z listy, które nadal są materiałem (gęstość ≥ ISO i przypisany materiał): lista mogła powstać wcześniej niż to wycięcie. */
function liveNodes(f: DensityField, idxs: Int32Array): Int32Array {
  let live = 0;
  for (const n of idxs) if (f.dens[n]! >= ISO_D && f.material[n]! !== 0) live++;
  if (live === idxs.length) return idxs;
  const out = new Int32Array(live);
  let o = 0;
  for (const n of idxs) if (f.dens[n]! >= ISO_D && f.material[n]! !== 0) out[o++] = n;
  return out;
}
function* extractGen(f: DensityField, idxsIn: Int32Array, materials: Map<string, Material>, why = "wycięcie zbioru punktów"): Generator<void, DetachResult, void> {
  // Wycinanie bywa rozłożone na klatki, a pole zmienia się w międzyczasie (wybuch, inne wycinanie): bierzemy tylko to, co jeszcze jest.
  const idxs = liveNodes(f, idxsIn);
  if (idxs.length === 0) return { kind: "dust", center: { x: 0, y: 0, z: 0 }, materialIdx: 0, points: 0, bounds: { i0: 0, j0: 0, k0: 0, i1: -1, j1: -1, k1: -1 } };
  const { nx, ny } = f;
  const nxy = nx * ny;
  const c = f.cell;
  let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -1, j1 = -1, k1 = -1;
  for (const n of idxs) {
    const k = Math.floor(n / nxy);
    const rem = n - k * nxy;
    const j = Math.floor(rem / nx);
    const i = rem - j * nx;
    if (i < i0) i0 = i;
    if (i > i1) i1 = i;
    if (j < j0) j0 = j;
    if (j > j1) j1 = j;
    if (k < k0) k0 = k;
    if (k > k1) k1 = k;
  }
  detachProbe?.(f, idxs, { i0, j0, k0, i1, j1, k1 }, why);
  const M = 2; // margines pola kawałka: miejsce na rampę gęstości
  const mi = i0 - M, mj = j0 - M, mk = k0 - M;
  const mini = new DensityField(i1 - i0 + 1 + 2 * M, j1 - j0 + 1 + 2 * M, k1 - k0 + 1 + 2 * M, c);
  const matCount = new Float64Array(256); // liczba punktów na materiał (indeks materiału to bajt)
  let mass = 0, cx = 0, cy = 0, cz = 0;
  const kg = (idx: number): number => (idx > 0 ? materials.get(materialIdFromIndex(idx))?.densityKgM3 : undefined) ?? 2000;
  const kgByMat = new Float64Array(256).fill(-1); // masa punktu na materiał (pamięć podręczna: wcześniej wyszukiwanie w Map dla każdego punktu)
  // Punkty kawałka w tablicach typowanych (dawniej tablica krotek na punkt: kilkadziesiąt tysięcy obiektów dla panelu ściany).
  const nPts = idxs.length;
  const pI = new Int32Array(nPts), pJ = new Int32Array(nPts), pK = new Int32Array(nPts), pM = new Float64Array(nPts);
  let q = 0;
  for (const n of idxs) {
    if ((q & (EXTRACT_SLICE_POINTS - 1)) === EXTRACT_SLICE_POINTS - 1) yield;
    const k = Math.floor(n / nxy);
    const rem = n - k * nxy;
    const j = Math.floor(rem / nx);
    const i = rem - j * nx;
    const m = f.material[n]!;
    const mn = mini.idx(i - mi, j - mj, k - mk);
    mini.setD(mn, f.dAt(n));
    mini.material[mn] = m;
    mini.grain.set(mn, f.grain.get(n));
    if (f.damage && f.damage.get(n)) mini.raiseDamage(mn, f.damage.get(n) / 255);
    matCount[m]! += 1;
    let pm = kgByMat[m]!;
    if (pm < 0) { pm = kg(m) * c * c * c; kgByMat[m] = pm; }
    pI[q] = i; pJ[q] = j; pK[q] = k; pM[q] = pm; q++;
    mass += pm;
    cx += pm * i * c;
    cy += pm * j * c;
    cz += pm * k * c;
  }
  cx /= mass; cy /= mass; cz /= mass;
  let dominant = 0, best = -1;
  for (let m = 0; m < 256; m++) if (matCount[m]! > 0 && matCount[m]! > best) { best = matCount[m]!; dominant = m; }

  const bounds: Bounds = { i0: i0 - M, j0: j0 - M, k0: k0 - M, i1: i1 + M, j1: j1 + M, k1: k1 + M };

  // Rampa gęstości wokół kawałka (punkty częściowo wypełnione sąsiadujące z bryłą) przechodzi razem z nim.
  const ramp: number[] = [];
  const { nx: fnx, ny: fny, nz: fnz } = f;
  const dens = f.dens;
  for (let p = 0; p < nPts; p++) {
    if ((p & (EXTRACT_SLICE_POINTS - 1)) === EXTRACT_SLICE_POINTS - 1) yield;
    const i = pI[p]!, j = pJ[p]!, k = pK[p]!;
    const interior = i > 0 && j > 0 && k > 0 && i < fnx - 1 && j < fny - 1 && k < fnz - 1;
    for (let dk = -1; dk <= 1; dk++)
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ni = i + di, nj = j + dj, nk = k + dk;
          if (!interior && !f.inRange(ni, nj, nk)) continue;
          const n = ni + fnx * (nj + fny * nk);
          const d = dens[n]! / D_ONE;
          if (d <= 0 || d >= ISO) continue; // prawie wszystkie sąsiedztwa kończą się tutaj: bryła albo pustka
          const mn = mini.idx(ni - mi, nj - mj, nk - mk);
          if (mini.dens[mn]! > 0) continue;
          mini.setD(mn, d);
          mini.material[mn] = f.material[n]!;
          mini.grain.set(mn, f.grain.get(n));
          ramp.push(n);
        }
  }

  if (idxs.length < MIN_FRAGMENT_POINTS) {
    removeFromWorld(f, idxs, ramp);
    return { kind: "dust", center: { x: cx, y: cy, z: cz }, materialIdx: dominant, points: idxs.length, bounds };
  }

  // Moment bezwładności (osie siatki) i punkty powierzchni do kolizji.
  let ixx = 0, iyy = 0, izz = 0;
  const surface: number[] = [];
  const fnxy = fnx * fny;
  for (let p = 0; p < nPts; p++) {
    if ((p & (EXTRACT_SLICE_POINTS - 1)) === EXTRACT_SLICE_POINTS - 1) yield;
    const i = pI[p]!, j = pJ[p]!, k = pK[p]!, pm = pM[p]!;
    const dx = i * c - cx, dy = j * c - cy, dz = k * c - cz;
    ixx += pm * (dy * dy + dz * dz);
    iyy += pm * (dx * dx + dz * dz);
    izz += pm * (dx * dx + dy * dy);
    // Puste sąsiedztwo w 6 kierunkach; próbka przesunięta o pół komórki na zewnątrz leży na powierzchni (ISO), jak w `surfaceSamples`.
    // Bez przesunięcia kawałek wycięty ze świata wnikał w teren i inne ciała o ok. 1,2 cm.
    let px: boolean, mx: boolean, py: boolean, my: boolean, pz: boolean, mz: boolean;
    if (i > 0 && j > 0 && k > 0 && i < fnx - 1 && j < fny - 1 && k < fnz - 1) {
      const n = i + fnx * j + fnxy * k;
      px = dens[n + 1]! < ISO_D; mx = dens[n - 1]! < ISO_D; py = dens[n + fnx]! < ISO_D; my = dens[n - fnx]! < ISO_D; pz = dens[n + fnxy]! < ISO_D; mz = dens[n - fnxy]! < ISO_D;
    } else {
      px = f.get(i + 1, j, k) < ISO; mx = f.get(i - 1, j, k) < ISO; py = f.get(i, j + 1, k) < ISO;
      my = f.get(i, j - 1, k) < ISO; pz = f.get(i, j, k + 1) < ISO; mz = f.get(i, j, k - 1) < ISO;
    }
    if (px || mx || py || my || pz || mz) {
      const ex = (px ? 1 : 0) - (mx ? 1 : 0), ey = (py ? 1 : 0) - (my ? 1 : 0), ez = (pz ? 1 : 0) - (mz ? 1 : 0);
      const el = Math.hypot(ex, ey, ez);
      const off = el > 0 ? (0.5 * c) / el : 0;
      surface.push(dx + ex * off, dy + ey * off, dz + ez * off);
    }
  }
  yield; // wybór próbek i usuwanie z pola w osobnych plastrach
  // Zwykły pojedynczy punkt nie ma momentu: zabezpieczenie przed dzieleniem przez zero.
  const floor = mass * c * c;
  const fragment: Fragment = {
    field: mini,
    origin: { x: mi * c, y: mj * c, z: mk * c },
    comLocal: { x: cx - mi * c, y: cy - mj * c, z: cz - mk * c },
    mass,
    inertia: { x: Math.max(ixx, floor), y: Math.max(iyy, floor), z: Math.max(izz, floor) },
    samples: pickSamples(surface, sampleBudget(surface.length / 3, c), SAMPLE_COVER_CELLS * c),
    materialIdx: dominant,
    materials: Array.from(matCount.keys()).filter((m) => m > 0 && matCount[m]! > 0),
    points: idxs.length,
  };
  yield;
  removeFromWorld(f, idxs, ramp);
  return { kind: "fragment", fragment, bounds };
}

function removeFromWorld(f: DensityField, idxs: Int32Array, ramp: number[]): void {
  for (const n of idxs) {
    f.dens[n] = 0;
    f.material[n] = 0;
    f.grain.set(n, 0);
    if (f.damage) f.damage.set(n, 0);
  }
  const { nx, ny, nz } = f;
  const nxy = nx * ny;
  const dens = f.dens;
  for (const n of ramp) {
    const k = Math.floor(n / nxy);
    const rem = n - k * nxy;
    const j = Math.floor(rem / nx);
    const i = rem - j * nx;
    // Rampa, która nie sąsiaduje już z żadną bryłą, znika razem z kawałkiem.
    const solidNear = i > 0 && j > 0 && k > 0 && i < nx - 1 && j < ny - 1 && k < nz - 1
      ? dens[n + 1]! >= ISO_D || dens[n - 1]! >= ISO_D || dens[n + nx]! >= ISO_D || dens[n - nx]! >= ISO_D || dens[n + nxy]! >= ISO_D || dens[n - nxy]! >= ISO_D
      : f.get(i + 1, j, k) >= ISO || f.get(i - 1, j, k) >= ISO || f.get(i, j + 1, k) >= ISO || f.get(i, j - 1, k) >= ISO || f.get(i, j, k + 1) >= ISO || f.get(i, j, k - 1) >= ISO;
    if (!solidNear) dens[n] = 0;
  }
}

/**
 * Wtapia spoczywający kawałek z powrotem w świat (jako gruz, który można dalej niszczyć).
 * `e` to macierz obrotu ciała (16 elementów, kolumnami, jak THREE.Matrix4), `com` – środek masy w świecie.
 * Gęstość łączona przez maksimum; słoje po obrocie tracą kierunek. Zwraca obszar do zmeshowania.
 */
export function bakeFragment(
  f: DensityField,
  frag: Fragment,
  com: { x: number; y: number; z: number },
  e: ArrayLike<number>,
): Bounds | null {
  const c = f.cell;
  const m = frag.field;
  const ex = m.nx * c, ey = m.ny * c, ez = m.nz * c;
  const { x: lx, y: ly, z: lz } = frag.comLocal;
  // Ramka obrócona do świata.
  let xMin = Infinity, yMin = Infinity, zMin = Infinity, xMax = -Infinity, yMax = -Infinity, zMax = -Infinity;
  for (let q = 0; q < 8; q++) {
    const rx = (q & 1 ? ex : 0) - lx, ry = (q & 2 ? ey : 0) - ly, rz = (q & 4 ? ez : 0) - lz;
    const wx = com.x + e[0]! * rx + e[4]! * ry + e[8]! * rz;
    const wy = com.y + e[1]! * rx + e[5]! * ry + e[9]! * rz;
    const wz = com.z + e[2]! * rx + e[6]! * ry + e[10]! * rz;
    xMin = Math.min(xMin, wx); xMax = Math.max(xMax, wx);
    yMin = Math.min(yMin, wy); yMax = Math.max(yMax, wy);
    zMin = Math.min(zMin, wz); zMax = Math.max(zMax, wz);
  }
  const i0 = Math.max(0, Math.floor(xMin / c) - 1), i1 = Math.min(f.nx - 1, Math.ceil(xMax / c) + 1);
  const j0 = Math.max(0, Math.floor(yMin / c) - 1), j1 = Math.min(f.ny - 1, Math.ceil(yMax / c) + 1);
  const k0 = Math.max(0, Math.floor(zMin / c) - 1), k1 = Math.min(f.nz - 1, Math.ceil(zMax / c) + 1);
  let changed = false;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = i * c - com.x, dy = j * c - com.y, dz = k * c - com.z;
        // Odwrotny obrót (transpozycja) do układu ciała, potem do układu pola kawałka.
        const bx = e[0]! * dx + e[1]! * dy + e[2]! * dz + lx;
        const by = e[4]! * dx + e[5]! * dy + e[6]! * dz + ly;
        const bz = e[8]! * dx + e[9]! * dy + e[10]! * dz + lz;
        if (bx < 0 || by < 0 || bz < 0 || bx > ex || by > ey || bz > ez) continue;
        const d = m.sample(bx, by, bz);
        if (d < 0.02) continue;
        const n = f.idx(i, j, k);
        if (d <= f.dAt(n)) continue;
        f.setD(n, d);
        const mat = m.materialAt(bx, by, bz) || frag.materialIdx;
        if (d >= ISO || f.material[n] === 0) f.material[n] = mat;
        f.grain.set(n, 0);
        if (m.damage) { const dm = m.damage.get(m.idx(Math.min(m.nx - 1, Math.max(0, Math.round(bx / c))), Math.min(m.ny - 1, Math.max(0, Math.round(by / c))), Math.min(m.nz - 1, Math.max(0, Math.round(bz / c))))); if (dm) f.raiseDamage(n, dm / 255); }
        changed = true;
      }
  return changed ? { i0, j0, k0, i1, j1, k1 } : null;
}

/** Punkt jest „cienki”, gdy w kostce 5×5×5 wokół niego jest mniej niż tyle punktów bryły (strzępy, mostki 1–2 komórki). */
export const THIN_SOLID_COUNT = 24;

export interface CrumbleResult {
  bounds: Bounds;
  removed: number;
  center: { x: number; y: number; z: number };
  materialIdx: number;
}

/**
 * Kruszenie słabych pozostałości: w okolicy zniszczenia (`b` + margines) usuwa punkty bryły, które mają
 * zbyt mało materiału wokół siebie (cienkie strzępy i mostki). Taki mostek nie utrzymałby kawałka, który
 * na nim wisi, więc po usunięciu kawałek traci połączenie i odpada na zwykłych zasadach (`detachFloating`).
 * Jedno przejście (oblicz, potem zastosuj), więc wynik nie zależy od kolejności punktów.
 */
export function crumbleThin(f: DensityField, b: Bounds, margin = 3, threshold = THIN_SOLID_COUNT, crumbles: (materialIdx: number) => boolean = () => true): CrumbleResult | null {
  const i0 = Math.max(0, b.i0 - margin), i1 = Math.min(f.nx - 1, b.i1 + margin);
  const j0 = Math.max(0, b.j0 - margin), j1 = Math.min(f.ny - 1, b.j1 + margin);
  const k0 = Math.max(0, b.k0 - margin), k1 = Math.min(f.nz - 1, b.k1 + margin);
  const wx = i1 - i0 + 1, wy = j1 - j0 + 1, wz = k1 - k0 + 1;
  const tbl = boxCount5(f, i0, j0, k0, wx, wy, wz);
  const thin: number[] = [];
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const n = f.idx(i, j, k);
        if (f.dens[n]! < ISO_D || !crumbles(f.material[n]!)) continue; // tylko materiały, które się kruszą (drewno, sklejka i stal tworzą cienkie, ale trwałe płyty)
        if (tbl[i - i0 + wx * (j - j0 + wy * (k - k0))]! < threshold) thin.push(i, j, k);
      }
  if (thin.length === 0) return null;
  let sx = 0, sy = 0, sz = 0, mat = 0;
  let ti0 = Infinity, tj0 = Infinity, tk0 = Infinity, ti1 = -1, tj1 = -1, tk1 = -1;
  for (let q = 0; q < thin.length; q += 3) {
    const i = thin[q]!, j = thin[q + 1]!, k = thin[q + 2]!;
    const n = f.idx(i, j, k);
    if (!mat) mat = f.material[n]!;
    f.dens[n] = 0;
    f.material[n] = 0;
    f.grain.set(n, 0);
    if (f.damage) f.damage.set(n, 0);
    sx += i; sy += j; sz += k;
    ti0 = Math.min(ti0, i); ti1 = Math.max(ti1, i);
    tj0 = Math.min(tj0, j); tj1 = Math.max(tj1, j);
    tk0 = Math.min(tk0, k); tk1 = Math.max(tk1, k);
  }
  const cnt = thin.length / 3;
  return {
    bounds: { i0: ti0 - 1, j0: tj0 - 1, k0: tk0 - 1, i1: ti1 + 1, j1: tj1 + 1, k1: tk1 + 1 },
    removed: cnt,
    center: { x: (sx / cnt) * f.cell, y: (sy / cnt) * f.cell, z: (sz / cnt) * f.cell },
    materialIdx: mat,
  };
}

/** Punkty powierzchni pola względem jego środka masy (do kolizji ciała); po zniszczeniu kawałka trzeba je policzyć od nowa. */
export function surfaceSamples(f: DensityField, comLocal: { x: number; y: number; z: number }): Float32Array {
  const c = f.cell;
  const surface: number[] = [];
  const d = f.dens, nx = f.nx, ny = f.ny, nz = f.nz, sy = nx, sz = nx * ny;
  // Sąsiedzi wprost z tablicy (poza polem = pusto, jak `f.get`); dawniej 12 wywołań `get` ze sprawdzaniem zakresu na węzeł (ok. 1/3 czasu `remesh`).
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0, q = sz * k + sy * j; i < nx; i++, q++) {
        if (d[q]! < ISO_D) continue;
        // Normalna na zewnątrz = suma kierunków do pustych sąsiadów. Punkt siatki leży pół komórki pod powierzchnią (ISO jest
        // w połowie między punktem pełnym a pustym), więc przesuwamy próbkę na powierzchnię: bez tego bryła wnika w teren o ~1,2 cm.
        const px = i + 1 >= nx || d[q + 1]! < ISO_D, mx = i === 0 || d[q - 1]! < ISO_D;
        const py = j + 1 >= ny || d[q + sy]! < ISO_D, my = j === 0 || d[q - sy]! < ISO_D;
        const pz = k + 1 >= nz || d[q + sz]! < ISO_D, mz = k === 0 || d[q - sz]! < ISO_D;
        if (!(px || mx || py || my || pz || mz)) continue;
        const ex = (px ? 1 : 0) - (mx ? 1 : 0);
        const ey = (py ? 1 : 0) - (my ? 1 : 0);
        const ez = (pz ? 1 : 0) - (mz ? 1 : 0);
        const el = Math.hypot(ex, ey, ez);
        const off = el > 0 ? (0.5 * c) / el : 0;
        surface.push(i * c + ex * off - comLocal.x, j * c + ey * off - comLocal.y, k * c + ez * off - comLocal.z);
      }
  return pickSamples(surface, sampleBudget(surface.length / 3, f.cell), SAMPLE_COVER_CELLS * f.cell);
}

/**
 * Ciało sztywne z samodzielnego pola gęstości (np. tarcza budowana poza światem): masa, środek masy, momenty bezwładności
 * i punkty powierzchni liczone z jego punktów bryły. `origin` ustawia wywołujący (położenie początku pola w świecie).
 */
export function fragmentFromField(mini: DensityField, materials: Map<string, Material>): Fragment {
  const g = fragmentFromFieldGen(mini, materials);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/**
 * Spójne części bryły (sąsiedztwo 6): najniższy indeks węzła i liczba węzłów każdej, rosnąco wg tego indeksu. Łączy odcinki materiału wzdłuż x
 * zamiast zalewać węzeł po węźle (bryła 650 tys. węzłów: ok. 30 ms → kilka ms), a prawie każda bryła ma jedną część.
 */
export function componentSizes(f: DensityField): Array<{ first: number; size: number }> {
  const { nx, ny, nz, dens } = f;
  const s0: number[] = [], s1: number[] = [], parent: number[] = [];
  const row = new Int32Array(ny * nz + 1);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  // Odcinki dwóch sąsiednich rzędów na wspólnej pozycji x stykają się węzłami; korzeniem zostaje odcinek wcześniejszy (niższy indeks węzła).
  const join = (a: number, aEnd: number, b: number, bEnd: number, shift: number): void => {
    while (a < aEnd && b < bEnd) {
      if (s1[a]! < s0[b]! + shift) { a++; continue; }
      if (s1[b]! + shift < s0[a]!) { b++; continue; }
      const x = find(a), y = find(b);
      if (x < y) parent[y] = x; else if (y < x) parent[x] = y;
      if (s1[a]! < s1[b]! + shift) a++; else b++;
    }
  };
  for (let r = 0; r < ny * nz; r++) {
    row[r] = s0.length;
    for (let n = r * nx, end = n + nx; n < end; n++) {
      if (dens[n]! < ISO_D) continue;
      const a = n;
      while (n + 1 < end && dens[n + 1]! >= ISO_D) n++;
      parent.push(s0.length); s0.push(a); s1.push(n);
    }
    if (r % ny > 0) join(row[r]!, s0.length, row[r - 1]!, row[r]!, nx);
    if (r >= ny) join(row[r]!, s0.length, row[r - ny]!, row[r - ny + 1]!, nx * ny);
  }
  const size = new Float64Array(s0.length);
  for (let q = 0; q < s0.length; q++) size[find(q)]! += s1[q]! - s0[q]! + 1;
  const out: Array<{ first: number; size: number }> = [];
  for (let q = 0; q < s0.length; q++) if (size[q]! > 0) out.push({ first: s0[q]!, size: size[q]! });
  return out;
}

/** `fragmentFromField` w plastrach (gra: duża bryła to kilkadziesiąt ms). */
export function* fragmentFromFieldGen(mini: DensityField, materials: Map<string, Material>): Generator<void, Fragment, void> {
  const c = mini.cell;
  const matCount = new Map<number, number>();
  const pts: number[] = [];
  let mass = 0, cx = 0, cy = 0, cz = 0, points = 0;
  let lastYield = 0;
  for (let k = 0; k < mini.nz; k++) {
    if (points - lastYield > 40_000) { lastYield = points; yield; }
    for (let j = 0; j < mini.ny; j++)
      for (let i = 0; i < mini.nx; i++) {
        const n = mini.idx(i, j, k);
        if (mini.dens[n]! < ISO_D) continue;
        const m = mini.material[n]!;
        matCount.set(m, (matCount.get(m) ?? 0) + 1);
        const pm = (m > 0 ? materials.get(materialIdFromIndex(m))?.densityKgM3 : undefined) ?? 2000;
        const w = pm * c * c * c;
        mass += w;
        cx += w * i * c; cy += w * j * c; cz += w * k * c;
        points++;
        pts.push(i, j, k, w);
      }
  }
  yield;
  if (points === 0) throw new Error("Puste pole: brak bryły do utworzenia ciała");
  cx /= mass; cy /= mass; cz /= mass;
  let ixx = 0, iyy = 0, izz = 0;
  for (let q = 0; q < pts.length; q += 4) {
    const dx = pts[q]! * c - cx, dy = pts[q + 1]! * c - cy, dz = pts[q + 2]! * c - cz, w = pts[q + 3]!;
    ixx += w * (dy * dy + dz * dz);
    iyy += w * (dx * dx + dz * dz);
    izz += w * (dx * dx + dy * dy);
  }
  let dominant = 0, best = -1;
  for (const [m, cnt] of matCount) if (cnt > best) { best = cnt; dominant = m; }
  const comLocal = { x: cx, y: cy, z: cz };
  const floor = mass * c * c;
  yield;
  return {
    field: mini,
    origin: { x: 0, y: 0, z: 0 },
    comLocal,
    mass,
    inertia: { x: Math.max(ixx, floor), y: Math.max(iyy, floor), z: Math.max(izz, floor) },
    samples: surfaceSamples(mini, comLocal),
    materialIdx: dominant,
    materials: [...matCount.keys()].filter((m) => m > 0),
    points,
  };
}

/** Składowa materiału w polu bez żadnego połączenia z gruntem (diagnostyka „wiszących” brył). */
export interface HangingComponent {
  points: number;
  bounds: Bounds;
  /** Środek (świat, m). */
  center: { x: number; y: number; z: number };
  /** Największy z liczników: ile punktów składowej ma ≥ `STRONG_SOLID_COUNT` sąsiadów w kostce 5×5×5 (czy `findFloating` w ogóle mógłby ją uznać za wytrzymałą). */
  strongPoints: number;
  /** Płaskie indeksy węzłów składowej (do wycięcia przez `detachPoints`). */
  nodes: Int32Array;
}

/**
 * Prosty test niezależny od modelu nośności: zalewa 6-sąsiedztwem materiał w oknie `b` (+ margines) od punktów dotykających
 * ziemi (j ≤ `ANCHOR_J`) lub krawędzi okna i zwraca składowe, które nigdzie nie sięgają. Gdy coś takiego wisi w grze, `findFloating`
 * pominął je, więc log wskaże, czym te bryły się różnią (np. brak punktów „wytrzymałych”).
 */
export function hangingComponents(f: DensityField, b: Bounds, margin = 4): HangingComponent[] {
  const g = hangingComponentsGen(f, b, margin);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
/** Liczba odwiedzonych węzłów między `yield` w `hangingComponentsGen` (kroki do rozłożenia na klatki). */
const HANGING_SLICE_NODES = 6000;
/** To samo co `hangingComponents`, ale jako generator: `yield` co ~`HANGING_SLICE_NODES` węzłów, wynik w `return`. */
export function* hangingComponentsGen(f: DensityField, b: Bounds, margin = 4): Generator<void, HangingComponent[], void> {
  const { nx, ny, nz } = f;
  let budget = HANGING_SLICE_NODES;
  const i0 = Math.max(0, b.i0 - margin), j0 = Math.max(0, b.j0 - margin), k0 = Math.max(0, b.k0 - margin);
  const i1 = Math.min(nx - 1, b.i1 + margin), j1 = Math.min(ny - 1, b.j1 + margin), k1 = Math.min(nz - 1, b.k1 + margin);
  const wx = i1 - i0 + 1, wy = j1 - j0 + 1, wz = k1 - k0 + 1;
  const seen = new Uint8Array(wx * wy * wz);
  const out: HangingComponent[] = [];
  const stack: number[] = [];
  const D = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (i === i0 && (budget -= wx) <= 0) { budget = HANGING_SLICE_NODES; yield; }
    const o = i - i0 + wx * (j - j0 + wy * (k - k0));
    if (seen[o] || f.dens[f.idx(i, j, k)]! < ISO_D) continue;
    let anchored = false, n = 0, sx = 0, sy = 0, sz = 0;
    const list: number[] = [];
    const bb: Bounds = { i0: i, j0: j, k0: k, i1: i, j1: j, k1: k };
    seen[o] = 1;
    stack.push(i, j, k);
    while (stack.length) {
      const c = stack.pop()!, bj = stack.pop()!, a = stack.pop()!;
      // (kolejność odwrotna do wkładania: k, j, i)
      const ci = a, cj = bj, ck = c;
      n++; sx += ci; sy += cj; sz += ck;
      if (--budget <= 0) { budget = HANGING_SLICE_NODES; yield; }
      // Dotyk dowolnej ściany okna (także dolnej) = połączenie z materiałem poza oknem, o którego podparciu audyt nie wie: zakotwiczone
      // (ostrożnie; dawniej dolnej ściany brakowało i dach z górą ścian stojących poniżej okna był wycinany jako wiszący, logs/ 2026-12-23 08:51).
      if (cj <= ANCHOR_J || ci === i0 || ci === i1 || ck === k0 || ck === k1 || cj === j0 || cj === j1) anchored = true;
      list.push(f.idx(ci, cj, ck));
      bb.i0 = Math.min(bb.i0, ci); bb.j0 = Math.min(bb.j0, cj); bb.k0 = Math.min(bb.k0, ck);
      bb.i1 = Math.max(bb.i1, ci); bb.j1 = Math.max(bb.j1, cj); bb.k1 = Math.max(bb.k1, ck);
      for (const [di, dj, dk] of D) {
        const ni = ci + di, nj = cj + dj, nk = ck + dk;
        if (ni < i0 || ni > i1 || nj < j0 || nj > j1 || nk < k0 || nk > k1) continue;
        const no = ni - i0 + wx * (nj - j0 + wy * (nk - k0));
        if (seen[no] || f.dens[f.idx(ni, nj, nk)]! < ISO_D) continue;
        seen[no] = 1;
        stack.push(ni, nj, nk);
      }
    }
    if (anchored) continue;
    // Ile punktów mogłoby być „wytrzymałych” (diagnostyka; tylko dla małych składowych, by nie liczyć niepotrzebnie).
    let strong = -1;
    if (n <= 2000) {
      strong = 0;
      for (const q of list) {
        const qk = Math.floor(q / (f.nx * f.ny)), rem = q - qk * f.nx * f.ny, qj = Math.floor(rem / f.nx), qi = rem - qj * f.nx;
        if (solidCount5(f, qi, qj, qk, STRONG_SOLID_COUNT) >= STRONG_SOLID_COUNT) strong++;
      }
    }
    out.push({ points: n, bounds: bb, center: { x: (sx / n + 0.5) * f.cell, y: (sy / n + 0.5) * f.cell, z: (sz / n + 0.5) * f.cell }, strongPoints: strong, nodes: Int32Array.from(list) });
  }
  return out;
}

/** Wynik `inspectSolid`: co trzyma bryłę znajdującą się przy danym punkcie (diagnostyka pola). */
export interface SolidInspection {
  /** Najbliższy węzeł materiału: współrzędne siatki i odległość od punktu (m). */
  node: [number, number, number];
  distM: number;
  /** Zalewanie 6-sąsiedztwem w oknie ±`win` komórek: liczba węzłów, czy sięga gruntu (j ≤ ANCHOR_J) lub krawędzi okna. */
  points: number;
  reachesGround: boolean;
  reachesWindowEdge: boolean;
  /** Po `r` erozjach (węzeł zostaje, gdy ma wszystkich 6 sąsiadów): ile węzłów składowej węzła startowego przetrwa i czy dalej sięga okna/gruntu. */
  eroded: Array<{ r: number; survivors: number; reachesEdge: boolean }>;
  /** Węzły składowej stykające się z węzłem spoza składowej o materiale innym (wiązania między warstwami) lub tym samym; liczba węzłów w „szyjce” najcieńszej warstwy (j) składowej. */
  layerNodes: number[];
  materials: Record<number, number>;
  damageMean: number;
  damageMax: number;
  densityBand: { min: number; max: number };
}

/**
 * Bada bryłę w pobliżu punktu świata: czy trzyma się gruntu zwykłą spójnością, jak cienkie są jej połączenia (erozja) i jak jest
 * uszkodzona. Do zrzutu „co trzyma tę cegłę” z gry (klawisz J), gdy wygląda na wiszącą.
 */
export function inspectSolid(f: DensityField, p: { x: number; y: number; z: number }, win = 40): SolidInspection | null {
  const c = f.cell;
  const pi = Math.round(p.x / c), pj = Math.round(p.y / c), pk = Math.round(p.z / c);
  let best: [number, number, number] | null = null, bd = Infinity;
  for (let k = pk - 3; k <= pk + 3; k++) for (let j = pj - 3; j <= pj + 3; j++) for (let i = pi - 3; i <= pi + 3; i++) {
    if (i < 0 || j < 0 || k < 0 || i >= f.nx || j >= f.ny || k >= f.nz || f.dens[f.idx(i, j, k)]! < ISO_D) continue;
    const d = (i - pi) ** 2 + (j - pj) ** 2 + (k - pk) ** 2;
    if (d < bd) { bd = d; best = [i, j, k]; }
  }
  if (!best) return null;
  const i0 = Math.max(0, best[0] - win), i1 = Math.min(f.nx - 1, best[0] + win);
  const j0 = Math.max(0, best[1] - win), j1 = Math.min(f.ny - 1, best[1] + win);
  const k0 = Math.max(0, best[2] - win), k1 = Math.min(f.nz - 1, best[2] + win);
  const wx = i1 - i0 + 1, wy = j1 - j0 + 1, wz = k1 - k0 + 1;
  const at = (i: number, j: number, k: number) => i - i0 + wx * (j - j0 + wy * (k - k0));
  const solid = (i: number, j: number, k: number) => i >= i0 && i <= i1 && j >= j0 && j <= j1 && k >= k0 && k <= k1 && f.dens[f.idx(i, j, k)]! >= ISO_D;
  const D = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
  const flood = (keep: Uint8Array): { set: Uint8Array; n: number; ground: boolean; edge: boolean } => {
    const seen = new Uint8Array(wx * wy * wz);
    let n = 0, ground = false, edge = false;
    if (!keep[at(...best!)]) return { set: seen, n: 0, ground, edge };
    const st = [best![0], best![1], best![2]];
    seen[at(...best!)] = 1;
    while (st.length) {
      const k = st.pop()!, j = st.pop()!, i = st.pop()!;
      n++;
      if (j <= ANCHOR_J) ground = true;
      if (i === i0 || i === i1 || j === j1 || k === k0 || k === k1) edge = true;
      for (const [di, dj, dk] of D) {
        const ni = i + di, nj = j + dj, nk = k + dk;
        if (ni < i0 || ni > i1 || nj < j0 || nj > j1 || nk < k0 || nk > k1) continue;
        const o = at(ni, nj, nk);
        if (seen[o] || !keep[o]) continue;
        seen[o] = 1; st.push(ni, nj, nk);
      }
    }
    return { set: seen, n, ground, edge };
  };
  let keep = new Uint8Array(wx * wy * wz);
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (solid(i, j, k)) keep[at(i, j, k)] = 1;
  const base = flood(keep);
  const eroded: SolidInspection["eroded"] = [];
  let cur = keep;
  for (let r = 1; r <= 3; r++) {
    const next = new Uint8Array(cur.length);
    for (let k = k0 + 1; k < k1; k++) for (let j = j0 + 1; j < j1; j++) for (let i = i0 + 1; i < i1; i++) {
      if (!cur[at(i, j, k)]) continue;
      let all = true;
      for (const [di, dj, dk] of D) if (!cur[at(i + di, j + dj, k + dk)]) { all = false; break; }
      if (all) next[at(i, j, k)] = 1;
    }
    cur = next;
    const fl = flood(cur);
    eroded.push({ r, survivors: fl.n, reachesEdge: fl.edge || fl.ground });
  }
  const layers = new Map<number, number>();
  const mats: Record<number, number> = {};
  let dmSum = 0, dmMax = 0, dMin = 9, dMax = 0;
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (!base.set[at(i, j, k)]) continue;
    const n = f.idx(i, j, k);
    layers.set(j, (layers.get(j) ?? 0) + 1);
    mats[f.material[n]!] = (mats[f.material[n]!] ?? 0) + 1;
    const dm = f.damage ? f.damage.get(n) / 255 : 0;
    dmSum += dm; dmMax = Math.max(dmMax, dm);
    dMin = Math.min(dMin, f.dAt(n)); dMax = Math.max(dMax, f.dAt(n));
  }
  return {
    node: best, distM: Math.sqrt(bd) * c, points: base.n, reachesGround: base.ground, reachesWindowEdge: base.edge,
    eroded, layerNodes: [...layers.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]), materials: mats,
    damageMean: base.n ? dmSum / base.n : 0, damageMax: dmMax, densityBand: { min: dMin, max: dMax },
  };
}
