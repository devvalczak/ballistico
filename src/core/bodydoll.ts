// Ragdoll z brył sztywnych (kapsuły połączone stawami): całkowanie i więzy metodą XPBD z małymi podkrokami (Müller, Macklin, Chentanez,
// Jeschke, Kim: „Detailed Rigid Body Simulation with Extended Position Based Dynamics”, Computer Graphics Forum 39(8), 2020).
// Stawy: zawiasy (kolano, łokieć) i kuliste (bark, biodro, szyja, pas) z zakresem wychylenia (stożek) i skrętu. Napięcie mięśni: słabnące
// dążenie do pozy z chwili upadku (ciało osuwa się, a nie rozsypuje). Zderzenia z otoczeniem przez wstrzykiwane `collide`, tarcie
// Coulomba, kończyny nie przenikają tułowia. Czyste: bez DOM, Three.js i Math.random. Rysowanie: render/zombies.ts.
//
// Umowa z core/skeletal.ts: w pozie spoczynkowej obroty są zerowe, więc układ bryły = układ kości przesunięty do środka masy.
import type { Collide, RagdollPoint } from "./ragdoll";
import { mulQ, rotQ } from "./skeletal";

export type PartName = "pelvis" | "chest" | "head" | "armUL" | "armLL" | "armUR" | "armLR" | "legUL" | "legLL" | "legUR" | "legLR";
export const PART_NAMES: readonly PartName[] = ["pelvis", "chest", "head", "armUL", "armLL", "armUR", "armLR", "legUL", "legLL", "legUR", "legLR"];

interface Probe { x: number; y: number; z: number; r: number }
export interface PartSpec {
  name: PartName;
  massKg: number;
  /** Koniec bliższy i dalszy w pozie spoczynkowej (m): oś kapsuły, środek masy w połowie. */
  a: RagdollPoint; b: RagdollPoint;
  /** Promień (bezwładność, zderzenia między częściami). */
  radius: number;
  /** Punkty styku z otoczeniem (poza spoczynkowa). */
  probes: Probe[];
}
export interface JointSpec {
  parent: PartName; child: PartName;
  /** Położenie stawu w pozie spoczynkowej. */
  at: RagdollPoint;
  /** Zawias: oś zgięcia i zakres kąta (rad) względem pozy spoczynkowej. */
  hinge?: { axis: RagdollPoint; lo: number; hi: number };
  /** Staw kulisty: środek stożka (kierunek w układzie rodzica), największe wychylenie osi części i skręt (rad). */
  cone?: { center: RagdollPoint; max: number; twist: number };
}

const SUBSTEPS = 4;
const STEP_S = 1 / 120;
const MAX_STEPS = 5;
const MU = 0.75;
/** Uśpienie jak w `ragdoll.ts`: przez ten czas żadna część nie oddaliła się o więcej niż próg. */
const SLEEP_MOVE_M = 0.012;
const SLEEP_AFTER_S = 0.5;
/** Podatność więzu mięśni przy pełnym napięciu (rad/(N·m)). */
const MUSCLE_COMPLIANCE = 0.0015;

interface Joint {
  p: number; c: number;
  /** Ramiona stawu względem środków mas (układ spoczynkowy). */
  rp: number[]; rc: number[];
  hinge: { ax: number[]; lo: number; hi: number } | null;
  cone: { c: number[]; u: number[]; max: number; twist: number } | null;
  /** Obrót względny z chwili upadku (cel napięcia mięśni). */
  tone: number[];
}
interface Contact { b: number; rx: number; ry: number; rz: number; r: number; nx: number; ny: number; nz: number; d: number; lam: number; vn: number }

export class BodyDoll {
  readonly n: number;
  readonly names: PartName[];
  /** Środki mas i obroty (świat). */
  readonly x: Float64Array; readonly q: Float64Array;
  readonly v: Float64Array; readonly w: Float64Array;
  /** Środek masy części w pozie spoczynkowej (m, po skali). */
  readonly rest: Float64Array;
  readonly mass: Float64Array;
  asleep = false;
  /** Największa prędkość uderzenia o otoczenie w ostatnim `step` (m/s): głośność upadku. */
  impactSpeed = 0;
  /** Napięcie mięśni 0–1; gaśnie z czasem połowicznym `toneHalfS`. */
  tone = 1;
  toneHalfS = 0.12;
  private invM: Float64Array; private invPerp: Float64Array; private invAx: Float64Array;
  private axis: Float64Array; private half: Float64Array; private rad: Float64Array;
  private px: Float64Array; private pq: Float64Array;
  private joints: Joint[] = [];
  private probes: { b: number; x: number; y: number; z: number; r: number }[] = [];
  private contacts: Contact[] = [];
  private pairs: [number, number][] = [];
  private acc = 0; private still = 0;
  private anchor: Float64Array;
  private ua: Float64Array; // osie części w świecie

