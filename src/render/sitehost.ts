/**
 * Stanowiska doliny w osobnym wątku (docs/VALLEY.md): pole jednego budynku, wybuch, trafienia, odrywanie, panele pod falą i fizyka brył liczone
 * tymi samymi funkcjami co w `main.ts` (`BlastJob`, `scanSections` przez `detachOverloadedGen`, `AirPanelJob`, `FragmentSystem`), ale poza
 * wątkiem gry: następstwa pocisku 155 mm to ok. 2 s pracy na dom. Główny wątek dostaje siatki, zmienione wycinki pola i pozy brył.
 * Bez DOM: działa w workerze (`siteworker.ts`) i w testach.
 */
import * as THREE from "three";
import { airOverpressurePa, type Material, type TraceEvent, type Vec3 } from "../core";
import { fieldCompStrengthPa, fieldStrengthPa } from "../core/section";
import { AirPanelJob, yieldLinePieces } from "../world/airload";
import { BlastJob, airRoute, blastTransmission } from "../world/blast";
import { gasDecayS, gasPressurePa, gasPushMs } from "../core/gasroom";
import { gasRoom } from "../world/gasroom";
import { applyImpact } from "../world/damage";
import { crumbleThin, detachFloating, detachOverloadedGen, detachPoints, hangingComponentsGen, type DetachResult } from "../world/detach";
import { ISO_D, materialIdFromIndex, type Bounds, type DensityField } from "../world/field";
import { fillSoil, trimSoil, type GroundPatch, type SiteField } from "../world/sitefield";
import { CHUNK, meshChunk, type MeshData } from "../world/surfaceNets";
import { buildSite } from "../world/valleyhouses";
import { FragmentSystem } from "./fragments";

export type SiteCmd =
  /** `under`: ziemia pod podłogą (m), jak przy budowie pola w wątku głównym. */
  | { t: "open"; id: number; kind: string; under: number; ground: GroundPatch }
  | { t: "ground"; id: number; ground: GroundPatch }
  | { t: "blast"; id: number; c: Vec3; energyJ: number; airJ: number; sourceRadiusM: number }
  | { t: "hit"; id: number; e: Extract<TraceEvent, { kind: "impact" }> }
  | { t: "close"; id: number }
  | { t: "step"; dt: number };

export interface SiteBodyMsg { id: number; mass: number; materialIdx: number; radius: number; meshes: MeshData[] }
export type SiteEvt =
  /** Kafel pola 32³ po zmianie: siatka i zawartość (gęstość, materiał) do trafień i chodzenia w wątku gry. */
  | { t: "chunk"; key: number; data: MeshData | null; dens: Uint16Array; material: Uint8Array }
  | { t: "body"; body: SiteBodyMsg }
  | { t: "gone"; id: number }
  /** Pył z kruszenia: miejsce, objętość sproszkowana (m³) i materiał. */
  | { t: "dust"; at: [number, number, number]; m3: number; materialIdx: number }
  | { t: "land"; at: [number, number, number]; energyJ: number; massKg: number; materialIdx: number }
  /** Krok wątku dłuższy niż 0,7 s: co go zajęło (ms). */
  | { t: "slow"; what: string }
  | { t: "report"; removedM3: number; bodies: number; bodyKg: number; panels: number; ms: number };
export interface SiteResult {
  sites: Array<{ id: number; events: SiteEvt[]; poses: Float64Array; busy: boolean }>;
  stepMs: number;
}

/** Praca następstw (ms) na krok wątku, zanim policzy ruch brył. */
const WORK_MS = 80;
/** Budżet kroków fizyki stanowiska (ms) na krok wątku. */
const STEP_MS = 24;
const OVERLOAD_MARGIN = 24;
/** Najczęściej co tyle (ms) przebudowuje się siatka tego samego kafla, dopóki trwają następstwa. */
const REMESH_MS = 350;

const grow = (a: Bounds | null, b: Bounds): Bounds =>
  a ? { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), k0: Math.min(a.k0, b.k0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1), k1: Math.max(a.k1, b.k1) } : { ...b };
const pad = (b: Bounds, m: number, f: DensityField): Bounds => ({
  i0: Math.max(0, b.i0 - m), j0: Math.max(0, b.j0 - m), k0: Math.max(0, b.k0 - m), i1: Math.min(f.nx - 1, b.i1 + m), j1: Math.min(f.ny - 1, b.j1 + m), k1: Math.min(f.nz - 1, b.k1 + m),
});

