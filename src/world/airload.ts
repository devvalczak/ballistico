import { plasticPlateResponse, friedlanderImpulse, rockingCollapseImpulse, plateBeta, reflectedPressurePa, AIR_SOUND_SPEED, airOverpressurePa, airPositiveDurationS, dynamicLoadFactor, friedlanderPa, interiorPressureSeries, plateEquivalentPa, plateResponse, plateFailurePa, plateNaturalOmega, type InteriorOpening } from "../core/blast";
import { FIELD_DAMAGE_TENSION_LOSS, compositeTensionPa, sectionStrengthPa } from "../core/section";
import { connectionSpec, releaseUnderLoad } from "../core/connection";
import type { Material } from "../core";
import { ISO, materialIdFromIndex, materialIndex, type DensityField, ISO_D } from "./field";

/**
 * Fala w powietrzu a ściany, stropy i dachy: panele (płaskie, cienkie, ograniczone otworami, narożnikami, gruntem i stropem albo ścianami) liczone tym samym
 * wzorem co szyby (`plateFailurePa`, płyta swobodnie podparta), z rzeczywistą wytrzymałością materiałów ściany (zginanie w poprzek
 * spoin: zaprawa przed cegłą) i obciążeniem dynamicznym płyty (`plateNaturalOmega`, `dynamicLoadFactor`, czas fazy dodatniej).
 * Panel, który nie wytrzymuje, wylatuje w całości jako ciało (patrz `main.ts`). Wzór: TNO/Glasstone: ściany z cegły i betonu bez zbrojenia
 * ustępują przy 7–20 kPa; tu wynika to z grubości, rozpiętości i wytrzymałości materiału, nie z progu.
 */
export interface PanelHit {
  center: { x: number; y: number; z: number };
  /** Ciśnienie padające z odbiciem i osłonięciem (Pa) i obciążenie zastępcze po współczynniku dynamicznym. */
  pressurePa: number;
  equivalentPa: number;
  /** Ciśnienie, przy którym panel pęka (Pa). */
  failPa: number;
  thicknessM: number;
  spanM: number;
  /** Dłuższy bok panelu (m): β(a/b) płyty (Roark). */
  longM: number;
  areaM2: number;
  distance: number;
  /** Oś normalnej panelu: 0 = x, 1 = y (strop, dach, podłoga), 2 = z. */
  axis: 0 | 1 | 2;
  /** Węzły panelu (indeksy pola). */
  /** Węzły panelu (płaskie indeksy pola), liczone dopiero na żądanie (kilka–kilkanaście ms dla dużego panelu); null, gdy panel jest zbyt duży. Wynik jest pamiętany. */
  nodes: () => Int32Array | null;
  materialId: string;
  durationS: number;
  dlf: number;
  /** Co zawiodło: zginanie płyty (`plyta`) albo połączenie z podporą (`polaczenie`: oderwanie od podpory lub ześlizg na krawędziach). */
  mode: "plyta" | "polaczenie";
}

/** Fala ugięta na krawędzi przeszkody o kąt ≥ 90° traci połowę nadciśnienia (ta sama strata co zakręt drogi w `airRoute`); mniejszy skręt mniej. */
const EDGE_DIFFRACTION = 0.5;
const STRIDE = 4; // próbkowanie w płaszczyźnie panelu co 4 węzły (10 cm)
const SA = 2; // wzdłuż normalnej co 2 węzły (5 cm): wykrywa także deski dachu i płyty g-k
const MAX_THICKNESS_M = 0.6; // grubsze = masyw, nie płyta
const MIN_SPAN_M = 0.4;
const MIN_AREA_M2 = 0.4;
const MAX_NODES = 700_000;
const RUNS_PER_COLUMN = 4;
const NEAREST_PASS_M = 3; // pierwszy przebieg zbierania paneli (kolejność pracy, nie fizyka)
/** Poniżej tego ciśnienia padającego (Pa) połączeń nie sprawdzamy: nawet najsłabsze łączniki (gwoździe poszycia, ok. 2–3 kPa) trzymają. */
const CONNECTION_MIN_PA = 800;
const OVERLAP_DEPTH = 10; // zakładka warstwy na podporze: do 1 m od krawędzi panelu
const MAX_ROOM_CELLS = 300_000; // 300 m³ przy kroku 10 cm; większe lub wychodzące poza pole = niezamknięte
const NEIGH: ReadonlyArray<[number, number, number]> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** Dla normalnej panelu: osie świata, wzdłuż których biegną kolumny `u` i `v` (ściana: u poziomo, v w górę; strop: u = x, v = z). */
const AXES: Record<0 | 1 | 2, { uAxis: 0 | 1 | 2; vAxis: 0 | 1 | 2 }> = { 0: { uAxis: 2, vAxis: 1 }, 1: { uAxis: 0, vAxis: 2 }, 2: { uAxis: 0, vAxis: 1 } };

interface Cand {
  axis: 0 | 1 | 2; ctr: { x: number; y: number; z: number }; thick: number; span: number; longSide: number; area: number; failPa: number; omega: number;
  /** Szczyt obciążenia zewnętrznego (z odbiciem i osłonięciem) i czas trwania fazy dodatniej; dist = odległość od ładunku. */
  pExt: number; dur: number; dist: number; failed: boolean; materialId: string;
  build: (withOverlap?: boolean) => Int32Array | null;
  /** Kierunek (±1 na osi panelu), w którym dociska go obciążenie dodatnie (fala od ładunku; dach: w dół). */
  uw: number;
  massKg: number;
  /** Obciążenie netto zewnętrzne w czasie (Pa, dodatnie w kierunku `uw`): lico od ładunku minus lico tylne, z chwilami dojścia fali; do `endS`. */
  load: (t: number) => number;
  endS: number;
  /** Materiał dominujący ciągliwy: przekroczenie zginania to trwałe ugięcie, nie oderwanie (odrywa tylko zerwanie połączeń). */
  ductile: boolean;
  /** Płyta ciągliwa: ugięcie graniczne (m, z obrotu podpory `blastRotationDeg`; Infinity = bez granicy) i masa powierzchniowa (kg/m²) do odpowiedzi plastycznej. */
  rotLimitM: number;
  arealKgM2: number;
  /** Połączenia z podporami (liczone leniwie, raz): patrz `Contact`. */
  contact: () => Contact;
}

/** Nośność połączeń panelu, smugłowana z pól styku wg `data/connections.json`. */
interface Contact {
  /** Oderwanie od podpór leżących po stronie −osi (opór ruchu w +oś) i po stronie +osi (opór ruchu w −oś), N. */
  tensionPlus: number;
  tensionMinus: number;
  /** Ześlizg na krawędziach (styk czołowy z innym materiałem), N: opór w obu kierunkach. */
  shearN: number;
  /** Podpora po stronie ruchu blokuje go (ściskanie): ruch w tę stronę jest niemożliwy. */
  blockPlus: boolean;
  blockMinus: boolean;
  slipM: number;
  /** Kolumny (u, v) zakładki warstwy panelu na podporze: razem z panelem wyrwane, gdy zawiedzie połączenie. */
  overlap: Array<[number, number, number]>;
  kinds: string[];
}

type Route = (to: { x: number; y: number; z: number }) => number | { t: number; length: number };

/**
 * Podział zerwanego panelu na części wzdłuż linii załomów (teoria linii załomów Johansena, płyta prostokątna podparta na obwodzie pod obciążeniem
 * równomiernym): linie od narożników i grzbiet dzielą płytę na dwa trapezy i dwa trójkąty. Co dzieje się na linii załomu, zależy od materiału
 * (ten sam podział dla każdego panelu, bez wyjątków pod konkretne ściany):
 * - materiał ciągliwy (stal, PVC, ...; `fracture: "ductile"`): linia załomu to przegub plastyczny, nie pęknięcie. Płyta ugina się albo odrywa od podpór
 *   w całości (tryby I–III Menkesa i Opata 1973, Nurick i Shave 1996), więc zostaje jednym kawałkiem;
 * - materiał ortotropowy (drewno, sklejka: `flexMPa` wzdłuż włókien, `crossFlexMPa` w poprzek): twierdzenie afiniczne (Johansen): płyta o nośnościach
 *   m_u, m_v odpowiada izotropowej z wymiarem w kierunku słabszej nośności wydłużonym o 1/√(m_słaba/m_mocna), więc grzbiet biegnie w poprzek
 *   włókien: deski i słupki pionowe pękają poziomo w połowie wysokości, jak belki jednokierunkowe (Lacroix i Doudak 2013);
 * - mur (elementy z mocniejszego materiału na słabszej zaprawie): pęknięcie idzie spoinami, schodkowo (EN 1996-1-1, metoda linii załomów dla
 *   ścian z muru obciążonych z płaszczyzny): każdy element mniejszy od swojej części trafia do niej w całości, spoina do sąsiedniego elementu.
 * Bez `materials` (stary wariant) podział jest izotropowy, węzeł po węźle. `axis` – normalna panelu (0 = x, 1 = y, 2 = z). Zwraca niepuste listy węzłów.
 */
/**
 * Materiał decydujący o zginaniu panelu: największy udział w nośności (liczba węzłów × wytrzymałość na zginanie, `flexMPa`, w braku `holdMPa`),
 * a nie największa liczba węzłów. Skrzydło drzwi z dwóch blach i rdzenia z wełny zgina się jak stal (blachy niosą, wełna nie), więc ugina się
 * trwale zamiast pękać „w kopertę”; dawniej dominowała wełna (najwięcej węzłów).
 */
export function bendingDominant(counts: Map<number, number>, materials: Map<string, Material>): number {
  let dom = 0, best = -1;
  for (const [m, w] of counts) {
    const mm = materials.get(materialIdFromIndex(m || 1));
    const score = w * Math.max(mm?.flexMPa ?? 0, mm?.holdMPa ?? 0, 1e-6);
    if (score > best) { best = score; dom = m; }
  }
  return dom;
}

