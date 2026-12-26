/**
 * Ogień w polu gęstości: źródła ognia (kule, w których gazy mają temperaturę pożaru normowego ISO 834 od chwili zapłonu), przewodzenie ciepła
 * w materiale (bilans objętości skończonych, krok niejawny) i zwęglanie materiałów palnych. Temperatura trafia do `DensityField.heat`; analiza
 * nośności (`structure.ts`) obniża nią wytrzymałość wg tabel `Material.fire`. Wzory: `core/fire.ts`; opis: docs/MATERIALS.md „Ogień i temperatura”.
 */
import type { Material } from "../core/types";
import { AMBIENT_C, interpTable, iso834C, surfaceHeatFlux } from "../core/fire";
import { DensityField, ISO, materialIdFromIndex, materialIndex, type Bounds, ISO_D } from "./field";

export interface FireSource {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Czas symulacji (s) zapłonu: temperatura gazów rośnie wg ISO 834 od tej chwili. */
  startS: number;
}

const DI = [1, -1, 0, 0, 0, 0];
const DJ = [0, 0, 1, -1, 0, 0];
const DK = [0, 0, 0, 0, 1, -1];
/** Węzły cieplejsze od otoczenia o mniej niż tyle K nie są śledzone (wpis znika; próg musi być mniejszy od przyrostu na krok, inaczej nagrzewanie ginie). */
const COOL_EPS = 0.01;
/** Sąsiedzi węzła cieplejszego niż otoczenie + tyle K dołączają do obliczeń. */
const SPREAD_EPS = 0.5;
/** Iteracje Gaussa–Seidela do zbieżności (zmiana poniżej `GS_TOL` K); stal ma przewodzenie rzędy większe niż pojemność na krok, więc potrzeba ich wiele. */
const GS_MAX_ITERATIONS = 400;
/** Najdłuższy podkrok (s pożaru) i liczba prostych operacji między oddaniem sterowania grze. */
const MAX_SUBSTEP_S = 30;
const SLICE_WORK = 60000;
const GS_TOL = 2e-3;
/** Nadrelaksacja (SOR) przyspiesza zbieżność dla sztywnych materiałów (stal). */
const SOR_OMEGA = 1.85;

export class FireField {
  readonly sources: FireSource[] = [];
  /** Czas symulacji (s). */
  time = 0;
  /** Mnożnik czasu: sekunda gry = `timeScale` sekund pożaru (rzeczywisty pożar trwa dla gry zbyt długo). */
  timeScale = 1;
  private readonly rho: number[];
  private readonly props: Array<{ k: number; c: number; cTable: Array<[number, number]> | undefined; charC: number; charTo: number } | undefined>;

  constructor(private readonly f: DensityField, materials: Map<string, Material>) {
    const n = 256;
    this.rho = new Array(n).fill(0);
    this.props = new Array(n).fill(undefined);
    for (let i = 1; i < n; i++) {
      let id: string;
      try { id = materialIdFromIndex(i); } catch { break; }
      const m = materials.get(id);
      if (!m) continue;
      this.rho[i] = m.densityKgM3;
      const fi = m.fire;
      this.props[i] = fi ? { k: fi.conductivityWmK, c: fi.specificHeatJkgK, cTable: fi.specificHeatTable, charC: fi.charC ?? Infinity, charTo: fi.charTo ? materialIndex(fi.charTo) : 0 } : { k: 1, c: 900, cTable: undefined, charC: Infinity, charTo: 0 };
    }
    if (!f.heat) f.heat = new Map();
  }

  ignite(x: number, y: number, z: number, radius: number): void {
    this.sources.push({ x, y, z, radius, startS: this.time });
  }

  extinguish(): void {
    this.sources.length = 0;
  }

