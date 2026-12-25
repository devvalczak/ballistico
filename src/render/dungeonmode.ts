import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { createRng } from "../core";
import { PLAYER_CFG, PlayerHealth, WaveDirector, type ZombieNav } from "../core/zombie";
import type { Bounds, DensityField } from "../world/field";
import type { MapMeta } from "../world/gen/sector";
import type { BodySolids } from "../world/bodysolids";
import { NavGrid, WalkColumns, fieldCollide } from "../world/navgrid";
import { DungeonAmbience } from "./ambience";
import type { ChunkPart } from "./chunks";
import { OcclusionCuller } from "./occlusioncull";
import { DUNGEON_LOOK, OUTDOOR_LOOK, type PostFx } from "./postfx";
import { ZombieSystem, type ZombieAudio } from "./zombies";

/**
 * Tryb gry w ciemnych mapach generowanych (scena „Lochy”; światła, punkty zombie i start z `MapMeta` mapy, nie ze stałych): fale zombie z nawigacją po polu gęstości (`WalkColumns`, `NavGrid`), zdrowie gracza,
 * HUD (fala, zombie, zabite, pasek zdrowia), śmierć i restart (Enter), latarka (T). Ruch gracza jest wspólny dla wszystkich scen (`playermove.ts`). Wszystko poza tym modułem działa jak na poligonie:
 * strzały, zniszczenia, wybuchy. `main.ts` woła tylko: `setScene`, `update`, `raycast`, `onImpact`, `blast`, `fieldChanged`.
 */
export interface DungeonDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Wysokość stóp gracza (m). */
  playerFeet: () => number;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  /** Promień tylko w teren (pole gęstości) z bieżącej sceny. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  /** Obróbka obrazu: w lochach własny wygląd i poświata pochodni w powietrzu. */
  post: PostFx;
  shake: (amount: number) => void;
  /** Dźwięki (AudioEngine): głos i ciało zombie, cios w gracza, stęknięcie gracza. */
  audio: ZombieAudio & { zombieHit(at: Vec3): void; playerHurt(): void; setSpace(s: "open" | "dungeon"): void };
  note: (msg: string) => void;
  /** Części chunków bieżącej sceny (`ChunkManager.parts`; ukrywanie zasłoniętych, `OcclusionCuller`). */
  chunkParts: () => readonly ChunkPart[];
  /** Oderwane bryły i oddanie im popędu (wspólne z ruchem gracza). */
  bodies: BodySolids;
  kick: (id: number, at: Vec3, dir: Vec3, impulse: number) => void;
  /** Odbudowa mapy (restart z nietkniętymi lochami). */
  resetMap: () => void;
}

export class DungeonMode {
  active = false;
  private meta: MapMeta | null = null;
  /** HUD: zdrowie i fala (ustawienie). */
  showStatus = true;
  private zombiesEnabled = true;
  /** Zombie włączone (Z). Wyłączenie usuwa żywe i zatrzymuje falę; po włączeniu ta sama fala rusza od nowa. */
  get zombiesOn(): boolean { return this.zombiesEnabled; }
  set zombiesOn(v: boolean) {
    if (v === this.zombiesEnabled) return;
    this.zombiesEnabled = v;
    if (!v) this.sendBack();
  }
  /** Żywe zombie wracają do puli fali (zmiana sektora, wyłączenie). */
  private sendBack(): void {
    const kills = this.zombies.kills;
    this.waves.toSpawn += this.zombies.aliveCount;
    this.zombies.clear();
    this.zombies.kills = kills;
  }
  private field: DensityField | null = null;
  private collide: ReturnType<typeof fieldCollide> | null = null;
  private cols: WalkColumns | null = null;
  private nav: NavGrid | null = null;
  private navApi: ZombieNav;
  readonly zombies: ZombieSystem;
  readonly ambience: DungeonAmbience;
  readonly culler: OcclusionCuller;
  private rng = createRng((Math.random() * 2 ** 32) >>> 0);
  private waves = new WaveDirector(this.rng);
  readonly health = new PlayerHealth();
  /** Obszary pola zmienione od ostatniej przebudowy przejezdności (osobno: jeden wspólny prostokąt rósł po kilku wybuchach do całego lochu). */
  private dirty: Bounds[] = [];
  private dirtyT = 0;
  private flowT = 0;
  /** Cel ostatniego pola przepływu i znacznik „mapa się zmieniła”. */
  private flowAt = { x: Infinity, z: Infinity };
  private flowStale = true;
  private hud: HTMLDivElement;
  private hurtEl: HTMLDivElement;
  private deathEl: HTMLDivElement;
  private hurtA = 0;
  private lastWave = 0;
  private bannerT = 0;

