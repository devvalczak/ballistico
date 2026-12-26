import type { Vec3 } from "../core";
import { actorContact, type ActorBody, type BluntRegion } from "../core/bodyimpact";
import type { Collide } from "../core/ragdoll";
import type { WalkWorld } from "../core/walker";
import type { BodyPose } from "./composite";
import type { DensityField } from "./field";
import { fieldCollide } from "./navgrid";

/** Bryła sztywna widziana przez postaci: poza i pole (jak dla pocisków), masa i ruch, odwrotność masy efektywnej w punkcie i kierunku. */
export interface SolidBody {
  pose: BodyPose;
  field: DensityField;
  massKg: number;
  v: Vec3;
  w: Vec3;
  asleep: boolean;
  /** Pudełko materiału w układzie pola (m): x0, y0, z0, x1, y1, z1. */
  box: ArrayLike<number>;
  invMassAt(p: Vec3, n: Vec3): number;
}

/** Bryły nad kolumnami siatki przejezdności (`BodySolids.solidIn`): po `column(x, z)` zakres wysokości i test materiału w tym pionie. */
export interface ColumnSolids { y0: number; y1: number; column: (x: number, z: number) => boolean; at: (y: number) => boolean }

const STEP = 0.05;

/**
 * Oderwane bryły (gruz, belki, drzwi) jako przeszkody dla postaci: gracz na nich staje i na nie wpada (`walk`), ragdolle o nie się opierają
 * (`collide`), siatka przejezdności zombie widzi leżące (`solidAt`), a lecące uderzają (`hits`). Test materiału to pole gęstości bryły, to samo,
 * którym zderza się z terenem. Czyste (bez DOM i Three.js); `set` raz na klatkę.
 */
export class BodySolids {
  list: SolidBody[] = [];
  private col = new WeakMap<DensityField, ReturnType<typeof fieldCollide>>();
  private near: SolidBody[] = [];

  set(list: SolidBody[]): void { this.list = list; }

  private close(x: number, y: number, z: number, r: number): SolidBody[] {
    const n = this.near;
    n.length = 0;
    for (const b of this.list) {
      const c = b.pose.com, R = (b.pose.radius ?? 0) + r, dx = x - c.x, dy = y - c.y, dz = z - c.z;
      if (dx * dx + dy * dy + dz * dz < R * R) n.push(b);
    }
    return n;
  }

  /** Gęstość bryły w punkcie świata (0 poza pudełkiem). */
  private at(b: SolidBody, x: number, y: number, z: number): number {
    const { com: c, comLocal: o, e } = b.pose, dx = x - c.x, dy = y - c.y, dz = z - c.z, q = b.box;
    const lx = e[0]! * dx + e[1]! * dy + e[2]! * dz + o.x, ly = e[4]! * dx + e[5]! * dy + e[6]! * dz + o.y, lz = e[8]! * dx + e[9]! * dy + e[10]! * dz + o.z;
    return lx < q[0]! || ly < q[1]! || lz < q[2]! || lx > q[3]! || ly > q[4]! || lz > q[5]! ? 0 : b.field.sample(lx, ly, lz);
  }

