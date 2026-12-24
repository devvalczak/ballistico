import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { createRng } from "../core";
import { PLAYER_CFG, PlayerHealth, WaveDirector, type ZombieNav } from "../core/zombie";
import type { Bounds, DensityField } from "../world/field";
import { DUNGEON_LIGHTS, DUNGEON_SPAWNS, DUNGEON_START } from "../world/dungeon";
import { NavGrid, WalkColumns, fieldCollide } from "../world/navgrid";
import { DungeonAmbience } from "./ambience";
import type { ChunkPart } from "./chunks";
import { OcclusionCuller } from "./occlusioncull";
import { ZombieSystem, type ZombieAudio } from "./zombies";

/**
 * Tryb gry w lochach (scena „Lochy”): chodzenie z grawitacją po podłodze z pola gęstości (`WalkColumns`), fale zombie, zdrowie gracza,
 * HUD (fala, zombie, zabite, pasek zdrowia), śmierć i restart (Enter), latarka (T). Wszystko poza tym modułem działa jak na poligonie:
 * strzały, zniszczenia, wybuchy. `main.ts` woła tylko: `setScene`, `move`, `update`, `raycast`, `onImpact`, `blast`, `fieldChanged`.
 */
export interface DungeonDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  /** Promień tylko w teren (pole gęstości) z bieżącej sceny. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  shake: (amount: number) => void;
  /** Dźwięki (AudioEngine): głos i ciało zombie, cios w gracza, stęknięcie gracza. */
  audio: ZombieAudio & { zombieHit(at: Vec3): void; playerHurt(): void };
  note: (msg: string) => void;
  /** Części chunków bieżącej sceny (`ChunkManager.parts`; ukrywanie zasłoniętych, `OcclusionCuller`). */
  chunkParts: () => readonly ChunkPart[];
  /** Odbudowa mapy (restart z nietkniętymi lochami). */
  resetMap: () => void;
}

export class DungeonMode {
  active = false;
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
  private vy = 0;
  /** Wysokość stóp gracza (m); kamera = stopy + wysokość oczu (po śmierci niżej). */
  private feet = DUNGEON_START.y - PLAYER_CFG.eyeM;
  private grounded = false;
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
      listener: () => d.camera.position,
      audio: d.audio,
      rng: this.rng,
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

  /** Wołane po każdej zmianie sceny (po zbudowaniu pola). */
  setScene(isDungeon: boolean, field: DensityField): void {
    this.field = field;
    this.collide = fieldCollide(field);
    if (!isDungeon) { this.leave(); return; }
    const t0 = performance.now();
    this.zombies.prepare();
    this.d.note(`lochy: modele zombie ${(performance.now() - t0).toFixed(0)} ms`);
    this.cols = new WalkColumns(field, PLAYER_CFG.eyeM - 0.02);
    this.nav = new NavGrid(this.cols, 0.25, PLAYER_CFG.stepM);
    this.d.note(`lochy: siatka przejezdności ${(performance.now() - t0).toFixed(0)} ms`);
    this.culler.enter(field);
    this.d.note(`lochy: siatka zasłaniania ${(performance.now() - t0).toFixed(0)} ms`);
    this.ambience.enter(DUNGEON_LIGHTS);
    this.zombies.group.visible = true;
    this.active = true;
    this.restart(false);
  }

  private leave(): void {
    if (!this.active) return;
    this.active = false;
    this.ambience.exit();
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
    this.vy = 0;
    this.feet = DUNGEON_START.y - PLAYER_CFG.eyeM;
    this.flowStale = true;
    this.flowAt = { x: Infinity, z: Infinity };
    const s = DUNGEON_START;
    this.d.camera.position.set(s.x, s.y, s.z);
    this.deathEl.style.display = "none";
  }