  constructor(private d: DungeonDeps) {
    this.zombies = new ZombieSystem(d.scene, {
      raycastField: d.raycastField,
      decal: d.decal,
      shielded: (a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz) || 1;
        const h = d.raycastField(a, { x: dx / L, y: dy / L, z: dz / L }, L);
        return !!h && h.distance < L - 0.3;
      },
      collide: (x, y, z, r) => this.collide?.(x, y, z, r) ?? null,
      bodies: d.bodies,
      kick: d.kick,
      listener: () => d.camera.position,
      audio: d.audio,
      rng: this.rng,
      warm: (o) => {
        d.renderer.compile(o, d.camera, d.scene);
        o.traverse((q) => { const m = (q as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; for (const t of [m?.map, m?.normalMap]) if (t) d.renderer.initTexture(t); });
      },
    });
    this.zombies.group.visible = false;
    this.culler = new OcclusionCuller(d.chunkParts);
    this.ambience = new DungeonAmbience({
      scene: d.scene, camera: d.camera, renderer: d.renderer, sun: d.sun,
      solidAt: (x, y, z) => !!this.field && this.field.sample(x, y, z) >= 0.5,
    });
    this.navApi = {
      direction: (x, z) => this.nav?.direction(x, z) ?? null,
      lineWalkable: (a, b, c, e) => this.nav?.lineWalkable(a, b, c, e) ?? false,
      // Podłoga dla zombie z kolumn (rozdzielczość 2,5 cm), ale tylko w przejezdnych komórkach siatki (zwężonych od ścian).
      floorAt: (x, z) => {
        const nav = this.nav, cols = this.cols;
        if (!nav || !cols) return NaN;
        const c = nav.cellOf(x, z);
        return nav.walkable(c) ? cols.at(x, z) : NaN;
      },
    };
    const css = (el: HTMLElement, s: string) => { el.style.cssText = s; document.body.appendChild(el); };
    this.hud = document.createElement("div");
    css(this.hud, "position:fixed;top:14px;left:50%;transform:translateX(-50%);font:600 14px system-ui,sans-serif;color:#e8dcc8;text-shadow:0 1px 3px #000;text-align:center;pointer-events:none;display:none;z-index:5;letter-spacing:.04em");
    this.hurtEl = document.createElement("div");
    css(this.hurtEl, "position:fixed;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,rgba(120,0,0,0) 45%,rgba(150,0,0,.85) 100%);z-index:4");
    this.deathEl = document.createElement("div");
    css(this.deathEl, "position:fixed;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;background:rgba(20,0,0,.72);color:#f0d8c8;font:600 18px system-ui,sans-serif;z-index:6;pointer-events:none;text-align:center");
    addEventListener("keydown", (e) => {
      if (!this.active) return;
      if (e.code === "KeyT") { this.ambience.flashlightOn = !this.ambience.flashlightOn; }
      if (e.code === "Enter" && !this.health.alive) this.restart(true);
    });
  }

