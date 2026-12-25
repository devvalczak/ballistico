import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { airOverpressurePa, blastBodyVelocity, projectileImpulse } from "../core";
import { BodyDoll, PART_NAMES, humanoidDoll, withCapsules, type PartName } from "../core/bodydoll";
import { Ragdoll, type Collide } from "../core/ragdoll";
import { Balance, standingBody, type ActorBody, type BluntRegion } from "../core/bodyimpact";
import { Recoil, strikeActor, type BodySolids, type HitSphere } from "../world/bodysolids";
import {
  addWorldRotation, blendPose, clipLag, clipStepped, copyPose, createPose, createWorld, localFromWorld, mirrorMap, mirrorPose, reachIk, rotQ, sampleClip, solveFk,
  type Clip, type Pose, type World,
} from "../core/skeletal";
import type { Mind } from "../core/senses";
import {
  KIND_CFG, MELEE_CFG, PLAYER_CFG, ZOMBIE_CFG, takedown, unawareOf, blastZombie, woundSoldier, createZombie, hitZombie, moveOnNav, pinZombie, dropToFloor, separateZombies, stepZombie, strikeZombie,
  type StepCtx, type Zombie, type ZombieEvent, type ZombieRegion,
} from "../core/zombie";
import { bulletDamage } from "../core/shooter";
import { STANCE_EYE } from "../core/cover";
import { LOOP_CFG } from "../core/inventory";
import gripsJson from "../../data/handposes.json";
import { ALL_SEGMENTS, MAX_WOUNDS, SEGMENTS, ZombieAssets, gibGeometry, stumpGeometry, zombieMaterial, type SegmentId, type ZombieBody, type ZombieMaterial } from "./zombiemodel";

/**
 * Zombie: skórowane ciała i klipy z mocapu (`zombiemodel.ts`, `core/skeletal.ts`). Klatka postaci: klip chodu odtwarzany w tempie
 * przebytej drogi, na nim warstwy proceduralne (reakcje na trafienia, patrzenie na gracza, ręce sięgające do gracza, atak, szczęka
 * w rytm głosu). Po śmierci, powaleniu i odstrzeleniu nogi ciało przejmuje ragdoll z brył sztywnych (`core/bodydoll.ts`), a wstawanie
 * to klip dobrany do ułożenia (na brzuchu / na plecach), wmieszany z pozy leżącej. Odcinanie kończyn: ten sam model z inną listą
 * trójkątów (maska segmentów), kikuty na obu końcach, kończyna z własnym ragdollem. Macierze kości są w układzie świata.
 *
 * Balistyka: każda część ma pudełko trafień w układzie kości i jest celem analitycznym z materiału `tissue` (`raycast` zwraca
 * `SurfaceHit` z `actor` = id·100 + część i grubością wzdłuż toru), więc pocisk przechodzi przez rękę, tułów i dalej w mur tym
 * samym modelem Ponceleta co przez ścianę. Energia oddana tkance trafia do strefy ciała (`core/zombie.ts: hitZombie`), pęd pocisku
 * (`projectileImpulse`) do ragdolla. Logika ruchu i obrażeń: `core/zombie.ts`.
 */

type PartId = "pelvis" | "torso" | "head" | "armUL" | "armLL" | "armUR" | "armLR" | "legUL" | "legLL" | "legUR" | "legLR";
interface PartDef { id: PartId; region: ZombieRegion; side: number; seg: SegmentId }
/** Kolejność = kolejność części ragdolla (`PART_NAMES`) i numer części w `SurfaceHit.actor`. */
const PARTS: PartDef[] = [
  { id: "pelvis", region: "torso", side: 0, seg: "torso" }, { id: "torso", region: "torso", side: 0, seg: "torso" }, { id: "head", region: "head", side: 0, seg: "head" },
  { id: "armUL", region: "arm", side: 0, seg: "armUL" }, { id: "armLL", region: "arm", side: 0, seg: "armLL" },
  { id: "armUR", region: "arm", side: 1, seg: "armUR" }, { id: "armLR", region: "arm", side: 1, seg: "armLR" },
  { id: "legUL", region: "leg", side: 0, seg: "legUL" }, { id: "legLL", region: "leg", side: 0, seg: "legLL" },
  { id: "legUR", region: "leg", side: 1, seg: "legUR" }, { id: "legLR", region: "leg", side: 1, seg: "legLR" },
];
/**
 * Kształt trafień kończyn: walce z półkulami od stawu do stawu (promień w m razem z ubraniem). Pudełko obejmowało też stopę i dłoń, więc
 * strzał w goleń z przodu liczył 33 cm tkanki zamiast ok. 12 cm, pocisk zostawiał całą energię i urywał kończynę jednym trafieniem.
 */
const LIMB_CAPS: Partial<Record<PartId, [string, string, number][]>> = {};
for (const S of ["L", "R"] as const) {
  LIMB_CAPS[`armU${S}`] = [[`uarm${S}`, `farm${S}`, 0.058]];
  LIMB_CAPS[`armL${S}`] = [[`farm${S}`, `hand${S}`, 0.046], [`hand${S}`, `fing${S}`, 0.042]];
  LIMB_CAPS[`legU${S}`] = [[`thigh${S}`, `shin${S}`, 0.085]];
  LIMB_CAPS[`legL${S}`] = [[`shin${S}`, `foot${S}`, 0.058], [`foot${S}`, `toe${S}`, 0.045]];
}
/** Miejsca cięcia: segmenty, które odpadają, staw, koniec kości wyznaczający kierunek, kość, na której zostaje kikut, promień (m). */
interface Cut { segs: SegmentId[]; joint: string; tip: string; host: string; r: number }
const CUTS: Partial<Record<SegmentId, Cut>> = { head: { segs: ["head"], joint: "neck", tip: "head", host: "chest", r: 0.052 } };
for (const S of ["L", "R"] as const) {
  CUTS[`armU${S}`] = { segs: [`armU${S}`, `armL${S}`], joint: `uarm${S}`, tip: `farm${S}`, host: "chest", r: 0.047 };
  CUTS[`armL${S}`] = { segs: [`armL${S}`], joint: `farm${S}`, tip: `hand${S}`, host: `uarm${S}`, r: 0.039 };
  CUTS[`legU${S}`] = { segs: [`legU${S}`, `legL${S}`], joint: `thigh${S}`, tip: `shin${S}`, host: "hips", r: 0.078 };
  CUTS[`legL${S}`] = { segs: [`legL${S}`], joint: `shin${S}`, tip: `foot${S}`, host: `thigh${S}`, r: 0.055 };
}
/** Kość → część ragdolla, która ją prowadzi. */
const DRIVER: Record<string, PartName> = { hips: "pelvis", spineA: "pelvis", spineB: "chest", chest: "chest", neck: "head", head: "head", jaw: "head", clavL: "chest", clavR: "chest" };
for (const S of ["L", "R"] as const) {
  DRIVER[`uarm${S}`] = `armU${S}`; for (const b of ["farm", "hand", "fing"]) DRIVER[`${b}${S}`] = `armL${S}`;
  DRIVER[`thigh${S}`] = `legU${S}`; for (const b of ["shin", "foot", "toe"]) DRIVER[`${b}${S}`] = `legL${S}`;
}
/** Kości, które w ragdollu zachowują ugięcie z animacji (nie mają własnej bryły). */
const FREE = ["jaw", "fingL", "fingR"]; // bez klucza w klipach
const LOOSE = ["jaw", "handL", "handR", "fingL", "fingR", "footL", "footR", "toeL", "toeR"];

export interface ZombieAudio {
  zombieVoice(at: Vec3, kind: "groan" | "snarl" | "pain" | "death" | "scream", pitch?: number, tract?: number): number;
  flesh(at: Vec3, energyJ: number, head: boolean, through: boolean): void;
  zombieStep(at: Vec3, crawl: boolean, heavy?: number): void;
  bodyFall(at: Vec3, speedMs: number): void;
  /** Pocisk w blachę pancerza. */
  plate(at: Vec3, energyJ: number): void;
  sever(at: Vec3): void;
  /** Jęk trafionego człowieka. */
  human(at: Vec3, death: boolean): void;
}

export interface ZombieDeps {
  /** Promień w teren (bez postaci): ślady krwi na murze za trafionym i na posadzce. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  /** Czy odcinek od wybuchu do postaci przechodzi przez materiał (osłona). */
  shielded: (a: Vec3, b: Vec3) => boolean;
  /** Zderzenie punktu ragdolla / odłamka z otoczeniem (pole gęstości). */
  collide: Collide;
  /** Oderwane bryły (gruz, belki) i oddanie im popędu: uderzają w zombie, a zombie w nie (`world/bodysolids.ts`). */
  bodies?: BodySolids;
  kick?: (id: number, at: Vec3, dir: Vec3, impulse: number) => void;
  /** Pozycja słuchacza (kroki słychać tylko z bliska). */
  listener: () => Vec3;
  audio: ZombieAudio | null;
  rng: () => number;
  /** Przygotowanie materiałów i tekstur na karcie (kompilacja shaderów przed pierwszą falą). */
  warm?: (o: THREE.Object3D) => void;
}

/** Reakcja na trafienie: obrót kości (oś·kąt w świecie) na sprężynie. */
const FLINCH = ["spineB", "neck", "thighL", "thighR", "shinL", "shinR", "uarmL", "uarmR", "farmL", "farmR"] as const;
type FlinchId = typeof FLINCH[number];
interface Flinch { x: [number, number, number]; v: [number, number, number] }

/** Charakter postaci: stały przez całe „życie”, z rng przy pojawieniu się. */
interface Persona {
  gait: Clip;
  /** Chód w lustrzanym odbiciu (druga wersja każdego klipu). */
  mirror: boolean;
  /** Waga sięgania rękami do gracza (0 = zwisają jak w klipie). */
  reach: [number, number];
  lean: number; tilt: number; pitch: number; tract: number;
}

/** Kończyna oderwana od ciała: ta sama geometria z innym zestawem segmentów, własny ragdoll. */
interface Piece { skin: Skin; doll: BodyDoll; root: number; stump: THREE.Mesh; cut: Cut; fallT: number }
interface Skin { mesh: THREE.SkinnedMesh; world: World }

/** Co prowadzi ciało: klip w pętli, wstawanie (klip jednorazowy) albo ragdoll. */
type Motion = "gait" | "getup" | "doll";

/** Broń w rękach uzbrojonego człowieka: model (wylot w −z, środek w zerze), długość, uniesienie do ramienia 0–1 i odrzut; po śmierci spada na ziemię. */
interface Gun { obj: THREE.Object3D; weapon: string; L: number; muzzleY: number; w: number; pitch: number; aiming: boolean; /** Wysokość oczu z postawy strzelca (m) i zamach granatem 0–1. */ eyeM: number; toss: number; tag: THREE.Sprite | null; kick: number; fall: number; right: [number, number, number]; left: [number, number, number] }
/** Kolory mundurów (liniowe): po nich odróżnia się przeciwników. */
/** Mundury drużyn: swoi (niebieskie) i przeciwnicy (czerwone). */
export const TEAM_SUIT = [5, 6] as const;
const SUITS: readonly [number, number, number][] = [[0.24, 0.29, 0.13], [0.46, 0.35, 0.2], [0.3, 0.33, 0.35], [0.14, 0.21, 0.34], [0.36, 0.2, 0.12], [0.07, 0.17, 0.5], [0.5, 0.08, 0.06]];
const GRIPS = gripsJson as unknown as Record<string, { right: { at: number[] }; hold: { at: number[] } }>;

interface View {
  gun: Gun | null;
  body: ZombieBody;
  mat: ZombieMaterial;
  skin: Skin;
  prev: Float32Array;
  scale: number;
  persona: Persona;
  mask: number;
  stumps: { mesh: THREE.Mesh; cut: Cut }[];
  pieces: Piece[];
  motion: Motion;
  clip: Clip; clipT: number; clipRate: number;
  /** Udział chodu względem stania (0–1) i czas klipu stania. */
  walk: number; idleT: number;
  pose: Pose;
  /** Poza, z której wychodzi przejście, jej waga i czas przejścia (s). */
  from: Pose; fromW: number; fromS: number;
  doll: BodyDoll | null;
  flinch: Record<FlinchId, Flinch>;
  push: { x: number; v: number };
  look: number; reachW: number;
  /** Bezwład ręki po trafieniu (0–1, lewa i prawa) i wolne miejsce na ręce przed postacią (0 = ktoś stoi tuż przed nią). */
  limp: [number, number]; room: number;
  fallSoundT: number; pooled: boolean; sink: number;
  voiceT: number; mouthT: number; mouthLen: number; twitchT: number;
  lastMode: string;
  bleed: { stump: THREE.Mesh; t: number }[];
  wound: number;
  ready: boolean;
  radius: number;
  center: THREE.Vector3;
  prevRoot: THREE.Vector3;
  balance: Balance;
  recoil: Recoil;
  /** Blachy opancerzonego: pierś, plecy, hełm. */
  armor: THREE.Mesh[];
}

