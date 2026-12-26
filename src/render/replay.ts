/**
 * Zrzut do odtworzenia (replay): stan ciał i wycinek terenu z początku klatki, w której pojawiło się ekstremum ciała, zapisywany do `logs/`
 * (`crash-*-replay.json`) i wczytywany przez `tools/replay.ts`, który powtarza tę klatkę bez gry. Pola są kodowane gzip + base64
 * (CompressionStream: przeglądarka i Node ≥ 18), więc odtworzenie jest dokładne co do bitu.
 */
import { D_ONE, toD } from "../world/field";
import { DamageStore, DensityField } from "../world/field";

/** Pole (całe albo wycinek) w zrzucie. */
export interface FieldDump {
  nx: number; ny: number; nz: number; cell: number;
  /** Float32 gęstości, bajty materiału, słojów i uszkodzeń (gzip + base64); `damage` null = brak uszkodzeń. */
  density: string; material: string; grain: string; damage: string | null;
}

/** Stan ciała z początku klatki (wszystko, co zmienia wynik kroku). */
export interface BodyState {
  id: number;
  pos: number[]; q: number[]; v: number[]; w: number[];
  asleep: boolean; calm: number; calmPos: number[]; calmQ: number[]; rest: number; supported: boolean; lid?: boolean; sleepTick: number; hover: number;
  pressedAt: number | null; lastImpact: number; age: number; lastSpeed: number; carryScale: number | null; persistent: boolean;
  restsOn: number[];
  restOn: { pts: number[]; bodies: Array<{ id: number; x: number; y: number; z: number }> } | null;
  /** Ciało na zawiasie albo linie: zrzut odtwarza je jako swobodne (ostrzeżenie w narzędziu). */
  joint: boolean; tether: boolean; meshPending: boolean;
  /** Zawias z początku klatki (wszystkie liczby; `held` odtwarzane z terenu zrzutu). */
  jointData?: import("./fragments").JointData | null;
  /** Pole ciała zmieniło się w trakcie tej klatki (udar w kroku): zrzut ma pole po zmianie, odtworzenie jest przybliżone. */
  fieldChanged: boolean;
  /** Ciało powstało w trakcie tej klatki (podział, wybuch): stan jest z końca klatki. */
  bornInFrame: boolean;
}

export interface ReplayBody {
  state: BodyState;
  frag: { comLocal: number[]; mass: number; inertia: number[]; materialIdx: number; points: number; samples: string; field: FieldDump };
}

export interface ReplayDump {
  version: 1;
  extreme: { name: string; value: number; bodyId: number };
  frame: { dt: number; clockStart: number; accStart: number; steps: number; /** Częstotliwość kroku fizyki (Hz); brak w zrzutach sprzed regulacji = 240. */ stepHz?: number; /** Podkroki solvera na krok; brak = 1. */ substeps?: number; simS: number; stepBudgetMs: number; slowdown: number; bodiesTotal: number; cheapFar: boolean; viewer: number[] | null };
  /** Ostatnie zmiany prędkości spoza solvera (fala, pocisk, podział, masa) w całym układzie ciał. */
  events: Array<{ clock: number; id: number; what: string }>;
  /** Historia ostatnich kroków ciał z grupy: [zegar, vx, vy, vz, wx, wy, wz, styki, największa głębokość, największy impuls normalny, energia kinetyczna]. */
  history: Record<string, number[][]>;
  /** Styki ciał z grupy w kroku, po którym padło ekstremum (kolumny w `contactColumns`). */
  contactColumns: string[];
  contacts: Record<string, number[][]>;
  bodies: ReplayBody[];
  /** Wycinek terenu: początek w węzłach świata i pole. Położenia ciał są w układzie świata (narzędzie przesuwa je o −początek·cell). */
  terrain: { i0: number; j0: number; k0: number; field: FieldDump };
  warm: number[][];
  /** Dolne ciało pary z poprzedniego kroku (sprzężenie jednostronne): [klucz pary, id dolnego ciała albo −1]. */
  pairLower?: number[][];
  impacts: Array<{ id: number; otherId: number | null; closing: number; due: number; points: number[]; normal: number[] }>;
  impactJobs: number;
  notes?: string[];
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
function toB64(u8: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
export async function packBytes(u8: Uint8Array): Promise<string> { return toB64(await pipe(u8, new CompressionStream("gzip"))); }
export async function unpackBytes(s: string): Promise<Uint8Array> { return pipe(fromB64(s), new DecompressionStream("gzip")); }
export async function packFloats(f: Float32Array): Promise<string> { return packBytes(new Uint8Array(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength))); }
export async function unpackFloats(s: string): Promise<Float32Array> { const u8 = await unpackBytes(s); return new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)); }

