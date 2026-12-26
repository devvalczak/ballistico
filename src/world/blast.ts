/**
 * Wybuch w polu gęstości (model: `core/blast.ts`). Promienie z punktu detonacji marszem przez pole; każdy niszczy materiał,
 * dopóki starcza mu energii (koszt zależy od wytrzymałości materiału i odległości). Zniszczone węzły tworzą maskę, którą
 * rozmywamy, żeby krater miał gładką powierzchnię (a nie schodki siatki).
 *
 * `BlastJob` liczy wybuch przyrostowo: marsz promieni idzie oknami odległości (front fali rośnie od środka), a zmiany gęstości
 * są nakładane z opóźnieniem kilku okien (węzeł dostaje wynik, gdy jego sąsiedztwo jest już rozstrzygnięte). Dzięki temu koszt
 * rozkłada się na klatki, a krater na ekranie rośnie od środka zamiast pojawiać się naraz. Wynik końcowy jest taki sam jak z
 * jednorazowego `blastField`.
 */
import { SPALL_FACTOR } from "../core/collision";
import { BLAST_COUPLING, BLAST_CRUSH_RATIO, BLAST_RAYS, CRACK_COST_RATIO, DAMAGE_MIN, MICROCRACK_ONSET, airOverpressurePa, blastDirections, blastStepCost, compressiveStrengthPa, energyPerRay, pressureDamage, reflectedPressurePa, surfacePressureRatio, tensileRatio } from "../core/blast";
import type { Material } from "../core/types";
import { DensityField, ISO, materialIdFromIndex, type Bounds, ISO_D } from "./field";

export interface BlastResult {
  bounds: Bounds | null;
  /** Granice tylko usuniętego materiału (kruszenie i odrywanie dotyczą wyłącznie tego, co straciło podparcie); `bounds` obejmuje też strefę spękań. */
  removedBounds: Bounds | null;
  /** Liczba zniszczonych węzłów. */
  destroyed: number;
  /** Zniszczone węzły wg indeksu materiału (do doboru odłamków). */
  byMaterial: Map<number, number>;
  /** Środek masy zniszczonej objętości (m, współrzędne pola); null gdy nic. */
  center: { x: number; y: number; z: number } | null;
  /** Liczba węzłów z nowym uszkodzeniem (strefa spękań), wyrwanych od tyłu (odprysk) i rozpadłych w pył od fali. */
  damaged: number;
  spalled: number;
  pulverized: number;
}

const MAX_RANGE = 12;
/** Szerokość okna w próbkach wzdłuż promienia (krok próbki 0,8 komórki): jedno okno = jeden „krok” frontu fali. */
const WINDOW_SAMPLES = 3;
/** Najdalszy zasięg etapu fluencji (m): poza nim nawet najsłabszy z materiałów nie osiąga progu uszkodzenia. */
const SURFACE_RANGE_MAX = 1.5;

/**
 * Zasięg ścisły marszu promieni (m): poza nim pojedynczy krok przez najsłabszy z `materials` (węzeł o gęstości ≥ ISO płaci co najmniej
 * połowę kosztu) kosztuje więcej niż cała energia promienia, więc dalej nic nie zniszczy ani nie uszkodzi (faza pękania zaczyna się od tego
 * samego kosztu kroku, a uszkodzenie e/koszt < 1 maleje z r²).
 */
export function rayRange(blastEnergyJ: number, materials: Iterable<Material>, cell: number, rays: number = BLAST_RAYS, maxRange: number = MAX_RANGE): number {
  let weakest = Infinity;
  for (const m of materials) weakest = Math.min(weakest, m.strengthJPerCm3);
  if (!Number.isFinite(weakest)) return 0;
  const e0 = energyPerRay(blastEnergyJ, rays);
  const perR2 = blastStepCost(weakest, 1, cell * 0.8, rays) * ISO; // koszt kroku przy r = 1 m, skaluje się z r²
  return Math.min(maxRange, perR2 > 0 ? Math.sqrt(e0 / perR2) : maxRange);
}

/** Zasięg etapu fluencji (m): najdalej, gdzie ciśnienie odbite (padanie prostopadłe) przekracza próg mikropęknięć najsłabszego z `materials`. */
export function surfaceRange(blastEnergyJ: number, materials: Iterable<Material>): number {
  let weakest = Infinity;
  for (const m of materials) weakest = Math.min(weakest, compressiveStrengthPa(m));
  if (!Number.isFinite(weakest)) return 0;
  const hit = (r: number): boolean => reflectedPressurePa(airOverpressurePa(blastEnergyJ, r), 1) >= MICROCRACK_ONSET * weakest;
  let lo = 0.01, hi = SURFACE_RANGE_MAX;
  if (hit(hi)) return hi;
  for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (hit(m)) lo = m; else hi = m; }
  return hi;
}

/**
 * Najdalsza odległość (m) od środka wybuchu do powierzchni bryły z `materials`, na której `BlastJob` może cokolwiek zniszczyć albo uszkodzić:
 * większy z zasięgów marszu promieni i fluencji (te same progi co w zadaniu). Dalej zostaje tylko pęd od fali.
 */