/** Numer części w `SurfaceHit.actor` powiększony o tyle = trafienie w blachę tej części. */
const PLATE = 50;
const ARMORED = (z: Zombie): boolean => z.kind === "armored" || z.kind === "target";
/** Blacha 1 cm przed ciałem (ubranie, wyściółka). */
const PLATE_GAP = 0.01;
/** Oś pudełka trafień najbliższa osi `axis` pozy spoczynkowej (0 = x, 1 = góra, 2 = przód) i jej zwrot. */
const boxAxis = (basis: readonly number[], axis: number): [number, number] => {
  let q = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(basis[i * 3 + axis]!) > Math.abs(basis[q * 3 + axis]!)) q = i;
  return [q, Math.sign(basis[q * 3 + axis]!) || 1];
};
const MAX_BLOOD = 900;
const MAX_GIBS = 40;
const BLOOD: [number, number, number] = [0.13, 0.008, 0.006];
/** Odległość kamery, od której rysujemy uproszczoną siatkę (m). */
const LOD_M = [5, 11];
/** Kule uderzeń brył: kość, promień (m), strefa uderzenia tępego, strona, segment (odcięty nie zbiera uderzeń). */
const STRIKE: readonly [string, number, BluntRegion, number, SegmentId][] = [
  ["head", 0.11, "head", 0, "head"], ["chest", 0.17, "thorax", 0, "torso"], ["hips", 0.16, "abdomen", 0, "torso"], ["shinL", 0.08, "limbs", 0, "legLL"], ["shinR", 0.08, "limbs", 1, "legLR"],
];
const STAND = standingBody(ZOMBIE_CFG.massKg, ZOMBIE_CFG.heightM), LYING: ActorBody = { massKg: ZOMBIE_CFG.massKg, comM: 0, inertia: Infinity };
const smooth01 = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const smoothstep = (a: number, b: number, x: number) => smooth01((x - a) / (b - a));
const v3 = [0, 0, 0], v3b = [0, 0, 0], qc = [0, 0, 0, 1];

