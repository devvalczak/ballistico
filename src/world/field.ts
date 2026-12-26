import { MATERIALS } from "../core/data";
import { valueNoise3 } from "./noise";

/** Zakres punktów siatki (włącznie), które zmieniły wartość. */
export interface Bounds {
  i0: number;
  j0: number;
  k0: number;
  i1: number;
  j1: number;
  k1: number;
}

export const ISO = 0.5;
/**
 * Zapis gęstości w polu: liczba całkowita 16-bitowa, `D_ONE` = 1,0 (potęga dwójki, więc 0, ISO i 1 są dokładne, a przeliczenie nie wnosi błędu).
 * Krok 1/32768 to dla blachy ok. 3 µm grubości. Pełna tablica 32-bitowa miała 872 MB na mapie miasta, a pole istnieje w dwóch kopiach (gra i worker
 * fizyki). `Float16Array` czyta się w Chrome 3–9× wolniej, 8 bitów daje błąd grubości blachy do ok. 0,2 mm.
 */
export const D_ONE = 32768;
/** ISO w zapisie pola: porównuj `dens[n] >= ISO_D`, a nie `dens[n] >= ISO`. */
export const ISO_D = ISO * D_ONE;
const D_INV = 1 / D_ONE;
/** Gęstość (0–1) → zapis pola. */
export const toD = (v: number): number => (v <= 0 ? 0 : v >= 1.99 ? 65208 : Math.round(v * D_ONE));
/** Gęstość węzła pojedynczej warstwy blachy o grubości `t` w siatce o komórce `cell` (obie strony puste): powierzchnia ISO leży ±t/2 od węzła. */
export const sheetNodeDensity = (t: number, cell: number): number => 1 / (2 - Math.min(1, Math.max(1e-6, t / cell)));

/** Kierunek słojów/włókien: 0 brak, 1 = x, 2 = y, 3 = z, 4 = sklejka (warstwy krzyżowe w płaszczyźnie powierzchni). */
export type Grain = 0 | 1 | 2 | 3 | 4;
export const GRAIN = { none: 0, x: 1, y: 2, z: 3, cross: 4 } as const;

export interface CarveOptions {
  /** Wycinaj tylko po stronie materiału. */
  gate?: HalfSpace;
  /** Rozciągnięcie: składowa wzdłuż osi U jest mnożona przez s (s < 1 wydłuża kulę wzdłuż U). */
  stretch?: { ux: number; uy: number; uz: number; s: number };
  /** Zasięg (m) od punktu `gate` w każdej osi: płytka czasza wielkiej kuli nie przegląda całej kuli (R = (a² + d²)/2d bywa metrami). */
  reach?: number;
  /** Nierówny brzeg: promień efektywny r·(1 + amp·szum), szum o częstotliwości freq [1/m]. */
  /**
   * Nierówność powierzchni: przesunięcie powierzchni o ±`amp`·`scale` (domyślnie `scale` = promień kuli). Dla płytkiej czaszy na wielkiej kuli
   * skala musi być rozmiarem czaszy (jej promieniem otwarcia), a nie promieniem kuli, bo inaczej nierówność sięga metrów poza czaszę.
   */
  jitter?: { amp: number; freq: number; seed: number; scale?: number };
}

/**
 * Półprzestrzeń: punkty z (x − p)·n ≥ −0,5 komórki. Ogranicza wycinanie kuli do strony
 * materiału, żeby płytka czasza nie wycinała też brył leżących za powierzchnią.
 */