export function blastDamageRange(blastEnergyJ: number, materials: Material[], cell: number, rays: number = BLAST_RAYS): number {
  return Math.max(rayRange(blastEnergyJ, materials, cell, rays), surfaceRange(blastEnergyJ, materials));
}

/** Wynik okna jest nakładany po tylu kolejnych oknach (sąsiedztwo węzła musi być rozstrzygnięte). */
const APPLY_LAG = 3;

const union = (a: Bounds | null, b: Bounds): Bounds =>
  a ? { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), k0: Math.min(a.k0, b.k0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1), k1: Math.max(a.k1, b.k1) } : b;

/** Zbiór węzłów pola jako bity w stronach po 4096 węzłów: pytanie o 27 sąsiadów każdego węzła krateru jest tu tańsze niż w `Set`. */
class NodeFlags {
  private pages: Array<Uint32Array | undefined> = [];
  get(n: number): number {
    const p = this.pages[n >>> 12];
    return p === undefined ? 0 : (p[(n & 4095) >>> 5]! >>> (n & 31)) & 1;
  }
  add(n: number): void { (this.pages[n >>> 12] ??= new Uint32Array(128))[(n & 4095) >>> 5]! |= 1 << (n & 31); }
}
/** Rozszerza granice o węzeł (w miejscu, bez nowych obiektów: wołane dla każdego zmienionego węzła). */
const grow = (b: Bounds, i: number, j: number, k: number): void => {
  if (i < b.i0) b.i0 = i; if (i > b.i1) b.i1 = i;
  if (j < b.j0) b.j0 = j; if (j > b.j1) b.j1 = j;
  if (k < b.k0) b.k0 = k; if (k > b.k1) b.k1 = k;
};
/** Promieni i węzłów między punktami przerwania (ułamek ms). */
const MARCH_SLICE = 256, APPLY_SLICE = 256;

export class BlastJob {
  done = false;
  destroyed = 0;
  readonly byMaterial = new Map<number, number>();
  damaged = 0;
  spalled = 0;
  /** Węzły rozpadłe w pył od fali padającej (etap fluencji). */
  pulverized = 0;
  /** Energia zużyta przez promienie (kruszenie, pękanie, odprysk), J: reszta puli idzie na rozpad od fali powierzchniowej. */
  rayUsedJ = 0;
  surfaceBudgetJ = -1;
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private bounds: Bounds | null = null;
  private removedBounds: Bounds | null = null;
  /** Granice materiału usuniętego w ostatnim `step` (bez zmian samego uszkodzenia): te chunki trzeba przebudować w pierwszej kolejności. */
  lastRemoved: Bounds | null = null;

  private readonly dirs: Float64Array;
  private readonly energy: Float64Array;
  private readonly alive: Uint8Array;
  private aliveCount: number;
  private readonly cell: number;
  private readonly maxRange: number;
  private readonly stepLen: number;
  /** Indeks następnej próbki wzdłuż promienia (odległość = s·krok), wspólny dla wszystkich promieni. */
  private s = 1;
  private win = 0;
  private readonly flag = new NodeFlags();
  /**
   * Zmiany od ostatniego `takeTiles`, osobno w każdej kostce 32³ węzłów (rozmiar chunka): granice zmienionych węzłów z marginesem 1 i czy ubyło
   * materiału. Jeden prostopadłościan na cały wybuch obejmował głównie nietkniętą przestrzeń: TBG-7V w mieście zmienia 118 chunków, a oznaczał 645.
   */
  private readonly tiles = new Map<number, { b: Bounds; removed: boolean }>();
  private lastTile: { key: number; t: { b: Bounds; removed: boolean } } | null = null;
  private readonly byWindow: number[][] = [];
  private readonly orig = new Map<number, number>();
  /** Uszkodzenie węzłów (0..1) zebrane z promieni pękających; nakładane na pole razem z oknem, w którym je znaleziono. */
  private readonly dmg = new Map<number, number>();
  private readonly dmgByWindow: number[][] = [];
  /** Faza promienia: 0 kruszy, 1 pęka (brak energii na kruszenie, niesie ją dalej jako falę pękającą). */
  private readonly phase: Uint8Array;
  private readonly crack: Array<{ nodes: number[]; costs: number[] } | undefined>;
  private readonly strength = new Map<number, number>();
  /** Które promienie weszły do pola (punkt detonacji może leżeć poza nim, np. ciało w pobliżu). */
  private readonly entered: Uint8Array;