/** Surowe tablice wycinka pola [i0,i1) × [j0,j1) × [k0,k1) (kopiowane od razu: pakowanie jest asynchroniczne, a pole może się zmienić). */
export interface RawField { nx: number; ny: number; nz: number; cell: number; dens: Uint16Array; material: Uint8Array; grain: Uint8Array; damage: Uint8Array | null }
export function copyFieldRegion(f: DensityField, i0: number, j0: number, k0: number, i1: number, j1: number, k1: number): RawField {
  const nx = i1 - i0, ny = j1 - j0, nz = k1 - k0, n = nx * ny * nz;
  const dens = new Uint16Array(n), material = new Uint8Array(n), grain = new Uint8Array(n);
  const damage = f.damage ? new Uint8Array(n) : null;
  let anyDamage = false;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const src = f.idx(i0, j0 + j, k0 + k), dst = nx * (j + ny * k);
    dens.set(f.dens.subarray(src, src + nx), dst);
    material.set(f.material.subarray(src, src + nx), dst);
    f.grain.copyTo(src, nx, grain, dst);
    if (damage && f.damage!.copyTo(src, nx, damage, dst)) anyDamage = true;
  }
  return { nx, ny, nz, cell: f.cell, dens, material, grain, damage: anyDamage ? damage : null };
}
const PACK_SLICE = 1 << 20;
export async function packField(r: RawField): Promise<FieldDump> {
  // Przeliczenie milionów węzłów w porcjach poza bieżącą klatką (kopia już jest; `Float32Array.from` z funkcją blokowało wycięcie panelu na 0,5 s).
  const dens = new Float32Array(r.dens.length);
  for (let a = 0; a < dens.length; a += PACK_SLICE) {
    await new Promise((ok) => setTimeout(ok, 0));
    for (let n = a, e = Math.min(dens.length, a + PACK_SLICE); n < e; n++) dens[n] = r.dens[n]! / D_ONE;
  }
  return { nx: r.nx, ny: r.ny, nz: r.nz, cell: r.cell, density: await packFloats(dens), material: await packBytes(r.material), grain: await packBytes(r.grain), damage: r.damage ? await packBytes(r.damage) : null };
}
export async function unpackField(d: FieldDump): Promise<DensityField> {
  const f = new DensityField(d.nx, d.ny, d.nz, d.cell);
  const dn = await unpackFloats(d.density); // zrzut trzyma ułamki (stare zrzuty z logs/ dalej się czytają)
  for (let n = 0; n < dn.length; n++) f.dens[n] = toD(dn[n]!);
  f.material.set(await unpackBytes(d.material));
  const g = await unpackBytes(d.grain);
  for (let n = 0; n < g.length; n++) if (g[n]) f.grain.set(n, g[n]!);
  if (d.damage) {
    const dm = await unpackBytes(d.damage);
    for (let n = 0; n < dm.length; n++) if (dm[n]) { f.damage ??= new DamageStore(f.dens.length); f.damage.set(n, dm[n]!); }
  }
  return f;
}

/**
 * Raport oderwania dużej bryły (`logs/*-detach.json`, `tools/detach-report.ts`): wycinek pola sprzed wycięcia (bryła + margines 16 węzłów w poziomie
 * i od góry, zmniejszany przy dużej bryle; od dołu zawsze do dna świata) i węzły bryły w indeksach wycinka. Kopia wycinka jest synchroniczna (pole zaraz się zmieni), pakowanie w tle.
 * Zwraca null, gdy wycinek przekracza 24 mln węzłów.
 */
export function detachReport(
  f: DensityField, idxs: Int32Array, b0: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }, why: string, massKg: number,
  /** `analysis`: kontekst drogi odrywania (np. okno analizy przeciążeń i zmiany pola w jej trakcie); `include`: obszar dołączany do wycinka (okno). */
  extra?: { analysis?: object; include?: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number } },
): Promise<object> | null {
  // Od dna świata (j = 0): grunt w wycinku jest prawdziwym gruntem, więc „dojście do gruntu” i `findFloating` w narzędziu znaczą to samo co w grze.
  // Okno analizy w wycinku: narzędzie powtarza analizę w tym samym oknie (zalewanie poza wycinkiem jest obcięte, patrz `tools/detach-report.ts`).
  const w = extra?.include;
  const b = w ? { i0: Math.min(b0.i0, w.i0), j0: Math.min(b0.j0, w.j0), k0: Math.min(b0.k0, w.k0), i1: Math.max(b0.i1, w.i1), j1: Math.max(b0.j1, w.j1), k1: Math.max(b0.k1, w.k1) } : b0;
  let M = 16;
  const region = () => ({ i0: Math.max(0, b.i0 - M), j0: 0, k0: Math.max(0, b.k0 - M), i1: Math.min(f.nx, b.i1 + M + 1), j1: Math.min(f.ny, b.j1 + M + 1), k1: Math.min(f.nz, b.k1 + M + 1) });
  const size = (r: ReturnType<typeof region>) => (r.i1 - r.i0) * (r.j1 - r.j0) * (r.k1 - r.k0);
  let r = region();
  while (M > 2 && size(r) > 16e6) { M >>= 1; r = region(); }
  if (size(r) > 24e6) return null;
  const raw = copyFieldRegion(f, r.i0, r.j0, r.k0, r.i1, r.j1, r.k1);
  const rx = r.i1 - r.i0, ry = r.j1 - r.j0, nxy = f.nx * f.ny;
  const local = new Int32Array(idxs.length);
  for (let q = 0; q < idxs.length; q++) {
    const n = idxs[q]!, k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / f.nx), i = rem - j * f.nx;
    local[q] = i - r.i0 + rx * (j - r.j0 + ry * (k - r.k0));
  }
  return (async () => ({
    version: 2, why, massKg, cell: f.cell, bounds: b0, nodes: idxs.length, ...(extra?.analysis ? { analysis: extra.analysis } : {}),
    region: { ...r, margin: M, field: await packField(raw) }, piece: await packBytes(new Uint8Array(local.buffer)),
  }))();
}