/** Zawartość kafla `CHUNK`³ (poza polem zera). */
function copyChunk(f: DensityField, cx: number, cy: number, cz: number): { dens: Uint16Array; material: Uint8Array } {
  const N = CHUNK, dens = new Uint16Array(N ** 3), material = new Uint8Array(N ** 3), i0 = cx * N, w = Math.min(N, f.nx - i0);
  for (let k = 0; k < N && cz * N + k < f.nz; k++) for (let j = 0; j < N && cy * N + j < f.ny; j++) {
    const s = f.idx(i0, cy * N + j, cz * N + k), o = N * (j + N * k);
    dens.set(f.dens.subarray(s, s + w), o); material.set(f.material.subarray(s, s + w), o);
  }
  return { dens, material };
}
export function pasteChunk(f: DensityField, key: number, dens: Uint16Array, material: Uint8Array): void {
  const N = CHUNK, ncx = Math.ceil(f.nx / N), ncy = Math.ceil(f.ny / N), cx = key % ncx, cy = Math.floor(key / ncx) % ncy, cz = Math.floor(key / (ncx * ncy)), i0 = cx * N, w = Math.min(N, f.nx - i0);
  for (let k = 0; k < N && cz * N + k < f.nz; k++) for (let j = 0; j < N && cy * N + j < f.ny; j++) {
    const s = f.idx(i0, cy * N + j, cz * N + k), o = N * (j + N * k);
    f.dens.set(dens.subarray(o, o + w), s); f.material.set(material.subarray(o, o + w), s);
  }
}

export class Site {
  readonly sys: FragmentSystem;
  events: SiteEvt[] = [];
  private work: Array<Generator<void, void, void>> = [];
  private readonly dirty = new Set<number>();
  /** Chwila (ms) ostatniej siatki kafla: przy kolejnych zmianach w trakcie następstw kafel nie jest liczony co krok. */
  private readonly meshedAt = new Map<number, number>();
  /** Ciśnienie ostatniej fali na środku budynku (Pa): najmocniej trafiony dom jest liczony pierwszy. */
  prio = 0;
  private readonly ncx: number;
  private readonly ncy: number;
  /** Obszar trafień odłamkami czekający na jedno wspólne sprawdzenie podparcia. */
  private hits: { b: Bounds; e: Vec3; J: number } | null = null;
  private hitWait = 0;
  private stats = { removed: 0, bodies: 0, kg: 0, panels: 0, ms: 0 };