  constructor(
    private readonly f: DensityField,
    private readonly materials: Map<string, Material>,
    private readonly cx: number,
    private readonly cy: number,
    private readonly cz: number,
    blastEnergyJ: number,
    private readonly rays: number = BLAST_RAYS,
    maxRange: number = MAX_RANGE,
    /** Promień źródła (m): chmura paliwa zamiast punktu; odległość efektywna √(r² + R²) w koszcie kruszenia i fluencji. */
    private readonly sourceRadiusM: number = 0,
  ) {
    this.dirs = blastDirections(rays);
    this.energy = new Float64Array(rays).fill(energyPerRay(blastEnergyJ, rays));
    this.alive = new Uint8Array(rays).fill(1);
    this.entered = new Uint8Array(rays);
    this.phase = new Uint8Array(rays);
    this.crack = new Array(rays);
    this.aliveCount = rays;
    this.blastEnergyJ = blastEnergyJ;
    this.cell = f.cell;
    this.stepLen = f.cell * 0.8;
    this.maxRange = rayRange(blastEnergyJ, materials.values(), f.cell, rays, maxRange);
    // Ładunek poza polem (wybuch obok ciała): do granicy pola promienie lecą przez powietrze i nic nie robią (`!inRange` → dalej),
    // więc marsz zaczyna się tuż przed nią. Wynik ten sam, bez kilku ms pustych kroków na każde ciało.
    const ex = (v: number, n: number): number => Math.max(0, -0.5 * f.cell - v, v - (n - 0.5) * f.cell);
    const dBox = Math.hypot(ex(cx, f.nx), ex(cy, f.ny), ex(cz, f.nz));
    this.s = Math.max(1, Math.floor(dBox / this.stepLen) - 1);
  }

  /** Węzeł zmieniony (`removed` = przestał być materiałem). */
  private touch(i: number, j: number, k: number, removed: boolean): void {
    const key = (i >> 5) + 4096 * ((j >> 5) + 4096 * (k >> 5));
    let t = this.lastTile?.key === key ? this.lastTile.t : this.tiles.get(key);
    if (!t) { t = { b: { i0: i, j0: j, k0: k, i1: i, j1: j, k1: k }, removed }; this.tiles.set(key, t); }
    if (this.lastTile?.key !== key) this.lastTile = { key, t };
    grow(t.b, i, j, k);
    if (removed) t.removed = true;
  }
  /** Zmienione obszary od poprzedniego wywołania (granice z marginesem 1 węzła, przycięte do pola). */
  takeTiles(): Array<{ b: Bounds; removed: boolean }> {
    const f = this.f;
    const out = [...this.tiles.values()].map(({ b, removed }) => ({ removed, b: { i0: Math.max(0, b.i0 - 1), j0: Math.max(0, b.j0 - 1), k0: Math.max(0, b.k0 - 1), i1: Math.min(f.nx - 1, b.i1 + 1), j1: Math.min(f.ny - 1, b.j1 + 1), k1: Math.min(f.nz - 1, b.k1 + 1) } }));
    this.tiles.clear();
    this.lastTile = null;
    return out;
  }

  private strengthOf(mi: number): number {
    let s = this.strength.get(mi);
    if (s === undefined) {
      s = (mi === 0 ? undefined : this.materials.get(materialIdFromIndex(mi)))?.strengthJPerCm3 ?? 100;
      this.strength.set(mi, s);
    }
    return s;
  }

  private destroyNode(n: number, flagged: number[]): void {
    const f = this.f, c = this.cell;
    if (this.flag.get(n)) return;
    this.flag.add(n);
    flagged.push(n);
    const mi = f.material[n]!;
    if (mi > 0) this.byMaterial.set(mi, (this.byMaterial.get(mi) ?? 0) + 1); // 0 = brak materiału (węzeł bez przypisania)
    this.destroyed++;
    const kk = Math.floor(n / (f.nx * f.ny)), rem = n - kk * f.nx * f.ny, jj = Math.floor(rem / f.nx), ii = rem - jj * f.nx;
    this.sx += ii * c; this.sy += jj * c; this.sz += kk * c;
  }

