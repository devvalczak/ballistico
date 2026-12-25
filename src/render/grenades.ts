import * as THREE from "three";
import { GRENADE_CFG, Grenade, throwVelocity, type GrenadeEnv, type Surface, type SurfaceHit, type Vec3 } from "../core";
import { grenadeMesh } from "./grenademesh";
import type { ThrowPath } from "./grenadearc";

export interface GrenadeDeps {
  scene: THREE.Scene;
  collide: GrenadeEnv["collide"];
  surface: (at: Vec3, n: Vec3) => { s: Surface; materialId?: string };
  /** Uderzenie w materiał: ruch po przebiciu cienkiej przeszkody (szyba) albo null = odbicie. `dry` = podgląd toru: bez zniszczeń i dźwięku. */
  strike: (g: Grenade, at: Vec3, n: Vec3, vn: number, dry: boolean) => { pos: Vec3; vel: Vec3 } | null;
  /** Najbliższa postać na drodze (promień), jak dla pocisków. */
  actor: (o: Vec3, d: Vec3, maxM: number) => SurfaceHit | null;
  bounced: (at: Vec3, materialId: string | undefined, energyJ: number, stone: boolean) => void;
  /** Wybuch: środek granatu, normalna podłoża (null = w powietrzu albo w dłoni). */
  explode: (c: Vec3, n: Vec3 | null, materialId: string | undefined, owner: number) => void;
  rng: () => number;
}

/** Kamień do wabienia: ta sama fizyka co granat, bez zapalnika. */
const STONE = { massKg: 0.12, radiusM: 0.025, dragCoefficient: 0.5, throwMs: 13, liftDeg: 12, lifeS: 12 };

interface Live { g: Grenade; /** Kto rzucił (0 = gracz). */ owner: number; stone: boolean; ageS: number; mesh: THREE.Group; q: THREE.Quaternion; lastSound: number; materialId?: string }

/** Przerwa między dźwiękami odbić tego samego granatu (s). */
const SOUND_GAP_S = 0.05;
/** Podgląd toru: co ile drogi (m) sprawdzać materiał podłoża. */
const SURFACE_M = 0.25;
const STONE_GEO = new THREE.IcosahedronGeometry(STONE.radiusM, 1), STONE_MAT = new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95 });
const AX = new THREE.Vector3(), DQ = new THREE.Quaternion();

/** Rzucone granaty we wszystkich scenach: ruch (`core/grenade.ts`), rysowanie i wybuch. Głowica, fala i odłamki są wspólne z granatnikiem. */
export class GrenadeSystem {
  readonly live: Live[] = [];
  /** Zapalnik granatu trzymanego w dłoni z puszczoną łyżką; null = łyżka przytrzymana. */
  handFuzeS: number | null = null;
  private pool: THREE.Group[] = [];
  private time = 0;
  constructor(private d: GrenadeDeps) {}

  /** Losowy czas zapalnika (s) z zakresu z instrukcji. */
  fuze(): number { const [a, b] = GRENADE_CFG.fuzeS; return a + (b - a) * this.d.rng(); }

  /** Prędkość i obrót w chwili wyrzutu; `twist` = przypadkowy obrót wokół pionu (rad/s). */
  private launch(dir: Vec3, own: Vec3, underhand: boolean, twist: number): { v: Vec3; w: Vec3 } {
    const C = GRENADE_CFG, l = Math.hypot(dir.x, dir.z) || 1, s = C.spinRadS * (underhand ? -0.6 : 1); // koziołkuje wokół osi poprzecznej do rzutu
    return { v: throwVelocity(dir, underhand ? C.tossMs : C.throwMs, underhand ? C.tossLiftDeg : C.liftDeg, own), w: { x: (dir.z / l) * s, y: twist, z: (-dir.x / l) * s } };
  }

  throw(pos: Vec3, dir: Vec3, own: Vec3, underhand: boolean): Grenade {
    const { v, w } = this.launch(dir, own, underhand, (this.d.rng() - 0.5) * 4), g = this.spawn(pos, v, w, this.handFuzeS ?? this.fuze());
    this.handFuzeS = null;
    return g;
  }

