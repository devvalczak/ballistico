/**
 * Mapa „Dolina” i broń ciężka (docs/VALLEY.md): wczytanie terenu, stanowiska budynków w wątkach, lot pocisków, wybuchy, leje, las.
 * `main.ts` woła `update` w pętli i kieruje tu trafienia oraz wybuchy, gdy scena to dolina.
 */
import * as THREE from "three";
import valleyJson from "../../../data/valley.json";
import { airOverpressurePa, createRng, getWarhead, simulateShot, createBullet, type Ammo, type Material, type SurfaceHit, type TraceEvent, type Vec3, type Warhead } from "../../core";
import { blastDirections } from "../../core/blast";
import { stepBullet } from "../../core/ballistics";
import { HEAVY, heavy, heavyState, heavyAmmo, solveDrop, solveElevation, type Fuze, type HeavyWeapon } from "../../core/heavy";
import { severRadiusM, treeBlastRatio } from "../../core/tree";
import type { BulletState } from "../../core/types";
import type { WalkWorld } from "../../core/walker";
import { DensityField } from "../../world/field";
import { craterFor } from "../../world/terrain";
import type { Collide } from "../../core/ragdoll";
import { grenadeCollide } from "../../world/grenadeworld";
import { Valley, parseValley, type PlacedSite, type ValleyCfg, type ValleyData } from "../../world/valley";
import { pasteChunk, type SiteCmd, type SiteEvt, type SiteResult } from "../sitehost";
import type { ValleyPanelState } from "../../ui/valleypanel";
import { Forest } from "./forest";
import { ammoPile, howitzerModel, mortarModel, roundModel, type GunModel } from "./guns";
import { OpenSite, meshHouse, siteMatrix, type HouseMesh, type Mesher } from "./siteview";
import { Grass, TerrainMesh, farMesh, waterMesh } from "./terrainmesh";

export interface ValleyHooks {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  solid: THREE.Material;
  glass: THREE.Material;
  materials: Map<string, Material>;
  mesher: Mesher;
  colorOf: (materialIdx: number) => [number, number, number];
  /** Błysk, dźwięk, wstrząs i uraz gracza: te same co dla granatu i RPG. */
  flash: (at: THREE.Vector3, energyJ: number) => void;
  hurt: (at: THREE.Vector3, energyJ: number) => void;
  plume: (at: THREE.Vector3, radius: number, color: [number, number, number], kind: "earth" | "smoke" | "dust" | "water") => void;
  gunshot: (at: THREE.Vector3, w: HeavyWeapon) => void;
  land: (at: THREE.Vector3, materialIdx: number, massKg: number, energyJ: number) => void;
  crack: (at: THREE.Vector3) => void;
  shadowDirty: () => void;
  note: (m: string) => void;
  toast: (m: string, s?: number) => void;
}
interface Round { w: HeavyWeapon; b: BulletState; fuze: Fuze; mesh: THREE.Group; prev: Vec3; age: number; target: Vec3 | null; whistled: boolean }
interface Gun { w: HeavyWeapon; m: GunModel; kick: number; next: number; turn: number; tilt: number; yaw0: number }
interface FragJob { c: THREE.Vector3; dirs: Float64Array; i: number; ammo: Ammo; seed: number; up: boolean }
interface Mission { w: HeavyWeapon; target: Vec3; left: number; at: number; fuze: Fuze; total: number }
export interface DamageRow { site: number; name: string; removedM3: number; bodyT: number; panels: number }

/** Fala otwiera stanowisko (liczone uszkodzenia) od ciśnienia, przy którym pękają szyby (Pa); najwyżej tyle budynków naraz. */
const OPEN_PA = 3500;
const MAX_HOUSES = 12;
const WORKERS = Math.max(2, Math.min(6, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 6) / 2)));
/** Ażurowy płot przepuszcza falę: budzi go dopiero wyższe ciśnienie (Pa) [P]. */
const FENCE_PA = 14000;
/** Budżet (ms) na klatkę na przyjmowanie siatek z wątków i na odłamki. */
const APPLY_MS = 4, FRAG_MS = 3;
const KIND_NAME: Record<string, string> = { cottage: "Dom drewniany", brick: "Dom z cegły", cube: "Dom piętrowy", barn: "Stodoła", shed: "Szopa", fence: "Płot" };
let cached: Promise<ValleyData> | null = null;
export function loadValley(): Promise<ValleyData> {
  const get = async (n: string): Promise<ArrayBuffer> => { const r = await fetch(`maps/valley/${n}.bin`); if (!r.ok) throw new Error(`maps/valley/${n}.bin: ${r.status}`); return r.arrayBuffer(); };
  cached ??= Promise.all([get("ground"), get("water"), get("canopy"), get("far")]).then(([a, b, c, d]) => parseValley(a, b, c, d));
  cached.catch(() => { cached = null; });
  return cached;
}

