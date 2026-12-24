// Animacja szkieletowa zombie: próbkowanie klipów (mocap po przeniesieniu na nasz szkielet), mieszanie póz, kinematyka prosta,
// odwrotna kinematyka ręki (dwie kości). Czyste: bez DOM i Three.js, liczby w płaskich tablicach, bez alokacji w klatce.
// Umowa: w pozie spoczynkowej wszystkie kości mają obrót zerowy (układ postaci: x w prawo, y w górę, przód w −z), więc obrót kości
// w świecie przenosi wierzchołek z pozy spoczynkowej wprost: p' = R·(p − staw) + staw'. Dane: tools/zombie/build_anims.py.

export interface Rig { bones: readonly string[]; parents: readonly number[] }

export interface ClipMeta { name: string; frames: number; loop: boolean; offset: number; dist: number[]; steps: number[]; lie?: number }
export interface AnimMeta { fps: number; bones: string[]; clips: ClipMeta[] }

export interface Clip {
  name: string; frames: number; loop: boolean; fps: number;
  /** Długość (s), średnia prędkość ruchu (m/s) i wyprzedzenie drogi względem ruchu jednostajnego (m, na klatkę). */
  duration: number; speed: number; lag: Float32Array;
  /** Klatki postawienia stopy (dźwięk). */
  steps: number[];
  /** Kierunek głowy w pierwszej klatce klipu wstawania (rad, jak heading). */
  lie: number;
  /** Indeksy kości szkieletu dla kolejnych kości klipu. */
  bones: Int16Array;
  q: Int16Array; hips: Int16Array;
}

/** Klipy z `anims.json` i `anims.bin`. */
export function parseClips(meta: AnimMeta, bin: ArrayBuffer, rig: Rig): Map<string, Clip> {
  const ix = Int16Array.from(meta.bones, (b) => rig.bones.indexOf(b));
  const out = new Map<string, Clip>();
  for (const c of meta.clips) {
    const nq = c.frames * meta.bones.length * 4, total = c.dist.length ? c.dist[c.dist.length - 1]! : 0;
    const lag = new Float32Array(c.frames);
    if (total > 0) for (let f = 0; f < c.frames; f++) lag[f] = c.dist[f]! - (total * f) / c.frames;
    out.set(c.name, {
      name: c.name, frames: c.frames, loop: c.loop, fps: meta.fps, duration: c.frames / meta.fps, speed: (total / c.frames) * meta.fps, lag,
      steps: c.steps, lie: c.lie ?? 0, bones: ix, q: new Int16Array(bin, c.offset, nq), hips: new Int16Array(bin, c.offset + nq * 2, c.frames * 4),
    });
  }
  return out;
}

/** Poza: obroty lokalne (względem rodzica) i położenie bioder w układzie postaci (m, przed skalą). */
export interface Pose { q: Float32Array; hips: Float32Array }
export function createPose(n: number): Pose {
  const q = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) q[i * 4 + 3] = 1;
  return { q, hips: new Float32Array(3) };
}
export function copyPose(from: Pose, to: Pose): void { to.q.set(from.q); to.hips.set(from.hips); }

/** Poza klipu w czasie `t` (s), z interpolacją między klatkami; pętla zawija, klip jednorazowy zatrzymuje się na końcu. */
export function sampleClip(c: Clip, t: number, out: Pose): void {
  let f = t * c.fps;
  if (c.loop) f = ((f % c.frames) + c.frames) % c.frames; else f = Math.min(c.frames - 1, Math.max(0, f));
  const a = Math.floor(f), b = c.loop ? (a + 1) % c.frames : Math.min(c.frames - 1, a + 1), w = f - a;
  const nb = c.bones.length;
  for (let k = 0; k < nb; k++) {
    const i = (a * nb + k) * 4, j = (b * nb + k) * 4, o = c.bones[k]! * 4;
    let s = 0;
    for (let m = 0; m < 4; m++) s += c.q[i + m]! * c.q[j + m]!;
    const wb = s < 0 ? -w : w;
    for (let m = 0; m < 4; m++) out.q[o + m] = c.q[i + m]! * (1 - w) + c.q[j + m]! * wb;
    normalizeQ(out.q, o);
  }
  for (let m = 0; m < 3; m++) out.hips[m] = (c.hips[a * 4 + m]! * (1 - w) + c.hips[b * 4 + m]! * w) / 8192;
}