  throwStone(pos: Vec3, dir: Vec3, own: Vec3): void {
    const r = this.d.rng, g = new Grenade(STONE, pos, throwVelocity(dir, STONE.throwMs, STONE.liftDeg, own), { x: (r() - 0.5) * 20, y: (r() - 0.5) * 20, z: (r() - 0.5) * 20 }, Infinity);
    let mesh = this.stones.pop();
    if (!mesh) {
      mesh = new THREE.Group();
      const m = new THREE.Mesh(STONE_GEO, STONE_MAT);
      m.scale.set(1.15, 0.8, 1);
      mesh.add(m);
    }
    this.d.scene.add(mesh);
    const l: Live = { g, owner: 0, stone: true, ageS: 0, mesh, q: new THREE.Quaternion(), lastSound: -1 };
    this.live.push(l);
    this.place(l, 0);
  }
  private stones: THREE.Group[] = [];

  /**
   * Tor rzutu, gdyby granat wyleciał teraz: ta sama fizyka co po rzucie, bez skutków dla świata. Zapalnik: pozostały czas po puszczeniu łyżki,
   * inaczej najdłuższy z zakresu (prawdziwy jest losowy, więc przy długim toczeniu wybuch może nastąpić wcześniej na torze).
   */
  predict(pos: Vec3, dir: Vec3, own: Vec3, underhand: boolean): ThrowPath {
    const it = this.predictGen(pos, dir, own, underhand);
    for (;;) { const q = it.next(); if (q.done) return q.value; }
  }
  /** To samo po kawałku (przerwa co 1/60 s toru), do liczenia w budżecie klatki. */
  *predictGen(pos: Vec3, dir: Vec3, own: Vec3, underhand: boolean): Generator<void, ThrowPath> {
    const { v, w } = this.launch(dir, own, underhand, 0), g = new Grenade(GRENADE_CFG, pos, v, w, this.handFuzeS ?? GRENADE_CFG.fuzeS[1]), dt = 1 / 60;
    let last: { at: Vec3; n: Vec3; s: Surface } | null = null;
    const env: GrenadeEnv = {
      collide: this.d.collide,
      surface: (at, n) => {
        // Przy toczeniu styk jest w każdym podkroku: materiał sprawdzamy ponownie dopiero po SURFACE_M drogi albo na innej ścianie.
        if (!last || Math.hypot(at.x - last.at.x, at.y - last.at.y, at.z - last.at.z) > SURFACE_M || n.x * last.n.x + n.y * last.n.y + n.z * last.n.z < 0.9) last = { at, n, s: this.d.surface(at, n).s };
        return last.s;
      },
      onHit: (at, n, vn) => this.d.strike(g, at, n, vn, true),
    };
    const points: Vec3[] = [{ ...g.p }];
    let land: ThrowPath["land"] = null;
    for (let boom = false; !boom && !g.asleep && g.p.y > -5; ) {
      this.hitActor(g, dt);
      boom = g.step(dt, env);
      points.push({ ...g.p });
      if (!land && g.contact) land = { p: { x: g.p.x - g.contact.x * g.spec.radiusM, y: g.p.y - g.contact.y * g.spec.radiusM, z: g.p.z - g.contact.z * g.spec.radiusM }, n: { ...g.contact }, index: points.length - 1 };
      yield;
    }
    return { points, land, end: g.p.y > -5 ? { ...g.p } : null };
  }

  spawn(pos: Vec3, vel: Vec3, spin: Vec3, fuzeS: number, owner = 0): Grenade {
    const g = new Grenade(GRENADE_CFG, pos, vel, spin, fuzeS);
    let mesh = this.pool.pop();
    if (!mesh) {
      const m = grenadeMesh();
      m.ring.visible = m.spoon.visible = false;
      m.group.traverse((o) => { o.castShadow = false; }); // mapa cieni świata odświeża się co 1,5 s: cień lecącego granatu zostawałby w tyle
      mesh = m.group;
    }
    this.d.scene.add(mesh);
    const l: Live = { g, owner, stone: false, ageS: 0, mesh, q: new THREE.Quaternion(), lastSound: -1 };
    this.live.push(l);
    this.place(l, 0);
    return g;
  }