  /**
   * Bryły w zasięgu prostopadłościanu (kolumny siatki przejezdności); null = żadna nie sięga. `column(x, z)` ustawia pion i zwraca, czy przecina
   * pudełko materiału którejś bryły; wtedy `y0`–`y1` to zakres przecięć, a `at(y)` pyta o materiał tylko te bryły, których pudełko pion mija na tej
   * wysokości (pytanie wszystkich brył o każdy węzeł kosztowało sekundy przy dużych panelach).
   */
  solidIn(x0: number, z0: number, x1: number, z1: number, only: (b: SolidBody) => boolean): ColumnSolids | null {
    const l = this.list.filter((b) => { const c = b.pose.com, r = b.pose.radius ?? 0; return c.x + r > x0 && c.x - r < x1 && c.z + r > z0 && c.z - r < z1 && only(b); });
    if (l.length === 0) return null;
    const lo = new Float64Array(l.length), hi = new Float64Array(l.length), EPS = 1e-6;
    let px = 0, pz = 0;
    const out: ColumnSolids = {
      y0: 0, y1: -1,
      column: (x, z) => {
        px = x; pz = z;
        out.y0 = Infinity; out.y1 = -Infinity;
        for (let n = 0; n < l.length; n++) {
          const { com: c, comLocal: o, e } = l[n]!.pose, q = l[n]!.box, dx = x - c.x, dz = z - c.z;
          // Pion w układzie bryły: p(t) = a + e_y·t, t = y − c.y; przecięcie z pudełkiem metodą płyt.
          let t0 = -Infinity, t1 = Infinity;
          for (let m = 0; m < 3 && t0 <= t1; m++) {
            const a = e[m * 4]! * dx + e[m * 4 + 2]! * dz + (m === 0 ? o.x : m === 1 ? o.y : o.z), d = e[m * 4 + 1]!, b0 = q[m]! - EPS, b1 = q[m + 3]! + EPS;
            if (Math.abs(d) < 1e-9) { if (a < b0 || a > b1) t1 = -Infinity; continue; }
            const u = (b0 - a) / d, v = (b1 - a) / d;
            t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
          }
          lo[n] = t0 + c.y; hi[n] = t1 + c.y;
          if (t0 > t1) { lo[n] = Infinity; hi[n] = -Infinity; continue; }
          if (lo[n]! < out.y0) out.y0 = lo[n]!;
          if (hi[n]! > out.y1) out.y1 = hi[n]!;
        }
        return out.y1 >= out.y0;
      },
      at: (y) => { for (let n = 0; n < l.length; n++) if (y >= lo[n]! && y <= hi[n]! && this.at(l[n]!, px, y, pz) >= 0.5) return true; return false; },
    };
    return out;
  }

  /** Świat chodzącego gracza: teren `base` i bryły. */
  walk(base: WalkWorld): WalkWorld {
    const disc = (x: number, z: number, r: number, fn: (x: number, z: number) => void): void => {
      const n = Math.floor(r / STEP);
      for (let i = -n; i <= n; i++) for (let k = -n; k <= n; k++) if ((i * i + k * k) * STEP * STEP <= r * r) fn(x + i * STEP, z + k * STEP);
    };
    return {
      floor: (x, z, r, top) => {
        const f = base.floor(x, z, r, top);
        // Bryły w słupie od `top` do 1,5 m niżej (szybszy spadek w jednej klatce i tak zatrzyma teren).
        const bottom = Math.max(f, top - 1.5), h = (top - bottom) / 2;
        if (h <= 0) return f;
        let best = f;
        for (const b of this.close(x, top - h, z, Math.hypot(h, r))) {
          disc(x, z, r, (px, pz) => {
            for (let y = top; y > best; y -= STEP / 2) if (this.at(b, px, y, pz) >= 0.5) { best = y; break; }
          });
        }
        return best;
      },
      solid: (x, z, r, y0, y1) => {
        let n = base.solid(x, z, r, y0, y1);
        const h = (y1 - y0) / 2;
        for (const b of this.close(x, y0 + h, z, Math.hypot(h, r))) disc(x, z, r, (px, pz) => { for (let y = y0; y <= y1; y += STEP) if (this.at(b, px, y, pz) >= 0.5) n += 8; }); // 8 węzłów 2,5 cm na próbkę 5 cm
        return n;
      },
    };
  }

