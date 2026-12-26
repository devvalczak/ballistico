import type { Material } from "../core";
import { AXIAL_MASS_FACTOR, BEND_MASS_FACTOR, axialStiffness, cantileverBendStiffness, contactStiffness, impactForce } from "../core/collision";
import { extreme } from "../core/extremes";
import { connectionSpec } from "../core/connection";
import { fireStrengthFactor, fireYoungFactor } from "../core/fire";
import { FIELD_DAMAGE_TENSION_LOSS, bucklingStressPa, compositeTensionPa, sectionCheck, sectionCompStrengthPa } from "../core/section";
import { DensityField, ISO, materialIdFromIndex, materialIndex, type Bounds, D_ONE, ISO_D } from "./field";
import type { Neck } from "./detach";

/**
 * Analiza nośności konstrukcji: jeden wspólny mechanizm dla ścian, słupów, desek i wszystkiego, co jest zbudowane z pola
 * gęstości. Zamiast progów „jak wąska jest szyjka” liczymy naprężenie od ciężaru w przekroju (wzory `core/section.ts`):
 *
 *  1. Pole zgrubiamy do bloków 2×2×2 komórek (5 cm). Z okolicy zniszczenia zalewamy spójną konstrukcję (bloki bryły; teren
 *     i fundament to podpora) do limitu `MAX_BLOCKS`; ponad limit uznajemy ją za podpartą.
 *  2. Przecinamy konstrukcję płaszczyznami warstw bloków (po każdej z trzech osi) w okolicy zniszczenia. Po wycięciu warstwy
 *     części niepołączone z podporą to kawałki wiszące na tej warstwie.
 *  3. Dla kawałka: masa, środek masy, NETTO pole przekroju (pustak: tylko materiał, nie komory), jego środek i wysokość w płaszczyźnie
 *     zginania. Siła ciężkości daje rozciąganie/ściskanie, ścinanie i moment; wytrzymałość to `sectionStrengthPa` (materiał i słoje).
 *  4. `ratio` = naprężenie / wytrzymałość. Dla > 1 kawałek odpada, dla mniejszych (≥ MIN_HINGE_RATIO) wisi na zawiasie.
 */
/**
 * Punkty o indeksie j <= ANCHOR_J leżą przy dnie świata (fundament): bryła, która ich dosięga, jest podparta.
 * Wartość 2 (a nie 1), bo okno 5×5×5 przy samym dnie jest obcięte siatką.
 */
export const ANCHOR_J = 2;
const BS = 2;
const MIN_BLOCK_SOLID = 2;
/** Korzenie (bloki przy podporze) dalej niż tyle bloków od okna zniszczeń kończą zalewanie (0,8 m). */
const ROOT_REACH_BLOCKS = 16;
export const MAX_BLOCKS = 90_000;
const MAX_EXAMINED = 12;
/** Członek ściskany kończy się tam, gdzie przekrój kawałka co najmniej się podwaja (nasadka, płyta, węzeł): dalej jest obciążenie, nie pręt. */
const MEMBER_END_AREA_RATIO = 2;
/** Analiza rozpiętości (kawałek oparty w kilku płatach): limity pracy, żeby duża konstrukcja nie kosztowała kwadratowo. */
const SPAN_BUDGET = 400_000;
const SPAN_MAX_PIECE = 40_000;
const MAX_PATCHES = 8;
const G = 9.81;
/**
 * Kołysanie wspornika: wolno stojący kawałek zakotwiczony na korzeniu rozkołysze się, jeśli uderzenie o pędzie `impulse`
 * wychyli go widocznie. Wspornik: sztywność końca k = 3·E·I/L³, masa zastępcza 0,236·M, ω = √(k/m), amplituda a = J/(m·ω)
 * (I = A·h²/12 z przekroju u korzenia, L – wysokość kawałka). Deska 2,5 cm: ~18 cm, słup betonowy czy lita ściana drewniana: ~2 mm
 * (sztywne). Jedno prawo dla wszystkich, bez progów smukłości.
 */
export const SWAY_IMPULSE = 8;
const SWAY_MIN_AMPLITUDE = 0.005;
const SWAY_MAX_MASS = 1500;
/** Najdłuższe osadzenie (komórki) śledzone wzdłuż kolumny styku (AF6): 2 m. */
const MAX_EMBED_CELLS = 80;
const DI = [1, -1, 0, 0, 0, 0];
const DJ = [0, 0, 1, -1, 0, 0];
const DK = [0, 0, 0, 0, 1, -1];

interface Scratch {
  loc: Int32Array;
  /** Zajęty przez analizę w toku (zalewanie w plastrach): równoległa analiza używa drugiej tablicy. */
  busy: boolean;
  loc2?: Int32Array;
}
const scratch = new WeakMap<DensityField, Scratch>();

export interface Section {
  /** Płaski indeks punktów kawałka (do wycięcia ze świata). */
  points: Int32Array;
  neck: Neck;
  mass: number;
}

/**
 * Opcje analizy ciała poza terenem (udar): podpora to okolica punktów styku (a nie grunt), a obciążenie to ciężar plus siła
 * hamowania kawałków, które zderzają się z przeszkodą.
 */
export interface ScanOptions {
  /** Najmniejszy stosunek naprężenia do wytrzymałości, który przekrój rozpiętości (`evalSpan`) zgłasza jako kandydata. Domyślnie 1 (tylko pękające); poziomy testowe podają mniejszą wartość, żeby mierzyć margines. */
  spanMinRatio?: number;
  /** Zasięg zalewania poza okno zniszczeń (w blokach 5 cm): konstrukcja dalej jest uznana za podpartą (jak ponad `MAX_BLOCKS`). Domyślnie bez limitu. */
  reachBlocks?: number;
  /** Punkty styku (współrzędne pola, m) i promień (m): bloki w pobliżu są podporą. Bez tego podporą są teren i dno świata. */
  anchors?: { points: Array<{ x: number; y: number; z: number }>; radius: number };
  /** Udar: kierunek ruchu kawałków względem przeszkody (jednostkowy, współrzędne pola), prędkość zbliżania, moduł Younga celu (Pa), masa partnera (kg, Infinity = teren). */
  impact?: { dir: { x: number; y: number; z: number }; speed: number; targetYoungPa: number; partnerMass?: number;
    /** Górna granica siły styku (N): przy styku z gruntem nośność gruntu × pole styku (`maxSoilContactForce`). */
    maxForceN?: number };
}

/** Analiza do końca (bez plastrów). */
export function scanSections(f: DensityField, b: Bounds, materials: Map<string, Material>, minRatio: number, minPoints: number, impulse = SWAY_IMPULSE, opts: ScanOptions = {}): Section[] {
  const g = scanSectionsGen(f, b, materials, minRatio, minPoints, impulse, opts);
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}

/** Jednostek pracy (bloków) między punktami przerwania analizy w plastrach. */
const SLICE_WORK = 1500;

/**
 * Ta sama analiza co `scanSections`, ale jako generator: co `SLICE_WORK` bloków oddaje sterowanie (`yield`), żeby wołający mógł ją
 * rozłożyć na klatki (duża konstrukcja to 50–200 ms naraz). Pole może się zmienić między plasterkami: wynik dotyczy stanu z różnych
 * chwil, a wycięcie kawałka i tak sprawdza gęstość punktów w chwili wycinania.
 */