  /** Wołane po każdej zmianie sceny (po zbudowaniu pola). `meta` = opis mapy ciemnej, null = inna scena; `keepRun`: kolejny sektor tej samej wyprawy (fala, zdrowie i zabite zostają). */
  setScene(meta: MapMeta | null, field: DensityField, keepRun = false): void {
    this.field = field;
    this.meta = meta;
    this.collide = fieldCollide(field);
    if (!meta) { this.leave(); return; }
    const t0 = performance.now();
    // Modele zombie wczytują się w tle; fale czekają na nie (`zombies.ready`).
    void this.zombies.prepare().then(() => this.d.note(`lochy: modele zombie ${(performance.now() - t0).toFixed(0)} ms`), (e: unknown) => { this.d.note(`lochy: modele zombie: błąd wczytania ${String(e)}`); console.error(e); });
    this.cols = new WalkColumns(field, PLAYER_CFG.eyeM - 0.02);
    this.cols.extra = (x0, z0, x1, z1) => this.d.bodies.solidIn(x0, z0, x1, z1, (b) => this.resting.has(b.pose.id));
    this.resting.clear();
    this.nav = new NavGrid(this.cols, 0.25, PLAYER_CFG.stepM);
    this.d.note(`lochy: siatka przejezdności ${(performance.now() - t0).toFixed(0)} ms`);
    this.culler.enter(field);
    this.d.note(`lochy: siatka zasłaniania ${(performance.now() - t0).toFixed(0)} ms`);
    this.ambience.enter(meta.lights);
    this.d.audio.setSpace("dungeon");
    this.d.post.look = DUNGEON_LOOK;
    this.d.post.lights = this.ambience.pool;
    this.zombies.group.visible = true;
    this.active = true;
    this.dirty = [];
    this.flowStale = true;
    this.flowAt = { x: Infinity, z: Infinity };
    if (keepRun) this.sendBack(); else this.restart(false);
  }

  private leave(): void {
    if (!this.active) return;
    this.active = false;
    this.ambience.exit();
    this.d.audio.setSpace("open");
    this.d.post.look = OUTDOOR_LOOK;
    this.d.post.lights = [];
    this.culler.release();
    this.dirty = [];
    this.zombies.clear();
    this.zombies.group.visible = false;
    this.hud.style.display = "none";
    this.deathEl.style.display = "none";
    this.hurtEl.style.opacity = "0";
    this.cols = null;
    this.nav = null;
  }

  private restart(rebuild: boolean): void {
    if (rebuild) { this.d.resetMap(); return; } // resetMap woła setScene → restart(false)
    this.zombies.clear();
    this.waves = new WaveDirector(this.rng);
    this.health.reset();
    this.lastWave = 0;
    this.deathEl.style.display = "none";
  }

  /** Zmiana pola (każde `markBounds`): przejezdność przeliczamy zbiorczo co 0,4 s. */
  fieldChanged(b: Bounds): void {
    if (!this.active) return;
    this.culler.fieldChanged(b);
    this.markDirty(b);
  }

  private markDirty(b: Bounds): void {
    // Łączymy tylko z obszarem, który nachodzi (z zapasem 20 cm), żeby odległe zmiany nie dawały jednego prostokąta na cały loch.
    const pad = 8;
    for (const d of this.dirty) {
      if (b.i0 <= d.i1 + pad && b.i1 >= d.i0 - pad && b.k0 <= d.k1 + pad && b.k1 >= d.k0 - pad) {
        d.i0 = Math.min(d.i0, b.i0); d.k0 = Math.min(d.k0, b.k0); d.i1 = Math.max(d.i1, b.i1); d.k1 = Math.max(d.k1, b.k1);
        return;
      }
    }
    this.dirty.push({ i0: b.i0, j0: 0, k0: b.k0, i1: b.i1, j1: 0, k1: b.k1 });
  }

  /** Leżące bryły uwzględnione w przejezdności: gdzie i jakim prostokątem (komórki pola). */
  private resting = new Map<number, { x: number; y: number; z: number; b: Bounds }>();
  private restT = 0;
  /** Gruz, który się uspokoił, staje się przeszkodą albo stopniem dla zombie; ruszony albo zniszczony przestaje. */
  private trackResting(dt: number): void {
    if ((this.restT -= dt) > 0 || !this.field) return;
    this.restT = 0.5;
    const c = this.field.cell, seen = new Set<number>();
    for (const b of this.d.bodies.list) {
      const r = b.pose.radius ?? 0, p = b.pose.com, slow = b.asleep || (b.v.x ** 2 + b.v.y ** 2 + b.v.z ** 2 < 0.04 && b.massKg > 20);
      if (!slow || b.massKg < 1 || r < 0.08) continue;
      seen.add(b.pose.id);
      const old = this.resting.get(b.pose.id);
      if (old && Math.hypot(old.x - p.x, old.y - p.y, old.z - p.z) < 0.05) continue;
      const box: Bounds = { i0: Math.floor((p.x - r) / c), j0: 0, k0: Math.floor((p.z - r) / c), i1: Math.ceil((p.x + r) / c), j1: 0, k1: Math.ceil((p.z + r) / c) };
      this.resting.set(b.pose.id, { x: p.x, y: p.y, z: p.z, b: box });
      if (old) this.markDirty(old.b);
      this.markDirty(box);
    }
    for (const [id, o] of this.resting) if (!seen.has(id)) { this.resting.delete(id); this.markDirty(o.b); }
  }

