import cfgJson from "../../data/grenades.json";
import type { Collide } from "./ragdoll";
import { plateImpactEnergyJ } from "./collision";
import type { ImpactResult, Material, SurfaceHit, TraceEvent, Vec3 } from "./types";

/**
 * Granat ręczny jako tocząca się kula: lot z oporem powietrza, odbicia (współczynnik restytucji, tarcie Coulomba z obrotem kuli), toczenie
 * z oporem i zapalnik czasowy. Czyste: otoczenie i własności podłoża wstrzykuje gra. Wybuch i odłamki to zwykła głowica (`warheads.json`).
 */
export interface Surface { restitution: number; friction: number; rolling: number }
export const GRENADE_CFG = cfgJson as unknown as {
  id: string; name: string; warhead: string; massKg: number; radiusM: number; dragCoefficient: number; fuzeS: [number, number];
  maxThrowMs: number; throwMs: number; tossMs: number; liftDeg: number; tossLiftDeg: number; spinRadS: number;
  surfaces: Record<string, Surface>; actor: Surface; hazardJ: number; fragmentLethality: number;
};
export type GrenadeSpec = Pick<typeof GRENADE_CFG, "massKg" | "radiusM" | "dragCoefficient">;

export interface GrenadeEnv {
  /** Styk kuli z terenem i bryłami. */
  collide: Collide;
  /** Podłoże w punkcie styku (`n` = normalna na zewnątrz materiału). */
  surface: (at: Vec3, n: Vec3) => Surface;
  /**
   * Uderzenie z prędkością zbliżania `vn` (m/s), przed odbiciem. Zwrot: ruch po przebiciu cienkiej przeszkody (szyba) albo `null` = odbicie.
   */
  onHit?: (at: Vec3, n: Vec3, vn: number) => { pos: Vec3; vel: Vec3 } | null;
}

const G = 9.81, AIR = 1.225;
/** Bezwładność kuli pełnej: I = k·m·r². */
const K = 0.4;
/** Wolniejsze uderzenie (m/s) nie odbija: kula zostaje na podłożu. */
const REST_MS = 0.35;
/** Od tej prędkości zbliżania zgłaszamy uderzenie (dźwięk, przebicie). */
const HIT_MS = 0.6;

export class Grenade {
  readonly p: Vec3;
  readonly v: Vec3;
  /** Prędkość kątowa (rad/s). */
  readonly w: Vec3;
  /** Normalna ostatniego styku w tym `step`; null = w powietrzu. */
  contact: Vec3 | null = null;
  asleep = false;

  constructor(readonly spec: GrenadeSpec, pos: Vec3, vel: Vec3, spin: Vec3, /** Czas do wybuchu (s). */ public fuzeS: number) {
    this.p = { ...pos }; this.v = { ...vel }; this.w = { ...spin };
  }

  /** Popęd z zewnątrz (fala innego wybuchu), jako zmiana prędkości. */
  push(dv: Vec3): void { this.v.x += dv.x; this.v.y += dv.y; this.v.z += dv.z; this.asleep = false; }

  /** Krok o `dt`; zwraca true, gdy zapalnik doszedł do końca (ruch zatrzymuje się w chwili wybuchu). */
  step(dt: number, env: GrenadeEnv): boolean {
    const { p, v, w, spec } = this, r = spec.radiusM;
    const T = Math.min(dt, Math.max(0, this.fuzeS));
    this.fuzeS -= dt;
    if (this.asleep) { // podpora mogła zniknąć
      if (env.collide(p.x, p.y - 0.004, p.z, r)) return this.fuzeS <= 0;
      this.asleep = false;
    }
    const kd = (0.5 * AIR * spec.dragCoefficient * Math.PI * r * r) / spec.massKg;
    this.contact = null;
    let left = T;
    for (let guard = 0; left > 1e-9 && guard < 400; guard++) {
      const sp = Math.hypot(v.x, v.y, v.z);
      const h = Math.min(left, 1 / 240, (0.4 * r) / Math.max(sp, 1e-6)); // droga w podkroku < promień: cienka szyba nie zostanie przeskoczona
      left -= h;
      const f = 1 / (1 + kd * sp * h);
      v.x *= f; v.y = (v.y - G * h) * f; v.z *= f;
      p.x += v.x * h; p.y += v.y * h; p.z += v.z * h;
      const c = env.collide(p.x, p.y, p.z, r);
      if (!c) continue;
      const n = { x: c.nx, y: c.ny, z: c.nz };
      this.contact = n;
      const vn = v.x * n.x + v.y * n.y + v.z * n.z;
      const at = { x: p.x - n.x * (r - c.depth), y: p.y - n.y * (r - c.depth), z: p.z - n.z * (r - c.depth) };
      if (vn < -HIT_MS) {
        const through = env.onHit?.(at, n, -vn);
        if (through) { Object.assign(p, through.pos); Object.assign(v, through.vel); this.contact = null; continue; }
      }
      // Wypchnięcie z materiału: łagodne przy spoczynku (bez drgań), pełne przy głębokim wniknięciu.
      const out = Math.max(0, c.depth - 0.0015);
      p.x += n.x * out; p.y += n.y * out; p.z += n.z * out;
      if (vn < 0) this.bounce(n, vn, env.surface(at, n));
    }
    if (this.contact && this.contact.y > 0.7 && Math.hypot(v.x, v.y, v.z) < 0.04) { this.asleep = true; v.x = v.y = v.z = w.x = w.y = w.z = 0; }
    return this.fuzeS <= 0;
  }

