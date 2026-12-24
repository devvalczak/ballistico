import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { airOverpressurePa } from "../core";
import {
  ZOMBIE_CFG, blastZombie, createZombie, hitZombie, stepZombie,
  type StepCtx, type Zombie, type ZombieEvent, type ZombieRegion,
} from "../core/zombie";

/**
 * Zombie: model z prostopadłościanów (miednica, tułów, głowa, ręce i nogi z dwóch części) z animacją chodu, ataku, wzdrygnięcia,
 * upadku i pełzania; logika w `core/zombie.ts`. Dla balistyki każda część jest celem analitycznym z materiału `tissue` (`raycast`
 * zwraca `SurfaceHit` z `actor` = id·100 + część i grubością wzdłuż toru), więc pocisk przechodzi przez rękę, tułów i dalej w mur
 * tym samym modelem Ponceleta co przez ścianę, a energia oddana tkance trafia do strefy ciała (`onImpact`). Krew: cząstki i ślady
 * na murze za postacią i na posadzce.
 */

type PartId = "pelvis" | "torso" | "head" | "armUL" | "armLL" | "armUR" | "armLR" | "legUL" | "legLL" | "legUR" | "legLR";
interface PartDef { id: PartId; size: [number, number, number]; region: ZombieRegion; side: number; skin: boolean }
const PARTS: PartDef[] = [
  { id: "pelvis", size: [0.34, 0.2, 0.2], region: "torso", side: 0, skin: false },
  { id: "torso", size: [0.4, 0.52, 0.24], region: "torso", side: 0, skin: false },
  { id: "head", size: [0.19, 0.24, 0.22], region: "head", side: 0, skin: true },
  { id: "armUL", size: [0.1, 0.32, 0.1], region: "arm", side: 0, skin: false },
  { id: "armLL", size: [0.085, 0.32, 0.085], region: "arm", side: 0, skin: true },
  { id: "armUR", size: [0.1, 0.32, 0.1], region: "arm", side: 1, skin: false },
  { id: "armLR", size: [0.085, 0.32, 0.085], region: "arm", side: 1, skin: true },
  { id: "legUL", size: [0.15, 0.45, 0.15], region: "leg", side: 0, skin: false },
  { id: "legLL", size: [0.12, 0.47, 0.12], region: "leg", side: 0, skin: false },
  { id: "legUR", size: [0.15, 0.45, 0.15], region: "leg", side: 1, skin: false },
  { id: "legLR", size: [0.12, 0.47, 0.12], region: "leg", side: 1, skin: false },
];
const BOX = new THREE.BoxGeometry(1, 1, 1);

interface View {
  root: THREE.Group;
  hips: THREE.Group;
  joints: Record<string, THREE.Group>;
  parts: THREE.Mesh[];
  /** Odwrotności macierzy części (świat → część), ich część liniowa i macierze normalnych; liczone raz po animacji. */
  inv: THREE.Matrix4[];
  invLin: THREE.Matrix3[];
  nrm: THREE.Matrix3[];
  /** Kąt wychylenia przy upadku (0 = stoi, 1 = leży) i kierunek upadku. */
  fall: number;
  fallDir: number;
  sink: number;
  /** Macierze części policzone (świeżo dodana postać nie jest celem do pierwszej klatki). */
  ready: boolean;
  radius: number;
  center: THREE.Vector3;
}

export interface ZombieDeps {
  /** Promień w teren (bez postaci): ślady krwi na murze za trafionym i na posadzce. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  /** Czy odcinek od wybuchu do postaci przechodzi przez materiał (osłona). */
  shielded: (a: Vec3, b: Vec3) => boolean;
  rng: () => number;
}

const MAX_BLOOD = 700;
const BLOOD: [number, number, number] = [0.22, 0.015, 0.01];