  /** Marsz wszystkich żywych promieni przez jedno okno odległości. */
  private *marchWindow(): Generator<void, void, void> {
    const f = this.f, c = this.cell;
    const sEnd = this.s + WINDOW_SAMPLES;
    const flagged: number[] = [];
    const dmgNodes: number[] = [];
    for (let d = 0; d < this.rays; d++) {
      if (d % MARCH_SLICE === MARCH_SLICE - 1) yield;
      if (!this.alive[d]) continue;
      const dx = this.dirs[d * 3]!, dy = this.dirs[d * 3 + 1]!, dz = this.dirs[d * 3 + 2]!;
      let e = this.energy[d]!;
      let entered = this.entered[d] === 1;
      let dead = false;
      let phase = this.phase[d]!;
      for (let q = this.s; q < sEnd; q++) {
        const r = q * this.stepLen;
        if (r >= this.maxRange) { dead = true; break; }
        const i = Math.round((this.cx + dx * r) / c), j = Math.round((this.cy + dy * r) / c), k = Math.round((this.cz + dz * r) / c);
        if (!f.inRange(i, j, k)) {
          if (entered) { dead = true; break; }
          continue;
        }
        entered = true;
        const n = f.idx(i, j, k);
        const dens = f.dAt(n);
        if (dens < ISO) {
          // Fala pękająca dotarła do wolnej powierzchni z energią: odprysk od tyłu (rozciąganie po odbiciu).
          const ck = this.crack[d];
          if (phase === 1 && ck && ck.nodes.length > 0) {
            for (let t = ck.nodes.length - 1; t >= 0; t--) {
              const node = ck.nodes[t]!;
              // Świat zmienia się w trakcie przyrostowego wybuchu (kruszenie, odrywanie): węzeł mógł już zniknąć (materiał 0).
              if (f.dens[node]! < ISO_D || f.material[node] === 0) continue;
              const tc = ck.costs[t]! * tensileRatio(this.materials.get(materialIdFromIndex(f.material[node]!)));
              if (e < tc) break;
              e -= tc;
              this.rayUsedJ += tc;
              if (this.flag.get(node) === 0) this.spalled++;
              this.destroyNode(node, flagged);
            }
            dead = true;
            break;
          }
          continue;
        }
        const cost = blastStepCost(this.strengthOf(f.material[n]!), Math.hypot(r, this.sourceRadiusM), this.stepLen, this.rays) * f.nodeExtentAlong(i, j, k, dx, dy, dz);
        if (phase === 0) {
          if (cost <= e) {
            e -= cost;
            this.rayUsedJ += cost;
            this.destroyNode(n, flagged);
            continue;
          }
          phase = 1; // za mało na kruszenie: dalej jako fala pękająca
        }
        // Faza 1: uszkodzenie proporcjonalne do tego, jak blisko zniszczenia jest węzeł (e/koszt), energia ubywa ułamkiem kosztu.
        const dm = Math.min(1, e / cost);
        const prev = this.dmg.get(n) ?? 0;
        if (dm >= DAMAGE_MIN && dm > prev) {
          if (prev === 0) dmgNodes.push(n);
          this.dmg.set(n, dm);
        }
        let ck = this.crack[d];
        if (!ck) this.crack[d] = ck = { nodes: [], costs: [] };
        ck.nodes.push(n);
        ck.costs.push(cost);
        const pay = Math.min(e, CRACK_COST_RATIO * cost); // nie można zapłacić więcej niż się ma
        e -= pay;
        this.rayUsedJ += pay;
        if (e <= 0) { dead = true; break; }
      }
      this.energy[d] = e;
      this.entered[d] = entered ? 1 : 0;
      this.phase[d] = phase;
      if (dead) { this.alive[d] = 0; this.aliveCount--; }
    }
    this.byWindow.push(flagged);
    this.dmgByWindow.push(dmgNodes);
    this.s = sEnd;
    if (this.aliveCount === 0 || this.s * this.stepLen >= this.maxRange) this.marching = false;
  }
  private marching = true;
  /** Etap 2: fluencja fali na powierzchniach (po zakończeniu kruszenia promieniami). */
  private stage = 1;
  private surfRay = 0;
  private readonly blastEnergyJ: number;
  private crackFl = new Map<number, number>();