  /** Styk kuli z bryłą `b`: normalna w stronę kuli i głębokość (jak `fieldCollide`), w układzie świata. */
  private sphere(b: SolidBody, x: number, y: number, z: number, r: number): { nx: number; ny: number; nz: number; depth: number } | null {
    const { com: c, comLocal: o, e } = b.pose, dx = x - c.x, dy = y - c.y, dz = z - c.z, q = b.box;
    const lx = e[0]! * dx + e[1]! * dy + e[2]! * dz + o.x, ly = e[4]! * dx + e[5]! * dy + e[6]! * dz + o.y, lz = e[8]! * dx + e[9]! * dy + e[10]! * dz + o.z;
    if (lx < q[0]! - r || ly < q[1]! - r || lz < q[2]! - r || lx > q[3]! + r || ly > q[4]! + r || lz > q[5]! + r) return null;
    let f = this.col.get(b.field);
    if (!f) this.col.set(b.field, (f = fieldCollide(b.field)));
    const h = f(lx, ly, lz, r) ?? this.inner(b, lx, ly, lz, r);
    if (!h) return null;
    return { nx: e[0]! * h.nx + e[4]! * h.ny + e[8]! * h.nz, ny: e[1]! * h.nx + e[5]! * h.ny + e[9]! * h.nz, nz: e[2]! * h.nx + e[6]! * h.ny + e[10]! * h.nz, depth: h.depth };
  }

  /** Bryła mniejsza od kuli (cegła przy klatce piersiowej) mieści się między próbkami kuli: styk z najbliższym punktem jej pudełka. */
  private inner(b: SolidBody, x: number, y: number, z: number, r: number): { nx: number; ny: number; nz: number; depth: number } | null {
    const q = b.box, c = b.field.cell, k = (v: number, a: number, z2: number) => Math.max(a + c, Math.min(z2 - c, v));
    const px = k(x, q[0]!, q[3]!), py = k(y, q[1]!, q[4]!), pz = k(z, q[2]!, q[5]!);
    const dx = x - px, dy = y - py, dz = z - pz, d = Math.hypot(dx, dy, dz);
    if (d >= r || d < 1e-6 || b.field.sample(px, py, pz) < 0.5) return null;
    return { nx: dx / d, ny: dy / d, nz: dz / d, depth: r - d };
  }

  /** Otoczenie ragdolla: teren i bryły (wygrywa głębszy styk). */
  collide(base: Collide): Collide {
    return (x, y, z, r) => {
      let h = base(x, y, z, r);
      for (const b of this.close(x, y, z, r)) { const k = this.sphere(b, x, y, z, r); if (k && (!h || k.depth > h.depth)) h = k; }
      return h;
    };
  }

  /** Największa masa bryły dotykającej kuli (kg; 0 = żadna): leżący pod ciężarem nie wstanie. */
  pressing(p: Vec3, r: number): number {
    let m = 0;
    for (const b of this.close(p.x, p.y, p.z, r)) if (b.massKg > m && this.sphere(b, p.x, p.y, p.z, r)) m = b.massKg;
    return m;
  }

  /**
   * Bryły uderzające w kulę o środku `p` i prędkości `u` w kroku `dt`: normalna od bryły do kuli, prędkość zbliżania, punkt styku. Szybka bryła jest
   * sprawdzana w kilku położeniach wzdłuż drogi w kroku (co pół promienia kuli), więc nie przeskakuje postaci.
   */
  hits(p: Vec3, r: number, u: Vec3, dt: number, minVn: number, fn: (b: SolidBody, at: Vec3, n: Vec3, vn: number) => void): void {
    for (const b of this.list) {
      const c = b.pose.com, rx = p.x - c.x, ry = p.y - c.y, rz = p.z - c.z;
      const vx = b.v.x - u.x, vy = b.v.y - u.y, vz = b.v.z - u.z, sp = Math.hypot(vx, vy, vz), spin = Math.hypot(b.w.x, b.w.y, b.w.z) * (b.pose.radius ?? 0);
      if (sp + spin < minVn) continue;
      const reach = (b.pose.radius ?? 0) + r + sp * dt;
      if (rx * rx + ry * ry + rz * rz > reach * reach) continue;
      const n = Math.min(8, Math.max(1, Math.ceil((sp * dt) / (0.5 * r))));
      for (let k = 0; k < n; k++) {
        const t = (dt * k) / n, qx = p.x - vx * t, qy = p.y - vy * t, qz = p.z - vz * t; // kula cofnięta w układzie bryły
        const h = this.sphere(b, qx, qy, qz, r);
        if (!h) continue;
        const ax = qx - h.nx * r - c.x, ay = qy - h.ny * r - c.y, az = qz - h.nz * r - c.z;
        const vn = (vx + b.w.y * az - b.w.z * ay) * h.nx + (vy + b.w.z * ax - b.w.x * az) * h.ny + (vz + b.w.x * ay - b.w.y * ax) * h.nz;
        if (vn >= minVn) fn(b, { x: ax + c.x, y: ay + c.y, z: az + c.z }, { x: h.nx, y: h.ny, z: h.nz }, vn);
        break;
      }
    }
  }
}