  constructor(parts: readonly PartSpec[], joints: readonly JointSpec[]) {
    const n = (this.n = parts.length);
    this.names = parts.map((p) => p.name);
    this.x = new Float64Array(n * 3); this.q = new Float64Array(n * 4); this.v = new Float64Array(n * 3); this.w = new Float64Array(n * 3);
    this.rest = new Float64Array(n * 3); this.mass = new Float64Array(n);
    this.invM = new Float64Array(n); this.invPerp = new Float64Array(n); this.invAx = new Float64Array(n);
    this.axis = new Float64Array(n * 3); this.half = new Float64Array(n); this.rad = new Float64Array(n); this.ua = new Float64Array(n * 3);
    this.px = new Float64Array(n * 3); this.pq = new Float64Array(n * 4); this.anchor = new Float64Array(n * 3).fill(Infinity);
    parts.forEach((p, i) => {
      const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y, dz = p.b.z - p.a.z, L = Math.hypot(dx, dy, dz) || 1e-3;
      this.axis.set([dx / L, dy / L, dz / L], i * 3);
      this.rest.set([(p.a.x + p.b.x) / 2, (p.a.y + p.b.y) / 2, (p.a.z + p.b.z) / 2], i * 3);
      this.half[i] = L / 2; this.rad[i] = p.radius; this.mass[i] = p.massKg; this.invM[i] = 1 / p.massKg;
      // Walec: I⊥ = m(3r² + L²)/12, I∥ = m r²/2; oś nie mniejsza niż 1/4 poprzecznej (cienkie przedramię inaczej wiruje przy skręcie).
      const len = L + p.radius, perp = (p.massKg * (3 * p.radius ** 2 + len * len)) / 12;
      this.invPerp[i] = 1 / perp; this.invAx[i] = 1 / Math.max(perp * 0.25, (p.massKg * p.radius ** 2) / 2);
      this.q[i * 4 + 3] = 1;
      for (const s of p.probes) this.probes.push({ b: i, x: s.x - this.rest[i * 3]!, y: s.y - this.rest[i * 3 + 1]!, z: s.z - this.rest[i * 3 + 2]!, r: s.r });
    });
    this.x.set(this.rest);
    for (const j of joints) {
      const p = this.index(j.parent), c = this.index(j.child);
      if (p < 0 || c < 0) continue;
      const rel = (b: number) => [j.at.x - this.rest[b * 3]!, j.at.y - this.rest[b * 3 + 1]!, j.at.z - this.rest[b * 3 + 2]!];
      const u = [this.axis[c * 3]!, this.axis[c * 3 + 1]!, this.axis[c * 3 + 2]!];
      this.joints.push({
        p, c, rp: rel(p), rc: rel(c), tone: [0, 0, 0, 1],
        hinge: j.hinge ? { ax: unit(j.hinge.axis), lo: j.hinge.lo, hi: j.hinge.hi } : null,
        cone: j.cone ? { c: unit(j.cone.center), u, max: j.cone.max, twist: j.cone.twist } : null,
      });
    }
    // Pary, które mogą się przeniknąć (kończyny z tułowiem i ze sobą; części połączone stawem pomijamy).
    const linked = new Set(this.joints.map((j) => `${j.p},${j.c}`));
    const want: [PartName, PartName][] = [["legUL", "legUR"], ["legLL", "legLR"], ["legUL", "legLR"], ["legLL", "legUR"]];
    for (const a of ["armLL", "armLR"] as const) for (const b of ["pelvis", "chest", "head", "legUL", "legUR"] as const) want.push([a, b]);
    want.push(["armLL", "armLR"]);
    for (const [a, b] of want) { const i = this.index(a), k = this.index(b); if (i >= 0 && k >= 0 && !linked.has(`${k},${i}`)) this.pairs.push([i, k]); }
  }

  index(name: PartName): number { return this.names.indexOf(name); }

  /** Poza części z obrotu kości (kwaternion w świecie) i położenia dowolnego punktu spoczynkowego `at` w świecie. */
  place(i: number, q: ArrayLike<number>, qo: number, at: RagdollPoint, world: RagdollPoint): void {
    for (let k = 0; k < 4; k++) this.q[i * 4 + k] = q[qo + k]!;
    rotQ(this.q as unknown as Float32Array, i * 4, this.rest[i * 3]! - at.x, this.rest[i * 3 + 1]! - at.y, this.rest[i * 3 + 2]! - at.z, t0);
    this.x[i * 3] = world.x + t0[0]!; this.x[i * 3 + 1] = world.y + t0[1]!; this.x[i * 3 + 2] = world.z + t0[2]!;
    this.wake();
  }

  /** Zapamiętuje bieżące ustawienie stawów jako cel napięcia mięśni. */
  holdPose(tone = 1): void {
    this.tone = tone;
    for (const j of this.joints) relQ(this.q, j.p, j.c, j.tone);
  }

  /** Kapsuła części w świecie: [początek osi, koniec osi, promień] wpisane do `out` od `o` (7 liczb); do zderzeń z innymi ciałami. */
  capsule(i: number, out: Float64Array, o: number): void {
    const k = i * 3, h = this.half[i]!;
    rotQ(this.q as unknown as Float32Array, i * 4, this.axis[k]!, this.axis[k + 1]!, this.axis[k + 2]!, t0);
    for (let a = 0; a < 3; a++) { out[o + a] = this.x[k + a]! - t0[a]! * h; out[o + 3 + a] = this.x[k + a]! + t0[a]! * h; }
    out[o + 6] = this.rad[i]!;
  }

  /** Położenie punktu spoczynkowego części w świecie. */
  worldPoint(i: number, x: number, y: number, z: number): RagdollPoint {
    rotQ(this.q as unknown as Float32Array, i * 4, x - this.rest[i * 3]!, y - this.rest[i * 3 + 1]!, z - this.rest[i * 3 + 2]!, t0);
    return { x: this.x[i * 3]! + t0[0]!, y: this.x[i * 3 + 1]! + t0[1]!, z: this.x[i * 3 + 2]! + t0[2]! };
  }
  center(i: number): RagdollPoint { return { x: this.x[i * 3]!, y: this.x[i * 3 + 1]!, z: this.x[i * 3 + 2]! }; }