  /** Odbicie od powierzchni o normalnej `n`: popęd normalny (1+e)·vn, tarcie najwyżej μ·Jn, toczenie bez poślizgu po wyrównaniu prędkości styku. */
  bounce(n: Vec3, vn: number, s: Surface): void {
    const { v, w } = this, r = this.spec.radiusM;
    const e = -vn > REST_MS ? s.restitution : 0, jn = -(1 + e) * vn;
    v.x += n.x * jn; v.y += n.y * jn; v.z += n.z * jn;
    // Prędkość punktu styku: v_t + ω × (−r·n)
    const sx = v.x - r * (w.y * n.z - w.z * n.y), sy = v.y - r * (w.z * n.x - w.x * n.z), sz = v.z - r * (w.x * n.y - w.y * n.x);
    const sn = sx * n.x + sy * n.y + sz * n.z, tx = sx - sn * n.x, ty = sy - sn * n.y, tz = sz - sn * n.z, slip = Math.hypot(tx, ty, tz);
    if (slip > 1e-9) {
      const j = Math.min(s.friction * jn, slip * (K / (1 + K))) / slip; // popęd / masa na jednostkę poślizgu
      v.x -= tx * j; v.y -= ty * j; v.z -= tz * j;
      const q = j / (K * r); // Δω = (−r·n) × (−j·t) / (k·r²)
      w.x += (n.y * tz - n.z * ty) * q; w.y += (n.z * tx - n.x * tz) * q; w.z += (n.x * ty - n.y * tx) * q;
    }
    const a = v.x * n.x + v.y * n.y + v.z * n.z, rx = v.x - a * n.x, ry = v.y - a * n.y, rz = v.z - a * n.z, roll = Math.hypot(rx, ry, rz);
    const k = roll > 1e-9 ? Math.max(0, 1 - (s.rolling * jn) / roll) : 0;
    v.x = a * n.x + rx * k; v.y = a * n.y + ry * k; v.z = a * n.z + rz * k;
    w.x *= k; w.y *= k; w.z *= k;
  }
}

/** Prędkość rzutu: kierunek patrzenia uniesiony o `liftDeg` (człowiek rzuca ponad cel) i prędkość własna rzucającego. */
export function throwVelocity(dir: Vec3, speed: number, liftDeg: number, own: Vec3): Vec3 {
  const h = Math.hypot(dir.x, dir.z), a = Math.min(Math.PI / 2, Math.atan2(dir.y, h) + (liftDeg * Math.PI) / 180), k = h > 1e-6 ? Math.cos(a) / h : 0;
  return { x: dir.x * k * speed + own.x, y: Math.sin(a) * speed + own.y, z: dir.z * k * speed + own.z };
}

/**
 * Rzut w punkt: najbardziej płaski tor (bez oporu, który przy 10 m/s zabiera kilka cm) z prędkością do `maxMs`, na którym nic nie stoi;
 * `clear` sprawdza kolejne odcinki toru. null = nie da się dorzucić.
 */
export function aimThrow(from: Vec3, to: Vec3, maxMs: number, clear: (a: Vec3, b: Vec3) => boolean): Vec3 | null {
  const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz), h = to.y - from.y;
  if (d < 0.5) return null;
  for (const deg of [10, 20, 30, 40, 50]) {
    const a = (deg * Math.PI) / 180, q = 2 * Math.cos(a) ** 2 * (d * Math.tan(a) - h), v = Math.sqrt((G * d * d) / q);
    if (!(q > 0) || v > maxMs) continue;
    const vh = v * Math.cos(a), vy = v * Math.sin(a), T = d / vh, n = 8, at = (t: number): Vec3 => ({ x: from.x + (dx / d) * vh * t, y: from.y + vy * t - 0.5 * G * t * t, z: from.z + (dz / d) * vh * t });
    let ok = true, p = from;
    for (let i = 1; ok && i < n; i++) { const e = at((T * i) / n); ok = clear(p, e); p = e; }
    if (ok) return { x: (dx / d) * vh, y: vy, z: (dz / d) * vh };
  }
  return null;
}