export interface HalfSpace {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Id materiału w polu: indeks w MATERIALS + 1 (0 = brak). */
export function materialIndex(id: string): number {
  const i = MATERIALS.findIndex((m) => m.id === id);
  if (i < 0) throw new Error(`Unknown material: ${id}`);
  return i + 1;
}

export function materialIdFromIndex(idx: number): string {
  const m = MATERIALS[idx - 1];
  if (!m) throw new Error(`Unknown material index: ${idx}`);
  return m.id;
}
export interface PackedBytes { keys: Uint32Array; data: Uint8Array }
/**
 * Rzadka tablica bajtów indeksowana węzłem pola: strony po 64 Ki węzłów alokowane przy pierwszym zapisie wartości niezerowej
 * (odczyt z nieistniejącej strony daje 0). Pełna tablica miała tyle bajtów co pole (136 MB na scenie poligonu); uszkodzenia
 * (okolice trafień) i słoje (tylko drewno i sklejka) zajmują niewielki ułamek pola.
 */
export class ByteStore {
  private static readonly SHIFT = 16;
  private static readonly MASK = (1 << 16) - 1;
  private pages: Array<Uint8Array | undefined> = [];
  private count = 0;
  /** `size`: liczba węzłów pola; strona nie jest dłuższa niż pole (okruch 200 węzłów nie trzyma dwóch stron po 64 KB, a ciał bywa 300). */
  constructor(private readonly size = Infinity) {}
  get(n: number): number {
    const p = this.pages[n >>> ByteStore.SHIFT];
    return p === undefined ? 0 : p[n & ByteStore.MASK] ?? 0; // strona przycięta do pola: węzeł za nim to 0
  }
  set(n: number, v: number): void {
    const key = n >>> ByteStore.SHIFT;
    let p = this.pages[key];
    if (p === undefined) {
      if (v === 0) return; // zerowanie nieistniejącej strony nic nie zmienia
      p = new Uint8Array(Math.min(1 << ByteStore.SHIFT, this.size - key * (1 << ByteStore.SHIFT)));
      this.pages[key] = p;
      this.count++;
    }
    p[n & ByteStore.MASK] = v;
  }
  /** Kopiuje `len` węzłów od `src` do zerowanej tablicy `out` od `at`; zwraca, czy była wśród nich wartość niezerowa. */
  copyTo(src: number, len: number, out: Uint8Array, at: number): boolean {
    let any = false;
    for (let a = src, end = src + len; a < end;) {
      const key = a >>> ByteStore.SHIFT, off = a & ByteStore.MASK, l = Math.min(end - a, (1 << ByteStore.SHIFT) - off), p = this.pages[key];
      if (p) {
        out.set(p.subarray(off, off + l), at + a - src);
        for (let n = off; !any && n < off + l; n++) if (p[n]) any = true;
      }
      a += l;
    }
    return any;
  }
  /** Przepisuje niezerowe wartości `len` węzłów od `src` do `dst()` od węzła `at`; puste strony pomija w całości (`dst` wołane dopiero przy pierwszej wartości). */
  copyInto(src: number, len: number, dst: () => ByteStore, at: number): void {
    let to: ByteStore | null = null;
    for (let a = src, end = src + len; a < end;) {
      const off = a & ByteStore.MASK, l = Math.min(end - a, (1 << ByteStore.SHIFT) - off), p = this.pages[a >>> ByteStore.SHIFT];
      if (p) for (let n = 0; n < l; n++) { const v = p[off + n]!; if (v) (to ??= dst()).set(at + a - src + n, v); }
      a += l;
    }
  }
  /** Ta sama wartość w węzłach [a, b). */
  fill(a: number, b: number, v: number): void {
    while (a < b) {
      const key = a >>> ByteStore.SHIFT, end = Math.min(b, (key + 1) * (1 << ByteStore.SHIFT)), off = key * (1 << ByteStore.SHIFT);
      const p = this.pages[key];
      if (p) p.fill(v, a - off, end - off);
      else if (v !== 0) for (let n = a; n < end; n++) this.set(n, v);
      a = end;
    }
  }
  /**
   * Kopia do przesłania (`FieldSnapshot`): numery stron i ich zawartość w jednej tablicy; `n` = liczba węzłów pola (ostatnia strona, a w małym polu
   * ciała jedyna, jest przycięta do pola). null = same zera. Gęsta tablica całego pola kosztowała na mapie miasta ok. 1 s po każdej stronie.
   */
  pack(n: number): PackedBytes | null {
    if (this.count === 0) return null;
    const size = 1 << ByteStore.SHIFT, keys: number[] = [];
    let len = 0;
    this.pages.forEach((p, k) => { if (p) { keys.push(k); len += Math.min(size, n - k * size); } });
    const data = new Uint8Array(len);
    let o = 0;
    for (const k of keys) { const l = Math.min(size, n - k * size); data.set(l === size ? this.pages[k]! : this.pages[k]!.subarray(0, l), o); o += l; }
    return { keys: Uint32Array.from(keys), data };
  }
  /** Odtwarza zawartość z `pack` dla pola o `nodes` węzłach; strony przejmuje bez kopii (nadawca nie może już używać `p.data`). */
  static unpack(p: PackedBytes, nodes: number): ByteStore {
    const s = new ByteStore(nodes), size = 1 << ByteStore.SHIFT;
    let o = 0;
    for (const k of p.keys) {
      s.pages[k] = p.data.subarray(o, o + size);
      s.count++;
      o += size;
    }
    return s;
  }
  /** Zajęte bajty (diagnostyka pamięci). */
  get bytes(): number { let b = 0; this.pages.forEach((p) => { b += p?.length ?? 0; }); return b; }
  /** Liczba zaalokowanych stron (diagnostyka pamięci). */
  get pageCount(): number { return this.count; }
}
/** Uszkodzenia węzłów (0..255): `ByteStore`. */
export const DamageStore = ByteStore;
export type DamageStore = ByteStore;

/**
 * Pole gęstości na regularnej siatce punktów. Punkt (i,j,k) leży w świecie w
 * (i,j,k)·cell. Gęstość 1 = bryła, 0 = pusto, powierzchnia przy ISO = 0.5.
 * Poza siatką pole jest puste.
 */
export class DensityField {
  /** Gęstość w zapisie 16-bitowym (`D_ONE`); wartości 0–1 czytaj przez `dAt`/`get`, zapisuj przez `setD`. */
  readonly dens: Uint16Array;
  readonly material: Uint8Array;
  /** Kierunek słojów per punkt (patrz Grain). */
  grain: ByteStore;
  /**
   * Uszkodzenie materiału (0..255 ↔ 0..1): pęknięcia po wybuchu, które nie usunęły materiału, ale obniżają jego wytrzymałość
   * w analizie nośności (`structure.ts`) i przyciemniają siatkę. Tworzone leniwie (większość pól nigdy go nie ma).
   */
  damage: DamageStore | null = null;
  /**
   * Temperatura węzłów gorętszych niż otoczenie (°C, rzadka mapa: indeks węzła → temperatura), prowadzona przez `FireField` (`world/fire.ts`).
   * Brak wpisu = temperatura otoczenia. Obniża wytrzymałość w analizie nośności (`structure.ts`, tabele `Material.fire`).
   */
  heat: Map<number, number> | null = null;

