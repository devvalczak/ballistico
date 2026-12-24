import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { airOverpressurePa, blastBodyVelocity, projectileImpulse } from "../core";
import { HUM, Ragdoll, humanoidRagdoll, type Collide, type HumPoint, type RagdollPoint } from "../core/ragdoll";
import {
  ZOMBIE_CFG, blastZombie, createZombie, hitZombie, stepZombie,
  type StepCtx, type Zombie, type ZombieEvent, type ZombieRegion,
} from "../core/zombie";
import { buildGeoms, gibGeometry, makeVariant, stumpGeometry, type ZombieGeoms } from "./zombiemodel";

/**
 * Zombie: wygląd z `zombiemodel.ts` (części ciała na stawach), animacja proceduralna z charakterem postaci (utykanie, styl rąk,
 * pochylenie, tiki głowy, szczęka przy głosie), sprężyny reakcji na trafienie (część ciała i kierunek pocisku), ragdoll po śmierci
 * i przy powaleniu (`core/ragdoll.ts`, zderzenia z polem gęstości przez `deps.collide`), odcinanie kończyn (kończyna odpada jako
 * osobny ragdoll, na ciele zostaje kikut), rozbicie głowy (odłamki), krew i dźwięki (głos, kroki, trafienia, upadek ciała).
 *
 * Balistyka: każda część ma pudełko trafień (Object3D ze skalą) i jest celem analitycznym z materiału `tissue` (`raycast` zwraca
 * `SurfaceHit` z `actor` = id·100 + część i grubością wzdłuż toru), więc pocisk przechodzi przez rękę, tułów i dalej w mur tym
 * samym modelem Ponceleta co przez ścianę. Energia oddana tkance trafia do strefy ciała (`core/zombie.ts: hitZombie`), pęd pocisku
 * (`projectileImpulse`) do ragdolla. Logika ruchu i obrażeń: `core/zombie.ts`.
 */

type PartId = "pelvis" | "torso" | "head" | "armUL" | "armLL" | "armUR" | "armLR" | "legUL" | "legLL" | "legUR" | "legLR";
interface PartDef { id: PartId; size: [number, number, number]; region: ZombieRegion; side: number; joint: string; offY: number }
const PARTS: PartDef[] = [
  { id: "pelvis", size: [0.34, 0.2, 0.2], region: "torso", side: 0, joint: "hips", offY: 0 },
  { id: "torso", size: [0.4, 0.52, 0.24], region: "torso", side: 0, joint: "spine", offY: 0.27 },
  { id: "head", size: [0.19, 0.24, 0.22], region: "head", side: 0, joint: "neck", offY: 0.12 },
  { id: "armUL", size: [0.1, 0.32, 0.1], region: "arm", side: 0, joint: "shL", offY: -0.15 },
  { id: "armLL", size: [0.085, 0.38, 0.085], region: "arm", side: 0, joint: "elL", offY: -0.18 },
  { id: "armUR", size: [0.1, 0.32, 0.1], region: "arm", side: 1, joint: "shR", offY: -0.15 },
  { id: "armLR", size: [0.085, 0.38, 0.085], region: "arm", side: 1, joint: "elR", offY: -0.18 },
  { id: "legUL", size: [0.15, 0.45, 0.15], region: "leg", side: 0, joint: "hipL", offY: -0.22 },
  { id: "legLL", size: [0.12, 0.47, 0.12], region: "leg", side: 0, joint: "knL", offY: -0.23 },
  { id: "legUR", size: [0.15, 0.45, 0.15], region: "leg", side: 1, joint: "hipR", offY: -0.22 },
  { id: "legLR", size: [0.12, 0.47, 0.12], region: "leg", side: 1, joint: "knR", offY: -0.23 },
];
/** Rodzic stawu w szkielecie (do sprawdzania, czy część wisi na odciętym stawie). */
const PARENT: Record<string, string | null> = { hips: null, spine: "hips", neck: "spine", shL: "spine", elL: "shL", shR: "spine", elR: "shR", hipL: "hips", knL: "hipL", hipR: "hips", knR: "hipR" };
/** Długości segmentów w układzie stawu (m, przed skalą postaci): bark → łokieć → dłoń, biodro → kolano → stopa. */
const SEG = { upperArm: 0.31, foreArm: 0.32, thigh: 0.44, shin: 0.43 };

export interface ZombieAudio {
  zombieVoice(at: Vec3, kind: "groan" | "snarl" | "pain" | "death", pitch?: number, tract?: number): number;
  flesh(at: Vec3, energyJ: number, head: boolean, through: boolean): void;
  zombieStep(at: Vec3, crawl: boolean, heavy?: number): void;
  bodyFall(at: Vec3, speedMs: number): void;
  sever(at: Vec3): void;
}

export interface ZombieDeps {
  /** Promień w teren (bez postaci): ślady krwi na murze za trafionym i na posadzce. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  /** Czy odcinek od wybuchu do postaci przechodzi przez materiał (osłona). */
  shielded: (a: Vec3, b: Vec3) => boolean;
  /** Zderzenie punktu ragdolla / odłamka z otoczeniem (pole gęstości). */
  collide: Collide;
  /** Pozycja słuchacza (kroki słychać tylko z bliska). */
  listener: () => Vec3;
  audio: ZombieAudio | null;
  rng: () => number;
}

interface Spring { x: number; v: number }
const SPRINGS = ["spX", "spZ", "nkX", "nkZ", "nkY", "shL", "shR", "knL", "knR", "push"] as const;
type SpringId = typeof SPRINGS[number];

/** Charakter postaci: stały przez całe „życie”, z rng przy pojawieniu się. */
interface Persona {
  limpSide: number; limp: number;
  /** 0 = obie ręce wyciągnięte, 1 = jedna wyciągnięta, 2 = obie zwisają. */
  armStyle: number; reachSide: number;
  lean: number; droop: number; tilt: number;
  pitch: number; tract: number;
}

/** Kończyna oderwana od ciała: jej staw (z częściami i pudełkami trafień) porusza mały ragdoll. */
interface Piece { root: THREE.Group; rd: Ragdoll; segs: [THREE.Object3D, number, number][]; t: number; scale: number; fallT: number }

interface View {
  root: THREE.Group;
  joints: Record<string, THREE.Group>;
  jaw: THREE.Group;
  hit: THREE.Object3D[];
  /** Część na odciętym stawie (nie jest celem). */
  cut: boolean[];
  inv: THREE.Matrix4[];
  invLin: THREE.Matrix3[];
  nrm: THREE.Matrix3[];
  stumps: Record<string, THREE.Mesh>;
  severed: Set<string>;
  pieces: Piece[];
  persona: Persona;
  springs: Record<SpringId, Spring>;
  scale: number;
  /** Upadek przy pojawieniu się i wstawaniu (0 = stoi, 1 = leży) i kierunek upadku; pełzanie (0–1). */
  fall: number; fallDir: number; crawlBlend: number;
  ragdoll: Ragdoll | null;
  ragdollKind: "dead" | "down" | null;
  fallSoundT: number;
  pooled: boolean;
  sink: number;
  voiceT: number; mouthT: number; mouthLen: number;
  twitchT: number;
  lastPhase: number;
  lastMode: string;
  bleed: { joint: string; t: number }[];
  ready: boolean;
  radius: number;
  center: THREE.Vector3;
  prevRoot: THREE.Vector3;
  vel: THREE.Vector3;
}