  /** Uraz gracza (bryła, fala, odłamek): obrażenia = szansa śmierci (1 = na pewno). */
  strikePlayer(lethality: number, at: Vec3, cause = "przygnieciony gruzem"): void {
    if (!this.active || !this.health.alive || lethality < 0.005) return;
    this.health.damage(100 * lethality);
    this.hurtA = Math.min(1, this.hurtA + 0.2 + lethality);
    this.d.audio.zombieHit(at);
    this.d.audio.playerHurt();
    if (!this.health.alive) this.d.note(`lochy: gracz ${cause} (fala ${this.waves.wave})`);
  }

  update(realDt: number, sdt: number): void {
    if (!this.active) return;
    this.ambience.update(realDt);
    const cam = this.d.camera;
    this.culler.update(cam, performance.now() / 1000);
    this.trackResting(sdt);
    // Przejezdność po zniszczeniach.
    this.dirtyT -= realDt;
    if (this.dirty.length > 0 && this.dirtyT <= 0 && this.cols && this.nav) {
      // Po kolei w budżecie ok. 3 ms na klatkę (przebudowa obszaru po wybuchu to 4–7 ms, całego lochu ok. 120 ms).
      const t0 = performance.now();
      while (this.dirty.length > 0 && performance.now() - t0 < 3) {
        const b = this.dirty.shift()!;
        this.cols.updateBounds(b);
        this.nav.rebuildBounds(b);
      }
      if (this.dirty.length === 0) this.dirtyT = 0.4;
      this.flowT = 0;
      this.flowStale = true;
    }
    if (sdt > 0 && this.nav) {
      this.flowT -= sdt;
      // Pole przepływu (Dijkstra po całym lochu, 8–11 ms) tylko po zmianie mapy albo gdy gracz odszedł > 0,5 m od celu ostatniego pola:
      // dawniej co 0,25 s, 2–4 ms na klatkę. Ostatnie metry zombie idą prosto do gracza, gdy linia jest przejezdna (`moveOnNav`).
      const moved = Math.hypot(cam.position.x - this.flowAt.x, cam.position.z - this.flowAt.z);
      if (this.flowT <= 0 && (moved > 0.5 || this.flowStale)) {
        this.flowT = 0.25;
        this.flowStale = false;
        this.flowAt.x = cam.position.x; this.flowAt.z = cam.position.z;
        this.nav.flow(cam.position.x, cam.position.z);
      }
      // Fale.
      const n = this.zombies.ready && this.zombiesOn ? this.waves.step(sdt, this.zombies.aliveCount) : 0;
      for (let i = 0; i < n; i++) this.spawnOne();
      const player = { x: cam.position.x, y: this.d.playerFeet(), z: cam.position.z };
      for (const e of this.zombies.update(sdt, { nav: this.navApi, player, rng: this.rng, playerAlive: this.health.alive })) {
        const at = { x: e.zombie.x, y: e.zombie.y + 1.5, z: e.zombie.z };
        if (e.kind === "attack") {
          this.health.damage(e.damage!);
          this.hurtA = Math.min(1, this.hurtA + 0.6);
          this.d.shake(0.25);
          this.d.audio.zombieHit(at);
          this.d.audio.playerHurt();
          if (!this.health.alive) this.d.note(`lochy: gracz zginął (fala ${this.waves.wave}, zabite ${this.zombies.kills})`);
        }
      }
      this.health.step(sdt);
    }
    this.hud.style.display = this.showStatus ? "" : "none";
    if (this.waves.wave !== this.lastWave) { this.lastWave = this.waves.wave; this.bannerT = 2.5; }
    this.bannerT -= realDt;
    const hp = Math.ceil(this.health.hp);
    const col = hp > 50 ? "#7fbf6a" : hp > 25 ? "#d9a441" : "#d94a3a";
    const left = !this.zombiesOn ? "zombie wyłączone" : this.waves.resting ? (this.waves.wave === 0 ? "przygotuj się…" : "fala odparta") : `zombie: ${this.waves.remaining(this.zombies.aliveCount)}`;
    this.hud.innerHTML = `${this.bannerT > 0 && this.waves.wave > 0 ? `<div style="font-size:30px;color:#e04a2a;margin-bottom:6px">FALA ${this.waves.wave}</div>` : ""}`
      + `<div>FALA ${Math.max(1, this.waves.wave)} · ${left} · zabite: ${this.zombies.kills}</div>`
      + `<div style="margin:6px auto 0;width:220px;height:8px;background:rgba(0,0,0,.55);border:1px solid #0008"><div style="height:100%;width:${hp}%;background:${col}"></div></div>`
      + `<div style="font-size:11px;opacity:.6;margin-top:4px">T – latarka (${this.ambience.flashlightOn ? "wł." : "wył."}) · Z – zombie (<span style="color:${this.zombiesOn ? "#7fbf6a" : "#d94a3a"}">${this.zombiesOn ? "wł." : "wył."}</span>) · światła: ${this.ambience.litCount()}/${this.meta?.lights.length ?? 0}</div>`;
    this.hurtA = Math.max(0, this.hurtA - realDt * 0.9);
    const low = this.health.alive ? Math.max(0, (40 - this.health.hp) / 40) * 0.45 : 0.8;
    this.hurtEl.style.opacity = String(Math.min(1, this.hurtA + low * (0.75 + 0.25 * Math.sin(performance.now() / 300))));
    if (!this.health.alive) {
      this.deathEl.style.display = "flex";
      this.deathEl.innerHTML = `<div style="font-size:44px;color:#e04a2a;letter-spacing:.1em">ZGINĄŁEŚ</div><div style="margin-top:10px">Fala ${this.waves.wave} · zabite: ${this.zombies.kills}</div><div style="margin-top:18px;font-size:14px;opacity:.8">Enter: od nowa (lochy odbudowane)</div>`;
    }
  }

