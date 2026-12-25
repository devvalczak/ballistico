import type { Material } from "../core";
import { sectionStrengthPa, sectionStress } from "../core/section";
import { detachPoints, fragmentFromField, type DetachResult, type Fragment } from "../world/detach";
import { GRAIN, ISO, materialIdFromIndex, type Bounds, type DensityField } from "../world/field";
import { buildSteelCube, type BeamSpec } from "../world/scene";
import type { FragmentSystem } from "./fragments";

const G = 9.81;
/** Stała czasowa wygładzania mierzonego obciążenia i narastania ugięcia (s). */
const LOAD_TAU = 0.2;
const SAG_TAU = 0.25;
/** Najmniejsza zmiana ugięcia (m), od której przebudowujemy pole deski (przebudowa siatki kosztuje). */
const MIN_SAG_STEP = 0.0004;

interface Beam {
  spec: BeamSpec;
  /** Geometria przekroju (prostokąt b × t) i rozpiętość (m). */
  span: number;
  b: number;
  t: number;
  /** Sztywność zginania E·I (N·m²), moduł przekroju Z (m³), ciężar własny na metr (N/m). */
  ei: number;
  z: number;
  w: number;
  /** Wytrzymałość na zginanie (Pa) z uwzględnieniem słojów względem rozpiętości. */
  strength: number;
  materialIdx: number;
  /** Stan referencyjny deski (5 wierszy wokół jej płaszczyzny) bez ugięcia; zniszczenia są do niego przenoszone, więc wygięcie ich nie cofa. */
  snap: Float32Array;
  /** Szerokość nieuszkodzonego przekroju w każdej kolumnie wzdłuż rozpiętości (m): zniszczenia osłabiają deskę i zmniejszają sztywność. */
  bEff: Float32Array;
  /** Suma gęstości w kolumnie (i, k) w stanie nienaruszonym: odniesienie do ułamka zachowanego materiału. */
  ref: Float32Array;
  /** Stan pola zmieniony zniszczeniami od ostatniego uzgodnienia. */
  dirty: boolean;
  acc: number;
  load: number;
  sag: number;
  applied: number;
  failT: number;
  ratio: number;
  /** Kolumna o największym naprężeniu (tu pęka deska uszkodzona karbem). */
  weakest: number;
  broken: boolean;
}

export interface BeamEvents {
  /** Obszar świata zmieniony (ugięcie lub pęknięcie): do przebudowy siatki. */
  onBounds: (b: Bounds) => void;
  /** Deska pękła: kawałki (połówki) i punkt pęknięcia (świat, m). */
  onBreak: (parts: DetachResult[], at: { x: number; y: number; z: number }, materialIdx: number) => void;
}

/**
 * Deski na podporach jako belki swobodnie podparte. Obciążenie mierzymy z rzeczywistych impulsów styku ciał (kostek)
 * z deską, a ugięcie i naprężenie liczymy ze wzorów belki: δ = P·L³/(48·E·I), M = P·L/4 + w·L²/8, σ = M/Z.
 * Deska wygina się (pole gęstości jest przesuwane o ugięcie wg krzywej belki), a gdy σ przekroczy wytrzymałość na zginanie
 * (wzdłuż włókien dużą, w poprzek kilkanaście razy mniejszą), po czasie zależnym od przekroczenia pęka w połowie rozpiętości
 * na dwie połówki, które stają się ciałami sztywnymi i spadają razem z kostką.
 */
export class BeamSystem {
  private beams: Beam[] = [];
  private lastClock = 0;

  constructor(
    private getField: () => DensityField,
    private materials: Map<string, Material>,
    private fragments: FragmentSystem,
    private events: BeamEvents,
  ) {
    fragments.contactSink = (x, y, z, impulse) => {
      const c = this.getField().cell;
      for (const bm of this.beams) {
        if (bm.broken) continue;
        const s = bm.spec;
        if (x >= s.i0 * c - 0.02 && x <= s.i1 * c + 0.02 && z >= s.k0 * c - 0.02 && z <= s.k1 * c + 0.02 && y >= s.topY - 0.15 && y <= s.topY + 0.04) bm.acc += impulse;
      }
    };
  }