  /** Nakłada wynik dla węzłów zniszczonych w oknie `w` (i ich sąsiadów) na pole. */
  private *apply(w: number): Generator<void, void, void> {
    const f = this.f;
    const nodes = this.byWindow[w] ?? [];
    const dnodes = this.dmgByWindow[w] ?? [];
    if (nodes.length === 0 && dnodes.length === 0) return;
    this.byWindow[w] = [];
    this.dmgByWindow[w] = [];
    const nx = f.nx, ny = f.ny;
    // Przy każdym przerwaniu zmiany dotąd trafiają do granic kroku (`stepBounds`), żeby gra pokazała je od razu.
    let b: Bounds | null = null, rb: Bounds | null = null, cnt0 = 0;
    const at = (i: number, j: number, k: number): Bounds => ({ i0: i, j0: j, k0: k, i1: i, j1: j, k1: k });
    const flush = (): void => {
      if (rb) { this.removedBounds = union(this.removedBounds, rb); this.lastRemoved = union(this.lastRemoved, rb); rb = null; }
      if (!b) return;
      // Granice z marginesem 1: chunki sąsiadujące z węzłem też zależą od jego gęstości.
      const g = { i0: Math.max(0, b.i0 - 1), j0: Math.max(0, b.j0 - 1), k0: Math.max(0, b.k0 - 1), i1: Math.min(f.nx - 1, b.i1 + 1), j1: Math.min(f.ny - 1, b.j1 + 1), k1: Math.min(f.nz - 1, b.k1 + 1) };
      this.bounds = union(this.bounds, g);
      this.stepBounds = union(this.stepBounds, g);
      b = null;
    };
    const seen = new Set<number>();
    for (const n0 of nodes) {
      if (++cnt0 % APPLY_SLICE === 0) { flush(); yield; }
      const k0 = Math.floor(n0 / (nx * ny)), rem = n0 - k0 * nx * ny, j0 = Math.floor(rem / nx), i0 = rem - j0 * nx;
      for (let dk = -1; dk <= 1; dk++)
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const i = i0 + di, j = j0 + dj, k = k0 + dk;
            if (!f.inRange(i, j, k)) continue;
            const n = f.idx(i, j, k);
            if (seen.has(n)) continue;
            seen.add(n);
            let old = this.orig.get(n);
            if (old === undefined) {
              old = f.dAt(n);
              this.orig.set(n, old);
            }
            if (old === 0) continue;
            let cnt = 0;
            for (let ek = -1; ek <= 1; ek++)
              for (let ej = -1; ej <= 1; ej++)
                for (let ei = -1; ei <= 1; ei++) if (f.inRange(i + ei, j + ej, k + ek) && 0 !== this.flag.get(f.idx(i + ei, j + ej, k + ek))) cnt++;
            let v = old * (1 - cnt / 27);
            if (0 !== this.flag.get(n)) v = Math.min(v, ISO - 0.05);
            if (v < f.dAt(n)) {
              f.setD(n, v);
              if (b) grow(b, i, j, k); else b = at(i, j, k);
              this.touch(i, j, k, v < ISO);
              if (v < ISO) { if (rb) grow(rb, i, j, k); else rb = at(i, j, k); }
            }
          }
    }
    // Uszkodzenie (strefa spękań): węzeł dostaje swoje, a sąsiedzi 70% (luki między promieniami); zniszczone węzły nie.
    for (const n0 of dnodes) {
      if (++cnt0 % (4 * APPLY_SLICE) === 0) { flush(); yield; }
      const dm0 = this.dmg.get(n0) ?? 0;
      const k0 = Math.floor(n0 / (nx * ny)), rem = n0 - k0 * nx * ny, j0 = Math.floor(rem / nx), i0 = rem - j0 * nx;
      for (let dk = -1; dk <= 1; dk++)
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const i = i0 + di, j = j0 + dj, k = k0 + dk;
            if (!f.inRange(i, j, k)) continue;
            const n = f.idx(i, j, k);
            if (0 !== this.flag.get(n) || f.dens[n]! < ISO_D) continue;
            const before = f.getDamage(n);
            const v = di === 0 && dj === 0 && dk === 0 ? dm0 : 0.7 * dm0;
            if (v >= DAMAGE_MIN && v > before + 0.01) {
              if (before === 0) this.damaged++;
              f.raiseDamage(n, v);
              this.touch(i, j, k, false);
              if (b) grow(b, i, j, k); else b = at(i, j, k);
            }
          }
    }
    flush();
  }
  private stepBounds: Bounds | null = null;

  /** Etap 1 (promienie): okno marszu, potem nałożenie okna sprzed `APPLY_LAG`; po marszu reszta okien po kolei. Przerywany w środku okna. */
  private *rayStage(): Generator<void, void, void> {
    while (this.marching) {
      yield* this.marchWindow();
      const w = this.win++ - APPLY_LAG;
      if (w >= 0) yield* this.apply(w);
      yield;
    }
    for (let q = Math.max(this.win - APPLY_LAG, 0); q < this.byWindow.length; q++) { yield* this.apply(q); yield; }
  }
  private readonly gen = this.rayStage();

  /**
   * Postęp o jedno lub więcej okien w granicach budżetu czasu (ms; przerywany także w środku okna). Zwraca prostopadłościan pola
   * zmieniony w tym wywołaniu (do `markBounds`) albo null.
   */
  step(budgetMs: number = Infinity): Bounds | null {
    this.lastRemoved = null;
    if (this.done) return null;
    const t0 = performance.now();
    if (this.stage === 2) {
      const r = this.surfaceBatch(budgetMs);
      this.growRemoved();
      return r;
    }
    this.stepBounds = null;
    do {
      if (this.gen.next().done) { this.stage = 2; break; } // koniec kruszenia: teraz fluencja fali na powierzchniach (w następnych wywołaniach)
    } while (performance.now() - t0 < budgetMs);
    this.growRemoved();
    return this.stepBounds;
  }

  /** Margines 1 węzła: chunki sąsiadujące z usuniętym węzłem też zależą od jego gęstości. */
  private growRemoved(): void {
    const b = this.lastRemoved;
    if (!b) return;
    const f = this.f;
    this.lastRemoved = { i0: Math.max(0, b.i0 - 1), j0: Math.max(0, b.j0 - 1), k0: Math.max(0, b.k0 - 1), i1: Math.min(f.nx - 1, b.i1 + 1), j1: Math.min(f.ny - 1, b.j1 + 1), k1: Math.min(f.nz - 1, b.k1 + 1) };
  }

  private compOf(mi: number): number {
    let v = this.crackFl.get(mi);
    if (v === undefined) {
      v = compressiveStrengthPa(mi === 0 ? undefined : this.materials.get(materialIdFromIndex(mi)));
      this.crackFl.set(mi, v);
    }
    return v;
  }

  /**
   * Widoczne z punktu detonacji węzły powierzchni bryły w zasięgu fluencji. Zbierane warstwami k w budżecie czasu (jak reszta
   * wybuchu); zwraca true, gdy skończone (wtedy `this.surface` jest posortowane od najbliższych).
   */
  private collectSurface(budgetMs: number): boolean {
    const f = this.f, c = this.cell;
    const R = this.maxSurfaceRange();
    const i0 = Math.max(0, Math.floor((this.cx - R) / c)), i1 = Math.min(f.nx - 1, Math.ceil((this.cx + R) / c));
    const j0 = Math.max(0, Math.floor((this.cy - R) / c)), j1 = Math.min(f.ny - 1, Math.ceil((this.cy + R) / c));
    const k0 = Math.max(0, Math.floor((this.cz - R) / c)), k1 = Math.min(f.nz - 1, Math.ceil((this.cz + R) / c));
    if (this.surfK < 0) this.surfK = k0;
    const step = this.stepLen;
    const t0 = performance.now();
    while (this.surfK <= k1) {
      const k = this.surfK++;
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const n = f.idx(i, j, k);
          if (f.dens[n]! < ISO_D) continue;
          const dx = i * c - this.cx, dy = j * c - this.cy, dz = k * c - this.cz;
          const r = Math.hypot(dx, dy, dz);
          if (r > R) continue;
          // Powierzchnia: co najmniej jeden sąsiad (6) jest pusty.
          if (f.get(i + 1, j, k) >= ISO && f.get(i - 1, j, k) >= ISO && f.get(i, j + 1, k) >= ISO && f.get(i, j - 1, k) >= ISO && f.get(i, j, k + 1) >= ISO && f.get(i, j, k - 1) >= ISO) continue;
          // Widoczność: po drodze od środka wybuchu nie ma innej bryły (kolejne węzły przed celem).
          let blocked = false;
          for (let q = step; q < r - c * 1.2; q += step) {
            const t = q / r;
            const ni = Math.round((this.cx + dx * t) / c), nj = Math.round((this.cy + dy * t) / c), nk = Math.round((this.cz + dz * t) / c);
            if (f.inRange(ni, nj, nk) && f.dens[f.idx(ni, nj, nk)]! >= ISO_D) { blocked = true; break; }
          }
          if (!blocked) { this.surfNodes.push(n); this.surfDist.push(r); }
        }
      if (performance.now() - t0 >= budgetMs) return this.surfK > k1 ? this.finishCollect() : false;
    }
    return this.finishCollect();
  }
  private finishCollect(): boolean {
    const idx = this.surfDist.map((_, q) => q).sort((a, b) => this.surfDist[a]! - this.surfDist[b]!); // najbliższe najpierw: wspólna pula energii wystarcza najpierw blisko środka
    this.surface = Int32Array.from(idx, (q) => this.surfNodes[q]!);
    this.surfNodes = [];
    this.surfDist = [];
    return true;
  }
  private surface: Int32Array | null = null;
  private surfK = -1;
  private surfNodes: number[] = [];
  private surfDist: number[] = [];

  /**
   * Etap fali powierzchniowej: każdy widoczny z punktu detonacji węzeł powierzchni dostaje ciśnienie odbite p_r (kąt padania względem normalnej);
   * w głąb (po prostej od środka) słabnie wykładniczo. Uszkodzenie z p/f_c (`pressureDamage`), kruchy materiał przy p ≥ f_c rozpada się w pył. Pokrywa to powierzchnię równomiernie (także pod kątem ślizgowym) i obejmuje cienkie
   * spoiny zaprawy, których rzadkie promienie kruszące nie próbkują. Węzły sąsiednie liczone wg własnego materiału.
   */
  private surfaceBatch(budgetMs: number): Bounds | null {
    const f = this.f, c = this.cell;
    const t00 = performance.now();
    if (!this.surface) { if (!this.collectSurface(budgetMs)) return null; if (budgetMs !== Infinity && performance.now() - t00 >= budgetMs) return null; }
    if (this.surfaceBudgetJ < 0) this.surfaceBudgetJ = Math.max(0, BLAST_COUPLING * this.blastEnergyJ - this.rayUsedJ);
    const surf = this.surface;
    if (!surf) return null;
    const t0 = performance.now();
    let changed: Bounds | null = null;
    const touch = (i: number, j: number, k: number): void => {
      changed = union(changed, { i0: Math.max(0, i - 1), j0: Math.max(0, j - 1), k0: Math.max(0, k - 1), i1: Math.min(f.nx - 1, i + 1), j1: Math.min(f.ny - 1, j + 1), k1: Math.min(f.nz - 1, k + 1) });
    };
    const step = this.stepLen;
    const nxy = f.nx * f.ny;
    while (this.surfRay < surf.length) {
      const n0 = surf[this.surfRay++]!;
      const k0 = Math.floor(n0 / nxy), rem = n0 - k0 * nxy, j0 = Math.floor(rem / f.nx), i0 = rem - j0 * f.nx;
      const px = i0 * c, py = j0 * c, pz = k0 * c;
      const dx0 = px - this.cx, dy0 = py - this.cy, dz0 = pz - this.cz;
      const r = Math.max(Math.hypot(dx0, dy0, dz0), c);
      const dx = dx0 / r, dy = dy0 / r, dz = dz0 / r;
      const re = Math.hypot(r, this.sourceRadiusM);
      // Ciśnienie na licu: padające z Kinneya–Grahama, odbite wg kąta padania względem normalnej powierzchni (gradient pola).
      const g = f.gradient(px, py, pz);
      const gl = Math.hypot(g[0], g[1], g[2]);
      const cosInc = gl > 1e-9 ? Math.abs((g[0] * dx + g[1] * dy + g[2] * dz) / gl) : 1;
      const pressure = reflectedPressurePa(airOverpressurePa(this.blastEnergyJ, re), cosInc);
      for (let x = 0; x < 0.6; x += step) {
        const i = Math.round((px + dx * x) / c), j = Math.round((py + dy * x) / c), k = Math.round((pz + dz * x) / c);
        if (!f.inRange(i, j, k)) break;
        let any = false;
        for (let dk = -1; dk <= 1; dk++)
          for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++) {
              const ii = i + di, jj = j + dj, kk = k + dk;
              if (!f.inRange(ii, jj, kk)) continue;
              const q = f.idx(ii, jj, kk);
              if (f.dens[q]! < ISO_D) continue;
              const mq = f.material[q]!;
              const ratio = surfacePressureRatio(pressure, this.compOf(mq), x);
              if (ratio < MICROCRACK_ONSET) continue;
              any = true;
              const mm = mq === 0 ? undefined : this.materials.get(materialIdFromIndex(mq));
              const frac = mm?.fracture;
              if (frac === "powder") continue; // sypki materiał: pomijamy (patrz niżej), także uszkodzenie: nie ma wiązań, które mogłyby pęknąć
              // Rozpad w rozciąganiu: koszt węzła = koszt kruszenia × (rozciąganie/ściskanie), płacony ze wspólnej puli energii wybuchu.
              const nodeCost = ((mm?.strengthJPerCm3 ?? 100) * 1e6 / SPALL_FACTOR) * tensileRatio(mm) * c * c * c;
              // Sypki materiał (grunt, piasek) pod ciśnieniem fali jest ściskany i zagęszczany, a nie rozkruszany: krater w nim robią tylko promienie.
              if (ratio >= BLAST_CRUSH_RATIO && (frac === "crumble" || frac === "shatter") && this.surfaceBudgetJ >= nodeCost) {
                this.surfaceBudgetJ -= nodeCost;
                f.dens[q] = 0;
                if (f.damage) f.damage.set(q, 0);
                if (mq > 0) this.byMaterial.set(mq, (this.byMaterial.get(mq) ?? 0) + 1);
                this.destroyed++;
                this.pulverized++;
                this.sx += ii * c; this.sy += jj * c; this.sz += kk * c;
                this.removedBounds = union(this.removedBounds, { i0: ii, j0: jj, k0: kk, i1: ii, j1: jj, k1: kk });
                this.lastRemoved = union(this.lastRemoved, { i0: ii, j0: jj, k0: kk, i1: ii, j1: jj, k1: kk });
                touch(ii, jj, kk);
                this.touch(ii, jj, kk, true);
              } else {
                const before = f.getDamage(q);
                const v = pressureDamage(ratio);
                if (v >= DAMAGE_MIN && v > before + 0.02) {
                  if (before === 0) this.damaged++;
                  f.raiseDamage(q, v);
                  touch(ii, jj, kk);
                  this.touch(ii, jj, kk, false);
                }
              }
            }
        if (!any) break;
      }
      if (performance.now() - t0 >= budgetMs) break;
    }
    if (this.surfRay >= surf.length) this.done = true;
    if (changed) this.bounds = union(this.bounds, changed);
    return changed;
  }

  /** Zasięg etapu fluencji: dalej od środka nawet najsłabszy materiał nie osiąga progu uszkodzenia. */
  private maxSurfaceRange(): number {
    return surfaceRange(this.blastEnergyJ, this.materials.values());
  }

  /** Wynik zbiorczy (po `done`). */
  result(): BlastResult {
    const total = this.destroyed;
    return {
      bounds: this.bounds,
      removedBounds: this.removedBounds ? { i0: Math.max(0, this.removedBounds.i0 - 1), j0: Math.max(0, this.removedBounds.j0 - 1), k0: Math.max(0, this.removedBounds.k0 - 1), i1: Math.min(this.f.nx - 1, this.removedBounds.i1 + 1), j1: Math.min(this.f.ny - 1, this.removedBounds.j1 + 1), k1: Math.min(this.f.nz - 1, this.removedBounds.k1 + 1) } : null,
      destroyed: total,
      byMaterial: this.byMaterial,
      center: total > 0 ? { x: this.sx / total, y: this.sy / total, z: this.sz / total } : null,
      damaged: this.damaged,
      spalled: this.spalled,
      pulverized: this.pulverized,
    };
  }
}

