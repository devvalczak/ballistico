import { guard } from "./crashlog";
import * as THREE from "three";
import type { Ammo, SurfaceHit, TraceEvent, Vec3 } from "../core";
import { createRng, materialMap } from "../core";
import { PursuitDirector, depthRunChance, gameTier, placedCount, type RunResult } from "../core/gameloop";
import { Inventory, LOOP_CFG, matchMode, nextWeapon, rollItem, rollLoot, weaponItem, type Difficulty, type GameMode, type Item, type ItemKind } from "../core/inventory";
import { UPGRADE_CFG, type Upgrade } from "../core/upgrades";
import { WEAPONS } from "../core";
import { SENSES_CFG, createMind, inView, noiseStrength, provoke, sightGain, sightRange, stepMind, stepNoise } from "../core/senses";
import { KIND_CFG, MELEE_CFG, PLAYER_CFG, PlayerHealth, WaveDirector, ZOMBIE_CFG, alive, pickKind, startScream, type Zombie, type ZombieNav } from "../core/zombie";
import type { VitalsState } from "../ui/hud";
import type { DetectMark } from "../ui/detect";
import type { Bounds, DensityField } from "../world/field";
import { sectorSeed, type Chest, type MapMeta } from "../world/gen/sector";
import type { BodySolids } from "../world/bodysolids";
import { NavGrid, WalkColumns, fieldCollide, TileQueue } from "../world/navgrid";
import { DungeonAmbience } from "./ambience";
import type { ChunkPart } from "./chunks";
import { Deathmatch, type BotShot, type PlayerState } from "./deathmatch";
import { DM_CFG, bulletDamage } from "../core/shooter";
import { OcclusionCuller } from "./occlusioncull";
import { PickupSystem } from "./pickups";
import { LOOKS, OUTDOOR_LOOK, type PostFx } from "./postfx";
import { ZombieSystem, rayCapsule, type ZombieAudio } from "./zombies";
const MATS = materialMap();

/**
 * Tryb gry na mapach generowanych (lochy, miasto; światła, otoczenie, punkty zombie, przedmioty i start z `MapMeta` mapy, nie ze stałych). Tryby (`mode`): czyszczenie
 * (stała liczba nieświadomych zombie na sektor, zmysły z `core/senses.ts`, przejście zamknięte do końca), fale, ucieczka (`PursuitDirector`) i polowanie (cel = zombie typu `target`); zapasy gracza `bag`, przedmioty `pickups`. Zombie z nawigacją po polu gęstości (`WalkColumns`, `NavGrid`), zdrowie gracza,
 * HUD (stan gry; życie i pancerz rysuje `ui/hud.ts` z `vitals()`), śmierć i restart (Enter, N), latarka (T). Ruch gracza jest wspólny dla wszystkich scen (`playermove.ts`). Wszystko poza tym modułem działa jak na poligonie:
 * strzały, zniszczenia, wybuchy. `main.ts` woła tylko: `setScene`, `update`, `raycast`, `onImpact`, `blast`, `fieldChanged`.
 */