  /** Buduje belki z aktualnego pola świata (po starcie i resecie sceny). */
  reset(specs: BeamSpec[]): void {
    const f = this.getField();
    this.beams = [];
    this.lastClock = this.fragments.clock;
    for (const s of specs) {
      const c = f.cell;
      const n = f.idx(s.i0 + 1, s.j, s.k0 + 1);
      const materialIdx = f.material[n]!;
      const m = this.materials.get(materialIdFromIndex(materialIdx));
      const b = (s.k1 - s.k0) * c, t = c;
      const E = (m?.joint?.youngGPa ?? 10) * 1e9;
      // Ta sama wytrzymałość co w analizie nośności świata (core/section): zginanie rozciąga włókna wzdłuż rozpiętości (oś x).
      const strength = sectionStrengthPa(m, s.grain, { x: 1, y: 0, z: 0 });
      const rows = 5, w = s.i1 - s.i0, d = s.k1 - s.k0;
      const snap = new Float32Array(w * rows * d);
      for (let k = 0; k < d; k++) for (let r = 0; r < rows; r++) for (let i = 0; i < w; i++) snap[i + w * (r + rows * k)] = f.density[f.idx(s.i0 + i, s.j - 2 + r, s.k0 + k)]!;
      const ref = new Float32Array(w * d);
      for (let k = 0; k < d; k++)
        for (let i = 0; i < w; i++) {
          let sum = 0;
          for (let r = 0; r < rows; r++) sum += snap[i + w * (r + rows * k)]!;
          ref[i + w * k] = sum;
        }
      this.beams.push({
        spec: s, ref, span: s.supportR - s.supportL, b, t, ei: (E * b * t ** 3) / 12, z: (b * t * t) / 6,
        w: (m?.densityKgM3 ?? 600) * b * t * G, strength, materialIdx, snap,
        acc: 0, load: 0, sag: 0, applied: 0, failT: 0, ratio: 0, weakest: 0, broken: false,
        bEff: new Float32Array(w).fill(b), dirty: false,
      });
    }
    // Te same obszary co filtr w `contactSink` (w trybie workera styki zbiera worker i odsyła sumę na obszar).
    const c = f.cell;
    this.fragments.setSinkBoxes(this.beams.flatMap((bm) => { const s = bm.spec; return [s.i0 * c - 0.02, s.i1 * c + 0.02, s.topY - 0.15, s.topY + 0.04, s.k0 * c - 0.02, s.k1 * c + 0.02]; }));
  }

  /** Zniszczenie w obszarze świata (np. trafienie): belki, których dotyka, uzgodnią swój stan i wytrzymałość przy najbliższej aktualizacji. */
  damaged(b: Bounds): void {
    for (const bm of this.beams) {
      const s = bm.spec;
      if (!bm.broken && b.i1 >= s.i0 && b.i0 < s.i1 && b.k1 >= s.k0 && b.k0 < s.k1 && b.j1 >= s.j - 2 && b.j0 <= s.j + 2) bm.dirty = true;
    }
  }

  /**
   * Przenosi zniszczenia z pola świata do stanu referencyjnego (różnica między polem a tym, co wynika z ugięcia, cofnięta
   * o ugięcie) i liczy szerokość nieuszkodzonego przekroju w każdej kolumnie. Zwraca indeks kolumny przeciętej na wylot
   * (deska rozdzielona) albo -1.
   */
  private reconcile(bm: Beam): number {
    const f = this.getField();
    const s = bm.spec, c = f.cell;
    const w = s.i1 - s.i0, d = s.k1 - s.k0, rows = 5;
    let severed = -1, worst = Infinity;
    const L = bm.span;
    for (let i = 0; i < w; i++) {
      const shift = this.shiftOf(bm, i, bm.applied);
      for (let k = 0; k < d; k++)
        for (let r = 0; r < rows; r++) {
          const act = f.density[f.idx(s.i0 + i, s.j - 2 + r, s.k0 + k)]!;
          const jf = r + shift;
          const j0 = Math.floor(jf), fr = jf - j0;
          const a = j0 >= 0 && j0 < rows ? bm.snap[i + w * (j0 + rows * k)]! : 0;
          const b = j0 + 1 >= 0 && j0 + 1 < rows ? bm.snap[i + w * (j0 + 1 + rows * k)]! : 0;
          const diff = act - (a * (1 - fr) + b * fr);
          if (Math.abs(diff) < 0.03) continue;
          // Pole zmienione od ugięcia: wartość z (r) odpowiada wierszom referencji j0, j0+1; różnicę dzielimy między nie.
          if (j0 >= 0 && j0 < rows) bm.snap[i + w * (j0 + rows * k)] = Math.min(1, Math.max(0, a + diff * (1 - fr)));
          if (j0 + 1 >= 0 && j0 + 1 < rows) bm.snap[i + w * (j0 + 1 + rows * k)] = Math.min(1, Math.max(0, b + diff * fr));
        }
      // Szerokość nośna = suma ułamków zachowanego materiału w kolumnach (kolumna w całości = 1). Otwór mniejszy od komórki
      // (np. po pocisku 7,62 mm) zostawia gęstość pośrednią i też osłabia przekrój; zero-jedynkowy próg jej nie widział.
      let cnt = 0;
      for (let k = 0; k < d; k++) {
        const ref = bm.ref[i + w * k]!;
        if (ref < ISO) continue;
        let sum = 0;
        for (let r = 0; r < rows; r++) sum += bm.snap[i + w * (r + rows * k)]!;
        cnt += Math.min(1, sum / ref);
      }
      bm.bEff[i] = cnt * c;
      const xs = (s.i0 + i + 0.5) * c - s.supportL;
      if (xs > 0 && xs < L && cnt * c < worst) {
        worst = cnt * c;
        severed = cnt < 0.02 ? i : severed;
      }
    }
    bm.dirty = false;
    return severed;
  }