const MAX_BLOOD = 900;
const MAX_GIBS = 40;
const BLOOD: [number, number, number] = [0.22, 0.015, 0.01];
const VARIANTS = 8;

export class ZombieSystem {
  readonly group = new THREE.Group();
  readonly zombies: Zombie[] = [];
  private views = new Map<number, View>();
  private nextId = 1;
  private geoms: (ZombieGeoms | null)[] = new Array(VARIANTS).fill(null);
  private variants = [] as ReturnType<typeof makeVariant>[];
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 });
  private eyeMat = new THREE.MeshStandardMaterial({ color: 0x8a8060, emissive: 0xe8d890, emissiveIntensity: 1.4, roughness: 0.3 });
  private eyeGeo = new THREE.SphereGeometry(0.0105, 8, 6);
  private stumpGeo = { arm: stumpGeometry(0.045), leg: stumpGeometry(0.065), neck: stumpGeometry(0.05) };
  // Krew: pula cząstek (pozycja, prędkość, życie) narysowana jednym `Points`.
  private bloodPos = new Float32Array(MAX_BLOOD * 3);
  private bloodVel = new Float32Array(MAX_BLOOD * 3);
  private bloodLife = new Float32Array(MAX_BLOOD);
  private bloodNext = 0;
  private bloodGeo = new THREE.BufferGeometry();
  private bloodSplats = 0;
  // Odłamki czaszki: stała pula siatek (bez dodawania obiektów w trakcie gry).
  private gibs: { m: THREE.Mesh; rd: Ragdoll; life: number }[] = [];
  private gibNext = 0;
  /** Zabite przez gracza (licznik HUD). */
  kills = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private m4 = new THREE.Matrix4();

  constructor(scene: THREE.Scene, private deps: ZombieDeps) {
    scene.add(this.group);
    let s = 0x5eed;
    const vr = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < VARIANTS; i++) this.variants.push(makeVariant(vr, i));
    this.bloodGeo.setAttribute("position", new THREE.BufferAttribute(this.bloodPos, 3));
    this.bloodGeo.setDrawRange(0, MAX_BLOOD);
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    const pts = new THREE.Points(this.bloodGeo, new THREE.PointsMaterial({ color: 0x5a0a06, size: 0.022, sizeAttenuation: true }));
    pts.frustumCulled = false;
    this.group.add(pts);
    const gg = gibGeometry();
    for (let i = 0; i < MAX_GIBS; i++) {
      const m = new THREE.Mesh(gg, this.mat);
      m.visible = false;
      m.castShadow = false;
      this.group.add(m);
      this.gibs.push({ m, rd: new Ragdoll([{ x: 0, y: -100, z: 0 }], 0.012, { friction: 0.8 }), life: 0 });
    }
  }

  /** Geometrie wszystkich wariantów (ok. 15 ms na wariant): woła tryb lochów przy wejściu, żeby nie liczyć w trakcie fali. */
  prepare(): void { for (let i = 0; i < VARIANTS; i++) this.geomsOf(i); }

  private geomsOf(i: number): ZombieGeoms {
    return (this.geoms[i] ??= buildGeoms(this.variants[i]!));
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
    for (const v of this.views.values()) { this.group.remove(v.root); for (const p of v.pieces) this.group.remove(p.root); }
    this.views.clear();
    this.zombies.length = 0;
    this.bloodLife.fill(0);
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    for (const g of this.gibs) { g.life = 0; g.m.visible = false; }
    this.kills = 0;
  }

  private build(zb: Zombie): View {
    const rng = this.deps.rng;
    const G = this.geomsOf(Math.floor(rng() * VARIANTS));
    const s = 0.93 + rng() * 0.13;
    const root = new THREE.Group();
    root.scale.setScalar(s);
    const joints: Record<string, THREE.Group> = {};
    const mesh = (geo: THREE.BufferGeometry, parent: THREE.Object3D): THREE.Mesh => {
      const m = new THREE.Mesh(geo, this.mat);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const joint = (name: string, parent: THREE.Object3D, x: number, y: number, z = 0): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      joints[name] = g;
      return g;
    };
    const hips = joint("hips", root, 0, 0.95);
    mesh(G.pelvis, hips);
    const spine = joint("spine", hips, 0, 0.08);
    mesh(G.torso, spine);
    const neck = joint("neck", spine, 0, 0.54);
    mesh(G.neck, neck);
    mesh(G.head, neck);
    const jaw = new THREE.Group();
    jaw.position.set(0, 0.072, 0);
    neck.add(jaw);
    mesh(G.jaw, jaw).position.y = -0.02;
    for (const ex of [-0.034, 0.034]) {
      const e = new THREE.Mesh(this.eyeGeo, this.eyeMat);
      e.position.set(ex, 0.133, -0.079);
      neck.add(e);
    }
    for (const [side, sx] of [["L", -1], ["R", 1]] as const) {
      const sh = joint(`sh${side}`, spine, sx * 0.19, 0.46);
      mesh(G.upperArm, sh);
      const el = joint(`el${side}`, sh, 0, -SEG.upperArm);
      mesh(G.foreArm, el);
      const hp = joint(`hip${side}`, hips, sx * 0.1, -0.05);
      mesh(G.thigh, hp);
      const kn = joint(`kn${side}`, hp, 0, -SEG.thigh);
      mesh(G.shin, kn);
    }
    // Pudełka trafień (niewidoczne) w układach stawów.
    const hit = PARTS.map((def) => {
      const o = new THREE.Object3D();
      o.scale.set(...def.size);
      o.position.y = def.offY;
      joints[def.joint]!.add(o);
      return o;
    });
    // Kikuty (ukryte do odcięcia): bark i biodro na rodzicu, łokieć i kolano na segmencie wyżej, szyja na tułowiu.
    const stumps: Record<string, THREE.Mesh> = {};
    const stump = (key: string, geo: THREE.BufferGeometry, parent: THREE.Object3D, p: [number, number, number], rz: number, rx = 0): void => {
      const m = new THREE.Mesh(geo, this.mat);
      m.position.set(...p);
      m.rotation.set(rx, 0, rz);
      m.visible = false;
      parent.add(m);
      stumps[key] = m;
    };
    for (const [side, sx] of [["L", -1], ["R", 1]] as const) {
      stump(`sh${side}`, this.stumpGeo.arm, spine, [sx * 0.19, 0.46, 0], -sx * (Math.PI / 2 + 0.5));
      stump(`el${side}`, this.stumpGeo.arm, joints[`sh${side}`]!, [0, -SEG.upperArm + 0.01, 0], 0, Math.PI);
      stump(`hip${side}`, this.stumpGeo.leg, hips, [sx * 0.1, -0.08, 0], 0, Math.PI);
      stump(`kn${side}`, this.stumpGeo.leg, joints[`hip${side}`]!, [0, -SEG.thigh + 0.01, 0], 0, Math.PI);
    }
    stump("neck", this.stumpGeo.neck, spine, [0, 0.55, -0.01], 0);
    this.group.add(root);
    const persona: Persona = {
      limpSide: rng() < 0.55 ? Math.floor(rng() * 2) : -1, limp: 0.3 + rng() * 0.6,
      armStyle: Math.floor(rng() * 3), reachSide: Math.floor(rng() * 2),
      lean: 0.12 + rng() * 0.3, droop: -0.25 + rng() * 0.45, tilt: (rng() - 0.5) * 0.6,
      pitch: 0.8 + rng() * 0.45, tract: 0.88 + rng() * 0.22,
    };
    const springs = Object.fromEntries(SPRINGS.map((k) => [k, { x: 0, v: 0 }])) as Record<SpringId, Spring>;
    return {
      root, joints, jaw, hit, cut: PARTS.map(() => false),
      inv: PARTS.map(() => new THREE.Matrix4()), invLin: PARTS.map(() => new THREE.Matrix3()), nrm: PARTS.map(() => new THREE.Matrix3()),
      stumps, severed: new Set(), pieces: [], persona, springs, scale: s,
      fall: 1, fallDir: 0, crawlBlend: 0, ragdoll: null, ragdollKind: null, fallSoundT: 0, pooled: false, sink: 0,
      voiceT: 1 + rng() * 4, mouthT: 0, mouthLen: 1, twitchT: 1 + rng() * 3, lastPhase: zb.phase, lastMode: zb.mode, bleed: [],
      ready: false, radius: 1.2 * s, center: new THREE.Vector3(), prevRoot: new THREE.Vector3(zb.x, zb.y, zb.z), vel: new THREE.Vector3(),
    };
  }

  /** Krok logiki, animacja, ragdolle, dźwięki; zwraca zdarzenia (atak na gracza, śmierć). */
  update(dt: number, ctx: Omit<StepCtx, "dt" | "others">): ZombieEvent[] {
    const events: ZombieEvent[] = [];
    for (const z of this.zombies) events.push(...stepZombie(z, { ...ctx, dt, others: this.zombies }));
    for (const e of events) {
      const v = this.views.get(e.zombie.id);
      if (!v) continue;
      if (e.kind === "groan") this.say(e.zombie, v, "groan");
    }
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i]!, v = this.views.get(z.id)!;
      if (dt > 0) this.animate(z, v, dt, ctx);
      if (z.mode === "dead" && z.t > ZOMBIE_CFG.corpseS + 4) {
        this.group.remove(v.root);
        for (const p of v.pieces) this.group.remove(p.root);
        this.views.delete(z.id);
        this.zombies.splice(i, 1);
      }
    }
    this.group.updateMatrixWorld(true);
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!;
      v.hit.forEach((p, k) => {
        v.inv[k]!.copy(p.matrixWorld).invert();
        v.invLin[k]!.setFromMatrix4(v.inv[k]!);
        v.nrm[k]!.getNormalMatrix(p.matrixWorld);
      });
      if (v.ragdoll) {
        const a = v.ragdoll.point(HUM.hipL), b = v.ragdoll.point(HUM.hipR);
        v.center.set((a.x + b.x) / 2, (a.y + b.y) / 2 - v.sink, (a.z + b.z) / 2);
      } else v.center.set(z.x, z.y + 0.9, z.z);
      v.ready = true;
    }
    if (dt > 0) { this.stepBlood(dt); this.stepGibs(dt); }
    return events;
  }

  private say(z: Zombie, v: View, kind: "groan" | "snarl" | "pain" | "death"): void {
    if (v.severed.has("neck")) return;
    const len = this.deps.audio?.zombieVoice(this.headPos(z, v), kind, v.persona.pitch, v.persona.tract) ?? 0.8;
    v.mouthT = len || 0.8;
    v.mouthLen = v.mouthT;
    v.voiceT = 3 + this.deps.rng() * 7;
  }

  private headPos(z: Zombie, v: View): Vec3 {
    if (v.ragdoll) return v.ragdoll.point(HUM.head);
    return { x: z.x, y: z.y + 1.6 * v.scale * (z.crawl ? 0.3 : 1), z: z.z };
  }

  // ------------------------------------------------------------------ animacja

  private animate(z: Zombie, v: View, dt: number, ctx: Omit<StepCtx, "dt" | "others">): void {
    const P = v.persona, S = v.springs, J = v.joints, rng = this.deps.rng;
    // Sprężyny reakcji (k = 140, tłumienie ζ ≈ 0,5) i losowe tiki głowy.
    for (const k of SPRINGS) { const s = S[k]; s.v += (-140 * s.x - 12 * s.v) * dt; s.x += s.v * dt; }
    v.twitchT -= dt;
    if (v.twitchT <= 0 && z.mode !== "dead") {
      v.twitchT = 1.2 + rng() * 4;
      S.nkZ.v += (rng() - 0.5) * 9; S.nkY.v += (rng() - 0.5) * 7; S.nkX.v += (rng() - 0.5) * 5;
      if (rng() < 0.4) S[rng() < 0.5 ? "shL" : "shR"].v += (rng() - 0.5) * 8;
    }
    // Głos: jęki co kilka sekund; szczęka otwiera się w rytm głosu.
    if (z.mode !== "dead" && z.mode !== "rise") {
      v.voiceT -= dt;
      if (v.voiceT <= 0) this.say(z, v, "groan");
    }
    v.mouthT = Math.max(0, v.mouthT - dt);
    // Krwawienie z kikutów żywej postaci.
    for (let i = v.bleed.length - 1; i >= 0; i--) {
      const b = v.bleed[i]!;
      b.t -= dt;
      const st = v.stumps[b.joint];
      if (b.t <= 0 || !st) { v.bleed.splice(i, 1); continue; }
      if (rng() < dt * 12) {
        st.getWorldPosition(this.tmp);
        st.getWorldDirection(this.tmp2);
        this.spray(this.tmp, { x: this.tmp2.x * 0.3, y: 0.4, z: this.tmp2.z * 0.3 }, 3, 1.2 * Math.min(1, b.t / 2));
      }
    }
    // Prędkość postaci (do pędu ragdolla w chwili upadku).
    v.vel.set((z.x - v.prevRoot.x) / dt, 0, (z.z - v.prevRoot.z) / dt);
    v.prevRoot.set(z.x, z.y, z.z);
    if (z.mode === "dead" && !v.ragdoll) this.startRagdoll(z, v, "dead");
    // Ragdoll: martwy albo powalony.
    if (v.ragdoll) {
      this.stepRagdoll(z, v, dt, ctx);
      this.stepPieces(v, dt);
      return;
    }
    this.stepPieces(v, dt);

    const t = z.t, run = z.speed > 2 ? 1 : 0;
    v.root.position.set(z.x, z.y, z.z);
    v.root.rotation.set(0, z.heading, 0);
    // Wstawanie przy pojawieniu się i po powaleniu.
    let fallTarget = 0;
    if (z.mode === "rise") fallTarget = 1 - smoothstep(0.15, 1, t / ZOMBIE_CFG.riseS);
    else if (z.mode === "down" && !z.crawl) fallTarget = t < ZOMBIE_CFG.knockdownS - 0.9 ? 1 : Math.max(0, (ZOMBIE_CFG.knockdownS - t) / 0.9);
    if (z.mode === "rise") v.fall = fallTarget; else v.fall += (fallTarget - v.fall) * Math.min(1, dt * (fallTarget > v.fall ? 8 : 3.5));
    const crawlTarget = z.crawl ? 1 : 0;
    v.crawlBlend += (crawlTarget - v.crawlBlend) * Math.min(1, dt * 4);
    const cb = v.crawlBlend;

    // Kroki: przy każdym przejściu fazy przez wielokrotność π (stopa dotyka posadzki, pełzanie: przyciągnięcie ręką).
    const stepN = Math.floor(z.phase / Math.PI), lastN = Math.floor(v.lastPhase / Math.PI);
    if (stepN !== lastN && z.mode === "walk") {
      const L = this.deps.listener();
      if (Math.hypot(L.x - z.x, L.z - z.z) < 22) this.deps.audio?.zombieStep({ x: z.x, y: z.y + 0.05, z: z.z }, z.crawl, run ? 1.4 : 1);
    }
    v.lastPhase = z.phase;
    if (z.mode !== v.lastMode) { v.lastMode = z.mode; if (z.mode === "attack") this.say(z, v, "snarl"); }

    const moving = z.mode === "walk" ? 1 : 0;
    const ph = z.phase;
    const sp = Math.min(1, Math.max(0, (z.speed - 0.6) / 0.8));
    const A = (0.3 + 0.12 * sp + 0.25 * run) * moving;
    // Miednica: kołysanie, opadanie na chorą nogę, obrót z krokiem.
    const legPh = (s: number) => { let q = ph + s * Math.PI; if (s === P.limpSide) q -= 0.35 * P.limp * Math.sin(q); return q; };
    const onLimp = P.limpSide >= 0 ? Math.max(0, Math.sin(legPh(P.limpSide))) * P.limp : 0;
    const lie = Math.max(v.fall, cb);
    const ang = lie * Math.PI * 0.47;
    const hipsY = 0.93 + 0.025 * Math.cos(2 * ph) * moving - onLimp * 0.04 * moving;
    J.hips!.position.y = hipsY * (1 - lie) + 0.13 * lie;
    if (cb > v.fall) J.hips!.rotation.set(-ang, 0.12 * Math.sin(ph) * moving * cb, 0);
    else J.hips!.rotation.set(ang * Math.cos(v.fallDir), 0.14 * Math.sin(ph) * moving * (1 - lie), -ang * Math.sin(v.fallDir) + (0.06 * Math.cos(ph) + (P.limpSide < 0 ? 0 : (P.limpSide === 0 ? 1 : -1) * onLimp * 0.12)) * moving * (1 - lie));
    // Wypad do przodu przy ataku i odrzut od trafienia (sprężyna „push”).
    let lunge = 0;
    const flinchBack = S.push.x;

    // Tułów i głowa.
    let spX = -P.lean - 0.08 * run * moving, spY = -0.12 * Math.sin(ph) * moving, spZ = 0.05 * Math.cos(ph) * moving + P.tilt * 0.15;
    let nkX = P.droop + 0.07 * Math.sin(t * 1.3 + z.id), nkY = 0.22 * Math.sin(t * 0.45 + z.id * 2), nkZ = P.tilt + 0.08 * Math.sin(t * 0.8 + z.id);
    let jawOpen = 0.12 + 0.05 * Math.sin(t * 2.3 + z.id);
    if (v.mouthT > 0) jawOpen = Math.max(jawOpen, 0.75 * Math.sin(Math.PI * Math.min(1, (v.mouthLen - v.mouthT) / v.mouthLen)) ** 0.6);

    // Ręce: styl postaci (wyciągnięte / jedna / zwisające), atak przejmuje obie.
    const armX: number[] = [0, 0], armZ: number[] = [0, 0], elb: number[] = [0, 0];
    for (let s = 0; s < 2; s++) {
      const reach = P.armStyle === 0 || (P.armStyle === 1 && s === P.reachSide) || run === 1;
      const sw = Math.sin(legPh(1 - s));
      if (reach) { armX[s] = 1.2 + 0.12 * sw * moving + 0.06 * Math.sin(t * 2 + z.id + s); armZ[s] = 0.06; elb[s] = 0.3 + 0.1 * Math.sin(t * 1.7 + s); }
      else { armX[s] = 0.1 + 0.35 * sw * moving; armZ[s] = 0.05; elb[s] = 0.25 + 0.15 * Math.max(0, sw) * moving; }
    }
    if (z.mode === "attack") {
      const w = ZOMBIE_CFG.attackWindupS * (z.crawl ? 1.4 : 1);
      if (t < w) {
        const u = smoothstep(0, 1, t / w);
        for (let s = 0; s < 2; s++) { armX[s] = lerp(armX[s]!, 2.1, u); armZ[s] = lerp(armZ[s]!, 0.3, u); elb[s] = lerp(elb[s]!, 0.25, u); }
        spX += 0.15 * u; nkX += -0.15 * u; jawOpen = Math.max(jawOpen, 0.6 * u);
      } else {
        const q = Math.min(1, (t - w) / 0.2), back = smoothstep(0.35, 0.75, t - w);
        for (let s = 0; s < 2; s++) { armX[s] = lerp(lerp(2.1, 1.05, q), armX[s]!, back); armZ[s] = lerp(lerp(0.3, -0.12, q), armZ[s]!, back); elb[s] = lerp(lerp(0.25, 1.0, q), elb[s]!, back); }
        spX += lerp(-0.55 * Math.sin(Math.PI * Math.min(1, q * 0.8 + 0.2)), 0, back);
        nkX += lerp(0.35 * q, 0, back);
        jawOpen = Math.max(jawOpen * (1 - back), q < 0.7 ? 0.9 : 0.1);
        lunge = 0.2 * Math.sin(Math.PI * Math.min(1, q)) * (1 - back);
      }
    }
    if (z.mode === "stagger") {
      const u = Math.sin(Math.PI * Math.min(1, t / ZOMBIE_CFG.staggerS));
      spX += 0.3 * u;
      for (let s = 0; s < 2; s++) { armX[s] = armX[s]! * (1 - 0.6 * u) + 0.4 * Math.sin(t * 18 + s * 2) * u; armZ[s] = armZ[s]! + 0.4 * u; }
    }
    if (z.mode === "rise") {
      // Podnosi się z posadzki: ręce odpychają (w dół), głowa unosi się na końcu.
      const u = 1 - v.fall;
      for (let s = 0; s < 2; s++) { armX[s] = lerp(-0.6, armX[s]!, u); elb[s] = lerp(1.2, elb[s]!, u); armZ[s] = armZ[s]! + 0.3 * (1 - u); }
      nkX += 0.5 * (1 - u);
    }
    // Pełzanie: przyciąga się na zmianę rękami, nogi wloką się, głowa uniesiona.
    if (cb > 0.01) {
      for (let s = 0; s < 2; s++) {
        const c = Math.sin(ph + s * Math.PI);
        armX[s] = lerp(armX[s]!, 2.45 + 0.6 * c, cb); armZ[s] = lerp(armZ[s]!, 0.28, cb); elb[s] = lerp(elb[s]!, 0.2 + 0.8 * Math.max(0, -c), cb);
      }
      spX = lerp(spX, 0.1, cb); spY = lerp(spY, 0.15 * Math.sin(ph), cb); spZ = lerp(spZ, 0, cb);
      nkX = lerp(nkX, 0.75, cb);
    }

    J.spine!.rotation.set(spX + S.spX.x, spY, spZ + S.spZ.x);
    J.neck!.rotation.set(nkX + S.nkX.x, nkY + S.nkY.x, nkZ + S.nkZ.x);
    v.jaw.rotation.x = -jawOpen * 0.5;
    v.root.position.x += -Math.sin(z.heading) * lunge + z.hitDir.x * flinchBack * 0.15;
    v.root.position.z += -Math.cos(z.heading) * lunge + z.hitDir.z * flinchBack * 0.15;
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? "L" : "R", out = s === 0 ? -1 : 1;
      J[`sh${side}`]!.rotation.set(armX[s]! + S[`sh${side}` as SpringId].x, 0.08 * out, out * armZ[s]!);
      J[`el${side}`]!.rotation.set(elb[s]!, 0, 0);
      const lp = legPh(s);
      const limp = s === P.limpSide ? P.limp : 0;
      const hipA = A * Math.sin(lp) * (1 - 0.5 * limp);
      const swing = Math.max(0, Math.cos(lp)) ** 1.4;
      let knee = -(0.1 + (0.85 + 0.5 * run) * swing * (1 - 0.7 * limp)) * moving - 0.06;
      let hipX = hipA, hipZ = out * (0.03 + 0.1 * limp * moving), hipY = out * 0.3 * limp * moving;
      if (z.mode === "attack") { hipX = -0.25 * lunge * 3; knee = -0.3 * lunge * 3 - 0.06; }
      if (cb > 0.01) { const c = Math.sin(ph + s * Math.PI); hipX = lerp(hipX, 0.08 * c, cb); knee = lerp(knee, -0.25 - 0.35 * Math.max(0, c), cb); hipY = lerp(hipY, 0, cb); }
      if (z.mode === "rise") { hipX = lerp(1.2, hipX, 1 - v.fall); knee = lerp(-1.6, knee, 1 - v.fall); }
      J[`hip${side}`]!.rotation.set(hipX, hipY, hipZ);
      J[`kn${side}`]!.rotation.set(knee + S[`kn${side}` as SpringId].x, 0, 0);
    }
  }

  // ------------------------------------------------------------------ ragdoll

  /** Punkty ragdolla z bieżącej pozy (świat). */
  private posePoints(v: View): Record<HumPoint, RagdollPoint> {
    v.root.updateMatrixWorld(true);
    const J = v.joints, w = (o: THREE.Object3D, y = 0): RagdollPoint => { const p = o.localToWorld(new THREE.Vector3(0, y, 0)); return { x: p.x, y: p.y, z: p.z }; };
    return {
      shL: w(J.shL!), shR: w(J.shR!), hipL: w(J.hipL!), hipR: w(J.hipR!), head: w(J.neck!, 0.12),
      elL: w(J.elL!), handL: w(J.elL!, -SEG.foreArm), elR: w(J.elR!), handR: w(J.elR!, -SEG.foreArm),
      knL: w(J.knL!), footL: w(J.knL!, -SEG.shin), knR: w(J.knR!), footR: w(J.knR!, -SEG.shin),
    };
  }

  private missing(v: View): Set<HumPoint> {
    const m = new Set<HumPoint>();
    for (const side of ["L", "R"] as const) {
      if (v.severed.has(`sh${side}`)) { m.add(`el${side}`); m.add(`hand${side}`); }
      if (v.severed.has(`el${side}`)) m.add(`hand${side}`);
      if (v.severed.has(`hip${side}`)) { m.add(`kn${side}`); m.add(`foot${side}`); }
      if (v.severed.has(`kn${side}`)) m.add(`foot${side}`);
    }
    if (v.severed.has("neck")) m.add("head");
    return m;
  }

  private startRagdoll(z: Zombie, v: View, kind: "dead" | "down"): Ragdoll {
    if (v.ragdoll) { v.ragdollKind = kind; return v.ragdoll; }
    const pts = this.posePoints(v);
    const rd = humanoidRagdoll(pts, this.missing(v));
    // Prędkość z ruchu postaci (chód) w chwili upadku; nogi tracą napięcie (bez prędkości).
    const vx = v.vel.x, vz = v.vel.z;
    const lim = Math.min(1, 2.5 / (Math.hypot(vx, vz) || 1));
    for (let i = 0; i < rd.n; i++) rd.setVelocity(i, vx * lim * 0.7, 0, vz * lim * 0.7);
    v.ragdoll = rd;
    v.ragdollKind = kind;
    for (const [n, g] of Object.entries(v.joints)) if (this.onBody(v, n)) g.matrixWorldAutoUpdate = false;
    return rd;
  }

  /** Staw wisi na ciele (ani on, ani żaden staw wyżej nie jest odcięty). */
  private onBody(v: View, joint: string): boolean {
    for (let j: string | null = joint; j; j = PARENT[j] ?? null) if (v.severed.has(j) && j !== "neck") return false;
    return true;
  }

  private stepRagdoll(z: Zombie, v: View, dt: number, ctx: Omit<StepCtx, "dt" | "others">): void {
    const rd = v.ragdoll!;
    rd.step(dt, this.deps.collide);
    v.fallSoundT -= dt;
    if (rd.impactSpeed > 1.1 && v.fallSoundT <= 0) {
      v.fallSoundT = 0.25;
      const a = rd.point(HUM.hipL);
      this.deps.audio?.bodyFall(a, rd.impactSpeed);
    }
    if (z.mode === "dead" && rd.asleep && !v.pooled) {
      // Kałuża krwi pod tułowiem, gdy ciało znieruchomiało.
      v.pooled = true;
      const a = rd.point(HUM.hipL), b = rd.point(HUM.shR);
      const h = this.deps.raycastField({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 0.2, z: (a.z + b.z) / 2 }, { x: 0, y: -1, z: 0 }, 1);
      if (h) this.deps.decal(new THREE.Vector3(h.point.x, h.point.y, h.point.z), new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z), 0.28 + this.deps.rng() * 0.15, BLOOD);
    }
    if (z.mode === "dead" && z.t > ZOMBIE_CFG.corpseS) v.sink = (z.t - ZOMBIE_CFG.corpseS) * 0.12;
    this.applyRagdoll(v, rd);
    // Powalony wstaje: ragdoll kończy się na 0,9 s przed końcem powalenia, poza wraca do leżenia zgodnego z ułożeniem ciała.
    if (v.ragdollKind === "down" && (z.mode !== "down" || z.t >= ZOMBIE_CFG.knockdownS - 0.9)) {
      const hl = rd.point(HUM.hipL), hr = rd.point(HUM.hipR), hd = rd.point(HUM.head), sl = rd.point(HUM.shL), sr = rd.point(HUM.shR);
      const mx = (hl.x + hr.x) / 2, mz = (hl.z + hr.z) / 2;
      const floor = ctx.nav.floorAt(mx, mz);
      if (floor === floor) { z.x = mx; z.z = mz; z.y = floor; }
      const H = { x: hd.x - mx, z: hd.z - mz };
      // Twarzą do góry, gdy przód tułowia (−z układu) patrzy w górę.
      // Przód tułowia = −(x × góra); twarzą do góry, gdy ma składową y > 0, czyli (x × góra)_y < 0.
      const ax = sr.x - sl.x, az = sr.z - sl.z, ux = hd.x - mx, uz = hd.z - mz;
      const faceUp = az * ux - ax * uz < 0;
      if (faceUp) { z.heading = Math.atan2(H.x, H.z); v.fallDir = 0; } else { z.heading = Math.atan2(-H.x, -H.z); v.fallDir = Math.PI; }
      v.fall = 1;
      v.ragdoll = null;
      v.ragdollKind = null;
      for (const [n, g] of Object.entries(v.joints)) if (this.onBody(v, n)) g.matrixWorldAutoUpdate = true;
    }
  }

  /** Macierze stawów z punktów ragdolla (układ tułowia z czworoboku barki–biodra, kończyny z par punktów). */
  private applyRagdoll(v: View, rd: Ragdoll): void {
    const s = v.scale, J = v.joints, sink = v.sink;
    const P = (i: number) => { const p = rd.point(i); return new THREE.Vector3(p.x, p.y - sink, p.z); };
    const shL = P(HUM.shL), shR = P(HUM.shR), hipL = P(HUM.hipL), hipR = P(HUM.hipR);
    const midSh = shL.clone().add(shR).multiplyScalar(0.5), midHip = hipL.clone().add(hipR).multiplyScalar(0.5);
    const x = shR.clone().sub(shL).normalize();
    const y = midSh.clone().sub(midHip);
    y.addScaledVector(x, -y.dot(x)).normalize();
    const R = new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
    const at = (o: THREE.Object3D, pos: THREE.Vector3, basis: THREE.Matrix4) => {
      o.matrixWorld.copy(basis).scale(this.tmp.set(s, s, s)).setPosition(pos);
    };
    const off = (base: THREE.Vector3, lx: number, ly: number) => base.clone().addScaledVector(x, lx * s).addScaledVector(y, ly * s);
    const spinePos = off(midSh, 0, -0.46);
    at(J.spine!, spinePos, R);
    at(J.hips!, off(midHip, 0, 0.05), R);
    const limbBasis = (yDir: THREE.Vector3, hint: THREE.Vector3): THREE.Matrix4 => {
      const yy = yDir.clone().normalize();
      const xx = hint.clone().addScaledVector(yy, -hint.dot(yy));
      if (xx.lengthSq() < 1e-6) xx.set(yy.y, -yy.x, 0);
      xx.normalize();
      return new THREE.Matrix4().makeBasis(xx, yy, new THREE.Vector3().crossVectors(xx, yy));
    };
    if (!v.severed.has("neck")) {
      const neckPos = off(spinePos, 0, 0.54);
      at(J.neck!, neckPos, limbBasis(P(HUM.head).sub(neckPos), x));
    }
    for (const side of ["L", "R"] as const) {
      const sh = side === "L" ? shL : shR;
      if (!v.severed.has(`sh${side}`)) {
        const el = P(HUM[`el${side}`]);
        const bu = limbBasis(sh.clone().sub(el), x);
        at(J[`sh${side}`]!, sh, bu);
        if (!v.severed.has(`el${side}`)) at(J[`el${side}`]!, el, limbBasis(el.clone().sub(P(HUM[`hand${side}`])), new THREE.Vector3().setFromMatrixColumn(bu, 0)));
      }
      const hp = side === "L" ? hipL : hipR;
      if (!v.severed.has(`hip${side}`)) {
        const kn = P(HUM[`kn${side}`]);
        const bt = limbBasis(hp.clone().sub(kn), x);
        at(J[`hip${side}`]!, hp, bt);
        if (!v.severed.has(`kn${side}`)) at(J[`kn${side}`]!, kn, limbBasis(kn.clone().sub(P(HUM[`foot${side}`])), new THREE.Vector3().setFromMatrixColumn(bt, 0)));
      }
    }
  }

  // ------------------------------------------------------------------ odcinanie kończyn

  /** Odcięcie stawu: kończyna (staw z częściami) odpada jako osobny ragdoll, na ciele kikut i krwawienie. */
  private sever(z: Zombie, v: View, joint: string, impulse: Vec3): void {
    if (v.severed.has(joint)) return;
    const J = v.joints[joint];
    if (!J) return;
    v.root.updateMatrixWorld(true);
    v.severed.add(joint);
    PARTS.forEach((def, k) => { let j: string | null = def.joint; while (j) { if (j === joint) v.cut[k] = true; j = PARENT[j] ?? null; } });
    const stump = v.stumps[joint];
    if (stump) stump.visible = true;
    J.getWorldPosition(this.tmp);
    const at = { x: this.tmp.x, y: this.tmp.y, z: this.tmp.z };
    this.deps.audio?.sever(at);
    this.spray(at, { x: impulse.x, y: 0.5, z: impulse.z }, 40, 2.5);
    if (z.mode !== "dead") v.bleed.push({ joint, t: 5 });
    if (joint === "neck") { this.burstHead(v, impulse); return; }
    // Kończyna: punkty staw → środkowy → koniec (bark / łokieć / biodro / kolano).
    const arm = joint.startsWith("sh") || joint.startsWith("el");
    const side = joint.endsWith("L") ? "L" : "R";
    const chain: THREE.Object3D[] = [J];
    const subName = joint.startsWith("sh") ? `el${side}` : joint.startsWith("hip") ? `kn${side}` : null;
    if (subName && !v.severed.has(subName)) chain.push(v.joints[subName]!);
    const lens = arm ? [SEG.upperArm, SEG.foreArm] : [SEG.thigh, SEG.shin];
    const len = joint.startsWith("el") || joint.startsWith("kn") ? [lens[1]!] : lens;
    const pts: RagdollPoint[] = [];
    const wp = (o: THREE.Object3D, y: number) => { const p = o.localToWorld(new THREE.Vector3(0, y, 0)); return { x: p.x, y: p.y, z: p.z }; };
    pts.push(wp(J, 0));
    pts.push(wp(J, -len[0]!));
    if (chain.length > 1) pts.push(wp(chain[1]!, -len[1]!));
    const rd = new Ragdoll(pts, arm ? 0.045 : 0.06, { friction: 0.7 });
    for (let i = 0; i + 1 < pts.length; i++) rd.link(i, i + 1);
    const mass = arm ? 4 : 11;
    for (let i = 0; i < rd.n; i++) { rd.mass[i] = mass / rd.n; rd.setVelocity(i, impulse.x / mass + (this.deps.rng() - 0.5), impulse.y / mass + 1.2, impulse.z / mass + (this.deps.rng() - 0.5)); }
    // Przepięcie stawu z ciała do sceny (zachowuje wygląd i pudełka trafień; macierze ustawia ragdoll).
    const root = new THREE.Group();
    this.group.add(root);
    for (const o of chain) { o.removeFromParent(); root.add(o); o.matrixWorldAutoUpdate = false; }
    const segs: [THREE.Object3D, number, number][] = chain.map((o, i) => [o, i, i + 1]);
    v.pieces.push({ root, rd, segs, t: 0, scale: v.scale, fallT: 0 });
  }

  private stepPieces(v: View, dt: number): void {
    for (const p of v.pieces) {
      p.rd.step(dt, this.deps.collide);
      p.fallT -= dt;
      if (p.rd.impactSpeed > 1.2 && p.fallT <= 0) { p.fallT = 0.3; this.deps.audio?.bodyFall(p.rd.point(0), p.rd.impactSpeed * 0.4); }
      let hint = new THREE.Vector3(1, 0, 0);
      for (const [o, a, b] of p.segs) {
        const A = p.rd.point(a), B = p.rd.point(b);
        const yy = new THREE.Vector3(A.x - B.x, A.y - B.y, A.z - B.z).normalize();
        const xx = hint.clone().addScaledVector(yy, -hint.dot(yy));
        if (xx.lengthSq() < 1e-6) xx.set(yy.y, -yy.x, 0);
        xx.normalize();
        o.matrixWorld.makeBasis(xx, yy, new THREE.Vector3().crossVectors(xx, yy)).scale(this.tmp.set(p.scale, p.scale, p.scale)).setPosition(A.x, A.y - v.sink, A.z);
        hint = xx;
      }
    }
  }

  /** Rozbita głowa: odłamki czaszki (ragdolle jednopunktowe z puli) i rozprysk. */
  private burstHead(v: View, impulse: Vec3): void {
    const head = v.joints.neck!;
    head.visible = false;
    head.localToWorld(this.tmp.set(0, 0.12, 0));
    const c = { x: this.tmp.x, y: this.tmp.y, z: this.tmp.z };
    const l = Math.hypot(impulse.x, impulse.y, impulse.z) || 1;
    this.spray(c, { x: impulse.x / l, y: 0.5, z: impulse.z / l }, 120, 4);
    const rng = this.deps.rng;
    for (let i = 0; i < 10; i++) {
      const g = this.gibs[this.gibNext]!;
      this.gibNext = (this.gibNext + 1) % MAX_GIBS;
      g.rd.pos[0] = g.rd.prev[0] = c.x + (rng() - 0.5) * 0.1;
      g.rd.pos[1] = g.rd.prev[1] = c.y + (rng() - 0.5) * 0.1;
      g.rd.pos[2] = g.rd.prev[2] = c.z + (rng() - 0.5) * 0.1;
      g.rd.setVelocity(0, (impulse.x / l) * (2 + rng() * 4) + (rng() - 0.5) * 3, 1 + rng() * 3, (impulse.z / l) * (2 + rng() * 4) + (rng() - 0.5) * 3);
      g.life = 25;
      g.m.visible = true;
      g.m.scale.setScalar(0.6 + rng() * 1.2);
      g.m.rotation.set(rng() * 6, rng() * 6, rng() * 6);
    }
  }

  private stepGibs(dt: number): void {
    for (const g of this.gibs) {
      if (g.life <= 0) continue;
      g.life -= dt;
      g.rd.step(dt, this.deps.collide);
      const p = g.rd.point(0);
      g.m.position.set(p.x, p.y - (g.life < 3 ? (3 - g.life) * 0.02 : 0), p.z);
      if (!g.rd.asleep) g.m.rotation.x += dt * 8;
      if (g.life <= 0) g.m.visible = false;
    }
  }

  // ------------------------------------------------------------------ balistyka

  /** Najbliższe trafienie promieniem w część ciała (dla `CompositeWorld`). */
  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    const lo = this.tmp, ld = this.tmp2;
    for (const z of this.zombies) {
      const v = this.views.get(z.id);
      if (!v?.ready) continue;
      const cx = v.center.x - o.x, cy = v.center.y - o.y, cz = v.center.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      const lim = best ? best.distance : maxDist;
      if (tc < -v.radius || tc > lim + v.radius) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > v.radius * v.radius) continue;
      for (let k = 0; k < v.hit.length; k++) {
        if (v.cut[k]) continue;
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

  /**
   * Skutek trafienia: energia oddana tkance do strefy ciała, pęd pocisku do ragdolla (martwy / powalony) albo do sprężyn reakcji
   * (żywy), krew, dźwięk; przekroczenie progu ręki lub nogi odcina kończynę, rozbicie głowy przy dużej energii.
   */
  onImpact(e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo): ZombieEvent | null {
    const code = e.hit.actor;
    if (code === undefined) return null;
    const z = this.zombies.find((q) => q.id === Math.floor(code / 100));
    const k = code % 100;
    const def = PARTS[k];
    const p = e.hit.point, dir = e.dir, E = e.result.energyDeposited;
    const through = e.result.outcome === "penetrate";
    this.deps.audio?.flesh(p, E, def?.region === "head", through);
    // Krew: rozprysk wstecz z wlotu, a przy przestrzale w przód z wylotu i ślad na murze za postacią.
    this.spray(p, { x: -dir.x * 0.6 + e.hit.normal.x, y: 0.3, z: -dir.z * 0.6 + e.hit.normal.z }, 6 + Math.min(20, E / 40), 1.5);
    if (through) {
      const t = e.hit.thickness;
      const ex = { x: p.x + dir.x * t, y: p.y + dir.y * t, z: p.z + dir.z * t };
      this.spray(ex, { x: dir.x, y: dir.y + 0.1, z: dir.z }, 10 + Math.min(30, E / 30), 3.5);
      const wall = this.deps.raycastField(ex, dir, 2.5);
      if (wall) this.deps.decal(new THREE.Vector3(wall.point.x, wall.point.y, wall.point.z), new THREE.Vector3(wall.normal.x, wall.normal.y, wall.normal.z), 0.05 + Math.min(0.12, E / 8000), BLOOD);
    }
    if (!z || !def) return null;
    const v = this.views.get(z.id)!;
    const J = projectileImpulse(ammo.massKg, E, dir, e.result.velAfter);
    // Ciało bezwładne: pęd do najbliższego punktu ragdolla.
    if (v.ragdoll) {
      const rd = v.ragdoll;
      let bi = 0, bd = Infinity;
      for (let i = 0; i < rd.n; i++) { const q = rd.point(i); const dd = (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2; if (dd < bd) { bd = dd; bi = i; } }
      rd.impulse(bi, J.x, J.y, J.z);
    }
    const before = { arms: z.lostArms, crawl: z.crawl, alive: z.mode !== "dead" };
    const ev = hitZombie(z, def.region, def.side, E, { x: dir.x, z: dir.z });
    // Żywy: reakcja sprężyn zależna od części i kierunku (w układzie postaci: lx w prawo, lz do tyłu).
    if (before.alive) {
      const c = Math.cos(z.heading), s = Math.sin(z.heading);
      const lx = dir.x * c - dir.z * s, lz = dir.x * s + dir.z * c;
      const m = Math.min(1.6, E / 350) + 0.25;
      const S = v.springs;
      if (def.region === "head") { S.nkX.v += lz * 10 * m; S.nkZ.v -= lx * 10 * m; S.spX.v += lz * 2 * m; }
      else if (def.region === "torso") { S.spX.v += lz * 7 * m; S.spZ.v -= lx * 6 * m; S.push.v += 1.5 * m; S.nkX.v -= lz * 3 * m; }
      else if (def.region === "arm") { S[def.side === 0 ? "shL" : "shR"].v -= 12 * m * Math.sign(lz || 1); }
      else { S[def.side === 0 ? "knL" : "knR"].v -= 10 * m; S.spZ.v += (def.side === 0 ? 1 : -1) * 3 * m; }
      if (ev?.kind !== "died" && this.deps.rng() < 0.6) this.say(z, v, "pain");
    }
    // Odcięcie: ręka po przekroczeniu progu (bark lub łokieć wg trafionej części), noga przy przejściu w pełzanie.
    const joint = def.joint;
    if (def.region === "arm" && z.lostArms > before.arms) this.sever(z, v, joint, J);
    if (def.region === "leg" && z.crawl && !before.crawl) this.sever(z, v, joint, J);
    if (ev?.kind === "died") {
      this.kills++;
      const headE = z.energy.get("head") ?? 0;
      if (z.cause === "głowa" && (E >= 300 || headE >= 450)) this.sever(z, v, "neck", { x: dir.x * 3, y: 0.5, z: dir.z * 3 });
      else this.say(z, v, "death");
      const rd = this.startRagdoll(z, v, "dead");
      let bi = HUM.head as number, bd = Infinity;
      for (let i = 0; i < rd.n; i++) { const q = rd.point(i); const dd = (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2; if (dd < bd) { bd = dd; bi = i; } }
      rd.impulse(bi, J.x, J.y, J.z);
    } else if (z.mode === "down" && !z.crawl) this.startRagdoll(z, v, "down");
    return ev;
  }

  /** Wybuch: nadciśnienie w odległości tułowia (Kinney–Graham), za przeszkodą połowa; pęd ciała z `blastBodyVelocity`. */
  blast(c: Vec3, energyJ: number): ZombieEvent[] {
    const out: ZombieEvent[] = [];
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!;
      const chest = v.ragdoll ? v.ragdoll.point(HUM.shL) : { x: z.x, y: z.y + 1.1, z: z.z };
      const r = Math.hypot(chest.x - c.x, chest.y - c.y, chest.z - c.z);
      if (r > 30) continue;
      const shielded = this.deps.shielded(c, chest);
      let pa = airOverpressurePa(energyJ, r);
      if (shielded) pa *= 0.5;
      const ev = z.mode === "dead" ? null : blastZombie(z, pa, { x: z.x - c.x, z: z.z - c.z });
      if (ev?.kind === "died") { this.kills++; this.spray(chest, { x: z.x - c.x, y: 0.5, z: z.z - c.z }, 40, 4); this.say(z, v, "death"); out.push(ev); }
      if (z.mode === "dead" || (z.mode === "down" && !z.crawl)) {
        const rd = this.startRagdoll(z, v, z.mode === "dead" ? "dead" : "down");
        // Pęd od fali: prędkość ciała 70 kg o polu czołowym 0,7 m² (za osłoną połowa), kierunek od środka wybuchu, lekko w górę.
        const sp = blastBodyVelocity(energyJ, Math.max(r, 0.3), 0.7, ZOMBIE_CFG.massKg) * (shielded ? 0.5 : 1);
        for (let i = 0; i < rd.n; i++) {
          const q = rd.point(i);
          const dx = q.x - c.x, dy = q.y - c.y, dz = q.z - c.z, dl = Math.hypot(dx, dy, dz) || 1;
          rd.setVelocity(i, (dx / dl) * sp, (dy / dl) * sp * 0.5 + sp * 0.25, (dz / dl) * sp);
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ krew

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
            this.deps.decal(new THREE.Vector3(h.point.x, h.point.y, h.point.z), new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z), 0.02 + 0.03 * this.deps.rng(), BLOOD);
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

  /** Diagnostyka (devtools / testy w Chrome): tryb, ragdoll, odcięte stawy. */
  debugInfo(): { id: number; mode: string; ragdoll: string | null; asleep: boolean; severed: string[]; pieces: number }[] {
    return this.zombies.map((z) => { const v = this.views.get(z.id)!; return { id: z.id, mode: z.mode, ragdoll: v.ragdollKind, asleep: !!v.ragdoll?.asleep, severed: [...v.severed], pieces: v.pieces.length }; });
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function smoothstep(a: number, b: number, x: number): number { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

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