export class ValleyMode {
  valley: Valley | null = null;
  readonly group = new THREE.Group();
  walk: WalkWorld | null = null;
  ready = false;
  /** Ustawienia poligonu (panel F3 i klawisze). */
  fuze: Fuze = "impact";
  shots = 1;
  private terrain: TerrainMesh | null = null;
  private forest: Forest | null = null;
  private grass: Grass | null = null;
  private water: { value: number } | null = null;
  private houses = new Map<string, HouseMesh>();
  private inst = new Map<number, { meshes: THREE.InstancedMesh[]; i: number }>();
  private open = new Map<number, OpenSite>();
  private workers: Array<{ w: Worker; busy: boolean; dt: number; sites: Set<number>; stepMs: number; load: number }> = [];
  private inbox: Array<{ site: number; e: SiteEvt } | { site: number; poses: Float64Array }> = [];
  private rounds: Round[] = [];
  private guns = new Map<string, Gun>();
  private missions: Mission[] = [];
  private frags: FragJob[] = [];
  /** Fala w drodze do stanowisk: dociera po czasie, a otwieranie pól rozkłada się na klatki. */
  private waves: Array<{ s: PlacedSite; at: number; pa: number; cmd: Extract<SiteCmd, { t: "blast" }>; ground: boolean }> = [];
  private readonly clods: THREE.InstancedMesh;
  private clodState: Array<{ p: THREE.Vector3; v: THREE.Vector3; s: number; life: number }> = [];
  private clodNext = 0;
  private time = 0;
  private gen = 0;
  /** Gracz przy celowniku haubicy. */
  crew = false;
  readonly report = new Map<number, DamageRow>();
  readonly history: string[] = [];
  last: Mission | null = null;
  readonly stats = { sitesOpen: 0, bodies: 0, workerMs: 0, inbox: 0 };