  private gasAt(x: number, y: number, z: number): number {
    let tg = AMBIENT_C;
    for (const s of this.sources) {
      if ((x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2 <= s.radius * s.radius) tg = Math.max(tg, iso834C((this.time - s.startS) / 60));
    }
    return tg;
  }

  private solid(q: number): boolean {
    return this.f.dens[q]! >= ISO_D && this.f.material[q]! !== 0;
  }

  /** Krok w plastrach (generator; gra wykonuje go w budżecie klatki): `dtGame` s czasu gry × `timeScale`, podkroki do 30 s (krok niejawny jest stabilny). Zwraca obszar zmienionych (zwęglonych) węzłów albo null. */
  *stepGen(dtGame: number): Generator<void, Bounds | null, void> {
    let dt = dtGame * this.timeScale;
    let burned: Bounds | null = null;
    while (dt > 1e-9) {
      const h = Math.min(dt, MAX_SUBSTEP_S);
      const b = yield* this.subStepGen(h);
      if (b) burned = burned ? { i0: Math.min(burned.i0, b.i0), j0: Math.min(burned.j0, b.j0), k0: Math.min(burned.k0, b.k0), i1: Math.max(burned.i1, b.i1), j1: Math.max(burned.j1, b.j1), k1: Math.max(burned.k1, b.k1) } : b;
      dt -= h;
    }
    return burned;
  }

  /** Krok synchroniczny (testy, narzędzia): to samo co `stepGen` wykonane do końca. */
  step(dtGame: number): Bounds | null {
    const g = this.stepGen(dtGame);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
  }

  private *subStepGen(dt: number): Generator<void, Bounds | null, void> {
    let work = 0;
    const f = this.f, heat = f.heat!, c = f.cell, nx = f.nx, ny = f.ny, nz = f.nz;
    this.time += dt;
    const A = c * c, V = c * c * c;
    // Węzły do obliczeń: gorące, ich sąsiedzi i powierzchnie obmywane gazami źródeł.
    const exposed = new Map<number, number>(); // węzeł → temperatura gazów przy jego powierzchni (max z sąsiednich powietrznych węzłów w źródle)
    for (const s of this.sources) {
      const i0 = Math.max(0, Math.floor((s.x - s.radius) / c) - 1), i1 = Math.min(nx - 1, Math.ceil((s.x + s.radius) / c) + 1);
      const j0 = Math.max(0, Math.floor((s.y - s.radius) / c) - 1), j1 = Math.min(ny - 1, Math.ceil((s.y + s.radius) / c) + 1);
      const k0 = Math.max(0, Math.floor((s.z - s.radius) / c) - 1), k1 = Math.min(nz - 1, Math.ceil((s.z + s.radius) / c) + 1);
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
        work += i1 - i0 + 1;
        if (work >= SLICE_WORK) { work = 0; yield; }
        for (let i = i0; i <= i1; i++) {
        const q = i + nx * (j + ny * k);
        if (!this.solid(q)) continue;
        for (let e = 0; e < 6; e++) {
          const a = i + DI[e]!, b = j + DJ[e]!, d = k + DK[e]!;
          if (a < 0 || b < 0 || d < 0 || a >= nx || b >= ny || d >= nz) continue;
          if (f.dens[a + nx * (b + ny * d)]! >= ISO_D) continue;
          const tg = this.gasAt((a + 0.5) * c, (b + 0.5) * c, (d + 0.5) * c);
          if (tg > AMBIENT_C) { exposed.set(q, Math.max(exposed.get(q) ?? 0, tg)); break; }
        }
        }
      }
    }
    const active = new Set<number>(exposed.keys());
    for (const [q, t] of heat) {
      if (++work >= SLICE_WORK / 8) { work = 0; yield; }
      if (!this.solid(q)) { heat.delete(q); continue; }
      active.add(q);
      if (t > AMBIENT_C + SPREAD_EPS) {
        const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
        for (let e = 0; e < 6; e++) {
          const a = i + DI[e]!, b = j + DJ[e]!, d = k + DK[e]!;
          if (a < 0 || b < 0 || d < 0 || a >= nx || b >= ny || d >= nz) continue;
          const qn = a + nx * (b + ny * d);
          if (this.solid(qn)) active.add(qn);
        }
      }
    }
    if (active.size === 0) return null;
    // Lokalne tablice: indeksy sąsiadów w zbiorze aktywnym (-1: brak sąsiada w obliczeniach = otoczenie), przewodności i wymiana z gazami liczone raz na podkrok.
    const ids = [...active], n = ids.length;
    const local = new Map<number, number>();
    for (let l = 0; l < n; l++) local.set(ids[l]!, l);
    const T = new Float64Array(n), T0 = new Float64Array(n), cap = new Float64Array(n);
    const nb = new Int32Array(n * 6).fill(-1), gk = new Float64Array(n * 6);
    const base = new Float64Array(n), ext = new Float64Array(n); // stała część licznika i mianownika (pojemność, wymiana z gazami, przewodzenie do otoczenia)
    for (let l = 0; l < n; l++) {
      if (++work >= SLICE_WORK / 4) { work = 0; yield; }
      const q = ids[l]!, pq = this.props[f.material[q]!];
      T0[l] = T[l] = heat.get(q) ?? AMBIENT_C;
      if (!pq) { cap[l] = 1e30; continue; }
      // Pojemność cieplna z objętości materiału w komórce (ułamek wypełnienia: blacha 2 mm w komórce 2,5 cm ma 8% pełnej pojemności).
      const cq = pq.cTable ? interpTable(pq.cTable, T0[l]!) : pq.c;
      cap[l] = (this.rho[f.material[q]!]! * cq * V * f.nodeFill(q % nx, Math.floor(q / nx) % ny, Math.floor(q / (nx * ny)))) / dt;
    }
    for (let l = 0; l < n; l++) {
      if (++work >= SLICE_WORK / 30) { work = 0; yield; }
      const q = ids[l]!, pq = this.props[f.material[q]!];
      if (!pq) continue;
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      let num = cap[l]! * T0[l]!, den = cap[l]!;
      for (let e = 0; e < 6; e++) {
        const a = i + DI[e]!, b = j + DJ[e]!, d = k + DK[e]!;
        if (a < 0 || b < 0 || d < 0 || a >= nx || b >= ny || d >= nz) continue;
        const qn = a + nx * (b + ny * d);
        if (f.dens[qn]! >= ISO_D && f.material[qn]! !== 0) {
          const pn = this.props[f.material[qn]!];
          if (!pn) continue;
          // Pole przekroju przewodzenia to ułamek wypełnienia węzłów po obu stronach (blacha przewodzi w płaszczyźnie przez swoją grubość).
          const G = ((2 * pq.k * pn.k) / (pq.k + pn.k)) * c * Math.min(f.nodeFill(i, j, k), f.nodeFill(a, b, d)); // przewodność harmoniczna na styku (k·A/Δx)
          const ln = local.get(qn);
          if (ln === undefined) { num += G * AMBIENT_C; den += G; } else { nb[l * 6 + e] = ln; gk[l * 6 + e] = G; den += G; }
        } else {
          // Powierzchnia obmywana gazem źródła albo otoczeniem: współczynnik wymiany z linearyzacji strumienia (q/ΔT) przy temperaturze sprzed kroku.
          const tg = this.gasAt((a + 0.5) * c, (b + 0.5) * c, (d + 0.5) * c);
          const dT = tg - T0[l]!;
          // Węzeł leży w środku komórki, więc między powierzchnią a nim jest jeszcze opór przewodzenia (c/2)/k połączony szeregowo z oporem wnikania 1/h
          // (bez tego grube komórki nagrzewałyby się za szybko: strumień trafiałby od razu do środka węzła).
          const h = Math.abs(dT) > 1e-6 ? surfaceHeatFlux(tg, T0[l]!) / dT : 0;
          const hA = h > 0 ? A / (1 / h + (c / 2) / pq.k) : 0;
          num += hA * tg; den += hA;
        }
      }
      base[l] = num; ext[l] = den;
    }
    for (let it = 0; it < GS_MAX_ITERATIONS; it++) {
      let change = 0;
      for (let l = 0; l < n; l++) {
        if (++work >= SLICE_WORK / 8) { work = 0; yield; }
        if (cap[l]! >= 1e29) continue;
        let num = base[l]!;
        for (let e = 0; e < 6; e++) {
          const ln = nb[l * 6 + e]!;
          if (ln >= 0) num += gk[l * 6 + e]! * T[ln]!;
        }
        const cur = T[l]!;
        const tn = cur + SOR_OMEGA * (num / ext[l]! - cur);
        change = Math.max(change, Math.abs(tn - cur));
        T[l] = tn;
      }
      if (change < GS_TOL) break;
    }
    for (let l = 0; l < n; l++) heat.set(ids[l]!, T[l]!);
    // Wypalanie palnych węzłów i sprzątanie wpisów ostygłych.
    let burned: Bounds | null = null;
    for (const q of active) {
      if (++work >= SLICE_WORK / 4) { work = 0; yield; }
      const t = heat.get(q);
      if (t === undefined) continue;
      const pq = this.props[f.material[q]!];
      if (pq && t >= pq.charC) {
        // Zwęglenie: węzeł zostaje (warstwa węgla izoluje i niczego nie niesie); bez `charTo` materiał spala się całkiem.
        if (pq.charTo) f.material[q] = pq.charTo; else { f.dens[q] = 0; f.material[q] = 0; heat.delete(q); }
        const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
        burned = burned ? { i0: Math.min(burned.i0, i), j0: Math.min(burned.j0, j), k0: Math.min(burned.k0, k), i1: Math.max(burned.i1, i + 1), j1: Math.max(burned.j1, j + 1), k1: Math.max(burned.k1, k + 1) } : { i0: i, j0: j, k0: k, i1: i + 1, j1: j + 1, k1: k + 1 };
      } else if (t < AMBIENT_C + COOL_EPS) heat.delete(q);
    }
    return burned;
  }

  /** Temperatura węzła (°C). */
  temperature(q: number): number {
    return this.f.heat?.get(q) ?? AMBIENT_C;
  }
}
