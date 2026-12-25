import * as THREE from "three";
import type { Ammo, ShotTrace, TraceEvent, Vec3 } from "../core";

export type ImpactEvent = Extract<TraceEvent, { kind: "impact" }>;

interface Flight {
  mesh: THREE.Group;
  pts: THREE.Vector3[];
  /** Skumulowana długość toru do każdego punktu. */
  cum: number[];
  impacts: { dist: number; event: ImpactEvent; done: boolean; fresh: boolean }[];
  s: number;
  speed: number;
  seg: number;
  halfLen: number;
  ammo: Ammo;
  /** Kto strzelił (0 = gracz; numer zawodnika w deathmatchu). */
  owner: number;
  /** Prędkość fizyczna (m/s): do przeliczenia toru, gdy w drodze stanie ruchome ciało. */
  vel: number;
  /** Leci z prawdziwą prędkością: po przebiciu lub rykoszecie zwalnia do resztkowej. */
  real: boolean;
  retraces: number;
}

/**
 * Zaczepy lotu: tor jest policzony z góry, a ruchome ciała (spadające cegły, wahadło) przesuwają się, zanim pocisk (zwłaszcza w slow-mo)
 * do nich dotrze. `sweep` sprawdza odcinek lotu w tej klatce względem aktualnych położeń ciał, `retrace` liczy resztę toru od nowa.
 */
export interface FlightHooks {
  sweep(from: THREE.Vector3, to: THREE.Vector3): { distance: number; body: number } | null;
  retrace(from: THREE.Vector3, dir: THREE.Vector3, speedMs: number, ammo: Ammo, owner: number): ShotTrace | null;
}
const MAX_RETRACES = 4;

/** Pocisk, który zatrzymał się w scenie (wbity w materiał albo leżący). */
interface Resting {
  mesh: THREE.Group;
  /** Punkt, który musi leżeć w materiale, żeby pocisk się trzymał (czubek, tuż w głąb). */
  probe: THREE.Vector3;
  /** Liczba klatek ochrony po osadzeniu (uszkodzenie z tego samego trafienia nie zrzuca pocisku). */
  grace: number;
  halfLen: number;
}

interface Falling {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  halfLen: number;
}

/** Skala wizualna pocisku względem rzeczywistego (kula 5,56 mm byłaby niewidoczna). */
const VIS_SCALE = 3;
const Y = new THREE.Vector3(0, 1, 0);
const TMP = new THREE.Vector3();
const MAX_RESTING = 300;
const CULL_TMP = new THREE.Vector3();
const GRAVITY = 9.81;

const TIP_COLOR: Record<string, number> = { FMJ: 0xc8782a, HP: 0xb0b0b0, AP: 0x2a2a2e, SLUG: 0x8a8a92, HE: 0x4a5a3a };

interface BulletAssets {
  body: THREE.BufferGeometry;
  tip: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  bodyMat: THREE.Material;
  tipMat: THREE.Material;
  glowMat: THREE.Material;
  length: number;
}
const assetCache = new Map<string, BulletAssets>();

/** Geometrie i materiały są współdzielone między wszystkimi pociskami danej amunicji (bez alokacji na strzał). */
function assetsFor(ammo: Ammo): BulletAssets {
  const hit = assetCache.get(ammo.id);
  if (hit) return hit;
  const d = ammo.diameterM * VIS_SCALE;
  const length = d * 3.4;
  const a: BulletAssets = {
    body: new THREE.CylinderGeometry(d / 2, d / 2, length * 0.55, 14),
    tip: new THREE.ConeGeometry(d / 2, length * 0.45, 14),
    glow: new THREE.SphereGeometry(d * 1.6, 10, 10),
    bodyMat: new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.9, roughness: 0.3, emissive: 0x3a2600 }),
    tipMat: new THREE.MeshStandardMaterial({ color: TIP_COLOR[ammo.type] ?? 0xc8782a, metalness: 0.8, roughness: 0.35, emissive: 0x1a1008 }),
    // Delikatna poświata, żeby pocisk było widać z daleka w slow-mo (znika po zatrzymaniu).
    glowMat: new THREE.MeshBasicMaterial({ color: 0xffc060, transparent: true, opacity: 0.25, depthWrite: false }),
    length,
  };
  assetCache.set(ammo.id, a);
  return a;
}