  private spawnOne(): void {
    const cam = this.d.camera;
    // Najdalsze od gracza punkty (spośród trzech losowych): zombie nie wyrastają pod nosem.
    const spawns = this.meta?.spawns ?? [];
    if (spawns.length === 0) return;
    let best: { x: number; y: number; z: number } | null = null, bd = -1;
    for (let k = 0; k < 3; k++) {
      const s = spawns[Math.floor(this.rng() * spawns.length)]!;
      const d = Math.hypot(s.x - cam.position.x, s.z - cam.position.z);
      if (d > bd) { bd = d; best = s; }
    }
    if (!best || !this.cols || !this.nav) return;
    // Środek najbliższej przejezdnej komórki (punkt mógł zostać zasypany gruzem albo stoi przy przeszkodzie).
    const c = this.nav.nearestWalkable(best.x + (this.rng() - 0.5) * 0.6, best.z + (this.rng() - 0.5) * 0.6, 12);
    if (c < 0) return;
    const x = (c % this.nav.w + 0.5) * this.nav.res, z = (Math.floor(c / this.nav.w) + 0.5) * this.nav.res;
    const y = this.cols.at(x, z);
    this.zombies.spawn(x, y === y ? y : best.y, z);
  }

  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    return this.active ? this.zombies.raycast(o, d, maxDist) : null;
  }

  /** Trafienie pocisku: true, gdy trafił w zombie (wtedy bez śladu w terenie i bez odłamków materiału). */
  onImpact(e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo): boolean {
    if (e.hit.actor === undefined) return false;
    const ev = this.zombies.onImpact(e, ammo);
    if (ev?.kind === "died") this.d.note(`lochy: zombie ${ev.zombie.id} zabity (${ev.zombie.cause}), ${ammo.name}`);
    return true;
  }

  blast(c: Vec3, energyJ: number): void {
    if (!this.active) return;
    for (const ev of this.zombies.blast(c, energyJ)) this.d.note(`lochy: zombie ${ev.zombie.id} zabity falą`);
  }
}