  constructor(
    readonly nx: number,
    readonly ny: number,
    readonly nz: number,
    readonly cell: number,
    /** Pole, którego nikt już nie używa: przy tym samym rozmiarze oddaje swoje tablice (setki MB mniej w chwili zmiany mapy). */
    reuse?: DensityField,
    /** Gotowe tablice (z migawki): pole je przejmuje bez kopii. */
    adopt?: { dens: Uint16Array; material: Uint8Array },
  ) {
    const take = reuse && reuse.dens.length === nx * ny * nz ? reuse : null;
    if (adopt && adopt.dens.length !== nx * ny * nz) throw new Error("DensityField: tablica o złym rozmiarze");
    this.dens = adopt ? adopt.dens : take ? take.dens.fill(0) : new Uint16Array(nx * ny * nz);
    this.material = adopt ? adopt.material : take ? take.material.fill(0) : new Uint8Array(nx * ny * nz);
    this.grain = new ByteStore(nx * ny * nz);
  }

  /** Gęstość węzła n (0–1). */
  dAt(n: number): number { return this.dens[n]! * D_INV; }
  setD(n: number, v: number): void { this.dens[n] = toD(v); }

  /** Uszkodzenie węzła n (0..1). */
  getDamage(n: number): number {
    return this.damage ? this.damage.get(n) / 255 : 0;
  }

  /** Zwiększa uszkodzenie węzła do co najmniej `d` (0..1); nigdy go nie zmniejsza. */
  raiseDamage(n: number, d: number): void {
    const v = Math.min(255, Math.round(d * 255));
    if (v <= 0) return;
    if (!this.damage) this.damage = new DamageStore(this.dens.length);
    if (v > this.damage.get(n)) this.damage.set(n, v);
  }