  /** Przesunięcie pola w dół (w komórkach) w kolumnie `i` przy ugięciu `sag` (krzywa belki, 1 w połowie rozpiętości). */
  private shiftOf(bm: Beam, i: number, sag: number): number {
    const s = bm.spec, c = this.getField().cell;
    const xs = (s.i0 + i + 0.5) * c - s.supportL;
    if (xs <= 0 || xs >= bm.span) return 0;
    const u = Math.min(xs, bm.span - xs);
    return (sag * u * (3 * bm.span ** 2 - 4 * u * u)) / bm.span ** 3 / c;
  }

  /** Stan belek (diagnostyka, HUD, testy). */
  info(): Array<{ name: string; load: number; sag: number; ratio: number; broken: boolean }> {
    return this.beams.map((b) => ({ name: b.spec.name, load: b.load, sag: b.applied, ratio: b.ratio, broken: b.broken }));
  }

  update(): void {
    const dt = this.fragments.clock - this.lastClock;
    if (dt < 1e-4) return;
    this.lastClock = this.fragments.clock;
    for (const bm of this.beams) {
      if (bm.broken) continue;
      const force = bm.acc / dt;
      bm.acc = 0;
      bm.load += (force - bm.load) * (1 - Math.exp(-dt / LOAD_TAU));
      let cut = -1;
      if (bm.dirty) cut = this.reconcile(bm);
      if (cut >= 0) {
        this.breakBeam(bm, cut);
        continue;
      }
      const P = Math.max(0, bm.load);
      const L = bm.span;
      // Naprężenie w każdej kolumnie: moment w tym miejscu / moduł przekroju pozostałego po zniszczeniach (karb osłabia deskę).
      const c = this.getField().cell;
      const s = bm.spec;
      let sigmaMax = 0, bSum = 0, bN = 0, weakest = 0;
      for (let i = 0; i < bm.bEff.length; i++) {
        const xs = (s.i0 + i + 0.5) * c - s.supportL;
        if (xs <= 0 || xs >= L) continue;
        const bEff = Math.max(bm.bEff[i]!, 1e-4);
        const m = (P * Math.min(xs, L - xs)) / 2 + (bm.w * xs * (L - xs)) / 2;
        const sig = sectionStress(bEff * bm.t, bm.t, { axial: 0, shear: 0, moment: m });
        if (sig > sigmaMax) {
          sigmaMax = sig;
          weakest = i;
        }
        bSum += bEff;
        bN++;
      }
      bm.ratio = sigmaMax / bm.strength;
      bm.weakest = weakest;
      // Sztywność proporcjonalna do średniej szerokości przekroju: uszkodzona deska ugina się bardziej.
      const stiff = bm.ei * (bN > 0 ? bSum / bN / bm.b : 1);
      const target = (P * L ** 3) / (48 * stiff) + (5 * bm.w * L ** 4) / (384 * stiff);
      bm.sag += (target - bm.sag) * (1 - Math.exp(-dt / SAG_TAU));
      // Pękanie: im większe przekroczenie wytrzymałości, tym szybciej (przekroczenie 1× ≈ 0,15 s, 4× ≈ 10 ms).
      if (bm.ratio >= 1) bm.failT += dt;
      else bm.failT = 0;
      if (bm.ratio >= 1 && bm.failT >= 0.15 / (bm.ratio * bm.ratio)) {
        this.breakBeam(bm, bm.ratio > 1.0 ? bm.weakest : -1);
        continue;
      }
      if (Math.abs(bm.sag - bm.applied) > MIN_SAG_STEP) this.applySag(bm, bm.sag);
    }
  }