export function yieldLinePieces(f: DensityField, nodes: ArrayLike<number>, axis: number, materials?: Map<string, Material>): number[][] {
  const g = yieldLinePiecesGen(f, nodes, axis, materials);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
/** To samo w plastrach (gra: panel 24 tys. węzłów to kilkadziesiąt ms w jednej klatce). */
export function* yieldLinePiecesGen(f: DensityField, nodes: ArrayLike<number>, axis: number, materials?: Map<string, Material>): Generator<void, number[][], void> {
  const SLICE = 4095; // przerwa co 4096 węzłów
  const nx = f.nx, nxy = f.nx * f.ny;
  const uv = (q: number): [number, number] => {
    const k = Math.floor(q / nxy), j = Math.floor((q - k * nxy) / nx), i = q - k * nxy - j * nx;
    return axis === 0 ? [k, j] : axis === 1 ? [i, k] : [i, j];
  };
  const matOf = (m: number): Material | undefined => materials?.get(materialIdFromIndex(m || 1));
  // Materiał dominujący (liczba węzłów) i jego przeważające słoje.
  let su = 1, sv = 1;
  let unit = -1; // materiał elementów muru (najmocniejszy istotny), -1 = brak podziału na elementy
  if (materials) {
    const counts = new Map<number, number>(), grains = new Map<number, number>();
    for (let n = 0; n < nodes.length; n++) {
      if ((n & SLICE) === SLICE) yield;
      const q = nodes[n]!, m = f.material[q]!;
      counts.set(m, (counts.get(m) ?? 0) + 1);
      const gk = m * 8 + f.grain.get(q);
      grains.set(gk, (grains.get(gk) ?? 0) + 1);
    }
    const dom = bendingDominant(counts, materials);
    const dm = matOf(dom);
    if (dm?.fracture === "ductile") return nodes.length > 0 ? [Array.from(nodes)] : [];
    let g = 0, bw = -1;
    for (const [k, w] of grains) if (Math.floor(k / 8) === dom && w > bw) { bw = w; g = k % 8; }
    // Osie świata kierunków u i v (jak w `uv`).
    const uA = axis === 0 ? 2 : 0, vA = axis === 0 ? 1 : axis === 1 ? 2 : 1;
    const vec = (a: number) => ({ x: a === 0 ? 1 : 0, y: a === 1 ? 1 : 0, z: a === 2 ? 1 : 0 });
    // m_u: nośność przy rozciąganiu wzdłuż u (linia załomu równoległa do v). Twierdzenie afiniczne: izotropowy odpowiednik ma wymiar w kierunku
    // słabszym WYDŁUŻONY: u' = u/√(m_u/m_max) (praca wewnętrzna m_u·θ_u·v₀ + m_v·θ_v·u₀ przy u' = k·u skaluje się jak zewnętrzna tylko dla
    // k = 1/√μ; MIT 1.054 Outline 11, s. 7; tak samo `evalPanel`: lW = l/√μ). Dawniej mnożone przez √μ (odwrotnie): ściana szkieletowa i deski
    // pionowe pękały pionowo „w kopertę”, wzdłuż słupków, zamiast poziomo przez słupki w połowie wysokości (Lacroix i Doudak 2013).
    const mu = sectionStrengthPa(dm, g, vec(uA)), mv = sectionStrengthPa(dm, g, vec(vA));
    const mmax = Math.max(mu, mv, 1);
    su = Math.sqrt(mmax / Math.max(mu, 1e-3 * mmax)); sv = Math.sqrt(mmax / Math.max(mv, 1e-3 * mmax));
    // Elementy muru: najmocniejszy materiał z co najmniej 20% węzłów, gdy w panelu jest słabszy materiał (spoina) z co najmniej 5%.
    const str = (m: number) => { const mm = matOf(m); return mm?.flexMPa ?? mm?.holdMPa ?? 0; };
    let sMax = -1;
    for (const [m, w] of counts) if (w >= 0.2 * nodes.length && str(m) > sMax) { sMax = str(m); unit = m; }
    let weak = 0;
    for (const [m, w] of counts) if (m !== unit && str(m) < sMax) weak += w;
    if (weak < 0.05 * nodes.length) unit = -1;
  }
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let n = 0; n < nodes.length; n++) {
    const [u, v] = uv(nodes[n]!);
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  const part = new Int8Array(nodes.length);
  for (let n = 0; n < nodes.length; n++) {
    if ((n & SLICE) === SLICE) yield;
    const [u, v] = uv(nodes[n]!);
    const d = [(u - u0) * su, (u1 - u) * su, (v - v0) * sv, (v1 - v) * sv];
    let best = 0;
    for (let e = 1; e < 4; e++) if (d[e]! < d[best]!) best = e;
    part[n] = best;
  }
  if (unit >= 0) {
    const at = new Map<number, number>();
    for (let n = 0; n < nodes.length; n++) { if ((n & SLICE) === SLICE) yield; at.set(nodes[n]!, n); }
    const size = [0, 0, 0, 0];
    for (let n = 0; n < nodes.length; n++) size[part[n]!]!++;
    const steps = [1, -1, nx, -nx, nxy, -nxy];
    const seen = new Uint8Array(nodes.length);
    const stack: number[] = [], comp: number[] = [];
    let visited = 0;
    for (let s0 = 0; s0 < nodes.length; s0++) {
      if (seen[s0] || f.material[nodes[s0]!] !== unit) continue;
      comp.length = 0; stack.push(s0); seen[s0] = 1;
      while (stack.length) {
        const a = stack.pop()!; comp.push(a);
        if ((++visited & SLICE) === SLICE) yield;
        for (const st of steps) {
          const b = at.get(nodes[a]! + st);
          if (b === undefined || seen[b] || f.material[nodes[b]!] !== unit) continue;
          seen[b] = 1; stack.push(b);
        }
      }
      const votes = [0, 0, 0, 0];
      for (const a of comp) votes[part[a]!]!++;
      let maj = 0;
      for (let e = 1; e < 4; e++) if (votes[e]! > votes[maj]!) maj = e;
      if (comp.length >= size[maj]!) continue; // element większy niż część: to nie jest pojedynczy element muru (np. lity beton), pęka sam
      for (const a of comp) part[a] = maj;
    }
    // Spoina (słabszy materiał) idzie z przyległym elementem: pęknięcie biegnie przez nią, a nie przez element.
    for (let n = 0; n < nodes.length; n++) {
      if ((n & SLICE) === SLICE) yield;
      if (f.material[nodes[n]!] === unit) continue;
      const votes = [0, 0, 0, 0];
      let any = false;
      for (const st of steps) {
        const b = at.get(nodes[n]! + st);
        if (b === undefined || f.material[nodes[b]!] !== unit) continue;
        votes[part[b]!]!++; any = true;
      }
      if (!any) continue;
      let maj = 0;
      for (let e = 1; e < 4; e++) if (votes[e]! > votes[maj]!) maj = e;
      part[n] = maj;
    }
  }
  const parts: number[][] = [[], [], [], []];
  for (let n = 0; n < nodes.length; n++) parts[part[n]!]!.push(nodes[n]!);
  return parts.filter((p) => p.length > 0);
}

export interface AirPanelOpts {
  minPa?: number;
  maxRangeM?: number;
  maxHeightM?: number;
  /** Dodatkowe otwory (zbite szyby): środek, powierzchnia, ciśnienie na otworze, odległość od ładunku. */
  /** Gazy po wybuchu wewnątrz pomieszczenia (`world/gasroom.ts`): dodatkowy nacisk na lica, które są w środku. */
  gas?: { pa: number; tauS: number; inside: (p: { x: number; y: number; z: number }) => boolean };
  openings?: Array<{ center: { x: number; y: number; z: number }; areaM2: number; pressurePa: number; distance: number }>;
}

/** Odczytów próbek przy zbieraniu przebiegów materiału między punktami przerwania analizy (ok. 1–2 ms). */
const CLS_SLICE = 60_000;

export class AirPanelJob {
  done = false;
  hits: PanelHit[] = [];
  /**
   * Płyty ciągliwe, które przekroczyły nośność, ale nie granicę obrotu: zostają ugięte trwale (y_trwałe = y_max − y_spręż., Biggs 1964).
   * `dir` = znak przesunięcia na osi panelu (od ładunku; dach w dół), `radiusM` = połowa krótszego boku (zasięg ugięcia od środka).
   */
  bends: Array<{ center: { x: number; y: number; z: number }; axis: 0 | 1 | 2; dir: number; radiusM: number; permanentM: number; distance: number; materialId: string }> = [];
  /** Liczba przeanalizowanych paneli (diagnostyka). */
  panels = 0;
  /** Diagnostyka: każdy oceniony panel (także ten, który wytrzymał). */
  trace: Array<{ axis: 0 | 1 | 2; materialId: string; thicknessM: number; spanM: number; longM: number; areaM2: number; failPa: number; equivalentPa: number; distance: number; rotationDeg: number }> = [];
  /** Wszystkie ocenione panele (także te, które wytrzymały): wejście do drugiego przebiegu (ciśnienie wewnątrz pomieszczeń). */
  private cands: Cand[] = [];
  /** Diagnostyka pomieszczeń: kubatura, liczba otworów, szczytowe nadciśnienie wewnątrz (Pa). */
  rooms: Array<{ volumeM3: number; openings: number; peakPa: number }> = [];
  /** Otwory (zbite szyby) znane: domyślnie od razu z `opts.openings`; `awaitOpenings()` wstrzymuje przebieg pomieszczeń do `setOpenings`. */
  private openingsReady = true;
  /** Czas oceny paneli (ms, bez zbierania przebiegów): diagnostyka B9. */
  evalMs = 0;
  /** Bez otworów (`setOpenings`) nie ma już nic do liczenia. */
  private waiting = false;
  get blocked(): boolean { return this.waiting && !this.openingsReady; }
  awaitOpenings(): this { this.openingsReady = false; return this; }
  setOpenings(list: NonNullable<AirPanelOpts["openings"]>): void { this.opts.openings = list; this.openingsReady = true; }
  private gen: Generator<void, void, void>;
  constructor(
    private f: DensityField,
    private materials: Map<string, Material>,
    private center: { x: number; y: number; z: number },
    private energyJ: number,
    private route: Route,
    private opts: AirPanelOpts = {},
  ) {
    this.gen = this.run();
  }

  /** Wykonuje pracę przez `budgetMs` milisekund (porcjami po jednym plastrze). */
  step(budgetMs: number): void {
    const t0 = performance.now();
    while (!this.done && performance.now() - t0 < budgetMs) {
      if (this.gen.next().done) this.done = true;
      if (this.waiting && !this.openingsReady) return; // reszta czeka na otwory: nie kręcimy się w miejscu do końca budżetu
    }
  }

  private *run(): Generator<void, void, void> {
    const { f, center, energyJ } = this;
    const c = f.cell, s = STRIDE, cs = s * c, half = s >> 1;
    // Zasięg: do ciśnienia, przy którym nawet najsłabszy panel (g-k) zwykle się nie łamie.
    let R = 1;
    const minPa = this.opts.minPa ?? 1500;
    while (R < (this.opts.maxRangeM ?? 40) && airOverpressurePa(energyJ, R) > minPa) R += 0.5;
    const soilIdx = materialIndex("soil");
    const dens = f.dens, mat = f.material, nx = f.nx, ny = f.ny;
    const dims = [f.nx, f.ny, f.nz];
    const cen = [center.x, center.y, center.z];
    const maxH = this.opts.maxHeightM ?? 9;
    // Dwa przebiegi (B9): najpierw bliski zasięg (nadciśnienie > 20 kPa i 2 m zapasu na rozpiętość panelu), potem pełny bez paneli już ocenionych.
    // Zbieranie przebiegów materiału w pełnym zasięgu to ok. 2/3 czasu analizy; panele, które pękają, leżą blisko i są gotowe po ułamku tego czasu.
    let Rn = 1;
    while (Rn < R && airOverpressurePa(energyJ, Rn) > 20e3) Rn += 0.5;
    Rn = Math.min(R, Rn + 2);
    // Najpierw jeszcze bliżej (3 m, ok. 1/9 objętości zbierania z 9 m): pierwszy pękający panel jest gotowy po kilku klatkach, nie po ok. 20 (D8).
    // To tylko kolejność pracy: panel przycięty zasięgiem przebiegu czeka na następny, wynik końcowy jest ten sam (tests/airload.test.ts).
    const passes: number[] = [];
    for (const r of [NEAREST_PASS_M, Rn, R]) if (r <= R && (passes.length === 0 || r > passes[passes.length - 1]!)) passes.push(r);
    const seen = new Set<string>();
    for (const Rp of passes) {
    // Zakres (w komórkach próbkowania) wzdłuż każdej osi świata; wysokość od gruntu do `maxH`.
    const rangeLo = (p: number, st: number): number => (p === 1 ? 0 : Math.max(0, Math.floor((cen[p]! - Rp) / (st * c))));
    const rangeHi = (p: number, st: number): number => (p === 1 ? Math.min(Math.ceil(dims[1]! / st) - 1, Math.ceil(maxH / (st * c))) : Math.min(Math.ceil(dims[p]! / st) - 1, Math.ceil((cen[p]! + Rp) / (st * c))));
    // Panele ze wszystkich osi oceniamy razem, od najbliższego ładunku: bliskie panele są gotowe najwcześniej, a gra odrywa je od razu.
    const pending: Array<{ d2: number; key: string; live: () => boolean; run: () => void }> = [];
    for (const axis of [0, 2, 1] as const) {
      const { uAxis, vAxis } = AXES[axis];
      const a0 = rangeLo(axis, SA), a1 = rangeHi(axis, SA), u0 = rangeLo(uAxis, s), u1 = rangeHi(uAxis, s), v0 = rangeLo(vAxis, s), v1 = rangeHi(vAxis, s);
      if (u1 < u0 || a1 < a0 || v1 < v0) continue; // ładunek poza polem i jego zasięgiem
      const Nu = u1 - u0 + 1, Nv = v1 - v0 + 1;
      const runId = new Int32Array(Nu * Nv * RUNS_PER_COLUMN).fill(-1);
      const rStart: number[] = [], rLen: number[] = [], rU: number[] = [], rV: number[] = [];
      /** 0 puste, 1 materiał konstrukcyjny, 2 grunt. */
      // Odczyt próbki bez alokacji (dawniej tablica [x, y, z] na każde wywołanie: 1/4 czasu analizy i kroki do 70 ms).
      const strideOf = [1, nx, nx * ny], dimOf = [nx, ny, f.nz];
      const sA = strideOf[axis]!, sU = strideOf[uAxis]!, sV = strideOf[vAxis]!, dA = dimOf[axis]!, dU = dimOf[uAxis]!, dV = dimOf[vAxis]!;
      let clsWork = 0;
      const cls = (a: number, u: number, v: number): number => {
        clsWork++;
        const pa = a * SA + (SA >> 1), pu = u * s + half, pv = v * s + half;
        if (pa >= dA || pu >= dU || pv >= dV) return 0;
        const n = pa * sA + pu * sU + pv * sV;
        if (dens[n]! < ISO_D) return 0;
        return mat[n] === soilIdx ? 2 : 1;
      };
      // 1) Przebiegi materiału wzdłuż normalnej (grubość płyty) dla każdej kolumny (u, v).
      for (let v = v0; v <= v1; v++) {
        for (let u = u0; u <= u1; u++) {
          let a = a0, nRuns = 0;
          while (a <= a1) {
            if (cls(a, u, v) !== 1) { a++; continue; }
            const st = a;
            while (a <= a1 && cls(a, u, v) === 1) a++;
            const len = a - st;
            // Płyta jest ograniczona pustką po obu stronach; oparta na gruncie (fundament, jezdnia) jest podparta ciągle.
            if (st > a0 && a <= a1 && cls(st - 1, u, v) === 0 && cls(a, u, v) === 0 && len >= 1 && len * SA * c <= MAX_THICKNESS_M && nRuns < RUNS_PER_COLUMN) {
              runId[(((v - v0) * Nu) + (u - u0)) * RUNS_PER_COLUMN + nRuns++] = rStart.length;
              rStart.push(st); rLen.push(len); rU.push(u); rV.push(v);
            }
          }
        }
        if (clsWork >= CLS_SLICE) { clsWork = 0; yield; }
      }
      // 2) Panele: zlewanie przebiegów sąsiednich kolumn o podobnym położeniu i grubości (union-find).
      const nr = rStart.length;
      const parent = new Int32Array(nr);
      for (let i = 0; i < nr; i++) parent[i] = i;
      const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
      // Ciągłość warstwy między środkami dwóch sąsiednich kolumn próbek, węzeł po węźle (na głębokości środka przebiegu `r`). Próbki co 4 węzły
      // nie widzą szczeliny 1 komórki: skrzydło drzwi stalowych (10 cm) łączyło się z ościeżnicą i betonową ścianą (10 cm) w jeden panel „betonowy”
      // 1,8 m, który pękał razem z drzwiami w cztery części (zgłoszenie 2026-12-23). Panel to materiał rzeczywiście ciągły.
      const continuous = (r: number, du: number, dv: number): boolean => {
        const p = [0, 0, 0];
        p[axis] = (rStart[r]! + (rLen[r]! >> 1)) * SA + (SA >> 1);
        const fu0 = rU[r]! * s + half, fv0 = rV[r]! * s + half;
        for (let k = 1; k < s; k++) {
          p[uAxis] = fu0 + du * k; p[vAxis] = fv0 + dv * k;
          if (p[0]! >= nx || p[1]! >= ny || p[2]! >= f.nz) return false;
          const q = p[0]! + nx * (p[1]! + ny * p[2]!);
          if (dens[q]! < ISO_D || mat[q] === soilIdx) return false;
        }
        return true;
      };
      const tryUnion = (r: number, u: number, v: number): void => {
        if (u < u0 || u > u1 || v < v0 || v > v1) return;
        let checked = false, ok = false;
        for (let q = 0; q < RUNS_PER_COLUMN; q++) {
          const o = runId[(((v - v0) * Nu) + (u - u0)) * RUNS_PER_COLUMN + q]!;
          if (o < 0) break;
          if (Math.abs(rStart[o]! - rStart[r]!) <= 1 && Math.abs(rLen[o]! - rLen[r]!) <= 1) {
            if (!checked) { ok = continuous(r, u - rU[r]!, v - rV[r]!); checked = true; }
            if (!ok) return;
            const x = find(r), y = find(o); if (x !== y) parent[x] = y;
          }
        }
      };
      for (let r = 0; r < nr; r++) { tryUnion(r, rU[r]! + 1, rV[r]!); tryUnion(r, rU[r]!, rV[r]! + 1); }
      const groups = new Map<number, number[]>();
      for (let r = 0; r < nr; r++) { const g = find(r); const l = groups.get(g); if (l) l.push(r); else groups.set(g, [r]); }
      yield;
      // 3) Panele do oceny (kolejność wg odległości środka grupy od ładunku, po zebraniu wszystkich osi).
      for (const members of groups.values()) {
        let sa = 0, su = 0, sv = 0;
        for (const r of members) { sa += rStart[r]! + rLen[r]! / 2; su += rU[r]!; sv += rV[r]!; }
        const m = members.length, pos = [0, 0, 0];
        pos[axis] = ((sa / m) * SA + (SA >> 1)) * c; pos[uAxis] = ((su / m) * s + half) * c; pos[vAxis] = ((sv / m) * s + half) * c;
        const d2 = (pos[0]! - cen[0]!) ** 2 + (pos[1]! - cen[1]!) ** 2 + (pos[2]! - cen[2]!) ** 2;
        const key = `${axis}:${Math.round(pos[0]! * 10)}:${Math.round(pos[1]! * 10)}:${Math.round(pos[2]! * 10)}`;
        // Gra wycina zgłoszony panel w trakcie analizy (B9), a przebiegi tej grupy mogły być zebrane przed wycięciem: panel wycięty ma je puste. Bez sprawdzenia
        // ten sam panel pękał drugi raz z resztki (L12 „pęka 2” w pełnym przebiegu e2e, zależnie od tempa klatek). Pole niezmienione: wszystkie żywe, wynik jak dotąd.
        const live = (): boolean => { let alive = 0; for (const r of members) if (cls(rStart[r]! + (rLen[r]! >> 1), rU[r]!, rV[r]!) === 1) alive++; return 2 * alive > members.length; };
        pending.push({ d2, key, live, run: () => this.evalPanel(axis, members, rStart, rLen, rU, rV, u0, u1, v0, v1) });
      }
      yield;
    }
    pending.sort((a, b) => a.d2 - b.d2);
    for (const pnl of pending) {
      if (seen.has(pnl.key) || !pnl.live()) continue;
      const te = performance.now(), n0 = this.cands.length;
      pnl.run();
      this.evalMs += performance.now() - te;
      if (this.cands.length > n0) { seen.add(pnl.key); this.panels++; } // panel przycięty bliskim zasięgiem czeka na pełny przebieg
      yield; // ocena jednego panelu to kilka ms (grubość, materiały, połączenia)
    }
    }
    // Otwory ze zbitych szyb przychodzą z osobnej analizy (gra: start analizy paneli w chwili detonacji, szyby równolegle, B9).
    while (!this.openingsReady) { this.waiting = true; yield; }
    this.waiting = false;
    yield* this.interiorPass();
  }

  /** Ciągły materiał (nie grunt) wokół węzła wzdłuż normalnej: [lo, hi] indeksów węzłów w kolumnie (fu, fv). */
  private fineRun(axis: 0 | 1 | 2, fu: number, fv: number, fa: number): [number, number] {
    const { f } = this;
    const { uAxis, vAxis } = AXES[axis];
    const soilIdx = materialIndex("soil");
    const dims = [f.nx, f.ny, f.nz];
    const at = (a: number): boolean => {
      const p = [0, 0, 0];
      p[axis] = a; p[uAxis] = fu; p[vAxis] = fv;
      if (p[0]! < 0 || p[1]! < 0 || p[2]! < 0 || p[0]! >= dims[0]! || p[1]! >= dims[1]! || p[2]! >= dims[2]!) return false;
      const q = p[0]! + f.nx * (p[1]! + f.ny * p[2]!);
      return f.dens[q]! >= ISO_D && f.material[q] !== soilIdx;
    };
    let lo = fa, hi = fa;
    while (at(lo - 1) && fa - lo < 64) lo--;
    while (at(hi + 1) && hi - fa < 64) hi++;
    return [lo, hi];
  }

  private evalPanel(axis: 0 | 1 | 2, members: number[], rStart: number[], rLen: number[], rU: number[], rV: number[], u0: number, u1: number, v0: number, v1: number): void {
    const { f, materials, center, energyJ } = this;
    const { uAxis, vAxis } = AXES[axis];
    const c = f.cell, s = STRIDE, cs = s * c, half = s >> 1;
    const dims = [f.nx, f.ny, f.nz];
    /** Węzeł pola dla (a, u, v) w jednostkach węzłów (nie próbek). */
    const node = (a: number, fu: number, fv: number): number => {
      const p = [0, 0, 0];
      p[axis] = a; p[uAxis] = fu; p[vAxis] = fv;
      if (p[0]! < 0 || p[1]! < 0 || p[2]! < 0 || p[0]! >= dims[0]! || p[1]! >= dims[1]! || p[2]! >= dims[2]!) return -1;
      return p[0]! + f.nx * (p[1]! + f.ny * p[2]!);
    };
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity, sumA = 0, sumU = 0, sumV = 0, sumLen = 0;
    for (const r of members) {
      umin = Math.min(umin, rU[r]!); umax = Math.max(umax, rU[r]!); vmin = Math.min(vmin, rV[r]!); vmax = Math.max(vmax, rV[r]!);
      sumA += rStart[r]! + rLen[r]! / 2; sumU += rU[r]!; sumV += rV[r]!; sumLen += rLen[r]!;
    }
    const n = members.length;
    // Panel przycięty obszarem analizy ma nieznaną rozpiętość (od dołu ściana kończy się na gruncie, więc to nie jest przycięcie).
    if (umin <= u0 || umax >= u1 || vmax >= v1 || (vmin <= v0 && vAxis !== 1)) return;
    const area = n * cs * cs;
    const extU = (umax - umin + 1) * cs, extV = (vmax - vmin + 1) * cs;
    const spanAll = Math.min(extU, extV);
    if (spanAll < MIN_SPAN_M || area < MIN_AREA_M2) return;
    // Rzeczywista grubość z węzłów (próbkowanie co 10 cm dawałoby błąd do 40%): średnia z kilkudziesięciu kolumn panelu.
    let thSum = 0, thN = 0;
    const stepM = Math.max(1, Math.floor(n / 40));
    for (let mi = 0; mi < n; mi += stepM) {
      const r = members[mi]!;
      const fa = (rStart[r]! + Math.floor(rLen[r]! / 2)) * SA + (SA >> 1);
      const [lo, hi] = this.fineRun(axis, rU[r]! * s + half, rV[r]! * s + half, fa);
      thSum += (hi - lo + 1) * c; thN++;
    }
    const thick = thN > 0 ? thSum / thN : (sumLen / n) * SA * c;
    // Żebra i przepony (żebra pustaka, słupki ściany szkieletowej, spoiny wsporne): kolumna, w której warstwa panelu łączy się z materiałem dalej
    // wzdłuż normalnej, jest podporą płyty. Próbki co 10 cm ich nie widzą (żebro 2,5 cm co 17,5 cm), więc szukamy ich węzeł po węźle wzdłuż
    // trzech linii w każdym kierunku; płytą jest największe pole między żebrami, a nie cała ściana. Wcześniej ścianka pustaka 5 cm liczona jako
    // płyta 0,7 × 2,5 m (zamiast ok. 0,18 m między żebrami) pękała od 14 kPa zamiast ok. 200 kPa.
    let bayU = extU, bayV = extV;
    // Położenie warstwy panelu wzdłuż normalnej w każdej kolumnie (środek jej przebiegu), a nie jedno wspólne dla całego panelu: dach pochyły
    // (w polu schodkowy) jest panelem o normalnej pionowej, ale jego warstwa w każdej kolumnie leży na innej wysokości. Sprawdzany na jednej
    // wysokości miał materiał tylko w wąskim pasie, a reszta linii wyglądała jak otwór: przęsło 1 komórka (0,03 m), próg zginania 84 MPa, więc dach
    // domu na ulicy nie pękał nigdy, tylko po zerwaniu połączeń odlatywał w całości jako jedna bryła 5,4 t (logs/ 2026-12-23 19:09).
    // W kolumnie bierzemy punkt jej przebiegu najbliższy wysokości odniesienia (środek przebiegu kolumny środkowej panelu): w ścianie z żebrami
    // (pustak) przebieg kolumny żebra sięga w głąb żebra, a ścianka leży tam, gdzie w pozostałych kolumnach, więc wynik jest jak dawniej; w dachu
    // pochyłym punkt odniesienia leży poza warstwą większości kolumn i bierzemy najbliższy brzeg ich własnej warstwy.
    // Wysokość odniesienia: obejmowana przez najwięcej kolumn panelu (płaszczyzna samej warstwy; dawniej środek przebiegu kolumny środkowej,
    // który w ścianie z żebrami wypadał raz w ściance, raz w głębi żebra).
    let faRef = (rStart[members[Math.floor(n / 2)]!]! + Math.floor(rLen[members[Math.floor(n / 2)]!]! / 2)) * SA + (SA >> 1);
    {
      const cover = new Map<number, number>();
      for (const r of members) for (let a = rStart[r]!; a < rStart[r]! + rLen[r]!; a++) cover.set(a, (cover.get(a) ?? 0) + 1);
      let best = -1;
      for (const [a, k] of cover) if (k > best || (k === best && Math.abs(a * SA + (SA >> 1) - faRef) < 1e-9)) { best = k; faRef = a * SA + (SA >> 1); }
    }
    // Panel pochyły (któraś kolumna próbek nie obejmuje wysokości odniesienia): warstwa przesuwa się też w obrębie kolumny próbek (dach 27°:
    // o komórkę na dwie), więc w każdej kolumnie węzłów szukamy jej w odległości do grubości panelu. Panele płaskie (ściany, płyty) bez zmian.
    const layerAt = new Map<number, number>(), tilted = new Set<number>();
    for (const r of members) {
      const lo = rStart[r]! * SA, hi = (rStart[r]! + rLen[r]!) * SA - 1, key = rU[r]! * 65536 + rV[r]!;
      if (faRef >= lo && faRef <= hi) layerAt.set(key, faRef);
      else { layerAt.set(key, Math.max(lo + (SA >> 1), Math.min(hi - (SA >> 1), faRef))); tilted.add(key); }
    }
    const tReach = Math.max(1, Math.round(thick / c));
    const faAt = (fu: number, fv: number): number => {
      const key = Math.floor(fu / s) * 65536 + Math.floor(fv / s), fa = layerAt.get(key);
      if (fa === undefined) return faRef; // kolumna spoza próbek panelu: wysokość odniesienia
      if (tilted.size === 0) return fa; // panel płaski: jak dotąd (otwór to otwór)
      for (let d = 0; d <= tReach; d++) for (const a of d === 0 ? [fa] : [fa - d, fa + d]) { const q = node(a, fu, fv); if (q >= 0 && f.dens[q]! >= ISO_D) return a; }
      return fa;
    };
    // Największe przęsło bez otworu (między dwoma żebrami lub żebrem i krawędzią panelu): nośność przęseł z dala od wyłomu.
    let intactU = extU, intactV = extV;
    {
      const rc = members[Math.floor(n / 2)]!;
      const faC = (rStart[rc]! + Math.floor(rLen[rc]! / 2)) * SA + (SA >> 1);
      const tCells = Math.max(1, Math.round(thick / c));
      const isRib = (fa: number, fu: number, fv: number): boolean => {
        if (node(fa, fu, fv) < 0 || f.dens[node(fa, fu, fv)]! < ISO_D) return false;
        const [lo, hi] = this.fineRun(axis, fu, fv, fa);
        return hi - lo + 1 > tCells + 2;
      };
      const gapAlong = (alongU: boolean): number => {
        let worst = 0;
        for (const frac of [0.25, 0.5, 0.75]) {
          const a0 = (alongU ? umin : vmin) * s, a1 = (alongU ? umax : vmax) * s + s - 1;
          const o0 = alongU ? vmin : umin, o1 = alongU ? vmax : umax;
          const other = Math.round((o0 + frac * (o1 - o0)) * s + half);
          // Otwór w warstwie (krater, wyłom) nie jest częścią płyty: odcinek od żebra do krawędzi otworu to wspornik (moment wL²/2 zamiast wL²/8 przy
          // podparciu z obu stron, czyli zastępcza rozpiętość 2L), a odcinek między dwoma otworami nie niesie w tym kierunku. Wcześniej linia przez
          // krater łączyła przęsła po obu stronach otworu w jedno (0,85–1,2 m zamiast 0,18 m): ścianka pustaka po wybuchu odpadała w całości.
          let last = a0 - 1, gap = 0, free = false, intact = 0;
          for (let x = a0; x <= a1; x++) {
            const fu = alongU ? x : other, fv = alongU ? other : x;
            const fa = faAt(fu, fv);
            const q = fa < 0 ? -1 : node(fa, fu, fv);
            if (q < 0 || f.dens[q]! < ISO_D) {
              if (last < x - 1 && !free) gap = Math.max(gap, 2 * (x - last - 1));
              last = x; free = true;
              continue;
            }
            if (isRib(fa, fu, fv)) {
              gap = Math.max(gap, (free ? 2 : 1) * (x - last - 1));
              if (!free) intact = Math.max(intact, x - last - 1);
              last = x; free = false;
            }
          }
          gap = Math.max(gap, (free ? 2 : 1) * (a1 - last));
          if (!free) intact = Math.max(intact, a1 - last);
          worst = Math.max(worst, gap);
          worstIntact = Math.max(worstIntact, intact);
        }
        return worst * c;
      };
      let worstIntact = 0;
      bayU = Math.min(extU, Math.max(gapAlong(true), c));
      intactU = Math.min(bayU, Math.max(worstIntact * c, c));
      worstIntact = 0;
      bayV = Math.min(extV, Math.max(gapAlong(false), c));
      intactV = Math.min(bayV, Math.max(worstIntact * c, c));
    }
    const span = Math.min(bayU, bayV), longSide = Math.max(bayU, bayV);
    // Podparte krawędzie: tuż za krawędzią panelu (na wysokości jego warstwy) jest materiał (ściana, strop, grunt) na co najmniej połowie długości.
    // Płyta oparta tylko na dwóch przeciwległych krawędziach niesie jednokierunkowo (deski między dwiema ścianami), na czterech dwukierunkowo.
    const edgeHeld = (alongU: boolean, hi: boolean): boolean => {
      const rc = members[Math.floor(n / 2)]!;
      const faC = (rStart[rc]! + Math.floor(rLen[rc]! / 2)) * SA + (SA >> 1);
      const fixed = alongU ? (hi ? vmax * s + s : vmin * s - 1) : (hi ? umax * s + s : umin * s - 1);
      const inside = alongU ? (hi ? vmax * s : vmin * s) : (hi ? umax * s : umin * s);
      const a0 = (alongU ? umin : vmin) * s, a1 = (alongU ? umax : vmax) * s + s - 1;
      let solid = 0, all = 0;
      for (let x = a0; x <= a1; x += 2) {
        // Wysokość warstwy z kolumny brzegowej panelu (dach pochyły: inna przy każdej krawędzi); brak kolumny: środek panelu jak dotąd.
        const fa = alongU ? faAt(x, inside) : faAt(inside, x);
        const q = alongU ? node(fa, x, fixed) : node(fa, fixed, x);
        all++;
        if (q >= 0 && f.dens[q]! >= ISO_D) solid++;
      }
      return all > 0 && solid >= 0.5 * all;
    };
    const spansU = edgeHeld(false, false) && edgeHeld(false, true); // krawędzie u = min i u = max: płyta może nieść wzdłuż u
    const spansV = edgeHeld(true, false) && edgeHeld(true, true);
    // Materiały (liczba próbek), słoje dominującego materiału, uszkodzenia z pola.
    const counts = new Map<number, number>();
    const grains = new Map<number, number>();
    let dmg = 0, total = 0;
    for (const r of members) {
      const fu = rU[r]! * s + half, fv = rV[r]! * s + half;
      for (let a = rStart[r]!; a < rStart[r]! + rLen[r]!; a++) {
        const q = node(a * SA + (SA >> 1), fu, fv);
        if (q < 0) continue;
        const m = f.material[q]!;
        counts.set(m, (counts.get(m) ?? 0) + 1);
        total++;
        const gk = m * 8 + f.grain.get(q);
        grains.set(gk, (grains.get(gk) ?? 0) + 1);
        if (f.damage) dmg += f.damage.get(q) / 255;
      }
    }
    if (total === 0) return;
    const dominant = bendingDominant(counts, materials);
    const domMat = materials.get(materialIdFromIndex(dominant || 1));
    if (!domMat || domMat.fracture === "shatter" || !domMat.joint) return; // szkło liczy `airBlastPlates`; grunt i miękkie ścianki pomijamy
    const grainOf = (m: number): number => {
      let g = 0, bw = -1;
      for (const [k, w] of grains) if (Math.floor(k / 8) === m && w > bw) { bw = w; g = k % 8; }
      return g;
    };
    // Elementy nośne: sztywność ≥ 20% najsztywniejszego z istotnym udziałem (wełna nic nie niesie).
    const young = (m: Material | undefined) => (m?.joint?.youngGPa ?? 10) * 1e9;
    let eMax = 0;
    for (const [m, w] of counts) if (w / total >= 0.02) eMax = Math.max(eMax, young(materials.get(materialIdFromIndex(m || 1))));
    // Zginanie wzdłuż krótszej rozpiętości: rozciąganie działa wzdłuż tej osi (słoje drewna w poprzek rozpiętości dają wytrzymałość poprzeczną).
    const unit = (a: number) => ({ x: a === 0 ? 1 : 0, y: a === 1 ? 1 : 0, z: a === 2 ? 1 : 0 });
    const parts: Array<{ m: Material | undefined; weight: number; g: number }> = [];
    let eSum = 0, rhoSum = 0, structW = 0, ductile = false, grainDom = 0, rotLimitDeg = Infinity;
    for (const [m, w] of counts) {
      const mm = materials.get(materialIdFromIndex(m || 1));
      rhoSum += (mm?.densityKgM3 ?? 2000) * w;
      if (w / total < 0.02 || young(mm) < 0.2 * eMax) continue;
      const g = grainOf(m);
      parts.push({ m: mm, weight: w, g });
      if (m === dominant) grainDom = g;
      eSum += young(mm) * w; structW += w;
      if (mm?.fracture === "ductile") ductile = true;
      if (mm?.blastRotationDeg !== undefined) rotLimitDeg = Math.min(rotLimitDeg, mm.blastRotationDeg);
    }
    if (parts.length === 0 || structW === 0) return;
    const avgDmg = dmg / total;
    // Wytrzymałość na zginanie przy naprężeniach wzdłuż osi `a` panelu. Zbrojenie (materiał plastyczny) pracuje równolegle z betonem (E·A);
    // w murze bez zbrojenia decyduje najsłabsze ogniwo (zaprawa).
    const tensionAlong = (a: number): number => {
      const nrm = unit(a);
      if (ductile && parts.length > 1) return compositeTensionPa(parts, grainDom, nrm, avgDmg);
      let weakest = Infinity;
      for (const pt of parts) weakest = Math.min(weakest, sectionStrengthPa(pt.m, pt.g, nrm));
      return weakest * (1 - FIELD_DAMAGE_TENSION_LOSS * Math.min(1, avgDmg));
    };
    // Płyta ortotropowa (drewno: włókna 45 MPa, w poprzek 2,5 MPa) wg twierdzenia afinicznego Johansena: odpowiada izotropowej o wytrzymałości
    // kierunku mocniejszego, z wymiarem w kierunku słabszym wydłużonym o 1/√(f_słaby/f_mocny). Ściana z pionowych desek niesie więc pionowo,
    // wzdłuż włókien; dawniej liczona tylko w krótszym kierunku (w poprzek włókien) pękała od 16 kPa zamiast ok. 100 kPa.
    const fU = tensionAlong(uAxis), fV = tensionAlong(vAxis);
    let failPa: number;
    if (spansU !== spansV) {
      // Jednokierunkowo: pas o rozpiętości między podporami, wytrzymałość w tym kierunku (β = 0,75, pas nieskończony).
      failPa = spansU ? plateFailurePa(fU, thick, bayU, 0.75) : plateFailurePa(fV, thick, bayV, 0.75);
    } else {
      // Podparta w obu kierunkach (albo nierozpoznane podparcie: dawne założenie płyty podpartej na obwodzie).
      const strongU = fU >= fV;
      const fS = Math.max(fU, fV), mu = Math.max(1e-3, Math.min(fU, fV) / Math.max(fS, 1));
      const lS = strongU ? bayU : bayV, lW = (strongU ? bayV : bayU) / Math.sqrt(mu);
      failPa = plateFailurePa(fS, thick, Math.min(lS, lW), plateBeta(Math.max(lS, lW), Math.min(lS, lW)));
    }
    // Obciążenie: nadciśnienie na środku panelu po osłonięciu; odbicie rośnie z kątem padania względem normalnej panelu.
    const mean = [0, 0, 0];
    mean[axis] = ((sumA / n) * SA + (SA >> 1)) * c; mean[uAxis] = ((sumU / n) * s + half) * c; mean[vAxis] = ((sumV / n) * s + half) * c;
    const ctr = { x: mean[0]!, y: mean[1]!, z: mean[2]! };
    // Fala dochodzi do lica panelu od strony ładunku (nie do środka): droga i odległość liczą się do lica, bo marsz do środka przechodziłby przez własny
    // materiał panelu, który (jako zbyt wytrzymały dla promienia wybuchu) osłaniałby sam siebie całkowicie.
    const toCtr = { x: ctr.x - center.x, y: ctr.y - center.y, z: ctr.z - center.z };
    const faceSign = Math.sign(axis === 0 ? toCtr.x : axis === 1 ? toCtr.y : toCtr.z) || 1;
    const face = { ...ctr };
    const faceKey = axis === 0 ? "x" : axis === 1 ? "y" : "z";
    face[faceKey] = ctr[faceKey] - faceSign * (thick / 2 + 1.5 * c);
    const to = { x: face.x - center.x, y: face.y - center.y, z: face.z - center.z };
    const dist = Math.hypot(to.x, to.y, to.z);
    // Ciśnienie w punkcie lica: droga fali (osłonięcie, objazd) i kąt padania.
    // `back`: lico od strony przeciwnej do ładunku. Fala dochodzi tam objazdem (krawędzie, szczeliny, nad ścianą) i nie odbija się prostopadle.
    const pressureAt = (fp: { x: number; y: number; z: number }, back = false): { p: number; len: number } => {
      const tv = { x: fp.x - center.x, y: fp.y - center.y, z: fp.z - center.z };
      const dd = Math.hypot(tv.x, tv.y, tv.z);
      const rt = this.route(fp);
      const tt = typeof rt === "number" ? rt : rt.t;
      const ll = typeof rt === "number" ? dd : rt.length;
      const ci = Math.abs((axis === 0 ? tv.x : axis === 1 ? tv.y : tv.z) / Math.max(dd, 1e-6));
      return { p: tt <= 0.02 ? 0 : reflectedPressurePa(airOverpressurePa(energyJ, ll) * tt, back ? 0 : ci), len: ll };
    };
    let { p, len } = pressureAt(face);
    const back = { ...face };
    back[faceKey] = ctr[faceKey] + faceSign * (thick / 2 + 1.5 * c);
    const gasProbe = (side: number) => { const q = { ...ctr }; q[faceKey] = ctr[faceKey] + side * faceSign * (thick / 2 + 0.25); return q; };
    let frontPts: Array<{ p: number; len: number }> = [{ p, len }];
    const backQ: Array<{ x: number; y: number; z: number }> = [];
    // Lico tylne: póki panel stoi, fala nie przechodzi przez niego, tylko obchodzi jego krawędzie (ugięcie fali na krawędzi, strata jak w `airRoute`:
    // połowa ciśnienia na zakręcie). Droga = ładunek → punkt na krawędzi (z osłonięciem jak dla lica) → punkt lica tylnego, jeśli ten odcinek jest
    // wolny (pomieszczenie zamknięte ścianami nie dostaje fali z zewnątrz; jego ciśnienie liczy drugi przebieg).
    const uk0 = uAxis === 0 ? "x" : uAxis === 1 ? "y" : "z", vk0 = vAxis === 0 ? "x" : vAxis === 1 ? "y" : "z";
    const uLo = umin * s * c, uHi = (umax * s + s) * c, vLo = vmin * s * c, vHi = (vmax * s + s) * c;
    const clear = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean => {
      const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), steps = Math.ceil(L / c);
      for (let k = 2; k < steps - 1; k++) {
        const t = k / steps;
        const i = Math.floor((a.x + (b.x - a.x) * t) / c), j = Math.floor((a.y + (b.y - a.y) * t) / c), kk = Math.floor((a.z + (b.z - a.z) * t) / c);
        if (i < 0 || j < 0 || kk < 0 || i >= f.nx || j >= f.ny || kk >= f.nz) return true; // poza polem: otwarte
        if (f.dens[f.idx(i, j, kk)]! >= ISO_D) return false;
      }
      return true;
    };
    // Punkty za krawędziami (po 5 na krawędź, odsunięte o 2 komórki: fala okrąża krawędź, nie przechodzi przez nią) z drogą fali liczoną raz na panel.
    type EdgePt = { e: { x: number; y: number; z: number }; e2: { x: number; y: number; z: number }; tt: number; l1: number };
    let edgeMemo: EdgePt[] | null = null;
    const edgePts = (): EdgePt[] => {
      if (edgeMemo) return edgeMemo;
      edgeMemo = [];
      const m = 2 * c;
      for (const edge of [0, 1, 2, 3]) for (let k = 0; k <= 4; k++) {
        const e = { ...face };
        e[faceKey] = ctr[faceKey];
        const tU = uLo + ((uHi - uLo) * k) / 4, tV = vLo + ((vHi - vLo) * k) / 4;
        if (edge === 0) { e[uk0] = uLo - m; e[vk0] = tV; } else if (edge === 1) { e[uk0] = uHi + m; e[vk0] = tV; } else if (edge === 2) { e[uk0] = tU; e[vk0] = vLo - m; } else { e[uk0] = tU; e[vk0] = vHi + m; }
        if (e.y < 0) continue;
        // Za krawędzią: ten sam punkt przesunięty na płaszczyznę lica tylnego (fala owija się wokół rogu), dalej wzdłuż lica do punktu.
        const e2 = { ...e };
        e2[faceKey] = back[faceKey];
        if (!clear(e, e2)) continue;
        const rt = this.route(e);
        const tt = typeof rt === "number" ? rt : rt.t;
        if (tt <= 0.02) continue;
        edgeMemo.push({ e, e2, tt, l1: typeof rt === "number" ? Math.hypot(e.x - center.x, e.y - center.y, e.z - center.z) : rt.length });
      }
      return edgeMemo;
    };
    const backAt = (fp: { x: number; y: number; z: number }): { p: number; len: number } => {
      let best = { p: 0, len: Infinity };
      for (const { e, e2, tt, l1 } of edgePts()) {
        if (!clear(e2, fp)) continue;
        const ll = l1 + Math.hypot(e2.x - e.x, e2.y - e.y, e2.z - e.z) + Math.hypot(fp.x - e2.x, fp.y - e2.y, fp.z - e2.z);
        // Strata na krawędzi rośnie z kątem skrętu fali: fala biegnąca wzdłuż ściany (skręt ≈ 0) omija ją bez straty, za ścianą ustawioną
        // czołem do ładunku (skręt ≥ 90°) zostaje połowa (Skews 1967: nadciśnienie za narożnikiem 90° ok. 0,4–0,6 padającego).
        const ax = e.x - center.x, ay = e.y - center.y, az = e.z - center.z, bx = fp.x - e.x, by = fp.y - e.y, bz = fp.z - e.z;
        const cosT = (ax * bx + ay * by + az * bz) / Math.max(1e-9, Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz));
        const turn = Math.min(1, Math.acos(Math.max(-1, Math.min(1, cosT))) / (Math.PI / 2));
        const pp = airOverpressurePa(energyJ, ll) * tt * (1 - (1 - EDGE_DIFFRACTION) * turn);
        if (pp > best.p) best = { p: pp, len: ll };
      }
      return best.p > 0 ? best : { p: 0, len: Math.hypot(fp.x - center.x, fp.y - center.y, fp.z - center.z) };
    };
    // Panel obciążony istotnie: ciśnienie średnie z lica (środek i cztery punkty w ćwiartkach), nie z jednego promienia do środka. Jeden promień
    // dawał wynik zależny od tego, czy prosta do środka lica mija narożnik o kilka cm: ten sam panel w domku dostawał 196 kPa albo 2,3 MPa.
    // Obciążenie panelu istotnie obciążonego: siatka 3 × 3 punktów na obu licach, każdy z własnym ciśnieniem i chwilą dojścia fali
    // (UFC 3-340-02, 2-15: ściana boczna i tylna, współczynnik obciążenia równoważnego C_E). Fala biegnąca wzdłuż ściany (ściana w jednej linii
    // ze ścianą trafioną) ma fazę dodatnią krótszą niż panel, więc obciąża naraz tylko jego pas, a ta sama fala obchodzi wolnostojącą ścianę
    // i naciska ją od tyłu: liczy się różnica lic w czasie, nie szczyt na jednym licu. Wcześniej cały panel dostawał naraz szczyt z lica od ładunku:
    // PG-7 w ścianę USA łamał sąsiednią ścianę EU (1,7–3 m) i lite drewno 5 m dalej, choć fala szła wzdłuż nich.
    // Gazy w pomieszczeniu ładunku: na licu w środku pchają od niego, po obu stronach (ścianka w jednym pokoju) się znoszą.
    const gas = this.opts.gas, gasSign = gas ? (gas.inside(gasProbe(-1)) ? 1 : 0) - (gas.inside(gasProbe(1)) ? 1 : 0) : 0, gasPa = gas ? gas.pa * gasSign : 0;
    if (p >= 0.1 * failPa || Math.abs(gasPa) >= 0.1 * failPa) {
      frontPts = [];
      const uk = uAxis === 0 ? "x" : uAxis === 1 ? "y" : "z", vk = vAxis === 0 ? "x" : vAxis === 1 ? "y" : "z";
      for (const fv of [1 / 6, 0.5, 5 / 6]) for (const fu of [1 / 6, 0.5, 5 / 6]) {
        const q = { ...face }, qb = { ...back };
        q[uk] = qb[uk] = ((umin + fu * (umax - umin)) * s + half) * c;
        q[vk] = qb[vk] = ((vmin + fv * (vmax - vmin)) * s + half) * c;
        frontPts.push(pressureAt(q));
        backQ.push(qb);
      }
      p = frontPts.reduce((a, r) => a + r.p, 0) / frontPts.length;
      len = frontPts.reduce((a, r) => a + r.len, 0) / frontPts.length;
    }
    const rho = rhoSum / total;
    const omega = plateNaturalOmega(eSum / structW, rho, thick, longSide, span);
    const dur = airPositiveDurationS(energyJ, Math.max(len, 0.5));
    // Obciążenie netto w czasie (Pa, dodatnie = od ładunku): średnia z punktów lica minus średnia z punktów lica tylnego, profil Friedlandera.
    const pulse = (pts: Array<{ p: number; len: number }>) => pts.map((r) => ({ p: r.p, arr: r.len / AIR_SOUND_SPEED, dur: airPositiveDurationS(energyJ, Math.max(r.len, 0.5)) }));
    const fP = pulse(frontPts);
    const dlfApprox = dynamicLoadFactor(omega, dur);
    // Obciążenie i odpowiedź płyty; lico tylne (`withBack`) może je tylko zmniejszyć, więc liczymy je dopiero, gdy panel zawodzi przy samym przednim.
    const domDuctile = domMat.fracture === "ductile";
    // Ugięcie graniczne: obrót podpory θ przy połowie rozpiętości (y = L/2 · tg θ).
    const rotLimitM = rotLimitDeg < Infinity ? (span / 2) * Math.tan((rotLimitDeg * Math.PI) / 180) : Infinity;
    const gasAt = Math.max(...fP.map((q) => q.arr)); // gazy wyrównują się po pierwszych odbiciach fali
    const loadFor = (withBack: boolean) => {
      const bP = withBack && backQ.length ? pulse(backQ.map(backAt)) : [];
      const load = (t: number): number => {
        let a = 0, b = 0;
        // Tylko faza dodatnia: profil b = 1 ma fazę ujemną równą dodatniej (całka zero), więc przy szybkim impulsie i wolnej płycie znosiłby jej
        // pęd (bezpośrednie trafienie PG-7 w 10 cm drewna dawało 44 kPa zamiast ok. 140 kPa). Mierzona faza ujemna jest znacznie słabsza.
        for (const q of fP) a += Math.max(0, friedlanderPa(q.p, q.dur, t - q.arr));
        for (const q of bP) b += Math.max(0, friedlanderPa(q.p, q.dur, t - q.arr));
        return a / fP.length - (bP.length ? b / bP.length : 0) + (gasPa && t > gasAt ? gasPa * Math.exp(-(t - gasAt) / gas!.tauS) : 0);
      };
      const lastArr = Math.max(...fP.map((q) => q.arr + 4 * q.dur), ...bP.map((q) => q.arr + 4 * q.dur)) + (gasPa ? Math.min(0.08, 2 * gas!.tauS) : 0);
      const endS = lastArr + Math.PI / omega + 0.002; // szczyt ugięcia płyty po impulsie przychodzi po ok. ćwierć okresu
      // Panel mało obciążony (p < 10% nośności) nie może pęknąć: wystarcza przybliżenie DLF zamiast całkowania.
      let resp = frontPts.length > 1 ? plateResponse(omega, load, endS, failPa, lastArr) : { peakPa: p * dlfApprox, failS: p * dlfApprox >= failPa ? 0 : Infinity };
      // Płyta ciągliwa (stal, żelbet) po przekroczeniu nośności płynie plastycznie; odpada dopiero, gdy obrót podpory przekroczy granicę materiału.
      let rotDeg = 0, permM = 0;
      if (domDuctile) {
        // Ugięcie plastyczne liczymy też bez granicy obrotu (materiał bez `blastRotationDeg` nie odpada, ale zostaje ugięty).
        const pl = resp.peakPa >= failPa ? plasticPlateResponse(omega, load, endS, failPa, rho * thick, rotLimitM, lastArr) : { maxDeflM: 0, failS: Infinity };
        rotDeg = (Math.atan(pl.maxDeflM / (span / 2)) * 180) / Math.PI;
        permM = Math.max(0, pl.maxDeflM - failPa / (omega * omega * rho * thick));
        resp = { peakPa: resp.peakPa, failS: rotLimitM < Infinity ? pl.failS : Infinity };
      }
      // Impuls netto do kryterium przewrócenia: faza dodatnia lica przedniego minus tylnego (średnie z punktów). Przewracanie trwa setki ms, więc
      // pęd od lica tylnego, choć przychodzi później, odbiera ścianie ruch.
      const meanImp = (pts: typeof fP) => (pts.length ? pts.reduce((acc, q) => acc + friedlanderImpulse(q.p, q.dur), 0) / pts.length : 0);
      const netImpulse = frontPts.length > 1 ? Math.max(0, meanImp(fP) - meanImp(bP) + gasPa * (gas?.tauS ?? 0)) : friedlanderImpulse(p, dur);
      return { load, endS, resp, eq: resp.peakPa, dlf: p > 0 ? resp.peakPa / p : dlfApprox, netImpulse, rotDeg, permM };
    };
    let L = loadFor(false);
    const materialId = materialIdFromIndex(dominant || 1);

    // Węzły panelu: ciągły materiał wokół próbki w każdej kolumnie członków (pełna grubość, także krawędzie poza próbkami).
    // Tylko warstwa panelu: grubość z kolumny próbki (tam warstwa jest ograniczona pustką z obu stron). Kolumna trafiająca w żebro ma materiał dalej
    // wzdłuż normalnej (żebro, ścianki wewnętrzne, tynk z drugiej strony): warstwa odpada na styku z żebrem, a żebro zostaje. Wcześniej z każdą
    // kolumną żebra wycinała się cała grubość ściany: zerwana zewnętrzna ścianka pustaka zabierała wszystkie żebra, a resztka ściany odpadała jako
    // materiał bez połączenia z gruntem (PG-7 w ścianę EU: z 59 tys. węzłów zostawało 24 tys.).
    const columnNodes = (list: number[], u: number, v: number, fa: number): boolean => {
      const [l0, l1] = this.fineRun(axis, u * s + half, v * s + half, fa);
      for (let dv = 0; dv < s; dv++) for (let du = 0; du < s; du++) {
        const fu = u * s + du, fv = v * s + dv;
        const [lo0, hi0] = this.fineRun(axis, fu, fv, fa);
        const lo = Math.max(lo0, Math.min(l0, fa)), hi = Math.min(hi0, Math.max(l1, fa));
        for (let a = lo; a <= hi; a++) {
          const q = node(a, fu, fv);
          if (q >= 0) list.push(q);
        }
      }
      return list.length <= MAX_NODES;
    };
    let contactMemo: Contact | null = null;
    const contact = (): Contact => {
      if (contactMemo) return contactMemo;
      const memberKey = new Set<number>();
      const KEY = 65536;
      for (const r of members) memberKey.add(rU[r]! * KEY + rV[r]!);
      const panelMat = domMat;
      const ct: Contact = { tensionPlus: 0, tensionMinus: 0, shearN: 0, blockPlus: false, blockMinus: false, slipM: 0, overlap: [], kinds: [] };
      let slipW = 0, capW = 0, areaPlus = 0, areaMinus = 0;
      const seen = new Set<number>(memberKey);
      const kinds = new Set<string>();
      const matAt = (a: number, fu: number, fv: number): { idx: number; solid: boolean } => {
        const q = node(a, fu, fv);
        if (q < 0 || f.dens[q]! < ISO_D) return { idx: 0, solid: false };
        return { idx: f.material[q]!, solid: true };
      };
      const soilIdx = materialIndex("soil");
      const stack: Array<[number, number, number, number]> = []; // kolumna zakładki: u, v, głębokość, fa warstwy
      for (const r of members) {
        const u = rU[r]!, v = rV[r]!;
        const fa = (rStart[r]! + Math.floor(rLen[r]! / 2)) * SA + (SA >> 1);
        for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nu = u + du, nv = v + dv, k = nu * KEY + nv;
          if (memberKey.has(k)) continue;
          const here = matAt(fa, nu * s + half, nv * s + half);
          if (!here.solid) continue; // krawędź wolna (otwór, brzeg)
          if (here.idx === soilIdx) continue; // grunt: oparcie, nie połączenie
          const m2 = materials.get(materialIdFromIndex(here.idx));
          if (m2 && m2.id !== panelMat.id) {
            // Styk czołowy z innym materiałem (mur na płycie, ściana w ścianie): ześlizg wzdłuż styku na polu krawędzi × grubość.
            const spec = connectionSpec(panelMat, m2);
            const a = cs * thick;
            ct.shearN += spec.shearPa * a;
            capW += spec.shearPa * a; slipW += spec.slipM * spec.shearPa * a;
            kinds.add(spec.kind);
          } else if (!seen.has(k)) {
            seen.add(k);
            stack.push([nu, nv, 1, fa]);
          }
        }
      }
      // Zakładka: ta sama warstwa ciągnie się dalej nad podporą (poszycie dachu nad murem). Podpora po obu stronach osi panelu.
      let guardN = 0;
      while (stack.length > 0 && guardN++ < 3000) {
        const [u, v, depth, fa] = stack.pop()!;
        const fu = u * s + half, fv = v * s + half;
        const own = matAt(fa, fu, fv);
        if (!own.solid || own.idx === soilIdx) continue;
        if (own.idx !== (materialIndex(panelMat.id))) continue; // warstwa się kończy (inny materiał): nie ma zakładki
        const [lo2, hi2] = this.fineRun(axis, fu, fv, fa);
        // Warstwa panelu w tej kolumnie to ciągły przebieg materiału panelu wokół `fa`.
        let a0 = fa, a1 = fa;
        while (a0 - 1 >= lo2 && matAt(a0 - 1, fu, fv).idx === own.idx) a0--;
        while (a1 + 1 <= hi2 && matAt(a1 + 1, fu, fv).idx === own.idx) a1++;
        let supported = false;
        for (const side of [-1, 1] as const) {
          const q = side < 0 ? a0 - 1 : a1 + 1;
          if (q < lo2 || q > hi2) continue;
          const sm = matAt(q, fu, fv);
          if (!sm.solid || sm.idx === own.idx) continue;
          const sup = sm.idx === soilIdx ? undefined : materials.get(materialIdFromIndex(sm.idx));
          const spec = connectionSpec(panelMat, sup ?? materials.get("soil"));
          const a = cs * cs;
          if (side < 0) { ct.tensionPlus += spec.tensionPa * a; areaMinus += a; } else { ct.tensionMinus += spec.tensionPa * a; areaPlus += a; }
          capW += spec.tensionPa * a; slipW += spec.slipM * spec.tensionPa * a;
          kinds.add(spec.kind);
          supported = true;
        }
        if (supported) ct.overlap.push([u, v, fa]);
        if (depth < OVERLAP_DEPTH) {
          for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const k = (u + du) * KEY + (v + dv);
            if (seen.has(k)) continue;
            seen.add(k);
            stack.push([u + du, v + dv, depth + 1, fa]);
          }
        }
      }
      ct.blockPlus = areaPlus > 0 && areaPlus >= areaMinus; // podpora nad panelem: ruch w +oś ją ściska
      ct.blockMinus = areaMinus > 0 && areaMinus >= areaPlus;
      ct.slipM = capW > 0 ? slipW / capW : 0.002;
      ct.kinds = [...kinds];
      contactMemo = ct;
      return ct;
    };
    // Panel z żebrami (przęsło mniejsze niż panel: ścianka pustaka między żebrami, poszycie między słupkami) to zbiór niezależnych przęseł, każde pod
    // własnym ciśnieniem: przy zerwaniu płyty odpadają tylko przęsła, w których ciśnienie miejscowe (spadek z odległością od ładunku, przy tym samym
    // przepuszczaniu i współczynniku dynamicznym co średnio na panelu) przekracza nośność. Wcześniej pękała cała warstwa: PG-7 w ścianę EU zrywał
    // 2 m² zewnętrznej ścianki, a za nią resztę ściany bez połączenia z gruntem. Połączenie (oderwanie od podpór) dotyczy zawsze całego panelu.
    const ribbed = bayU < extU - c || bayV < extV - c;
    // Nośność przęsła z dala od otworu: zginanie płyty skaluje się jak 1/L² krótszego przęsła (to samo podparcie i materiał).
    const failIntactPa = failPa * (span / Math.max(c, Math.min(intactU, intactV))) ** 2;
    const bayFails = (r: number): boolean => {
      const pos = [0, 0, 0];
      pos[axis] = ((rStart[r]! + rLen[r]! / 2) * SA + (SA >> 1)) * c; pos[uAxis] = (rU[r]! * s + half) * c; pos[vAxis] = (rV[r]! * s + half) * c;
      const dm = Math.max(0.05, Math.hypot(pos[0]! - center.x, pos[1]! - center.y, pos[2]! - center.z));
      return p * (airOverpressurePa(energyJ, dm) / airOverpressurePa(energyJ, Math.max(0.05, dist))) * L.dlf >= failIntactPa;
    };
    const build = (withOverlap = false): Int32Array | null => {
      const list: number[] = [];
      let chosen = members;
      if (ribbed && !withOverlap) {
        chosen = members.filter(bayFails);
        if (chosen.length === 0) {
          // Średnie obciążenie przekracza nośność, a żadne przęsło osobno nie: odpada przęsło najbliższe ładunkowi.
          let best = members[0]!, bd = Infinity;
          for (const r of members) {
            const pos = [0, 0, 0];
            pos[axis] = ((rStart[r]! + rLen[r]! / 2) * SA + (SA >> 1)) * c; pos[uAxis] = (rU[r]! * s + half) * c; pos[vAxis] = (rV[r]! * s + half) * c;
            const d2 = (pos[0]! - center.x) ** 2 + (pos[1]! - center.y) ** 2 + (pos[2]! - center.z) ** 2;
            if (d2 < bd) { bd = d2; best = r; }
          }
          chosen = [best];
        }
      }
      for (const r of chosen) {
        if (!columnNodes(list, rU[r]!, rV[r]!, (rStart[r]! + Math.floor(rLen[r]! / 2)) * SA + (SA >> 1))) return null;
      }
      if (withOverlap) for (const [u, v, fa] of contact().overlap) if (!columnNodes(list, u, v, fa)) return null;
      return Int32Array.from(list);
    };
    const uw = axis === 1 ? -1 : (Math.sign(axis === 0 ? to.x : to.z) || 1);
    const massKg = rho * thick * area;
    const cand: Cand = { axis, ctr, thick, span, longSide, area, failPa, omega, pExt: p, dur, dist, failed: false, materialId, build, uw, massKg, contact, load: L.load, endS: L.endS, ductile: domDuctile, rotLimitM, arealKgM2: rho * thick };
    this.cands.push(cand);
    // Ściana niezbrojona z materiału kruchego (mur, beton bez stali) po zarysowaniu stoi dalej i przewraca się dopiero, gdy impuls fali
    // przekroczy `rockingCollapseImpulse` (praca ciężaru na wychylenie o grubość). Bez tego zarysowanie (próg rzędu 10 kPa) odrywało całe ściany:
    // jeden PG-7 przy domku zrywał ściany z cegły 20 cm w 3–4 m (161 kPa, impuls ok. 120 Pa·s wobec ok. 500 Pa·s potrzebnych do przewrócenia).
    const brittleWall = axis !== 1 && !ductile && domMat.fracture === "crumble";
    const decide = () => {
      const standsCracked = brittleWall && L.netImpulse < rockingCollapseImpulse(rho * thick, thick);
    // Płyta z materiału ciągliwego (stal, PVC, blacha) po przekroczeniu nośności na zginanie ugina się trwale (tryb I Menkesa i Opata 1973,
    // przeguby plastyczne na liniach załomów), a nie odpada: oderwanie wymaga zerwania połączeń (niżej, `connectionFails`). Dawniej płyta stalowa
    // 5 cm trafiona PG-7 odrywała się w całości (2 t) z samego zginania.
    // Gdy zawodzi i płyta, i połączenie, rozstrzyga kolejność w czasie: łącznik puszcza po kilku mm przesuwu, płyta pęka dopiero przy szczytowym
    // ugięciu; panel oderwany od podpór przestaje się zginać.
      const plateFails = p >= 0.2 * failPa && (cand.ductile ? L.resp.failS < Infinity : L.eq >= failPa && !standsCracked);
      const connS = p >= CONNECTION_MIN_PA ? this.connectionReleaseS(cand, L.load, Math.max(L.endS, dist / AIR_SOUND_SPEED + 5 * dur + 0.01)) : Infinity;
      return { plate: plateFails && L.resp.failS <= connS, conn: connS < Infinity };
    };
    let d = decide();
    if ((d.plate || d.conn) && backQ.length) {
      L = loadFor(true);
      cand.load = L.load; cand.endS = L.endS;
      d = decide();
    } else if (backQ.length) {
      // Panel wytrzymał przy samym licu przednim; drugi przebieg (pomieszczenia) dostaje pełne obciążenie dopiero na żądanie.
      let full: ReturnType<typeof loadFor> | null = null;
      cand.load = (t) => (full ??= loadFor(true)).load(t);
    }
    this.trace.push({ axis, materialId, thicknessM: thick, spanM: span, longM: longSide, areaM2: area, failPa, equivalentPa: L.eq, distance: dist, rotationDeg: L.rotDeg });
    if (d.plate) this.fail(cand, p, L.eq, L.dlf);
    else if (d.conn) this.fail(cand, p, p, 1, "polaczenie");
    else if (cand.ductile && L.permM > 0) this.bends.push({ center: ctr, axis, dir: uw, radiusM: span / 2, permanentM: L.permM, distance: dist, materialId });
  }

  private fail(c: Cand, p: number, eq: number, dlf: number, mode: "plyta" | "polaczenie" = "plyta"): void {
    let memo: Int32Array | null | undefined;
    const nodes = (): Int32Array | null => (memo === undefined ? (memo = c.build(mode === "polaczenie")) : memo);
    c.failed = true;
    this.hits.push({ center: c.ctr, pressurePa: p, equivalentPa: eq, failPa: c.failPa, thicknessM: c.thick, spanM: c.span, longM: c.longSide, areaM2: c.area, distance: c.dist, axis: c.axis, nodes, materialId: c.materialId, durationS: c.dur, dlf, mode });
  }

  /**
   * Połączenie z podporami: obciążenie `load(t)` (Pa, dodatnie = dociska panel w kierunku `uw` na jego osi) działa na pole panelu jako siła
   * poprzeczna do niego. Ruch w stronę podpory blokuje ściskanie; ruch od podpory hamują łączniki (rozciąganie) i styki czołowe (ścinanie)
   * oraz ciężar (dach unoszony). Panel odpada, gdy w czasie obciążenia przesunie się o `slipM` (rozluźnione łączniki puszczają).
   */
  /** Chwila (s) zerwania połączenia z podporami pod obciążeniem `load` (Infinity, gdy wytrzymuje). */
  private connectionReleaseS(c: Cand, load: (t: number) => number, endS: number): number {
    let first = Infinity;
    const ct = c.contact();
    for (const dir of [1, -1] as const) {
      if (dir > 0 ? ct.blockPlus : ct.blockMinus) continue;
      const cap = ct.shearN + (dir > 0 ? ct.tensionPlus : ct.tensionMinus);
      if (cap <= 0 && ct.overlap.length === 0 && ct.shearN === 0) continue; // panel z wolnymi krawędziami, bez żadnej podpory: nie jest tym modelem połączeń
      const hold = c.axis === 1 ? dir * c.massKg * 9.81 : 0; // unoszenie pod górę pokonuje ciężar, opadanie go wspomaga
      const r = releaseUnderLoad(c.massKg, (t) => dir * c.uw * load(t) * c.area, cap, hold, Math.max(ct.slipM, 1e-4), endS);
      if (r.released) first = Math.min(first, r.t);
    }
    return first;
  }

  /**
   * Drugi przebieg: ciśnienie wewnątrz zamkniętych pomieszczeń. Dla każdego panelu, który wytrzymał, szukamy pomieszczenia po stronie od ładunku
   * (zalewanie powietrza co 10 cm, limit kubatury; wyjście poza pole = otwarte, bez efektu). Otwory to wcześniej złamane panele i zbite szyby
   * z tego pomieszczenia; ciśnienie wewnątrz z `interiorPressureSeries` odejmujemy od obciążenia zewnętrznego i całkujemy odpowiedź płyty.
   * Dach unoszony od środka i tylna ściana wypychana na zewnątrz łamią się tym samym kryterium co reszta.
   */
  private *interiorPass(): Generator<void, void, void> {
    const { f, center } = this;
    const g = STRIDE, cg = g * f.cell;
    const gx = Math.ceil(f.nx / g), gy = Math.ceil(f.ny / g), gz = Math.ceil(f.nz / g);
    const key = (i: number, j: number, k: number): number => i + gx * (j + gy * k);
    // Komórka jest ścianą, jeśli którykolwiek z jej 4³ węzłów jest pełny: warstwa cieńsza niż komórka (poszycie 5 cm, płyta g-k) nie może prześlizgnąć się przez próbkowanie.
    // Wynik na komórkę zapamiętany na czas przebiegu (0 = nieznany, 1 = pusta, 2 = ściana): zalewanie pyta o każdą komórkę od każdego z 6 sąsiadów.
    const solidMemo = new Uint8Array(gx * gy * gz);
    const solidAt = (i: number, j: number, k: number): boolean => {
      const q = key(i, j, k), m = solidMemo[q]!;
      if (m !== 0) return m === 2;
      const r = solidScan(i, j, k);
      solidMemo[q] = r ? 2 : 1;
      return r;
    };
    const solidScan = (i: number, j: number, k: number): boolean => {
      const nxf = f.nx, nyf = f.ny, d = f.dens;
      for (let dk = 0; dk < g; dk++) {
        const kk = k * g + dk;
        if (kk >= f.nz) break;
        for (let dj = 0; dj < g; dj++) {
          const jj = j * g + dj;
          if (jj >= nyf) break;
          const row = nxf * (jj + nyf * kk) + i * g;
          for (let di = 0; di < g; di++) if (i * g + di < nxf && d[row + di]! >= ISO_D) return true;
        }
      }
      return false;
    };
    interface Room { cells: Set<number> | null; volume: number }
    const roomOf = new Map<number, Room>();
    // Zalewanie przerywane co 1000 komórek (generator; co 20 tys. dawało kroki do 200 ms w lochach, co 4 tys. do 40 ms): otwarta przestrzeń wokół domku to do 300 tys. komórek, ok. 130 ms w jednej klatce.
    const flood = function* (i0: number, j0: number, k0: number): Generator<void, Room, void> {
      const cells = new Set<number>();
      const stack = [key(i0, j0, k0)];
      cells.add(stack[0]!);
      let open = false;
      let visited = 0;
      while (stack.length > 0) {
        if (++visited % 1_000 === 0) yield;
        const kk = stack.pop()!;
        const i = kk % gx, j = Math.floor(kk / gx) % gy, k = Math.floor(kk / (gx * gy));
        for (const [di, dj, dk] of NEIGH) {
          const a = i + di, b = j + dj, c = k + dk;
          if (a < 0 || b < 0 || c < 0 || a >= gx || b >= gy || c >= gz) { open = true; continue; }
          const q = key(a, b, c);
          if (cells.has(q)) continue;
          // Dojście do przestrzeni już uznanej za otwartą (poprzednie zalewanie przerwane na MAX_ROOM_CELLS albo na brzegu pola): ta też jest otwarta.
          // Bez tego każdy panel z sondą poza zapamiętanym kawałkiem zalewał od nowa te same 300 tys. komórek (lochy > 300 m³: 6–13 s na wybuch).
          if (roomOf.get(q)?.cells === null) { open = true; break; }
          if (solidAt(a, b, c)) continue;
          cells.add(q);
          if (cells.size > MAX_ROOM_CELLS) { open = true; break; }
          stack.push(q);
        }
        if (open) break;
      }
      const room: Room = open ? { cells: null, volume: 0 } : { cells, volume: cells.size * cg ** 3 };
      // Komórki odwiedzone przy zalewaniu otwartej przestrzeni też są otwarte (spójne z nią): zapamiętane, żeby kolejne panele po tej samej stronie
      // nie zalewały jej od nowa (do 300 tys. komórek za każdym razem; 140 ms w jednej klatce po strzale w linię ścian).
      for (const q of cells) roomOf.set(q, room);
      return room;
    };
    const cellAt = (x: number, y: number, z: number): [number, number, number] => [Math.floor(x / cg), Math.floor(y / cg), Math.floor(z / cg)];
    const roomAt = function* (x: number, y: number, z: number): Generator<void, Room | null, void> {
      const [i, j, k] = cellAt(x, y, z);
      if (i < 0 || j < 0 || k < 0 || i >= gx || j >= gy || k >= gz || solidAt(i, j, k)) return null;
      return roomOf.get(key(i, j, k)) ?? (yield* flood(i, j, k));
    };
    for (let pass = 0; pass < 2; pass++) {
      let added = false;
      for (const c of this.cands) {
        if (c.failed) continue;
        yield; // szukanie pokoju po obu stronach panelu to kilka ms
        const e = c.axis === 0 ? [1, 0, 0] : c.axis === 1 ? [0, 1, 0] : [0, 0, 1];
        const tc = [c.ctr.x - center.x, c.ctr.y - center.y, c.ctr.z - center.z];
        // Wnętrze może leżeć po obu stronach panelu: ściana frontowa (pokój za nią) lub tylna (pokój przed nią); dach i strop od dołu.
        // `uw` = kierunek, w którym fala zewnętrzna dociska panel (od ładunku; dla dachu w dół), `rs` = strona pokoju na osi panelu.
        const uw = c.axis === 1 ? -1 : (Math.sign(tc[c.axis]!) || 1);
        let room: Room | null = null, rs = 0;
        for (const side of c.axis === 1 ? [-1, 1] : [uw, -uw]) {
          for (const d of [c.thick / 2 + cg, c.thick / 2 + 3 * cg]) {
            room = yield* roomAt(c.ctr.x + e[0]! * side * d, c.ctr.y + e[1]! * side * d, c.ctr.z + e[2]! * side * d);
            if (room) break;
          }
          if (room && room.cells) { rs = side; break; }
          room = null;
        }
        if (!room || !room.cells) continue;
        const cells = room.cells;
        const inRoom = (x: number, y: number, z: number): boolean => { const [i, j, k] = cellAt(x, y, z); return cells.has(key(i, j, k)); };
        const ops: InteriorOpening[] = [];
        for (const o of this.cands) {
          if (!o.failed || o === c) continue;
          const oe = o.axis === 0 ? [1, 0, 0] : o.axis === 1 ? [0, 1, 0] : [0, 0, 1];
          const d = o.thick / 2 + 2 * cg;
          if (!inRoom(o.ctr.x + oe[0]! * d, o.ctr.y + oe[1]! * d, o.ctr.z + oe[2]! * d) && !inRoom(o.ctr.x - oe[0]! * d, o.ctr.y - oe[1]! * d, o.ctr.z - oe[2]! * d)) continue;
          const arr = o.dist / AIR_SOUND_SPEED;
          ops.push({ areaM2: o.area, openS: arr + 0.0005, peakPa: o.pExt, durationS: o.dur, arrivalS: arr });
        }
        for (const o of this.opts.openings ?? []) {
          // Szyba w ścianie: wnętrze jest po drugiej stronie muru, więc sondujemy do 0,6 m w każdą stronę.
          let near = false;
          for (let d = cg; d <= 0.6 && !near; d += cg) near = [[d, 0, 0], [-d, 0, 0], [0, 0, d], [0, 0, -d], [0, d, 0], [0, -d, 0]].some((v) => inRoom(o.center.x + v[0]!, o.center.y + v[1]!, o.center.z + v[2]!));
          if (!near) continue;
          const arr = o.distance / AIR_SOUND_SPEED;
          ops.push({ areaM2: o.areaM2, openS: arr + 0.0005, peakPa: o.pressurePa, durationS: airPositiveDurationS(this.energyJ, Math.max(o.distance, 0.5)), arrivalS: arr });
        }
        if (ops.length === 0) continue;
        const arrC = c.dist / AIR_SOUND_SPEED;
        const endS = Math.max(...ops.map((o) => o.arrivalS + 4 * o.durationS), arrC + 4 * c.dur, c.endS) + 0.005;
        const dt = 2e-5;
        const series = interiorPressureSeries(room.volume, ops, dt, endS);
        const pk = series.reduce((m, v) => Math.max(m, v), 0);
        this.rooms.push({ volumeM3: room.volume, openings: ops.length, peakPa: pk });
        const load = (t: number): number => c.load(t) - rs * uw * series[Math.min(series.length - 1, Math.floor(t / dt))]!;
        let { peakPa: eq, failS } = plateResponse(c.omega, load, endS, c.failPa);
        if (c.ductile) failS = c.rotLimitM < Infinity && eq >= c.failPa ? plasticPlateResponse(c.omega, load, endS, c.failPa, c.arealKgM2, c.rotLimitM).failS : Infinity;
        const connS = this.connectionReleaseS(c, load, endS);
        if ((c.ductile ? failS < Infinity : eq >= c.failPa) && failS <= connS) { this.fail(c, c.pExt, eq, c.pExt > 0 ? eq / c.pExt : 0); added = true; }
        else if (connS < Infinity) { this.fail(c, c.pExt, Math.max(eq, c.pExt), 1, "polaczenie"); added = true; }
        yield;
      }
      if (!added) break;
    }
  }
}