export class ZombieSystem {
  readonly group = new THREE.Group();
  readonly zombies: Zombie[] = [];
  private views = new Map<number, View>();
  private nextId = 1;
  private skinMats: THREE.MeshStandardMaterial[];
  private clothMats: THREE.MeshStandardMaterial[];
  private eyeMat = new THREE.MeshStandardMaterial({ color: 0x220800, emissive: 0xffa020, emissiveIntensity: 3 });
  // Krew: pula cząstek (pozycja, prędkość, życie) narysowana jednym `Points`.
  private bloodPos = new Float32Array(MAX_BLOOD * 3);
  private bloodVel = new Float32Array(MAX_BLOOD * 3);
  private bloodLife = new Float32Array(MAX_BLOOD);
  private bloodNext = 0;
  private bloodGeo = new THREE.BufferGeometry();
  private bloodSplats = 0;
  /** Zabite przez gracza (licznik HUD). */
  kills = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(scene: THREE.Scene, private deps: ZombieDeps) {
    scene.add(this.group);
    const skins = [0x7d8a6a, 0x8a8f78, 0x6f7a5e, 0x958a76];
    const cloth = [0x3b3a33, 0x2f3540, 0x4a3b2c, 0x353b2e];
    this.skinMats = skins.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }));
    this.clothMats = cloth.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }));
    this.bloodGeo.setAttribute("position", new THREE.BufferAttribute(this.bloodPos, 3));
    this.bloodGeo.setDrawRange(0, MAX_BLOOD);
    this.bloodLife.fill(0);
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    const pts = new THREE.Points(this.bloodGeo, new THREE.PointsMaterial({ color: 0x5a0a06, size: 0.025, sizeAttenuation: true }));
    pts.frustumCulled = false;
    this.group.add(pts);
  }

  get aliveCount(): number {
    let n = 0;
    for (const z of this.zombies) if (z.mode !== "dead") n++;
    return n;
  }

  spawn(x: number, y: number, z: number): Zombie {
    const zb = createZombie(this.nextId++, x, y, z, this.deps.rng);
    this.zombies.push(zb);
    this.views.set(zb.id, this.build(zb));
    return zb;
  }

  clear(): void {
    for (const v of this.views.values()) this.group.remove(v.root);
    this.views.clear();
    this.zombies.length = 0;
    this.bloodLife.fill(0);
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    this.kills = 0;
  }

  private build(zb: Zombie): View {
    const rng = this.deps.rng;
    const skin = this.skinMats[Math.floor(rng() * this.skinMats.length)]!;
    const shirt = this.clothMats[Math.floor(rng() * this.clothMats.length)]!;
    const pants = this.clothMats[Math.floor(rng() * this.clothMats.length)]!;
    const s = 0.92 + rng() * 0.14;
    const root = new THREE.Group();
    root.scale.setScalar(s);
    const hips = new THREE.Group();
    hips.position.y = 0.95;
    root.add(hips);
    const joints: Record<string, THREE.Group> = {};
    const parts: THREE.Mesh[] = [];
    const part = (def: PartDef, parent: THREE.Object3D, offY: number, mat: THREE.Material): THREE.Mesh => {
      const m = new THREE.Mesh(BOX, mat);
      m.scale.set(...def.size);
      m.position.y = offY;
      m.castShadow = true;
      m.userData.part = parts.length;
      parent.add(m);
      parts.push(m);
      return m;
    };
    const joint = (name: string, parent: THREE.Object3D, x: number, y: number, z = 0): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      joints[name] = g;
      return g;
    };
    const byId = (id: PartId) => PARTS.find((p) => p.id === id)!;
    part(byId("pelvis"), hips, 0, pants);
    const spine = joint("spine", hips, 0, 0.08);
    part(byId("torso"), spine, 0.27, shirt);
    const neck = joint("neck", spine, 0, 0.54);
    const head = part(byId("head"), neck, 0.12, skin);
    for (const ex of [-0.05, 0.05]) {
      const eye = new THREE.Mesh(BOX, this.eyeMat);
      eye.scale.set(0.035 / 0.19, 0.02 / 0.24, 0.01 / 0.22);
      eye.position.set(ex / 0.19, 0.02 / 0.24, -0.5);
      head.add(eye);
    }
    for (const [side, sx] of [["L", -1], ["R", 1]] as const) {
      const sh = joint(`sh${side}`, spine, sx * 0.25, 0.48);
      part(byId(`armU${side}` as PartId), sh, -0.15, shirt);
      const el = joint(`el${side}`, sh, 0, -0.31);
      part(byId(`armL${side}` as PartId), el, -0.15, skin);
      const hp = joint(`hip${side}`, hips, sx * 0.1, -0.05);
      part(byId(`legU${side}` as PartId), hp, -0.22, pants);
      const kn = joint(`kn${side}`, hp, 0, -0.44);
      part(byId(`legL${side}` as PartId), kn, -0.23, pants);
    }
    this.group.add(root);
    return { root, hips, joints, parts, inv: parts.map(() => new THREE.Matrix4()), invLin: parts.map(() => new THREE.Matrix3()), nrm: parts.map(() => new THREE.Matrix3()), fall: 1, fallDir: 0, sink: 0, ready: false, radius: 1.1 * s, center: new THREE.Vector3() };
  }

  /** Krok logiki i animacja; zwraca zdarzenia (atak na gracza, śmierć, jęk). */
  update(dt: number, ctx: Omit<StepCtx, "dt" | "others">): ZombieEvent[] {
    const events: ZombieEvent[] = [];
    for (const z of this.zombies) events.push(...stepZombie(z, { ...ctx, dt, others: this.zombies }));
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i]!, v = this.views.get(z.id)!;
      this.animate(z, v, dt);
      if (z.mode === "dead" && z.t > ZOMBIE_CFG.corpseS + 3) {
        this.group.remove(v.root);
        this.views.delete(z.id);
        this.zombies.splice(i, 1);
      }
    }
    this.group.updateMatrixWorld(true);
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!;
      v.parts.forEach((p, k) => {
        v.inv[k]!.copy(p.matrixWorld).invert();
        v.invLin[k]!.setFromMatrix4(v.inv[k]!);
        v.nrm[k]!.getNormalMatrix(p.matrixWorld);
      });
      v.center.set(z.x, z.y + 0.9, z.z);
      v.ready = true;
    }
    this.stepBlood(dt);
    return events;
  }

  private animate(z: Zombie, v: View, dt: number): void {
    const J = v.joints;
    const t = z.t, ph = z.phase;
    v.root.position.set(z.x, z.y, z.z);
    v.root.rotation.set(0, z.heading, 0);
    // Upadek: 0 = stoi, 1 = leży. Wstaje z leżenia przy pojawieniu się i po powaleniu.
    let fallTarget = 0;
    if (z.mode === "dead") fallTarget = 1;
    else if (z.mode === "rise") fallTarget = Math.max(0, 1 - t / ZOMBIE_CFG.riseS);
    else if (z.mode === "down" && !z.crawl) fallTarget = t < ZOMBIE_CFG.knockdownS - 0.8 ? 1 : Math.max(0, (ZOMBIE_CFG.knockdownS - t) / 0.8);
    if (z.mode === "rise") v.fall = fallTarget;
    else v.fall += (fallTarget - v.fall) * Math.min(1, dt * (fallTarget > v.fall ? 7 : 3));
    if ((z.mode === "dead" || z.mode === "down") && z.hitT < 0.05) {
      // Pada w kierunku lotu pocisku / fali (w układzie postaci: do tyłu = +z).
      const lx = z.hitDir.x * Math.cos(z.heading) - z.hitDir.z * Math.sin(z.heading);
      const lz = z.hitDir.x * Math.sin(z.heading) + z.hitDir.z * Math.cos(z.heading);
      v.fallDir = Math.atan2(lx, lz);
    }
    const crawl = z.crawl && z.mode !== "dead";
    const lie = crawl ? 1 : v.fall;
    const ang = lie * Math.PI * 0.48;
    v.hips.position.y = 0.95 - lie * 0.82;
    v.hips.rotation.set(crawl ? -ang : ang * Math.cos(v.fallDir), 0, crawl ? 0 : -ang * Math.sin(v.fallDir));
    if (z.mode === "dead" && z.t > ZOMBIE_CFG.corpseS) v.root.position.y -= (z.t - ZOMBIE_CFG.corpseS) * 0.15; // zapada się w posadzkę
    const walk = z.mode === "walk" ? 1 : 0;
    const sw = Math.sin(ph), cw = Math.cos(ph);
    // Tułów pochylony, kołysanie na boki; wzdrygnięcie po trafieniu.
    const flinch = z.hitT < 0.3 ? (1 - z.hitT / 0.3) * 0.35 : 0;
    const hx = z.hitDir.x * Math.cos(z.heading) - z.hitDir.z * Math.sin(z.heading);
    const hz = z.hitDir.x * Math.sin(z.heading) + z.hitDir.z * Math.cos(z.heading);
    J.spine!.rotation.set(-0.22 - flinch * hz + (z.mode === "stagger" ? 0.3 : 0), 0.15 * sw * walk, 0.12 * sw * walk + flinch * hx);
    J.neck!.rotation.set(-0.2 + 0.12 * Math.sin(t * 1.7 + z.id), 0.35 * Math.sin(t * 0.6 + z.id * 2), 0.25 * Math.sin(t * 0.9 + z.id));
    // Ręce wyciągnięte przed siebie; atak: zamach w górę i cios w dół.
    // Obrót wokół x: dodatni kąt kieruje rękę (wisi w −y) do przodu postaci (−z).
    let armX = 1.35;
    if (z.mode === "attack") {
      const w = ZOMBIE_CFG.attackWindupS;
      armX = t < w ? 1.35 + 1.2 * (t / w) : 2.55 - Math.min(1, (t - w) / 0.15) * 1.9;
    }
    if (crawl) armX = 2.6 + 0.6 * sw;
    for (const [s, sx] of [["L", 1], ["R", -1]] as const) {
      const lost = (z.energy.get(`arm${s === "L" ? 0 : 1}`) ?? 0) >= ZOMBIE_CFG.regionJ.arm;
      J[`sh${s}`]!.visible = !lost;
      J[`sh${s}`]!.rotation.set(armX + 0.15 * sx * sw * walk, 0, -0.08 * sx);
      J[`el${s}`]!.rotation.set(0.25 + 0.15 * (crawl ? 1 : 0), 0, 0);
      const legLost = (z.energy.get(`leg${s === "L" ? 0 : 1}`) ?? 0) >= ZOMBIE_CFG.regionJ.leg;
      J[`kn${s}`]!.visible = !legLost;
      const lp = sx * sw;
      J[`hip${s}`]!.rotation.set(crawl ? 0.1 * lp : (0.5 * lp) * walk, 0, 0.04 * sx);
      J[`kn${s}`]!.rotation.set(-(crawl ? 0.3 : Math.max(0, 0.7 * (sx * cw)) * walk + 0.1), 0, 0); // kolano zgina łydkę do tyłu (+z)
    }
    v.parts[2]!.visible = !(z.mode === "dead" && z.cause === "głowa");
  }

  /** Najbliższe trafienie promieniem w część ciała (dla `CompositeWorld`). */
  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    const lo = this.tmp, ld = this.tmp2;
    for (const z of this.zombies) {
      const v = this.views.get(z.id);
      if (!v?.ready) continue;
      // Odrzucenie kulą wokół postaci.
      const cx = v.center.x - o.x, cy = v.center.y - o.y, cz = v.center.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      const lim = best ? best.distance : maxDist;
      if (tc < -v.radius || tc > lim + v.radius) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > v.radius * v.radius) continue;
      for (let k = 0; k < v.parts.length; k++) {
        const p = v.parts[k]!;
        if (!p.visible || !p.parent?.visible || (p.parent.parent && !p.parent.parent.visible)) continue;
        lo.set(o.x, o.y, o.z).applyMatrix4(v.inv[k]!);
        ld.set(d.x, d.y, d.z).applyMatrix3(v.invLin[k]!); // bez normalizacji: parametr toru zostaje w metrach świata
        const r = slab(lo, ld);
        if (!r) continue;
        const [t0, t1, axis, sign] = r;
        if (t0 < 0 || t0 > (best ? best.distance : maxDist)) continue;
        const nWorld = new THREE.Vector3(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0).applyMatrix3(v.nrm[k]!).normalize();
        best = {
          point: { x: o.x + d.x * t0, y: o.y + d.y * t0, z: o.z + d.z * t0 },
          normal: { x: nWorld.x, y: nWorld.y, z: nWorld.z },
          materialId: "tissue",
          distance: t0,
          thickness: Math.max(0.005, t1 - t0),
          actor: z.id * 100 + k,
        };
      }
    }
    return best;
  }

  /** Skutek trafienia (pocisk dotarł): strefa ciała dostaje energię oddaną tkance; krew. Zwraca true, gdy to było trafienie w postać. */
  onImpact(e: Extract<TraceEvent, { kind: "impact" }>, _ammo: Ammo): ZombieEvent | null {
    const code = e.hit.actor;
    if (code === undefined) return null;
    const z = this.zombies.find((q) => q.id === Math.floor(code / 100));
    const def = PARTS[code % 100];
    const p = e.hit.point, dir = e.dir;
    // Krew: rozprysk wstecz z wlotu, a przy przestrzale w przód z wylotu i ślad na murze za postacią.
    this.spray(p, { x: -dir.x * 0.6 + e.hit.normal.x, y: 0.3, z: -dir.z * 0.6 + e.hit.normal.z }, 6 + Math.min(20, e.result.energyDeposited / 40), 1.5);
    if (e.result.outcome === "penetrate") {
      const t = e.hit.thickness;
      const ex = { x: p.x + dir.x * t, y: p.y + dir.y * t, z: p.z + dir.z * t };
      this.spray(ex, { x: dir.x, y: dir.y + 0.1, z: dir.z }, 10 + Math.min(30, e.result.energyDeposited / 30), 3.5);
      const wall = this.deps.raycastField(ex, dir, 2.5);
      if (wall) this.deps.decal(new THREE.Vector3(wall.point.x, wall.point.y, wall.point.z), new THREE.Vector3(wall.normal.x, wall.normal.y, wall.normal.z), 0.05 + Math.min(0.12, e.result.energyDeposited / 8000), BLOOD);
    }
    if (!z || !def) return null;
    const ev = hitZombie(z, def.region, def.side, e.result.energyDeposited, { x: dir.x, z: dir.z });
    if (ev?.kind === "died") { this.kills++; if (z.cause === "głowa") this.spray({ x: p.x, y: p.y, z: p.z }, { x: dir.x, y: 0.6, z: dir.z }, 60, 3); }
    return ev;
  }

  /** Wybuch: nadciśnienie w odległości tułowia (Kinney–Graham, `airOverpressurePa`), za przeszkodą połowa. */
  blast(c: Vec3, energyJ: number): ZombieEvent[] {
    const out: ZombieEvent[] = [];
    for (const z of this.zombies) {
      if (z.mode === "dead") continue;
      const chest = { x: z.x, y: z.y + 1.1, z: z.z };
      const r = Math.hypot(chest.x - c.x, chest.y - c.y, chest.z - c.z);
      if (r > 30) continue;
      let pa = airOverpressurePa(energyJ, r);
      if (this.deps.shielded(c, chest)) pa *= 0.5;
      const ev = blastZombie(z, pa, { x: z.x - c.x, z: z.z - c.z });
      if (ev?.kind === "died") { this.kills++; this.spray(chest, { x: z.x - c.x, y: 0.5, z: z.z - c.z }, 40, 4); out.push(ev); }
    }
    return out;
  }

  private spray(at: Vec3, dir: Vec3, count: number, speed: number): void {
    const rng = this.deps.rng;
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    for (let i = 0; i < count; i++) {
      const k = this.bloodNext;
      this.bloodNext = (k + 1) % MAX_BLOOD;
      this.bloodPos[k * 3] = at.x; this.bloodPos[k * 3 + 1] = at.y; this.bloodPos[k * 3 + 2] = at.z;
      const s = speed * (0.3 + rng() * 0.9);
      this.bloodVel[k * 3] = (dir.x / l + (rng() - 0.5) * 0.8) * s;
      this.bloodVel[k * 3 + 1] = (dir.y / l + (rng() - 0.3) * 0.8) * s;
      this.bloodVel[k * 3 + 2] = (dir.z / l + (rng() - 0.5) * 0.8) * s;
      this.bloodLife[k] = 2.5;
    }
  }

  private stepBlood(dt: number): void {
    let splats = 0;
    const down = { x: 0, y: -1, z: 0 };
    for (let k = 0; k < MAX_BLOOD; k++) {
      if (this.bloodLife[k]! <= 0) continue;
      this.bloodLife[k]! -= dt;
      const i = k * 3;
      this.bloodVel[i + 1]! -= 9.81 * dt;
      const nx = this.bloodPos[i]! + this.bloodVel[i]! * dt, ny = this.bloodPos[i + 1]! + this.bloodVel[i + 1]! * dt, nz = this.bloodPos[i + 2]! + this.bloodVel[i + 2]! * dt;
      // Kropla na posadzce: ślad (rzadko, limit na klatkę) i koniec.
      if (this.bloodVel[i + 1]! < 0 && (k & 3) === 0) {
        const h = this.deps.raycastField({ x: this.bloodPos[i]!, y: this.bloodPos[i + 1]!, z: this.bloodPos[i + 2]! }, down, Math.max(0.02, this.bloodPos[i + 1]! - ny + 0.01));
        if (h) {
          if (splats < 4 && this.bloodSplats++ % 3 === 0) {
            this.deps.decal(new THREE.Vector3(h.point.x, h.point.y, h.point.z), new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z), 0.02 + 0.03 * Math.random(), BLOOD);
            splats++;
          }
          this.bloodLife[k] = 0;
          this.bloodPos[i + 1] = -100;
          continue;
        }
      }
      this.bloodPos[i] = nx; this.bloodPos[i + 1] = ny; this.bloodPos[i + 2] = nz;
      if (this.bloodLife[k]! <= 0) this.bloodPos[i + 1] = -100;
    }
    (this.bloodGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Promień (o + t·d) a pudełko [−0,5; 0,5]³: [t wejścia, t wyjścia, oś ściany wejścia, znak normalnej] albo null. */
function slab(o: THREE.Vector3, d: THREE.Vector3): [number, number, number, number] | null {
  let t0 = -Infinity, t1 = Infinity, axis = 0, sign = 1;
  const oa = [o.x, o.y, o.z], da = [d.x, d.y, d.z];
  for (let a = 0; a < 3; a++) {
    const oo = oa[a]!, dd = da[a]!;
    if (Math.abs(dd) < 1e-12) { if (oo < -0.5 || oo > 0.5) return null; continue; }
    let ta = (-0.5 - oo) / dd, tb = (0.5 - oo) / dd;
    let s = -1;
    if (ta > tb) { const q = ta; ta = tb; tb = q; s = 1; }
    if (ta > t0) { t0 = ta; axis = a; sign = s; }
    if (tb < t1) t1 = tb;
    if (t0 > t1) return null;
  }
  return t1 < 0 ? null : [t0, t1, axis, sign];
}