/** Wybuch jednorazowy (testy, narzędzia): wynik identyczny z `BlastJob` doprowadzonym do końca. */
export function blastField(f: DensityField, materials: Map<string, Material>, cx: number, cy: number, cz: number, blastEnergyJ: number, rays: number = BLAST_RAYS, maxRange: number = MAX_RANGE): BlastResult {
  const job = new BlastJob(f, materials, cx, cy, cz, blastEnergyJ, rays, maxRange);
  while (!job.done) job.step(Infinity);
  return job.result();
}

/**
 * Przepuszczalność terenu dla fali od `from` do `to` (0..1): marsz wzdłuż odcinka tym samym kosztem co promienie wybuchu.
 * Materiał, którego promień nie zniszczy (np. betonowa osłona), blokuje falę całkowicie; zniszczalny (cienka deska) tylko ją osłabia.
 */
export function blastTransmission(f: DensityField, materials: Map<string, Material>, from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, blastEnergyJ: number, rays: number = BLAST_RAYS): number {
  const c = f.cell, stepLen = c * 0.8;
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return 1;
  const e0 = energyPerRay(blastEnergyJ, rays);
  let e = e0;
  for (let r = stepLen; r < dist; r += stepLen) {
    const t = r / dist;
    const i = Math.round((from.x + dx * t) / c), j = Math.round((from.y + dy * t) / c), k = Math.round((from.z + dz * t) / c);
    if (!f.inRange(i, j, k)) continue;
    const n = f.idx(i, j, k);
    const dens = f.dAt(n);
    if (dens < ISO) continue;
    const mi = f.material[n]!;
    const strength = (mi === 0 ? undefined : materials.get(materialIdFromIndex(mi)))?.strengthJPerCm3 ?? 100;
    e -= blastStepCost(strength, r, stepLen, rays) * f.nodeExtentAlong(i, j, k, dx / dist, dy / dist, dz / dist);
    if (e <= 0) return 0;
  }
  return e / e0;
}