  constructor(private h: ValleyHooks) {
    this.group.name = "dolina";
    this.clods = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x4a3a29 }), 500);
    this.clods.frustumCulled = false; this.clods.count = 0;
  }

  /** Buduje mapę od nowa (wejście do sceny, „Odbuduj dolinę”). */
  async build(onProgress: (m: string) => void = () => undefined): Promise<void> {
    this.clear();
    const gen = ++this.gen, h = this.h, step = async (m: string): Promise<boolean> => { onProgress(m); await new Promise((r) => setTimeout(r, 0)); return gen === this.gen; };
    const data = await loadValley();
    if (!(await step("teren"))) return;
    const v = new Valley(data, valleyJson as unknown as ValleyCfg);
    this.terrain = new TerrainMesh(v, h.solid);
    const s = v.cfg.start, eye = new THREE.Vector3(s.x, v.terrain.height(s.x, s.z) + 1.7, s.z);
    this.terrain.update(eye, 0);
    const far = farMesh(v), water = waterMesh(v, (h.scene.fog as THREE.Fog).color);
    this.water = water.time;
    if (!(await step("las"))) return;
    this.forest = new Forest(v, h.renderer);
    this.forest.onFell = (t, tip) => { h.land(tip, 1, 300, 200 * t.h); h.plume(tip, 2, [0.3, 0.3, 0.2], "dust"); h.shadowDirty(); };
    this.grass = new Grass(v);
    this.group.add(this.terrain.group, far, water.mesh, this.forest.group, this.grass.mesh, this.clods);
    if (!(await step("budynki"))) return;
    const kinds = new Map<string, PlacedSite[]>();
    for (const q of v.sites) { const k = `${q.kind}:${q.under}`, l = kinds.get(k); if (l) l.push(q); else kinds.set(k, [q]); }
    await Promise.all([...kinds].map(async ([k, l]) => {
      if (!this.houses.has(k)) this.houses.set(k, await meshHouse(l[0]!.field, h.mesher, h.solid, h.glass));
      if (gen !== this.gen) return;
      const m = this.houses.get(k)!, meshes: THREE.InstancedMesh[] = [];
      for (const [part, mat] of [[m.solid, h.solid], [m.glass, h.glass]] as const) {
        if (!part) continue;
        const im = new THREE.InstancedMesh(part.geo, mat, l.length);
        l.forEach((q, i) => im.setMatrixAt(i, siteMatrix(q)));
        im.castShadow = mat === h.solid; im.receiveShadow = true;
        if (mat === h.glass) im.renderOrder = 2;
        im.computeBoundingSphere();
        this.group.add(im); meshes.push(im);
      }
      l.forEach((q, i) => this.inst.set(q.id, { meshes, i }));
    }));
    if (gen !== this.gen) return;
    for (const id of ["howitzer", "mortar"]) {
      const at = v.cfg.guns[id]!, m = id === "howitzer" ? howitzerModel() : mortarModel(), y = v.terrain.height(at.x, at.z);
      m.root.position.set(at.x, y, at.z); m.root.rotation.y = (at.deg * Math.PI) / 180;
      const pile = ammoPile(id === "howitzer" ? 10 : 5), a = m.root.rotation.y, px = at.x - Math.sin(a) * 3.6 + Math.cos(a) * 2.8, pz = at.z - Math.cos(a) * 3.6 - Math.sin(a) * 2.8;
      pile.position.set(px, v.terrain.height(px, pz), pz); pile.rotation.y = a + 0.4;
      this.group.add(m.root, pile);
      const g: Gun = { w: heavy(id), m, kick: 0, next: 0, turn: 0, tilt: id === "mortar" ? 1.2 : 0.02, yaw0: m.root.rotation.y };
      m.tilt.rotation.x = -g.tilt;
      this.guns.set(id, g);
    }
    this.valley = v;
    this.walk = v.walkWorld();
    h.scene.add(this.group);
    this.ready = true;
    h.shadowDirty();
    h.note(`dolina: ${v.trees.length} drzew, ${v.sites.length} stanowisk`);
  }

  clear(): void {
    this.gen++;
    this.ready = false; this.crew = false;
    for (const w of this.workers) w.w.terminate();
    this.workers = [];
    for (const o of this.open.values()) o.dispose();
    this.open.clear(); this.inst.clear(); this.inbox = [];
    this.terrain?.dispose();
    for (const o of [...this.group.children]) { this.group.remove(o); if (o instanceof THREE.InstancedMesh && o !== this.clods) o.dispose(); }
    this.h.scene.remove(this.group);
    this.rounds = []; this.missions = []; this.frags = []; this.waves = []; this.guns.clear(); this.report.clear();
    this.clodState = []; this.clods.count = 0;
    this.valley = null; this.walk = null; this.terrain = null; this.forest = null; this.grass = null;
  }

  solidAt(p: { x: number; y: number; z: number }): boolean { return !!this.valley && p.y < this.valley.terrain.height(p.x, p.z) - 0.02; }
  /** Styk małej kuli (granat) z terenem i budynkami. */
  get collide(): Collide | null {
    const v = this.valley;
    if (!v) return null;
    return (x, y, z, r) => {
      const h = v.terrain.height(x, z), n = v.terrain.normal(x, z, 0.5), depth = r - (y - h) * n.y;
      if (depth > 0) return { nx: n.x, ny: n.y, nz: n.z, depth };
      let best: ReturnType<Collide> = null;
      for (const s of v.sitesNear(x, z, r)) {
        const p = s.toLocal({ x, y, z });
        if (p.x < -r || p.y < -r || p.z < -r || p.x > s.box.nx * s.box.cell + r || p.y > s.box.ny * s.box.cell + r || p.z > s.box.nz * s.box.cell + r) continue;
        const q = this.siteCollide(s)(p.x, p.y, p.z, r);
        if (q && (!best || q.depth > best.depth)) { const w = s.dirToWorld({ x: q.nx, y: q.ny, z: q.nz }); best = { nx: w.x, ny: w.y, nz: w.z, depth: q.depth }; }
      }
      return best;
    };
  }
  private readonly coll = new WeakMap<DensityField, Collide>();
  private siteCollide(s: PlacedSite): Collide { let c = this.coll.get(s.field); if (!c) { c = grenadeCollide(s.field); this.coll.set(s.field, c); } return c; }

  /** Klawisze poligonu; true = obsłużony. */
  key(code: string): boolean {
    const id = { Digit5: "howitzer", Digit6: "mortar", Digit7: "bomb" }[code];
    if (id) { const p = this.pointed(); if (!p) this.h.toast("Wskaż cel celownikiem (N: lornetka)"); else this.fire(id, p.at); return true; }
    if (code === "Digit8") { this.fuze = this.fuze === "impact" ? "delay" : this.fuze === "delay" ? "air" : "impact"; return true; }
    if (code === "Digit9") { this.shots = { 1: 4, 4: 8, 8: 1 }[this.shots] ?? 1; return true; }
    if (code === "Digit0") { this.repeat(); return true; }
    return code === "KeyN";
  }

  raycast(o: Vec3, d: Vec3, m: number): SurfaceHit | null { return this.valley?.raycast(o, d, m) ?? null; }

  // --- stanowiska ---
  private send(id: number, c: SiteCmd, transfer: ArrayBuffer[] = []): void { this.workers.find((w) => w.sites.has(id))?.w.postMessage(c, transfer); }
  private worker(): (typeof this.workers)[number] | null {
    if (this.workers.length < WORKERS) {
      try {
        const w = { w: new Worker(new URL("../siteworker.ts", import.meta.url), { type: "module" }), busy: false, dt: 0, sites: new Set<number>(), stepMs: 0, load: 0 };
        w.w.onmessage = (e: MessageEvent<{ result?: SiteResult; error?: string }>) => {
          if (e.data.error) { this.h.note(`dolina, wątek: ${e.data.error.slice(0, 400)}`); console.error("dolina, wątek:", e.data.error); }
          if (!e.data.result) return;
          w.busy = false; w.stepMs = e.data.result.stepMs;
          for (const s of e.data.result.sites) { for (const ev of s.events) this.inbox.push({ site: s.id, e: ev }); this.inbox.push({ site: s.id, poses: s.poses }); }
        };
        this.workers.push(w);
        return w;
      } catch (e) { this.h.note(`dolina: brak wątku (${String(e)})`); }
    }
    return [...this.workers].sort((a, b) => a.load - b.load)[0] ?? null;
  }
  /** Stanowisko przechodzi z instancji na własne pole i wątek. */
  private openSite(s: PlacedSite, load = 1): boolean {
    if (s.open) return true;
    const w = this.worker(), v = this.valley!, house = this.houses.get(`${s.kind}:${s.under}`);
    if (!w || !house) return false;
    s.own((f) => { const c = new DensityField(f.nx, f.ny, f.nz, f.cell); c.dens.set(f.dens); c.material.set(f.material); return c; });
    const ground = s.groundPatch(v.terrain, s.kind === "fence" ? 5 : 24);
    w.sites.add(s.id); w.load += load;
    w.w.postMessage({ t: "open", id: s.id, kind: s.kind, under: s.under, ground } satisfies SiteCmd, [ground.h.buffer as ArrayBuffer]);
    const o = new OpenSite(s, house, this.h.solid, this.h.glass), i = this.inst.get(s.id)!, zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const m of i.meshes) { m.setMatrixAt(i.i, zero); m.instanceMatrix.needsUpdate = true; }
    this.group.add(o.group);
    this.open.set(s.id, o);
    return true;
  }

  private drain(): void {
    const t0 = performance.now(), v = this.valley!;
    let n = 0;
    for (; n < this.inbox.length && performance.now() - t0 < APPLY_MS; n++) {
      const q = this.inbox[n]!, o = this.open.get(q.site);
      if (!o) continue;
      const W = (p: { x: number; y: number; z: number }): THREE.Vector3 => { const r = o.site.toWorld(p); return new THREE.Vector3(r.x, r.y, r.z); };
      if ("poses" in q) {
        o.poses(q.poses, (at, mass, mi, dv) => {
          const p = W(at), E = 0.5 * mass * dv * dv;
          this.h.land(p, mi, mass, E);
          if (mass > 80) this.h.plume(p, Math.min(4, 0.35 * Math.cbrt(mass)), this.dustColor(mi), "dust");
        });
        continue;
      }
      const e = q.e;
      if (e.t === "chunk") { pasteChunk(o.site.field, e.key, e.dens, e.material); o.chunk(e.key, e.data); this.h.shadowDirty(); }
      else if (e.t === "body") o.body(e.body);
      else if (e.t === "gone") o.gone(e.id);
      else if (e.t === "dust") { const m3 = e.m3; if (m3 > 0.002) this.h.plume(W({ x: e.at[0], y: e.at[1], z: e.at[2] }), Math.min(9, 5 * Math.cbrt(m3)), this.dustColor(e.materialIdx), "dust"); }
      else if (e.t === "slow") this.h.note(`dolina, wątek: długi krok (${o.site.kind} ${o.site.id}): ${e.what} ms`);
      else if (e.t === "report") {
        const name = `${KIND_NAME[o.site.kind] ?? o.site.kind} ${o.site.id}`;
        this.report.set(o.site.id, { site: o.site.id, name, removedM3: e.removedM3, bodyT: e.bodyKg / 1000, panels: e.panels });
        this.h.note(`dolina: ${name}: rozkruszone ${e.removedM3.toFixed(2)} m³, odpadło ${(e.bodyKg / 1000).toFixed(1)} t w ${e.bodies} bryłach, panele ${e.panels}, praca wątku ${e.ms.toFixed(0)} ms`);
      }
    }
    this.inbox.splice(0, n);
    this.stats.inbox = this.inbox.length;
    void v;
  }
  private dustColor(mi: number): [number, number, number] { const c = mi > 0 ? this.h.colorOf(mi) : [0.4, 0.38, 0.35]; return [0.45 * c[0]! + 0.36, 0.45 * c[1]! + 0.35, 0.45 * c[2]! + 0.33]; }

  /** Trafienie pociskiem (także odłamkiem): ślad w budynku, kurz na ziemi. */
  impact(e: Extract<TraceEvent, { kind: "impact" }>): void {
    const v = this.valley;
    if (!v) return;
    const p = new THREE.Vector3(e.hit.point.x, e.hit.point.y, e.hit.point.z);
    if (e.hit.site !== undefined && e.hit.local) {
      if (!this.openSite(v.sites[e.hit.site]!)) return;
      const l = e.hit.local;
      this.send(e.hit.site, { t: "hit", id: e.hit.site, e: { ...e, dir: l.dir, hit: { ...e.hit, point: l.point, normal: l.normal } } });
    } else if (e.hit.ground) this.h.plume(p, 0.25 + 0.015 * Math.cbrt(e.result.energyDeposited), v.waterDepth(p.x, p.z) > 0 ? [0.7, 0.74, 0.76] : [0.27, 0.21, 0.15], "dust");
  }

  /** Wybuch głowicy ze środkiem `c`: lej, budynki w zasięgu, drzewa, odłamki. */
  explode(wh: Warhead, c: THREE.Vector3, buriedM = 0): void {
    const v = this.valley;
    if (!v) return;
    const E = wh.blastEnergyJ, air = E * (wh.airBlastFraction ?? 1), T = v.terrain, gy = T.height(c.x, c.z), kg = E / 4.184e6, wet = v.waterDepth(c.x, c.z);
    const up = buriedM > 0 ? -buriedM : c.y - gy, airJ = air / (1 + 2 * Math.max(0, -up) / Math.cbrt(kg)); // przykrycie ziemią tłumi falę [P]
    this.h.flash(c, E);
    this.h.hurt(c, airJ);
    const shape = T.inside(c.x, c.z) ? craterFor(kg, up) : null, near: PlacedSite[] = [];
    if (shape) {
      this.terrain!.mark(v.crater(c.x, c.z, shape)); this.grass!.invalidate();
      const R = Math.max(1.5, 2.1 * Math.cbrt(kg)); // słup wyrzuconej ziemi: kilka średnic leja [P]
      this.h.plume(new THREE.Vector3(c.x, gy + 0.3, c.z), R, wet > 0.3 ? [0.86, 0.9, 0.92] : [0.27, 0.2, 0.14], wet > 0.3 ? "water" : "earth");
      if (wet <= 0.3) this.throwClods(new THREE.Vector3(c.x, gy + 0.2, c.z), shape.diameterM);
    }
    this.h.plume(c, 0.9 * Math.cbrt(kg) + 0.6, [0.17, 0.16, 0.15], "smoke");
    // Budynki: od najbliższych, dopóki ciśnienie padające przekracza próg.
    const list = v.sites.map((s) => { const p = s.toLocal(c), b = s.box, d = Math.hypot(Math.max(0, -p.x, p.x - b.nx * b.cell), Math.max(0, -p.y, p.y - b.ny * b.cell), Math.max(0, -p.z, p.z - b.nz * b.cell)); return { s, d }; }).sort((a, b) => a.d - b.d);
    const queued = new Set(this.waves.map((q) => q.s));
    let houses = [...this.open.values()].filter((o) => o.site.kind !== "fence").length + [...queued].filter((s) => !s.open && s.kind !== "fence").length;
    for (const { s, d } of list) {
      const pa = airOverpressurePa(airJ, Math.max(0.3, d));
      if (pa < OPEN_PA) break;
      if (s.kind === "fence" && pa < FENCE_PA) continue;
      if (!s.open && !queued.has(s) && s.kind !== "fence") { if (houses >= MAX_HOUSES) continue; houses++; }
      // Czoło fali wyprzedza dźwięk; średnia prędkość z bliska ok. 600 m/s, dalej 340 m/s [P].
      this.waves.push({ s, pa, at: this.time + (d < 30 ? d / 600 : 0.05 + (d - 30) / 340), cmd: { t: "blast", id: s.id, c: s.toLocal(c), energyJ: E, airJ, sourceRadiusM: wh.sourceRadiusM ?? 0 }, ground: !!shape && d < 3 * shape.diameterM });
      near.push(s);
    }
    // Drzewa: impuls fali; w samym leju wyrwane.
    let fell = 0;
    for (const n of v.treesNear(c.x, c.z, 45)) {
      const t = v.trees[n]!, dx = t.x - c.x, dz = t.z - c.z, r = Math.max(0.3, Math.hypot(dx, dz, Math.max(0, c.y - t.y - 0.6 * t.h))), q = treeBlastRatio(airJ, r, t.h, 2 * t.r);
      const trunk = Math.hypot(dx, dz, Math.max(0, t.y - c.y, c.y - t.y - 0.8 * t.h));
      if (t.state || (q < 1 && trunk > severRadiusM(E) && !(shape && Math.hypot(dx, dz) < shape.diameterM / 2))) continue;
      this.forest!.fell(n, dx || 0.1, dz, 0.3 + 0.5 * Math.sqrt(Math.min(9, q))); fell++;
    }
    const f = wh.fragments;
    if (f && up > -0.8) {
      const ammo = { id: `${wh.id}_frag`, name: `odłamek ${wh.name}`, caliber: "frag", type: "FMJ", massKg: f.massKg, diameterM: f.diameterM, muzzleVelocityMs: f.muzzleVelocityMs, dragCoefficient: f.dragCoefficient, penetration: f.penetration, expansion: f.expansion, ricochetFactor: f.ricochetFactor } as Ammo;
      this.frags.push({ c: c.clone(), dirs: blastDirections(f.count), i: 0, ammo, seed: (Math.random() * 2 ** 32) >>> 0, up: up < 1 });
    }
    const line = `${wh.name}: ${shape ? `lej ${shape.diameterM.toFixed(1)} × ${shape.depthM.toFixed(1)} m` : "bez leja"}, budynki ${near.filter((s) => s.kind !== "fence").length}, płoty ${near.filter((s) => s.kind === "fence").length}, drzewa ${fell}`;
    this.history.unshift(line); this.history.length = Math.min(8, this.history.length);
    this.h.note(`dolina: wybuch ${line} w (${c.x.toFixed(1)}, ${c.y.toFixed(1)}, ${c.z.toFixed(1)})`);
  }
  private throwClods(at: THREE.Vector3, D: number): void {
    const n = Math.min(220, Math.round(60 * D ** 0.7));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, el = 0.7 + 0.75 * Math.random(), sp = (5 + 11 * Math.random() ** 2) * Math.sqrt(D) * 0.8;
      const q = { p: at.clone().add(new THREE.Vector3(Math.cos(a) * D * 0.25 * Math.random(), 0, Math.sin(a) * D * 0.25 * Math.random())), v: new THREE.Vector3(Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(a) * Math.cos(el) * sp), s: (0.03 + 0.12 * Math.random() ** 3) * Math.min(1.6, 0.6 + D / 6), life: 25 };
      if (this.clodState.length < 500) this.clodState.push(q); else { this.clodState[this.clodNext] = q; this.clodNext = (this.clodNext + 1) % 500; }
    }
  }

  // --- ogień ---
  /** Ogień pośredni: `shots` pocisków z broni `id` w punkt. */
  fire(id: string, target: Vec3): boolean {
    if (!this.ready) return false;
    const w = heavy(id);
    const m: Mission = { w, target, left: this.shots, total: this.shots, at: this.time, fuze: this.fuze };
    if (!this.aim(m)) { this.h.toast(`${w.name}: cel poza zasięgiem`); return false; }
    this.missions.push(m); this.last = m;
    return true;
  }
  repeat(): void { if (this.last) { const m = { ...this.last, left: this.shots, total: this.shots, at: this.time, fuze: this.fuze }; this.missions.push(m); } }
  private aim(m: Mission): { elev: number; t: number; az: number } | null {
    if (m.w.dropM) return { elev: 0, az: 0, t: solveDrop(m.w, m.w.dropM).t };
    const g = this.guns.get(m.w.id)!, o = this.muzzle(g), dx = m.target.x - o.x, dz = m.target.z - o.z, s = solveElevation(m.w, Math.hypot(dx, dz), m.target.y - o.y);
    return s ? { ...s, az: Math.atan2(dx, dz) } : null;
  }
  private muzzle(g: Gun): THREE.Vector3 { g.m.root.updateWorldMatrix(true, true); return g.m.tilt.localToWorld(g.m.muzzle.clone()); }
  private setGun(g: Gun, az: number, elev: number): void {
    g.turn = Math.atan2(Math.sin(az - g.yaw0), Math.cos(az - g.yaw0)); g.tilt = elev;
    g.m.turn.rotation.y = g.turn; g.m.tilt.rotation.x = -elev;
  }
  private launch(m: Mission): number {
    const a = this.aim(m);
    if (!a) return 0;
    const sc = m.w.dispersionMil / 1000, g2 = (): number => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.283 * Math.random());
    if (m.w.dropM) {
      const d = solveDrop(m.w, m.w.dropM), az = 2.4, off = m.total > 1 ? (m.total - m.left - (m.total - 1) / 2) * 14 : 0, dirx = Math.sin(az), dirz = Math.cos(az), e = m.w.dropM * sc;
      const p = { x: m.target.x - dirx * (d.lead - off) + e * g2(), y: m.target.y + m.w.dropM, z: m.target.z - dirz * (d.lead - off) + e * g2() };
      this.spawnRound(m.w, p, { x: dirx * m.w.speedMs, y: 0, z: dirz * m.w.speedMs }, m.fuze, m.target);
      return a.t;
    }
    const g = this.guns.get(m.w.id)!, az = a.az + sc * g2(), el = a.elev + sc * g2();
    this.setGun(g, a.az, a.elev);
    this.shoot(g, az, el, m.fuze, m.target);
    return a.t;
  }
  private shoot(g: Gun, az: number, el: number, fuze: Fuze, target: Vec3 | null): void {
    const o = this.muzzle(g), d = { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: Math.cos(az) * Math.cos(el) }, v = g.w.speedMs;
    this.spawnRound(g.w, { x: o.x, y: o.y, z: o.z }, { x: d.x * v, y: d.y * v, z: d.z * v }, fuze, target);
    g.kick = 1;
    this.h.gunshot(o, g.w);
    const big = g.w.id === "howitzer";
    this.h.plume(new THREE.Vector3(o.x + d.x * 1.5, o.y + d.y * 1.5, o.z + d.z * 1.5), big ? 3 : 1.2, [0.62, 0.61, 0.58], "smoke");
    if (big) this.h.plume(new THREE.Vector3(o.x, this.valley!.terrain.height(o.x, o.z) + 0.2, o.z), 2.2, [0.48, 0.42, 0.33], "dust");
  }
  private spawnRound(w: HeavyWeapon, p: Vec3, vel: Vec3, fuze: Fuze, target: Vec3 | null): void {
    const mesh = roundModel(w.diameterM, w.id === "bomb");
    this.group.add(mesh);
    this.rounds.push({ w, b: heavyState(w, p, vel), fuze, mesh, prev: p, age: 0, target, whistled: false });
  }

  /** Obsługa haubicy: celownik daje kierunek, strzał idzie wprost (ogień na wprost przez dolinę). */
  get nearGun(): boolean { const g = this.guns.get("howitzer"), c = this.h.camera.position; return !!g && this.ready && Math.hypot(g.m.root.position.x - c.x, g.m.root.position.z - c.z) < 4; }
  crewAim(yaw: number, pitch: number): void {
    const g = this.guns.get("howitzer");
    if (!g) return;
    const az = yaw + Math.PI, rel = Math.atan2(Math.sin(az - g.yaw0), Math.cos(az - g.yaw0)), t = Math.max(-0.42, Math.min(0.42, rel));
    this.setGun(g, g.yaw0 + t, Math.max(-0.17, Math.min(1.1, pitch)));
  }
  crewEye(): THREE.Vector3 { const g = this.guns.get("howitzer")!; g.m.root.updateWorldMatrix(true, true); return g.m.turn.localToWorld(new THREE.Vector3(-0.42, 1.34, -0.7)); }
  crewFire(): void {
    const g = this.guns.get("howitzer");
    if (!g || this.time < g.next) return;
    g.next = this.time + g.w.reloadS;
    this.shoot(g, g.yaw0 + g.turn, g.tilt, this.fuze, null);
  }
  crewReloadLeft(): number { return Math.max(0, (this.guns.get("howitzer")?.next ?? 0) - this.time); }

  private updateRounds(dt: number): void {
    const v = this.valley!;
    for (let i = this.rounds.length - 1; i >= 0; i--) {
      const r = this.rounds[i]!;
      let left = dt, boom: THREE.Vector3 | null = null, buried = 0;
      r.age += dt;
      while (left > 1e-6 && !boom) {
        const h = Math.min(left, 1 / 240), n = stepBullet(r.b, h), dx = n.pos.x - r.b.pos.x, dy = n.pos.y - r.b.pos.y, dz = n.pos.z - r.b.pos.z, L = Math.hypot(dx, dy, dz) || 1e-9, d = { x: dx / L, y: dy / L, z: dz / L };
        left -= h;
        if (r.fuze === "air" && r.age > 0.3 && (!r.target || Math.hypot(n.pos.x - r.target.x, n.pos.z - r.target.z) < 25) && n.pos.y - v.terrain.height(n.pos.x, n.pos.z) < r.w.burstM) { boom = new THREE.Vector3(n.pos.x, n.pos.y, n.pos.z); break; }
        let hit = v.raycast(r.b.pos, d, L);
        // Lustro wody: zapalnik uderzeniowy działa od razu, ze zwłoką pocisk dochodzi do dna.
        const wet = v.waterDepth(n.pos.x, n.pos.z), top = v.terrain.height(n.pos.x, n.pos.z) + wet;
        if (wet > 0.15 && n.pos.y < top && r.fuze !== "delay") { boom = new THREE.Vector3(n.pos.x, top, n.pos.z); break; }
        // Zwłoka nie rusza od desek płotu: pocisk je przebija i leci dalej.
        if (hit && r.fuze === "delay" && hit.site !== undefined && v.sites[hit.site]!.kind === "fence") {
          const tr = simulateShot({ raycast: (a, b, m) => v.raycast(a, b, m) }, heavyAmmo(r.w), createBullet(heavyAmmo(r.w), r.b.pos, d, Math.hypot(n.vel.x, n.vel.y, n.vel.z)), { rng: createRng(1), materials: this.h.materials, maxTime: h, maxEvents: 1 });
          for (const e of tr.events) if (e.kind === "impact") this.impact(e);
          const o = { x: hit.point.x + d.x * 0.15, y: hit.point.y + d.y * 0.15, z: hit.point.z + d.z * 0.15 };
          hit = L > hit.distance + 0.15 ? v.raycast(o, d, L - hit.distance - 0.15) : null;
        }
        r.b = n;
        if (!hit) continue;
        const sp = Math.hypot(n.vel.x, n.vel.y, n.vel.z);
        let p = { x: hit.point.x, y: hit.point.y, z: hit.point.z }, ground = hit.ground === true;
        if (r.fuze === "delay" && !ground) {
          // Zwłoka: przez ściany i drzewa dalej tym samym kierunkiem; ziemia zatrzymuje, reszta zwłoki to zagłębienie.
          const reach = sp * r.w.delayS, o = { x: p.x + d.x * 0.02, y: p.y + d.y * 0.02, z: p.z + d.z * 0.02 }, t = v.terrain.raycast(o, d, reach);
          const go = t ?? reach;
          p = { x: o.x + d.x * go, y: o.y + d.y * go, z: o.z + d.z * go }; ground = t !== null;
          // Otwory po przejściu: pocisk 155 mm wybija przestrzelinę zwykłą drogą trafień.
          const tr = simulateShot({ raycast: (a, b, m) => { const q = v.raycast(a, b, m); return q && !q.ground ? q : null; } }, heavyAmmo(r.w), createBullet(heavyAmmo(r.w), r.prev, d, sp), { rng: createRng(1), materials: this.h.materials, maxTime: r.w.delayS + 0.02, maxEvents: 6 });
          for (const e of tr.events) if (e.kind === "impact" && e.result.outcome === "penetrate") this.impact(e);
        }
        if (r.fuze === "delay" && ground) buried = Math.min(r.w.digM * Math.max(0.3, -d.y + 0.25), sp * r.w.delayS);
        // Zapalnik uderzeniowy działa z opóźnieniem rzędu 0,3 ms: pocisk zdąży wejść kilkanaście centymetrów w ścianę.
        else if (!ground) p = { x: p.x + d.x * Math.min(0.12, sp * 3e-4), y: p.y + d.y * Math.min(0.12, sp * 3e-4), z: p.z + d.z * Math.min(0.12, sp * 3e-4) };
        else p = { x: p.x - d.x * 0.1, y: p.y + 0.15, z: p.z - d.z * 0.1 };
        boom = new THREE.Vector3(p.x, p.y, p.z);
      }
      r.prev = r.b.pos;
      if (boom || r.age > 90 || Math.abs(r.b.pos.x) > 6000 || r.b.pos.y < -200) {
        this.group.remove(r.mesh); this.rounds.splice(i, 1);
        if (boom) this.explode(getWarhead(r.w.warhead), boom, buried);
        continue;
      }
      r.mesh.position.set(r.b.pos.x, r.b.pos.y, r.b.pos.z);
      r.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(r.b.vel.x, r.b.vel.y, r.b.vel.z).normalize());
    }
  }

  private updateFrags(): void {
    const t0 = performance.now(), v = this.valley!;
    while (this.frags.length > 0 && performance.now() - t0 < FRAG_MS) {
      const j = this.frags[0]!, k = j.i++;
      if (3 * k >= j.dirs.length) { this.frags.shift(); continue; }
      const d = { x: j.dirs[3 * k]!, y: j.dirs[3 * k + 1]!, z: j.dirs[3 * k + 2]! };
      if (j.up && d.y < -0.05) continue;
      const rng = createRng((j.seed + k * 2654435761) >>> 0);
      const tr = simulateShot(v, j.ammo, createBullet(j.ammo, { x: j.c.x, y: j.c.y, z: j.c.z }, d, j.ammo.muzzleVelocityMs * (0.85 + 0.3 * rng())), { rng, materials: this.h.materials, maxTime: 0.2, dt: 1 / 120, maxEvents: 3 });
      for (const e of tr.events) if (e.kind === "impact" && (e.hit.site !== undefined || k % 6 === 0)) this.impact(e);
    }
  }

  update(dt: number, sdt: number): void {
    const v = this.valley;
    if (!v || !this.ready) return;
    const cam = this.h.camera.position;
    this.time += sdt;
    this.water!.value = this.time;
    for (const m of [...this.missions]) {
      if (this.time < m.at) continue;
      const t = this.launch(m);
      if (m.left === m.total && t > 2.5) this.h.toast(`${m.w.name}: ${m.total}× ${m.w.round}, lot ${t.toFixed(0)} s`, Math.min(5, t));
      m.left--; m.at = this.time + (m.w.dropM ? 0.25 : m.w.reloadS);
      if (m.left <= 0) this.missions.splice(this.missions.indexOf(m), 1);
    }
    this.updateRounds(sdt);
    this.updateFrags();
    for (let t0 = performance.now(); this.waves.length > 0 && performance.now() - t0 < 2;) {
      const i = this.waves.findIndex((q) => q.at <= this.time);
      if (i < 0) break;
      const q = this.waves.splice(i, 1)[0]!, was = q.s.open;
      if (!this.openSite(q.s, q.s.kind === "fence" ? 0.2 : q.pa > 40e3 ? 20 : q.pa > 12e3 ? 6 : 2)) continue; // ciężko trafiony dom dostaje wątek prawie dla siebie
      if (was && q.ground) { const g = q.s.groundPatch(v.terrain, q.s.kind === "fence" ? 5 : 24); this.send(q.s.id, { t: "ground", id: q.s.id, ground: g }, [g.h.buffer as ArrayBuffer]); }
      this.send(q.s.id, q.cmd);
    }
    for (const g of this.guns.values()) { g.kick = Math.max(0, g.kick - sdt / 1.4); const k = g.kick; g.m.recoil.position.z = -(g.w.id === "howitzer" ? 0.95 : 0.06) * (k > 0.93 ? (1 - k) / 0.07 : (k / 0.93) ** 1.6); }
    // Wątki stanowisk: najwyżej jeden krok w drodze; uspokojone (bez pracy) liczą się rzadko.
    for (const w of this.workers) {
      w.dt += sdt;
      if (w.busy || w.dt <= 0 || w.sites.size === 0) continue;
      w.busy = true;
      w.w.postMessage({ t: "step", dt: Math.min(w.dt, 0.1) } satisfies SiteCmd);
      w.dt = 0;
    }
    this.drain();
    let bodies = 0;
    for (const o of this.open.values()) { o.smooth(sdt); bodies += o.bodies.size; }
    this.stats.sitesOpen = this.open.size; this.stats.bodies = bodies; this.stats.workerMs = Math.max(0, ...this.workers.map((w) => w.stepMs));
    if (this.forest!.update(cam, sdt)) this.h.shadowDirty();
    this.terrain!.update(cam, 4);
    this.grass!.update(cam);
    this.updateClods(sdt);
    void dt;
  }
  private updateClods(dt: number): void {
    if (this.clodState.length === 0) return;
    const m = new THREE.Matrix4(), T = this.valley!.terrain;
    let moved = false;
    this.clodState.forEach((c, i) => {
      if (c.life <= 0) return;
      moved = true; c.life -= dt;
      c.v.y -= 9.81 * dt; c.v.multiplyScalar(1 - 0.12 * dt); c.p.addScaledVector(c.v, dt);
      const y = T.height(c.p.x, c.p.z);
      if (c.p.y < y) { c.p.y = y; if (c.v.length() < 2) c.life = 0; c.v.y = Math.abs(c.v.y) * 0.12; c.v.x *= 0.4; c.v.z *= 0.4; }
      this.clods.setMatrixAt(i, m.makeRotationY(i).scale(new THREE.Vector3(c.s, c.s * 0.75, c.s)).setPosition(c.p));
    });
    if (moved) { this.clods.count = this.clodState.length; this.clods.instanceMatrix.needsUpdate = true; }
  }

  /** Punkt pod celownikiem (cel ognia pośredniego). */
  pointed(): { at: Vec3; distance: number } | null {
    const c = this.h.camera, d = new THREE.Vector3();
    c.getWorldDirection(d);
    const hit = this.valley?.raycast({ x: c.position.x, y: c.position.y, z: c.position.z }, { x: d.x, y: d.y, z: d.z }, 1600);
    return hit ? { at: hit.point, distance: hit.distance } : null;
  }
  private panelAt = -1;
  private range: number | null = null;
  panel(zoom: number): ValleyPanelState {
    if (this.time - this.panelAt > 0.15 || this.time < this.panelAt) { this.panelAt = this.time; this.range = this.pointed()?.distance ?? null; }
    const g = this.guns.get("howitzer");
    return {
      weapons: HEAVY.map((w, i) => ({ key: String(5 + i), name: `${w.name} (${w.round})` })), fuze: { impact: "uderzeniowy", delay: "ze zwłoką", air: "w powietrzu" }[this.fuze], shots: this.shots,
      range: this.range === null ? null : Math.round(this.range), zoom, crew: this.crew && g ? { elevDeg: +((g.tilt * 180) / Math.PI).toFixed(1), reloadS: +this.crewReloadLeft().toFixed(1) } : null,
      history: this.history, damage: [...this.report.values()].filter((d) => d.removedM3 + d.bodyT > 0.05).sort((a, b) => b.bodyT + b.removedM3 - a.bodyT - a.removedM3), inFlight: this.rounds.length,
    };
  }
}