  clear(): void { for (const l of this.live) this.remove(l); this.live.length = 0; this.handFuzeS = null; }

  /** Fala innego wybuchu: prędkość nadana granatom w zasięgu. */
  blast(c: Vec3, speed: (r: number) => number): void {
    for (const { g } of this.live) {
      const dx = g.p.x - c.x, dy = g.p.y - c.y, dz = g.p.z - c.z, r = Math.hypot(dx, dy, dz);
      if (r < 1e-3 || r > 15) continue;
      const s = speed(r) / r;
      g.push({ x: dx * s, y: dy * s, z: dz * s });
    }
  }

  /** `hand` = miejsce granatu w dłoni; zwraca true, gdy wybuchł w dłoni. */
  update(dt: number, hand: () => Vec3): boolean {
    if (dt <= 0) return false;
    this.time += dt;
    let inHand = false;
    if (this.handFuzeS !== null && (this.handFuzeS -= dt) <= 0) { this.handFuzeS = null; inHand = true; this.d.explode(hand(), null, undefined, 0); }
    for (let i = this.live.length - 1; i >= 0; i--) {
      const l = this.live[i]!, g = l.g;
      this.hitActor(g, dt);
      const env: GrenadeEnv = {
        collide: this.d.collide,
        surface: (at, n) => { const q = this.d.surface(at, n); l.materialId = q.materialId; return q.s; },
        onHit: (at, n, vn) => {
          const thru = this.d.strike(g, at, n, vn, false);
          if (!thru && this.time - l.lastSound > SOUND_GAP_S) { l.lastSound = this.time; this.d.bounced(at, this.d.surface(at, n).materialId, 0.5 * g.spec.massKg * vn * vn, l.stone); }
          return thru;
        },
      };
      const boom = g.step(dt, env);
      this.place(l, dt);
      l.ageS += dt;
      if (!boom && g.p.y > -5 && !(l.stone && l.ageS > STONE.lifeS)) continue; // poza krawędzią mapy spada w pustkę: znika bez wybuchu
      this.live.splice(i, 1);
      this.remove(l);
      if (!boom) continue;
      const n = g.contact ?? (g.asleep ? { x: 0, y: 1, z: 0 } : null);
      this.d.explode({ ...g.p }, n, n ? l.materialId : undefined, l.owner);
    }
    return inHand;
  }

  /** Granat trafia w postać: prawie nie odbija się i spada przy niej. */
  private hitActor(g: Grenade, dt: number): void {
    const { p, v } = g, sp = Math.hypot(v.x, v.y, v.z);
    if (g.asleep || sp < 0.5) return;
    const d = { x: v.x / sp, y: v.y / sp, z: v.z / sp }, h = this.d.actor(p, d, sp * dt + g.spec.radiusM);
    if (h?.actor === undefined) return;
    const vn = v.x * h.normal.x + v.y * h.normal.y + v.z * h.normal.z;
    if (vn < 0) g.bounce(h.normal, vn, GRENADE_CFG.actor);
  }

  private place(l: Live, dt: number): void {
    const { p, w } = l.g, s = Math.hypot(w.x, w.y, w.z);
    if (s > 1e-6 && dt > 0) l.q.premultiply(DQ.setFromAxisAngle(AX.set(w.x / s, w.y / s, w.z / s), s * dt)).normalize();
    l.mesh.position.set(p.x, p.y, p.z);
    l.mesh.quaternion.copy(l.q);
  }
  private remove(l: Live): void { l.mesh.removeFromParent(); (l.stone ? this.stones : this.pool).push(l.mesh); }
}