/**
 * Osłanianie fali przez przedmioty na drodze, które nie leżą w polu terenu (ruchome ciała): promień `world` od `a` do `b`, każde
 * trafienie zabiera energię promienia tak jak kruszenie materiału o danej wytrzymałości i grubości (`blastStepCost`). Zaczyna od
 * przepuszczalności terenu `terrainT` (0..1). Ciało `self` (do którego liczymy) nie osłania samo siebie.
 */
export function bodiesTransmission(
  world: { raycast(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number): { distance: number; thickness: number; materialId: string; body?: number } | null },
  materials: Map<string, Material>,
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  blastEnergyJ: number,
  terrainT = 1,
  self?: number,
  rays: number = BLAST_RAYS,
): number {
  if (terrainT <= 0) return 0;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return terrainT;
  const d = { x: dx / dist, y: dy / dist, z: dz / dist };
  const e0 = energyPerRay(blastEnergyJ, rays);
  let e = e0 * terrainT, travelled = 0;
  for (let n = 0; n < 6 && travelled < dist; n++) {
    const h = world.raycast({ x: a.x + d.x * travelled, y: a.y + d.y * travelled, z: a.z + d.z * travelled }, d, dist - travelled);
    if (!h) break;
    travelled += h.distance + 0.01;
    if (h.body === self) continue;
    const strength = materials.get(h.materialId)?.strengthJPerCm3 ?? 100;
    e -= blastStepCost(strength, Math.max(travelled, 0.3), h.thickness, rays);
    if (e <= 0) return 0;
  }
  return e / e0;
}