  constructor(readonly id: number, readonly f: SiteField, private materials: Map<string, Material>, budgetMs: number) {
    this.ncx = Math.ceil(f.nx / CHUNK); this.ncy = Math.ceil(f.ny / CHUNK);
    const sys = this.sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, (b) => this.mark(b));
    sys.headless = true;
    sys.materials = materials;
    sys.stepBudgetMs = budgetMs;
    sys.hostHooks = {
      added: (b) => this.body(b.id, b.frag),
      reshaped: (b) => this.body(b.id, b.frag),
      removed: (id) => this.events.push({ t: "gone", id }),
    };
    sys.onDissolve = (at, mass, materialIdx) => this.events.push({ t: "dust", at: [at.x, at.y, at.z], m3: (0.3 * mass) / 1800, materialIdx });
  }

  private body(id: number, frag: Parameters<FragmentSystem["addWithId"]>[1]): void {
    const f = frag.field, meshes: MeshData[] = [];
    for (let cz = 0; cz * CHUNK < f.nz; cz++) for (let cy = 0; cy * CHUNK < f.ny; cy++) for (let cx = 0; cx * CHUNK < f.nx; cx++) {
      const m = meshChunk(f, cx, cy, cz, { mergeFlat: true });
      if (!m) continue;
      for (let i = 0; i < m.positions.length; i += 3) { m.positions[i]! -= frag.comLocal.x; m.positions[i + 1]! -= frag.comLocal.y; m.positions[i + 2]! -= frag.comLocal.z; }
      meshes.push(m);
    }
    const radius = 0.5 * Math.hypot(f.nx, f.ny, f.nz) * f.cell;
    this.events.push({ t: "body", body: { id, mass: frag.mass, materialIdx: frag.materialIdx, radius, meshes } });
  }

  /** Zmiana pola: siatki i wycinek dla wątku głównego. */
  mark(b: Bounds): void {
    const q = pad(b, 2, this.f);
    for (let k = q.k0 >> 5; k <= q.k1 >> 5; k++) for (let j = q.j0 >> 5; j <= q.j1 >> 5; j++) for (let i = q.i0 >> 5; i <= q.i1 >> 5; i++) this.dirty.add(i + this.ncx * (j + this.ncy * k));
  }

  ground(g: GroundPatch): void {
    this.f.ground = g;
    if (trimSoil(this.f, g) > 0) this.hits = { b: { i0: 1, j0: 1, k0: 1, i1: this.f.nx - 2, j1: this.f.ny - 2, k1: this.f.nz - 2 }, e: { x: 0, y: 0, z: 0 }, J: 0 };
  }

  /** Trafienia czekają w kolejce: kilkaset odłamków liczonych od razu zatrzymywało wątek na kilkanaście sekund. */
  private readonly impacts: Array<Extract<TraceEvent, { kind: "impact" }>> = [];
  hit(e: Extract<TraceEvent, { kind: "impact" }>): void { this.impacts.push(e); }
  private applyHit(e: Extract<TraceEvent, { kind: "impact" }>): void {
    const b = applyImpact(this.f, e, this.materials);
    if (!b) return;
    this.mark(b);
    this.hits = { b: grow(this.hits?.b ?? null, b), e: e.hit.point, J: Math.max(this.hits?.J ?? 0, e.result.energyDeposited) };
    this.hitWait = 0.12;
  }

  blast(c: Vec3, energyJ: number, airJ: number, sourceRadiusM: number): void {
    const s = this.f.cell / 2;
    this.prio = Math.max(this.busy ? this.prio : 0, airOverpressurePa(airJ, Math.max(1, Math.hypot(c.x - this.f.nx * s, c.y - this.f.ny * s, c.z - this.f.nz * s))));
    const at = new THREE.Vector3(c.x, c.y, c.z);
    for (const j of this.sys.blast(at, energyJ, this.materials, (a, b) => blastTransmission(this.f, this.materials, a, b, energyJ), false, { sourceRadiusM }) ?? []) j();
    this.work.push(this.blastGen(at, energyJ, airJ, sourceRadiusM));
  }

  private *blastGen(at: THREE.Vector3, energyJ: number, airJ: number, src: number): Generator<void, void, void> {
    const f = this.f, mats = this.materials;
    // Panele ścian, stropów i dachu pod falą i gazami: ocena na polu sprzed krateru (płyta ugina się w całości, zanim wyrwa ją odciąży), z węzłami od razu.
    const room = gasRoom(f, mats, at), gas = room ? { pa: gasPressurePa(airJ, room.volumeM3), tauS: gasDecayS(room.volumeM3, room.ventM2), inside: room.inside } : undefined;
    const air = new AirPanelJob(f, mats, at, airJ, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, airJ), at, to, (len) => airOverpressurePa(airJ, len)), { gas });
    while (!air.done) { air.step(8); yield; }
    const hits = air.hits.sort((a, b) => a.distance - b.distance).map((h) => ({ h, all: h.nodes() }));
    yield;
    const job = new BlastJob(f, mats, at.x, at.y, at.z, energyJ, undefined, undefined, src);
    while (!job.done) { const b = job.step(6); if (b) this.mark(b); yield; }
    const res = job.result();
    this.stats.removed += res.destroyed;
    if (res.destroyed > 0 && res.center) {
      let top = 0, best = 0;
      for (const [mi, n] of res.byMaterial) if (n > best) { best = n; top = mi; }
      this.events.push({ t: "dust", at: [res.center.x, res.center.y, res.center.z], m3: res.destroyed * f.cell ** 3 * 0.5, materialIdx: top });
    }
    let u: Bounds | null = res.bounds ? res.removedBounds ?? res.bounds : null;
    for (const { h, all } of hits) {
      if (!all) continue;
      const alive = all.filter((q: number) => f.dens[q]! >= ISO_D);
      if (alive.length < 0.4 * all.length) continue;
      this.stats.panels++;
      const mat = mats.get(h.materialId), push = room && gas ? gasPushMs(gas.pa, room.volumeM3, room.ventM2, (mat?.densityKgM3 ?? 1800) * h.thicknessM, h.areaM2) : 0;
      for (const p of h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis, mats) : [Array.from(alive)]) {
        const part = Int32Array.from(p as number[]).filter((q) => f.dens[q]! >= ISO_D);
        if (part.length === 0) continue;
        const r = detachPoints(f, part, mats, "panel pod falą");
        const before = this.sys.lastAddedId;
        this.spawn([r], at, airJ);
        // Panel pokoju z ładunkiem: gazy rozpędzają go na zewnątrz.
        if (push > 0.3 && r.kind === "fragment" && !r.neck && this.sys.lastAddedId !== null && this.sys.lastAddedId !== before) {
          const o = [0, 0, 0]; o[h.axis] = Math.sign([h.center.x - at.x, h.center.y - at.y, h.center.z - at.z][h.axis]!) || 1;
          const inner = { ...h.center }; const key = (["x", "y", "z"] as const)[h.axis]; inner[key] -= o[h.axis]! * (h.thicknessM / 2 + 0.25);
          if (room!.inside(inner)) { const g = r.fragment, com = new THREE.Vector3(g.origin.x + g.comLocal.x, g.origin.y + g.comLocal.y, g.origin.z + g.comLocal.z); this.sys.kick(this.sys.lastAddedId, com, new THREE.Vector3(o[0], o[1], o[2]), g.mass * push); }
        }
        if (r.kind === "fragment") u = grow(u, r.bounds);
        yield;
      }
    }
    if (u) yield* this.release(u, at, energyJ, "wybuch");
    this.events.push({ t: "report", removedM3: this.stats.removed * f.cell ** 3, bodies: this.stats.bodies, bodyKg: this.stats.kg, panels: this.stats.panels, ms: this.stats.ms });
  }

  /** Kruszenie, brak podparcia i przeciążenia w okolicy `b`, aż nic więcej nie odpada (najwyżej kilka rund: resztę dobierze następny wybuch). */
  private *release(b: Bounds, at: THREE.Vector3, J: number, why: string): Generator<void, void, void> {
    const f = this.f, mats = this.materials;
    const soft = (mi: number): boolean => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; };
    for (let round = 0, area: Bounds | null = b; area && round < 6; round++) {
      const cr = crumbleThin(f, area, 3, undefined, soft);
      if (cr) {
        this.mark(cr.bounds); area = grow(area, cr.bounds);
        this.events.push({ t: "dust", at: [cr.center.x, cr.center.y, cr.center.z], m3: cr.removed * f.cell ** 3 * 0.5, materialIdx: cr.materialIdx });
      }
      yield;
      let next: Bounds | null = null;
      const take = (rs: DetachResult[]): void => { this.spawn(rs, at, J); for (const r of rs) if (r.kind === "fragment") next = grow(next, r.bounds); };
      take(detachFloating(f, pad(area, 4, f), mats, `${why}: brak połączenia z gruntem`));
      yield;
      const gen = hangingComponentsGen(f, pad(area, 6, f));
      let h = gen.next();
      while (!h.done) { yield; h = gen.next(); }
      for (const c of h.value) { take([detachPoints(f, c.nodes, mats, `${why}: wisi`)]); yield; }
      const ov = detachOverloadedGen(f, pad(area, OVERLOAD_MARGIN, f), mats, undefined, `${why}: przeciążenie`);
      let o = ov.next();
      while (!o.done) { yield; o = ov.next(); }
      take(o.value);
      // Kawałek na zawiasie niczego jeszcze nie odsłonił; sam zawias też nie wymaga kolejnej rundy.
      area = o.value.some((r) => r.kind === "fragment" && !r.neck) || h.value.length > 0 || cr ? next : null;
      yield;
    }
  }

  private spawn(rs: DetachResult[], at: THREE.Vector3, J: number): void {
    for (const r of rs) {
      if (r.kind !== "fragment") { this.mark(r.bounds); continue; }
      this.mark(r.bounds);
      this.stats.bodies++; this.stats.kg += r.fragment.mass;
      if (r.neck) this.hinge(r as DetachResult & { kind: "fragment" });
      else if (J > 0) this.sys.addFromBlast(r.fragment, at, J, (a, b) => blastTransmission(this.f, this.materials, a, b, J));
      else this.sys.add(r.fragment);
    }
  }

  private hinge(r: Extract<DetachResult, { kind: "fragment" }>): void {
    const neck = r.neck!, mat = this.materials.get(materialIdFromIndex(neck.materialIdx)), hold = mat?.holdMPa ?? 0.3;
    const joint = (mat?.joint ?? { mode: "brittle", omega: 50 }) as NonNullable<Material["joint"]>;
    this.sys.addHinged(r.fragment, {
      neck, mode: joint.mode, omega: joint.omega, damping: joint.damping, youngPa: joint.youngGPa ? joint.youngGPa * 1e9 : undefined,
      holdPa: fieldStrengthPa(mat, neck.grain, neck.normal, neck.damage), compPa: fieldCompStrengthPa(mat, neck.grain, neck.normal, neck.damage),
      friction: mat?.friction, yieldPa: (joint.yieldMPa ?? hold * 0.3) * 1e6, ultimatePa: joint.ultimateMPa ? joint.ultimateMPa * 1e6 : undefined, maxBend: joint.maxBendRad ?? 0.6,
      probe: { kind: "around", at: { x: neck.center.x, y: neck.center.y, z: neck.center.z }, r: 3, min: 3 },
    });
  }

  get busy(): boolean { return this.impacts.length > 0 || this.work.length > 0 || this.hits !== null || this.dirty.size > 0; }

  step(dt: number, workMs: number): void {
    const t0 = performance.now();
    // Odłamki po następstwach wybuchu (najpierw walą się ściany), pojedyncze pociski od razu.
    if (this.work.length === 0) while (this.impacts.length > 0 && performance.now() - t0 < workMs) this.applyHit(this.impacts.shift()!);
    if (this.hits && this.impacts.length === 0 && this.work.length === 0 && (this.hitWait -= dt) <= 0) {
      const h = this.hits; this.hits = null;
      this.work.push(this.release(h.b, new THREE.Vector3(h.e.x, h.e.y, h.e.z), 0, "trafienia"));
    }
    while (this.work.length > 0 && performance.now() - t0 < workMs) if (this.work[0]!.next().done) this.work.shift();
    const tw = performance.now();
    this.stats.ms += tw - t0;
    this.sys.update(dt);
    const t1 = performance.now();
    if (t1 - t0 > 700) this.events.push({ t: "slow", what: `następstwa ${(tw - t0).toFixed(0)}, bryły ${(t1 - tw).toFixed(0)} (ciał ${this.sys.count}), kolejka trafień ${this.impacts.length}` });
    for (const key of this.dirty) {
      if (performance.now() - t1 > Math.min(workMs, 30)) break;
      if (this.work.length > 0 && t1 - (this.meshedAt.get(key) ?? -1e9) < REMESH_MS) continue;
      this.meshedAt.set(key, t1);
      this.dirty.delete(key);
      const cx = key % this.ncx, cy = Math.floor(key / this.ncx) % this.ncy, cz = Math.floor(key / (this.ncx * this.ncy));
      this.events.push({ t: "chunk", key, data: meshChunk(this.f, cx, cy, cz, { mergeFlat: true }), ...copyChunk(this.f, cx, cy, cz) });
    }
  }
}