/** Model pocisku: mosiężna łuska (walec) + ogiwa (stożek) w kolorze zależnym od typu amunicji. */
export function createBulletModel(ammo: Ammo): THREE.Group {
  const a = assetsFor(ammo);
  const body = new THREE.Mesh(a.body, a.bodyMat);
  body.position.y = -a.length * 0.225;
  const tip = new THREE.Mesh(a.tip, a.tipMat);
  tip.position.y = a.length * 0.275;
  const glow = new THREE.Mesh(a.glow, a.glowMat);
  glow.name = "glow";
  const g = new THREE.Group();
  g.add(body, tip, glow);
  g.userData.length = a.length;
  return g;
}

/**
 * Pociski lecące w czasie rzeczywistym po torze z symulacji. Symulacja jest policzona
 * z góry, więc fizyka jest deterministyczna, a tu tylko animujemy lot z zadaną prędkością
 * wizualną (slow-mo) i zgłaszamy zderzenia w chwili, gdy pocisk do nich dotrze. Przy
 * przebiciu pocisk leci dalej tą samą polilinią (przez ścianę i za nią).
 *
 * Pocisk zatrzymany (`stop`) zostaje w scenie w miejscu zatrzymania. Jeśli późniejsze
 * zniszczenia usuną materiał, który go trzymał, pocisk spada i leży na podłożu.
 */
export class ProjectileSystem {
  private flights: Flight[] = [];
  private resting: Resting[] = [];
  private falling: Falling[] = [];
  /** Grupa sceny ciała o danym id (pocisk wbity w ruchome ciało jedzie razem z nim). */
  bodyGroup: ((id: number) => THREE.Object3D | null) | null = null;
  /** Wbite w ruchome ciała (liczone do diagnostyki). */
  embedded = 0;

  constructor(
    private scene: THREE.Scene,
    private inBounds: (p: THREE.Vector3) => boolean,
    private isSolid: (p: THREE.Vector3) => boolean = () => true,
  ) {}

  get active(): number {
    return this.flights.length;
  }
  /** Pociski w locie: pozycja, kierunek, przebyta droga i prędkość wizualna (smugi w `render/fx.ts`). */
  *heads(): Generator<{ pos: THREE.Vector3; dir: THREE.Vector3; travelled: number; speed: number; diameterM: number }> {
    const dir = new THREE.Vector3();
    for (const f of this.flights) {
      dir.copy(Y).applyQuaternion(f.mesh.quaternion);
      yield { pos: f.mesh.position, dir, travelled: f.s, speed: f.speed, diameterM: f.ammo.diameterM };
    }
  }
  get restingCount(): number {
    return this.resting.length;
  }
  /**
   * Ukrywa leżące pociski i odłamki, które na ekranie mają mniej niż ok. 1,5 piksela (`pxPerRad` = piksele obrazu na radian).
   * Odłamki głowicy OG-7V to 300 siatek na wybuch po 2 wywołania rysowania; z kilku metrów są niewidoczne, a koszt rysowania zostaje.
   */
  cullTiny(eye: THREE.Vector3, pxPerRad: number): void {
    for (const r of this.resting) {
      const p = r.mesh.parent === this.scene ? r.mesh.position : r.mesh.getWorldPosition(CULL_TMP);
      const d = Math.max(1e-3, p.distanceTo(eye));
      r.mesh.visible = ((2 * r.halfLen) / d) * pxPerRad > 1.5;
    }
  }
  get fallingCount(): number {
    return this.falling.length;
  }

  /** Tor → punkty, długości skumulowane i trafienia (do lotu i do przeliczenia toru w locie). */
  private static unpack(trace: ShotTrace, fresh: boolean): { pts: THREE.Vector3[]; cum: number[]; impacts: Flight["impacts"] } | null {
    const pts = trace.path.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    if (pts.length < 2) return null;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
    const impacts = trace.events.flatMap((e) => {
      if (e.kind !== "impact") return [];
      const i = trace.path.indexOf(e.hit.point); // ten sam obiekt trafia do toru w symulacji
      return [{ dist: i >= 0 ? cum[i]! : 0, event: e, done: false, fresh }];
    });
    return { pts, cum, impacts };
  }

  /** `speed` = prędkość na ekranie (m/s); 0 = prawdziwa (`muzzleMs`, po trafieniach resztkowa). */
  spawn(trace: ShotTrace, ammo: Ammo, speed: number, muzzleMs: number = ammo.muzzleVelocityMs, owner = 0): void {
    const u = ProjectileSystem.unpack(trace, false);
    if (!u) return;
    const { pts, cum, impacts } = u;
    const mesh = createBulletModel(ammo);
    mesh.position.copy(pts[0]!);
    this.scene.add(mesh);
    this.flights.push({ mesh, pts, cum, impacts, s: 0, speed: speed || muzzleMs, real: speed === 0, seg: 0, halfLen: (mesh.userData.length as number) / 2, ammo, owner, vel: muzzleMs, retraces: 0 });
  }