/**
 * Wyprzedzenie drogi klipu w chwili `t` względem ruchu ze stałą prędkością (m): logika przesuwa postać jednostajnie, a chód z mocapu
 * przyspiesza i zwalnia w obrębie kroku; o tyle przesuwamy obraz do przodu i stopy się nie ślizgają.
 */
export function clipLag(c: Clip, t: number): number {
  const f = (((t * c.fps) % c.frames) + c.frames) % c.frames, a = Math.floor(f), b = (a + 1) % c.frames;
  return c.lag[a]! + (c.lag[b]! - c.lag[a]!) * (f - a);
}

/** Czy między chwilami t0 < t1 klip minął postawienie stopy. */
export function clipStepped(c: Clip, t0: number, t1: number): boolean {
  const a = t0 * c.fps, b = t1 * c.fps;
  for (const s of c.steps) { const k = Math.ceil((a - s) / c.frames); if (s + k * c.frames < b) return true; }
  return false;
}

/** out = mieszanka out i `b` z wagą w (0 = bez zmian); `mask` = wagi kości. */
export function blendPose(out: Pose, b: Pose, w: number, mask?: Float32Array): void {
  const n = out.q.length / 4;
  for (let i = 0; i < n; i++) {
    const u = mask ? w * mask[i]! : w;
    if (u <= 0) continue;
    const o = i * 4;
    let s = 0;
    for (let m = 0; m < 4; m++) s += out.q[o + m]! * b.q[o + m]!;
    const ub = s < 0 ? -u : u;
    for (let m = 0; m < 4; m++) out.q[o + m] = out.q[o + m]! * (1 - u) + b.q[o + m]! * ub;
    normalizeQ(out.q, o);
  }
  const wh = mask ? w * mask[0]! : w;
  for (let m = 0; m < 3; m++) out.hips[m] = out.hips[m]! + (b.hips[m]! - out.hips[m]!) * wh;
}

/** Pary kości lewa–prawa (…L / …R); kość środkowa jest parą sama ze sobą. */
export function mirrorMap(rig: Rig): Int16Array {
  return Int16Array.from(rig.bones, (b, i) => { const m = b.endsWith("L") ? `${b.slice(0, -1)}R` : b.endsWith("R") ? `${b.slice(0, -1)}L` : b, k = rig.bones.indexOf(m); return k < 0 ? i : k; });
}
/** Lustrzane odbicie pozy względem płaszczyzny x = 0 (utykanie na drugą nogę, druga wersja każdego chodu). */
export function mirrorPose(p: Pose, map: Int16Array): void {
  const q = p.q;
  for (let i = 0; i < map.length; i++) {
    const k = map[i]!;
    if (k < i) continue;
    const a = i * 4, b = k * 4;
    for (let m = 0; m < 4; m++) { const s = m === 1 || m === 2 ? -1 : 1, t = q[a + m]! * s; q[a + m] = q[b + m]! * s; q[b + m] = t; }
  }
  p.hips[0] = -p.hips[0]!;
}

function normalizeQ(q: Float32Array, o: number): void {
  const l = 1 / (Math.hypot(q[o]!, q[o + 1]!, q[o + 2]!, q[o + 3]!) || 1);
  q[o] = q[o]! * l; q[o + 1] = q[o + 1]! * l; q[o + 2] = q[o + 2]! * l; q[o + 3] = q[o + 3]! * l;
}

export type Arr = Float32Array | Float64Array | number[];