  idx(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  inRange(i: number, j: number, k: number): boolean {
    return i >= 0 && j >= 0 && k >= 0 && i < this.nx && j < this.ny && k < this.nz;
  }

  get(i: number, j: number, k: number): number {
    return this.inRange(i, j, k) ? this.dens[this.idx(i, j, k)]! * D_INV : 0;
  }

  getMaterial(i: number, j: number, k: number): number {
    return this.inRange(i, j, k) ? this.material[this.idx(i, j, k)]! : 0;
  }

  /**
   * Cienka blacha: jedna warstwa węzłów (zakres musi mieć długość 1 w jednej osi) o grubości `thicknessM` ≤ `cell`. Wartość węzła `v = 1/(2 − t/c)` przesuwa
   * powierzchnię ISO na ±t/2 od warstwy (interpolacja trójliniowa), więc grubość mierzona promieniem i widoczna w siatce jest rzeczywista, np. 2 mm.
   * Warstwa leży na siatce (położenie z dokładnością do pół komórki); grubsze elementy to zwykłe pełne warstwy (`fillBox`).
   */
  fillSheet(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, thicknessM: number, materialId: string, grain: Grain = 0): void {
    if (Math.min(i1 - i0, j1 - j0, k1 - k0) !== 1) throw new Error("fillSheet: jedna z osi musi mieć jedną warstwę węzłów");
    const v = toD(sheetNodeDensity(thicknessM, this.cell));
    const m = materialIndex(materialId);
    for (let k = Math.max(k0, 0); k < Math.min(k1, this.nz); k++)
      for (let j = Math.max(j0, 0); j < Math.min(j1, this.ny); j++)
        for (let i = Math.max(i0, 0); i < Math.min(i1, this.nx); i++) {
          const n = this.idx(i, j, k);
          this.dens[n] = v;
          this.material[n] = m;
          this.grain.set(n, grain);
        }
  }

  /**
   * Pręt o przekroju kwadratowym t × t cieńszym niż komórka (AF4): jedna linia węzłów (zakres o grubości 1 w dwóch osiach) o tej samej gęstości
   * co blacha grubości t. Przy pustych sąsiadach w obu osiach poprzecznych `nodeFill` = (t/c)², a zasięg w każdej z nich t/c, więc pole, masa,
   * I i Z przekroju (`thinDepthM`) wychodzą z tych samych wzorów co dla blachy. Pręt okrągły o średnicy d: t = d·√π/2 (to samo pole).
   */
  fillRod(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, sideM: number, materialId: string, grain: Grain = 0): void {
    const ones = [i1 - i0, j1 - j0, k1 - k0].filter((d) => d === 1).length;
    if (ones < 2) throw new Error("fillRod: dwie osie muszą mieć jedną warstwę węzłów");
    this.fillSheet(i0, j0, k0, i1, j1, k1, sideM, materialId, grain);
  }

  /** Tafla z materiału o typowej grubości (`typicalThicknessM`, np. szyba 4 mm): jedna warstwa węzłów (zakres o grubości 1 w jednej osi) jako blacha; materiał bez niej to zwykła pełna warstwa. */
  fillPane(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, materialId: string, grain: Grain = 0): void {
    const t = MATERIALS[materialIndex(materialId) - 1]?.typicalThicknessM;
    if (t !== undefined && t < this.cell) this.fillSheet(i0, j0, k0, i1, j1, k1, t, materialId, grain);
    else this.fillBox(i0, j0, k0, i1, j1, k1, materialId, grain);
  }

  /**
   * Ułamek objętości komórki węzła (i,j,k) wypełniony materiałem: dla każdej osi suma półodcinków od węzła do powierzchni ISO (do pół komórki, gdy sąsiad jest
   * pełny), iloczyn po osiach. Węzeł o gęstości ≥ 1 ma 1; blacha (obie strony puste) ma t/c, powierzchnia litej bryły 0,5–1.
   */
  nodeFill(i: number, j: number, k: number): number {
    const v = this.get(i, j, k);
    if (v >= 1) return 1;
    if (v < ISO) return 0;
    return this.nodeExtent(i, j, k, v, 0) * this.nodeExtent(i, j, k, v, 1) * this.nodeExtent(i, j, k, v, 2);
  }

  /** Ułamek kroku promienia (kierunek jednostkowy dx,dy,dz) w komórce węzła, który leży w materiale: 1 dla pełnego węzła, grubość/komórka dla blachy prostopadłej do promienia, 1 dla promienia w płaszczyźnie blachy. */
  nodeExtentAlong(i: number, j: number, k: number, dx: number, dy: number, dz: number): number {
    const v = this.get(i, j, k);
    if (v >= 1) return 1;
    if (v < ISO) return 0;
    return Math.min(1, Math.abs(dx) * this.nodeExtent(i, j, k, v, 0) + Math.abs(dy) * this.nodeExtent(i, j, k, v, 1) + Math.abs(dz) * this.nodeExtent(i, j, k, v, 2));
  }

  /** Zasięg materiału węzła wzdłuż osi `axis` (0 x, 1 y, 2 z) w jednostkach komórki: półodcinki od węzła do ISO po obu stronach (do 0,5 przy pełnym sąsiedzie). */
  nodeExtent(i: number, j: number, k: number, v: number, axis: number): number {
    if (v >= 1) return 1;
    const half = (n: number): number => (n >= ISO ? 0.5 : Math.min(0.5, (v - ISO) / (v - n)));
    return axis === 0 ? half(this.get(i + 1, j, k)) + half(this.get(i - 1, j, k)) : axis === 1 ? half(this.get(i, j + 1, k)) + half(this.get(i, j - 1, k)) : half(this.get(i, j, k + 1)) + half(this.get(i, j, k - 1));
  }

  /** Wypełnia prostopadłościan punktów [i0,i1) × [j0,j1) × [k0,k1) bryłą materiału. */
  fillBox(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, materialId: string, grain: Grain = 0): void {
    const m = materialIndex(materialId);
    for (let k = Math.max(k0, 0); k < Math.min(k1, this.nz); k++)
      for (let j = Math.max(j0, 0); j < Math.min(j1, this.ny); j++) {
        const a = this.idx(Math.max(i0, 0), j, k), b = this.idx(Math.min(i1, this.nx), j, k);
        if (b <= a) return;
        this.dens.fill(D_ONE, a, b);
        this.material.fill(m, a, b);
        this.grain.fill(a, b, grain);
      }
  }

  /** Jeden węzeł: gęstość `v` (0–1; powierzchnia przechodzi przez ISO) i materiał; `null` = pusto. Poza polem nic. */
  setNode(i: number, j: number, k: number, v: number, materialId: string | null, grain: Grain = 0): void {
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return;
    const n = this.idx(i, j, k);
    this.dens[n] = materialId ? toD(v) : 0;
    this.material[n] = materialId ? materialIndex(materialId) : 0;
    this.grain.set(n, materialId ? grain : 0);
  }

  /** Węzeł kształtu krzywego: dokłada materiał o gęstości `v` (nie osłabia gęstszego, `v` = 1 zastępuje), a `null` wycina o `v`. */
  roundNode(i: number, j: number, k: number, v: number, materialId: string | null, grain: Grain = 0): void {
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return;
    const old = this.dAt(this.idx(i, j, k));
    if (materialId) { if (v >= 1 || v > old) this.setNode(i, j, k, Math.min(1, v), materialId, grain); }
    else if (v >= 1) this.setNode(i, j, k, 0, null);
    else this.setD(this.idx(i, j, k), Math.min(old, 1 - v));
  }

  /** Opróżnia węzły [i0, i1) × [j0, j1) × [k0, k1). */
  clearBox(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number): void {
    for (let k = Math.max(k0, 0); k < Math.min(k1, this.nz); k++)
      for (let j = Math.max(j0, 0); j < Math.min(j1, this.ny); j++) {
        const a = this.idx(Math.max(i0, 0), j, k), b = this.idx(Math.min(i1, this.nx), j, k);
        if (b <= a) return;
        this.dens.fill(0, a, b);
        this.material.fill(0, a, b);
        this.grain.fill(a, b, 0);
      }
  }

  /** Gęstość interpolowana trójliniowo; współrzędne w metrach. */
  sample(x: number, y: number, z: number): number {
    const c = this.cell;
    const fx = x / c;
    const fy = y / c;
    const fz = z / c;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    const tx = fx - i;
    const ty = fy - j;
    const tz = fz - k;
    const nx = this.nx, ny = this.ny;
    if (i >= 0 && j >= 0 && k >= 0 && i + 1 < nx && j + 1 < ny && k + 1 < this.nz) {
      // Szybka ścieżka (cały sześcian w siatce): bez sprawdzania zakresu i bez domknięć; to najgorętsza funkcja pola (raycast, bake, siatki ciał).
      const d = this.dens;
      const o = i + nx * (j + ny * k), sy = nx, sz = nx * ny;
      const a00 = d[o]! * (1 - tx) + d[o + 1]! * tx;
      const a10 = d[o + sy]! * (1 - tx) + d[o + sy + 1]! * tx;
      const a01 = d[o + sz]! * (1 - tx) + d[o + sz + 1]! * tx;
      const a11 = d[o + sz + sy]! * (1 - tx) + d[o + sz + sy + 1]! * tx;
      return ((a00 * (1 - ty) + a10 * ty) * (1 - tz) + (a01 * (1 - ty) + a11 * ty) * tz) * D_INV;
    }
    // Sześcian całkiem poza siatką: pusto (częste przy kontaktach ciało–ciało, gdy próbki leżą poza małym polem kawałka).
    if (i + 1 < 0 || j + 1 < 0 || k + 1 < 0 || i >= nx || j >= ny || k >= this.nz) return 0;
    const c00 = this.get(i, j, k) * (1 - tx) + this.get(i + 1, j, k) * tx;
    const c10 = this.get(i, j + 1, k) * (1 - tx) + this.get(i + 1, j + 1, k) * tx;
    const c01 = this.get(i, j, k + 1) * (1 - tx) + this.get(i + 1, j, k + 1) * tx;
    const c11 = this.get(i, j + 1, k + 1) * (1 - tx) + this.get(i + 1, j + 1, k + 1) * tx;
    const c0 = c00 * (1 - ty) + c10 * ty;
    const c1 = c01 * (1 - ty) + c11 * ty;
    return c0 * (1 - tz) + c1 * tz;
  }

  /** Gradient gęstości (rośnie ku bryle); normalna zewnętrzna = −gradient. */
  gradient(x: number, y: number, z: number): [number, number, number] {
    const h = this.cell * 0.5;
    return [
      this.sample(x + h, y, z) - this.sample(x - h, y, z),
      this.sample(x, y + h, z) - this.sample(x, y - h, z),
      this.sample(x, y, z + h) - this.sample(x, y, z - h),
    ];
  }

  /** Kierunek słojów najbliższego punktu siatki. */
  grainAt(x: number, y: number, z: number): Grain {
    const c = this.cell;
    const i = Math.round(x / c);
    const j = Math.round(y / c);
    const k = Math.round(z / c);
    return (this.inRange(i, j, k) ? this.grain.get(this.idx(i, j, k)) : 0) as Grain;
  }

  /** Materiał najbliższego punktu siatki (0 gdy pusto). */
  materialAt(x: number, y: number, z: number): number {
    const c = this.cell;
    return this.getMaterial(Math.round(x / c), Math.round(y / c), Math.round(z / c));
  }

  /**
   * Wygryza kulę. Gęstość spada liniowo na szerokości jednej komórki wokół
   * promienia, więc powierzchnia krateru leży dokładnie w r (dokładność poniżej komórki).
   */
  carveSphere(cx: number, cy: number, cz: number, r: number, opts: CarveOptions = {}): Bounds | null {
    const c = this.cell;
    const { gate, stretch, jitter } = opts;
    const jit = jitter ? jitter.amp * (jitter.scale ?? r) : 0; // największe przesunięcie powierzchni (m)
    const ext = r * (stretch ? Math.max(1, 1 / stretch.s) : 1) + jit;
    let x0 = cx - ext, y0 = cy - ext, z0 = cz - ext, x1 = cx + ext, y1 = cy + ext, z1 = cz + ext;
    if (gate && opts.reach !== undefined) {
      x0 = Math.max(x0, gate.px - opts.reach); x1 = Math.min(x1, gate.px + opts.reach);
      y0 = Math.max(y0, gate.py - opts.reach); y1 = Math.min(y1, gate.py + opts.reach);
      z0 = Math.max(z0, gate.pz - opts.reach); z1 = Math.min(z1, gate.pz + opts.reach);
    }
    return this.carve(x0, y0, z0, x1, y1, z1, r, (x, y, z) => {
      // Poza półprzestrzenią nic nie wycinamy (dystans nieskończony => gęstość bez zmian).
      if (gate && (x - gate.px) * gate.nx + (y - gate.py) * gate.ny + (z - gate.pz) * gate.nz < -0.5 * c)
        return Infinity;
      let dx = x - cx;
      let dy = y - cy;
      let dz = z - cz;
      if (stretch) {
        const k = (stretch.s - 1) * (dx * stretch.ux + dy * stretch.uy + dz * stretch.uz);
        dx += k * stretch.ux;
        dy += k * stretch.uy;
        dz += k * stretch.uz;
      }
      let d = Math.hypot(dx, dy, dz);
      if (jitter) d -= jit * (2 * valueNoise3(x * jitter.freq + jitter.seed, y * jitter.freq, z * jitter.freq) - 1);
      return d;
    });
  }

  /** Wygryza kapsułę (walec z półkulistymi końcami) od punktu a do b o promieniu r. */
  carveCapsule(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): Bounds | null {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    return this.carve(
      Math.min(ax, bx) - r,
      Math.min(ay, by) - r,
      Math.min(az, bz) - r,
      Math.max(ax, bx) + r,
      Math.max(ay, by) + r,
      Math.max(az, bz) + r,
      r,
      (x, y, z) => {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2));
        return Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t));
      },
    );
  }

  /**
   * Wygryza tunel (walec) od a do b o promieniu r. Końce są płaskie, chyba że włączono
   * półkulę (`capStart` / `capEnd`). Płaskie końce pozwalają łączyć tunele kolejnych warstw ściany
   * bez kulistych „gryzów” na każdej granicy.
   */
  carveTube(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    r: number,
    capStart = false,
    capEnd = false,
  ): Bounds | null {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    return this.carve(
      Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.min(az, bz) - r,
      Math.max(ax, bx) + r, Math.max(ay, by) + r, Math.max(az, bz) + r,
      r,
      (x, y, z) => {
        const t = ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2;
        if (t < 0) return capStart ? Math.hypot(x - ax, y - ay, z - az) : Infinity;
        if (t > 1) return capEnd ? Math.hypot(x - bx, y - by, z - bz) : Infinity;
        return Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t));
      },
    );
  }

  /**
   * Plastyczne odkształcenie: przesuwa materiał w kuli o promieniu R wokół (cx,cy,cz) o wektor
   * (ux,uy,uz) z gładkim zanikiem ku brzegowi (w = (1 − (d/R)²)²). Pole jest próbkowane wstecz
   * (nowa gęstość w x = stara w x − u(x)), więc kształt, krawędzie i narożniki płyty naprawdę się
   * wyginają, a nie tylko są wgniatane. Materiał i słoje przenoszą się razem z gęstością.
   */
  warp(cx: number, cy: number, cz: number, R: number, ux: number, uy: number, uz: number): Bounds | null {
    const c = this.cell;
    const ext = R + Math.hypot(ux, uy, uz);
    const i0 = Math.max(0, Math.floor((cx - ext) / c) - 1);
    const j0 = Math.max(0, Math.floor((cy - ext) / c) - 1);
    const k0 = Math.max(0, Math.floor((cz - ext) / c) - 1);
    const i1 = Math.min(this.nx - 1, Math.ceil((cx + ext) / c) + 1);
    const j1 = Math.min(this.ny - 1, Math.ceil((cy + ext) / c) + 1);
    const k1 = Math.min(this.nz - 1, Math.ceil((cz + ext) / c) + 1);
    if (i0 > i1 || j0 > j1 || k0 > k1) return null;
    const ni = i1 - i0 + 1;
    const nj = j1 - j0 + 1;
    const nk = k1 - k0 + 1;
    const nd = new Float32Array(ni * nj * nk);
    const nm = new Uint8Array(ni * nj * nk);
    const ng = new Uint8Array(ni * nj * nk);
    let changed = false;
    // Najpierw liczymy wszystko ze starego pola, dopiero potem zapisujemy.
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = i * c;
          const y = j * c;
          const z = k * c;
          const o = i - i0 + ni * (j - j0 + nj * (k - k0));
          const n = this.idx(i, j, k);
          const t = Math.hypot(x - cx, y - cy, z - cz) / R;
          if (t >= 1) {
            nd[o] = this.dAt(n);
            nm[o] = this.material[n]!;
            ng[o] = this.grain.get(n);
            continue;
          }
          const w = (1 - t * t) ** 2;
          const sx = x - ux * w;
          const sy = y - uy * w;
          const sz = z - uz * w;
          // Warstwa cieńsza niż 2 węzły (w kierunku przesunięcia) nie ma jak przesunąć się o ułamek komórki: ponowne próbkowanie trójliniowe rozlałoby jej gęstość
          // na dwa węzły poniżej ISO (dziura). Taka warstwa przesuwa się o całkowitą liczbę komórek (kopia węzła ze źródła), a grubsze bryły gładko, jak dotąd.
          const ax = Math.abs(ux) >= Math.abs(uy) && Math.abs(ux) >= Math.abs(uz) ? 0 : Math.abs(uy) >= Math.abs(uz) ? 1 : 2;
          const ri = Math.round(sx / c), rj = Math.round(sy / c), rk = Math.round(sz / c);
          let run = 1;
          for (const dir of [-1, 1]) for (let q = 1; q <= 3; q++) {
            const gi = ri + (ax === 0 ? dir * q : 0), gj = rj + (ax === 1 ? dir * q : 0), gk = rk + (ax === 2 ? dir * q : 0);
            if (this.get(gi, gj, gk) < ISO) break;
            run++;
          }
          if (this.get(ri, rj, rk) >= ISO && run <= 2) {
            const qi = i - Math.round((ux * w) / c), qj = j - Math.round((uy * w) / c), qk = k - Math.round((uz * w) / c);
            const inside = this.inRange(qi, qj, qk);
            nd[o] = inside ? this.dAt(this.idx(qi, qj, qk)) : 0;
            nm[o] = inside ? this.material[this.idx(qi, qj, qk)]! : this.material[n]!;
            ng[o] = inside ? this.grain.get(this.idx(qi, qj, qk)) : this.grain.get(n);
            if (nd[o]! < ISO && nd[o] !== 0) nm[o] = this.material[n]!;
            if (Math.abs(nd[o]! - this.dAt(n)) > 1e-4) changed = true;
            continue;
          }
          const v = this.sample(sx, sy, sz);
          nd[o] = v;
          nm[o] = this.material[n]!;
          ng[o] = this.grain.get(n);
          if (v >= ISO) {
            // Materiał z najbliższego węzła; gdy ten jest pusty (interpolacja przy krawędzi), z najgęstszego z 8 węzłów wokół
            // próbki. Punkt pełny bez materiału (indeks 0) łamał każdy kod, który tłumaczy indeks na nazwę (np. kruszenie).
            let m = this.materialAt(sx, sy, sz);
            let gr: Grain = m !== 0 ? this.grainAt(sx, sy, sz) : 0;
            if (m === 0) {
              const bi = Math.floor(sx / c), bj = Math.floor(sy / c), bk = Math.floor(sz / c);
              let best = -1;
              for (let dk = 0; dk <= 1; dk++)
                for (let dj = 0; dj <= 1; dj++)
                  for (let di = 0; di <= 1; di++) {
                    const mm = this.getMaterial(bi + di, bj + dj, bk + dk);
                    const dd = this.get(bi + di, bj + dj, bk + dk);
                    if (mm !== 0 && dd > best) {
                      best = dd;
                      m = mm;
                      gr = this.inRange(bi + di, bj + dj, bk + dk) ? (this.grain.get(this.idx(bi + di, bj + dj, bk + dk)) as Grain) : 0;
                    }
                  }
            }
            if (m !== 0) {
              nm[o] = m;
              ng[o] = gr;
            } else if (nm[o] === 0) nd[o] = 0; // nie ma skąd wziąć materiału: punkt zostaje pusty
          }
          if (Math.abs(nd[o]! - this.dAt(n)) > 1e-4) changed = true;
        }
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const o = i - i0 + ni * (j - j0 + nj * (k - k0));
          const n = this.idx(i, j, k);
          this.setD(n, nd[o]!);
          this.material[n] = nm[o]!;
          this.grain.set(n, ng[o]!);
        }
    return changed ? { i0, j0, k0, i1, j1, k1 } : null;
  }

  /**
   * Dodaje materiał w kuli (wybrzuszenie), ale tylko po "tamtej" stronie płaszczyzny
   * (punkt p, normalna n): punkty z (x−p)·n < −0,5 komórki są pomijane. Dzięki temu
   * kula zakotwiczona we wnętrzu ściany nie wyrasta po jej przedniej stronie.
   * Nowy materiał dostaje id `materialIdx` tylko w punktach, które wcześniej były puste.
   */
  addSphereBeyond(
    cx: number, cy: number, cz: number, r: number,
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    materialIdx: number,
  ): Bounds | null {
    const c = this.cell;
    const pad = 1;
    const i0 = Math.max(0, Math.floor((cx - r) / c) - pad);
    const j0 = Math.max(0, Math.floor((cy - r) / c) - pad);
    const k0 = Math.max(0, Math.floor((cz - r) / c) - pad);
    const i1 = Math.min(this.nx - 1, Math.ceil((cx + r) / c) + pad);
    const j1 = Math.min(this.ny - 1, Math.ceil((cy + r) / c) + pad);
    const k1 = Math.min(this.nz - 1, Math.ceil((cz + r) / c) + pad);
    if (i0 > i1 || j0 > j1 || k0 > k1) return null;
    let changed = false;
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = i * c;
          const y = j * c;
          const z = k * c;
          if ((x - px) * nx + (y - py) * ny + (z - pz) * nz < -c * 0.5) continue;
          const v = toD(Math.min(1, ISO + (r - Math.hypot(x - cx, y - cy, z - cz)) / c));
          const n = this.idx(i, j, k);
          const old = this.dens[n]!;
          if (v > old) {
            this.dens[n] = v;
            if (old < ISO_D) this.material[n] = materialIdx;
            changed = true;
          }
        }
    return changed ? { i0, j0, k0, i1, j1, k1 } : null;
  }

  /**
   * Pęknięcie bez ubytku materiału: węzły w odległości `r` od odcinka tracą spójność (gęstość tuż poniżej ISO), ale masa
   * zostaje, a powierzchnia sąsiednich węzłów dochodzi do samej szczeliny (szczelina ma ułamek komórki, nie komórkę
   * jak po wycięciu). Kawałki po obu stronach nie są połączone (spójność liczymy po węzłach ≥ ISO).
   */
  fractureTube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, cohesive = false, onlyMaterial = 0): Bounds | null {
    const c = this.cell;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r) / c)), i1 = Math.min(this.nx - 1, Math.ceil((Math.max(ax, bx) + r) / c));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - r) / c)), j1 = Math.min(this.ny - 1, Math.ceil((Math.max(ay, by) + r) / c));
    const k0 = Math.max(0, Math.floor((Math.min(az, bz) - r) / c)), k1 = Math.min(this.nz - 1, Math.ceil((Math.max(az, bz) + r) / c));
    const cracked = toD(ISO - 0.04);
    // Obwiednia zmienionych węzłów (nie całej rury): pęknięcie promieniste szyby hartowanej ma długość z energii (1500 J: ok. 12 m), ale pęka
    // tylko tafla (`onlyMaterial`). Obwiednia rury szła do kruszenia, odrywania, analizy przeciążeń i przebudowy siatki: pas 14,6 m × cała
    // wysokość świata, ponad 1 s w jednej klatce (poligon, 5,56 w szybę hartowaną, logs/ 2026-12-25 01:22).
    let ci0 = Infinity, cj0 = Infinity, ck0 = Infinity, ci1 = -Infinity, cj1 = -Infinity, ck1 = -Infinity;
    let changed = false;
    const e = r + 1e-6, flatY = Math.abs(dy) < 1e-9, flatZ = Math.abs(dz) < 1e-9;
    for (let k = k0; k <= k1; k++) {
      // Warstwa k: część osi najwyżej `r` od niej, a z niej zakres rzędów j. Pęknięcie szyby hartowanej ma długość z energii (kilkanaście metrów),
      // więc przegląd wszystkich rzędów obwiedni (ok. 100 tys. na pęknięcie) trwał 7–14 ms na trafienie, a fala z 8 szybami 208 ms w jednej klatce.
      let s0 = 0, s1 = 1;
      if (flatZ) { if (Math.abs(k * c - az) > e) continue; }
      else {
        const u = (k * c - e - az) / dz, v = (k * c + e - az) / dz;
        s0 = Math.max(0, Math.min(u, v)); s1 = Math.min(1, Math.max(u, v));
        if (s0 > s1) continue;
      }
      const ya = ay + dy * s0, yb = ay + dy * s1, ja = Math.max(j0, Math.floor((Math.min(ya, yb) - e) / c)), jb = Math.min(j1, Math.ceil((Math.max(ya, yb) + e) / c));
      for (let j = ja; j <= jb; j++) {
        // Tylko odcinek rzędu przy osi rury: t, dla których oś jest najwyżej `r` od rzędu w y i w z. Przegląd całej obwiedni ukośnego pęknięcia
        // o długości kilku metrów (pochyła szyba samochodu) to miliony węzłów, 250–490 ms na jeden pocisk (logs/ 2026-12-25 23:38).
        let t0 = s0, t1 = s1;
        if (flatY) { if (Math.abs(j * c - ay) > e) continue; }
        else {
          const u = (j * c - e - ay) / dy, v = (j * c + e - ay) / dy;
          t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
        }
        if (t0 > t1) continue;
        const xa = ax + dx * t0, xb = ax + dx * t1, ia = Math.max(i0, Math.floor((Math.min(xa, xb) - r) / c)), ib = Math.min(i1, Math.ceil((Math.max(xa, xb) + r) / c));
        for (let i = ia; i <= ib; i++) {
          const n = this.idx(i, j, k);
          if (this.dens[n]! < (cohesive ? ISO_D : cracked)) continue;
          if (onlyMaterial > 0 && this.material[n] !== onlyMaterial) continue; // pęknięcie nie przechodzi do ramy ani sąsiedniej tafli
          const x = i * c, y = j * c, z = k * c;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len2));
          if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t)) > r) continue;
          if (!cohesive) this.dens[n] = cracked;
          if (!this.damage) this.damage = new DamageStore(this.dens.length);
          this.damage.set(n, 255);
          changed = true;
          if (i < ci0) ci0 = i; if (i > ci1) ci1 = i;
          if (j < cj0) cj0 = j; if (j > cj1) cj1 = j;
          if (k < ck0) ck0 = k; if (k > ck1) ck1 = k;
        }
      }
    }
    return changed ? { i0: ci0 - 1, j0: cj0 - 1, k0: ck0 - 1, i1: ci1 + 1, j1: cj1 + 1, k1: ck1 + 1 } : null;
  }

  private carve(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r: number,
    dist: (x: number, y: number, z: number) => number,
  ): Bounds | null {
    const c = this.cell;
    const pad = 1;
    const i0 = Math.max(0, Math.floor(x0 / c) - pad);
    const j0 = Math.max(0, Math.floor(y0 / c) - pad);
    const k0 = Math.max(0, Math.floor(z0 / c) - pad);
    const i1 = Math.min(this.nx - 1, Math.ceil(x1 / c) + pad);
    const j1 = Math.min(this.ny - 1, Math.ceil(y1 / c) + pad);
    const k1 = Math.min(this.nz - 1, Math.ceil(z1 / c) + pad);
    if (i0 > i1 || j0 > j1 || k0 > k1) return null;
    let changed = false;
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const n = this.idx(i, j, k);
          const old = this.dens[n]!;
          if (old === 0) continue;
          const d = dist(i * c, j * c, k * c);
          const v = toD(Math.min(1, ISO + (d - r) / c));
          if (v < old) {
            this.dens[n] = v;
            changed = true;
          }
        }
    return changed ? { i0, j0, k0, i1, j1, k1 } : null;
  }
}