  update(dt: number, onImpact: (e: ImpactEvent, ammo: Ammo, owner: number) => void, hooks?: FlightHooks): void {
    for (let n = this.flights.length - 1; n >= 0; n--) {
      const f = this.flights[n]!;
      const prev = f.mesh.position.clone();
      f.s += f.speed * dt;
      if (hooks && f.retraces < MAX_RETRACES) {
        const to = this.positionAt(f, Math.min(f.s, f.cum[f.cum.length - 1]!));
        // Ruchome ciało na drodze, o którym tor nie wiedział (albo które odjechało z zaplanowanego miejsca): reszta toru od nowa.
        const hit = to.distanceToSquared(prev) > 1e-10 ? hooks.sweep(prev, to) : null;
        const sPrev = f.s - f.speed * dt;
        const planned = hit && f.impacts.some((im) => !im.done && im.event.hit.body === hit.body && im.dist >= sPrev - 0.15 && im.dist <= f.s + 0.15);
        const stale = f.impacts.find((im) => !im.done && !im.fresh && im.event.hit.body !== undefined && f.s >= im.dist);
        if ((hit && !planned) || stale) {
          const dir = to.clone().sub(prev);
          if (dir.lengthSq() < 1e-12) dir.set(f.impacts[0]?.event.dir.x ?? 0, f.impacts[0]?.event.dir.y ?? 0, f.impacts[0]?.event.dir.z ?? 1);
          dir.normalize();
          const trace = hooks.retrace(prev, dir, f.vel, f.ammo, f.owner);
          const u = trace ? ProjectileSystem.unpack(trace, true) : null;
          if (!u) { this.removeFlight(n); continue; }
          f.pts = u.pts; f.cum = u.cum; f.impacts = u.impacts; f.s = 0; f.seg = 0; f.retraces++;
          continue; // od następnej klatki leci nowym torem (pierwsze trafienie zwykle tuż przed nim)
        }
      }
      for (const im of f.impacts) {
        if (!im.done && f.s >= im.dist) {
          im.done = true;
          const va = im.event.result.velAfter;
          const vAfter = Math.hypot(va.x, va.y, va.z);
          if (vAfter > 1) { f.vel = vAfter; if (f.real) f.speed = vAfter; }
          onImpact(im.event, f.ammo, f.owner);
        }
      }
      const total = f.cum[f.cum.length - 1]!;
      if (f.s >= total) {
        this.finish(n, f);
        continue;
      }
      f.mesh.position.copy(this.positionAt(f, f.s));
      while (f.seg < f.cum.length - 2 && f.cum[f.seg + 1]! < f.s) f.seg++;
      TMP.copy(f.pts[f.seg + 1]!).sub(f.pts[f.seg]!);
      if (TMP.lengthSq() > 1e-12) f.mesh.quaternion.setFromUnitVectors(Y, TMP.normalize());
      if (!this.inBounds(f.mesh.position)) this.removeFlight(n);
    }
    this.updateFalling(dt);
    for (const r of this.resting) if (r.grace > 0) r.grace--;
  }

  /** Punkt toru po przebytej drodze `s` (bez zmiany stanu lotu). */
  private positionAt(f: Flight, s: number): THREE.Vector3 {
    let seg = Math.min(f.seg, f.cum.length - 2);
    while (seg > 0 && f.cum[seg]! > s) seg--;
    while (seg < f.cum.length - 2 && f.cum[seg + 1]! < s) seg++;
    const a = f.pts[seg]!, b = f.pts[seg + 1]!;
    const segLen = f.cum[seg + 1]! - f.cum[seg]!;
    const t = segLen > 1e-9 ? (s - f.cum[seg]!) / segLen : 1;
    return new THREE.Vector3().lerpVectors(a, b, Math.min(1, Math.max(0, t)));
  }

  /**
   * Sprawdza, czy zatrzymane pociski nadal mają oparcie. Wywołuj po zniszczeniach; pocisk,
   * któremu zniknął materiał pod czubkiem, zaczyna spadać.
   */
  checkSupport(): void {
    for (let n = this.resting.length - 1; n >= 0; n--) {
      const r = this.resting[n]!;
      if (r.grace > 0 || this.isSolid(r.probe)) continue;
      this.resting.splice(n, 1);
      this.falling.push({ mesh: r.mesh, vel: new THREE.Vector3(0, 0, 0), halfLen: r.halfLen });
    }
  }