  /** Popęd (N·s) w punkcie świata: zmiana prędkości i obrotu części. */
  impulse(i: number, at: RagdollPoint, jx: number, jy: number, jz: number): void {
    const k = i * 3, m = this.invM[i]!;
    this.v[k] = this.v[k]! + jx * m; this.v[k + 1] = this.v[k + 1]! + jy * m; this.v[k + 2] = this.v[k + 2]! + jz * m;
    const rx = at.x - this.x[k]!, ry = at.y - this.x[k + 1]!, rz = at.z - this.x[k + 2]!;
    this.axes();
    this.applyInv(i, ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx, t0);
    this.w[k] = this.w[k]! + t0[0]!; this.w[k + 1] = this.w[k + 1]! + t0[1]!; this.w[k + 2] = this.w[k + 2]! + t0[2]!;
    this.wake();
  }
  wake(): void { this.asleep = false; this.still = 0; this.anchor.fill(Infinity); }

  /** Energia kinetyczna (J), do testów i diagnostyki. */
  kinetic(): number {
    let e = 0;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      e += 0.5 * this.mass[i]! * (this.v[k]! ** 2 + this.v[k + 1]! ** 2 + this.v[k + 2]! ** 2) + (0.5 * (this.w[k]! ** 2 + this.w[k + 1]! ** 2 + this.w[k + 2]! ** 2)) / this.invPerp[i]!;
    }
    return e;
  }
  /** Rozejście stawów (m): największa odległość między zaczepami połączonych części. */
  jointError(): number {
    let e = 0;
    for (const j of this.joints) {
      rotQ(this.q as unknown as Float32Array, j.p * 4, j.rp[0]!, j.rp[1]!, j.rp[2]!, t0); rotQ(this.q as unknown as Float32Array, j.c * 4, j.rc[0]!, j.rc[1]!, j.rc[2]!, t1);
      e = Math.max(e, Math.hypot(this.x[j.p * 3]! + t0[0]! - this.x[j.c * 3]! - t1[0]!, this.x[j.p * 3 + 1]! + t0[1]! - this.x[j.c * 3 + 1]! - t1[1]!, this.x[j.p * 3 + 2]! + t0[2]! - this.x[j.c * 3 + 2]! - t1[2]!));
    }
    return e;
  }
  /** Kąt zawiasu (rad) danej części względem rodzica: 0 = poza spoczynkowa. */
  hingeAngle(child: PartName): number {
    const j = this.joints.find((q) => this.names[q.c] === child && q.hinge);
    if (!j) return 0;
    relQ(this.q, j.p, j.c, tr);
    return 2 * Math.atan2(tr[0]! * j.hinge!.ax[0]! + tr[1]! * j.hinge!.ax[1]! + tr[2]! * j.hinge!.ax[2]!, tr[3]!);
  }

  step(dt: number, collide: Collide): void {
    this.impactSpeed = 0;
    if (this.asleep) return;
    this.acc = Math.min(this.acc + dt, STEP_S * MAX_STEPS);
    while (this.acc >= STEP_S) {
      this.acc -= STEP_S;
      this.tone *= Math.pow(0.5, STEP_S / this.toneHalfS);
      this.detect(collide);
      for (let s = 0; s < SUBSTEPS; s++) this.substep(STEP_S / SUBSTEPS);
      let moved = 0;
      for (let k = 0; k < this.n * 3; k += 3) moved = Math.max(moved, Math.hypot(this.x[k]! - this.anchor[k]!, this.x[k + 1]! - this.anchor[k + 1]!, this.x[k + 2]! - this.anchor[k + 2]!));
      if (moved > SLEEP_MOVE_M) { this.still = 0; this.anchor.set(this.x); }
      else if ((this.still += STEP_S) > SLEEP_AFTER_S) { this.asleep = true; this.v.fill(0); this.w.fill(0); this.acc = 0; return; }
    }
  }

  private axes(): void { for (let i = 0; i < this.n; i++) rotQ(this.q as unknown as Float32Array, i * 4, this.axis[i * 3]!, this.axis[i * 3 + 1]!, this.axis[i * 3 + 2]!, this.ua as unknown as Float32Array, i * 3); }

  /** out = I⁻¹·(x, y, z) w świecie. */
  private applyInv(i: number, x: number, y: number, z: number, out: number[]): void {
    const k = i * 3, ux = this.ua[k]!, uy = this.ua[k + 1]!, uz = this.ua[k + 2]!, p = this.invPerp[i]!, d = (ux * x + uy * y + uz * z) * (this.invAx[i]! - p);
    out[0] = x * p + ux * d; out[1] = y * p + uy * d; out[2] = z * p + uz * d;
  }

  /** Styki z otoczeniem: płaszczyzna w punkcie styku, ważna przez podkroki tego kroku (punkt dalej niż margines nie ma styku). */
  private detect(collide: Collide): void {
    const margin = 0.02;
    let c = 0;
    for (const p of this.probes) {
      rotQ(this.q as unknown as Float32Array, p.b * 4, p.x, p.y, p.z, t0);
      const X = this.x[p.b * 3]! + t0[0]!, Y = this.x[p.b * 3 + 1]! + t0[1]!, Z = this.x[p.b * 3 + 2]! + t0[2]!;
      const h = collide(X, Y, Z, p.r + margin);
      if (!h) continue;
      const k = (this.contacts[c] ??= { b: 0, rx: 0, ry: 0, rz: 0, r: 0, nx: 0, ny: 0, nz: 0, d: 0, lam: 0, vn: 0 });
      c++;
      k.b = p.b; k.rx = p.x; k.ry = p.y; k.rz = p.z; k.r = p.r; k.nx = h.nx; k.ny = h.ny; k.nz = h.nz;
      // Płaszczyzna n·X = d, na której punkt o promieniu r dotyka powierzchni.
      k.d = h.nx * X + h.ny * Y + h.nz * Z + (h.depth - margin);
      const j = p.b * 3;
      k.vn = -((this.v[j]! + this.w[j + 1]! * t0[2]! - this.w[j + 2]! * t0[1]!) * h.nx + (this.v[j + 1]! + this.w[j + 2]! * t0[0]! - this.w[j]! * t0[2]!) * h.ny + (this.v[j + 2]! + this.w[j]! * t0[1]! - this.w[j + 1]! * t0[0]!) * h.nz);
      if (h.depth > margin) this.impactSpeed = Math.max(this.impactSpeed, k.vn);
    }
    this.contacts.length = c;
  }

  private substep(h: number): void {
    const { x, q, v, w, px, pq, n } = this;
    px.set(x); pq.set(q);
    for (let i = 0; i < n; i++) {
      const k = i * 3, o = i * 4;
      v[k + 1] = v[k + 1]! - 9.81 * h;
      x[k] = x[k]! + v[k]! * h; x[k + 1] = x[k + 1]! + v[k + 1]! * h; x[k + 2] = x[k + 2]! + v[k + 2]! * h;
      this.turn(o, w[k]! * h, w[k + 1]! * h, w[k + 2]! * h);
    }
    this.axes();
    for (const j of this.joints) this.solveJoint(j, h);
    for (const [a, b] of this.pairs) this.solvePair(a, b);
    for (const c of this.contacts) this.solveContact(c);
    // Prędkości z przesunięć.
    for (let i = 0; i < n; i++) {
      const k = i * 3, o = i * 4;
      for (let a = 0; a < 3; a++) v[k + a] = ((x[k + a]! - px[k + a]!) / h) * 0.9995;
      const ax = -pq[o]!, ay = -pq[o + 1]!, az = -pq[o + 2]!, aw = pq[o + 3]!, bx = q[o]!, by = q[o + 1]!, bz = q[o + 2]!, bw = q[o + 3]!;
      const dw = bw * aw - bx * ax - by * ay - bz * az, s = ((dw < 0 ? -2 : 2) / h) * 0.998;
      w[k] = (bw * ax + bx * aw + by * az - bz * ay) * s; w[k + 1] = (bw * ay - bx * az + by * aw + bz * ax) * s; w[k + 2] = (bw * az + bx * ay - by * ax + bz * aw) * s;
    }
    // Tarcie kinetyczne na stykach i tłumienie w stawach (opór tkanek).
    for (const c of this.contacts) if (c.lam > 0) this.friction(c, h);
    const damp = Math.min(0.5, 5 * h);
    for (const j of this.joints) {
      const a = j.p * 3, b = j.c * 3, ma = 1 / this.invPerp[j.p]!, mb = 1 / this.invPerp[j.c]!, s = ma + mb;
      for (let k = 0; k < 3; k++) { const d = (w[a + k]! - w[b + k]!) * damp; w[a + k] = w[a + k]! - (d * mb) / s; w[b + k] = w[b + k]! + (d * ma) / s; }
    }
  }

  /** Obrót bryły o mały wektor (świat). */
  private turn(o: number, x: number, y: number, z: number, q = this.q): void {
    const qx = q[o]!, qy = q[o + 1]!, qz = q[o + 2]!, qw = q[o + 3]!;
    const a = qx + 0.5 * (x * qw + y * qz - z * qy), b = qy + 0.5 * (-x * qz + y * qw + z * qx), c = qz + 0.5 * (x * qy - y * qx + z * qw), d = qw - 0.5 * (x * qx + y * qy + z * qz);
    const l = 1 / Math.sqrt(a * a + b * b + c * c + d * d);
    q[o] = a * l; q[o + 1] = b * l; q[o + 2] = c * l; q[o + 3] = d * l;
  }

  /** Uogólniona odwrotność masy w punkcie r wzdłuż n. */
  private invMassAt(i: number, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): number {
    const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
    this.applyInv(i, cx, cy, cz, t2);
    return this.invM[i]! + cx * t2[0]! + cy * t2[1]! + cz * t2[2]!;
  }
  private push(i: number, rx: number, ry: number, rz: number, x: number, y: number, z: number): void {
    const k = i * 3, m = this.invM[i]!;
    this.x[k] = this.x[k]! + x * m; this.x[k + 1] = this.x[k + 1]! + y * m; this.x[k + 2] = this.x[k + 2]! + z * m;
    this.applyInv(i, ry * z - rz * y, rz * x - rx * z, rx * y - ry * x, t2);
    this.turn(i * 4, t2[0]!, t2[1]!, t2[2]!);
  }

  /** Korekta kątowa: obraca dziecko o +kąt i rodzica o −kąt wokół osi (nx, ny, nz jednostkowa), podział wg bezwładności. */
  private angular(p: number, c: number, nx: number, ny: number, nz: number, ang: number, compliance = 0): void {
    this.applyInv(p, nx, ny, nz, t1); this.applyInv(c, nx, ny, nz, t2);
    const wp = t1[0]! * nx + t1[1]! * ny + t1[2]! * nz, wc = t2[0]! * nx + t2[1]! * ny + t2[2]! * nz, l = ang / (wp + wc + compliance);
    this.turn(c * 4, t2[0]! * l, t2[1]! * l, t2[2]! * l);
    this.turn(p * 4, -t1[0]! * l, -t1[1]! * l, -t1[2]! * l);
  }

  private solveJoint(j: Joint, h: number): void {
    const { q, x } = this, Q = q as unknown as Float32Array, { p, c } = j;
    if (this.tone > 0.02) {
      // Napięcie mięśni: obrót względny dąży do zapamiętanego.
      mulQ(Q, p * 4, j.tone, 0, tr, 0); // cel obrotu dziecka
      const o = c * 4, ex = tr[3]! * -q[o]! + tr[0]! * q[o + 3]! + tr[1]! * -q[o + 2]! - tr[2]! * -q[o + 1]!, ey = tr[3]! * -q[o + 1]! - tr[0]! * -q[o + 2]! + tr[1]! * q[o + 3]! + tr[2]! * -q[o]!, ez = tr[3]! * -q[o + 2]! + tr[0]! * -q[o + 1]! - tr[1]! * -q[o]! + tr[2]! * q[o + 3]!;
      const ew = tr[3]! * q[o + 3]! + tr[0]! * q[o]! + tr[1]! * q[o + 1]! + tr[2]! * q[o + 2]!;
      const s = Math.hypot(ex, ey, ez);
      if (s > 1e-5) { const a = 2 * Math.atan2(s, Math.abs(ew)), g = ew < 0 ? -1 / s : 1 / s; this.angular(p, c, ex * g, ey * g, ez * g, a, MUSCLE_COMPLIANCE / (this.tone * h * h)); }
    }
    if (j.hinge) {
      const [ax, ay, az] = j.hinge.ax as [number, number, number];
      rotQ(Q, p * 4, ax, ay, az, t0); const px = t0[0]!, py = t0[1]!, pz = t0[2]!;
      rotQ(Q, c * 4, ax, ay, az, t0);
      let nx = t0[1]! * pz - t0[2]! * py, ny = t0[2]! * px - t0[0]! * pz, nz = t0[0]! * py - t0[1]! * px;
      const s = Math.hypot(nx, ny, nz);
      if (s > 1e-6) { nx /= s; ny /= s; nz /= s; this.angular(p, c, nx, ny, nz, Math.atan2(s, t0[0]! * px + t0[1]! * py + t0[2]! * pz)); }
      relQ(q, p, c, tr);
      let a = 2 * Math.atan2(tr[0]! * ax + tr[1]! * ay + tr[2]! * az, tr[3]!);
      if (a > Math.PI) a -= 2 * Math.PI; else if (a < -Math.PI) a += 2 * Math.PI;
      const fix = a < j.hinge.lo ? j.hinge.lo - a : a > j.hinge.hi ? j.hinge.hi - a : 0;
      if (fix !== 0) this.angular(p, c, px, py, pz, fix);
    } else if (j.cone) {
      const { c: cc, u, max, twist } = j.cone;
      rotQ(Q, p * 4, cc[0]!, cc[1]!, cc[2]!, t0); const dx = t0[0]!, dy = t0[1]!, dz = t0[2]!;
      rotQ(Q, c * 4, u[0]!, u[1]!, u[2]!, t0); const ux = t0[0]!, uy = t0[1]!, uz = t0[2]!;
      let nx = uy * dz - uz * dy, ny = uz * dx - ux * dz, nz = ux * dy - uy * dx;
      const s = Math.hypot(nx, ny, nz), a = Math.atan2(s, ux * dx + uy * dy + uz * dz);
      if (a > max && s > 1e-6) { nx /= s; ny /= s; nz /= s; this.angular(p, c, nx, ny, nz, a - max); }
      relQ(q, p, c, tr);
      let tw = 2 * Math.atan2(tr[0]! * u[0]! + tr[1]! * u[1]! + tr[2]! * u[2]!, tr[3]!);
      if (tw > Math.PI) tw -= 2 * Math.PI; else if (tw < -Math.PI) tw += 2 * Math.PI;
      const ex = tw > twist ? twist - tw : tw < -twist ? -twist - tw : 0;
      // Przy dużym wychyleniu skręt jest źle określony: korekta ograniczona na podkrok.
      if (ex !== 0) this.angular(p, c, ux, uy, uz, Math.max(-0.05, Math.min(0.05, ex)));
    }
    // Zaczep: punkty stawu obu części w jednym miejscu.
    rotQ(Q, p * 4, j.rp[0]!, j.rp[1]!, j.rp[2]!, t0); const ax = t0[0]!, ay = t0[1]!, az = t0[2]!;
    rotQ(Q, c * 4, j.rc[0]!, j.rc[1]!, j.rc[2]!, t0); const bx = t0[0]!, by = t0[1]!, bz = t0[2]!;
    let dx = x[c * 3]! + bx - x[p * 3]! - ax, dy = x[c * 3 + 1]! + by - x[p * 3 + 1]! - ay, dz = x[c * 3 + 2]! + bz - x[p * 3 + 2]! - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-7) return;
    dx /= d; dy /= d; dz /= d;
    const l = d / (this.invMassAt(p, ax, ay, az, dx, dy, dz) + this.invMassAt(c, bx, by, bz, dx, dy, dz));
    this.push(p, ax, ay, az, dx * l, dy * l, dz * l); this.push(c, bx, by, bz, -dx * l, -dy * l, -dz * l);
  }

  /** Dwie kapsuły: rozsunięcie wzdłuż najkrótszego odcinka między osiami. */
  private solvePair(a: number, b: number): void {
    const { x, ua, half } = this, A = a * 3, B = b * 3, ha = half[a]!, hb = half[b]!, R = (this.rad[a]! + this.rad[b]!) * 0.9;
    const rx = x[A]! - x[B]!, ry = x[A + 1]! - x[B + 1]!, rz = x[A + 2]! - x[B + 2]!;
    if (rx * rx + ry * ry + rz * rz > (ha + hb + R) ** 2) return;
    const d = ua[A]! * ua[B]! + ua[A + 1]! * ua[B + 1]! + ua[A + 2]! * ua[B + 2]!, e = ua[A]! * rx + ua[A + 1]! * ry + ua[A + 2]! * rz, f = ua[B]! * rx + ua[B + 1]! * ry + ua[B + 2]! * rz;
    const den = 1 - d * d;
    let s = den > 1e-4 ? clamp((d * f - e) / den, ha) : 0;
    const t = clamp(d * s + f, hb); s = clamp(d * t - e, ha);
    const ax = ua[A]! * s, ay = ua[A + 1]! * s, az = ua[A + 2]! * s, bx = ua[B]! * t, by = ua[B + 1]! * t, bz = ua[B + 2]! * t;
    let nx = rx + ax - bx, ny = ry + ay - by, nz = rz + az - bz;
    const l = Math.hypot(nx, ny, nz);
    if (l >= R || l < 1e-5) return;
    nx /= l; ny /= l; nz /= l;
    // Łagodnie (połowa na podkrok): głębokie nachodzenie z animacji nie wystrzeliwuje kończyny.
    const lam = (Math.min(R - l, 0.004) * 0.5) / (this.invMassAt(a, ax, ay, az, nx, ny, nz) + this.invMassAt(b, bx, by, bz, nx, ny, nz));
    this.push(a, ax, ay, az, nx * lam, ny * lam, nz * lam); this.push(b, bx, by, bz, -nx * lam, -ny * lam, -nz * lam);
  }

  private solveContact(c: Contact): void {
    const { x, px } = this, i = c.b, k = i * 3, Q = this.q as unknown as Float32Array;
    c.lam = 0;
    rotQ(Q, i * 4, c.rx, c.ry, c.rz, t0);
    const rx = t0[0]!, ry = t0[1]!, rz = t0[2]!;
    const pen = c.d - (c.nx * (x[k]! + rx) + c.ny * (x[k + 1]! + ry) + c.nz * (x[k + 2]! + rz));
    if (pen <= 0) return;
    const qx = rx - c.nx * c.r, qy = ry - c.ny * c.r, qz = rz - c.nz * c.r;
    // Wniknięcie sprzed podkroku (poza z animacji w ścianie, poruszona płaszczyzna styku) wypychamy stopniowo i bez prędkości: ta sama
    // korekta w stanie poprzednim. Reszta to ruch w głąb w tym podkroku: jego cofnięcie zeruje prędkość zbliżania.
    rotQ(this.pq as unknown as Float32Array, i * 4, c.rx, c.ry, c.rz, t1);
    const old = Math.min(pen, Math.max(0, c.d - (c.nx * (px[k]! + t1[0]!) + c.ny * (px[k + 1]! + t1[1]!) + c.nz * (px[k + 2]! + t1[2]!))));
    const w = this.invMassAt(i, qx, qy, qz, c.nx, c.ny, c.nz), lam = (pen - old) / w;
    if (lam > 0) this.push(i, qx, qy, qz, c.nx * lam, c.ny * lam, c.nz * lam);
    if (old > 0) {
      const l = Math.min(old * 0.2, 0.004) / w, m = this.invM[i]! * l;
      this.push(i, qx, qy, qz, c.nx * l, c.ny * l, c.nz * l);
      px[k] = px[k]! + c.nx * m; px[k + 1] = px[k + 1]! + c.ny * m; px[k + 2] = px[k + 2]! + c.nz * m;
      this.turn(i * 4, t2[0]!, t2[1]!, t2[2]!, this.pq);
    }
    c.lam = lam;
    // Tarcie statyczne: cofnięcie przesunięcia stycznego punktu styku w tym podkroku, gdy mieści się w μ·λ.
    rotQ(Q, i * 4, c.rx, c.ry, c.rz, t0); rotQ(this.pq as unknown as Float32Array, i * 4, c.rx, c.ry, c.rz, t1);
    let dx = x[k]! + t0[0]! - px[k]! - t1[0]!, dy = x[k + 1]! + t0[1]! - px[k + 1]! - t1[1]!, dz = x[k + 2]! + t0[2]! - px[k + 2]! - t1[2]!;
    const dn = dx * c.nx + dy * c.ny + dz * c.nz; dx -= dn * c.nx; dy -= dn * c.ny; dz -= dn * c.nz;
    const dl = Math.hypot(dx, dy, dz);
    if (dl < 1e-9) return;
    dx /= dl; dy /= dl; dz /= dl;
    const lt = dl / this.invMassAt(i, qx, qy, qz, dx, dy, dz);
    if (lt < MU * lam) this.push(i, qx, qy, qz, -dx * lt, -dy * lt, -dz * lt);
  }

  /** Tarcie kinetyczne i zanik odbicia: zmiana prędkości punktu styku ograniczona przez μ·(popęd normalny). */
  private friction(c: Contact, h: number): void {
    const i = c.b, k = i * 3, { v, w } = this;
    rotQ(this.q as unknown as Float32Array, i * 4, c.rx, c.ry, c.rz, t0);
    const rx = t0[0]! - c.nx * c.r, ry = t0[1]! - c.ny * c.r, rz = t0[2]! - c.nz * c.r;
    const vx = v[k]! + w[k + 1]! * rz - w[k + 2]! * ry, vy = v[k + 1]! + w[k + 2]! * rx - w[k]! * rz, vz = v[k + 2]! + w[k]! * ry - w[k + 1]! * rx;
    const vn = vx * c.nx + vy * c.ny + vz * c.nz;
    let tx = vx - vn * c.nx, ty = vy - vn * c.ny, tz = vz - vn * c.nz;
    const tl = Math.hypot(tx, ty, tz);
    const kick = (x: number, y: number, z: number, dv: number) => {
      const l = dv / this.invMassAt(i, rx, ry, rz, x, y, z), m = this.invM[i]!;
      v[k] = v[k]! + x * l * m; v[k + 1] = v[k + 1]! + y * l * m; v[k + 2] = v[k + 2]! + z * l * m;
      this.applyInv(i, (ry * z - rz * y) * l, (rz * x - rx * z) * l, (rx * y - ry * x) * l, t2);
      w[k] = w[k]! + t2[0]!; w[k + 1] = w[k + 1]! + t2[1]!; w[k + 2] = w[k + 2]! + t2[2]!;
    };
    if (vn > 0) kick(c.nx, c.ny, c.nz, -vn);
    if (tl > 1e-6) { tx /= tl; ty /= tl; tz /= tl; kick(tx, ty, tz, -Math.min(tl, (MU * c.lam * this.invMassAt(i, rx, ry, rz, tx, ty, tz)) / h)); }
  }
}