  /** Zmiana pola (każde `markBounds`): przejezdność przeliczamy zbiorczo co 0,4 s. */
  fieldChanged(b: Bounds): void {
    if (!this.active) return;
    this.culler.fieldChanged(b);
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

  /** Ruch gracza: chodzenie z grawitacją zamiast lotu kamery. `f`, `r` = kierunki przód i prawo w poziomie. */
  move(keys: ReadonlySet<string>, f: THREE.Vector3, r: THREE.Vector3, dt: number, paused: boolean): void {
    const cam = this.d.camera, cols = this.cols;
    if (!cols || paused) return;
    const P = PLAYER_CFG;
    let feet = this.feet;
    if (this.health.alive) {
      const sp = keys.has("ShiftLeft") ? P.sprintMs : P.walkMs;
      let mx = 0, mz = 0;
      if (keys.has("KeyW")) { mx += f.x; mz += f.z; }
      if (keys.has("KeyS")) { mx -= f.x; mz -= f.z; }
      if (keys.has("KeyD")) { mx += r.x; mz += r.z; }
      if (keys.has("KeyA")) { mx -= r.x; mz -= r.z; }
      const l = Math.hypot(mx, mz);
      if (l > 0) {
        mx = mx / l * sp * dt; mz = mz / l * sp * dt;
        const x = cam.position.x, z = cam.position.z;
        if (!cols.footprint(x + mx, z + mz, P.radiusM, feet, P.stepM).blocked) { cam.position.x += mx; cam.position.z += mz; }
        else if (!cols.footprint(x + mx, z, P.radiusM, feet, P.stepM).blocked) cam.position.x += mx;
        else if (!cols.footprint(x, z + mz, P.radiusM, feet, P.stepM).blocked) cam.position.z += mz;
      }
      if (keys.has("Space") && this.grounded) { this.vy = P.jumpMs; this.grounded = false; }
    }
    const fp = cols.footprint(cam.position.x, cam.position.z, P.radiusM * 0.6, feet, P.stepM);
    const floor = fp.floor === -Infinity ? feet - 10 : fp.floor;
    if (feet > floor + 0.005 || this.vy > 0) {
      this.vy -= P.gravity * dt;
      feet = Math.max(floor, feet + this.vy * dt);
      this.grounded = feet <= floor + 0.005 && this.vy <= 0;
      if (this.grounded) this.vy = 0;
    } else {
      feet = floor; // stoi albo wchodzi na stopień (≤ stepM)
      this.vy = 0;
      this.grounded = true;
    }
    if (feet < -5) { feet = DUNGEON_START.y - P.eyeM; cam.position.set(DUNGEON_START.x, DUNGEON_START.y, DUNGEON_START.z); }
    this.feet = feet;
    cam.position.y = feet + P.eyeM - (this.health.alive ? 0 : 1.3);
  }

  update(realDt: number, sdt: number): void {
    if (!this.active) return;
    this.ambience.update(realDt);
    const cam = this.d.camera;
    this.culler.update(cam, performance.now() / 1000);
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
      const n = this.waves.step(sdt, this.zombies.aliveCount);
      for (let i = 0; i < n; i++) this.spawnOne();
      const player = { x: cam.position.x, y: this.feet, z: cam.position.z };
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
    this.hud.style.display = "";
    if (this.waves.wave !== this.lastWave) { this.lastWave = this.waves.wave; this.bannerT = 2.5; }
    this.bannerT -= realDt;
    const hp = Math.ceil(this.health.hp);
    const col = hp > 50 ? "#7fbf6a" : hp > 25 ? "#d9a441" : "#d94a3a";
    const left = this.waves.resting ? (this.waves.wave === 0 ? "przygotuj się…" : "fala odparta") : `zombie: ${this.waves.remaining(this.zombies.aliveCount)}`;
    this.hud.innerHTML = `${this.bannerT > 0 && this.waves.wave > 0 ? `<div style="font-size:30px;color:#e04a2a;margin-bottom:6px">FALA ${this.waves.wave}</div>` : ""}`
      + `<div>FALA ${Math.max(1, this.waves.wave)} · ${left} · zabite: ${this.zombies.kills}</div>`
      + `<div style="margin:6px auto 0;width:220px;height:8px;background:rgba(0,0,0,.55);border:1px solid #0008"><div style="height:100%;width:${hp}%;background:${col}"></div></div>`
      + `<div style="font-size:11px;opacity:.6;margin-top:4px">T – latarka (${this.ambience.flashlightOn ? "wł." : "wył."}) · światła: ${this.ambience.litCount()}/${DUNGEON_LIGHTS.length}</div>`;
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
    let best: { x: number; z: number } | null = null, bd = -1;
    for (let k = 0; k < 3; k++) {
      const s = DUNGEON_SPAWNS[Math.floor(this.rng() * DUNGEON_SPAWNS.length)]!;
      const d = Math.hypot(s.x - cam.position.x, s.z - cam.position.z);
      if (d > bd) { bd = d; best = s; }
    }
    if (!best || !this.cols || !this.nav) return;
    // Środek najbliższej przejezdnej komórki (punkt mógł zostać zasypany gruzem albo stoi przy przeszkodzie).
    const c = this.nav.nearestWalkable(best.x + (this.rng() - 0.5) * 0.6, best.z + (this.rng() - 0.5) * 0.6, 12);
    if (c < 0) return;
    const x = (c % this.nav.w + 0.5) * this.nav.res, z = (Math.floor(c / this.nav.w) + 0.5) * this.nav.res;
    const y = this.cols.at(x, z);
    this.zombies.spawn(x, y === y ? y : DUNGEON_START.y - PLAYER_CFG.eyeM, z);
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