export interface DungeonDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Wysokość stóp gracza (m) i jak się porusza (hałas, widoczność). */
  playerFeet: () => number;
  playerMotion: () => { speedMs: number; crouched: boolean; prone: boolean; grounded: boolean };
  /** Stopy gracza: przy wychyleniu głowa (kamera) jest obok nich. */
  playerAt: () => { x: number; z: number; yaw: number };
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  /** Promień tylko w teren (pole gęstości) z bieżącej sceny. */
  raycastField: (o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null;
  decal: (at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number]) => void;
  /** Obróbka obrazu: w lochach własny wygląd i poświata pochodni w powietrzu. */
  post: PostFx;
  shake: (amount: number) => void;
  /** Dźwięki (AudioEngine): głos i ciało zombie, cios w gracza, stęknięcie gracza. */
  audio: ZombieAudio & { zombieHit(at: Vec3): void; playerHurt(): void; pickup(kind: ItemKind | "heal" | "chest"): void; setSpace(s: "open" | "dungeon"): void };
  note: (msg: string) => void;
  /** Części chunków bieżącej sceny (`ChunkManager.parts`; ukrywanie zasłoniętych, `OcclusionCuller`). */
  chunkParts: () => readonly ChunkPart[];
  /** Oderwane bryły i oddanie im popędu (wspólne z ruchem gracza). */
  bodies: BodySolids;
  kick: (id: number, at: Vec3, dir: Vec3, impulse: number) => void;
  /** Nowa gra od pierwszego sektora: te same lochy (ziarno) albo nowe (null). */
  newRun: (seed: number | null) => void;
  /** Zdejmuje wieko skrzyni z pola (pudełko w metrach). */
  openLid: (lid: Chest["lid"]) => void;
  /** Pokazuje wybór ulepszenia i zatrzymuje grę do decyzji; null = schowaj. */
  choose: (o: { title: string; list: Array<Upgrade & { level: number }>; done: (id: string) => void } | null) => void;
  /** Model broni leżącej na ziemi. */
  weaponModel: (id: string) => THREE.Object3D | null;
  mapId: () => string;
  /** Deathmatch: strzał przeciwnika (prawdziwy pocisk) i postawienie gracza na mapie z pełnymi magazynkami. */
  botShot: (s: BotShot) => void;
  placePlayer: (at: Vec3) => void;
  botGrenade: (at: Vec3, vel: Vec3, owner: number) => void;
  grenades: () => ReadonlyArray<{ p: Vec3; ageS: number }>;
  toast: (text: string) => void;
  /** Włączone ułatwienie (amunicja bez limitu, lot): wynik nie wejdzie do rekordów. */
  assisted: () => boolean;
  /** Zapis wyniku; zwraca najlepszy dotąd (przed tym wynikiem) i czy ten jest nowym rekordem. */
  record: (r: RunResult) => { best: RunResult | null; isNew: boolean };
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
    this.dm?.sendBack();
    const kills = this.zombies.kills;
    if (this.gameMode === "waves") this.waves.toSpawn += this.zombies.aliveCount;
    else { this.toSpawn += this.zombies.zombies.filter((z) => alive(z) && z.kind !== "target" && !z.mind.hunter).length; this.spots = null; }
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
  private pursuit = new PursuitDirector();
  /** Mecz deathmatch (tylko w tym trybie) i ostatni sprawca obrażeń gracza. */
  dm: Deathmatch | null = null;
  private hurtBy: { id: number | null; how: string } = { id: null, how: "" };
  /** Skąd padły trafienia w gracza (łuki wokół celownika), gasną. */
  private hits: Array<{ x: number; z: number; t: number }> = [];
  private supplyT = 0;
  /** Numer zawodnika, którego strzał jest właśnie liczony (0 = gracz). */
  private shooting = 0;
  /** Liczy tor pocisku zawodnika: jego własne ciało nie jest celem, a gracz jest. */
  asShooter<T>(owner: number, fn: () => T): T { const was = this.shooting; this.shooting = owner; try { return fn(); } finally { this.shooting = was; } }
  /** Polowanie: czy cel w tym sektorze już nie żyje; odległość pokazywana na HUD (m). */
  private targetDead = false;
  private hint = { t: 0, m: 0 };
  /** Podpowiedzi o nowych typach zombie pokazane w tej grze. */
  private told = new Set<string>();
  private meleeCd = 0;
  /** Ucieczka: klucz do wyjścia już położony w tym sektorze. */
  private keyed = false;
  private gameMode: GameMode = "clear";
  get mode(): GameMode { return this.gameMode; }
  /** Zmiana trybu w trakcie zaczyna grę od nowa na tych samych lochach. */
  set mode(m: GameMode) {
    if (m === this.gameMode) return;
    this.gameMode = m;
    if (this.active && this.meta) this.d.newRun(this.meta.seed);
  }
  private level: Difficulty = "normal";
  get difficulty(): Difficulty { return this.level; }
  set difficulty(d: Difficulty) {
    if (d === this.level) return;
    this.level = d;
    if (this.active && this.meta) this.d.newRun(this.meta.seed);
  }
  private get diff() { return LOOP_CFG.difficulty[this.level]; }
  /** Etap gry: od niego zależy, jaka broń i amunicja się pojawia. */
  private get tier(): number { return gameTier(this.meta?.sector ?? 0, this.gameMode === "waves" ? Math.max(0, this.waves.wave - (this.waves.resting ? 0 : 1)) : 0); }
  /** Zapasy gracza i przedmioty na mapie. */
  readonly bag = new Inventory();
  readonly pickups: PickupSystem;
  private itemId = 1;
  private nextItem = (): number => this.itemId++;
  /** Czyszczenie: zombie jeszcze nierozstawione i wybrane dla nich miejsca. */
  private toSpawn = 0;
  private spots: Array<{ x: number; y: number; z: number }> | null = null;
  /** Odwiedzone sektory: ile zombie zostało i co leży. */
  private saved = new Map<number, { left: number; items: Item[]; targetDead: boolean }>();
  /** Bieżąca gra; `clean` = bez ułatwień, więc liczy się do rekordu. */
  private run = { timeS: 0, sector: 1, clean: true, over: null as null | { best: RunResult | null; isNew: boolean } };
  /** Dźwięki od ostatniej klatki (m, zasięg słyszalności). */
  private noises: Array<{ x: number; y: number; z: number; r: number }> = [];
  private sight = new Map<number, { t: number; gain: number }>();
  /** Jasność miejsca gracza 0–1 (z oświetlenia mapy) i czas od błysku strzału. */
  light = 0;
  private lightT = 0;
  private flashT = 0;
  private hudKey = "";
  readonly health = new PlayerHealth();
  /** Obszary pola zmienione od ostatniej przebudowy przejezdności (osobno: jeden wspólny prostokąt rósł po kilku wybuchach do całego lochu). */
  private dirty = new TileQueue(0, 0);
  private dirtyT = 0;
  private flowT = 0;
  /** Cel ostatniego pola przepływu i znacznik „mapa się zmieniła”. */
  private flowAt = { x: Infinity, y: 0, z: Infinity };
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
    this.pickups = new PickupSystem(d.scene, (x, y, z) => !!this.field && this.field.sample(x, y, z) >= 0.5, d.weaponModel);
    this.culler = new OcclusionCuller(d.chunkParts);
    this.ambience = new DungeonAmbience({
      scene: d.scene, camera: d.camera, renderer: d.renderer, sun: d.sun,
      solidAt: (x, y, z) => !!this.field && this.field.sample(x, y, z) >= 0.5,
    });
    this.navApi = {
      direction: (x, z, y) => this.nav?.direction(x, z, y) ?? null,
      lineWalkable: (a, b, c, e, y0, y1) => this.nav?.lineWalkable(a, b, c, e, y0, y1) ?? false,
      path: (a, b, c, e, y0, y1) => this.nav?.path(a, b, c, e, y0, y1) ?? null,
      // Podłoga dla zombie z kolumn (rozdzielczość 2,5 cm), ale tylko w przejezdnych komórkach siatki (zwężonych od ścian).
      floorAt: (x, z, y) => {
        const nav = this.nav, cols = this.cols;
        if (!nav || !cols) return NaN;
        const c = nav.cellOf(x, z, y);
        return nav.walkable(c) ? cols.at(x, z, nav.floor[c]) : NaN;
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
      if ((this.dm ? !this.dm.match.over : this.health.alive) || e.repeat) return;
      if (e.code === "Enter") this.d.newRun(this.meta?.seed ?? null);
      if (e.code === "KeyN") this.d.newRun(null);
    });
  }

  /** Wołane po każdej zmianie sceny (po zbudowaniu pola). `meta` = opis mapy ciemnej, null = inna scena; `keepRun`: kolejny sektor tej samej wyprawy (fala, zdrowie i zabite zostają). */
  setScene(meta: MapMeta | null, field: DensityField, keepRun = false): void {
    if (keepRun && this.active && this.meta) this.saved.set(this.meta.sector, { left: this.toSpawn + this.zombies.zombies.filter((z) => alive(z) && z.kind !== "target" && !z.mind.hunter).length, items: this.pickups.items, targetDead: this.targetDead });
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
    this.ambience.enter(meta, { x: field.nx * field.cell, z: field.nz * field.cell });
    this.d.audio.setSpace(meta.env.space);
    this.d.post.look = LOOKS[meta.env.look];
    this.d.post.lights = this.ambience.pool;
    this.zombies.group.visible = true;
    this.active = true;
    this.dirty = new TileQueue(field.nx, field.nz);
    this.flowStale = true;
    this.flowAt = { x: Infinity, y: 0, z: Infinity };
    const warm = this.pickups.samples();
    this.d.renderer.compile(warm, this.d.camera, this.d.scene);
    if (keepRun) this.sendBack(); else { this.restart(); this.ambience.flashlightOn = meta.env.flashlight; }
    this.enterSector(meta, keepRun);
  }

  private leave(): void {
    if (!this.active) return;
    this.active = false;
    this.d.choose(null);
    this.ambience.exit();
    this.d.audio.setSpace("open");
    this.d.post.look = OUTDOOR_LOOK;
    this.d.post.lights = [];
    this.culler.release();
    this.dirty.clear();
    this.zombies.clear();
    this.pickups.clear();
    this.saved.clear();
    this.zombies.group.visible = false;
    this.hud.style.display = "none";
    this.deathEl.style.display = "none";
    this.hurtEl.style.opacity = "0";
    this.cols = null;
    this.nav = null;
  }

  /** Zombie, które zostały do zabicia w sektorze (czyszczenie) albo w fali. */
  get remaining(): number { return this.gameMode === "waves" ? this.waves.remaining(this.zombies.aliveCount) : this.toSpawn + this.zombies.aliveCount; }
  /** Powód, dla którego przejście jest zamknięte, albo null. */
  exitLock(kind: "next" | "prev"): string | null {
    if (!this.active || !this.zombiesOn) return null;
    if (this.dm) return `${LOOP_CFG.modes[this.gameMode].name}: gra toczy się na tej mapie`;
    if (kind === "prev") return this.gameMode === "escape" ? "Ucieczka: nie ma odwrotu" : null;
    if (this.gameMode === "escape" && this.key) return `${this.meta!.text.locked}: znajdź klucz`;
    if (this.gameMode === "clear" && this.remaining > 0) return `${this.meta!.text.locked}: zostało zombie ${this.remaining}`;
    return this.gameMode === "hunt" && !this.targetDead ? `${this.meta!.text.locked}: cel jeszcze żyje` : null;
  }
  /** Ostatnie zombie na minimapie, żeby nie szukać ich po całym sektorze. */
  mates(): Array<{ x: number; z: number }> { return this.active && this.dm ? this.dm.mates() : []; }
  foes(): Array<{ x: number; z: number }> {
    if (this.active && this.gameMode === "hunt") {
      const p = this.d.camera.position;
      return this.zombies.zombies.filter((z) => z.kind === "target" && alive(z) && Math.hypot(z.x - p.x, z.z - p.z) < LOOP_CFG.hunt.nearM);
    }
    return this.active && this.gameMode === "clear" && this.toSpawn === 0 && this.remaining <= 2 ? this.zombies.zombies.filter(alive) : [];
  }

  private restart(): void {
    this.zombies.clear();
    this.saved.clear();
    this.bag.reset(matchMode(this.gameMode) ? DM_CFG.loadout : undefined);
    this.hits = []; this.hurtBy = { id: null, how: "" }; this.supplyT = DM_CFG.match.supplyS;
    this.dm = matchMode(this.gameMode) ? this.createMatch() : null;
    this.d.choose(null);
    this.toSpawn = 0;
    this.told.clear();
    this.run = { timeS: 0, sector: 1, clean: true, over: null };
    this.waves = new WaveDirector(this.rng);
    this.waves.factor = this.diff.count;
    this.health.reset();
    this.lastWave = 0;
    this.deathEl.style.display = "none";
  }

  private createMatch(): Deathmatch {
    return new Deathmatch({
      zombies: this.zombies, nav: this.navApi, rng: this.rng,
      spots: () => (this.meta ? [...this.meta.spawns, this.meta.start] : []),
      stand: (p) => {
        const nav = this.nav, c = nav?.nearestWalkable(p.x, p.z, 12, p.y) ?? -1;
        if (!nav || c < 0) return null;
        const q = nav.point(c), y = this.cols!.at(q.x, q.z, q.y);
        return y === y ? { x: q.x, y, z: q.z } : null;
      },
      posts: () => this.meta?.posts ?? [],
      clearRay: (a, b) => this.clearRay(a, b),
      seeRay: (a, b) => this.seeRay(a, b),
      gun: this.d.weaponModel,
      fire: (s) => { this.d.botShot(s); this.dm?.hear(s.from, 25, s.owner); },
      toss: this.d.botGrenade,
      grenades: this.d.grenades,
      respawnPlayer: (at) => {
        this.health.reset();
        this.bag.reset(DM_CFG.loadout);
        this.hurtBy = { id: null, how: "" }; this.hits = [];
        this.deathEl.style.display = "none";
        this.d.placePlayer(at);
      },
    }, this.level, this.gameMode === "teams");
  }
  private get playerState(): PlayerState { return { eye: this.d.camera.position, feetY: this.d.playerFeet(), alive: this.health.alive }; }
  /** Krok meczu: śmierć gracza, przeciwnicy, dokładanie zapasów. */
  private stepMatch(dt: number): void {
    const dm = this.dm!, M = DM_CFG.match, was = dm.match.over;
    if (!this.health.alive) dm.match.kill(0, this.hurtBy.id, this.hurtBy.how);
    dm.step(dt, this.playerState);
    for (const h of this.hits) h.t -= dt;
    this.hits = this.hits.filter((h) => h.t > 0);
    if (!was && (this.supplyT -= dt) <= 0) { this.supplyT = M.supplyS; this.supply(M.supply); }
  }
  /** Zapasy w wolnych miejscach mapy; broń, której gracz nie ma, dokładana po jednej. */
  private supply(n: number): void {
    const free = (this.meta?.loot ?? []).filter((p) => !this.pickups.items.some((i) => Math.hypot(i.x - p.x, i.z - p.z) < 0.5));
    const take = () => free.splice(Math.floor(this.rng() * free.length), 1)[0]!;
    const gun = WEAPONS.map((w) => w.id).find((w) => !this.bag.weapons.has(w) && !this.pickups.items.some((i) => i.weapon === w));
    if (gun && free.length) this.pickups.add(weaponItem(this.nextItem(), gun, take()));
    for (let i = 0; i < n && free.length && this.pickups.items.length < DM_CFG.match.maxItems; i++) this.pickups.add(rollItem(this.nextItem(), take(), this.rng));
  }
  /** Pocisk przeciwnika trafił gracza. */
  private playerShot(part: number, e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo, owner: number): void {
    const dm = this.dm;
    if (!dm || dm.isSafe(0) || !this.health.alive || dm.match.friendly(owner, 0)) return;
    const E = e.result.energyDeposited, region = part === 2 ? "head" : part > 6 ? "leg" : "torso", dmg = bulletDamage(region, E) * DM_CFG.playerDamage * this.diff.damage;
    const by = dm.match.fighters[owner], body = dm.bodyOf(owner);
    this.hurtBy = { id: owner, how: WEAPONS.find((w) => w.caliber === ammo.caliber)?.name ?? "" };
    this.hurt(dmg, region === "torso");
    this.hurtA = Math.min(1, this.hurtA + 0.15 + dmg / 80);
    this.d.shake(0.12 + Math.min(0.2, dmg / 200));
    this.d.audio.flesh(e.hit.point, E, region === "head", false);
    this.d.audio.playerHurt();
    if (body) this.hits.push({ x: body.x, z: body.z, t: 1.2 });
    if (!this.health.alive) this.d.note(`deathmatch: gracz zabity przez ${by?.name ?? "?"} (${region})`);
  }
  /** Ciało gracza jako cel pocisków przeciwników: głowa, tułów i nogi (walce z półkulami), te same numery części co postaci, id 0. */
  private playerRay(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    if (!this.health.alive) return null;
    const c = this.d.camera.position, f = this.d.playerFeet(), e = c.y - f, hip = f + e * 0.53, q = this.d.playerAt(), bx = Math.sin(q.yaw), bz = Math.cos(q.yaw);
    // Leżąc, ciało ciągnie się za głową tuż nad podłogą; wychylony: głowa i barki z boku, biodra i nogi za osłoną.
    const body: ReadonlyArray<readonly [number, number, number, number, number, number, number, number]> = e < 0.6
      ? [[2, c.x, c.y - 0.03, c.z, c.x, c.y + 0.05, c.z, 0.1], [1, c.x + bx * 0.3, f + 0.2, c.z + bz * 0.3, c.x + bx * 0.85, f + 0.17, c.z + bz * 0.85, 0.17], [7, c.x + bx * 0.95, f + 0.12, c.z + bz * 0.95, c.x + bx * 1.65, f + 0.1, c.z + bz * 1.65, 0.1]]
      : [[2, c.x, c.y - 0.03, c.z, c.x, c.y + 0.05, c.z, 0.1], [1, q.x, hip, q.z, (c.x + q.x) / 2, Math.max(hip + 0.01, c.y - 0.32), (c.z + q.z) / 2, 0.18], [7, q.x, f + 0.1, q.z, q.x, hip, q.z, 0.13]];
    let best: SurfaceHit | null = null;
    for (const [part, x0, y0, z0, x1, y1, z1, r] of body) {
      const h = rayCapsule(o, d, x0, y0, z0, x1, y1, z1, r);
      if (!h || h.t0 < 0 || h.t0 > (best?.distance ?? maxDist)) continue;
      best = { point: { x: o.x + d.x * h.t0, y: o.y + d.y * h.t0, z: o.z + d.z * h.t0 }, normal: h.n, materialId: "tissue", distance: h.t0, thickness: Math.max(0.005, h.t1 - h.t0), actor: part };
    }
    return best;
  }

  /** Zmiana pola (każde `markBounds`): przejezdność przeliczamy zbiorczo co 0,4 s. */
  fieldChanged(b: Bounds): void {
    if (!this.active) return;
    this.culler.fieldChanged(b);
    this.markDirty(b);
  }

  private markDirty(b: Bounds): void { this.dirty.add(b); }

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
  strikePlayer(lethality: number, at: Vec3, cause = "przygnieciony gruzem", armored = true, by = 0): void {
    if (!this.active || !this.health.alive || lethality < 0.005) return;
    if (this.dm?.isSafe(0) || this.dm?.match.friendly(by, 0)) return;
    this.hurtBy = { id: cause.includes("gruz") ? null : by, how: cause };
    this.hurt(100 * lethality, armored);
    this.hurtA = Math.min(1, this.hurtA + 0.2 + lethality);
    this.d.audio.zombieHit(at);
    this.d.audio.playerHurt();
    if (!this.health.alive) this.d.note(`lochy: gracz ${cause} (fala ${this.waves.wave})`);
  }

  /** `navMs` = czas na przeliczanie przejezdności w tej klatce (0 = nic). */
  update(realDt: number, sdt: number, navMs = 3): void {
    if (!this.active) return;
    this.ambience.update(realDt);
    const cam = this.d.camera;
    this.culler.update(cam, performance.now() / 1000);
    this.trackResting(sdt);
    // Przejezdność po zniszczeniach.
    this.dirtyT -= realDt;
    if (navMs > 0 && this.dirty.size > 0 && this.dirtyT <= 0 && this.cols && this.nav) {
      // Po kolei w budżecie ok. 3 ms na klatkę (przebudowa obszaru po wybuchu to 4–7 ms, całego lochu ok. 120 ms).
      const t0 = performance.now();
      while (performance.now() - t0 < navMs && this.dirty.step(this.cols, this.nav)) { /* po kaflu */ }
      const took = performance.now() - t0;
      if (took > 20) this.d.note(`lochy: przejezdność ${took.toFixed(0)} ms (leżące bryły ${this.resting.size}, w kolejce ${this.dirty.size} kafli)`);
      if (this.dirty.size === 0) { this.dirtyT = 0.4; this.flowT = 0; } // w trakcie kafli pole przepływu najwyżej co 0,25 s
      this.flowStale = true;
    }
    if (sdt > 0 && this.nav) {
      this.flowT -= sdt;
      // Pole przepływu (Dijkstra po całym lochu, 8–11 ms) tylko po zmianie mapy albo gdy gracz odszedł > 0,5 m od celu ostatniego pola:
      // dawniej co 0,25 s, 2–4 ms na klatkę. Ostatnie metry zombie idą prosto do gracza, gdy linia jest przejezdna (`moveOnNav`).
      const moved = Math.hypot(cam.position.x - this.flowAt.x, cam.position.z - this.flowAt.z, this.d.playerFeet() - this.flowAt.y);
      if (!this.dm && this.flowT <= 0 && (moved > 0.5 || this.flowStale)) { // w meczu nikt z niego nie korzysta (żołnierze: `NavGrid.path`)
        this.flowT = 0.25;
        this.flowStale = false;
        this.flowAt.x = cam.position.x; this.flowAt.y = this.d.playerFeet(); this.flowAt.z = cam.position.z;
        this.nav.flow(cam.position.x, cam.position.z, this.d.playerFeet());
      }
      // Fale.
      if (this.zombies.ready && this.zombiesOn) {
        if (this.dm) guard("lochy: mecz", () => this.stepMatch(sdt));
        else if (this.gameMode === "waves") {
          const was = this.waves.resting;
          if (this.waves.step(sdt, this.zombies.aliveCount) > 0) this.spawnOne();
          if (this.waves.resting && !was) this.resupply();
        } else {
          if (this.toSpawn > 0 || (this.gameMode === "hunt" && !this.targetDead && !this.spots)) this.populate();
          if (this.gameMode === "escape" && !this.keyed) this.placeKey();
          if (this.gameMode === "escape" && this.health.alive && this.pursuit.step(sdt, this.zombies.aliveCount)) this.spawnOne();
        }
      }
      if (this.health.alive) { this.run.timeS += sdt; if (!this.zombiesOn || this.d.assisted()) this.run.clean = false; }
      this.meleeCd -= sdt;
      const alerts = this.dm ? [] : this.think(sdt);
      for (const z of alerts) if (this.gameMode !== "waves") startScream(z);
      const player = { x: cam.position.x, y: this.d.playerFeet(), z: cam.position.z };
      let events: ReturnType<ZombieSystem["update"]> = [];
      guard("lochy: postaci", () => { events = this.zombies.update(sdt, { nav: this.navApi, player, rng: this.rng, playerAlive: this.health.alive }, alerts); });
      for (const e of events) {
        if (e.kind === "died") this.died(e.zombie);
        if (e.kind === "alarm") { this.noise(e.zombie, KIND_CFG.scream.radiusM); this.tell("scream", "Krzykacz zaalarmował resztę! Zabij go, zanim krzyknie"); }
        const at = { x: e.zombie.x, y: e.zombie.y + 1.5, z: e.zombie.z };
        if (e.kind === "attack") {
          this.hurt(e.damage! * this.diff.damage, true);
          this.hurtA = Math.min(1, this.hurtA + 0.6);
          this.d.shake(0.25);
          this.d.audio.zombieHit(at);
          this.d.audio.playerHurt();
          if (!this.health.alive) this.d.note(`lochy: gracz zginął (fala ${this.waves.wave}, zabite ${this.zombies.kills})`);
        }
      }
      this.health.step(sdt);
      this.health.heal(this.bag.stepHeal(sdt));
      this.pickups.update(sdt);
      this.collect();
    }
    this.hud.style.display = this.showStatus ? "" : "none";
    if (this.dm) { this.matchHud(realDt); return; }
    if (this.waves.wave !== this.lastWave) { this.lastWave = this.waves.wave; this.bannerT = 2.5; }
    this.bannerT -= realDt;
    const waves = this.gameMode === "waves", n = this.remaining, S = (this.meta?.sector ?? 0) + 1, on = this.zombiesOn;
    const mode = this.gameMode, name = mode === "clear" ? "CZYSZCZENIE" : mode === "escape" ? "UCIECZKA" : "POLOWANIE", done = on && (mode === "clear" ? n === 0 : mode === "hunt" && this.targetDead);
    const left = !on ? "zombie wyłączone" : mode === "escape" ? this.escapeText() : mode === "hunt" ? this.huntText(realDt) : waves ? (this.waves.resting ? (this.waves.wave === 0 ? "przygotuj się…" : "fala odparta") : `zombie: ${n}`) : n > 0 ? `zostało zombie: ${n}` : (this.meta?.text.clear ?? "");
    const html = `${waves && on && this.bannerT > 0 && this.waves.wave > 0 ? `<div style="font-size:30px;color:#e04a2a;margin-bottom:6px">FALA ${this.waves.wave}</div>` : ""}`
      + `<div>${waves ? `FALA ${Math.max(1, this.waves.wave)}` : name} · ${this.meta?.text.level ?? ""} ${S}${this.level === "normal" ? "" : ` · ${this.diff.name.toLowerCase()}`} · <span style="color:${done ? "#7fbf6a" : "inherit"}">${left}</span> · zabite: ${this.zombies.kills}</div>`
      + `<div style="font-size:11px;opacity:.6;margin-top:4px">T – latarka (${this.ambience.flashlightOn ? "wł." : "wył."}) · Z – zombie (<span style="color:${on ? "#7fbf6a" : "#d94a3a"}">${on ? "wł." : "wył."}</span>) · światła: ${this.ambience.litCount()}/${this.meta?.lights.length ?? 0}</div>`;
    if (html !== this.hudKey) this.hud.innerHTML = this.hudKey = html;
    this.hurtA = Math.max(0, this.hurtA - realDt * 0.9);
    const low = this.health.alive ? Math.max(0, (40 - this.health.hp) / 40) * 0.45 : 0.8;
    this.hurtEl.style.opacity = String(Math.min(1, this.hurtA + low * (0.75 + 0.25 * Math.sin(performance.now() / 300))));
    if (!this.health.alive) {
      if (!this.run.over) this.finish();
    }
  }

  /** HUD meczu, śmierć z odliczaniem do odrodzenia i tabela na koniec. */
  private matchHud(dt: number): void {
    const m = this.dm!.match, me = m.fighters[0]!, order = m.ranking(), on = this.zombiesOn, time = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
    const table = `<table style="margin:12px auto 0;border-spacing:18px 3px;font-size:16px">${`<tr style="opacity:.6"><td></td><td>zabicia</td><td>śmierci</td></tr>`}${order.map((f, i) => `<tr style="color:${f.id === 0 ? "#ffd27a" : m.teams ? (f.team === 0 ? "#8fc4ff" : "#ff9a8a") : "inherit"}"><td style="text-align:left">${i + 1}. ${f.name}</td><td>${f.kills}</td><td>${f.deaths}</td></tr>`).join("")}</table>`;
    const lead = order[0]!, feed = m.feed.map((l) => `<div style="font-size:12px;opacity:${Math.min(1, l.t / 2).toFixed(1)}">${l.killer ? `<b>${l.killer}</b> › ${l.victim}` : `${l.victim} ginie`} <span style="opacity:.6">${l.how}</span></div>`).join("");
    const html = `<div>${LOOP_CFG.modes[this.gameMode].name.toUpperCase()}${this.level === "normal" ? "" : ` · ${this.diff.name.toLowerCase()}`} · ${time(m.timeLeft)} · ${on && m.teams ? `<span style="color:#8fc4ff">Niebiescy ${m.score(0)}</span> : <span style="color:#ff9a8a">${m.score(1)} Czerwoni</span> · Ty: ${me.kills} · do ${m.limit}` : on ? `Ty: <span style="color:#ffd27a">${me.kills}</span> (${m.place}. miejsce)${lead.id ? ` · prowadzi ${lead.name}: ${lead.kills}` : ""} · do ${m.limit}` : "przeciwnicy wyłączeni"}</div>`
      + `<div style="font-size:11px;opacity:.6;margin:4px 0">T – latarka (${this.ambience.flashlightOn ? "wł." : "wył."}) · Z – przeciwnicy (<span style="color:${on ? "#7fbf6a" : "#d94a3a"}">${on ? "wł." : "wył."}</span>)${me.safe > 0 && on ? " · ochrona po odrodzeniu" : ""}</div>${feed}${this.d.grenades().some((g) => Math.hypot(g.p.x - this.d.camera.position.x, 2 * (g.p.y + 1 - this.d.camera.position.y), g.p.z - this.d.camera.position.z) < 7) && this.health.alive ? "<div style=\"margin-top:6px;font-size:22px;color:#ff5a3a\">GRANAT!</div>" : ""}`;
    if (html !== this.hudKey) this.hud.innerHTML = this.hudKey = html;
    this.hurtA = Math.max(0, this.hurtA - dt * 0.9);
    this.hurtEl.style.opacity = String(Math.min(1, this.hurtA + (this.health.alive ? Math.max(0, (40 - this.health.hp) / 40) * 0.35 : 0.8)));
    let over = "";
    if (m.over) {
      if (!this.run.over) {
        const r: RunResult = { mode: this.gameMode, map: this.d.mapId(), difficulty: this.level, sector: 1, wave: m.place, kills: me.kills, timeS: Math.round(this.run.timeS) };
        this.run.over = this.run.clean ? this.d.record(r) : { best: null, isNew: false };
        this.d.note(`deathmatch: koniec, miejsce ${m.place}, ${me.kills} zabić, ${me.deaths} śmierci`);
      }
      const o = this.run.over, best = !this.run.clean ? "Włączone ułatwienia: wynik poza rekordami" : o.isNew ? "NOWY REKORD" : o.best ? `Rekord: ${o.best.kills} zabić, czas ${time(o.best.timeS)}` : "";
      over = `<div style="font-size:44px;color:${m.place === 1 ? "#ffd27a" : "#e04a2a"};letter-spacing:.1em">${m.teams ? (m.score(0) === m.score(1) ? "REMIS" : m.place === 1 ? "WYGRANA DRUŻYNA NIEBIESKICH" : "PRZEGRANA") : m.place === 1 ? "WYGRANA" : `KONIEC MECZU: ${m.place}. MIEJSCE`}</div>${table}<div style="margin-top:10px;color:#ffb347">${best}</div><div style="margin-top:14px;font-size:14px;opacity:.8">Enter: rewanż na tej mapie · N: nowa mapa</div>`;
    } else if (!this.health.alive) {
      const by = this.hurtBy.id === null || this.hurtBy.id === 0 ? this.hurtBy.how : `zabija Cię ${m.fighters[this.hurtBy.id]!.name} (${this.hurtBy.how})`;
      over = `<div style="font-size:36px;color:#e04a2a;letter-spacing:.1em">ZGINĄŁEŚ</div><div style="margin-top:6px">${by}</div>${table}<div style="margin-top:12px;font-size:14px;opacity:.8">Powrót za ${Math.ceil(me.respawn)} s</div>`;
    }
    this.deathEl.style.display = over ? "flex" : "none";
    if (over !== this.overKey) this.deathEl.innerHTML = this.overKey = over;
  }
  private overKey = "";

  /** Śmierć: podsumowanie i rekord (raz). */
  private finish(): void {
    const r: RunResult = { mode: this.gameMode, map: this.d.mapId(), difficulty: this.level, sector: this.run.sector, wave: this.waves.wave, kills: this.zombies.kills, timeS: Math.round(this.run.timeS) };
    this.run.over = this.run.clean ? this.d.record(r) : { best: null, isNew: false };
    const time = (t: number) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    const line = (q: RunResult) => `${q.mode === "waves" ? `fala ${q.wave}, ` : ""}${this.meta?.text.level ?? "poziom"} ${q.sector}, zabite: ${q.kills}, czas ${time(q.timeS)}`;
    const o = this.run.over, best = !this.run.clean ? "Włączone ułatwienia: wynik poza rekordami" : o.isNew ? "NOWY REKORD" : o.best ? `Rekord: ${line(o.best)}` : "";
    this.deathEl.style.display = "flex";
    this.deathEl.innerHTML = `<div style="font-size:44px;color:#e04a2a;letter-spacing:.1em">ZGINĄŁEŚ</div><div style="margin-top:10px">${LOOP_CFG.modes[this.gameMode].name} (${this.diff.name.toLowerCase()}): ${line(r)}</div><div style="margin-top:6px;color:${o.isNew ? "#ffb347" : "inherit"}">${best}</div><div style="margin-top:18px;font-size:14px;opacity:.8">Enter: ta sama mapa od początku · N: nowa mapa</div>`;
  }

  /** Podpowiedź o nowym typie zombie, raz na grę. */
  private tell(key: string, text: string): void { if (!this.told.has(key)) { this.told.add(key); this.d.toast(text); } }

  private get key(): Item | undefined { return this.pickups.items.find((i) => i.kind === "key"); }
  /** Kładzie klucz w osiągalnym miejscu daleko od gracza i od wyjścia (jedno z trzech najlepszych). */
  private placeKey(): void {
    const nav = this.nav!, p = this.d.camera.position, e = this.meta!.exits.find((q) => q.kind === "next");
    this.keyed = true;
    if (!e) return;
    nav.flow(p.x, p.z, p.y);
    const at = [...this.meta!.loot, ...this.meta!.spawns].flatMap((q) => { const d = nav.direction(q.x, q.z, q.y); return d ? [{ q, k: d.dist + Math.hypot(q.x - e.at.x, q.z - e.at.z) }] : []; }).sort((a, b) => b.k - a.k);
    const s = at[Math.floor(this.rng() * Math.min(3, at.length))]?.q;
    if (s) this.pickups.add({ id: this.nextItem(), kind: "key", amount: 1, x: s.x, y: s.y, z: s.z });
  }
  private escapeText(): string {
    const e = this.meta!.exits.find((q) => q.kind === "next"), p = this.d.camera.position, s = Math.ceil(this.pursuit.headLeft);
    const k = this.key, to = k ?? e?.at, far = to ? `${k ? "klucz" : "wyjście"}: ${Math.round(Math.hypot(to.x - p.x, to.z - p.z))} m stąd` : "";
    return `${far} · ${s > 0 ? `pościg za ${s} s` : `<span style="color:#e04a2a">pościg trwa</span>`}`;
  }
  private huntText(dt: number): string {
    if (this.targetDead) return `cel zabity, ${this.meta!.text.clear.split(", ")[1] ?? "droga wolna"}`;
    const z = this.zombies.zombies.find((q) => q.kind === "target" && alive(q)), p = this.d.camera.position;
    if ((this.hint.t -= dt) <= 0) { this.hint.t = LOOP_CFG.hunt.hintS; this.hint.m = z ? Math.max(5, Math.round(Math.hypot(z.x - p.x, z.z - p.z) / 5) * 5) : 0; }
    return this.hint.m ? `cel: ok. ${this.hint.m} m stąd` : "cel: szukam śladu";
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
    const c = this.nav.nearestWalkable(best.x + (this.rng() - 0.5) * 0.6, best.z + (this.rng() - 0.5) * 0.6, 12, best.y);
    if (c < 0) return;
    const { x, y: h, z } = this.nav.point(c), y = this.cols.at(x, z, h);
    this.zombies.spawn(x, y === y ? y : best.y, z, { runChance: depthRunChance(ZOMBIE_CFG.runChance, this.meta!.sector, this.level) + (this.gameMode === "escape" ? LOOP_CFG.escape.run : 0), kind: pickKind(this.tier, this.rng, false) });
  }

  private enterSector(meta: MapMeta, keepRun: boolean): void {
    const s = this.saved.get(meta.sector);
    this.noises = []; this.sight.clear(); this.spots = null;
    if (this.dm) { this.toSpawn = 0; this.run.sector = 1; this.pickups.set([]); this.supply(8); return; }
    this.waves.extra = LOOP_CFG.depth.wavePerSector * meta.sector;
    const deeper = keepRun && meta.sector + 1 > this.run.sector;
    this.run.sector = Math.max(this.run.sector, meta.sector + 1);
    if (this.gameMode !== "waves") this.toSpawn = s ? s.left : placedCount(this.gameMode, meta.sector, this.level);
    this.targetDead = s?.targetDead ?? false; this.hint.t = 0;
    this.pursuit = new PursuitDirector(this.diff.count); this.keyed = false;
    this.pickups.set(s ? s.items : rollLoot(meta, meta.sector, createRng(sectorSeed(meta.seed, meta.sector) ^ 0x5bd1e995), this.nextItem, { weapon: nextWeapon(this.bag.weapons, this.tier), factor: this.diff.loot }));
    if (deeper && this.gameMode !== "waves") this.offerUpgrade(`${meta.text.level} ${meta.sector} za Tobą`);
  }

  /** Trzy losowe ulepszenia do wyboru; gra stoi do decyzji. */
  private offerUpgrade(title: string): void {
    const perks = this.bag.perks, list = perks.offer(this.rng).map((u) => ({ ...u, level: perks.level(u.id) }));
    if (!list.length) return;
    this.d.choose({
      title: `${title[0]!.toUpperCase()}${title.slice(1)}: wybierz ulepszenie`, list,
      done: (id) => {
        if (!perks.take(id)) return;
        const max = perks.value("maxHp", PLAYER_CFG.hp);
        this.health.hp += max - this.health.max; this.health.max = max; // nowe punkty od razu
        this.d.audio.pickup("armor");
        this.d.note(`ulepszenie: ${id} (${perks.level(id)})`);
      },
    });
  }

  /** Zamknięta skrzynia w zasięgu ręki. */
  nearChest(): Chest | null {
    if (!this.active || !this.health.alive || !this.field) return null;
    const p = this.d.camera.position, f = this.field, feet = this.d.playerFeet();
    return this.meta!.chests.find((c) => {
      if (Math.hypot(c.at.x - p.x, c.at.z - p.z) > LOOP_CFG.chest.openM || Math.abs(c.at.y - feet) > 1) return false;
      // Wieko (sama blacha okuć też) i nic po drodze: przez mur i kratę się nie otworzy.
      const mid = { x: (c.lid.x0 + c.lid.x1) / 2, y: (c.lid.y0 + c.lid.y1) / 2, z: (c.lid.z0 + c.lid.z1) / 2 };
      return f.sample(mid.x, mid.y, mid.z) >= 0.5 && this.clearRay(p, { ...mid, y: c.lid.y1 + 0.08 });
    }) ?? null;
  }
  openChest(c: Chest): void {
    this.d.openLid(c.lid);
    this.d.audio.pickup("chest");
    this.noise(c.at, LOOP_CFG.chest.noiseM);
  }

  /** Czyszczenie: rozstawia zombie po dwa na klatkę, z dala od gracza i poza jego wzrokiem; część śpi, reszta stoi albo się przechadza. */
  private populate(): void {
    const nav = this.nav!, cam = this.d.camera.position, C = LOOP_CFG.clear;
    if (!this.spots) {
      nav.flow(cam.x, cam.z, cam.y);
      const pts = (this.meta?.spawns ?? []).map((p) => ({ p, k: this.rng(), d: Math.hypot(p.x - cam.x, p.z - cam.z) })).filter((q) => nav.direction(q.p.x, q.p.z, q.p.y));
      const far = pts.filter((q) => q.d >= C.awayM && !this.clearRay(cam, { x: q.p.x, y: q.p.y + 1.5, z: q.p.z }));
      const use = (far.length ? far : pts.sort((a, b) => b.d - a.d).slice(0, 4)).sort((a, b) => a.k - b.k);
      this.spots = Array.from({ length: use.length ? this.toSpawn : 0 }, (_, i) => use[i % use.length]!.p);
      if (this.gameMode === "hunt" && !this.targetDead && use.length) {
        // Cel w najdalszym miejscu, strażnicy przy nim.
        const at = use.reduce((a, b) => (nav.direction(b.p.x, b.p.z, b.p.y)!.dist > nav.direction(a.p.x, a.p.z, a.p.y)!.dist ? b : a)).p;
        for (let i = 0; i < Math.min(LOOP_CFG.hunt.guards, this.spots.length); i++) this.spots[this.spots.length - 1 - i] = at;
        if (!this.place(at, "target", "idle")) this.targetDead = true; // brak miejsca: przejście nie może zostać zamknięte na zawsze
      } else if (this.gameMode === "hunt" && !use.length) this.targetDead = true;
      if (!this.spots.length) { this.toSpawn = 0; this.spots = []; return; }
    }
    for (let n = 0; n < 2 && this.toSpawn > 0; n++) {
      this.toSpawn--;
      this.place(this.spots.pop()!, pickKind(this.meta!.sector, this.rng), this.rng() < C.asleep ? "sleep" : "idle");
    }
  }
  private place(p: { x: number; y: number; z: number }, kind: "armored" | "screamer" | "target" | null, state: "sleep" | "idle"): boolean {
    const nav = this.nav!, r = 1.2, c = nav.nearestWalkable(p.x + (this.rng() - 0.5) * r, p.z + (this.rng() - 0.5) * r, 12, p.y);
    if (c < 0) return false;
    const { x, y: h, z } = nav.point(c), y = this.cols!.at(x, z, h), mind = createMind(state);
    mind.roam = this.rng() * 12;
    return !!this.zombies.spawn(x, y === y ? y : p.y, z, { mind, kind, runChance: depthRunChance(ZOMBIE_CFG.runChance, this.meta!.sector, this.level) });
  }

  /** Zombie w zasięgu ataku z bliska (V) i czy atak byłby cichy; mur i krata zasłaniają. */
  meleeTarget(): { z: Zombie; quiet: boolean } | null {
    if (!this.active || !this.health.alive || !this.zombiesOn) return null;
    const cam = this.d.camera, e = cam.matrixWorld.elements, z = this.zombies.meleeTarget(cam.position, this.d.playerFeet(), { x: -e[8]!, y: 0, z: -e[10]! });
    return z && this.clearRay(cam.position, { x: z.x, y: z.y + (z.mode === "rise" || z.mode === "down" || z.crawl ? 0.35 : 1.3), z: z.z }) ? { z, quiet: this.zombies.isUnaware(z, cam.position) } : null;
  }
  /** Atak z bliska; false = jeszcze nie można. Bez zombie w zasięgu to machnięcie w powietrze. */
  melee(): boolean {
    if (this.meleeCd > 0 || !this.health.alive || this.bag.healLeft > 0) return false;
    this.meleeCd = MELEE_CFG.cooldownS;
    const t = this.meleeTarget();
    if (!t) return true;
    const { quiet, event } = this.zombies.melee(t.z, this.d.camera.position);
    this.noise(t.z, quiet ? MELEE_CFG.quietM : MELEE_CFG.loudM);
    if (event) { this.died(t.z, 0, "nóż"); this.d.note(`lochy: zombie ${t.z.id} zabity z bliska${quiet ? " po cichu" : ""}`); }
    else if (this.dm) this.dm.hit(t.z, 0, this.playerState);
    else provoke(t.z.mind, this.d.camera.position);
    return true;
  }

  /** Czy widać `b` z `a`: jak `clearRay`, ale szyba nie zasłania. */
  private seeRay(a: Vec3, b: Vec3): boolean {
    const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L, z: (b.z - a.z) / L };
    let from = 0;
    for (let i = 0; i < 6 && L - from > 0.1; i++) {
      const h = this.d.raycastField({ x: a.x + d.x * from, y: a.y + d.y * from, z: a.z + d.z * from }, d, L - from);
      if (!h || from + h.distance > L - 0.1) return true;
      if (MATS.get(h.materialId)?.fracture !== "shatter") return false;
      from += h.distance + h.thickness + 0.01;
    }
    return L - from <= 0.1;
  }

  private clearRay(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz);
    if (L < 0.1) return true;
    const h = this.d.raycastField(a, { x: dx / L, y: dy / L, z: dz / L }, L);
    return !h || h.distance > L - 0.1;
  }

  /** Nagły dźwięk na mapie (strzał, wybuch, gruz): zombie w zasięgu `radiusM` go słyszą. `flash` = błysk oświetla gracza. */
  noise(at: Vec3, radiusM: number, flash = false): void {
    if (!this.active) return;
    if (flash) this.flashT = 0.25;
    if (this.dm) { this.dm.hear(at, radiusM * 0.5, 0); return; }
    if (this.gameMode === "waves" || radiusM <= 0) return;
    const same = this.noises.find((n) => Math.hypot(n.x - at.x, n.z - at.z) < 2);
    if (same) { if (radiusM > same.r) Object.assign(same, { x: at.x, y: at.y, z: at.z, r: radiusM }); }
    else if (this.noises.length < 8) this.noises.push({ x: at.x, y: at.y, z: at.z, r: radiusM });
  }

  /** Zmysły wszystkich zombie w tej klatce; zwraca te, które właśnie wykryły gracza. */
  private think(dt: number): Zombie[] {
    const nav = this.nav!, cam = this.d.camera.position, feet = this.d.playerFeet(), mv = this.d.playerMotion(), out: Zombie[] = [];
    const list = this.zombies.zombies.filter(alive), body = { x: cam.x, y: (feet + cam.y) / 2, z: cam.z };
    this.flashT -= dt;
    if ((this.lightT -= dt) <= 0) { this.lightT = 0.2; 
      const env = this.meta!.env, sky = env.daylight > 0 && this.seeRay(body, { x: body.x, y: this.field!.ny * this.field!.cell, z: body.z }) ? env.daylight : 0;
      this.light = Math.min(1, sky + this.ambience.lightAt(body, (from) => this.seeRay(from, body)));
    }
    const at = (d: Float32Array, z: Zombie): number => { const c = nav.nearestWalkable(z.x, z.z, 2, z.y); return c < 0 ? Infinity : d[c]!; };
    // Dźwięki: przy graczu z gotowego pola drogi, gdzie indziej jedno osobne pole na klatkę (najgłośniejszy pierwszy).
    const bursts = new Map<Zombie, { x: number; y: number; z: number; strength: number }>();
    if (this.noises.length && list.length) {
      this.noises.sort((a, b) => b.r - a.r);
      let own = false;
      this.noises = this.noises.filter((n) => {
        const near = Math.hypot(n.x - this.flowAt.x, n.z - this.flowAt.z) < 1.5;
        if (!near && own) return true;
        const d = near ? nav.dist : nav.reach(n.x, n.z, n.r, n.y);
        if (!near) own = true;
        for (const z of list) {
          const s = noiseStrength(n.r, at(d, z), Math.hypot(n.x - z.x, n.z - z.z));
          if (s > (bursts.get(z)?.strength ?? 0)) bursts.set(z, { x: n.x, y: n.y, z: n.z, strength: s });
        }
        return false;
      });
    } else this.noises = [];
    const perks = this.bag.perks, steps = perks.value("steps", stepNoise(mv.speedMs, mv.crouched, mv.grounded));
    const range = perks.value("sight", sightRange({ light: this.flashT > 0 ? 1 : this.light, flashlight: this.ambience.flashlightOn, crouched: mv.crouched, prone: mv.prone, moving: mv.speedMs > 0.3 }));
    for (const z of list) {
      const dx = Math.hypot(z.x - cam.x, z.z - cam.z), level = Math.abs(z.y - feet) < 1.6;
      let s = this.sight.get(z.id);
      if (!s) this.sight.set(z.id, (s = { t: this.rng() * 0.12, gain: 0 }));
      if ((s.t -= dt) <= 0) {
        s.t = 0.12; s.gain = 0;
        if (z.mind.state !== "sleep" && z.mode !== "down" && z.mode !== "rise" && dx < range && inView(z, cam, dx)) {
          const eye = { x: z.x, y: z.y + (z.crawl ? 0.35 : 1.55), z: z.z };
          s.gain = sightGain(dx, range, (this.seeRay(eye, cam) ? 0.5 : 0) + (this.seeRay(eye, body) ? 0.5 : 0));
        }
      }
      const heard = steps > 0 && dx < steps ? noiseStrength(steps, at(nav.dist, z), dx) : 0;
      if (stepMind(z.mind, { sight: s.gain * this.diff.detect, steps: heard, burst: bursts.get(z) ?? null, player: cam, playerAlive: this.health.alive, dist: level ? dx : Infinity }, dt)) out.push(z);
    }
    return out;
  }

  /** Łuki wykrycia: kto coś zauważył i z której strony. */
  private detectMarks(): DetectMark[] {
    if (this.gameMode === "waves" || !this.health.alive) return [];
    const cam = this.d.camera, yaw = cam.rotation.y, out: DetectMark[] = [];
    if (this.dm) { // skąd padł strzał, który trafił gracza
      for (const h of this.hits) { const b = yaw - Math.atan2(cam.position.x - h.x, cam.position.z - h.z); out.push({ bearing: Math.atan2(Math.sin(b), Math.cos(b)), fill: 1, chase: true, alpha: Math.min(1, h.t) }); }
      return out;
    }
    for (const z of this.zombies.zombies) {
      const m = z.mind, chase = m.state === "chase", alpha = chase ? Math.min(1, 1 - (m.t - 1.2) / 1.3) : Math.min(1, m.detect * 6);
      if (!alive(z) || alpha <= 0.05) continue;
      const b = yaw - Math.atan2(cam.position.x - z.x, cam.position.z - z.z);
      out.push({ bearing: Math.atan2(Math.sin(b), Math.cos(b)), fill: m.detect, chase, alpha });
    }
    return out;
  }
  /** Stan gracza do HUD; null poza trybem. */
  vitals(detect: boolean): VitalsState | null {
    if (!this.active) return null;
    const b = this.bag;
    return { hp: this.health.hp, maxHp: this.health.max, armor: b.armor, maxArmor: LOOP_CFG.armor.max, medkits: b.medkits, healing: b.healLeft > 0 ? 1 - b.healLeft / b.healS : null, crouched: this.d.playerMotion().crouched, prone: this.d.playerMotion().prone, detect: detect ? this.detectMarks() : null };
  }

  /** Apteczka (Q). */
  useMedkit(): boolean {
    if (!this.active || !this.health.alive) return false;
    if (!this.bag.startHeal(this.health.hp, this.health.max)) {
      if (this.bag.healLeft <= 0) this.d.toast(this.bag.medkits <= 0 ? "Brak apteczek" : "Masz pełne życie");
      return false;
    }
    this.d.audio.pickup("heal");
    this.noise(this.d.camera.position, SENSES_CFG.noiseM.heal);
    return true;
  }
  private collect(): void {
    if (!this.health.alive) return;
    const cam = this.d.camera.position;
    for (const it of this.pickups.near({ x: cam.x, y: this.d.playerFeet(), z: cam.z }, LOOP_CFG.loot.pickupM)) {
      if (!this.clearRay(cam, { x: it.x, y: it.y + 0.1, z: it.z })) continue; // zamknięta skrzynia, mur, krata
      const isNew = it.kind === "weapon" && !this.bag.weapons.has(it.weapon!), rounds = it.amount, n = this.bag.pick(it);
      if (!n) continue;
      if (it.amount <= 0) this.pickups.remove(it);
      this.d.audio.pickup(it.kind);
      if (isNew) {
        const w = WEAPONS.find((q) => q.id === it.weapon)!;
        // Znaleziona broń ma pełny magazynek (magazynki są w `main.ts`) i jeden w zapasie.
        this.bag.pick({ ...it, kind: "ammo", amount: rounds });
        this.d.toast(`NOWA BROŃ: ${w.name} (klawisz ${w.slot})`);
        this.d.note(`lochy: znaleziona broń ${w.id}`);
      } else this.d.toast(it.kind === "ammo" || it.kind === "weapon" ? `+${n} amunicji ${it.caliber === "rpg" ? "RPG-7" : it.caliber}` : it.kind === "key" ? "KLUCZ: biegnij do wyjścia" : it.kind === "medkit" ? "+1 apteczka (Q)" : it.kind === "grenade" ? `+${n} granat (G)` : `+${Math.round(n)} pancerza`);
    }
  }
  private hurt(d: number, armored: boolean): void { this.health.damage(armored ? this.bag.absorb(d) : d); }
  private died(z: Zombie, killer: number | null = null, how = "gruz"): void {
    this.sight.delete(z.id);
    if (this.dm) {
      const f = this.dm.fighterOf(z), w = WEAPONS.find((q) => q.id === this.dm!.weaponOf(z));
      if (f) this.dm.match.kill(f.id, killer, how);
      if (w && this.rng() < DM_CFG.match.dropChance) this.pickups.add({ id: this.nextItem(), kind: "ammo", caliber: w.caliber, amount: LOOP_CFG.ammo[w.caliber]!.pickup, x: z.x, y: z.y + 0.1, z: z.z });
      return;
    }
    if (z.kind === "target") {
      // Cel zostawia łup: następną broń, jeśli jest dostępna, i zapasy.
      this.targetDead = true;
      const w = nextWeapon(this.bag.weapons, this.tier + 1), at = (i: number) => ({ x: z.x + 0.35 * Math.cos(i * 2.1), y: z.y + 0.1, z: z.z + 0.35 * Math.sin(i * 2.1) });
      if (w && !this.pickups.items.some((i) => i.weapon === w)) this.pickups.add(weaponItem(this.nextItem(), w, at(0)));
      for (let i = 1; i <= LOOP_CFG.hunt.drops; i++) this.pickups.add(rollItem(this.nextItem(), at(i), this.rng, this.tier));
      this.d.toast(`CEL ZABITY: ${this.meta!.text.clear.split(", ")[1] ?? "droga wolna"}`);
      return;
    }
    if (this.rng() < LOOP_CFG.loot.dropChance * this.diff.loot) this.pickups.add(rollItem(this.nextItem(), { x: z.x, y: z.y + 0.1, z: z.z }, this.rng, this.tier));
  }
  /** Po każdej fali nowe zapasy w wolnych miejscach. */
  private resupply(): void {
    const free = (this.meta?.loot ?? []).filter((p) => !this.pickups.items.some((i) => Math.hypot(i.x - p.x, i.z - p.z) < 0.5));
    for (let n = 0; n < LOOP_CFG.loot.perWave && free.length; n++) this.pickups.add(rollItem(this.nextItem(), free.splice(Math.floor(this.rng() * free.length), 1)[0]!, this.rng, this.tier));
    const w = nextWeapon(this.bag.weapons, this.tier), lying = this.pickups.items.some((i) => i.kind === "weapon" && i.weapon === w);
    if (w && !lying && free.length) this.pickups.add(weaponItem(this.nextItem(), w, free[Math.floor(this.rng() * free.length)]!));
    if (this.waves.wave % UPGRADE_CFG.everyWaves === 0) this.offerUpgrade(`fala ${this.waves.wave} odparta`);
    this.d.toast("Fala odparta: na mapie pojawiły się zapasy");
  }

  raycast(o: Vec3, d: Vec3, maxDist: number): SurfaceHit | null {
    if (!this.active) return null;
    const me = this.shooting, h = this.zombies.raycast(o, d, maxDist, me ? this.dm?.bodyOf(me)?.id : undefined);
    return (me ? this.playerRay(o, d, h ? h.distance : maxDist) : null) ?? h;
  }

  /** Trafienie pocisku: true, gdy trafił w zombie (wtedy bez śladu w terenie i bez odłamków materiału). */
  onImpact(e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo, owner = 0): boolean {
    if (e.hit.actor === undefined) return false;
    if (e.hit.actor < 100) { this.playerShot(e.hit.actor, e, ammo, owner); return true; }
    if (this.dm) {
      const z = this.zombies.zombies.find((q) => q.id === Math.floor(e.hit.actor! / 100)), f = z && this.dm.fighterOf(z), ev = this.zombies.onImpact(e, ammo, !!f && (this.dm.isSafe(f.id) || this.dm.match.friendly(owner, f.id)));
      if (ev?.kind === "died") this.died(ev.zombie, owner, WEAPONS.find((w) => w.caliber === ammo.caliber)?.name ?? "odłamek");
      else if (z && alive(z)) this.dm.hit(z, owner, this.playerState);
      return true;
    }
    if (e.hit.materialId === "steel" && e.result.outcome !== "penetrate") this.tell("armor", "Pancerz zatrzymał pocisk: celuj w twarz, nogi albo z boku");
    const ev = this.zombies.onImpact(e, ammo);
    if (ev?.kind === "died") { this.died(ev.zombie); this.d.note(`lochy: zombie ${ev.zombie.id} zabity (${ev.zombie.cause}), ${ammo.name}`); }
    else { const z = this.zombies.zombies.find((q) => q.id === Math.floor(e.hit.actor! / 100)); if (z && alive(z)) provoke(z.mind, this.d.camera.position); }
    return true;
  }

  blast(c: Vec3, energyJ: number, owner = 0): void {
    if (!this.active) return;
    this.noise(c, SENSES_CFG.noiseM.explosion);
    for (const ev of this.zombies.blast(c, energyJ, (z) => { const f = this.dm?.fighterOf(z); return !!f && (this.dm!.isSafe(f.id) || this.dm!.match.friendly(owner, f.id)); })) { this.died(ev.zombie, owner, "wybuch"); this.d.note(`lochy: zombie ${ev.zombie.id} zabity falą`); }
  }
}