/** Kula ciała postaci do zderzeń z bryłami i jej strefa w modelu uderzeń tępych; `side`: noga lewa 0, prawa 1. */
export interface HitSphere { p: Vec3; r: number; region: BluntRegion; side: number }
export interface ActorStrike { region: BluntRegion; side: number; impulse: number; energyJ: number; at: Vec3; /** Kierunek popędu na postać. */ dir: Vec3; heightM: number; massKg: number }
/**
 * Prędkość nadana postaci uderzeniami (m/s). Po styku plastycznym postać i bryła mają wspólną prędkość, więc ta sama bryła nie uderza drugi raz
 * w następnej klatce. Gaśnie: w poziomie tarciem stóp, w pionie w czasie ugięcia nóg (`KNEES_S`).
 */
export class Recoil {
  x = 0; y = 0; z = 0;
  step(dt: number): void {
    const l = Math.hypot(this.x, this.z), k = l > 0 ? Math.max(0, l - FOOT_MU * 9.81 * dt) / l : 0;
    this.x *= k; this.z *= k;
    this.y *= Math.exp(-dt / KNEES_S);
  }
}
/** Tarcie butów o posadzkę [P]. */
export const FOOT_MU = 0.6;
const KNEES_S = 0.15;

/** Wolniejszego styku (m/s) nie liczymy jako uderzenia: to oparcie się. */
const MIN_STRIKE_MS = 0.4;

/**
 * Uderzenia brył w postać w tym kroku: popęd styku plastycznego dostaje postać, a przeciwny bryła (`kick`), więc belka na człowieku zwalnia, a kopnięta
 * cegła leci. `own` = własny ruch postaci (chód), `recoil` = ruch od wcześniejszych uderzeń (tu dopisywany). Kolejne kule widzą już zmienioną prędkość bryły, więc jedno uderzenie nie liczy się kilka razy.
 */
export function strikeActor(bodies: BodySolids, spheres: readonly HitSphere[], feetY: number, a: ActorBody, own: Vec3, recoil: Recoil, dt: number,
  kick: (id: number, at: Vec3, dir: Vec3, impulse: number) => void): ActorStrike[] {
  const out: ActorStrike[] = [];
  if (bodies.list.length === 0 || dt <= 0) return out;
  const u = { x: own.x + recoil.x, y: own.y + recoil.y, z: own.z + recoil.z };
  for (const s of spheres)
    bodies.hits(s.p, s.r, u, dt, MIN_STRIKE_MS, (b, at, n, vn) => {
      const h = Math.max(0, s.p.y - feetY), c = actorContact(vn, b.invMassAt(at, n), a, h, Math.hypot(n.x, n.z));
      if (!(c.impulse > 0.01)) return;
      const dv = c.impulse / a.massKg;
      u.x += n.x * dv; u.y += n.y * dv; u.z += n.z * dv;
      recoil.x += n.x * dv; recoil.y += n.y * dv; recoil.z += n.z * dv;
      kick(b.pose.id, at, { x: -n.x, y: -n.y, z: -n.z }, c.impulse);
      out.push({ region: s.region, side: s.side, impulse: c.impulse, energyJ: c.energyJ, at, dir: n, heightM: h, massKg: b.massKg });
    });
  return out;
}