const t0 = [0, 0, 0], t1 = [0, 0, 0], t2 = [0, 0, 0], tr = [0, 0, 0, 1];
const clamp = (x: number, m: number) => (x < -m ? -m : x > m ? m : x);
const unit = (p: RagdollPoint): number[] => { const l = Math.hypot(p.x, p.y, p.z) || 1; return [p.x / l, p.y / l, p.z / l]; };
/** out = q_p⁻¹ ⊗ q_c. */
function relQ(q: Float64Array, p: number, c: number, out: number[]): void {
  const a = p * 4, b = c * 4, ax = -q[a]!, ay = -q[a + 1]!, az = -q[a + 2]!, aw = q[a + 3]!, bx = q[b]!, by = q[b + 1]!, bz = q[b + 2]!, bw = q[b + 3]!;
  out[0] = aw * bx + ax * bw + ay * bz - az * by; out[1] = aw * by - ax * bz + ay * bw + az * bx; out[2] = aw * bz + ax * by - ay * bx + az * bw; out[3] = aw * bw - ax * bx - ay * by - az * bz;
  if (out[3]! < 0) for (let k = 0; k < 4; k++) out[k] = -out[k]!;
}

/** Otoczenie `base` uzupełnione o kapsuły innych ciał (`caps`: `count` × 7 liczb, jak `BodyDoll.capsule`): wygrywa głębszy styk. */
export function withCapsules(base: Collide, caps: Float64Array, count: number): Collide {
  if (count === 0) return base;
  return (x, y, z, r) => {
    const h = base(x, y, z, r);
    let best = h ? h.depth : 0, nx = 0, ny = 0, nz = 0, hit = false;
    for (let c = 0, o = 0; c < count; c++, o += 7) {
      const ax = caps[o]!, ay = caps[o + 1]!, az = caps[o + 2]!, bx = caps[o + 3]! - ax, by = caps[o + 4]! - ay, bz = caps[o + 5]! - az, R = caps[o + 6]! + r;
      const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / (bx * bx + by * by + bz * bz || 1)));
      const dx = x - ax - bx * t, dy = y - ay - by * t, dz = z - az - bz * t, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R * R) continue;
      const d = Math.sqrt(d2), depth = R - d;
      if (depth <= best) continue;
      best = depth; hit = true;
      if (d > 1e-4) { nx = dx / d; ny = dy / d; nz = dz / d; } else { nx = 0; ny = 1; nz = 0; }
    }
    return hit ? { nx, ny, nz, depth: best } : h;
  };
}