export function* scanSectionsGen(f: DensityField, b: Bounds, materials: Map<string, Material>, minRatio: number, minPoints: number, impulse = SWAY_IMPULSE, opts: ScanOptions = {}): Generator<void, Section[], void> {
  const { nx, ny, nz } = f;
  const bx = Math.ceil(nx / BS), by = Math.ceil(ny / BS), bz = Math.ceil(nz / BS);
  let sc = scratch.get(f);
  if (!sc) {
    sc = { loc: new Int32Array(bx * by * bz), busy: false };
    scratch.set(f, sc);
  }
  // Zalewanie trzyma `loc` do końca fazy; analiza wołana w międzyczasie bierze drugą tablicę.
  const ownsPrimary = !sc.busy;
  if (ownsPrimary) sc.busy = true;
  else if (!sc.loc2) sc.loc2 = new Int32Array(bx * by * bz);
  const loc = ownsPrimary ? sc.loc : sc.loc2!;
  let work = 0;
  const c = f.cell;
  const dens = f.dens, mat = f.material, grn = f.grain;
  const nxy = nx * ny;
  const soilIdx = materialIndex("soil");
  const rho = new Float64Array(64);
  for (let m = 1; m < rho.length; m++) {
    let id: string;
    try {
      id = materialIdFromIndex(m);
    } catch {
      break;
    }
    rho[m] = materials.get(id)?.densityKgM3 ?? 2000;
  }
  // Ogień: ubytek wytrzymałości z temperatury (tabele `Material.fire`); tablice liczone tylko, gdy pole ma jakiekolwiek nagrzane węzły.
  const heatMap = f.heat && f.heat.size > 0 ? f.heat : null;
  const fireMat = heatMap ? Array.from({ length: 64 }, (_, m) => (m === 0 ? undefined : (() => { try { return materials.get(materialIdFromIndex(m)); } catch { return undefined; } })())) : [];
  const cellMass = (n: number) => rho[mat[n]! < 64 ? mat[n]! : 0]! * c * c * c;

  const anchorPts = opts.anchors?.points ?? null;
  const anchorR2 = (opts.anchors?.radius ?? 0) ** 2;
  // Kody bloku w `loc`: 0 nieznany, -1 pusty, -2 podpora (teren/fundament albo okolica styku), >0 indeks lokalny + 1.
  const touched: number[] = [];
  const evalBlock = (bi: number, bj: number, bk: number): number => {
    let cnt = 0, soil = 0;
    for (let dk = 0; dk < BS; dk++) {
      const k = bk * BS + dk;
      if (k >= nz) break;
      for (let dj = 0; dj < BS; dj++) {
        const j = bj * BS + dj;
        if (j >= ny) break;
        for (let di = 0; di < BS; di++) {
          const i = bi * BS + di;
          if (i >= nx) break;
          const n = i + nx * (j + ny * k);
          if (dens[n]! >= ISO_D) {
            cnt++;
            if (mat[n] === soilIdx) soil++;
          }
        }
      }
    }
    if (cnt < MIN_BLOCK_SOLID) return -1;
    if (anchorPts) {
      const x = (bi * BS + (BS - 1) / 2) * c, y = (bj * BS + (BS - 1) / 2) * c, z = (bk * BS + (BS - 1) / 2) * c;
      for (const a of anchorPts) if ((a.x - x) ** 2 + (a.y - y) ** 2 + (a.z - z) ** 2 <= anchorR2) return -2;
      return 0;
    }
    if (bj * BS <= ANCHOR_J || soil * 2 > cnt) return -2;
    return 0;
  };

  // Zalewanie konstrukcji z okolicy zniszczenia (bloki nie będące podporą).
  const ids: number[] = []; // id globalne bloku
  const nbr: number[] = []; // 6 sąsiadów na blok: indeks lokalny, -1 brak, -2 podpora
  const queue: number[] = [];
  const bi0 = Math.max(0, Math.floor(b.i0 / BS)), bi1 = Math.min(bx - 1, Math.floor(b.i1 / BS));
  const bj0 = Math.max(0, Math.floor(b.j0 / BS)), bj1 = Math.min(by - 1, Math.floor(b.j1 / BS));
  const bk0 = Math.max(0, Math.floor(b.k0 / BS)), bk1 = Math.min(bz - 1, Math.floor(b.k1 / BS));
  const reach = opts.reachBlocks ?? Infinity;
  const rx0 = bi0 - reach, rx1 = bi1 + reach, ry0 = bj0 - reach, ry1 = bj1 + reach, rz0 = bk0 - reach, rz1 = bk1 + reach;
  const reset = () => {
    for (const t of touched) loc[t] = 0;
  };
  const addBlock = (id: number): void => {
    loc[id] = ids.length + 1;
    ids.push(id);
    queue.push(id);
  };
  let overflow = false;
  for (let bk = bk0; bk <= bk1; bk++)
    for (let bj = bj0; bj <= bj1; bj++)
      for (let bi = bi0; bi <= bi1; bi++) {
        const id = bi + bx * (bj + by * bk);
        if (loc[id] !== 0) continue;
        touched.push(id);
        const code = evalBlock(bi, bj, bk);
        if (code < 0) loc[id] = code;
        else addBlock(id);
      }
  const codes = new Int32Array(6); // bufor: kody sąsiadów bieżącego bloku
  for (let qi = 0; qi < queue.length && !overflow; qi++) {
    if (++work >= SLICE_WORK) { work = 0; yield; }
    const id = queue[qi]!;
    const bk = Math.floor(id / (bx * by));
    const rem = id - bk * bx * by;
    const bj = Math.floor(rem / bx);
    const bi = rem - bj * bx;
    // Faza A: kody sąsiadów (nowe bloki tylko oceniamy). -3 = poza polem, 0 = nieznany materiał do dodania, <0 pusty/podpora.
    let root = false;
    for (let d = 0; d < 6; d++) {
      const ni = bi + DI[d]!, nj = bj + DJ[d]!, nk = bk + DK[d]!;
      if (ni < 0 || nj < 0 || nk < 0 || ni >= bx || nj >= by || nk >= bz) { codes[d] = -3; continue; }
      const nid = ni + bx * (nj + by * nk);
      let code = loc[nid]!;
      if (code === 0) {
        touched.push(nid);
        const ev = evalBlock(ni, nj, nk);
        if (ev < 0) { loc[nid] = ev; code = ev; } else code = 0;
      }
      codes[d] = code;
      if (code === -2) root = true;
    }
    // Korzeń (styka się z podporą) daleko od okna zniszczeń: dalej nie zalewamy. Jego kawałki leżą na ścieżce do podpory, która nie
    // przechodzi przez okno, więc nic się tam nie zmieniło; niezalane sąsiedzie traktujemy jak podporę (koszt zalewania płyty na gruncie).
    const far = root && (bi < bi0 - ROOT_REACH_BLOCKS || bi > bi1 + ROOT_REACH_BLOCKS || bj < bj0 - ROOT_REACH_BLOCKS || bj > bj1 + ROOT_REACH_BLOCKS || bk < bk0 - ROOT_REACH_BLOCKS || bk > bk1 + ROOT_REACH_BLOCKS);
    // Faza B: wpisy sąsiadów i dodanie nowych bloków.
    for (let d = 0; d < 6; d++) {
      let code = codes[d]!;
      if (code === -3) { nbr.push(-1); continue; }
      if (code === 0) {
        const ni = bi + DI[d]!, nj = bj + DJ[d]!, nk = bk + DK[d]!;
        const nid = ni + bx * (nj + by * nk);
        code = loc[nid]!;
        if (code === 0) {
          const outside = ni < rx0 || ni > rx1 || nj < ry0 || nj > ry1 || nk < rz0 || nk > rz1;
          if (far || outside) { nbr.push(-2); continue; } // poza zasięgiem: materiał uznajemy za podparty
          addBlock(nid);
          code = ids.length;
          if (ids.length > MAX_BLOCKS) overflow = true;
        }
      }
      nbr.push(code > 0 ? code - 1 : code === -2 ? -2 : -1);
    }
  }
  reset();
  if (ownsPrimary) sc.busy = false;
  if (overflow || ids.length === 0) return [];
  const n = ids.length;

  // Dane bloków: współrzędne, liczba pełnych punktów, masa.
  const bc = [new Int32Array(n), new Int32Array(n), new Int32Array(n)];
  const cnt = new Float32Array(n); // ułamek wypełnienia bloku: suma `nodeFill` pełnych punktów (blacha cieńsza niż komórka liczy się ułamkiem)
  const bmass = new Float64Array(n);
  const bmat = new Uint8Array(n);
  const bmat2 = new Uint8Array(n); // drugi co do liczności materiał bloku (np. pręt stali w betonie): przekrój złożony widzi oba
  const bcnt2 = new Float32Array(n);
  const bgr = new Uint8Array(n);
  const bdmg = new Float32Array(n); // suma uszkodzeń pełnych punktów bloku (0..cnt)
  const bhot = new Float32Array(n); // suma ubytku wytrzymałości od temperatury (0..cnt)
  const bhotE = new Float32Array(n); // suma ubytku modułu sprężystości od temperatury (k_E,θ; 0..cnt)
  const dmgArr = f.damage;
  for (let L = 0; L < n; L++) {
    if (++work >= SLICE_WORK) { work = 0; yield; }
    const id = ids[L]!;
    const bk = Math.floor(id / (bx * by));
    const rem = id - bk * bx * by;
    const bj = Math.floor(rem / bx);
    const bi = rem - bj * bx;
    bc[0]![L] = bi; bc[1]![L] = bj; bc[2]![L] = bk;
    let cn = 0, ms = 0, domM = 0, domG = 0, dsum = 0, hsum = 0, hsumE = 0;
    let u1 = 0, c1 = 0, u2 = 0, c2 = 0, u3 = 0, c3 = 0; // materiały w bloku (do trzech różnych) i liczba punktów każdego
    for (let dk = 0; dk < BS; dk++)
      for (let dj = 0; dj < BS; dj++)
        for (let di = 0; di < BS; di++) {
          const i = bi * BS + di, j = bj * BS + dj, k = bk * BS + dk;
          if (i >= nx || j >= ny || k >= nz) continue;
          const q = i + nx * (j + ny * k);
          if (dens[q]! >= ISO_D) {
            // Ułamek objętości komórki (1 dla pełnych węzłów; blacha 2 mm w komórce 2,5 cm ma 0,08): pole przekroju, masa i uszkodzenia liczą się z niego.
            const fl = dens[q]! >= D_ONE ? 1 : f.nodeFill(i, j, k);
            cn += fl;
            ms += cellMass(q) * fl;
            if (dmgArr) dsum += (dmgArr.get(q) / 255) * fl;
            const mq = mat[q]!;
            if (heatMap) { const th = heatMap.get(q); if (th !== undefined) { hsum += (1 - fireStrengthFactor(fireMat[mq], th)) * fl; hsumE += (1 - fireYoungFactor(fireMat[mq], th)) * fl; } }
            if (!domM) {
              domM = mq;
              domG = grn.get(q);
            }
            if (mq === u1 || !u1) { u1 = mq; c1 += fl; } else if (mq === u2 || !u2) { u2 = mq; c2 += fl; } else { u3 = mq; c3 += fl; }
          }
        }
    // Materiał główny bloku = najliczniejszy (przy remisie pierwszy); drugi najliczniejszy trafia do bmat2, trzeci doliczany do głównego.
    void u3;
    let pm = u1, pc = c1, sm = u2, sc = c2;
    if (sc > pc) { pm = u2; pc = c2; sm = u1; sc = c1; }
    if (c3 > 0) { if (c3 > sc && c3 > pc) { sm = pm; sc = pc; pm = u3; pc = c3; } else pc += c3; }
    bmat[L] = pm || domM;
    bmat2[L] = sc > 0 ? sm : 0;
    bcnt2[L] = sc;
    bgr[L] = domG;
    cnt[L] = cn;
    bmass[L] = ms;
    bdmg[L] = dsum;
    bhot[L] = hsum;
    bhotE[L] = hsumE;
  }
  const touchesAnchor = new Uint8Array(n);
  for (let L = 0; L < n; L++) for (let d = 0; d < 6; d++) if (nbr[L * 6 + d] === -2) touchesAnchor[L] = 1;

  // Odległość (w blokach, po konstrukcji) od podpory: fronty tej odległości to przekroje wzdłuż rzeczywistej drogi obciążenia,
  // także ukośne i w całej konstrukcji, nie tylko w oknie wokół ostatniego trafienia ani w płaszczyznach osi siatki.
  const dist = new Int32Array(n).fill(-1);
  const order = new Int32Array(n);
  let qt = 0;
  for (let L = 0; L < n; L++)
    if (touchesAnchor[L]) {
      dist[L] = 0;
      order[qt++] = L;
    }
  for (let qh = 0; qh < qt; qh++) {
    if (++work >= SLICE_WORK * 4) { work = 0; yield; }
    const L = order[qh]!;
    for (let d = 0; d < 6; d++) {
      const M = nbr[L * 6 + d]!;
      if (M >= 0 && dist[M]! < 0) {
        dist[M] = dist[L]! + 1;
        order[qt++] = M;
      }
    }
  }
  if (qt === 0) return [];
  const maxD = dist[order[qt - 1]!]!;
  const starts = new Int32Array(maxD + 2);
  for (let q = 0; q < qt; q++) starts[dist[order[q]!]! + 1]!++;
  for (let d = 0; d <= maxD; d++) starts[d + 1] = starts[d + 1]! + starts[d]!;

  // Zamiatanie od najdalszych bloków ku podporze (union-find): na poziomie d części konstrukcji o odległości > d to kawałki,
  // a przekrój to blok-y poziomu d przylegające do kawałka. Na każdym poziomie liczymy naprężenie od ciężaru kawałka w tym przekroju.
  const parent = new Int32Array(n);
  const cmass = new Float64Array(n), csx = new Float64Array(n), csy = new Float64Array(n), csz = new Float64Array(n);
  const cy0 = new Int32Array(n), cy1 = new Int32Array(n);
  const clo = [new Int32Array(n), new Int32Array(n), new Int32Array(n)], chi = [new Int32Array(n), new Int32Array(n), new Int32Array(n)]; // obwiednia kawałka (bloki)
  for (let L = 0; L < n; L++) {
    parent[L] = L;
    cmass[L] = bmass[L]!;
    csx[L] = bmass[L]! * (bc[0]![L]! * BS + (BS - 1) / 2);
    csy[L] = bmass[L]! * (bc[1]![L]! * BS + (BS - 1) / 2);
    csz[L] = bmass[L]! * (bc[2]![L]! * BS + (BS - 1) / 2);
    cy0[L] = bc[1]![L]!;
    cy1[L] = bc[1]![L]!;
    for (let a = 0; a < 3; a++) { clo[a]![L] = bc[a]![L]!; chi[a]![L] = bc[a]![L]!; }
  }
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const union = (a: number, b2: number): void => {
    a = find(a);
    b2 = find(b2);
    if (a === b2) return;
    parent[b2] = a;
    cmass[a] = cmass[a]! + cmass[b2]!;
    csx[a] = csx[a]! + csx[b2]!;
    csy[a] = csy[a]! + csy[b2]!;
    csz[a] = csz[a]! + csz[b2]!;
    cy0[a] = Math.min(cy0[a]!, cy0[b2]!);
    cy1[a] = Math.max(cy1[a]!, cy1[b2]!);
    for (let k = 0; k < 3; k++) { clo[k]![a] = Math.min(clo[k]![a]!, clo[k]![b2]!); chi[k]![a] = Math.max(chi[k]![a]!, chi[k]![b2]!); }
  };
  /**
   * Długość członka ściskanego (m), AF1: od przekroju warstwami bloków wzdłuż osi normalnej w obie strony (w głąb kawałka i w głąb reszty), dopóki
   * warstwa ma materiał i liczba węzłów w niej nie przekracza `MEMBER_END_AREA_RATIO`× węzłów przekroju. Dalej jest nasadka, płyta, węzeł
   * albo podpora: końce członka (przegubowe, K = 1). Warstwę zbieramy od bloków poprzedniej warstwy przez sąsiada wzdłuż osi i dalej bocznie
   * w tej samej warstwie (żeby nasadkę szerszą od pręta było widać). Tylko dla normalnych zbliżonych do osi siatki; dla ukośnych null.
   */
  // Znaczniki przejść warstw (numer przejścia zamiast zbioru): jedna tablica na skan.
  const walkMark = new Int32Array(n);
  let walkGen = 0;
  /**
   * Ułamek grubości warstwy bloków (wzdłuż osi normalnej), w którym przekrój ma materiał: stopa deski stojąca w połowie bloku ma połowę węzłów następnej
   * warstwy, choć przekrój jest ten sam.
   */
  const layerFill = (st: Stat, nrm: number[]): number => {
    let ax = 0;
    for (let a = 1; a < 3; a++) if (Math.abs(nrm[a]!) > Math.abs(nrm[ax]!)) ax = a;
    let rows = 0;
    for (const bl of st.blocks) {
      for (let q = 0; q < BS ** 3; q++) {
        const o = [q % BS, Math.floor(q / BS) % BS, Math.floor(q / (BS * BS))];
        const i = bc[0]![bl]! * BS + o[0]!, j = bc[1]![bl]! * BS + o[1]!, k = bc[2]![bl]! * BS + o[2]!;
        if (i < nx && j < ny && k < nz && dens[i + nx * (j + ny * k)]! >= ISO_D) rows |= 1 << o[ax]!;
      }
      if (rows === (1 << BS) - 1) return 1;
    }
    let c1 = 0;
    for (let b = 0; b < BS; b++) c1 += (rows >> b) & 1;
    return Math.max(1, c1) / BS;
  };
  const memberLength = (st: Stat, nrm: number[], fill = 1): number | null => {
    let ax = 0;
    for (let a = 1; a < 3; a++) if (Math.abs(nrm[a]!) > Math.abs(nrm[ax]!)) ax = a;
    if (Math.abs(nrm[ax]!) < 0.9) return null;
    const limit = (MEMBER_END_AREA_RATIO * st.cnt) / fill;
    const walk = (e: number): number => {
      let frontier = st.blocks;
      const g = ++walkGen;
      for (const L of st.blocks) walkMark[L] = g;
      let len = 0;
      while (len < 2000) {
        const next: number[] = [];
        let cells = 0;
        for (const L of frontier) {
          const M = nbr[L * 6 + e]!;
          if (M >= 0 && walkMark[M] !== g) { walkMark[M] = g; next.push(M); cells += cnt[M]!; }
        }
        // Boczne poszerzenie warstwy (nasadka, płyta): do przekroczenia limitu.
        for (let x = 0; x < next.length && cells <= limit; x++) {
          const L = next[x]!;
          for (let e2 = 0; e2 < 6 && cells <= limit; e2++) {
            if (e2 >> 1 === ax) continue;
            const M = nbr[L * 6 + e2]!;
            if (M >= 0 && walkMark[M] !== g) { walkMark[M] = g; next.push(M); cells += cnt[M]!; }
          }
        }
        if (next.length === 0 || cells > limit) break;
        len++;
        frontier = next;
      }
      return len;
    };
    return (walk(ax * 2) + walk(ax * 2 + 1) + 1) * BS * c;
  };
  /**
   * Najmniejszy promień bezwładności przekroju (m), AF1: r_min = √(λ_min(I)/A) z rozkładu węzłów przekroju w płaszczyźnie prostopadłej do normalnej
   * (węzły częściowe ważone ułamkiem wypełnienia), plus własny moment komórki c²/12. Nie z obwiedni bloków: słup 5×5 cm na granicy bloków zajmuje
   * 2×2 bloki, a obwiednia dawała r o połowę za małe (σ_E 4× za małe).
   */
  const minRadius = (st: Stat, nrm: number[]): number => {
    const a = Math.abs(nrm[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = [nrm[1]! * a[2]! - nrm[2]! * a[1]!, nrm[2]! * a[0]! - nrm[0]! * a[2]!, nrm[0]! * a[1]! - nrm[1]! * a[0]!];
    const un = Math.hypot(u[0]!, u[1]!, u[2]!) || 1;
    u[0] = u[0]! / un; u[1] = u[1]! / un; u[2] = u[2]! / un;
    const v = [nrm[1]! * u[2]! - nrm[2]! * u[1]!, nrm[2]! * u[0]! - nrm[0]! * u[2]!, nrm[0]! * u[1]! - nrm[1]! * u[0]!];
    let sw = 0, su = 0, sv = 0, suu = 0, svv = 0, suv = 0;
    for (const bl of st.blocks) {
      const bi = bc[0]![bl]!, bj = bc[1]![bl]!, bk = bc[2]![bl]!;
      for (let dk = 0; dk < BS; dk++)
        for (let dj = 0; dj < BS; dj++)
          for (let di = 0; di < BS; di++) {
            const i = bi * BS + di, j = bj * BS + dj, k = bk * BS + dk;
            if (i >= nx || j >= ny || k >= nz) continue;
            const q = k * nx * ny + j * nx + i, dv = dens[q]! / D_ONE;
            if (dv < ISO) continue;
            const w = dv >= 1 ? 1 : f.nodeFill(i, j, k);
            const pu = (i * u[0]! + j * u[1]! + k * u[2]!) * c, pv = (i * v[0]! + j * v[1]! + k * v[2]!) * c;
            sw += w; su += w * pu; sv += w * pv; suu += w * pu * pu; svv += w * pv * pv; suv += w * pu * pv;
          }
    }
    if (sw <= 0) return BS * c * 0.14;
    const mu = su / sw, mv = sv / sw;
    const cuu = suu / sw - mu * mu, cvv = svv / sw - mv * mv, cuv = suv / sw - mu * mv;
    const lmin = (cuu + cvv) / 2 - Math.sqrt(((cuu - cvv) / 2) ** 2 + cuv * cuv);
    return Math.sqrt(Math.max(0, lmin) + (c * c) / 12);
  };
  /** Para materiałów → nośność styku (Pa), z pamięcią podręczną: styk liczony na poziomie komórek. */
  const jointPaCache = new Map<number, number>();
  const jointPa = (a: number, b: number): number => {
    const key = a * 256 + b;
    let v = jointPaCache.get(key);
    if (v === undefined) { v = connectionSpec(materials.get(materialIdFromIndex(a || 1)), materials.get(materialIdFromIndex(b || 1))).tensionPa; jointPaCache.set(key, v); jointPaCache.set(b * 256 + a, v); }
    return v;
  };
  /** Para materiałów → przyczepność na bocznej powierzchni osadzenia (Pa, `bondPa`, AF6). */
  const bondPaCache = new Map<number, number>();
  const bondPa = (a: number, b: number): number => {
    const key = a * 256 + b;
    let v = bondPaCache.get(key);
    if (v === undefined) { v = connectionSpec(materials.get(materialIdFromIndex(a || 1)), materials.get(materialIdFromIndex(b || 1))).bondPa; bondPaCache.set(key, v); bondPaCache.set(b * 256 + a, v); }
    return v;
  };
  /**
   * Lico przekroju (blok `bl`) przy bloku kawałka `m` w kierunku `e`: zapamiętuje pary komórek (przekrój, kawałek) po obu stronach lica, w których jest materiał.
   * Klasyfikacja (`classifyFace`) odbywa się przy sprawdzaniu przekroju, gdy znany jest jego kształt.
   */
  const faceCells = (st: Stat, bl: number, e: number): void => {
    const di = DI[e]!, dj = DJ[e]!, dk = DK[e]!;
    const bi = bc[0]![bl]!, bj = bc[1]![bl]!, bk = bc[2]![bl]!;
    for (let w = 0; w < BS; w++)
      for (let u = 0; u < BS; u++) {
        const ci = di !== 0 ? (di > 0 ? BS - 1 : 0) : u, cj = dj !== 0 ? (dj > 0 ? BS - 1 : 0) : (di !== 0 ? u : w), ck = dk !== 0 ? (dk > 0 ? BS - 1 : 0) : w;
        const i = bi * BS + ci, j = bj * BS + cj, k = bk * BS + ck;
        const i2 = i + di, j2 = j + dj, k2 = k + dk;
        if (i >= nx || j >= ny || k >= nz || i2 < 0 || j2 < 0 || k2 < 0 || i2 >= nx || j2 >= ny || k2 >= nz) continue;
        const q = i + nx * (j + ny * k), q2 = i2 + nx * (j2 + ny * k2);
        if (dens[q]! < ISO_D || dens[q2]! < ISO_D) continue;
        st.faces.push(q, e);
      }
  };
  /**
   * Klasyfikacja kolumn komórek na licu przekroju wzdłuż kierunku `e` (od przekroju ku kawałkowi). Pierwsza zmiana materiału w kolumnie, w głąb przekroju lub
   * kawałka na odcinku `depth` komórek (grubość schodkowego/ukośnego frontu + blok), to styk w szeregu (rządzi najsłabsze ogniwo: nośność łączników);
   * kolumna z ciągłym materiałem kawałka to układ równoległy (pręt w ścianie). Ciągły materiał reszty nie jest drogą obciążenia kawałka i nie liczy się.
   */
  const classifyFace = (st: Stat, e: number, fragMat: number, depth: number): { same: number; joint: number; jointPa: number; pullPa: number; pullCols: number; pullFacePa: number } => {
    const di = DI[e]!, dj = DJ[e]!, dk = DK[e]!;
    let same = 0, joint = 0, jointPaSum = 0, pullPaSum = 0, pullCols = 0, pullFaceSum = 0;
    // Boczne lica kolumny (cztery kierunki prostopadłe do `e`): sąsiad z innego materiału daje przyczepność (`bondMPa`; dla par bez danych 0).
    const side = [0, 1, 2, 3, 4, 5].filter((s2) => DI[s2]! * di + DJ[s2]! * dj + DK[s2]! * dk === 0);
    /** Materiał sąsiada innego niż `ref` przy boku `s2` komórki (a, b, cc) albo −1. */
    const sideMat = (a: number, b: number, cc: number, s2: number, ref: number): number => {
      const la = a + DI[s2]!, lb = b + DJ[s2]!, lc = cc + DK[s2]!;
      if (la < 0 || lb < 0 || lc < 0 || la >= nx || lb >= ny || lc >= nz) return -1;
      const lq = la + nx * (lb + ny * lc);
      return dens[lq]! < ISO_D || mat[lq] === ref ? -1 : mat[lq]!;
    };
    const embeddedAt = (i0: number, j0: number, k0: number, off: number, ref: number): boolean => {
      for (const s2 of side) if (sideMat(i0 + off * di, j0 + off * dj, k0 + off * dk, s2, ref) >= 0) return true;
      return false;
    };
    const sideBond = (i0: number, j0: number, k0: number, sg: number, len: number, ref: number): number => {
      let bond = 0;
      for (let t = 0; t < len; t++)
        for (const s2 of side) { const mm = sideMat(i0 + sg * t * di, j0 + sg * t * dj, k0 + sg * t * dk, s2, ref); if (mm >= 0) bond += bondPa(ref, mm); }
      return bond;
    };
    for (let x = 0; x < st.faces.length; x += 2) {
      if (st.faces[x + 1] !== e) continue;
      const q = st.faces[x]!;
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      const ref = mat[q]!;
      let pa = Infinity, pull = Infinity, pullFace = 0;
      const scan = (i0: number, j0: number, k0: number, sg: number): void => {
        // AF6: element osadzony w innym materiale (pręt w betonie) trzyma się też przyczepnością na bocznych licach kolumny aż do styku czołowego:
        // τ_b · c² na każde boczne lico z materiałem o `bondPa` > 0, przeliczone na pole lica przekroju (c²), więc suma po kolumnach = τ_b · obwód · długość.
        // Poza `depth` kolumna idzie dalej tylko, dopóki jest osadzona (ma boczne lico z innym materiałem): pręt wpuszczony głęboko w beton.
        // Boki liczymy dopiero po dojściu do styku (`sideBond`): kolumna, która kończy się pustką albo ciągnie dalej w tym samym materiale, nie daje
        // nic, a stanowi prawie wszystkie (liczenie boków każdej komórki zajmowało 12% czasu fizyki po serii TBG-7V).
        const pullable = sg < 0 && ref === fragMat; // osadzony materiał kawałka, po stronie podpory
        for (let t = 0; t < MAX_EMBED_CELLS; t++) {
          if (t >= depth && (!pullable || (t > 0 && !embeddedAt(i0, j0, k0, sg * (t - 1), ref)))) return; // poprzednia komórka nie miała bocznego lica z innym materiałem: koniec osadzenia
          const a = i0 + sg * t * di, b = j0 + sg * t * dj, cc = k0 + sg * t * dk;
          if (a < 0 || b < 0 || cc < 0 || a >= nx || b >= ny || cc >= nz) return;
          const qq = a + nx * (b + ny * cc);
          if (dens[qq]! < ISO_D) return;
          if (mat[qq] === ref) continue;
          // Styk w zasięgu lica (do `depth`): połączenie przekroju jak dotąd. Dalej, w osadzeniu: osobne kryterium wyrwania (tylko siła osiowa),
          // bo moment pręta wbitego w ścianę przenosi docisk do betonu, a nie przyczepność.
          const face = jointPa(ref, mat[qq]!), bond = sideBond(i0, j0, k0, sg, t, ref);
          if (t < depth) pa = Math.min(pa, face + bond);
          else { pull = Math.min(pull, face + bond); pullFace = face; }
          return;
        }
      };
      scan(i, j, k, -1);
      scan(i + di, j + dj, k + dk, 1);
      if (pa === Infinity) { if (ref === fragMat) same++; } else { joint++; jointPaSum += pa; }
      if (pull !== Infinity) { pullCols++; pullPaSum += pull; pullFaceSum += pullFace; }
    }
    return { same, joint, jointPa: jointPaSum, pullPa: pullPaSum, pullCols, pullFacePa: pullFaceSum };
  };
  const added = new Uint8Array(n);
  interface Stat { last: number; cnt: number; sx: number; sy: number; sz: number; lo: number[]; hi: number[]; nx: number; ny: number; nz: number; mats: Map<number, number>; grains: number[]; hot: number; hotE: number; dmg: number; /** pierwszy blok kawałka przy przekroju i liczba różnych bloków przekroju */ seed: number; nb: number; /** bloki przekroju (różne) */ blocks: number[]; /** materiały bloków kawałka przylegających do przekroju (strona oderwana): styk dwóch różnych materiałów to połączenie, nie lity materiał */ frag: Map<number, number>; /** lica przekroju przy kawałku na poziomie komórek (2,5 cm): pary (indeks komórki przekroju, kierunek) */ faces: number[] }
  interface Cand { seed: number; d: number; ratio: number; neck: Neck; mass: number }
  const cands: Cand[] = [];
  /** Dołącza blok przekroju do statystyk przekroju (pole, środek, obwiednia, materiały, słoje, uszkodzenie). */
  const addSectionBlock = (st: Stat, bl: number): void => {
    st.last = bl;
    st.nb++;
    st.blocks.push(bl);
    const w = cnt[bl]!;
    const px = bc[0]![bl]! * BS + (BS - 1) / 2, py = bc[1]![bl]! * BS + (BS - 1) / 2, pz = bc[2]![bl]! * BS + (BS - 1) / 2;
    st.cnt += w; st.sx += w * px; st.sy += w * py; st.sz += w * pz;
    st.lo[0] = Math.min(st.lo[0]!, px); st.hi[0] = Math.max(st.hi[0]!, px);
    st.lo[1] = Math.min(st.lo[1]!, py); st.hi[1] = Math.max(st.hi[1]!, py);
    st.lo[2] = Math.min(st.lo[2]!, pz); st.hi[2] = Math.max(st.hi[2]!, pz);
    const w2 = bmat2[bl] ? Math.min(w, bcnt2[bl]!) : 0;
    st.mats.set(bmat[bl]!, (st.mats.get(bmat[bl]!) ?? 0) + (w - w2));
    if (w2 > 0) st.mats.set(bmat2[bl]!, (st.mats.get(bmat2[bl]!) ?? 0) + w2);
    st.grains[bgr[bl]!]! += w;
    st.dmg += bdmg[bl]!;
    st.hot += bhot[bl]!;
    st.hotE += bhotE[bl]!;
  };
  /**
   * Wysokość zastępcza przekroju (m, do Z = A·h/6), gdy węzły przekroju są tylko częściowo wypełnione (blacha cieńsza niż komórka):
   * h = 6·I/(e_max·A) z rzeczywistych ułamków i zasięgów węzłów (`nodeFill`, `nodeExtent` wzdłuż kierunku zginania `dx`), bezwzględnie (AF5).
   * Wcześniej był to iloraz do h z pełnych węzłów (jedna warstwa = 2,5 cm) mnożony przez wysokość z obwiedni bloku (5 cm): blacha miała Z 2× za duże.
   * Dla przekroju z samych pełnych węzłów null: zostaje wysokość z obwiedni razy współczynnik kształtu z bloków (`blockShape`).
   * Zwraca współczynnik kształtu (jak `blockShape`) i rozpiętość rozkładu `span` (m): wysokość = kształt × min(obwiednia, span), więc blacha
   * cieńsza niż komórka ma swoją grubość, a schodki ukośnego frontu (rozpiętość węzłów większa niż obwiednia) nie zawyżają Z.
   */
  type SideDepth = { /** po stronie rozciąganej (−d) */ t: number; /** po stronie ściskanej (+d) */ c: number };
  const thinDepthM = (st: Stat, dx: number[]): (SideDepth & { span: number }) | null => {
    let partial = false;
    const ds: number[] = [], as: number[] = [], es: number[] = [];
    for (const bl of st.blocks) {
      const bi = bc[0]![bl]!, bj = bc[1]![bl]!, bk = bc[2]![bl]!;
      for (let dk = 0; dk < BS; dk++)
        for (let dj = 0; dj < BS; dj++)
          for (let di = 0; di < BS; di++) {
            const i = bi * BS + di, j = bj * BS + dj, k = bk * BS + dk;
            if (i >= nx || j >= ny || k >= nz) continue;
            const v = dens[k * nx * ny + j * nx + i]! / D_ONE;
            if (v < ISO) continue;
            if (v < 1) partial = true;
            ds.push(i * dx[0]! + j * dx[1]! + k * dx[2]!);
            as.push(v >= 1 ? 1 : f.nodeFill(i, j, k));
            // Rzut węzła na d: kafel Σ|d_a|·zasięg_a (pełny węzeł: zasięg 1 w każdej osi), więc schodki pełnych węzłów wypełniają rozpiętość równomiernie.
            es.push(v >= 1 ? Math.abs(dx[0]!) + Math.abs(dx[1]!) + Math.abs(dx[2]!) : Math.max(1e-3, Math.abs(dx[0]!) * f.nodeExtent(i, j, k, v, 0) + Math.abs(dx[1]!) * f.nodeExtent(i, j, k, v, 1) + Math.abs(dx[2]!) * f.nodeExtent(i, j, k, v, 2)));
          }
    }
    if (!partial) return null;
    let sa = 0, sd = 0;
    for (let x = 0; x < ds.length; x++) { sa += as[x]!; sd += as[x]! * ds[x]!; }
    if (sa <= 0) return null;
    const mean = sd / sa;
    let inertia = 0, eT = 0, eC = 0;
    for (let x = 0; x < ds.length; x++) {
      const e = es[x]!, off = ds[x]! - mean;
      inertia += as[x]! * (off * off + (e * e) / 12);
      eT = Math.max(eT, -off + e / 2);
      eC = Math.max(eC, off + e / 2);
    }
    const span = eT + eC;
    return { t: (6 * inertia) / Math.max(eT * sa * span, 1e-9), c: (6 * inertia) / Math.max(eC * sa * span, 1e-9), span: span * c };
  };
  /**
   * Współczynnik kształtu przekroju z rozkładu bloków (gdy przekrój nie ma węzłów częściowych; wtedy dokładnie liczy `thinDepthM`): wysokość zastępcza
   * 6·I/(A·e) rozkładu bloków przez rozpiętość tego rozkładu wzdłuż d, osobno po stronie rozciąganej i ściskanej. Pełny prostokąt daje 1 (także na
   * ukośnym froncie: blok to kafel o rzucie BS·Σ|d_a|, schodki kafli wypełniają rozpiętość równomiernie, więc artefakt siatki się znosi), przekrój pusty
   * w środku więcej (cienka skrzynka: 2), teownik po stronie półki więcej, po stronie środnika mniej. Mnożony przez wysokość z obwiedni.
   * Zgłoszenie 2026-12-23: pierścień ścian domu 10,4 t liczony jak prostokąt (Z = A·h/6) dawał rozciąganie na podstawie ścian i zawias przy stosunku 0,5,
   * choć mimośród 1,1 m mieści się w rdzeniu pierścienia.
   */
  const blockShape = (st: Stat, dx: number[]): SideDepth => {
    let sa = 0, sd = 0;
    for (const bl of st.blocks) {
      const w = cnt[bl]!, d = (bc[0]![bl]! * dx[0]! + bc[1]![bl]! * dx[1]! + bc[2]![bl]! * dx[2]!) * BS;
      sa += w; sd += w * d;
    }
    if (sa <= 0) return { t: 1, c: 1 };
    const mean = sd / sa, e = Math.max(1e-6, BS * (Math.abs(dx[0]!) + Math.abs(dx[1]!) + Math.abs(dx[2]!)));
    let inertia = 0, eT = 0, eC = 0;
    for (const bl of st.blocks) {
      const w = cnt[bl]!, off = (bc[0]![bl]! * dx[0]! + bc[1]![bl]! * dx[1]! + bc[2]![bl]! * dx[2]!) * BS - mean;
      inertia += w * (off * off + (e * e) / 12);
      eT = Math.max(eT, -off + e / 2);
      eC = Math.max(eC, off + e / 2);
    }
    const span = eT + eC;
    return { t: (6 * inertia) / Math.max(eT * sa * span, 1e-9), c: (6 * inertia) / Math.max(eC * sa * span, 1e-9) };
  };
  /** Sprawdzenie przekroju: siły (reakcja `fr` reszty na kawałek, moment `mv` wokół środka przekroju) → naprężenia, wytrzymałość, iloraz. Wspólne dla frontów i przekrojów rozpiętości. */
  const cutCheck = (st: Stat, nrm0: number[], fr: number[], mv: number[], area: number, r: number, d: number) => {
    // Styk dwóch różnych materiałów (dach na murze, mur na płycie, tynk na cegle) trzyma się łącznikami, nie wytrzymałością materiału: `data/connections.json`.
    // Tylko lica poprzeczne do przekroju (kierunek drogi obciążenia): lica boczne nie przenoszą siły osiowej. Kolumny z ciągłym materiałem niosą siłę kawałka
    // tylko wtedy, gdy to materiał samego kawałka (pręt w ścianie); ciągły materiał reszty (beton wokół pręta w bloku mieszanym) nie jest drogą jego obciążenia.
    let fragDom0 = 0, fragBest0 = -1;
    for (const [mi, w] of st.frag) if (w > fragBest0) { fragBest0 = w; fragDom0 = mi; }
    // Kolumny biegną wzdłuż osi najbliższej normalnej przekroju (przekrój ukośny: kolumny przecinają styk wzdłuż tej osi).
    let ax = 0;
    for (let a = 1; a < 3; a++) if (Math.abs(nrm0[a]!) > Math.abs(nrm0[ax]!)) ax = a;
    const eFace = ax * 2 + (nrm0[ax]! > 0 ? 1 : 0);
    const depthCells = Math.ceil(st.hi[ax]! - st.lo[ax]!) + BS;
    const fc = classifyFace(st, eFace, fragDom0, depthCells);
    const fsame = fc.same, fjoint = fc.joint, fjointPa = fc.jointPa;
    // Przekrój, który jest głównie stykiem dwóch materiałów (więcej komórek styku niż ciągłego materiału), leży w płaszczyźnie lic komórek tego styku,
    // a nie w uśrednionej normalnej frontu odległości. Front w uszkodzonej konstrukcji obchodzi otwory bokiem i jego normalna się przechyla: dom z bali
    // na płycie (styk drewno–beton, poziomy) dostawał normalną odchyloną o 35°, a z nią „ścinanie” W·sin 35° i poślizg przy stosunku 0,5 (zgłoszenie
    // 2026-12-23, raport oderwania). Na styku płaszczyzną poślizgu i rozciągania jest płaszczyzna lic.
    const nrm = fjoint > fsame ? [ax === 0 ? Math.sign(nrm0[0]!) : 0, ax === 1 ? Math.sign(nrm0[1]!) : 0, ax === 2 ? Math.sign(nrm0[2]!) : 0] : nrm0;
    // Wytrzymałość: materiał nietknięty, osłabiony tylko uszkodzeniem z pola (`st.dmg`: wybuch, spękania wokół tunelu pocisku), AF2.
    const axial = fr[0]! * nrm[0]! + fr[1]! * nrm[1]! + fr[2]! * nrm[2]!; // rozciąga, gdy reakcja ma składową wzdłuż n (ku reszcie)
    const shear = Math.hypot(fr[0]! - axial * nrm[0]!, fr[1]! - axial * nrm[1]!, fr[2]! - axial * nrm[2]!);
    const mn = mv[0]! * nrm[0]! + mv[1]! * nrm[1]! + mv[2]! * nrm[2]!;
    const mb = [mv[0]! - mn * nrm[0]!, mv[1]! - mn * nrm[1]!, mv[2]! - mn * nrm[2]!];
    const moment = Math.hypot(mb[0]!, mb[1]!, mb[2]!);
    // Wysokość przekroju w płaszczyźnie zginania (wzdłuż d = n × m) i szerokość (wzdłuż m), z obwiedni przekroju.
    let mx = moment > 1e-9 ? [mb[0]! / moment, mb[1]! / moment, mb[2]! / moment] : [1, 0, 0];
    if (moment <= 1e-9) mx = Math.abs(nrm[0]!) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    const dx = [nrm[1]! * mx[2]! - nrm[2]! * mx[1]!, nrm[2]! * mx[0]! - nrm[0]! * mx[2]!, nrm[0]! * mx[1]! - nrm[1]! * mx[0]!];
    let depth = BS * c, wid = BS * c;
    for (let a = 0; a < 3; a++) {
      const ext = (st.hi[a]! - st.lo[a]!) * c;
      depth += Math.abs(dx[a]!) * ext;
      wid += Math.abs(mx[a]!) * ext;
    }
    // Wysokość zastępcza do modułu zginania: z rzeczywistego rozkładu węzłów przekroju (moment bezwładności I wokół osi obojętnej, Z = I/e_max), a nie z obwiedni
    // prostokąta: cienka blacha (grubość < komórka), rura i pręt okrągły dają właściwe Z. Dla pełnego prostokąta jest to ta sama wysokość co obwiednia.
    // Węzły częściowe: dokładnie na poziomie węzłów (`thinDepthM`; bez przycinania do obwiedni), inaczej obwiednia razy współczynnik kształtu
    // z rozkładu bloków (`blockShape`): przekrój pusty w środku ma wysokość zastępczą większą niż obwiednia, pełny prostokąt tę samą.
    // Strona rozciągana to −d (środek masy kawałka leży po stronie +d: wspornik w +x ma d = −y, rozciąganie u góry), więc przekrój niesymetryczny
    // (wąski filar daleko od szerokiego, krater od spodu) dostaje osobno e_t i e_c. Front bez kierunku (lica z przeciwnych stron znoszą się:
    // normalna zerowa) nie ma kierunku zginania: zostaje obwiednia.
    let compDepth: number | undefined;
    if (Math.hypot(dx[0]!, dx[1]!, dx[2]!) > 0.5) {
      const thin = thinDepthM(st, dx);
      const k = thin ?? blockShape(st, dx);
      const h = thin ? Math.min(depth, thin.span) : depth;
      const sd = { t: h * k.t, c: h * k.c };
      depth = sd.t;
      compDepth = sd.c;
    }
    let dominant = 0, best = -1;
    for (const [m, w] of st.mats) if (w > best) { best = w; dominant = m; }
    let grain = 0;
    for (let g = 1; g < 5; g++) if (st.grains[g]! > st.grains[grain]!) grain = g;
    const normal = { x: nrm[0]!, y: nrm[1]!, z: nrm[2]! };
    const m = materials.get(materialIdFromIndex(dominant || 1));
    // Rozciąganie/zginanie, zgniatanie i poślizg: jedno sprawdzenie przekroju (core/section.ts).
    let fcSum = 0;
    for (const [mi, w] of st.mats) fcSum += w * sectionCompStrengthPa(materials.get(materialIdFromIndex(mi || 1)), grain, normal);
    const parts = [...st.mats].map(([mi, w]) => ({ m: materials.get(materialIdFromIndex(mi || 1)), weight: w }));
    // Temperatura: średni ubytek wytrzymałości w przekroju (stal 600 °C traci 53%, beton 500 °C 40%) obniża rozciąganie, ściskanie i wyboczenie.
    const keep = 1 - Math.min(1, st.hot / st.cnt);
    fcSum *= keep;
    let tens = compositeTensionPa(parts, grain, normal, st.dmg / st.cnt) * keep;
    if (fsame + fjoint > 0) {
      // Styk na poziomie komórek lica: komórki z ciągłym materiałem niosą wytrzymałością materiału, komórki ze stykiem różnych materiałów nośnością łączników.
      if (fjoint > 0) {
        const lossK = 1 - FIELD_DAMAGE_TENSION_LOSS * Math.min(1, st.dmg / st.cnt);
        tens = Math.min(tens, (fsame * tens + fjointPa * lossK) / (fsame + fjoint));
      }
    } else {
      let fragDom = 0, fragBest = -1;
      for (const [mi, w] of st.frag) if (w > fragBest) { fragBest = w; fragDom = mi; }
      if (fragDom !== 0 && dominant !== 0 && fragDom !== dominant) {
        const spec = connectionSpec(m, materials.get(materialIdFromIndex(fragDom)));
        tens = Math.min(tens, spec.tensionPa * (1 - FIELD_DAMAGE_TENSION_LOSS * Math.min(1, st.dmg / st.cnt)));
      }
    }
    // Wyboczenie: smukłość λ = L/r z geometrii kawałka (długość wzdłuż normalnej przekroju, r = √(I/A) najsłabszej osi przekroju, końce przegubowe K = 1),
    // E z najsztywniejszego materiału o istotnym udziale; wytrzymałość bez uszkodzeń pola (te doliczamy w `sectionCheck`).
    let buckle: number | undefined;
    if (axial < 0) {
      let Lax = 0;
      for (let a = 0; a < 3; a++) Lax += Math.abs(nrm[a]!) * (chi[a]![r]! - clo[a]![r]! + 1) * BS * c;
      let Eb = 0;
      for (const [mi, w] of st.mats) if (w >= 0.1 * st.cnt) Eb = Math.max(Eb, (materials.get(materialIdFromIndex(mi || 1))?.joint?.youngGPa ?? 10) * 1e9);
      if (Eb === 0) Eb = (m?.joint?.youngGPa ?? 10) * 1e9;
      Eb *= 1 - Math.min(1, st.hotE / st.cnt); // moduł sprężystości spada z temperaturą własną tabelą (stal k_E,θ: 600 °C 31% wobec k_y 47%; AF12)
      const fc0 = fcSum / st.cnt;
      const rmin = minRadius(st, nrm);
      // Długość członka zawsze przy ściskaniu (AF1; wcześniej tylko powyżej 0,3·σ_kr z długości obwiedni, więc wynik zależał od materiału).
      // Obwiednia kawałka (z nasadką, klockiem) to tylko zapas dla przekroju ukośnego.
      const Lm = memberLength(st, nrm) ?? Lax;
      buckle = bucklingStressPa(Eb, fc0, Lm / Math.max(rmin, BS * c * 0.14));
    }
    const chk = sectionCheck(m, grain, normal, area, depth, { axial, shear, moment, compDepth }, fcSum / st.cnt, st.dmg / st.cnt, tens, buckle);
    // AF6: wyrwanie elementu osadzonego (pręt w betonie): N ≤ Σ (czoło + τ_b·obwód·L_e) kolumn osadzonych; nośność w Pa na lico kolumny (c²).
    // Kolumny wewnątrz osadzonego elementu nie mają bocznego styku z otoczeniem (nie trafiają do `pullCols`), ale też kończą się czołem: liczymy je
    // ze średnią nośnością czoła kolumn osadzonych.
    if (axial > 0 && fc.pullCols > 0) {
      const inner = Math.max(0, fsame + fjoint - fc.pullCols);
      const pullN = (fc.pullPa + inner * (fc.pullFacePa / fc.pullCols)) * c * c * (1 - FIELD_DAMAGE_TENSION_LOSS * Math.min(1, st.dmg / st.cnt));
      const r = axial / Math.max(pullN, 1e-9);
      if (r > chk.ratio) { chk.ratio = r; chk.mode = "tension"; chk.sigma = axial / area; chk.strength = (pullN / area); }
    }
    return { axial, shear, moment, depth, wid, dominant, grain, normal, m, chk, mb, damage: st.dmg / st.cnt };
  };
  // Rozpiętość: kawałek oparty w kilku oddzielnych miejscach przekroju (belka na dwóch podporach, nadproże, dach na dwóch murach) ma maksymalny
  // moment wewnątrz siebie, nie w przekroju przy podporze. Dzielimy kawałek na obszary najbliższe poszczególnym podporom (fala od płatów przekroju
  // po kawałku), reakcje płatów wynikają ze statyki (płaszczyzna sztywności po polach płatów), a przekrój na granicy obszarów to ten sam
  // przekrój co każdy inny: ciało swobodne obszaru i (reakcja podpory, ciężar) dają siłę poprzeczną i moment w cięciu.
  const lab = new Int8Array(n), inPiece = new Uint8Array(n);
  let spanWork = 0;
  const evalSpan = (r: number, d: number, st: Stat): void => {
    if (opts.impact || spanWork > SPAN_BUDGET || st.blocks.length < 2) return;
    // Płaty przekroju: spójne (6-sąsiedztwo) grupy bloków przekroju.
    const secIdx = new Map<number, number>();
    st.blocks.forEach((b, i) => secIdx.set(b, i));
    const pid = new Int16Array(st.blocks.length).fill(-1);
    let np = 0;
    for (let i0 = 0; i0 < st.blocks.length; i0++) {
      if (pid[i0]! >= 0) continue;
      const stk = [i0];
      pid[i0] = np;
      while (stk.length > 0) {
        const i = stk.pop()!;
        const L = st.blocks[i]!;
        for (let e = 0; e < 6; e++) {
          const M = nbr[L * 6 + e]!;
          const j = M >= 0 ? secIdx.get(M) : undefined;
          if (j !== undefined && pid[j]! < 0) { pid[j] = np; stk.push(j); }
        }
      }
      np++;
    }
    if (np < 2 || np > 3 * MAX_PATCHES) return;
    // Płaty oddzielone szczeliną nie większą niż ich własny rozmiar to jedno oparcie (korzeń wspornika rozbity pęknięciami, dwie kotwy jednej
    // podpory): nacisk rozkłada się po całym obrysie. Podpory rozdzielone dużo szerszą szczeliną (mur – mur, nadproże) zostają osobne.
    {
      const lo = Array.from({ length: np }, () => [Infinity, Infinity, Infinity]), hi = Array.from({ length: np }, () => [-Infinity, -Infinity, -Infinity]);
      for (let i = 0; i < st.blocks.length; i++) for (let a = 0; a < 3; a++) { const v = bc[a]![st.blocks[i]!]!; if (v < lo[pid[i]!]![a]!) lo[pid[i]!]![a] = v; if (v > hi[pid[i]!]![a]!) hi[pid[i]!]![a] = v; }
      const grp = Array.from({ length: np }, (_, i) => i);
      const root = (x: number): number => { while (grp[x] !== x) x = grp[x]!; return x; };
      let changed = true;
      while (changed) {
        changed = false;
        const roots = [...new Set(grp.map((_, i) => root(i)))];
        for (let x = 0; x < roots.length && !changed; x++)
          for (let y = x + 1; y < roots.length && !changed; y++) {
            const A1 = roots[x]!, B1 = roots[y]!;
            let gap2 = 0, ext = 1;
            const boxes = (r0: number): { lo: number[]; hi: number[] } => {
              const l = [Infinity, Infinity, Infinity], h = [-Infinity, -Infinity, -Infinity];
              for (let q = 0; q < np; q++) if (root(q) === r0) for (let a = 0; a < 3; a++) { l[a] = Math.min(l[a]!, lo[q]![a]!); h[a] = Math.max(h[a]!, hi[q]![a]!); }
              return { lo: l, hi: h };
            };
            const b1 = boxes(A1), b2 = boxes(B1);
            for (let a = 0; a < 3; a++) {
              const gp = Math.max(0, b2.lo[a]! - b1.hi[a]! - 1, b1.lo[a]! - b2.hi[a]! - 1);
              gap2 += gp * gp;
              ext = Math.max(ext, b1.hi[a]! - b1.lo[a]! + 1, b2.hi[a]! - b2.lo[a]! + 1);
            }
            if (Math.sqrt(gap2) <= ext) { grp[B1] = A1; changed = true; }
          }
      }
      const remap = new Map<number, number>();
      for (let q = 0; q < np; q++) { const r0 = root(q); if (!remap.has(r0)) remap.set(r0, remap.size); }
      for (let i = 0; i < st.blocks.length; i++) pid[i] = remap.get(root(pid[i]!))!;
      np = remap.size;
    }
    if (np < 2 || np > MAX_PATCHES) return;
    // Kawałek: bloki dalsze niż d, spójne z `seed`.
    const piece: number[] = [st.seed];
    inPiece[st.seed] = 1;
    for (let q = 0; q < piece.length; q++) {
      const L = piece[q]!;
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M >= 0 && dist[M]! > d && !inPiece[M]) { inPiece[M] = 1; piece.push(M); }
      }
      if (piece.length > SPAN_MAX_PIECE) break;
    }
    const cleanup = (): void => { for (const L of piece) { inPiece[L] = 0; lab[L] = 0; } };
    spanWork += piece.length;
    if (piece.length > SPAN_MAX_PIECE) { cleanup(); return; }
    // Obszary: fala po kawałku od bloków przylegających do płatów.
    const queue: number[] = [];
    const touch = new Int32Array(np), up = new Int32Array(np);
    const plo = Array.from({ length: np }, () => [Infinity, Infinity]), phi = Array.from({ length: np }, () => [-Infinity, -Infinity]); // obrys płatu w x, z (m)
    const pcnt = new Float64Array(np), px = new Float64Array(np), py = new Float64Array(np), pz = new Float64Array(np);
    for (let i = 0; i < st.blocks.length; i++) {
      const L = st.blocks[i]!, p = pid[i]!;
      const w = cnt[L]!;
      for (const [slot, a] of [[0, 0], [1, 2]] as const) { plo[p]![slot] = Math.min(plo[p]![slot]!, (bc[a]![L]! * BS - 0.5) * c); phi[p]![slot] = Math.max(phi[p]![slot]!, (bc[a]![L]! * BS + BS - 0.5) * c); }
      pcnt[p]! += w; px[p]! += w * (bc[0]![L]! * BS + (BS - 1) / 2); py[p]! += w * (bc[1]![L]! * BS + (BS - 1) / 2); pz[p]! += w * (bc[2]![L]! * BS + (BS - 1) / 2);
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M >= 0 && inPiece[M] && dist[M] === d + 1) {
          touch[p]! += 1;
          if (e === 2) up[p]! += 1; // kawałek leży nad płatem (DJ = +1)
          if (!lab[M]) { lab[M] = p + 1; queue.push(M); }
        }
      }
    }
    // Oparcie przegubowe (moment w podporze ≈ 0) tylko wtedy, gdy kawałek LEŻY na płatach (docisk grawitacyjny). Wspornik wystający z muru
    // albo kawałek wiszący (ciągłość przekroju, utwierdzenie) przenosi moment w płacie: tym zajmuje się zwykły przekrój frontu.
    for (let p = 0; p < np; p++) if (touch[p]! === 0 || up[p]! < 0.5 * touch[p]!) { cleanup(); return; }
    for (let q = 0; q < queue.length; q++) {
      const L = queue[q]!;
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M >= 0 && inPiece[M] && !lab[M]) { lab[M] = lab[L]!; queue.push(M); }
      }
    }
    // Masa i środek masy obszarów, całość.
    const rm = new Float64Array(np + 1), rx = new Float64Array(np + 1), ry = new Float64Array(np + 1), rz = new Float64Array(np + 1);
    let mTot = 0, xT = 0, zT = 0;
    for (const L of piece) {
      const a = lab[L]!;
      if (!a) continue;
      const ms = bmass[L]!;
      rm[a]! += ms; rx[a]! += ms * (bc[0]![L]! * BS + (BS - 1) / 2); ry[a]! += ms * (bc[1]![L]! * BS + (BS - 1) / 2); rz[a]! += ms * (bc[2]![L]! * BS + (BS - 1) / 2);
      mTot += ms; xT += ms * (bc[0]![L]! * BS + (BS - 1) / 2); zT += ms * (bc[2]![L]! * BS + (BS - 1) / 2);
    }
    if (mTot <= 0) { cleanup(); return; }
    xT = (xT / mTot) * c; zT = (zT / mTot) * c;
    // Reakcje płatów (pionowe): R_p = A_p·(a + b·X + c·Z), z równowagi sił i momentów; płat bez docisku (R < 0) odpada i liczymy ponownie.
    const A = new Float64Array(np), X = new Float64Array(np), Z = new Float64Array(np), R = new Float64Array(np);
    const live = new Uint8Array(np).fill(1);
    for (let p = 0; p < np; p++) { A[p] = (pcnt[p]! / BS) * c * c; X[p] = (px[p]! / pcnt[p]!) * c; Z[p] = (pz[p]! / pcnt[p]!) * c; }
    const Wt = mTot * G;
    for (let iter = 0; iter < 4; iter++) {
      let s0 = 0, sx = 0, sz = 0, sxx = 0, sxz = 0, szz = 0;
      for (let p = 0; p < np; p++) if (live[p]) { const x = X[p]! - xT, z = Z[p]! - zT; s0 += A[p]!; sx += A[p]! * x; sz += A[p]! * z; sxx += A[p]! * x * x; sxz += A[p]! * x * z; szz += A[p]! * z * z; }
      const ridge = 1e-9 * (sxx + szz + s0) + 1e-30;
      // Układ [[s0,sx,sz],[sx,sxx+λ,sxz],[sz,sxz,szz+λ]]·(a,b,c) = (W, 0, 0): środek reakcji w środku masy (x_T, z_T).
      const M3 = [s0, sx, sz, sx, sxx + ridge, sxz, sz, sxz, szz + ridge];
      const det = M3[0]! * (M3[4]! * M3[8]! - M3[5]! * M3[7]!) - M3[1]! * (M3[3]! * M3[8]! - M3[5]! * M3[6]!) + M3[2]! * (M3[3]! * M3[7]! - M3[4]! * M3[6]!);
      if (!(Math.abs(det) > 0)) { cleanup(); return; }
      const rhs = [Wt, 0, 0];
      const sol = [0, 0, 0];
      for (let col = 0; col < 3; col++) {
        const Mc = M3.slice();
        for (let row = 0; row < 3; row++) Mc[row * 3 + col] = rhs[row]!;
        sol[col] = (Mc[0]! * (Mc[4]! * Mc[8]! - Mc[5]! * Mc[7]!) - Mc[1]! * (Mc[3]! * Mc[8]! - Mc[5]! * Mc[6]!) + Mc[2]! * (Mc[3]! * Mc[7]! - Mc[4]! * Mc[6]!)) / det;
      }
      let neg = false;
      for (let p = 0; p < np; p++) {
        if (!live[p]) { R[p] = 0; continue; }
        R[p] = A[p]! * (sol[0]! + sol[1]! * (X[p]! - xT) + sol[2]! * (Z[p]! - zT));
        if (R[p]! < 0) { live[p] = 0; R[p] = 0; neg = true; }
      }
      if (!neg) break;
    }
    // Granice obszarów: bloki jednego obszaru sąsiadujące z blokami innego.
    interface Face { sideB: number[]; seenB: Set<number>; nx: number; ny: number; nz: number; any: number }
    const faces = new Map<number, Face>();
    for (const L of piece) {
      const a = lab[L]!;
      if (!a) continue;
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M < 0 || !inPiece[M]) continue;
        const b = lab[M]!;
        if (!b || b === a) continue;
        const key = a * 32 + b;
        let fc = faces.get(key);
        if (!fc) { fc = { sideB: [], seenB: new Set(), nx: 0, ny: 0, nz: 0, any: 0 }; faces.set(key, fc); }
        fc.nx += DI[e]!; fc.ny += DJ[e]!; fc.nz += DK[e]!; // od bloku obszaru a ku obszarowi b
        if (!fc.seenB.has(M)) { fc.seenB.add(M); fc.sideB.push(M); }
      }
    }
    const faceTotal = new Float64Array(np + 1);
    for (const [key, fc] of faces) faceTotal[Math.floor(key / 32)]! += fc.sideB.length;
    for (const [key, fc] of faces) {
      const a = Math.floor(key / 32);
      const share = fc.sideB.length / Math.max(1, faceTotal[a]!);
      const Wa = rm[a]! * G, Ra = R[a - 1]!;
      // Przekrój na granicy: bloki obszaru b przy obszarze a (strona „reszty” dla ciała swobodnego a).
      const sec: Stat = { last: -1, cnt: 0, sx: 0, sy: 0, sz: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], nx: fc.nx, ny: fc.ny, nz: fc.nz, mats: new Map(), grains: [0, 0, 0, 0, 0], dmg: 0, hot: 0, hotE: 0, seed: -1, nb: 0, blocks: [], frag: new Map(), faces: [] };
      for (const bl of fc.sideB) addSectionBlock(sec, bl);
      for (let e = 0; e < 6 && sec.seed < 0; e++) { const M = nbr[fc.sideB[0]! * 6 + e]!; if (M >= 0 && lab[M] === a) sec.seed = M; }
      if (sec.cnt === 0 || sec.seed < 0) continue;
      const nl = Math.hypot(sec.nx, sec.ny, sec.nz) || 1;
      const nrm = [sec.nx / nl, sec.ny / nl, sec.nz / nl];
      const area = (sec.cnt / BS) * c * c;
      const cen = [(sec.sx / sec.cnt) * c, (sec.sy / sec.cnt) * c, (sec.sz / sec.cnt) * c];
      const comA = [(rx[a]! / rm[a]!) * c, (ry[a]! / rm[a]!) * c, (rz[a]! / rm[a]!) * c];
      const fr = [0, (Wa - Ra) * share, 0];
      // Moment sił zewnętrznych ciała a (ciężar w środku masy, reakcja w środku płatu) wokół środka przekroju.
      // Reakcja działa w punkcie obrysu płatu najbliższym środkowi masy obszaru (nacisk rozkłada się po powierzchni oparcia): moment w przekroju
      // powstaje dopiero z mimośrodu wykraczającego poza obrys płatu.
      const rxp = Math.min(Math.max(comA[0]!, plo[a - 1]![0]!), phi[a - 1]![0]!), rzp = Math.min(Math.max(comA[2]!, plo[a - 1]![1]!), phi[a - 1]![1]!);
      const rw = [comA[0]! - cen[0]!, 0, comA[2]! - cen[2]!], rR = [rxp - cen[0]!, 0, rzp - cen[2]!];
      const mv = [(-rw[2]! * -Wa + -rR[2]! * Ra) * share, 0, (rw[0]! * -Wa + rR[0]! * Ra) * share];
      const cc = cutCheck(sec, nrm, fr, mv, area, r, d);
      if (cc.chk.ratio < (opts.spanMinRatio ?? 1)) continue; // domyślnie tylko przekroje, które nie wytrzymują (diagnostyka poziomów testowych zbiera też mniejsze)
      cands.push({
        seed: r, d, ratio: cc.chk.ratio, mass: mTot,
        neck: {
          area, width: Math.max(cc.depth, cc.wid), thickness: Math.min(Math.min(cc.depth, cc.wid), area / Math.max(cc.depth, cc.wid)),
          center: { x: cen[0]!, y: cen[1]!, z: cen[2]! }, normal: cc.normal, materialIdx: cc.dominant, grain: cc.grain, ratio: cc.chk.ratio, damage: cc.damage,
          load: { com: { x: (rx[a]! / rm[a]!) * c, y: (ry[a]! / rm[a]!) * c, z: (rz[a]! / rm[a]!) * c }, mass: rm[a]!, axial: cc.axial, shear: cc.shear, moment: cc.moment, sigma: cc.chk.sigma, strength: cc.chk.strength, mode: cc.chk.mode, ke: 0, axis: undefined },
        } as Neck,
      });
    }
    cleanup();
  };
  for (let d = maxD - 1; d >= 1; d--) {
    work += starts[d + 2]! - starts[d]!;
    if (work >= SLICE_WORK) { work = 0; yield; }
    for (let q = starts[d + 1]!; q < starts[d + 2]!; q++) added[order[q]!] = 1;
    for (let q = starts[d + 1]!; q < starts[d + 2]!; q++) {
      const L = order[q]!;
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M >= 0 && added[M]) union(L, M);
      }
    }
    const stats = new Map<number, Stat>();
    // Część frontu pod kawałkiem (lico poziome, kawałek nad przekrojem): płat oparcia, na którym kawałek leży (docisk grawitacyjny).
    const ups = new Map<number, Stat>();
    for (let q = starts[d]!; q < starts[d + 1]!; q++) {
      const bl = order[q]!;
      for (let e = 0; e < 6; e++) {
        const m = nbr[bl * 6 + e]!;
        if (m < 0 || dist[m] !== d + 1) continue;
        const r = find(m);
        let st = stats.get(r);
        if (!st) {
          st = { last: -1, cnt: 0, sx: 0, sy: 0, sz: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], nx: 0, ny: 0, nz: 0, mats: new Map(), grains: [0, 0, 0, 0, 0], dmg: 0, hot: 0, hotE: 0, seed: m, nb: 0, blocks: [], frag: new Map(), faces: [] };
          stats.set(r, st);
        }
        st.frag.set(bmat[m]!, (st.frag.get(bmat[m]!) ?? 0) + 1);
        faceCells(st, bl, e);
        st.nx -= DI[e]!; st.ny -= DJ[e]!; st.nz -= DK[e]!; // od bloku kawałka (m) ku przekrojowi (bl) i dalej ku reszcie
        if (DJ[e] === 1) {
          let up = ups.get(r);
          if (!up) {
            up = { last: -1, cnt: 0, sx: 0, sy: 0, sz: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], nx: 0, ny: 0, nz: 0, mats: new Map(), grains: [0, 0, 0, 0, 0], dmg: 0, hot: 0, hotE: 0, seed: m, nb: 0, blocks: [], frag: new Map(), faces: [] };
            ups.set(r, up);
          }
          up.frag.set(bmat[m]!, (up.frag.get(bmat[m]!) ?? 0) + 1);
          faceCells(up, bl, e);
          up.ny -= 1;
          if (up.last !== bl) addSectionBlock(up, bl);
        }
        if (st.last === bl) continue;
        if (st.last === bl) continue;
        addSectionBlock(st, bl);
      }
    }
    for (const [r, st0] of stats) {
      evalSpan(r, d, st0);
      const mass = cmass[r]!;
      if (mass <= 0 || st0.cnt === 0) continue;
      const com = [(csx[r]! / mass) * c, (csy[r]! / mass) * c, (csz[r]! / mass) * c];
      // Kawałek leżący na płacie oparcia ze środkiem masy nad obrysem płatu (rzut pionowy): ciężar przenosi docisk w płacie, bez momentu
      // (równowaga bryły opartej; jak reakcja w obrysie płatu w `evalSpan`). Sprawdzamy wtedy sam płat (ściskanie, poślizg), a nie zginanie
      // całego frontu: front złożony z oparcia i pionowego pasa (ściana dalej, także granica zasięgu analizy) dawał jedną ukośną płaszczyznę
      // i dom stojący na fundamencie liczony jak wspornik z tej ściany (LOG-T2). Przy udarze siła nie jest pionowa: bez zmian.
      const up = opts.impact ? undefined : ups.get(r);
      const half = BS / 2;
      const bearing = !!up && up.cnt > 0 && up !== undefined &&
        com[0]! / c >= up.lo[0]! - half && com[0]! / c <= up.hi[0]! + half && com[2]! / c >= up.lo[2]! - half && com[2]! / c <= up.hi[2]! + half;
      const st = bearing ? up! : st0;
      const nl = Math.hypot(st.nx, st.ny, st.nz) || 1;
      const nrm = [st.nx / nl, st.ny / nl, st.nz / nl];
      const area = (st.cnt / BS) * c * c; // pełne punkty w warstwie o grubości jednego bloku wzdłuż drogi obciążenia
      const cen = [(st.sx / st.cnt) * c, (st.sy / st.cnt) * c, (st.sz / st.cnt) * c];
      const W = mass * G;
      // Oparcie: reakcja pionowo pod środkiem masy (w obrysie płatu), więc ramię poziome 0.
      const rv = bearing ? [0, com[1]! - cen[1]!, 0] : [com[0]! - cen[0]!, com[1]! - cen[1]!, com[2]! - cen[2]!];
      // Reakcja reszty na kawałek: (0, +W, 0) od ciężaru, a przy udarze także siła hamowania (przeciwna do ruchu kawałka).
      const fr = [0, W, 0];
      let impactKe = 0;
      let impactAxis: [number, number, number] | null = null;
      if (opts.impact) {
        const im = opts.impact;
        const dn = im.dir.x * nrm[0]! + im.dir.y * nrm[1]! + im.dir.z * nrm[2]!;
        const tv = [im.dir.x - dn * nrm[0]!, im.dir.y - dn * nrm[1]!, im.dir.z - dn * nrm[2]!];
        const tl = Math.hypot(tv[0]!, tv[1]!, tv[2]!);
        // Grubość przekroju bez znajomości kierunku zginania: pole / największy wymiar przekroju (deska 30 × 2,5 cm → 2,5 cm; słup 20 × 20 → 20 cm).
        let lenMax = BS * c;
        for (let a = 0; a < 3; a++) lenMax = Math.max(lenMax, ((st.hi[a]! - st.lo[a]!) * c + BS * c) * Math.sqrt(Math.max(0, 1 - nrm[a]! * nrm[a]!)));
        const thick0 = area / lenMax;
        let E0 = 0;
        for (const [mi, w] of st.mats) if (w >= 0.1 * st.cnt) E0 = Math.max(E0, (materials.get(materialIdFromIndex(mi || 1))?.joint?.youngGPa ?? 10) * 1e9);
        if (E0 === 0) E0 = 10e9;
        // Kawałek jak wspornik: długość ≈ 2 × odległość środka masy od przekroju, sztywność z przekroju (E, I = A·t²/12).
        const L = Math.max(2 * Math.hypot(rv[0]!, rv[1]!, rv[2]!), 2 * c);
        const kt = contactStiffness(im.targetYoungPa);
        const cap = im.maxForceN ?? Infinity;
        const Fax = Math.min(cap, impactForce(im.speed * Math.abs(dn), axialStiffness(E0, area, L), AXIAL_MASS_FACTOR * mass, kt, im.partnerMass));
        const Ftr = Math.min(cap, impactForce(im.speed * tl, cantileverBendStiffness(E0, (area * thick0 * thick0) / 12, L), BEND_MASS_FACTOR * mass, kt, im.partnerMass));
        const sg = dn >= 0 ? 1 : -1;
        for (let a = 0; a < 3; a++) fr[a]! -= Fax * sg * nrm[a]! + (tl > 1e-9 ? (Ftr * tv[a]!) / tl : 0);
        impactKe = 0.5 * mass * (im.speed * tl) ** 2;
        if (tl > 1e-9) {
          // Oś zgięcia: obrót, który niesie środek masy kawałka dalej w kierunku ruchu (r × v).
          const ax = [rv[1]! * tv[2]! - rv[2]! * tv[1]!, rv[2]! * tv[0]! - rv[0]! * tv[2]!, rv[0]! * tv[1]! - rv[1]! * tv[0]!];
          const al = Math.hypot(ax[0]!, ax[1]!, ax[2]!);
          if (al > 1e-9) impactAxis = [ax[0]! / al, ax[1]! / al, ax[2]! / al];
        }
      }
      const mv = [-(rv[1]! * fr[2]! - rv[2]! * fr[1]!), -(rv[2]! * fr[0]! - rv[0]! * fr[2]!), -(rv[0]! * fr[1]! - rv[1]! * fr[0]!)]; // r × (−F)
      const { axial, shear, moment, depth, wid, dominant, grain, normal, m, chk, mb, damage } = cutCheck(st, nrm, fr, mv, area, r, d);
      const sigma = chk.sigma;
      const ratio = chk.ratio;
      extreme("nośność: naprężenie / wytrzymałość przekroju", ratio, 0, 1e7, () => ({ mass: +mass.toFixed(1), area, depth, sigma, axial, shear, moment, d }));
      let sway = false;
      if (!opts.impact && d === 1 && mass <= SWAY_MAX_MASS) {
        // Korzeń (pierwszy front nad podporą): kawałek ruchomy, jeśli uderzenie wychyli go widocznie (patrz SWAY_IMPULSE).
        const height = (cy1[r]! - cy0[r]! + 1) * BS * c;
        // Moduł Younga: najsztywniejszy materiał o istotnym udziale w przekroju (ściana szkieletowa niesie obciążenie słupkami, nie wełną).
        let E = 0;
        for (const [mi, w] of st.mats) if (w >= 0.1 * st.cnt) E = Math.max(E, (materials.get(materialIdFromIndex(mi || 1))?.joint?.youngGPa ?? 10) * 1e9);
        if (E === 0) E = (m?.joint?.youngGPa ?? 10) * 1e9;
        const thick = Math.min(Math.min(depth, wid), area / Math.max(depth, wid));
        const I = (area * thick * thick) / 12;
        // Wspornikiem jest tylko część o przekroju zbliżonym do korzenia (`memberLength`, jak przy wyboczeniu); szerszy kawałek nad nią to masa na jego
        // końcu. Samochód na czterech oponach liczony jako gumowy pręt wysoki na całe auto „kołysał się” i po jednym trafieniu odchodził na zawias (Z25).
        const Lm = Math.min(height, memberLength(st, nrm, layerFill(st, nrm)) ?? height);
        const own = 0.236 * mass, meff = own + (mass - own) * (1 - Lm / height);
        sway = SWAY_IMPULSE / (meff * Math.sqrt((3 * E * I) / (Lm ** 3 * meff))) >= SWAY_MIN_AMPLITUDE;
      }
      if (ratio < minRatio && !sway) continue;
      cands.push({
        seed: r, d, ratio, mass,
        neck: {
          area, width: Math.max(depth, wid), thickness: Math.min(Math.min(depth, wid), area / Math.max(depth, wid)),
          center: { x: cen[0]!, y: cen[1]!, z: cen[2]! }, normal, materialIdx: dominant, grain, ratio, damage,
          load: { com: { x: com[0]!, y: com[1]!, z: com[2]! }, mass, axial, shear, moment, sigma, strength: chk.strength, mode: chk.mode, ke: impactKe, axis: impactAxis ? { x: impactAxis[0], y: impactAxis[1], z: impactAxis[2] } : undefined },
        },
      });
    }
  }
  if (cands.length === 0) return [];

  // Wybór: od największego naprężenia; kawałki zawierające się w wybranych (ten sam mostek na innym poziomie) pomijamy.
  cands.sort((p, q) => q.ratio - p.ratio);
  const claimed = new Uint8Array(n);
  const out: Section[] = [];
  const members: number[] = [];
  const secBlocks: number[] = [];
  const secMark = new Uint8Array(n);
  let examined = 0;
  for (const cd of cands) {
    if (claimed[cd.seed] || examined >= MAX_EXAMINED) continue;
    examined++;
    members.length = 0;
    secBlocks.length = 0;
    const seen = new Set<number>();
    const stk = [cd.seed];
    seen.add(cd.seed);
    let overlap = false;
    while (stk.length > 0) {
      const L = stk.pop()!;
      if (claimed[L]) overlap = true;
      members.push(L);
      for (let e = 0; e < 6; e++) {
        const M = nbr[L * 6 + e]!;
        if (M < 0) continue;
        if (dist[M]! > cd.d) {
          if (!seen.has(M)) {
            seen.add(M);
            stk.push(M);
          }
        } else if (dist[M] === cd.d && !secMark[M]) {
          secMark[M] = 1;
          secBlocks.push(M);
        }
      }
    }
    for (const M of secBlocks) secMark[M] = 0;
    if (overlap) continue;
    for (const L of members) claimed[L] = 1;
    const pts: number[] = [];
    const nrm = cd.neck.normal;
    const push = (L: number, cut: boolean) => {
      const bi = bc[0]![L]!, bj = bc[1]![L]!, bk = bc[2]![L]!;
      for (let dk = 0; dk < BS; dk++)
        for (let dj = 0; dj < BS; dj++)
          for (let di = 0; di < BS; di++) {
            const i = bi * BS + di, j = bj * BS + dj, k = bk * BS + dk;
            if (i >= nx || j >= ny || k >= nz) continue;
            const q = i + nx * (j + ny * k);
            if (dens[q]! < ISO_D) continue;
            if (cut) {
              // Linia przecięcia w bloku przekroju: nierówna (płaszczyzna prostopadła do normalnej, przesunięta o ±½ komórki wg położenia).
              const t = (i - (bi * BS + (BS - 1) / 2)) * nrm.x + (j - (bj * BS + (BS - 1) / 2)) * nrm.y + (k - (bk * BS + (BS - 1) / 2)) * nrm.z;
              const h = (Math.imul(i >> 1, 73856093) ^ Math.imul(k >> 1, 19349663) ^ Math.imul(j >> 1, 83492791)) >>> 0;
              if (t >= ((h % 3) - 1) * 0.5) continue; // t > 0: strona reszty
            }
            pts.push(q);
          }
    };
    for (const L of members) push(L, false);
    for (const L of secBlocks) push(L, true);
    if (pts.length < minPoints) continue;
    out.push({ points: Int32Array.from(pts), neck: cd.neck, mass: cd.mass });
  }
  void nxy;
  return out;
}