export class ZombieSystem {
  readonly group = new THREE.Group();
  readonly zombies: Zombie[] = [];
  private views = new Map<number, View>();
  private nextId = 1;
  private assets: ZombieAssets | null = null;
  private loading: Promise<void> | null = null;
  private bone: Record<string, number> = {};
  /** Indeks części ragdolla prowadzącej kość (kolejność kości szkieletu). */
  private driver: PartName[] = [];
  private armMask!: Float32Array;
  private mirror!: Int16Array;
  /** Kapsuły ciał do zderzeń ragdolli między sobą (7 liczb na kapsułę) i zakres każdej postaci. */
  private caps = new Float64Array(7 * 11 * 64);
  private capOf = new Map<number, [number, number]>();
  private near = new Float64Array(7 * 11 * 24);
  private tmpPose!: Pose;
  private dummyBones: THREE.Bone[] = [];
  private stumpMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0 });
  private armorMat = new THREE.MeshStandardMaterial({ color: 0x3b3f42, roughness: 0.55, metalness: 0.75 });
  private targetMat = new THREE.MeshStandardMaterial({ color: 0x5a1712, roughness: 0.5, metalness: 0.7 });
  private plateGeo = plateGeometry();
  private helmetGeo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  private stumpGeo = new Map<number, THREE.BufferGeometry>();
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

  constructor(scene: THREE.Scene, private deps: ZombieDeps) {
    scene.add(this.group);
    this.bloodGeo.setAttribute("position", new THREE.BufferAttribute(this.bloodPos, 3));
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    const pts = new THREE.Points(this.bloodGeo, new THREE.PointsMaterial({ color: 0x3a0504, size: 0.014, sizeAttenuation: true, map: dropTexture(), alphaTest: 0.5 }));
    pts.frustumCulled = false;
    this.group.add(pts);
    const gg = [0, 1, 2, 3].map((i) => gibGeometry(i + 1));
    for (let i = 0; i < MAX_GIBS; i++) {
      const m = new THREE.Mesh(gg[i % gg.length]!, this.stumpMat);
      m.visible = false;
      this.group.add(m);
      this.gibs.push({ m, rd: new Ragdoll([{ x: 0, y: -100, z: 0 }], 0.012, { friction: 0.8 }), life: 0 });
    }
  }

  /** Modele i klipy wczytane: dopiero wtedy wolno wołać `spawn`. */
  get ready(): boolean { return !!this.assets; }

  /** Wczytanie modeli, tekstur i klipów (raz; woła tryb lochów przy wejściu). */
  prepare(): Promise<void> {
    return (this.loading ??= ZombieAssets.load("/models/zombies/").then((a) => {
      const n = a.rig.bones.length;
      a.rig.bones.forEach((b, i) => { this.bone[b] = i; });
      this.driver = a.rig.bones.map((b) => DRIVER[b]!);
      this.armMask = Float32Array.from(a.rig.bones, (b) => (/^(uarm|farm|hand|fing|clav)/.test(b) ? 1 : /^(spine|chest|neck|head)/.test(b) ? 0.6 : 0));
      this.tmpPose = createPose(n);
      this.mirror = mirrorMap(a.rig);
      this.dummyBones = a.rig.bones.map(() => new THREE.Bone());
      if (this.deps.warm) {
        const g = new THREE.Group();
        for (const b of a.bodies) g.add(this.makeSkin(a, b, zombieMaterial(b, 1, 1)).mesh);
        g.add(new THREE.Mesh(this.stump(0.05), this.stumpMat));
        this.deps.warm(g);
      }
      this.assets = a;
    }).catch((e: unknown) => { this.loading = null; throw e; }));
  }

  private stump(r: number): THREE.BufferGeometry {
    let g = this.stumpGeo.get(r);
    if (!g) this.stumpGeo.set(r, (g = stumpGeometry(r)));
    return g;
  }

  get aliveCount(): number {
    let n = 0;
    for (const z of this.zombies) if (z.mode !== "dead") n++;
    return n;
  }

  /** `mind`: świadomość na starcie (domyślnie od razu goni); śpiące leży, a czuwające stoi bez wstawania z ziemi. */
  spawn(x: number, y: number, z: number, o: { mind?: Mind; runChance?: number; kind?: "armored" | "screamer" | "target" | "soldier" | null; gun?: THREE.Object3D | null; weapon?: string; /** Kolor munduru (`SUITS`) i znacznik swojego nad głową. */ suit?: number; mate?: boolean } = {}): Zombie | null {
    if (!this.assets) return null;
    const zb = createZombie(this.nextId++, x, y, z, this.deps.rng, undefined, o.runChance, o.kind ?? null);
    if (o.mind) zb.mind = o.mind;
    if (zb.mind.state !== "sleep" && zb.mind.state !== "chase") zb.mode = "walk";
    this.zombies.push(zb);
    const v = this.build(zb, this.assets);
    this.views.set(zb.id, v);
    if (o.suit !== undefined) v.mat.suit.value.set(...SUITS[o.suit % SUITS.length]!, 1);
    if (o.gun && o.weapon) this.arm(v, o.gun, o.weapon, o.mate === true);
    return zb;
  }

  private arm(v: View, obj: THREE.Object3D, weapon: string, mate: boolean): void {
    const b = new THREE.Box3().setFromObject(obj), g = GRIPS[weapon]!.right.at, l = GRIPS[weapon]!.hold.at;
    obj.traverse((o) => { o.castShadow = true; });
    obj.visible = false;
    this.group.add(obj);
    let tag: THREE.Sprite | null = null;
    if (mate) { tag = new THREE.Sprite(tagMaterial()); tag.scale.set(0.028, 0.022, 1); tag.renderOrder = 20; this.group.add(tag); }
    v.gun = { obj, weapon, L: b.max.z - b.min.z, muzzleY: b.min.y + 0.8 * (b.max.y - b.min.y), w: 0, pitch: 0, aiming: false, eyeM: STANCE_EYE.stand, toss: 0, tag, kick: 0, fall: -1, right: [g[0]!, g[1]!, g[2]!], left: [l[0]!, l[1]!, l[2]!] };
  }
  /** Dokąd celuje uzbrojony człowiek (rad w górę) i czy ma broń przy ramieniu. */
  setAim(id: number, pitch: number, aiming: boolean, eyeM: number = STANCE_EYE.stand, toss = 0): void { const g = this.views.get(id)?.gun; if (g) { g.pitch = pitch; g.aiming = aiming; g.eyeM = eyeM; g.toss = toss; } }
  recoil(id: number): void { const g = this.views.get(id)?.gun; if (g) g.kick = 1; }
  /** Wylot lufy w świecie; null, gdy postać nie ma broni. */
  muzzle(id: number): Vec3 | null {
    const g = this.views.get(id)?.gun;
    if (!g?.obj.visible) return null;
    const p = new THREE.Vector3(0, g.muzzleY, -g.L / 2).applyQuaternion(g.obj.quaternion).add(g.obj.position);
    return { x: p.x, y: p.y, z: p.z };
  }

  clear(): void {
    for (const v of this.views.values()) this.drop(v);
    this.views.clear();
    this.zombies.length = 0;
    this.bloodLife.fill(0);
    for (let i = 0; i < MAX_BLOOD; i++) this.bloodPos[i * 3 + 1] = -100;
    for (const g of this.gibs) { g.life = 0; g.m.visible = false; }
    this.kills = 0;
  }

  private drop(v: View): void {
    const skin = (s: Skin) => { this.group.remove(s.mesh); s.mesh.skeleton.dispose(); };
    skin(v.skin);
    for (const s of v.stumps) this.group.remove(s.mesh);
    for (const m of v.armor) this.group.remove(m);
    if (v.gun) { this.group.remove(v.gun.obj); if (v.gun.tag) this.group.remove(v.gun.tag); }
    for (const p of v.pieces) { skin(p.skin); this.group.remove(p.stump); }
    v.mat.dispose();
  }

  /** Siatka skórowana z macierzami kości wpisywanymi wprost (układ świata, macierz obiektu jednostkowa). */
  private makeSkin(a: ZombieAssets, body: ZombieBody, mat: ZombieMaterial, mask = ALL_SEGMENTS): Skin {
    const mesh = new THREE.SkinnedMesh(a.geometry(body, 0, mask), mat);
    const sk = new THREE.Skeleton(this.dummyBones, this.dummyBones.map(() => new THREE.Matrix4()));
    sk.computeBoneTexture();
    sk.update = () => {};
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(sk, new THREE.Matrix4());
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -100, 0), 1.4);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    return { mesh, world: createWorld(this.dummyBones.length) };
  }

  private build(zb: Zombie, a: ZombieAssets): View {
    const rng = this.deps.rng, n = a.rig.bones.length;
    const body = a.bodies[Math.floor(rng() * a.bodies.length)]!;
    const K = zb.kind === "armored" || zb.kind === "screamer" || zb.kind === "target" ? KIND_CFG[zb.kind] : null;
    const s = K ? K.scale * (0.98 + rng() * 0.04) : 0.94 + rng() * 0.12;
    const mat = zombieMaterial(body, rng() * 40, 0.82 + rng() * 0.3);
    if (zb.kind === "screamer") mat.color.setRGB(1.5, 1.42, 1.3); // blady: widać go z daleka
    const human = zb.kind === "soldier";
    if (human) mat.suit.value.set(...SUITS[zb.id % 5]!, 1);
    const skin = this.makeSkin(a, body, mat);
    this.group.add(skin.mesh);
    const armor = ARMORED(zb) ? [this.plateGeo, this.plateGeo, this.helmetGeo].map((g) => {
      const m = new THREE.Mesh(g, zb.kind === "target" ? this.targetMat : this.armorMat);
      m.matrixAutoUpdate = false; m.castShadow = true; m.frustumCulled = false; m.visible = false;
      this.group.add(m);
      return m;
    }) : [];
    const pick = human || zb.speed > 2 ? ["run"] : zb.speed > 0.95 ? ["hurry"] : zb.speed > 0.75 ? ["drunk", "hurry"] : ["shamble", "shamble2", "limp"];
    const gait = a.clips.get(pick[Math.floor(rng() * pick.length)]!)!;
    const style = rng(), side = rng() < 0.5 ? 0 : 1;
    const both = 0.75 + rng() * 0.25;
    const flinch = Object.fromEntries(FLINCH.map((k) => [k, { x: [0, 0, 0], v: [0, 0, 0] }])) as unknown as Record<FlinchId, Flinch>;
    const getup = a.clips.get(rng() < 0.6 ? "getupFront" : "getupBack")!;
    return {
      gun: null, body, mat, skin, prev: new Float32Array(n * 3), scale: s, mask: ALL_SEGMENTS, stumps: [], pieces: [],
      persona: {
        gait, mirror: !human && rng() < 0.5, reach: style < 0.45 ? [both, both] : style < 0.75 ? (side ? [0.1, both] : [both, 0.1]) : [0.12, 0.12],
        lean: human ? 0.08 : 0.05 + rng() * 0.2, tilt: human ? 0 : (rng() - 0.5) * 0.5, pitch: 0.8 + rng() * 0.45, tract: 0.88 + rng() * 0.22,
      },
      motion: "getup", clip: getup, clipT: 0, clipRate: getup.duration / ZOMBIE_CFG.riseS, walk: 0, idleT: rng() * 5,
      pose: createPose(n), from: createPose(n), fromW: 0, fromS: 0.3, doll: null, flinch, push: { x: 0, v: 0 }, look: 0, reachW: 0, limp: [0, 0], room: 1,
      fallSoundT: 0, pooled: false, sink: 0, voiceT: 1 + rng() * 4, mouthT: 0, mouthLen: 1, twitchT: 1 + rng() * 3, lastMode: zb.mode, bleed: [], wound: 0,
      ready: false, radius: 1.25 * s, center: new THREE.Vector3(), balance: new Balance(STAND), recoil: new Recoil(), armor, prevRoot: new THREE.Vector3(zb.x, zb.y, zb.z),
    };
  }

  /** Krok logiki, animacja, ragdolle, dźwięki; zwraca zdarzenia (atak na gracza, śmierć). */
  update(dt: number, ctx: Omit<StepCtx, "dt" | "others">, alerts: readonly Zombie[] = []): ZombieEvent[] {
    const events: ZombieEvent[] = alerts.map((zombie) => ({ kind: "alert", zombie }));
    for (const z of this.zombies) events.push(...stepZombie(z, { ...ctx, dt, others: this.zombies }));
    if (dt > 0) this.strikes(dt, events, ctx.nav);
    if (dt > 0) { for (const z of this.zombies) if (z.mode !== "dead" && z.mode !== "down" && z.mode !== "rise") dropToFloor(z, ctx.nav, dt); separateZombies(this.zombies, ctx.nav, ctx.playerAlive ? ctx.player : null, dt); this.collectCapsules(); }
    for (const e of events) {
      const v = this.views.get(e.zombie.id);
      if (v && e.kind === "groan") this.say(v, "groan");
      if (v && e.kind === "alert" && !e.zombie.screamT) this.say(v, "snarl");
      if (v && e.kind === "scream") this.say(v, "scream");
    }
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i]!, v = this.views.get(z.id)!;
      // Śpiące leży bez ruchu: po ułożeniu pozy nie liczymy jej co klatkę.
      const asleep = z.mode === "rise" && z.mind.state === "sleep";
      if (dt > 0 && !(asleep && v.ready && z.hitT > 1.5)) this.animate(z, v, dt, ctx);
      this.present(v);
      if (v.gun && dt > 0 && v.motion === "doll") this.dropGun(v, v.gun, dt, ctx.nav);
      if (z.mode === "dead" && z.t > ZOMBIE_CFG.corpseS + 4) {
        this.drop(v);
        this.views.delete(z.id);
        this.zombies.splice(i, 1);
      }
    }
    if (dt > 0) { this.stepBlood(dt); this.stepGibs(dt); }
    return events;
  }

  /** Bryły uderzające w zombie w tej klatce: popęd, utrata równowagi, śmierć albo złamana noga; leżący pod ciężarem nie wstaje. */
  private strikes(dt: number, events: ZombieEvent[], nav: StepCtx["nav"]): void {
    const B = this.deps.bodies, kick = this.deps.kick;
    if (!B || !kick || B.list.length === 0) return;
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!;
      if (!v.ready || v.sink > 0) continue;
      v.balance.step(dt);
      const rc = v.recoil;
      rc.step(dt);
      if (!v.doll && Math.abs(rc.x) + Math.abs(rc.z) > 1e-3) moveOnNav(z, rc.x * dt, rc.z * dt, nav, ZOMBIE_CFG.radiusM);
      if (!B.list.some((b) => v.center.distanceToSquared(this.tmp.set(b.pose.com.x, b.pose.com.y, b.pose.com.z)) < (2.5 + (b.pose.radius ?? 0)) ** 2)) continue;
      const s = v.scale;
      const spheres: HitSphere[] = STRIKE.filter(([, , , , seg]) => v.mask & bit(seg)).map(([bone, r, region, side]) => ({ p: this.bonePos(v, bone), r: r * s, region, side }));
      spheres[0]!.p.y += v.doll ? 0 : 0.09 * s;
      if (z.mode === "down") pinZombie(z, Math.max(...spheres.slice(0, 3).map((q) => B.pressing(q.p, q.r + 0.03))));
      // Idący napiera na bryłę własną prędkością, leżącego prowadzi ragdoll.
      const h = z.heading, sp = z.mode === "walk" && !v.doll ? z.speed : 0, u = { x: -Math.sin(h) * sp, y: 0, z: -Math.cos(h) * sp };
      for (const q of strikeActor(B, spheres, z.y, v.doll ? LYING : STAND, u, rc, dt, kick)) {
        const was = z.mode, bal = v.doll ? "stand" : v.balance.hit(q.impulse * Math.hypot(q.dir.x, q.dir.z), q.heightM);
        const ev = strikeZombie(z, q.region, q.side, q.energyJ, this.deps.rng(), bal, q.dir);
        if (ev) { this.kills++; events.push(ev); this.say(v, "death"); this.spray(q.at, { x: q.dir.x, y: 0.4, z: q.dir.z }, 14, 1.6); }
        else if (q.energyJ > 15 && was !== "dead" && this.deps.rng() < 0.5) this.say(v, "pain");
        if (q.energyJ > 15) this.deps.audio?.bodyFall(q.at, Math.min(6, Math.sqrt(q.energyJ) / 4));
        const down = (z.mode as string) === "dead" || z.mode === "down";
        if (down && !v.doll) this.startDoll(z, v, dt);
        if (v.doll) {
          v.doll.wake();
          const i = v.doll.index(q.region === "head" ? "head" : q.region === "thorax" ? "chest" : q.region === "abdomen" ? "pelvis" : q.side ? "legLR" : "legLL");
          v.doll.impulse(i < 0 ? v.doll.index("chest") : i, q.at, q.dir.x * q.impulse, q.dir.y * q.impulse, q.dir.z * q.impulse);
        } else {
          const l = 0.02 * q.impulse, f = v.flinch[q.region === "head" ? "neck" : "spineB"].v;
          f[0] += q.dir.z * Math.min(8, l * 8); f[2] -= q.dir.x * Math.min(8, l * 8);
        }
      }
    }
  }

  /** Kapsuły wszystkich ciał z początku klatki: leżące w całości, stojące biodra–szyja i nogi (o nie opiera się padający). */
  private collectCapsules(): void {
    this.capOf.clear();
    let n = 0;
    const c = this.caps, cap = c.length / 7;
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!, start = n;
      if (!v.ready || v.sink > 0) continue;
      if (v.doll) for (let i = 0; i < v.doll.n && n < cap; i++) v.doll.capsule(i, c, n++ * 7);
      else if (!z.crawl && v.motion === "gait") {
        for (const [a, b, r] of STANDING) {
          if (n >= cap) break;
          const p = v.skin.world.p, i = this.bone[a]! * 3, k = this.bone[b]! * 3, o = n++ * 7;
          for (let q = 0; q < 3; q++) { c[o + q] = p[i + q]!; c[o + 3 + q] = p[k + q]!; }
          c[o + 6] = r * v.scale;
        }
      }
      if (n > start) this.capOf.set(z.id, [start, n]);
    }
  }

  /** Otoczenie ragdolla postaci: pole gęstości i kapsuły ciał w zasięgu 2 m. */
  private bodyCollide(z: Zombie, v: View): Collide {
    let n = 0;
    const lim = this.near.length / 7, h = v.center;
    for (const o of this.zombies) {
      const r = this.capOf.get(o.id), w = this.views.get(o.id)!;
      if (o === z || !r || w.center.distanceToSquared(h) > 4) continue;
      const m = Math.min(r[1] - r[0], lim - n);
      if (m <= 0) break;
      this.near.set(this.caps.subarray(r[0] * 7, (r[0] + m) * 7), n * 7);
      n += m;
    }
    const env = withCapsules(this.deps.collide, this.near, n);
    return this.deps.bodies?.list.length ? this.deps.bodies.collide(env) : env;
  }

  private say(v: View, kind: "groan" | "snarl" | "pain" | "death" | "scream"): void {
    if (v.gun) { if (kind === "pain" || kind === "death") this.deps.audio?.human(this.bonePos(v, "head"), kind === "death"); return; } // człowiek nie warczy
    if (!(v.mask & bit("head"))) return;
    const len = this.deps.audio?.zombieVoice(this.bonePos(v, "head"), kind, v.persona.pitch, v.persona.tract) ?? 0.8;
    v.mouthT = len || 0.8;
    v.mouthLen = v.mouthT;
    v.voiceT = 3 + this.deps.rng() * 7;
  }

  private bonePos(v: View, b: string): Vec3 {
    const i = this.bone[b]! * 3, p = v.skin.world.p;
    return { x: p[i]!, y: p[i + 1]!, z: p[i + 2]! };
  }

  // ------------------------------------------------------------------ animacja

  private animate(z: Zombie, v: View, dt: number, ctx: Omit<StepCtx, "dt" | "others">): void {
    const a = this.assets!, rng = this.deps.rng, P = v.persona, W = v.skin.world;
    v.prev.set(W.p);
    for (const k of FLINCH) {
      const f = v.flinch[k];
      for (let i = 0; i < 3; i++) { f.v[i] = f.v[i]! + (-70 * f.x[i]! - 9 * f.v[i]!) * dt; f.x[i] = Math.max(-1.2, Math.min(1.2, f.x[i]! + f.v[i]! * dt)); }
    }
    v.push.v += (-60 * v.push.x - 11 * v.push.v) * dt; v.push.x += v.push.v * dt;
    if (z.mode !== "dead" && !v.gun && (v.twitchT -= dt) <= 0) {
      v.twitchT = 1.2 + rng() * 4;
      for (let i = 0; i < 3; i++) v.flinch.neck.v[i] = v.flinch.neck.v[i]! + (rng() - 0.5) * 6;
      if (rng() < 0.4) v.flinch[rng() < 0.5 ? "uarmL" : "uarmR"].v[0] += (rng() - 0.5) * 7;
    }
    if (z.mode !== "dead" && z.mode !== "rise" && (v.voiceT -= dt) <= 0) this.say(v, "groan");
    v.mouthT = Math.max(0, v.mouthT - dt);
    for (let i = v.bleed.length - 1; i >= 0; i--) {
      const b = v.bleed[i]!;
      if ((b.t -= dt) <= 0) { v.bleed.splice(i, 1); continue; }
      if (rng() < dt * 12) {
        const e = b.stump.matrixWorld.elements;
        this.spray({ x: e[12]!, y: e[13]!, z: e[14]! }, { x: e[4]!, y: e[5]! + 0.4, z: e[6]! }, 3, 1.2 * Math.min(1, b.t / 2));
      }
    }
    if (z.mode !== v.lastMode) { v.lastMode = z.mode; if (z.mode === "attack") this.say(v, "snarl"); }

    // Droga do przodu: rozsunięcie w tłoku nie napędza kroku.
    const moved = Math.max(0, (z.x - v.prevRoot.x) * -Math.sin(z.heading) + (z.z - v.prevRoot.z) * -Math.cos(z.heading));
    if (z.mode === "dead" || (z.mode === "down" && z.t < 0.1 && v.motion !== "doll")) this.startDoll(z, v, dt);
    v.prevRoot.set(z.x, z.y, z.z);

    if (v.motion === "doll") {
      const doll = v.doll!;
      if (!doll.asleep) doll.step(dt, this.bodyCollide(z, v));
      if ((v.fallSoundT -= dt) <= 0 && doll.impactSpeed > 1.1) {
        v.fallSoundT = 0.25;
        this.deps.audio?.bodyFall(doll.center(0), doll.impactSpeed);
      }
      this.dollPose(v, doll);
      this.fade(v, dt);
      this.solveDollFk(v);
      this.jaw(v, z);
      if (z.mode === "dead") {
        if (doll.asleep && !v.pooled) this.bloodPool(v, doll);
        const c = doll.center(0);
        z.x = c.x; z.z = c.z; // gdzie naprawdę leży (omijanie zwłok przez innych)
        if (z.t > ZOMBIE_CFG.corpseS) {
          // Znikające zwłoki przestają podpierać: ciała leżące na nich budzą się i opadają.
          if (v.sink === 0) for (const w of this.views.values()) if (w !== v && w.doll && w.center.distanceToSquared(v.center) < 4) w.doll.wake();
          v.sink = (z.t - ZOMBIE_CFG.corpseS) * 0.12;
        }
      } else if (z.mode !== "down" || z.t >= (z.crawl ? ZOMBIE_CFG.crawlDownS - 0.3 : ZOMBIE_CFG.knockdownS - ZOMBIE_CFG.getupS)) this.leaveDoll(z, v, ctx);
      this.stepPieces(v, dt);
      return;
    }

    // Klip: chód w tempie przebytej drogi (udział stania rośnie, gdy postać stoi), wstawanie raz do końca.
    let lag = 0;
    for (const b of FREE) v.pose.q.set([0, 0, 0, 1], this.bone[b]! * 4);
    if (v.motion === "getup") {
      if (z.mind.state !== "sleep") v.clipT += dt * v.clipRate;
      sampleClip(v.clip, v.clipT, v.pose);
      if (v.clipT >= v.clip.duration || (z.mode !== "rise" && z.mode !== "down")) this.startGait(z, v, 0.35);
    }
    if (v.motion === "gait") {
      // Ciężko ranna noga: przejście w utykanie na nią (klip utyka na prawą, lewa = odbicie).
      if (z.limpLeg >= 0 && !z.crawl && c0(v) !== "limp") {
        this.capture(z, v, 0.4);
        v.clip = a.clips.get("limp")!; v.clipT = rng() * v.clip.duration; P.mirror = z.limpLeg === 0;
      }
      const c = v.clip, s = v.scale, want = moved / dt > 0.25 * z.speed ? 1 : 0;
      v.walk += (want - v.walk) * Math.min(1, dt * 6);
      const t0 = v.clipT;
      v.clipT += (moved / (Math.max(0.05, c.speed) * s)) * (z.crawl ? 0.55 : 1);
      v.idleT += dt;
      sampleClip(c, v.clipT, v.pose);
      if (c.name === "run") { // bieg: nogi z biegu, tułów i ręce częściowo z chodu zombie
        sampleClip(a.clips.get("hurry")!, v.clipT * 1.6, this.tmpPose);
        blendPose(v.pose, this.tmpPose, 0.65, this.armMask);
      }
      if (P.mirror && !z.crawl) mirrorPose(v.pose, this.mirror);
      lag = clipLag(c, v.clipT) * s * v.walk;
      if (!z.crawl && v.walk < 0.99) { sampleClip(a.clips.get("idle")!, v.idleT, this.tmpPose); blendPose(v.pose, this.tmpPose, 1 - v.walk); }
      if (z.mode === "walk" && v.walk > 0.3 && clipStepped(c, t0, v.clipT)) {
        const L = this.deps.listener();
        if (Math.hypot(L.x - z.x, L.z - z.z) < 22) this.deps.audio?.zombieStep({ x: z.x, y: z.y + 0.05, z: z.z }, z.crawl, z.speed > 2 ? 1.4 : 1);
      }
    }
    this.fade(v, dt);
    for (const seg of SEGMENTS) if (!(v.mask & bit(seg))) this.relax(v, seg);

    // Ułożenie w świecie: wypad przy ataku, odrzut od trafienia, wyrównanie drogi w obrębie kroku.
    const fx = -Math.sin(z.heading), fz = -Math.cos(z.heading);
    const w = ZOMBIE_CFG.attackWindupS * (z.crawl ? 1.4 : 1), up = z.mode === "attack";
    const strike = up ? smooth01((z.t - w) / 0.14) : 0, back = up ? smoothstep(w + 0.18, w + 0.35, z.t) : 1, wind = up ? smooth01(z.t / (w * 0.8)) : 0;
    const lunge = up ? (0.16 * strike - 0.05 * wind * (1 - strike)) * (1 - back) : 0, k = lunge + lag;
    solveFk(a.rig, v.body.joints, v.pose, z.x + fx * k + z.hitDir.x * v.push.x, z.y, z.z + fz * k + z.hitDir.z * v.push.x, z.heading, v.scale, W);

    // Warstwy proceduralne (obroty w osiach świata; oś „w prawo” postaci: pochylenie do przodu = ujemny kąt).
    const rx = Math.cos(z.heading), rz = -Math.sin(z.heading);
    const rot = (b: string, x: number, y: number, q: number) => addWorldRotation(a.rig, v.body.joints, v.scale, W, this.bone[b]!, x, y, q);
    const upright = v.motion === "gait" && !z.crawl;
    if (upright) {
      const lean = P.lean * 0.5 * v.walk + (up ? (0.45 * strike - 0.18 * wind) * (1 - back) : 0);
      rot("spineA", -rx * lean * 0.5, 0, -rz * lean * 0.5);
      rot("spineB", -rx * lean * 0.5, 0, -rz * lean * 0.5);
    }
    if (upright) {
      // Kołysanie na boki z mocapu (tułów do 17°, głowa do 45°) osłabione: postać idzie wyprostowana, a nie przechylona na bok.
      const side = (b: string, t: string) => Math.atan2((W.p[this.bone[t]! * 3]! - W.p[this.bone[b]! * 3]!) * rx + (W.p[this.bone[t]! * 3 + 2]! - W.p[this.bone[b]! * 3 + 2]!) * rz, Math.max(0.05, W.p[this.bone[t]! * 3 + 1]! - W.p[this.bone[b]! * 3 + 1]!));
      const u = -0.6 * side("hips", "neck");
      rot("spineA", fx * u, 0, fz * u);
      rotQ(W.r, this.bone.head! * 4, 0, 1, 0, v3);
      const h = -0.55 * Math.atan2(v3[0]! * rx + v3[2]! * rz, Math.max(0.2, v3[1]!));
      rot("neck", fx * h * 0.5, 0, fz * h * 0.5); rot("head", fx * h * 0.5, 0, fz * h * 0.5);
    }
    if (v.gun && upright) this.lower(v, v.gun, z, rx, rz, fx, fz);
    // Reakcje na trafienia: tułów, szyja i nogi teraz, ręce po ustawieniu ich przez odwrotną kinematykę (inaczej by je nadpisała).
    for (const b of FLINCH) if (!b.includes("arm")) rot(b, ...v.flinch[b].x);
    // Głowa: patrzy na gracza (ograniczony zakres), z przechyłem charakteru.
    const head = this.bonePos(v, "head"), pl = ctx.player, tx = pl.x - head.x, ty = pl.y + PLAYER_CFG.eyeM - head.y, tz = pl.z - head.z, dist = Math.hypot(tx, tz);
    const aware = z.mind.state === "chase", wantLook = v.motion === "gait" && aware && ctx.playerAlive && dist < 14 ? 1 : 0;
    v.look += (wantLook - v.look) * Math.min(1, dt * 3);
    if (v.look > 0.01) {
      rotQ(W.r, this.bone.head! * 4, 0, 0, -1, v3);
      const yaw = angleDiff(Math.atan2(-tx, -tz), Math.atan2(-v3[0]!, -v3[2]!)), pit = Math.atan2(ty, dist) - Math.asin(Math.max(-1, Math.min(1, v3[1]!)));
      const y = Math.max(-1, Math.min(1, yaw)) * v.look * 0.42, p = Math.max(-0.9, Math.min(0.9, pit)) * v.look * 0.42;
      rot("neck", rx * p, y, rz * p);
      rot("head", rx * p + fx * P.tilt * 0.3, y, rz * p + fz * P.tilt * 0.3);
    }
    // Ręce: sięganie do gracza i zamach (odwrotna kinematyka).
    const near = v.motion === "gait" && aware && ctx.playerAlive && !z.crawl ? 1 - smoothstep(3.5, 7, dist) : 0;
    v.reachW += ((z.mode === "stagger" ? 0 : near) - v.reachW) * Math.min(1, dt * 4);
    v.room += (this.armRoom(z, fx, fz) - v.room) * Math.min(1, dt * 5);
    const grip = v.gun && upright ? this.holdGun(v, v.gun, z.heading, dt, rot) : null;
    for (const s of [0, 1] as const) {
      v.limp[s] += ((z.armLimp[s] > 0 ? 1 : 0) - v.limp[s]) * Math.min(1, dt * (z.armLimp[s] > 0 ? 14 : 2.5));
      const S = s === 0 ? "L" : "R", o = s === 0 ? -1 : 1;
      if (!(v.mask & bit(`armU${S}`))) continue;
      if (grip) {
        const T = v.gun!.toss;
        if (s === 0 && T > 0) { // zamach granatem: ręka za głowę, potem w przód
          const sl = this.bonePos(v, "uarmL"), b = smooth01(Math.min(1, T / 0.6)), f = smooth01((T - 0.7) / 0.3), fw = -0.12 * b + 0.6 * f, h = 0.4 * b - 0.05 * f;
          reachIk(a.rig, v.body.joints, v.scale, W, this.bone.uarmL!, this.bone.farmL!, this.bone.handL!, [sl.x + fx * fw - rx * 0.12, sl.y + h, sl.z + fz * fw - rz * 0.12], [-rx, -0.2, -rz], 1);
          continue;
        }
        reachIk(a.rig, v.body.joints, v.scale, W, this.bone[`uarm${S}`]!, this.bone[`farm${S}`]!, this.bone[`hand${S}`]!, grip[s].at, [rx * o * 0.6, -0.8, rz * o * 0.6], 1);
        this.pointHand(v, S, grip[s].fingers);
        continue;
      }
      const sh = this.bonePos(v, `uarm${S}`), sway = Math.sin(v.idleT * 2.1 + z.id + s * 2) * 0.05;
      const goal = (f: number, r: number, h: number): [number, number, number] => [sh.x + fx * f + rx * r * o, sh.y + h, sh.z + fz * f + rz * r * o];
      let k2 = v.reachW * P.reach[s] * v.room, t = goal(0.5, 0.02 + sway, -0.06 + sway + s * 0.05);
      if (up) {
        const wd = goal(0.22, 0.16, z.crawl ? 0.15 : 0.34), reach = Math.min(0.55, Math.max(0.3, dist - 0.1));
        const st = goal(reach, -0.06, Math.max(-0.35, Math.min(0.15, pl.y + 1.2 - sh.y)));
        const m = lerp3(t, lerp3(wd, st, strike), wind);
        t = lerp3(m, t, back);
        k2 = Math.max(k2, wind * (1 - back));
      }
      // Bezwładna ręka zwisa wzdłuż ciała i nie bierze udziału w sięganiu ani w ataku.
      if (v.limp[s] > 0.01 && upright) { t = lerp3(t, goal(0.03, 0.1, -0.52), v.limp[s]); k2 = k2 + (0.9 - k2) * v.limp[s]; }
      const half = !(v.mask & bit(`armL${S}`));
      if (k2 > 0.01) reachIk(a.rig, v.body.joints, v.scale, W, this.bone[`uarm${S}`]!, this.bone[`farm${S}`]!, this.bone[`hand${S}`]!, t, [rx * o * 0.7, -0.8, rz * o * 0.7], half ? k2 * 0.6 : k2);
      rot(`uarm${S}`, ...v.flinch[`uarm${S}`].x);
      rot(`farm${S}`, ...v.flinch[`farm${S}`].x);
    }
    this.jaw(v, z, up ? Math.max(wind * 0.7, strike) * (1 - back) : 0);
    this.stepPieces(v, dt);
  }

  /**
   * Kucanie i leżenie z postawy stojącej: biodra w dół, stopy zostają (nogi z odwrotnej kinematyki, kolana w przód); niżej niż kucanie ciało kładzie
   * się na brzuchu, z głową i barkami w górze.
   */
  private lower(v: View, g: Gun, z: Zombie, rx: number, rz: number, fx: number, fz: number): void {
    const W = v.skin.world, a = this.assets!, n = a.rig.parents.length, E = STANCE_EYE;
    if (g.tag) { const h = this.bonePos(v, "head"); g.tag.position.set(h.x, h.y - (E.stand - g.eyeM) + 0.42, h.z); g.tag.visible = true; }
    if (g.eyeM > E.stand - 0.01) return;
    const feet = [this.bonePos(v, "footL"), this.bonePos(v, "footR")], lie = smooth01((E.crouch - g.eyeM) / (E.crouch - E.prone)), down = Math.min(E.stand - g.eyeM, E.stand - E.crouch);
    const turn = (b: string, x: number, y: number, q: number) => addWorldRotation(a.rig, v.body.joints, v.scale, W, this.bone[b]!, x, y, q);
    const shift = (dy: number, k: number) => { for (let i = 0; i < n; i++) { W.p[i * 3] = W.p[i * 3]! + fx * k; W.p[i * 3 + 1] = W.p[i * 3 + 1]! + dy; W.p[i * 3 + 2] = W.p[i * 3 + 2]! + fz * k; } };
    shift(-down, 0);
    if (lie > 0) {
      const lean = -1.45 * lie;
      turn("hips", rx * lean, 0, rz * lean);
      turn("spineB", rx * 0.3 * lie, 0, rz * 0.3 * lie);
      turn("neck", rx * 0.55 * lie, 0, rz * 0.55 * lie); turn("head", rx * 0.5 * lie, 0, rz * 0.5 * lie);
      // Biodra na wysokość 14 cm; ciało cofnięte, żeby głowa została nad miejscem postaci.
      shift((z.y + 0.14 - this.bonePos(v, "hips").y) * lie, -0.45 * lie);
      if (lie > 0.5) return; // nogi wyprostowane za ciałem
    } else { turn("spineA", -rx * 0.25, 0, -rz * 0.25); turn("neck", rx * 0.2, 0, rz * 0.2); }
    for (const s of [0, 1] as const) {
      const S = s === 0 ? "L" : "R", f = feet[s]!, step = (s === 0 ? 0.2 : -0.22) * Math.min(1, down / 0.4); // lewa noga z przodu, prawa z tyłu
      reachIk(a.rig, v.body.joints, v.scale, W, this.bone[`thigh${S}`]!, this.bone[`shin${S}`]!, this.bone[`foot${S}`]!, [f.x + fx * step, f.y, f.z + fz * step], [fx, 0.15, fz], 1 - lie);
    }
  }

  /** Ustawia broń przy ramieniu (celuje) albo w dół w poprzek ciała (idzie) i zwraca, gdzie mają być dłonie (lewa, prawa). */
  private holdGun(v: View, g: Gun, heading: number, dt: number, rot: (b: string, x: number, y: number, q: number) => void): [Hold, Hold] {
    g.w += ((g.aiming ? 1 : 0) - g.w) * Math.min(1, dt * 9);
    g.kick = Math.max(0, g.kick - dt * 9);
    const w = smooth01(g.w), pistol = g.weapon === "pistol", rx = Math.cos(heading), rz = -Math.sin(heading);
    // Przy ramieniu tułów skręca bokiem do celu, głowa zostaje na linii celowania.
    if (!pistol) { rot("spineB", 0, -0.45 * w, 0); rot("neck", 0, 0.4 * w, 0); }
    rot("neck", rx * g.pitch * 0.7 * w, 0, rz * g.pitch * 0.7 * w);
    const yaw = heading + 0.6 * (1 - w), pitch = -0.65 * (1 - w) + g.pitch * w + 0.03 * g.kick, c = Math.cos(pitch);
    F.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c); R.crossVectors(F, UP).normalize(); U.crossVectors(R, F);
    const s = this.bonePos(v, "uarmR"), n = this.bonePos(v, "neck"), at = g.obj.position;
    if (pistol) at.set(n.x, n.y + 0.04 * w - 0.26 * (1 - w), n.z).addScaledVector(F, 0.34 + 0.16 * w - 0.02 * g.kick).addScaledVector(R, 0.05);
    else at.set(s.x + (n.x - s.x) * 0.3, s.y + 0.035 * w - 0.1 * (1 - w), s.z + (n.z - s.z) * 0.3).addScaledVector(F, g.L / 2 - 0.03 * (1 - w) - 0.02 * g.kick);
    g.obj.quaternion.setFromRotationMatrix(M4.makeBasis(R, U, this.tmp.copy(F).negate()));
    g.obj.visible = true;
    // Punkty chwytu z `handposes.json` to środek dłoni; nadgarstek jest ok. 7 cm za nim.
    const hold = (p: readonly number[], back: number, down: number, side: number, f: [number, number, number]): Hold => {
      const q = this.tmp.copy(at).addScaledVector(R, p[0]! + side).addScaledVector(U, p[1]! - down).addScaledVector(F, -p[2]! - back);
      return { at: [q.x, q.y, q.z], fingers: this.tmp2.set(0, 0, 0).addScaledVector(R, f[0]).addScaledVector(U, f[1]).addScaledVector(F, f[2]).normalize().clone() };
    };
    return [hold(g.left, 0.045, 0.05, -0.02, pistol ? [0.6, 0.1, 0.8] : [0.5, 0.45, 0.6]), hold(g.right, 0.07, 0.02, 0, [-0.25, -0.1, 1])];
  }
  /** Obraca dłoń tak, żeby palce wskazywały `to`. */
  private pointHand(v: View, S: "L" | "R", to: THREE.Vector3): void {
    const h = this.bonePos(v, `hand${S}`), f = this.bonePos(v, `fing${S}`);
    this.tmp.set(f.x - h.x, f.y - h.y, f.z - h.z).normalize();
    const a = Math.acos(Math.max(-1, Math.min(1, this.tmp.dot(to))));
    this.tmp.cross(to);
    if (a < 0.01 || this.tmp.lengthSq() < 1e-8) return;
    this.tmp.normalize().multiplyScalar(Math.min(a, 1.4));
    addWorldRotation(this.assets!.rig, v.body.joints, v.scale, v.skin.world, this.bone[`hand${S}`]!, this.tmp.x, this.tmp.y, this.tmp.z);
  }
  /** Broń powalonego albo zabitego spada na podłogę i kładzie się na boku. */
  private dropGun(v: View, g: Gun, dt: number, nav: StepCtx["nav"]): void {
    if (g.fall < 0) g.fall = 0;
    if (g.tag) g.tag.visible = false;
    const p = g.obj.position, h = nav.floorAt(p.x, p.z, p.y), floor = (h === h ? h : v.center.y - 0.15) + 0.04;
    g.fall += dt; g.w = 0;
    if (p.y > floor) p.y = Math.max(floor, p.y - 9.81 * g.fall * dt);
    F.set(0, 0, -1).applyQuaternion(g.obj.quaternion).setY(0);
    if (F.lengthSq() < 1e-4) F.set(0, 0, -1);
    F.normalize(); R.crossVectors(F, UP);
    QA.setFromRotationMatrix(M4.makeBasis(UP, this.tmp.copy(R).negate(), this.tmp2.copy(F).negate()));
    g.obj.quaternion.slerp(QA, Math.min(1, dt * 9));
    if (v.sink > 0) g.obj.position.y = floor - v.sink;
  }

  /** Miejsce na wyciągnięte ręce: 0, gdy inna postać stoi do 0,75 m przed tą, 1 od 1,15 m. */
  private armRoom(z: Zombie, fx: number, fz: number): number {
    let room = 1;
    for (const o of this.zombies) {
      if (o === z || o.mode === "dead" || o.mode === "down" || o.crawl) continue;
      const dx = o.x - z.x, dz = o.z - z.z, ahead = dx * fx + dz * fz;
      if (ahead > 0.1 && Math.abs(dx * fz - dz * fx) < 0.42) room = Math.min(room, smoothstep(0.75, 1.15, ahead));
    }
    return room;
  }

  /** Wygaszanie pozy sprzed przejścia. */
  private fade(v: View, dt: number): void {
    if (v.fromW <= 0) return;
    v.fromW = Math.max(0, v.fromW - dt / v.fromS);
    blendPose(v.pose, v.from, smooth01(v.fromW));
  }

  /** Zapamiętuje bieżącą pozę ze świata jako początek przejścia trwającego `s` sekund. */
  private capture(z: { x: number; y: number; z: number; heading: number }, v: View, s: number): void {
    localFromWorld(this.assets!.rig, v.skin.world, z.heading, v.from);
    const p = v.skin.world.p, c = Math.cos(z.heading), n = Math.sin(z.heading), dx = (p[0]! - z.x) / v.scale, dz = (p[2]! - z.z) / v.scale;
    v.from.hips[0] = c * dx - n * dz; v.from.hips[1] = (p[1]! - z.y) / v.scale; v.from.hips[2] = n * dx + c * dz;
    v.fromW = 1; v.fromS = s;
  }

  private startGait(z: Zombie, v: View, s: number): void {
    this.capture(z, v, s);
    v.motion = "gait"; v.walk = 0;
    if (v.gun) v.gun.fall = -1;
    v.clip = z.crawl ? this.assets!.clips.get("crawl")! : v.persona.gait;
    v.clipT = this.deps.rng() * v.clip.duration;
  }

  private relax(v: View, seg: SegmentId): void {
    // Kości odciętej kończyny bez obrotu: skóra przy kikucie nie rusza się za ręką, której nie ma.
    const c = CUTS[seg];
    if (!c) return;
    v.pose.q.set([0, 0, 0, 1], this.bone[c.joint]! * 4);
  }

  private jaw(v: View, z: Zombie, bite = 0): void {
    let open = z.mode === "dead" ? 0.35 : 0.1 + 0.05 * Math.sin(v.idleT * 2.3 + z.id);
    if (v.mouthT > 0) open = Math.max(open, 0.85 * Math.sin(Math.PI * Math.min(1, (v.mouthLen - v.mouthT) / v.mouthLen)) ** 0.6);
    open = v.gun ? 0 : Math.max(open, bite) * 0.45;
    const W = v.skin.world, b = this.bone.jaw!;
    rotQ(W.r, b * 4, -open, 0, 0, v3);
    addWorldRotation(this.assets!.rig, v.body.joints, v.scale, W, b, v3[0]!, v3[1]!, v3[2]!);
  }

  /** Macierze kości, sfera widoczności, poziom szczegółu, kikuty. */
  private present(v: View): void {
    const hips = this.bonePos(v, "hips");
    v.center.set(hips.x, hips.y - v.sink, hips.z);
    v.ready = true;
    const L = this.deps.listener(), d = Math.hypot(L.x - hips.x, L.y - hips.y, L.z - hips.z), lod = d < LOD_M[0]! ? 0 : d < LOD_M[1]! ? 1 : 2;
    this.upload(v, v.skin, v.mask, lod, v.center);
    if (v.armor.length) this.placeArmor(v);
    for (const s of v.stumps) this.placeStump(v, v.skin.world, s.mesh, s.cut, s.cut.host, 1);
    for (const p of v.pieces) {
      const c = p.doll.center(p.root);
      this.upload(v, p.skin, segMask(p.cut.segs.filter((q) => p.doll.index(q as PartName) >= 0)), lod, this.tmp.set(c.x, c.y - v.sink, c.z));
      this.placeStump(v, p.skin.world, p.stump, p.cut, p.cut.joint, -1);
    }
  }

  /** Blachy na tułowiu i hełm na głowie: w układzie pudełek trafień, więc widać dokładnie to, co zatrzymuje pocisk. */
  private placeArmor(v: View): void {
    const W = v.skin.world, set = (m: THREE.Mesh, id: "torso" | "head", make: (B: readonly number[], c: readonly number[], h: number[]) => { at: number[]; x: number[]; y: number[]; z: number[]; s: number[] }): void => {
      const b = v.body.boxes[id]!, i = b.bone * 3, q = make(b.basis, b.center, [b.size[0]! / 2, b.size[1]! / 2, b.size[2]! / 2]), k = v.scale;
      QB.set(W.r[b.bone * 4]!, W.r[b.bone * 4 + 1]!, W.r[b.bone * 4 + 2]!, W.r[b.bone * 4 + 3]!);
      const col = (a: number[], s: number) => new THREE.Vector3(a[0]!, a[1]!, a[2]!).applyQuaternion(QB).multiplyScalar(s * k);
      const at = col(q.at, 1);
      m.matrix.makeBasis(col(q.x, q.s[0]!), col(q.y, q.s[1]!), col(q.z, q.s[2]!)).setPosition(W.p[i]! + at.x, W.p[i + 1]! + at.y - v.sink, W.p[i + 2]! + at.z);
      m.matrixWorld.copy(m.matrix);
      m.visible = (v.mask & bit(id)) !== 0;
    };
    const row = (B: readonly number[], q: number, s = 1) => [B[q * 3]! * s, B[q * 3 + 1]! * s, B[q * 3 + 2]! * s];
    const pos = (B: readonly number[], c: readonly number[]) => [0, 1, 2].map((a) => B[a]! * c[0]! + B[3 + a]! * c[1]! + B[6 + a]! * c[2]!);
    v.armor.forEach((m, n) => {
      if (n === 2) set(m, "head", (B, c, h) => {
        const [u, us] = boxAxis(B, 1), [f, fs] = boxAxis(B, 2), w = 3 - u - f, g = PLATE_GAP + 0.008;
        const x = row(B, w), z = row(B, f, fs), y = row(B, u, us);
        return { at: pos(B, c), x, y, z, s: [h[w]! + g, h[u]! + g, h[f]! + g] };
      }); else set(m, "torso", (B, c, h) => {
        const [u, us] = boxAxis(B, 1), [f, fs] = boxAxis(B, 2), w = 3 - u - f, side = n === 0 ? 1 : -1, z = row(B, f, fs * side), p = pos(B, c), d = h[f]! + PLATE_GAP;
        return { at: p.map((v0, a) => v0 + z[a]! * d), x: row(B, w), y: row(B, u, us), z, s: [h[w]! * 2, h[u]! * 2, 1] };
      });
    });
  }

  private upload(v: View, s: Skin, mask: number, lod: number, c: THREE.Vector3): void {
    const { mesh, world: { r, p } } = s, m = mesh.skeleton.boneMatrices!, J = v.body.joints, k = v.scale;
    for (let i = 0; i < J.length / 3; i++) {
      const o = i * 4, x = r[o]!, y = r[o + 1]!, z = r[o + 2]!, w = r[o + 3]!, e = i * 16, jx = J[i * 3]!, jy = J[i * 3 + 1]!, jz = J[i * 3 + 2]!;
      const a = (1 - 2 * (y * y + z * z)) * k, b = 2 * (x * y - w * z) * k, d = 2 * (x * z + w * y) * k;
      const f = 2 * (x * y + w * z) * k, g = (1 - 2 * (x * x + z * z)) * k, h = 2 * (y * z - w * x) * k;
      const q = 2 * (x * z - w * y) * k, t = 2 * (y * z + w * x) * k, u = (1 - 2 * (x * x + y * y)) * k;
      m[e] = a; m[e + 1] = f; m[e + 2] = q; m[e + 4] = b; m[e + 5] = g; m[e + 6] = t; m[e + 8] = d; m[e + 9] = h; m[e + 10] = u; m[e + 15] = 1;
      m[e + 12] = p[i * 3]! - (a * jx + b * jy + d * jz); m[e + 13] = p[i * 3 + 1]! - v.sink - (f * jx + g * jy + h * jz); m[e + 14] = p[i * 3 + 2]! - (q * jx + t * jy + u * jz);
    }
    mesh.skeleton.boneTexture!.needsUpdate = true;
    mesh.boundingSphere!.center.copy(c);
    mesh.geometry = this.assets!.geometry(v.body, lod, mask);
  }

  /** Kikut na kości `host`: środek w stawie, oś wzdłuż odciętej kości (dir = 1) albo w stronę ciała (−1). */
  private placeStump(v: View, w: World, m: THREE.Mesh, c: Cut, host: string, dir: number): void {
    const h = this.bone[host]!, a = this.bone[c.joint]! * 3, b = this.bone[c.tip]! * 3, J = v.body.joints, s = v.scale;
    this.tmp.set(J[b]! - J[a]!, J[b + 1]! - J[a + 1]!, J[b + 2]! - J[a + 2]!).normalize().multiplyScalar(dir);
    QA.setFromUnitVectors(UP, this.tmp);
    QB.set(w.r[h * 4]!, w.r[h * 4 + 1]!, w.r[h * 4 + 2]!, w.r[h * 4 + 3]!);
    rotQ(w.r, h * 4, (J[a]! - J[h * 3]!) * s + 0, (J[a + 1]! - J[h * 3 + 1]!) * s, (J[a + 2]! - J[h * 3 + 2]!) * s, v3);
    m.matrix.compose(this.tmp2.set(w.p[h * 3]! + v3[0]!, w.p[h * 3 + 1]! + v3[1]! - v.sink, w.p[h * 3 + 2]! + v3[2]!), QB.multiply(QA), this.tmp.setScalar(s));
    m.matrixWorld.copy(m.matrix);
  }

  // ------------------------------------------------------------------ ragdoll

  /** Ciało bezwładne z bieżącej pozy: obroty części z kości, prędkości z ruchu stawów w ostatniej klatce. */
  private startDoll(z: Zombie, v: View, dt: number): BodyDoll {
    if (v.doll) return v.doll;
    const W = v.skin.world, only = new Set<PartName>(PART_NAMES.filter((n) => n === "pelvis" || n === "chest" || v.mask & bit(n as SegmentId)));
    if (!v.ready) solveFk(this.assets!.rig, v.body.joints, v.pose, z.x, z.y, z.z, z.heading, v.scale, W);
    const doll = humanoidDoll(v.body.rest, v.scale, only);
    const main: Record<string, string> = { pelvis: "hips", chest: "chest", head: "head" };
    for (const S of ["L", "R"]) { main[`armU${S}`] = `uarm${S}`; main[`armL${S}`] = `farm${S}`; main[`legU${S}`] = `thigh${S}`; main[`legL${S}`] = `shin${S}`; }
    const from: Record<string, [PartName, string]> = { chest: ["pelvis", "spineB"], head: ["chest", "neck"] };
    for (const S of ["L", "R"] as const) { from[`armU${S}`] = ["chest", `uarm${S}`]; from[`armL${S}`] = [`armU${S}`, `farm${S}`]; from[`legU${S}`] = ["pelvis", `thigh${S}`]; from[`legL${S}`] = [`legU${S}`, `shin${S}`]; }
    doll.names.forEach((n, i) => {
      const b = this.bone[main[n]!]!, f = from[n], at = this.restAt(v, f ? f[1] : "hips");
      doll.place(i, W.r, b * 4, at, f ? doll.worldPoint(doll.index(f[0]), at.x, at.y, at.z) : this.bonePos(v, "hips"));
      // Prędkość środka: średnia z ruchu stawu (do 3 m/s: skok pozy to nie ruch).
      if (dt > 0 && v.ready) {
        let k = b * 3, vx = (W.p[k]! - v.prev[k]!) / dt, vy = (W.p[k + 1]! - v.prev[k + 1]!) / dt, vz = (W.p[k + 2]! - v.prev[k + 2]!) / dt;
        const l = Math.min(1, 3 / (Math.hypot(vx, vy, vz) || 1));
        vx *= l; vy *= l; vz *= l; k = i * 3;
        doll.v[k] = vx; doll.v[k + 1] = vy; doll.v[k + 2] = vz;
      }
    });
    // Zabity w głowę wiotczeje od razu, inne trafienia: krótka walka o równowagę.
    doll.holdPose(z.mode === "dead" && z.cause === "głowa" ? 0.35 : 1);
    doll.toneHalfS = z.mode === "dead" ? 0.14 : 0.25;
    this.capture(ORIGIN, v, 0.18); // poza ragdolla liczona jest względem początku świata
    v.doll = doll;
    v.motion = "doll";
    return doll;
  }

  private restAt(v: View, b: string): Vec3 { const p = v.body.rest[b]!, s = v.scale; return { x: p.x * s, y: p.y * s, z: p.z * s }; }

  /** Poza z ragdolla (obroty lokalne w `v.pose`); kości bez bryły wracają z ugięcia sprzed upadku do luźnego. */
  private dollPose(v: View, doll: BodyDoll): void {
    const n = this.driver.length, W = v.skin.world;
    for (let i = 0; i < n; i++) {
      // Kość odciętej części trzyma się rodzica (skóra przy kikucie).
      const d = doll.index(this.driver[i]!), par = Math.max(0, this.assets!.rig.parents[i]!) * 4;
      for (let k = 0; k < 4; k++) W.r[i * 4 + k] = d < 0 ? W.r[par + k]! : doll.q[d * 4 + k]!;
    }
    localFromWorld(this.assets!.rig, W, 0, v.pose);
    if (v.fromW > 0) for (const b of LOOSE) { const i = this.bone[b]! * 4; for (let k = 0; k < 4; k++) v.pose.q[i + k] = v.from.q[i + k]!; }
    for (const S of ["L", "R"]) { v.pose.q.set([-0.22, 0, 0, 0.975], this.bone[`foot${S}`]! * 4); v.pose.q.set([0.1, 0, 0, 0.995], this.bone[`hand${S}`]! * 4); }
    const p = doll.worldPoint(0, ...this.restTuple(v, "hips"));
    v.pose.hips[0] = p.x / v.scale; v.pose.hips[1] = p.y / v.scale; v.pose.hips[2] = p.z / v.scale;
  }
  private restTuple(v: View, b: string): [number, number, number] { const p = this.restAt(v, b); return [p.x, p.y, p.z]; }

  /** Poza ragdolla jest zapisana względem początku świata (korzeń w zerze, bez obrotu). */
  private solveDollFk(v: View): void { solveFk(this.assets!.rig, v.body.joints, v.pose, 0, 0, 0, 0, v.scale, v.skin.world); }

  /** Koniec leżenia: wstawanie klipem dobranym do ułożenia (twarzą w górę / w dół) albo przejście w pełzanie. */
  private leaveDoll(z: Zombie, v: View, ctx: Omit<StepCtx, "dt" | "others">): void {
    const doll = v.doll!, a = this.assets!, chest = doll.index("chest");
    const hip = this.bonePos(v, "hips"), nk = this.bonePos(v, "neck");
    const H = Math.atan2(-(nk.x - hip.x), -(nk.z - hip.z));
    rotQ(doll.q as unknown as Float32Array, chest * 4, 0, 0, -1, v3);
    let clip: Clip;
    if (z.crawl) { clip = a.clips.get("crawl")!; z.heading = H; }
    else { clip = a.clips.get(v3[1]! > 0 ? "getupBack" : "getupFront")!; z.heading = H - clip.lie; }
    // Początek układu klipu tak, żeby biodra zostały na miejscu; gdy to miejsce jest w murze, wstaje tam, gdzie leży.
    sampleClip(clip, 0, this.tmpPose);
    const s = v.scale, c = Math.cos(z.heading), n = Math.sin(z.heading), hx = this.tmpPose.hips[0]! * s, hz = this.tmpPose.hips[2]! * s;
    let x = hip.x - (c * hx + n * hz), y = hip.z - (-n * hx + c * hz), floor = ctx.nav.floorAt(x, y, z.y);
    if (!(floor === floor)) { x = hip.x; y = hip.z; floor = ctx.nav.floorAt(x, y, z.y); }
    if (floor === floor && Math.abs(floor - hip.y) < 1.2) { z.x = x; z.z = y; z.y = floor; }
    v.prevRoot.set(z.x, z.y, z.z);
    v.doll = null;
    if (z.crawl) { this.startGait(z, v, 0.7); return; }
    this.capture(z, v, 0.5);
    v.motion = "getup"; v.clip = clip; v.clipT = 0; v.clipRate = clip.duration / ZOMBIE_CFG.getupS;
  }

  private bloodPool(v: View, doll: BodyDoll): void {
    v.pooled = true;
    const c = doll.center(doll.index("chest"));
    const h = this.deps.raycastField({ x: c.x, y: c.y + 0.1, z: c.z }, { x: 0, y: -1, z: 0 }, 1);
    if (h) this.deps.decal(new THREE.Vector3(h.point.x, h.point.y, h.point.z), new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z), 0.28 + this.deps.rng() * 0.15, BLOOD);
  }

  // ------------------------------------------------------------------ odcinanie kończyn

  /** Odcięcie: segmenty znikają z ciała i odpadają jako osobny ragdoll z tą samą siatką; kikuty po obu stronach, krwawienie. */
  private sever(z: Zombie, v: View, seg: SegmentId, J: Vec3): void {
    const cut = CUTS[seg], a = this.assets!;
    if (!cut || !(v.mask & bit(seg))) return;
    const gone = cut.segs.filter((q) => v.mask & bit(q));
    v.mask &= ~segMask(cut.segs);
    // Kikut niżej na tej samej kończynie odchodzi razem z nią.
    v.stumps = v.stumps.filter((s) => { const keep = !cut.segs.some((q) => CUTS[q] === s.cut && q !== seg); if (!keep) this.group.remove(s.mesh); return keep; });
    v.bleed = v.bleed.filter((b) => v.stumps.some((s) => s.mesh === b.stump));
    const stump = this.addStump(cut);
    v.stumps.push({ mesh: stump, cut });
    this.placeStump(v, v.skin.world, stump, cut, cut.host, 1);
    const at = this.bonePos(v, cut.joint);
    this.deps.audio?.sever(at);
    this.spray(at, { x: J.x, y: 0.5, z: J.z }, 40, 2.5);
    if (z.mode !== "dead") v.bleed.push({ stump, t: 5 });
    if (seg === "head") { this.burstHead(v, J); return; }
    const names = new Set(gone as PartName[]);
    const doll = humanoidDoll(v.body.rest, v.scale, names);
    const skin = this.makeSkin(a, v.body, v.mat, segMask(gone));
    skin.world.r.set(v.skin.world.r); skin.world.p.set(v.skin.world.p);
    doll.names.forEach((n, i) => {
      const b = n.startsWith("armU") ? `uarm${n[4]}` : n.startsWith("armL") ? `farm${n[4]}` : n.startsWith("legU") ? `thigh${n[4]}` : `shin${n[4]}`;
      doll.place(i, v.skin.world.r, this.bone[b]! * 4, this.restAt(v, b), this.bonePos(v, b));
    });
    let m = 0;
    for (const q of doll.mass) m += q;
    const rng = this.deps.rng;
    for (let i = 0; i < doll.n; i++) {
      const k = i * 3;
      doll.v[k] = J.x / m + (rng() - 0.5); doll.v[k + 1] = J.y / m + 1.2; doll.v[k + 2] = J.z / m + (rng() - 0.5);
      for (let q = 0; q < 3; q++) doll.w[k + q] = (rng() - 0.5) * 9;
    }
    doll.holdPose(0.2);
    if (v.doll) this.trimDoll(v);
    this.group.add(skin.mesh);
    v.pieces.push({ skin, doll, root: 0, stump: this.addStump(cut), cut, fallT: 0 });
  }

  /** Ragdoll ciała bez odciętych części (stan pozostałych zostaje). */
  private trimDoll(v: View): void {
    const old = v.doll!, only = new Set(old.names.filter((n) => n === "pelvis" || n === "chest" || v.mask & bit(n as SegmentId)));
    const d = humanoidDoll(v.body.rest, v.scale, only);
    d.names.forEach((n, i) => {
      const o = old.index(n);
      for (let k = 0; k < 3; k++) { d.x[i * 3 + k] = old.x[o * 3 + k]!; d.v[i * 3 + k] = old.v[o * 3 + k]!; d.w[i * 3 + k] = old.w[o * 3 + k]!; }
      for (let k = 0; k < 4; k++) d.q[i * 4 + k] = old.q[o * 4 + k]!;
    });
    d.holdPose(old.tone); d.toneHalfS = old.toneHalfS;
    v.doll = d;
  }

  private addStump(c: Cut): THREE.Mesh {
    const m = new THREE.Mesh(this.stump(c.r), this.stumpMat);
    m.matrixAutoUpdate = false;
    m.matrixWorldAutoUpdate = false;
    m.castShadow = false;
    this.group.add(m);
    return m;
  }

  private stepPieces(v: View, dt: number): void {
    const rig = this.assets!.rig, J = v.body.joints, s = v.scale;
    for (const p of v.pieces) {
      const d = p.doll, W = p.skin.world;
      d.step(dt, this.deps.collide);
      p.fallT -= dt;
      if (d.impactSpeed > 1.2 && p.fallT <= 0) { p.fallT = 0.3; this.deps.audio?.bodyFall(d.center(0), d.impactSpeed * 0.4); }
      // Każda kość sztywno z częścią, która ją prowadzi (reszta ciała: z pierwszą częścią kończyny).
      for (let i = 0; i < rig.bones.length; i++) {
        const k = Math.max(0, d.index(this.driver[i]!)), w = d.worldPoint(k, J[i * 3]! * s, J[i * 3 + 1]! * s, J[i * 3 + 2]! * s);
        for (let q = 0; q < 4; q++) W.r[i * 4 + q] = d.q[k * 4 + q]!;
        W.p[i * 3] = w.x; W.p[i * 3 + 1] = w.y; W.p[i * 3 + 2] = w.z;
      }
    }
  }

  /** Rozbita głowa: odłamki czaszki (ragdolle jednopunktowe z puli) i rozprysk. */
  private burstHead(v: View, J: Vec3): void {
    const c = this.bonePos(v, "head");
    c.y += 0.05;
    const l = Math.hypot(J.x, J.y, J.z) || 1;
    this.spray(c, { x: J.x / l, y: 0.5, z: J.z / l }, 120, 4);
    const rng = this.deps.rng;
    for (let i = 0; i < 12; i++) {
      const g = this.gibs[this.gibNext]!;
      this.gibNext = (this.gibNext + 1) % MAX_GIBS;
      g.rd.pos[0] = g.rd.prev[0] = c.x + (rng() - 0.5) * 0.1;
      g.rd.pos[1] = g.rd.prev[1] = c.y + (rng() - 0.5) * 0.1;
      g.rd.pos[2] = g.rd.prev[2] = c.z + (rng() - 0.5) * 0.1;
      g.rd.setVelocity(0, (J.x / l) * (2 + rng() * 4) + (rng() - 0.5) * 3, 1 + rng() * 3, (J.z / l) * (2 + rng() * 4) + (rng() - 0.5) * 3);
      g.life = 25;
      g.m.visible = true;
      g.m.scale.setScalar(0.7 + rng() * 1.3);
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
  raycast(o: Vec3, d: Vec3, maxDist: number, skip = -1): SurfaceHit | null { // `skip`: strzelający nie trafia sam siebie
    let best: SurfaceHit | null = null;
    const lo = this.tmp, ld = this.tmp2;
    for (const z of this.zombies) {
      const v = this.views.get(z.id);
      if (!v?.ready || z.id === skip) continue;
      const cx = v.center.x - o.x, cy = v.center.y - o.y, cz = v.center.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z, lim = best ? best.distance : maxDist;
      if (tc < -v.radius || tc > lim + v.radius) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > v.radius * v.radius) continue;
      const W = v.skin.world;
      for (let k = 0; k < PARTS.length; k++) {
        if (!(v.mask & bit(PARTS[k]!.seg))) continue;
        const caps = LIMB_CAPS[PARTS[k]!.id];
        if (caps) {
          for (const [from, to, rad] of caps) {
            const i = this.bone[from]! * 3, j = this.bone[to]! * 3, P = W.p;
            const h = rayCapsule(o, d, P[i]!, P[i + 1]! - v.sink, P[i + 2]!, P[j]!, P[j + 1]! - v.sink, P[j + 2]!, rad * v.scale);
            if (!h || h.t0 < 0 || h.t0 > (best ? best.distance : maxDist)) continue;
            best = { point: { x: o.x + d.x * h.t0, y: o.y + d.y * h.t0, z: o.z + d.z * h.t0 }, normal: h.n, materialId: "tissue", distance: h.t0, thickness: Math.max(0.005, h.t1 - h.t0), actor: z.id * 100 + k };
          }
          continue;
        }
        // Tor w układzie pudełka; kierunek bez normalizacji: parametr toru zostaje w metrach świata.
        const b = v.body.boxes[PARTS[k]!.id]!, B = b.basis, i = b.bone * 3;
        for (let q = 0; q < 3; q++) qc[q] = -W.r[b.bone * 4 + q]!;
        qc[3] = W.r[b.bone * 4 + 3]!;
        rotQ(qc, 0, o.x - W.p[i]!, o.y - W.p[i + 1]! + v.sink, o.z - W.p[i + 2]!, v3); rotQ(qc, 0, d.x, d.y, d.z, v3b);
        const ax = (q: number, r: number[]) => (B[q * 3]! * r[0]! + B[q * 3 + 1]! * r[1]! + B[q * 3 + 2]! * r[2]!) / v.scale;
        lo.set((ax(0, v3) - b.center[0]!) / b.size[0]!, (ax(1, v3) - b.center[1]!) / b.size[1]!, (ax(2, v3) - b.center[2]!) / b.size[2]!);
        ld.set(ax(0, v3b) / b.size[0]!, ax(1, v3b) / b.size[1]!, ax(2, v3b) / b.size[2]!);
        if (v.armor.length && (PARTS[k]!.id === "torso" || PARTS[k]!.id === "head")) {
          // Blacha przed ciałem: osobne trafienie w stal; po jej przebiciu ten sam pocisk trafia dalej w tkankę. Boki tułowia i twarz są odsłonięte.
          const torso = PARTS[k]!.id === "torso", [f] = boxAxis(B, 2), [u, us] = boxAxis(B, 1), g = [0, 1, 2].map((q) => 1 + (torso && q !== f ? 0 : (2 * PLATE_GAP) / b.size[q]!));
          for (let q = 0; q < 3; q++) { PO.setComponent(q, lo.getComponent(q) / g[q]!); PD.setComponent(q, ld.getComponent(q) / g[q]!); }
          const p = slab(PO, PD), hit = p && p[0] >= 0 && p[0] <= (best ? best.distance : maxDist) && (torso ? p[2] === f : (PO.getComponent(u) + PD.getComponent(u) * p[0]) * us > 0);
          if (p && hit) {
            rotQ(W.r, b.bone * 4, B[p[2] * 3]! * p[3], B[p[2] * 3 + 1]! * p[3], B[p[2] * 3 + 2]! * p[3], v3);
            const mm = torso ? KIND_CFG.armor.chestMm : KIND_CFG.armor.helmetMm, cos = Math.abs(v3[0]! * d.x + v3[1]! * d.y + v3[2]! * d.z);
            best = {
              point: { x: o.x + d.x * p[0], y: o.y + d.y * p[0], z: o.z + d.z * p[0] }, normal: { x: v3[0]!, y: v3[1]!, z: v3[2]! },
              materialId: "steel", distance: p[0], thickness: mm / 1000 / Math.max(0.2, cos), actor: z.id * 100 + PLATE + k,
            };
            continue;
          }
        }
        const r = slab(lo, ld);
        if (!r) continue;
        const [t0, t1, axis, sign] = r;
        if (t0 < 0 || t0 > (best ? best.distance : maxDist)) continue;
        rotQ(W.r, b.bone * 4, B[axis * 3]! * sign, B[axis * 3 + 1]! * sign, B[axis * 3 + 2]! * sign, v3);
        best = {
          point: { x: o.x + d.x * t0, y: o.y + d.y * t0, z: o.z + d.z * t0 }, normal: { x: v3[0]!, y: v3[1]!, z: v3[2]! },
          materialId: "tissue", distance: t0, thickness: Math.max(0.005, t1 - t0), actor: z.id * 100 + k,
        };
      }
    }
    return best;
  }

  /** Rana na skórze: wierzchołek najbliżej toru po stronie wlotu (`face` = 1) lub wylotu (−1), w układzie pozy spoczynkowej. */
  private addWound(v: View, k: number, p: Vec3, dir: Vec3, face: number, r: number): void {
    const def = PARTS[k]!, W = v.skin.world, bone = v.body.boxes[def.id]!.bone, J = v.body.joints, i = bone * 3;
    for (let q = 0; q < 3; q++) qc[q] = -W.r[bone * 4 + q]!;
    qc[3] = W.r[bone * 4 + 3]!;
    rotQ(qc, 0, (p.x - W.p[i]!) / v.scale, (p.y - W.p[i + 1]! + v.sink) / v.scale, (p.z - W.p[i + 2]!) / v.scale, v3); rotQ(qc, 0, dir.x, dir.y, dir.z, v3b);
    const ox = v3[0]! + J[i]!, oy = v3[1]! + J[i + 1]!, oz = v3[2]! + J[i + 2]!, [dx, dy, dz] = v3b as [number, number, number];
    const L = v.body.lods[2]!, [s, c] = L.segments[SEGMENTS.indexOf(def.seg)]!, pos = v.body.attrs.position!.array, nor = v.body.attrs.normal!.array, idx = v.body.index;
    let best = -1, bd = Infinity;
    for (let q = L.start + s; q < L.start + s + c; q++) {
      const a = idx[q]!, n = a * 4;
      if ((nor[n]! * dx + nor[n + 1]! * dy + nor[n + 2]! * dz) * face > -20) continue;
      const x = pos[a * 3]! - ox, y = pos[a * 3 + 1]! - oy, w = pos[a * 3 + 2]! - oz, t = x * dx + y * dy + w * dz;
      const e = x * x + y * y + w * w - t * t + t * t * 0.02;
      if (e < bd) { bd = e; best = a; }
    }
    if (best < 0) return;
    // Na torze pocisku, na głębokości znalezionej skóry (wierzchołki prostej siatki są co kilka cm).
    const t = (pos[best * 3]! - ox) * dx + (pos[best * 3 + 1]! - oy) * dy + (pos[best * 3 + 2]! - oz) * dz;
    v.mat.wounds[v.wound % MAX_WOUNDS]!.set(ox + dx * t, oy + dy * t, oz + dz * t, r);
    v.wound++;
    v.mat.woundInfo.value.x = Math.min(MAX_WOUNDS, v.wound);
  }

  /**
   * Skutek trafienia: energia oddana tkance do strefy ciała, pęd pocisku do ragdolla (martwy / powalony) albo do sprężyn reakcji
   * (żywy), rany, krew, dźwięk; przekroczenie progu ręki lub nogi odcina kończynę, głowa rozbija się przy dużej energii.
   */
  onImpact(e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo, safe = false): ZombieEvent | null { // `safe`: ochrona po odrodzeniu, ciało nie dostaje obrażeń
    const code = e.hit.actor;
    if (code === undefined) return null;
    const z = this.zombies.find((q) => q.id === Math.floor(code / 100)), plate = code % 100 >= PLATE, k = (code % 100) - (plate ? PLATE : 0), def = PARTS[k];
    const p = e.hit.point, dir = e.dir, E = e.result.energyDeposited, through = e.result.outcome === "penetrate";
    if (plate) {
      // Blacha: energia zostaje w stali, ciało dostaje tylko popęd (zachwianie); przebita przepuszcza pocisk do następnego trafienia, już w tkankę.
      this.deps.audio?.plate(p, E);
      const v = z && this.views.get(z.id);
      if (!z || !v || !def) return null;
      const J = projectileImpulse(ammo.massKg, E, dir, e.result.velAfter);
      if (v.doll) { const i = v.doll.index(PART_NAMES[k]!); v.doll.impulse(i < 0 ? v.doll.index("chest") : i, p, J.x, J.y, J.z); return null; }
      z.hitDir = { x: dir.x, z: dir.z }; z.hitT = 0;
      const f = v.flinch[def.region === "head" ? "neck" : "spineB"].v, m = Math.min(1.7, 0.55 + Math.sqrt(E / 400)) * 4;
      f[0] += dir.z * m; f[2] -= dir.x * m; v.push.v += 0.3 * m / 4;
      if (E >= ZOMBIE_CFG.staggerJ && (z.mode === "walk" || z.mode === "attack")) { z.mode = "stagger"; z.t = 0; }
      return null;
    }
    this.deps.audio?.flesh(p, E, def?.region === "head", through);
    // Krew: rozprysk wstecz z wlotu, a przy przestrzale w przód z wylotu i ślad na murze za postacią.
    this.spray(p, { x: -dir.x * 0.6 + e.hit.normal.x, y: 0.3, z: -dir.z * 0.6 + e.hit.normal.z }, 6 + Math.min(20, E / 40), 1.5);
    const t = e.hit.thickness, ex = { x: p.x + dir.x * t, y: p.y + dir.y * t, z: p.z + dir.z * t };
    if (through) {
      this.spray(ex, { x: dir.x, y: dir.y + 0.1, z: dir.z }, 10 + Math.min(30, E / 30), 3.5);
      const wall = this.deps.raycastField(ex, dir, 2.5);
      if (wall) this.deps.decal(new THREE.Vector3(wall.point.x, wall.point.y, wall.point.z), new THREE.Vector3(wall.normal.x, wall.normal.y, wall.normal.z), 0.05 + Math.min(0.12, E / 8000), BLOOD);
    }
    if (!z || !def) return null;
    const v = this.views.get(z.id)!;
    this.addWound(v, k, p, dir, 1, 0.014 + Math.min(0.012, E / 90000));
    if (through) this.addWound(v, k, p, dir, -1, 0.018 + Math.min(0.03, E / 40000));
    const J = projectileImpulse(ammo.massKg, E, dir, e.result.velAfter);
    const before = { arms: z.lostArms, crawl: z.crawl, alive: z.mode !== "dead" };
    const ev = z.kind === "soldier" ? woundSoldier(z, safe ? 0 : bulletDamage(def.region, E), def.region, dir, LOOP_CFG.armor.absorb) : hitZombie(z, def.region, def.side, E, { x: dir.x, z: dir.z });
    if (z.kind === "soldier" && z.mode === "walk" && E >= ZOMBIE_CFG.staggerJ && !safe) { z.mode = "stagger"; z.t = ZOMBIE_CFG.staggerS * 0.5; }
    if (before.alive) {
      // Żywy: część odgina się wokół swojego stawu (oś = ramię × kierunek pocisku). Siła rośnie z pierwiastkiem energii, żeby lekkie
      // trafienie też było widać: pęd samego pocisku ruszyłby kończyną o milimetry, reszta to skurcz mięśni [P, na oko].
      const S = def.side === 0 ? "L" : "R", limb = def.region === "arm" || def.region === "leg", low = def.id === `armL${S}` || def.id === `legL${S}`;
      const m = Math.min(1.7, 0.55 + Math.sqrt(E / 400));
      const kick = (b: FlinchId, g: number) => {
        const j = this.bonePos(v, b), rx = p.x - j.x, ry = p.y - j.y, rz = p.z - j.z, l = Math.max(0.12, Math.hypot(rx, ry, rz)), f = v.flinch[b].v;
        f[0] += ((ry * dir.z - rz * dir.y) / l) * g * m; f[1] += ((rz * dir.x - rx * dir.z) / l) * g * m; f[2] += ((rx * dir.y - ry * dir.x) / l) * g * m;
      };
      if (def.region === "head") { kick("neck", 11); kick("spineB", 3); }
      else if (def.region === "torso") { kick("spineB", 6); v.push.v += 0.55 * m; }
      else if (def.region === "arm") { kick(`uarm${S}`, 11); if (low) kick(`farm${S}`, 9); kick("spineB", 4.5); v.push.v += 0.3 * m; }
      else { kick(`thigh${S}`, 5); if (low) kick(`shin${S}`, 6); kick("spineB", 2.5); }
      if (limb && !z.crawl) {
        // Bark cofa się razem z ręką (skręt tułowia), a po trafieniu w nogę ciało przechyla się nad nią.
        const h = z.heading, out = def.side === 0 ? -1 : 1, front = -(dir.x * -Math.sin(h) + dir.z * -Math.cos(h));
        if (def.region === "arm") v.flinch.spineB.v[1] -= out * front * 4 * m;
        else { v.flinch.spineB.v[0] += -Math.sin(h) * out * 3 * m - Math.cos(h) * 2 * m; v.flinch.spineB.v[2] += -Math.cos(h) * out * 3 * m + Math.sin(h) * 2 * m; }
      }
      if (ev?.kind !== "died" && this.deps.rng() < 0.75) this.say(v, "pain");
    }
    if (ev?.kind === "died" || z.mode === "down") this.startDoll(z, v, 1 / 60);
    // Odcięcie: ręka po przekroczeniu progu (bark lub łokieć wg trafionej części), noga przy przejściu w pełzanie.
    if ((def.region === "arm" && z.lostArms > before.arms) || (def.region === "leg" && z.crawl && !before.crawl)) this.sever(z, v, def.seg, J);
    if (ev?.kind === "died") {
      this.kills++;
      const headE = z.energy.get("head") ?? 0;
      if (z.kind !== "soldier" && z.cause === "głowa" && (E >= 300 || headE >= 450)) this.sever(z, v, "head", { x: dir.x * 3, y: 0.5, z: dir.z * 3 });
      else this.say(v, "death");
    }
    if (v.doll) { const i = v.doll.index(PART_NAMES[k]!); v.doll.impulse(i < 0 ? v.doll.index("chest") : i, p, J.x, J.y, J.z); }
    return ev;
  }

  /** Zombie w zasięgu ręki przed graczem (oczy `eye`, kierunek patrzenia `dir`): najbliższe osi patrzenia. */
  meleeTarget(eye: Vec3, feetY: number, dir: Vec3): Zombie | null {
    const l = Math.hypot(dir.x, dir.z) || 1, cos = Math.cos((MELEE_CFG.halfAngleDeg * Math.PI) / 180);
    let best: Zombie | null = null, bc = cos;
    for (const z of this.zombies) {
      if (z.mode === "dead" || Math.abs(z.y - feetY) > 1.2) continue;
      // Leżące ciało ma prawie 2 m długości: liczy się najbliższa z trzech części.
      const v = this.views.get(z.id)!, pts = v.ready ? ["head", "chest", "hips"].map((b) => this.bonePos(v, b)) : [z];
      for (const p of pts) {
        const dx = p.x - eye.x, dz = p.z - eye.z, r = Math.hypot(dx, dz);
        if (r > MELEE_CFG.reachM) continue;
        const c = r < 0.35 ? 1 : (dx * dir.x + dz * dir.z) / (r * l);
        if (c > bc) { bc = c; best = z; }
      }
    }
    return best;
  }
  /** Atak z bliska: nieświadome ginie po cichu, inne dostaje kolbą (uderzenie tępe jak bryłą) i się zatacza. */
  melee(z: Zombie, from: Vec3): { quiet: boolean; event: ZombieEvent | null } {
    const v = this.views.get(z.id)!, dir = { x: z.x - from.x, z: z.z - from.z }, quiet = unawareOf(z, from), at = v.ready ? this.bonePos(v, "head") : { x: z.x, y: z.y + 1.5, z: z.z };
    const armored = ARMORED(z), event = quiet ? takedown(z, dir) : strikeZombie(z, armored ? "thorax" : "head", 0, MELEE_CFG.energyJ, armored ? 1 : this.deps.rng(), "stagger", dir);
    if (event) {
      this.kills++;
      this.spray(at, { x: dir.x, y: 0.4, z: dir.z }, 14, 1.4);
      if (!quiet) this.say(v, "death");
      if (v.ready) this.startDoll(z, v, 1 / 60);
    } else {
      const l = Math.hypot(dir.x, dir.z) || 1, f = v.flinch.neck.v;
      f[0] += (dir.z / l) * 9; f[2] -= (dir.x / l) * 9; v.push.v += 0.8;
      this.say(v, "pain");
    }
    this.deps.audio?.flesh(at, 120, true, false);
    return { quiet, event };
  }
  /** Czy atak z bliska byłby teraz cichy. */
  isUnaware(z: Zombie, from: Vec3): boolean { return unawareOf(z, from); }

  /** Wybuch: nadciśnienie w odległości tułowia (Kinney–Graham), za przeszkodą połowa; pęd ciała z `blastBodyVelocity`. */
  /** `spare`: tych fala nie rusza (swoi sprawcy, ochrona po odrodzeniu). */
  blast(c: Vec3, energyJ: number, spare: (z: Zombie) => boolean = () => false): ZombieEvent[] {
    const out: ZombieEvent[] = [];
    for (const z of this.zombies) {
      const v = this.views.get(z.id)!;
      if (!v.ready || (z.mode !== "dead" && spare(z))) continue;
      const chest = this.bonePos(v, "chest");
      const r = Math.hypot(chest.x - c.x, chest.y - c.y, chest.z - c.z);
      if (r > 30) continue;
      const shielded = this.deps.shielded(c, chest);
      let pa = airOverpressurePa(energyJ, r);
      if (shielded) pa *= 0.5;
      const ev = z.mode === "dead" ? null : blastZombie(z, pa, { x: z.x - c.x, z: z.z - c.z });
      if (ev?.kind === "died") { this.kills++; this.spray(chest, { x: z.x - c.x, y: 0.5, z: z.z - c.z }, 40, 4); this.say(v, "death"); out.push(ev); }
      if (z.mode !== "dead" && z.mode !== "down") continue;
      const doll = this.startDoll(z, v, 1 / 60);
      doll.wake();
      // Pęd od fali: prędkość ciała 70 kg o polu czołowym 0,7 m² (za osłoną połowa), kierunek od środka wybuchu, lekko w górę.
      const sp = blastBodyVelocity(energyJ, Math.max(r, 0.3), 0.7, ZOMBIE_CFG.massKg) * (shielded ? 0.5 : 1), rng = this.deps.rng;
      for (let i = 0; i < doll.n; i++) {
        const q = doll.center(i), dx = q.x - c.x, dy = q.y - c.y, dz = q.z - c.z, dl = Math.hypot(dx, dy, dz) || 1, n = i * 3;
        doll.v[n] = doll.v[n]! + (dx / dl) * sp; doll.v[n + 1] = doll.v[n + 1]! + (dy / dl) * sp * 0.5 + sp * 0.25; doll.v[n + 2] = doll.v[n + 2]! + (dz / dl) * sp;
        for (let a = 0; a < 3; a++) doll.w[n + a] = doll.w[n + a]! + (rng() - 0.5) * Math.min(8, sp * 1.5);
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

  /** Diagnostyka (devtools / testy w Chrome): tryb, ruch, ragdoll, odcięte segmenty. */
  debugInfo(): { id: number; mode: string; motion: string; clip: string; ragdoll: boolean; asleep: boolean; severed: string[]; pieces: number }[] {
    return this.zombies.map((z) => {
      const v = this.views.get(z.id)!;
      return { id: z.id, mode: z.mode, motion: v.motion, clip: v.clip.name, ragdoll: !!v.doll, asleep: !!v.doll?.asleep, severed: SEGMENTS.filter((s) => !(v.mask & bit(s))), pieces: v.pieces.length };
    });
  }
}

/** Kapsuły stojącej postaci: kość, kość, promień (m). */
const STANDING: readonly [string, string, number][] = [["hips", "neck", 0.13], ["thighL", "footL", 0.07], ["thighR", "footR", 0.07]];
const c0 = (v: View): string => v.clip.name;
const ORIGIN = { x: 0, y: 0, z: 0, heading: 0 };
const UP = new THREE.Vector3(0, 1, 0), QA = new THREE.Quaternion(), QB = new THREE.Quaternion();
const bit = (s: SegmentId): number => 1 << SEGMENTS.indexOf(s);
const segMask = (l: readonly SegmentId[]): number => l.reduce((m, s) => m | bit(s), 0);
const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const lerp3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Okrągła kropla (zamiast kwadratu punktu). */
function dropTexture(): THREE.Texture {
  const n = 16, d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { const x = (i % n) - 7.5, y = Math.floor(i / n) - 7.5, a = Math.hypot(x, y) < 6.5 ? 255 : 0; d.set([255, 255, 255, a], i * 4); }
  const t = new THREE.DataTexture(d, n, n);
  t.needsUpdate = true;
  return t;
}

/** Promień (o + t·d) a pudełko [−0,5; 0,5]³: [t wejścia, t wyjścia, oś ściany wejścia, znak normalnej] albo null. */
/** Wejście i wyjście promienia (d jednostkowy) z kapsuły a–b o promieniu r; część wspólna z walcem i półkulami jest wypukła. */
export function rayCapsule(o: Vec3, d: Vec3, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): { t0: number; t1: number; n: Vec3 } | null {
  const ux = bx - ax, uy = by - ay, uz = bz - az, L2 = ux * ux + uy * uy + uz * uz;
  let t0 = Infinity, t1 = -Infinity;
  const add = (t: number) => { if (t < t0) t0 = t; if (t > t1) t1 = t; };
  const wx = o.x - ax, wy = o.y - ay, wz = o.z - az, du = d.x * ux + d.y * uy + d.z * uz, wu = wx * ux + wy * uy + wz * uz;
  if (L2 > 1e-9) {
    const A = 1 - (du * du) / L2, B = wx * d.x + wy * d.y + wz * d.z - (wu * du) / L2, C = wx * wx + wy * wy + wz * wz - (wu * wu) / L2 - r * r, D = B * B - A * C;
    if (A > 1e-9 && D >= 0) for (const s of [-1, 1]) { const t = (-B + s * Math.sqrt(D)) / A, q = (wu + t * du) / L2; if (q >= 0 && q <= 1) add(t); }
  }
  for (const [x, y, z] of [[ax, ay, az], [bx, by, bz]] as const) {
    const px = o.x - x, py = o.y - y, pz = o.z - z, B = px * d.x + py * d.y + pz * d.z, D = B * B - (px * px + py * py + pz * pz - r * r);
    if (D >= 0) { add(-B - Math.sqrt(D)); add(-B + Math.sqrt(D)); }
  }
  if (t1 <= Math.max(0, t0)) return null;
  const q = L2 > 1e-9 ? Math.min(1, Math.max(0, (wu + t0 * du) / L2)) : 0;
  return { t0, t1, n: { x: (wx + d.x * t0 - ux * q) / r, y: (wy + d.y * t0 - uy * q) / r, z: (wz + d.z * t0 - uz * q) / r } };
}

let tagMat: THREE.SpriteMaterial | null = null;
/** Znacznik swojego: niebieski trójkąt stałej wielkości na ekranie, widoczny także przez ściany. */
function tagMaterial(): THREE.SpriteMaterial {
  if (tagMat) return tagMat;
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = c.height = 64;
  g.fillStyle = "#5db4ff"; g.strokeStyle = "rgba(0,0,0,.7)"; g.lineWidth = 5; g.lineJoin = "round";
  g.beginPath(); g.moveTo(8, 12); g.lineTo(56, 12); g.lineTo(32, 54); g.closePath(); g.stroke(); g.fill();
  return (tagMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true, fog: false }));
}
/** Cel dłoni: nadgarstek (świat) i kierunek palców. */
interface Hold { at: [number, number, number]; fingers: THREE.Vector3 }
const F = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3(), M4 = new THREE.Matrix4();
const PO = new THREE.Vector3(), PD = new THREE.Vector3();
/** Blacha 1 × 1 (skalowana do pudełka tułowia), 1,2 cm grubości w rysunku, wygięta wokół ciała i zwężona przy szyi. */
function plateGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.96, 0.94, 0.012, 10, 8, 1), p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setXYZ(i, x * (y > 0.3 ? 0.72 : 1), y, p.getZ(i) - 0.16 * x * x);
  }
  g.computeVertexNormals();
  return g;
}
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