/** Stawy postaci w pozie spoczynkowej (m, po skali), nazwy kości jak w bodies.json. */
export type RestJoints = Record<string, RagdollPoint>;

/** Podział masy 70 kg na części (Winter, „Biomechanics and Motor Control of Human Movement”: ułamki masy segmentów, zaokrąglone). */
const MASS: Record<PartName, number> = { pelvis: 14, chest: 21, head: 5.6, armUL: 2, armLL: 1.6, armUR: 2, armLR: 1.6, legUL: 7, legLL: 4.1, legUR: 7, legLR: 4.1 };

const P = (x: number, y: number, z: number): RagdollPoint => ({ x, y, z });
const lerpP = (a: RagdollPoint, b: RagdollPoint, t: number): RagdollPoint => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);

/**
 * Ragdoll postaci: 11 części, zakresy stawów w przybliżeniu anatomiczne (łokieć 0–145°, kolano 0–140°, bark stożek 95°, biodro 65°, pas 32°,
 * szyja 45°) [P]. `only` = podzbiór części (oderwana kończyna) albo części, które zostały po odcięciach.
 */
export function humanoidDoll(J: RestJoints, s: number, only?: ReadonlySet<PartName>): BodyDoll {
  const j = (n: string): RagdollPoint => { const p = J[n]!; return P(p.x * s, p.y * s, p.z * s); };
  const parts: PartSpec[] = [], joints: JointSpec[] = [];
  const add = (name: PartName, a: RagdollPoint, b: RagdollPoint, radius: number, probes: [RagdollPoint, number][]) => {
    if (!only || only.has(name)) parts.push({ name, massKg: MASS[name] * s ** 3, a, b, radius: radius * s, probes: probes.map(([p, r]) => ({ ...p, r: r * s })) });
  };
  const o = (p: RagdollPoint, x: number, y: number, z: number): RagdollPoint => P(p.x + x * s, p.y + y * s, p.z + z * s);
  const hips = j("hips"), waist = j("spineB"), chest = j("chest"), neck = j("neck"), head = j("head"), hl = j("thighL"), hr = j("thighR"), sl = j("uarmL"), sr = j("uarmR");
  add("pelvis", o(hips, 0, -0.04, 0), waist, 0.12, [[o(hl, -0.03, 0.02, 0.02), 0.09], [o(hr, 0.03, 0.02, 0.02), 0.09], [o(waist, 0, 0, 0.01), 0.095]]);
  add("chest", waist, neck, 0.13, [[o(sl, 0.03, -0.01, 0), 0.075], [o(sr, -0.03, -0.01, 0), 0.075], [o(chest, 0, 0.02, 0.01), 0.11], [o(chest, 0, -0.05, -0.05), 0.09]]);
  add("head", neck, o(head, 0, 0.14, 0), 0.085, [[o(head, 0, 0.1, 0.015), 0.09], [o(head, 0, 0.05, -0.04), 0.06]]);
  for (const S of ["L", "R"] as const) {
    const sg = S === "L" ? -1 : 1;
    const ua = j(`uarm${S}`), el = j(`farm${S}`), wr = j(`hand${S}`), fi = j(`fing${S}`), tip = lerpP(wr, fi, 1.6);
    add(`armU${S}`, ua, el, 0.045, [[lerpP(ua, el, 0.5), 0.045], [el, 0.04]]);
    add(`armL${S}`, el, tip, 0.035, [[lerpP(el, wr, 0.55), 0.035], [wr, 0.028], [tip, 0.022]]);
    // Punkty styku co ok. 10 cm: noga leżąca w poprzek innego ciała nie wpada między nie.
    const hp = j(`thigh${S}`), kn = j(`shin${S}`), an = j(`foot${S}`), to = j(`toe${S}`);
    add(`legU${S}`, hp, kn, 0.075, [[lerpP(hp, kn, 0.45), 0.075], [lerpP(hp, kn, 0.72), 0.068], [o(kn, 0, 0, -0.01), 0.055]]);
    add(`legL${S}`, kn, an, 0.05, [[lerpP(kn, an, 0.2), 0.052], [lerpP(kn, an, 0.45), 0.05], [lerpP(kn, an, 0.72), 0.046], [o(an, 0, -0.04, 0.04), 0.035], [o(to, 0, 0.005, -0.03), 0.03]]);
    // Łokieć: oś zgięcia prostopadła do ręki, przedramię idzie do przodu (−z): oś = kierunek ręki × przód.
    const d = P(wr.x - ua.x, wr.y - ua.y, wr.z - ua.z), ax = P(-d.y, d.x, 0); // d × (0, 0, −1)
    joints.push({ parent: "chest", child: `armU${S}`, at: ua, cone: { center: P(sg * 0.75, -0.35, -0.55), max: 1.65, twist: 1.2 } });
    joints.push({ parent: `armU${S}`, child: `armL${S}`, at: el, hinge: { axis: ax, lo: -0.05, hi: 2.5 } });
    joints.push({ parent: "pelvis", child: `legU${S}`, at: hp, cone: { center: P(sg * 0.15, -0.85, -0.5), max: 1.13, twist: 0.6 } });
    // Kolano: podudzie do tyłu (+z): dla kierunku w dół oś −x.
    joints.push({ parent: `legU${S}`, child: `legL${S}`, at: kn, hinge: { axis: P(-1, 0, 0), lo: -0.03, hi: 2.45 } });
  }
  joints.push({ parent: "pelvis", child: "chest", at: waist, cone: { center: P(0, 1, -0.2), max: 0.56, twist: 0.5 } });
  joints.push({ parent: "chest", child: "head", at: neck, cone: { center: P(0, 1, -0.15), max: 0.8, twist: 0.9 } });
  return new BodyDoll(parts, joints);
}