export const surfaceFor = (fracture: string | undefined): Surface => GRENADE_CFG.surfaces[fracture ?? "default"] ?? GRENADE_CFG.surfaces.default!;

/**
 * Energia (J) odłamka w chwili trafienia w postać: walec o środku (x, z), promieniu `r` i wysokości od `y0` do `y1`; 0 = chybiony. Prędkość na torze:
 * wykładniczo z drogą (stałe Cd), po każdym trafieniu z energii po przebiciu.
 */
export function fragmentHitJ(path: readonly Vec3[], events: readonly TraceEvent[], ammo: { massKg: number; diameterM: number; dragCoefficient: number }, v0: number, x: number, z: number, y0: number, y1: number, r: number): number {
  const k = (0.5 * AIR * ammo.dragCoefficient * Math.PI * ammo.diameterM ** 2) / 4 / ammo.massKg;
  let e = 0.5 * ammo.massKg * v0 * v0, ev = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, b.y - a.y, dz);
    // Najbliższy osi punkt odcinka w rzucie poziomym.
    const l2 = dx * dx + dz * dz, t = l2 > 1e-12 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0;
    const y = a.y + (b.y - a.y) * t;
    if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) <= r && y >= y0 && y <= y1) return e * Math.exp(-2 * k * L * t);
    e *= Math.exp(-2 * k * L);
    const q = events[ev];
    if (q?.kind === "impact" && Math.hypot(q.hit.point.x - b.x, q.hit.point.y - b.y, q.hit.point.z - b.z) < 1e-6) { e = q.result.energyAfter; ev++; }
  }
  return 0;
}

/** Szansa śmierci (0–1) od fali: liniowo między progiem uszkodzenia płuc 69 kPa a śmiertelnością 193 kPa (FM 8-9), jak dla zombie. */
export const blastLethality = (pa: number): number => Math.min(1, Math.max(0, (pa - 69_000) / (193_000 - 69_000)));

/** Promień płyty zastępczej tafli (m) [P]: rozmiaru tafli nie mierzymy, energia pęknięcia zależy od niego słabo wobec rozrzutu wytrzymałości szkła. */
const PANE_RADIUS_M = 0.3;
/**
 * Tępe uderzenie granatu w kruchą taflę (`fracture: "shatter"`): pęka od zginania (`plateImpactEnergyJ`), a nie od wybicia objętości jak przy pocisku.
 * Granat zabiera wybity krążek (promień dwa razy większy od granatu, zderzenie niesprężyste) i leci dalej; folia szkła klejonego trzyma odłamki, więc granat się odbija.
 * `null` = tafla cała.
 */
export function strikePane(massKg: number, radiusM: number, v: Vec3, vn: number, hit: SurfaceHit, m: Material): { result: ImpactResult; passes: boolean } | null {
  if (m.fracture !== "shatter") return null;
  const t = Math.max(m.typicalThicknessM ?? 0.004, hit.thickness > 0.03 ? hit.thickness : 0);
  const E = 0.5 * massKg * (v.x * v.x + v.y * v.y + v.z * v.z), En = 0.5 * massKg * vn * vn, U = plateImpactEnergyJ(t, PANE_RADIUS_M, (m.flexMPa ?? m.holdMPa ?? 40) * 1e6, (m.joint?.youngGPa ?? 70) * 1e9);
  if (En < U) return null;
  const plug = m.densityKgM3 * Math.PI * (2 * radiusM) ** 2 * t, k = m.crackCohesive ? 0 : (massKg / (massKg + plug)) * Math.sqrt(1 - U / En), after = E * k * k;
  return {
    passes: k > 0,
    result: {
      outcome: k > 0 ? "penetrate" : "stop", velAfter: { x: v.x * k, y: v.y * k, z: v.z * k }, energyBefore: E, energyAfter: after, energyDeposited: E - after,
      grazingAngleDeg: (Math.asin(Math.min(1, vn / Math.max(1e-6, Math.hypot(v.x, v.y, v.z)))) * 180) / Math.PI,
      tunnelDepth: k > 0 ? hit.thickness : 0, tunnelRadius: radiusM, entryCraterRadius: k > 0 ? 2 * radiusM : 0, exitCraterRadius: 0,
    },
  };
}