  /** Przesuwa pole deski w dół o krzywą ugięcia belki (maks. `sag` w połowie rozpiętości), z interpolacją w pionie. */
  private applySag(bm: Beam, sag: number): void {
    const f = this.getField();
    const s = bm.spec, c = f.cell;
    const w = s.i1 - s.i0, d = s.k1 - s.k0, rows = 5;
    for (let i = 0; i < w; i++) {
      const shift = this.shiftOf(bm, i, sag);
      for (let k = 0; k < d; k++)
        for (let r = 0; r < rows; r++) {
          const jf = r + shift;
          const j0 = Math.floor(jf), fr = jf - j0;
          const a = j0 >= 0 && j0 < rows ? bm.snap[i + w * (j0 + rows * k)]! : 0;
          const b = j0 + 1 >= 0 && j0 + 1 < rows ? bm.snap[i + w * (j0 + 1 + rows * k)]! : 0;
          const v = a * (1 - fr) + b * fr;
          const n = f.idx(s.i0 + i, s.j - 2 + r, s.k0 + k);
          f.density[n] = v;
          if (v > 0.001) {
            f.material[n] = bm.materialIdx;
            f.grain.set(n, s.grain);
          }
        }
    }
    bm.applied = sag;
    this.events.onBounds({ i0: s.i0, j0: s.j - 2, k0: s.k0, i1: s.i1 - 1, j1: s.j + 2, k1: s.k1 - 1 });
  }

  /** Złamanie w połowie rozpiętości (nieregularna linia): obie połówki odpadają jako ciała sztywne. */
  private breakBeam(bm: Beam, column = -1): void {
    const f = this.getField();
    const s = bm.spec;
    bm.broken = true;
    // Linia złamania: kolumna przecięta lub najbardziej naprężona (karb), inaczej połowa rozpiętości.
    const mid = column >= 0 ? s.i0 + column + 0.5 : (s.i0 + s.i1) / 2;
    const left: number[] = [], right: number[] = [];
    for (let k = s.k0; k < s.k1; k++)
      for (let j = s.j - 2; j <= s.j + 2; j++)
        for (let i = s.i0; i < s.i1; i++) {
          const n = f.idx(i, j, k);
          if (f.density[n]! < ISO) continue;
          // Linia złamania wędruje (włókna rwą się nierówno); przy słojach wzdłuż pęknięcie biegnie dłużej wzdłuż włókien.
          const jitter = ((((i * 0 + k * 73856093) ^ (j * 19349663)) >>> 0) % 5) - 2;
          (i + 0.5 < mid + jitter ? left : right).push(n);
        }
    const parts: DetachResult[] = [];
    for (const idxs of [left, right]) if (idxs.length > 0) parts.push(detachPoints(f, Int32Array.from(idxs), this.materials));
    this.events.onBounds({ i0: s.i0, j0: s.j - 2, k0: s.k0, i1: s.i1 - 1, j1: s.j + 2, k1: s.k1 - 1 });
    this.events.onBreak(parts, { x: mid * f.cell, y: s.topY, z: s.centerZ }, bm.materialIdx);
  }
}

/** Stalowa kostka (25 cm, ok. 120 kg) nad środkiem deski: dół kostki `lift` m nad jej powierzchnią. */
export function beamCube(beam: BeamSpec, lift: number, materials: Map<string, Material>): Fragment {
  const frag = fragmentFromField(buildSteelCube(), materials);
  const half = (frag.field.nx - 4) * frag.field.cell * 0.5;
  frag.origin = { x: beam.centerX - frag.comLocal.x, y: beam.topY + half + lift - frag.comLocal.y, z: beam.centerZ - frag.comLocal.z };
  return frag;
}