  clear(): void {
    for (let n = this.flights.length - 1; n >= 0; n--) this.removeFlight(n);
    for (const r of this.resting) this.disposeMesh(r.mesh);
    for (const f of this.falling) this.disposeMesh(f.mesh);
    this.resting = [];
    this.falling = [];
  }

  /** Ciało zniknęło (rozsypane w pył, usunięte): wbite w nie pociski wracają do sceny i spadają. */
  release(mesh: THREE.Object3D): void {
    this.scene.attach(mesh);
    mesh.userData.embedded = false;
    this.embedded = Math.max(0, this.embedded - 1);
    this.falling.push({ mesh: mesh as THREE.Group, vel: new THREE.Vector3(0, 0, 0), halfLen: (mesh.userData.halfLen as number) ?? 0.02 });
  }

  /** Koniec lotu: zatrzymany pocisk zostaje, wylatujący poza mapę znika. */
  private finish(n: number, f: Flight): void {
    const last = f.impacts[f.impacts.length - 1];
    // Pocisk z głowicą detonuje przy trafieniu: nie zostaje wbity w ścianie.
    if (f.ammo.warhead || !last || last.event.result.outcome !== "stop" || last.event.hit.chainSeg !== undefined) {
      this.removeFlight(n);
      return;
    }
    // Pocisk wbity w ruchomy kawałek należy do niego: przyczepiamy go do grupy ciała (zachowując położenie w świecie).
    const bodyId = last.event.hit.body;
    const owner = bodyId !== undefined ? this.bodyGroup?.(bodyId) ?? null : null;
    if (bodyId !== undefined && !owner) {
      this.removeFlight(n);
      return;
    }
    const { hit, result, dir } = last.event;
    const d = new THREE.Vector3(dir.x, dir.y, dir.z);
    const p = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
    // Po zatrzymaniu pocisk wraca do rzeczywistego rozmiaru (powiększenie służy tylko widoczności w locie)
    // i jest wbity w całości: ogon co najmniej tuż pod powierzchnią, czubek na głębokości zatrzymania.
    const realHalf = f.halfLen / VIS_SCALE;
    f.mesh.scale.setScalar(1 / VIS_SCALE);
    const depth = Math.max(result.tunnelDepth, realHalf * 2 + 0.002);
    const tip = p.clone().addScaledVector(d, depth);
    f.mesh.position.copy(tip.clone().addScaledVector(d, -realHalf));
    f.mesh.quaternion.setFromUnitVectors(Y, d);
    f.mesh.getObjectByName("glow")?.removeFromParent();
    const probe = tip.clone().addScaledVector(d, 0.004); // tuż w głąb od czubka
    this.flights.splice(n, 1);
    if (owner) {
      owner.updateMatrixWorld(true);
      owner.attach(f.mesh);
      f.mesh.userData.embedded = true;
      f.mesh.userData.halfLen = realHalf;
      this.embedded++;
      return;
    }
    this.resting.push({ mesh: f.mesh, probe, grace: 3, halfLen: realHalf });
    while (this.resting.length > MAX_RESTING) this.disposeMesh(this.resting.shift()!.mesh);
  }

  private updateFalling(dt: number): void {
    for (let n = this.falling.length - 1; n >= 0; n--) {
      const f = this.falling[n]!;
      f.vel.y -= GRAVITY * dt;
      const next = f.mesh.position.clone().addScaledVector(f.vel, dt);
      const below = next.clone().add(new THREE.Vector3(0, -f.halfLen * 0.5, 0));
      if (this.isSolid(below)) {
        // Leży na podłożu: kładziemy pocisk poziomo i zostaje w scenie.
        f.mesh.quaternion.setFromUnitVectors(Y, new THREE.Vector3(Math.cos(next.x * 37), 0, Math.sin(next.z * 41)).normalize());
        this.falling.splice(n, 1);
        this.resting.push({ mesh: f.mesh, probe: below.clone().add(new THREE.Vector3(0, -0.012, 0)), grace: 3, halfLen: f.halfLen });
        while (this.resting.length > MAX_RESTING) this.disposeMesh(this.resting.shift()!.mesh);
      } else if (!this.inBounds(next)) {
        this.disposeMesh(f.mesh);
        this.falling.splice(n, 1);
      } else {
        f.mesh.position.copy(next);
        f.mesh.rotateX(6 * dt);
      }
    }
  }

  private removeFlight(n: number): void {
    this.disposeMesh(this.flights[n]!.mesh);
    this.flights.splice(n, 1);
  }

  /** Zasoby są współdzielone (cache), więc usuwamy tylko obiekt ze sceny. */
  private disposeMesh(mesh: THREE.Group): void {
    this.scene.remove(mesh);
  }
}