/** c = a ⊗ b (kwaterniony x, y, z, w; przesunięcia w tablicach). */
export function mulQ(a: Arr, ao: number, b: Arr, bo: number, c: Arr, co: number): void {
  const ax = a[ao]!, ay = a[ao + 1]!, az = a[ao + 2]!, aw = a[ao + 3]!, bx = b[bo]!, by = b[bo + 1]!, bz = b[bo + 2]!, bw = b[bo + 3]!;
  c[co] = aw * bx + ax * bw + ay * bz - az * by;
  c[co + 1] = aw * by - ax * bz + ay * bw + az * bx;
  c[co + 2] = aw * bz + ax * by - ay * bx + az * bw;
  c[co + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** Obrót wektora (x, y, z) kwaternionem z tablicy; wynik w `out`. */
export function rotQ(q: Arr, o: number, x: number, y: number, z: number, out: Arr, oo = 0): void {
  const qx = q[o]!, qy = q[o + 1]!, qz = q[o + 2]!, qw = q[o + 3]!;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[oo] = x + qw * tx + qy * tz - qz * ty;
  out[oo + 1] = y + qw * ty + qz * tx - qx * tz;
  out[oo + 2] = z + qw * tz + qx * ty - qy * tx;
}

/** Kwaternion obrotu o wektor obrotu (oś · kąt). */
export function expQ(x: number, y: number, z: number, out: Arr, o = 0): void {
  const a = Math.hypot(x, y, z), k = a > 1e-6 ? Math.sin(a / 2) / a : 0.5;
  out[o] = x * k; out[o + 1] = y * k; out[o + 2] = z * k; out[o + 3] = Math.cos(a / 2);
}

/** Najkrótszy obrót przenoszący kierunek a na b (oba jednostkowe). */
export function arcQ(ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: Arr, o = 0): void {
  const d = ax * bx + ay * by + az * bz;
  let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, w = 1 + d;
  if (w < 1e-6) { // przeciwne: dowolna oś prostopadła
    if (Math.abs(ax) < 0.9) { x = 0; y = -az; z = ay; } else { x = az; y = 0; z = -ax; }
    w = 0;
  }
  const l = 1 / Math.hypot(x, y, z, w);
  out[o] = x * l; out[o + 1] = y * l; out[o + 2] = z * l; out[o + 3] = w * l;
}

/** Stan kości w świecie: obroty (kwaterniony) i położenia stawów. */
export interface World { r: Float32Array; p: Float32Array }
export function createWorld(n: number): World { return { r: new Float32Array(n * 4), p: new Float32Array(n * 3) }; }

const tv = [0, 0, 0], tq = [0, 0, 0, 1];

/**
 * Kinematyka prosta: poza → kości w świecie. `joints` = stawy w pozie spoczynkowej (m), korzeń (x, y, z) z obrotem `heading` wokół y
 * i skalą `s`. `from` = pierwsza kość do przeliczenia (kości są uporządkowane od rodziców).
 */
export function solveFk(rig: Rig, joints: Float32Array, pose: Pose, x: number, y: number, z: number, heading: number, s: number, out: World): void {
  tq[0] = 0; tq[1] = Math.sin(heading / 2); tq[2] = 0; tq[3] = Math.cos(heading / 2);
  mulQ(tq, 0, pose.q, 0, out.r, 0);
  rotQ(tq, 0, pose.hips[0]! * s, pose.hips[1]! * s, pose.hips[2]! * s, tv);
  out.p[0] = x + tv[0]!; out.p[1] = y + tv[1]!; out.p[2] = z + tv[2]!;
  for (let i = 1; i < rig.parents.length; i++) fkBone(rig, joints, pose, i, s, out);
}

function fkBone(rig: Rig, joints: Float32Array, pose: Pose, i: number, s: number, out: World): void {
  const p = rig.parents[i]!;
  mulQ(out.r, p * 4, pose.q, i * 4, out.r, i * 4);
  rotQ(out.r, p * 4, (joints[i * 3]! - joints[p * 3]!) * s, (joints[i * 3 + 1]! - joints[p * 3 + 1]!) * s, (joints[i * 3 + 2]! - joints[p * 3 + 2]!) * s, tv);
  out.p[i * 3] = out.p[p * 3]! + tv[0]!; out.p[i * 3 + 1] = out.p[p * 3 + 1]! + tv[1]!; out.p[i * 3 + 2] = out.p[p * 3 + 2]! + tv[2]!;
}

/** Obroty lokalne z obrotów w świecie (np. poza zdjęta z ragdolla); korzeń względem `heading`. */
export function localFromWorld(rig: Rig, w: World, heading: number, out: Pose): void {
  const inv = [0, 0, 0, 1];
  for (let i = 0; i < rig.parents.length; i++) {
    const p = rig.parents[i]!;
    if (p < 0) { inv[0] = 0; inv[1] = -Math.sin(heading / 2); inv[2] = 0; inv[3] = Math.cos(heading / 2); }
    else { inv[0] = -w.r[p * 4]!; inv[1] = -w.r[p * 4 + 1]!; inv[2] = -w.r[p * 4 + 2]!; inv[3] = w.r[p * 4 + 3]!; }
    mulQ(inv, 0, w.r, i * 4, out.q, i * 4);
    normalizeQ(out.q, i * 4);
  }
}

/** Obrót dodany kości i wszystkim jej potomkom w świecie (wektor obrotu w osiach świata), z przeliczeniem położeń. */
export function addWorldRotation(rig: Rig, joints: Float32Array, s: number, w: World, bone: number, rx: number, ry: number, rz: number): void {
  if (Math.abs(rx) + Math.abs(ry) + Math.abs(rz) < 1e-5) return;
  const d = [0, 0, 0, 1];
  expQ(rx, ry, rz, d);
  mark.fill(0); mark[bone] = 1;
  for (let i = bone; i < rig.parents.length; i++) {
    const p = rig.parents[i]!;
    if (i !== bone && !(p >= 0 && mark[p])) continue;
    mark[i] = 1;
    mulQ(d, 0, w.r, i * 4, w.r, i * 4);
    if (i !== bone) place(rig, joints, s, w, i);
  }
}
const mark = new Uint8Array(64);
function place(rig: Rig, joints: Float32Array, s: number, w: World, i: number): void {
  const p = rig.parents[i]!;
  rotQ(w.r, p * 4, (joints[i * 3]! - joints[p * 3]!) * s, (joints[i * 3 + 1]! - joints[p * 3 + 1]!) * s, (joints[i * 3 + 2]! - joints[p * 3 + 2]!) * s, tv);
  w.p[i * 3] = w.p[p * 3]! + tv[0]!; w.p[i * 3 + 1] = w.p[p * 3 + 1]! + tv[1]!; w.p[i * 3 + 2] = w.p[p * 3 + 2]! + tv[2]!;
}

/** Ustawia obrót kości w świecie (mieszany z bieżącym wagą k) i pociąga za nią potomków. */
function steerBone(rig: Rig, joints: Float32Array, s: number, w: World, bone: number, dx: number, dy: number, dz: number, child: number, k: number): void {
  let cx = w.p[child * 3]! - w.p[bone * 3]!, cy = w.p[child * 3 + 1]! - w.p[bone * 3 + 1]!, cz = w.p[child * 3 + 2]! - w.p[bone * 3 + 2]!;
  const cl = 1 / (Math.hypot(cx, cy, cz) || 1), dl = 1 / (Math.hypot(dx, dy, dz) || 1);
  cx *= cl; cy *= cl; cz *= cl; dx *= dl; dy *= dl; dz *= dl;
  let ax = cy * dz - cz * dy, ay = cz * dx - cx * dz, az = cx * dy - cy * dx;
  const sn = Math.hypot(ax, ay, az), an = Math.atan2(sn, cx * dx + cy * dy + cz * dz) * k;
  if (sn < 1e-6) return;
  ax *= an / sn; ay *= an / sn; az *= an / sn;
  addWorldRotation(rig, joints, s, w, bone, ax, ay, az);
}

/**
 * Ręka do celu (dwie kości, łokieć w stronę `pole`): cel poza zasięgiem = ręka wyprostowana w jego kierunku. `k` = waga 0–1
 * względem pozy z animacji.
 */
export function reachIk(rig: Rig, joints: Float32Array, s: number, w: World, up: number, mid: number, end: number, t: readonly [number, number, number], pole: readonly [number, number, number], k: number): void {
  if (k <= 0.001) return;
  const ax = w.p[up * 3]!, ay = w.p[up * 3 + 1]!, az = w.p[up * 3 + 2]!;
  const L1 = dist(w.p, up, mid), L2 = dist(w.p, mid, end);
  let dx = t[0] - ax, dy = t[1] - ay, dz = t[2] - az;
  const D = Math.hypot(dx, dy, dz) || 1e-6, r = Math.min(D, (L1 + L2) * 0.985), rr = Math.max(r, Math.abs(L1 - L2) + 0.02);
  dx /= D; dy /= D; dz /= D;
  const ca = Math.max(-1, Math.min(1, (L1 * L1 + rr * rr - L2 * L2) / (2 * L1 * rr))), sa = Math.sqrt(1 - ca * ca);
  const pd = pole[0] * dx + pole[1] * dy + pole[2] * dz;
  let px = pole[0] - pd * dx, py = pole[1] - pd * dy, pz = pole[2] - pd * dz;
  const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl;
  steerBone(rig, joints, s, w, up, dx * ca + px * sa, dy * ca + py * sa, dz * ca + pz * sa, mid, k);
  const ex = ax + dx * rr, ey = ay + dy * rr, ez = az + dz * rr;
  steerBone(rig, joints, s, w, mid, ex - w.p[mid * 3]!, ey - w.p[mid * 3 + 1]!, ez - w.p[mid * 3 + 2]!, end, k);
}
function dist(p: Float32Array, a: number, b: number): number { return Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!); }