export interface AirRoute { t: number; length: number }

/**
 * Droga fali w powietrzu od `from` do `to`: fala omija przeszkody (dyfrakcja), więc gdy linia prosta jest zasłonięta (`shield` < 0,3),
 * szukamy objazdu przez punkt pośredni obok linii (kilka kierunków i odległości); objazd traci połowę ciśnienia na załamaniu
 * (`bendLoss`), a jego długość jest dłuższa. Wybieramy drogę o największym ciśnieniu `pressure(length)·t`. `shield(a, b)` to
 * przepuszczalność odcinka (teren i ciała).
 */
export function airRoute(
  shield: (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => number,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  pressure: (length: number) => number,
  bendLoss = 0.5,
): AirRoute {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  const direct = shield(from, to);
  if (direct >= 0.3 || len < 1e-6) return { t: direct, length: len };
  const ax = dx / len, ay = dy / len, az = dz / len;
  // Baza prostopadła do osi.
  const up = Math.abs(ay) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  // u = a × up (prostopadły do osi), v = a × u.
  let ux = ay * up.z - az * up.y, uy = az * up.x - ax * up.z, uz = ax * up.y - ay * up.x;
  const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
  const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
  let best: AirRoute = { t: direct, length: len };
  let bestScore = pressure(len) * direct;
  for (const frac of [0.3, 0.5, 0.7]) {
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      for (const mag of [1, 2.5, 5]) {
        const ox = (Math.cos(ang) * ux + Math.sin(ang) * vx) * mag, oy = (Math.cos(ang) * uy + Math.sin(ang) * vy) * mag, oz = (Math.cos(ang) * uz + Math.sin(ang) * vz) * mag;
        const w = { x: from.x + dx * frac + ox, y: from.y + dy * frac + oy, z: from.z + dz * frac + oz };
        if (w.y < 0) continue;
        const t1 = shield(from, w);
        if (t1 <= 0.05) continue;
        const t2 = shield(w, to);
        if (t2 <= 0.05) continue;
        const length = Math.hypot(w.x - from.x, w.y - from.y, w.z - from.z) + Math.hypot(to.x - w.x, to.y - w.y, to.z - w.z);
        const t = t1 * t2 * bendLoss;
        const score = pressure(length) * t;
        if (score > bestScore) { bestScore = score; best = { t, length }; }
      }
    }
  }
  return best;
}