export class SiteHost {
  readonly sites = new Map<number, Site>();
  constructor(private materials: Map<string, Material>, private live = true) {}

  handle(cmd: SiteCmd, transfer: ArrayBuffer[] = []): SiteResult | null {
    if (cmd.t === "open") {
      const f = buildSite(cmd.kind, cmd.under);
      f.ground = cmd.ground;
      fillSoil(f, cmd.ground);
      this.sites.set(cmd.id, new Site(cmd.id, f, this.materials, this.live ? STEP_MS : Infinity));
      return null;
    }
    if (cmd.t === "step") {
      const t0 = performance.now(), sites: SiteResult["sites"] = [];
      let first = true; // najmocniej trafione stanowisko z pracą dostaje cały budżet, reszta po trochu: najbliższy dom wali się od razu
      for (const s of [...this.sites.values()].sort((a, b) => b.prio - a.prio)) {
        s.step(cmd.dt, this.live ? s.busy && first ? WORK_MS : 3 : Infinity);
        if (s.busy) first = false;
        const poses = s.sys.posesPacked(), events = s.events;
        s.events = [];
        transfer.push(poses.buffer as ArrayBuffer);
        for (const e of events) {
          const ms = e.t === "chunk" ? (e.data ? [e.data] : []) : e.t === "body" ? e.body.meshes : [];
          if (e.t === "chunk") transfer.push(e.dens.buffer as ArrayBuffer, e.material.buffer as ArrayBuffer);
          for (const m of ms) for (const v of Object.values(m)) if (ArrayBuffer.isView(v) && !transfer.includes(v.buffer as ArrayBuffer)) transfer.push(v.buffer as ArrayBuffer);
        }
        sites.push({ id: s.id, events, poses, busy: s.busy });
      }
      return { sites, stepMs: performance.now() - t0 };
    }
    const s = this.sites.get(cmd.id);
    if (!s) return null;
    if (cmd.t === "ground") s.ground(cmd.ground);
    else if (cmd.t === "blast") s.blast(cmd.c, cmd.energyJ, cmd.airJ, cmd.sourceRadiusM);
    else if (cmd.t === "hit") s.hit(cmd.e);
    else { s.sys.clear(); this.sites.delete(cmd.id); }
    return null;
  }
}
