import { extreme } from "./core/extremes";
import { PhysicsClient, type RemotePanels } from "./render/physclient";
import { regionOf } from "./render/physproto";
import { clearImpact, frameStart, guard, impactStarted, installCrashLog, note, postDetach, wantsDetachReport, postReplay, recentNotes, setSnapshot, visibleChange, setFrameExtra, postBench, perfGpu, setPerfExtra } from "./render/crashlog";
import { GpuTimer } from "./render/gputimer";
import { detachReport } from "./render/replay";
import * as THREE from "three";
import { muzzleShot, GRENADE_CFG, strikePane, surfaceFor, fragmentHitJ, blastLethality, blastBodyVelocity, AMMO, WEAPONS, RECOIL_RECOVERY_S, RECOIL_RETURN_FRACTION, RECOIL_RISE_S, muzzleRise, createBullet, createRng, blastReach, airArrivalS, airOverpressurePa, MANNEQUIN_REGIONS, TargetState, type TargetRegion, projectileImpulse, dustCloud, powderFraction, smokeCloud, getWarhead, jetAmmo, fragmentAmmo, blastDirections, materialMap, simulateShot, pelletDirections, patternHalfAngle, type Ammo } from "./core";
import type { Material, SurfaceHit, Vec3 } from "./core";
import { ChunkManager, createGlassMaterial, createTerrainMaterial } from "./render/chunks";
import { DebrisSystem, debrisSpec } from "./render/debris";
import { BeamSystem, beamCube } from "./render/beams";
import { DebugOverlay } from "./render/debug";
import { DustSystem } from "./render/dust";
import { ExplosionSystem } from "./render/explosion";
import { ScanWorker } from "./render/scanpool";
import { FragmentSystem, type BodyBlastDone } from "./render/fragments";
import { addLabels } from "./render/labels";
import { ProjectileSystem, createBulletModel, type FlightHooks } from "./render/projectile";
import { FxSystem } from "./render/fx";
import { TERRAIN_TEX_UNIFORMS, loadTerrainTextures } from "./render/textures";
import { ViewModel } from "./render/viewmodel";
import { recoilVelocity } from "./core/weapon";
import { AudioEngine } from "./audio/engine";
import { gunshotGain, muzzleEnergyJ } from "./audio/acoustics";
import { applyImpact } from "./world/damage";
import { BlastJob, airRoute, blastTransmission, bodiesTransmission } from "./world/blast";
import { GrenadeSystem } from "./render/grenades";
import { GrenadeArc } from "./render/grenadearc";
import { grenadeCollide } from "./world/grenadeworld";
import type { Collide } from "./core/ragdoll";
import type { TraceEvent, Warhead } from "./core/types";
import { airBlastPlates } from "./world/airblast";
import { FrameBudget } from "./core/workbudget";
import { AirPanelJob, yieldLinePiecesGen } from "./world/airload";
import { meshChunk } from "./world/surfaceNets";
import { CompositeWorld } from "./world/composite";
import { DEFAULT_ULTIMATE_RATIO, fieldCompStrengthPa, fieldStrengthPa } from "./core/section";
import { crumbleThin, detachFloating, detachOverloadedGen, grainFactor, fragmentFromField, detachPointsGen, hangingComponents, hangingComponentsGen, inspectSolid, setDetachProbe, warmDetach, OVERLOAD_REACH_BLOCKS, type DetachResult, type Fragment, type StaleCheck } from "./world/detach";
import { DensityField, ISO, materialIdFromIndex, materialIndex, type Bounds, ISO_D } from "./world/field";
import { FieldEditLog } from "./world/editlog";
import { colorOf } from "./world/palette";
import { FireField } from "./world/fire";
import { runScenarios, type E2EApi, type E2EImpact } from "./e2e/scenarios";
import { MapEditor, isTyping } from "./render/editor";
import { BASES, BASE_LIST, buildMapField, metaOf } from "./world/maps";
import { SectorStore, type SectorState } from "./world/gen/sectors";
import type { Chest, MapExit } from "./world/gen/sector";
import { MapRaster } from "./world/mapraster";
import { WALK_CFG } from "./core/walker";
import { newMapFile, type BaseId, type MapFile } from "./world/mapedit";
import { LevelPanel } from "./render/levelpanel";
import { GameUi, BASE_SENSITIVITY_RAD_PER_PX } from "./ui";
import { LoadGate } from "./ui/loading";
import { scanSections } from "./world/structure";
import { LEVELS, sceneParams } from "./world/levels";
import { active as activeLevel, setActive as setActiveLevel } from "./world/levels/active";
import { FieldWorld } from "./world/raycast";
import { PlayerMove } from "./render/playermove";
import { ValleyPanel } from "./ui/valleypanel";
import { ValleyMode } from "./render/valley/valleymode";
import { DungeonMode } from "./render/dungeonmode";
import type { Stat } from "./core/upgrades";
import { better, parseRecords, recordKey } from "./core/gameloop";
import { LOOP_CFG, type Difficulty, type GameMode, type Inventory } from "./core/inventory";
import { SENSES_CFG } from "./core/senses";
import { Balance, bluntLethality, standingBody } from "./core/bodyimpact";
import { Landings } from "./audio/landings";
import { BodySolids, Recoil, strikeActor } from "./world/bodysolids";
import { STAND_GROUPS, groupView, TARGETS, buildPresets, loadStandSeeds, buildTargets, BEAMS, GRUZ_LAUNCH, STOS_ORIGIN, rebuildGlassPanes, glassPanes, IMPACT_FENCE, buildBrickBody, PENDULUM, RANGE_LABELS, WORLD_SIZE, blastCrateSpecs, buildCrate, buildImpactPiece, buildPendulumDisc, groundY, buildRangeLab, impactDropPoints, impactFenceTop } from "./world/scene";
import { createSky } from "./render/sky";
import type { BotShot } from "./render/deathmatch";
import { FsrUpscaler } from "./render/upscale";

installCrashLog(); // jak najwcześniej: błędy przy starcie modułu też trafiają do logs/
const MOA = 0.000290888;
const materials = materialMap();

// --- scena ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
/** Świat w skali z suwaka „Rozdzielczość renderu”, powiększany FSR 1 (płótno zostaje w pełnej rozdzielczości: HUD i broń ostre). */
const upscaler = new FsrUpscaler();
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Scena jest statyczna poza zniszczeniami, więc mapę cieni (4096², cały teren) odświeżamy tylko po zmianie geometrii.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc3e8);
scene.fog = new THREE.Fog(0x9fc3e8, 20, 60);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.02, 100);

const hemi = new THREE.HemisphereLight(0xdfeaff, 0x6b5a45, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
const cx = WORLD_SIZE.x / 2;
const cz = WORLD_SIZE.z / 2;
sun.position.set(cx - 4, 9, cz - 6);
sun.target.position.set(cx, 1, cz);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera;
sc.left = -(WORLD_SIZE.x / 2 + 1); sc.right = WORLD_SIZE.x / 2 + 1; sc.top = 9; sc.bottom = -9; sc.near = 0.5; sc.far = 32;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

scene.add(createSky(sun.position.clone().sub(sun.target.position), scene.background as THREE.Color));

const terrainMaterial = createTerrainMaterial();
/** Test kosztu GPU brył (devtools): ten sam kolor wierzchołków, bez tekstur trójplanarnych. */
const simpleBodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
const drawTest = { simple: false, hidden: false, terrainSimple: false, fxHidden: false };
/** Obiekty sceny poza terenem i bryłami (pył, odłamki, smugi, ślady): do testu GPU „Efekty: ukryj”. */
function fxObjects(): THREE.Object3D[] {
  const keep = new Set<THREE.Object3D>([chunks.group, ...fragments.groups]);
  return scene.children.filter((o) => !keep.has(o) && !(o instanceof THREE.Light) && !(o instanceof THREE.Camera) && o.visible);
}
loadTerrainTextures(renderer, (m) => note(m)); // faktury materiałów (public/textures, data/textures.json); do wczytania: szum proceduralny
const glassMaterial = createGlassMaterial();
let field = buildRangeLab();
// Świat dla balistyki: teren plus ruchome, oderwane kawałki (też można w nie strzelać).
// Pocisk w locie a ruchome ciała: tor jest policzony przy strzale, a cegły i wahadło przesuwają się, zanim pocisk (zwłaszcza w slow-mo)
// do nich dotrze. Co klatkę sprawdzamy odcinek lotu względem aktualnych położeń ciał; gdy ciało wejdzie w tor, reszta toru liczona od nowa.
/** Tryb lochów (zombie, światła, chodzenie): `render/dungeonmode.ts`; tworzony niżej, gdy są już efekty i dźwięk. */
let dungeon: DungeonMode | null = null;
/** Mapa „Dolina” i broń ciężka (`render/valley`, docs/VALLEY.md): teren, budynki w osobnych polach, las. Poza tą mapą pusta. */
const valley = new ValleyMode({
  scene, renderer, camera, solid: terrainMaterial, glass: glassMaterial, materials, mesher: (f, i, j, k) => remoteMesh(f, i, j, k),
  colorOf: (i) => colorOf(i),
  flash: (at, E) => { explosions.spawn(at, 0.9 * Math.cbrt(E / 4.184e6) + 0.5); const r = audio.explosion(at, E); fx.shake(r.shake, r.delayS); },
  hurt: (at, E) => { guard("detonacja: gracz", () => blastPlayer(at, E)); guard("detonacja: granaty", () => grenades.blast(at, (d) => blastBodyVelocity(E, d, Math.PI * GRENADE_CFG.radiusM ** 2, GRENADE_CFG.massKg))); },
  plume: (at, r, c, kind) => dust.plume(at, r, c, kind),
  gunshot: (at, w) => { const E = 0.5 * w.massKg * w.speedMs ** 2; audio.cannon(at, E); const big = w.id === "howitzer"; fx.muzzleFlash(at, new THREE.Vector3(), big ? 16 : 6); const d = at.distanceTo(camera.position); fx.shake(Math.min(1, (w.id === "howitzer" ? 5 : 2) / Math.max(4, d)), d / 340); },
  land: (at, mi, kg, E) => audio.land(at, matByIdx(mi), kg, E),
  crack: (at) => audio.impact(at, matByIdx(1), 500, "stop"),
  shadowDirty: () => { shadowDirty = true; }, note: (m) => note(m), toast: (m, s) => ui.hud.toast(m, s),
});
/** Cele analityczne poza polem: ogniwa łańcuchów i postacie (zombie); wygrywa bliższe trafienie. */
function extraHits(o: Vec3, d: Vec3, m: number): SurfaceHit | null {
  const a = fragments.chainRaycast(o, d, m);
  const b = dungeon ? dungeon.raycast(o, d, a ? a.distance : m) : null, s = b ?? a;
  return (valley.valley ? valley.raycast(o, d, s ? s.distance : m) : null) ?? s;
}
/** Tor liczony dla strzelca `owner` (0 = gracz): jego własne ciało nie jest celem. */
const byShooter = <T,>(owner: number, fn: () => T): T => (owner && dungeon ? dungeon.asShooter(owner, fn) : fn());
const bodiesOnly = new CompositeWorld({ raycast: () => null }, () => fragments.bodyPoses());
const flightHooks: FlightHooks = {
  sweep: (a, b) => {
    if (fragments.count === 0) return null;
    const d = b.clone().sub(a);
    const len = d.length();
    const h = bodiesOnly.raycast({ x: a.x, y: a.y, z: a.z }, { x: d.x / len, y: d.y / len, z: d.z / len }, len);
    return h && h.body !== undefined ? { distance: h.distance, body: h.body } : null;
  },
  retrace: (from, dir, speedMs, ammo, owner) => {
    const t = byShooter(owner, () => simulateShot(world, ammo, createBullet(ammo, { x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z }, speedMs), {
      rng: createRng((Math.random() * 2 ** 32) >>> 0), materials, maxTime: 0.5, maxEvents: 24,
    }));
    return ammo.warhead ? truncateAtFirstImpact(t) : t;
  },
};
let world: CompositeWorld = new CompositeWorld(new FieldWorld(field), () => fragments.bodyPoses(), extraHits);
let chunks = new ChunkManager(field, terrainMaterial, glassMaterial);
/** Dziennik zmian pola (każde `markBounds`): raport oderwania pokazuje, czy pole zmieniło się w trakcie analizy rozłożonej na klatki (LOG-T2). */
const editLog = new FieldEditLog();
/** Odwiedzone sektory mapy generowanej i raster minimapy bieżącej mapy (tworzony przy pierwszym pokazaniu). */
const sectors = new SectorStore();
let raster: MapRaster | null = null;
let rasterSeen: Uint8Array | null = null;
function onFieldMark(b: Bounds, low: boolean): void {
  editLog.record(b, performance.now(), low);
  dungeon?.fieldChanged(b);
  sectors.memory.mark(b);
  raster?.mark(b);
  // Fizyka brył w workerze: każda zmiana pola tutaj idzie do jego lustra (zmiany z workera wracają przez `applyStep` i nie są odsyłane).
  if (physClient && physSync && !fragments.applyingRemote) physClient.send({ t: "field", region: regionOf(field, b) });
}
/** Fizyka brył w workerze (docs/PHYSICS-WORKER.md; domyślnie włączona, devtools „Fizyka brył w osobnym wątku”): null = w tym wątku jak dotąd. */
let physClient: PhysicsClient | null = null;
/** Wyłączone na czas budowy nowej sceny: lustro dostaje wtedy całe nowe pole (`init`), a nie wycinki starego rozmiaru. */
let physSync = true;
/** Budżet kroków fizyki na klatkę w workerze (ms): ma własny rdzeń, więc większy niż w wątku głównym (6 ms). */
const WORKER_STEP_BUDGET_MS = 14;
/** Blokada przebudowy chunku (wycięcie czekające na ciało, D4) wygasła po 10 s: zadanie tworzenia ciała zginęło albo utknęło. */
const onHoldExpired = (ageMs: number): void => {
  note(`blokada chunku wygasła po ${(ageMs / 1000).toFixed(1)} s: chunk przebudowany bez ciała z siatką (kolejka siatek ${fragments.meshQueue.jobs}, najstarsza ${fragments.meshQueue.oldestS} s, tworzenie ${spawnQueue.length})`);
  extreme("blokada chunku czekająca na ciało [s]", ageMs / 1000, 0, ChunkManager.HOLD_MAX_MS / 1000, () => ({ spawnQueue: spawnQueue.length, work: work.length, meshJobs: fragments.meshQueue.jobs, meshOldestS: fragments.meshQueue.oldestS, bodies: fragments.count }));
};
chunks.onHoldExpired = onHoldExpired;
chunks.onMark = onFieldMark;
chunks.enableWorkers(); // siatkowanie w web workerach (bez Worker: synchronicznie); patrz render/chunks.ts, world/meshjob.ts
scene.add(chunks.group);
const labelsGroup = addLabels(scene, RANGE_LABELS); // podpisy ścian (tylko poligon)
// Mapa z edytora: baza + operacje (R wraca do niej; zniszczenia z gry nie są zapisywane).
let mapFile: MapFile = newMapFile("Poligon", "range");
// Ostatnia mapa każdej sceny: przełączenie sceny w devtoolsach nie gubi edycji (a edytor i tak autozapisuje).
const sceneMaps = new Map<BaseId, MapFile>([["range", mapFile]]);
let sceneSelect: HTMLSelectElement | null = null;

let shadowDirty = false;
let lastShadowAt = 0;
let renderMs = 0;
const SHADOW_MIN_INTERVAL_MS = 1500; // przerysowanie cienia 4 mln trójkątów to ~270 ms (log), więc rzadko
let buildMs = 0;
/** Wczytywanie sceny: tylko wtedy przebudowa chunków dostaje duży budżet; po wybuchu (też setki chunków) budżet jest mały. */
let bulkLoad = true;
function buildAll(): void {
  bulkLoad = true;
  chunks.markAll();
  const s = chunks.rebuildDirty(300); // reszta (duże sceny) dochodzi w pętli klatek (REBUILD_BUDGET_LOAD_MS), żeby wątek nie stał dłużej niż watchdog
  buildMs = s.ms;
  shadowDirty = true;
}
buildAll();
warmDetach(field);

// --- tor ostatniego strzału ---
const traceGroup = new THREE.Group();
scene.add(traceGroup);
let showTrace = false;
/** Świecąca smuga za pociskiem w locie (devtools „Pociski i diagnostyka”). */
let showTracers = false;
// Jedna linia o stałym buforze (bez alokacji geometrii na strzał) i wspólne zasoby znaczników trafień.
const TRACE_MAX = 256;
const traceBuf = new Float32Array(TRACE_MAX * 3);
const traceGeo = new THREE.BufferGeometry();
traceGeo.setAttribute("position", new THREE.BufferAttribute(traceBuf, 3));
traceGeo.setDrawRange(0, 0);
const traceLine = new THREE.Line(traceGeo, new THREE.LineBasicMaterial({ color: 0xffdd33 }));
traceLine.frustumCulled = false;
traceGroup.add(traceLine);
traceGroup.visible = showTrace;
function clearTrace(): void {
  for (let i = traceGroup.children.length - 1; i >= 0; i--) if (traceGroup.children[i] !== traceLine) traceGroup.remove(traceGroup.children[i]!);
  traceGeo.setDrawRange(0, 0);
}
function drawTrace(path: { x: number; y: number; z: number }[]): void {
  clearTrace();
  let n = 0;
  for (let i = 0; i < path.length && n < TRACE_MAX; i++) {
    if (i % 6 !== 0 && i !== path.length - 1) continue;
    traceBuf[n * 3] = path[i]!.x;
    traceBuf[n * 3 + 1] = path[i]!.y;
    traceBuf[n * 3 + 2] = path[i]!.z;
    n++;
  }
  traceGeo.setDrawRange(0, n);
  (traceGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  traceGroup.visible = showTrace;
}
const HIT_COLORS: Record<string, number> = { stop: 0xff3333, penetrate: 0x33ff66, ricochet: 0x33aaff };
const markerGeo = new THREE.SphereGeometry(0.02, 8, 8);
const markerMats = new Map<string, THREE.MeshBasicMaterial>();
function addHitMarker(p: { x: number; y: number; z: number }, outcome: string): void {
  let mat = markerMats.get(outcome);
  if (!mat) markerMats.set(outcome, (mat = new THREE.MeshBasicMaterial({ color: HIT_COLORS[outcome] ?? 0xffffff })));
  const m = new THREE.Mesh(markerGeo, mat);
  m.position.set(p.x, p.y, p.z);
  traceGroup.add(m);
}

// Odłamki: z wolnej powierzchni wejścia lecą ku strzelcowi, z wyjścia za ścianę.
function spawnDebris(e: { hit: { point: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; thickness: number; materialId: string; entryInterface?: boolean; exitInterface?: boolean }; result: { outcome: string; energyDeposited: number }; dir: { x: number; y: number; z: number } }): void {
  const m = materials.get(e.hit.materialId);
  if (!m) return;
  const spec = debrisSpec(m.fracture);
  const color = colorOf(materialIndex(e.hit.materialId));
  const E = e.result.energyDeposited;
  if (!e.hit.entryInterface)
    debris.burst(new THREE.Vector3(e.hit.point.x, e.hit.point.y, e.hit.point.z), new THREE.Vector3(e.hit.normal.x, e.hit.normal.y, e.hit.normal.z), spec, color, E);
  if (e.result.outcome === "penetrate" && !e.hit.exitInterface) {
    const t = e.hit.thickness;
    debris.burst(
      new THREE.Vector3(e.hit.point.x + e.dir.x * t, e.hit.point.y + e.dir.y * t, e.hit.point.z + e.dir.z * t),
      new THREE.Vector3(e.dir.x, e.dir.y, e.dir.z), spec, color, E,
    );
  }
}

// --- pociski w locie: 0 = prawdziwa prędkość (wylotowa broni, po przebiciu resztkowa), inne = stała prędkość do oglądania lotu (devtools) ---
const VIS_SPEEDS = [0, 600, 120, 25];
const visLabel = (v: number) => (v === 0 ? "prawdziwa" : `${v} m/s${v === 25 ? " (slow-mo)" : ""}`);
let visIdx = 0;
const inWorld = (p: THREE.Vector3) => {
  if (valley.valley) return p.x > -500 && p.z > -500 && p.x < 1500 && p.z < 1300 && p.y > -50 && p.y < 900;
  const m = 2;
  return p.x > -m && p.y > -m && p.z > -m && p.x < field.nx * field.cell + m && p.y < field.ny * field.cell + m && p.z < field.nz * field.cell + m;
};
const solidAt = (p: THREE.Vector3) => valley.valley ? valley.solidAt(p) : field.sample(p.x, p.y, p.z) >= ISO;
const projectiles = new ProjectileSystem(scene, inWorld, solidAt);
const debris = new DebrisSystem(scene, solidAt);
// Oderwane fragmenty: po uspokojeniu zasypiają jako ciała (bez wtapiania w pole); udar kruszy teren, więc chunki wokół trzeba przemeshować.
const fragments = new FragmentSystem(scene, terrainMaterial, () => field, (b) => chunks.markBounds(b));
// Siatki ciał w workerach chunków (B7): dodanie kawałka nie liczy siatki na wątku głównym, ciało rusza od razu, siatka dochodzi w 1–3 klatki.
const remoteMesh: NonNullable<typeof fragments.meshRemote> = (f, cx, cy, cz) => chunks.meshRemote(f, cx, cy, cz) ?? Promise.resolve(meshChunk(f, cx, cy, cz));
fragments.meshRemote = remoteMesh;
// Analiza przekrojów po udarze w osobnym workerze (`render/scanworker.ts`): migawka pola ciała, wynik identyczny z analizą w plastrach (tests/scanjob.test.ts).
const scanWorker = ScanWorker.create();
if (scanWorker) fragments.scanRemote = (req) => scanWorker.scan(req);
fragments.viewer = camera.position; // limit ciał: najpierw znikają drobne uśpione kawałki daleko od gracza
fragments.onReplay = postReplay; // ekstremum ciała: zrzut klatki do logs/ (tools/replay.ts)
// Raport oderwania dużej bryły (logs/*-detach.json, `npx tsx tools/detach-report.ts <plik>`): przed wycięciem bryły ≥ 1 t ze świata zapisujemy
// wycinek pola (bryła + margines, od dołu do gruntu pod nią) w stanie sprzed wycięcia, jej węzły i powód (droga odrywania i wynik analizy).
// Kopia wycinka jest synchroniczna (pole zaraz się zmieni), pakowanie w tle. Do 6 raportów na sesję (`postDetach`).
const DETACH_REPORT_KG = 1000;
setDetachProbe((f, idxs, b, why) => {
  if (f !== field || idxs.length < 2000 || !wantsDetachReport()) return;
  const vol = f.cell ** 3;
  let kg = 0;
  for (const n of idxs) kg += (matByIdx(f.material[n]!)?.densityKgM3 ?? 2000) * vol;
  if (kg < DETACH_REPORT_KG) return;
  const summary = `${kg.toFixed(0)} kg: ${why}`;
  const ov = overloadSlice ? activeOverload : null;
  const rep = detachReport(f, idxs, b, why, kg, ov ? { analysis: overloadAnalysis(ov, b), include: ov.job.b } : undefined);
  if (!rep) { note(`raport oderwania pominięty (wycinek ponad 24 mln węzłów): ${summary}`); return; }
  postDetach(summary, rep);
});
fragments.stepBudgetMs = 6;
// Fizyka brył domyślnie w Web Workerze (docs/PHYSICS-WORKER.md); devtools „Fizyka brył” przełącza na wątek główny (zapamiętane, przeładowanie strony).
const PHYS_MODE_KEY = "ballistic.physicsThread";
const physInMain = (() => { try { return localStorage.getItem(PHYS_MODE_KEY) === "main"; } catch { return false; } })();
if (!physInMain) {
  physClient = PhysicsClient.create();
  if (physClient) {
    physClient.onError = (msg, stack) => guard("fizyka brył (worker)", () => { const e = new Error(msg); if (stack) e.stack = stack; throw e; });
    physClient.init(field, fragments, WORKER_STEP_BUDGET_MS);
    fragments.link = physClient;
    fragments.smoothing = true; // rysowanie między dwiema ostatnimi pozami z workera (devtools „Fizyka brył”)
    fragments.onUnsupported = (what) => note(`fizyka w workerze: jeszcze bez obsługi: ${what}`);
    note("fizyka brył w workerze (ciała, trafienia, wybuchy w ciałach, zawiasy, liny, belki; diagnostyka z workera)");
    physClient.onSlowApply = (ms, tm) => note(`fizyka w workerze: przyjęcie wyniku kroku ${ms.toFixed(0)} ms: ${Object.entries(tm).map(([k, r]) => `${k} ${r.n}× ${r.ms.toFixed(1)} ms${r.maxPoints ? ` (do ${r.maxPoints} węzłów)` : ""}`).join(", ")}`);
  }
}
setPerfExtra(() => ({ physics: fragments.takePhysStats(), renderScale: ui.settings.resolutionScale })); // przy wielu ciałach w ruchu fizyka zwalnia zamiast zamrażać klatkę (HUD: „spowolnienie”)
fragments.onSlowAdd = (m) => note(`addFromBlast: ${m}`);
fragments.glassMaterial = glassMaterial;
projectiles.bodyGroup = (id) => fragments.groupOf(id);
fragments.onReleaseAttached = (o) => projectiles.release(o);
const explosions = new ExplosionSystem(scene);
const dust = new DustSystem(scene, solidAt);
// Dźwięk (Web Audio, synteza; kontekst po pierwszym geście) i efekty strzału/trafienia (błysk, smugi, ślady, łuski, iskry, wstrząs).
const audio = new AudioEngine();
const fx = new FxSystem(scene, solidAt);
fx.onCasingBounce = (at, speed, plastic) => audio.casing(at, speed, plastic);
addEventListener("pointerdown", () => audio.unlock(), { capture: true });
/** Oderwane bryły widziane przez postaci (gracz, zombie) i popęd oddany bryle. */
const bodySolids = new BodySolids(), landings = new Landings();
const kickBody = (id: number, at: Vec3, d: Vec3, j: number): void => fragments.kick(id, new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(d.x, d.y, d.z), j);
/** Rekordy trybów gry w pamięci przeglądarki (bez niej tylko na tę sesję). */
const RECORDS_KEY = "ballistic-fps.records.v1";
const readStore = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const writeStore = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* tryb prywatny */ } };
// Lochy: zombie, światła, fale (render/dungeonmode.ts); aktywne tylko w scenie „Lochy”.
{
  let fw: FieldWorld | null = null;
  dungeon = new DungeonMode({
    scene, camera, renderer, sun,
    playerFeet: () => player.feet.y,
    playerMotion: () => ({ speedMs: Math.hypot(player.vel.x, player.vel.z), crouched: player.crouched, prone: player.prone, grounded: player.mode === "walk" && player.grounded }),
    playerAt: () => ({ x: player.feet.x, z: player.feet.z, yaw }),
    raycastField: (o, d, m) => { if (!fw || fw.field !== field) fw = new FieldWorld(field); return fw.raycast(o, d, m); },
    decal: (at, n, r, c) => fx.decal(at, n, r, c, "blood"),
    post: upscaler.post,
    shake: (a) => fx.shake(a),
    audio,
    note,
    chunkParts: () => chunks.parts,
    bodies: bodySolids,
    kick: kickBody,
    newRun: (seed) => deferLoad(mapFile.base, () => newGenerated(seed)),
    mapId: () => mapFile.base,
    botShot: (s) => botShot(s),
    botGrenade: (at, v, owner) => { grenades.spawn(at, v, { x: 4, y: 0, z: 3 }, grenades.fuze(), owner); audio.grenade("spoon", at); },
    grenades: () => grenades.live.flatMap((l) => (l.stone ? [] : [{ p: l.g.p, ageS: l.ageS }])),
    placePlayer: (at) => {
      camera.position.set(at.x, at.y + WALK_CFG.eyeM, at.z);
      // Twarzą w najdłuższy wolny kierunek, nie w ścianę.
      let best = -1;
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, h = new FieldWorld(field).raycast(camera.position, { x: -Math.sin(a), y: 0, z: -Math.cos(a) }, 30), d = h ? h.distance : 30; if (d > best) { best = d; yaw = a; } }
      pitch = 0; player.stand(); fillMagazines(); reloadLeft = 0; firing = false; checkWeapon();
    },
    choose: (o) => { firing = false; ui.choice.show(o); },
    weaponModel: (id) => viewmodel.displayModel(id),
    openLid: (l) => {
      const n = (v: number) => Math.round(v / field.cell), b = { i0: n(l.x0), j0: n(l.y0), k0: n(l.z0), i1: n(l.x1), j1: n(l.y1), k1: n(l.z1) };
      field.clearBox(b.i0, b.j0, b.k0, b.i1, b.j1, b.k1);
      chunks.markBounds(b);
      shadowDirty = true;
    },
    toast: (text) => ui.hud.toast(text),
    assisted: () => !ui.settings.limitedAmmo || noReload || player.mode === "fly",
    record: (res) => {
      const all = parseRecords(readStore(RECORDS_KEY)), key = recordKey(res), best = all[key] ?? null, isNew = better(res, all[key]);
      if (isNew) writeStore(RECORDS_KEY, JSON.stringify({ ...all, [key]: res }));
      return { best, isNew };
    },
  });
}
// Broń w kadrze (modele GLB z public/models/weapons/, zastępcze z brył) i celowanie PPM.
const viewmodel = new ViewModel(renderer);
viewmodel.onNote = (m) => note(m);
viewmodel.sunlit = () => {
  const d = sun.position.clone().sub(sun.target.position).normalize();
  return !new FieldWorld(field).raycast(camera.position, d, 25);
};
(window as unknown as Record<string, unknown>).__viewmodel = viewmodel; // strojenie położenia modeli w konsoli
/** Pole widzenia z ustawień (bez przybliżenia celowania) i obrót kamery z myszy w tej klatce (bezwładność broni). */
let baseFov = 75;
let lookYaw = 0, lookPitch = 0;
const lastCamPos = new THREE.Vector3();
addEventListener("keydown", () => audio.unlock(), { capture: true });
// Przy limicie wszystkich ciał drobny uśpiony kawałek daleko od gracza rozsypuje się w pył (ciała w ruchu nie znikają).
fragments.onDissolve = (at, mass, mi) => {
  const m = matByIdx(mi);
  note(`limit ciał: kawałek ${mass.toFixed(1)} kg (${m?.id ?? "?"}) rozsypany w pył w (${at.x.toFixed(1)}, ${at.y.toFixed(1)}, ${at.z.toFixed(1)})`);
  const volume = mass / (m?.densityKgM3 ?? 2000);
  const cloud = dustCloud(volume * Math.max(0.3, powderFraction(m?.fracture)));
  if (cloud.puffs <= 0) return;
  const col = colorOf(mi);
  dust.dust(new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(0, 1, 0), Math.min(5, cloud.puffs), cloud.radius, [0.5 * col[0] + 0.32, 0.5 * col[1] + 0.32, 0.5 * col[2] + 0.32]);
};
fragments.materials = materials; // udary: zderzenia ciał z dużą prędkością niszczą (patrz FragmentSystem.resolveImpact)
const debug = new DebugOverlay({
  renderer, scene, camera, terrainMaterial,
  getField: () => field,
  materials,
  stats: () => debugStats(),
  bodies: () => fragments.debugInfo(),
  beams: () => beams.info().map((b, i) => ({ pos: new THREE.Vector3(BEAMS[i]!.centerX, BEAMS[i]!.topY + 0.02, BEAMS[i]!.centerZ), load: b.load, ratio: b.ratio, name: b.name, broken: b.broken })),
  raycast: (o, d) => {
    const h = world.raycast({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, 80);
    return h ? { point: new THREE.Vector3(h.point.x, h.point.y, h.point.z), materialId: h.materialId, thickness: h.thickness, body: h.body } : null;
  },
  fire: () => { guard("strzał", () => shoot()); },
  onToggle: (on) => {
    if (on) document.exitPointerLock();
    else lockPointer();
    syncUi();
  },
});

// --- gracz (noclip) ---
camera.position.set(17.1, 1.7, 0.8); // środek dawnej mapy (stoiska GRUZ/SZKŁO/STOS są dalej, za domkiem: idź w prawo)
// Konwencja Three.js: rotation.y = yaw, przód = (-sin yaw, 0, -cos yaw). yaw = π => patrzy w +Z.
let yaw = Math.PI;
let pitch = 0;
const keys = new Set<string>();
/** Ruch gracza wspólny dla wszystkich scen: chodzenie z grawitacją albo lot (F). */
const player = new PlayerMove(camera);
player.solids = bodySolids;
const playerBody = standingBody(80, 1.8), playerBalance = new Balance(playerBody), playerRecoil = new Recoil();
/** Kule ciała gracza: wysokość (m), promień, strefa. Węższe niż promień chodzenia, więc stojąca bryła blokuje, a nie jest popychana. */
// Kucając, kule są niżej w tej samej proporcji co oczy.
const PLAYER_SPHERES = [[1.64, 0.11, "head"], [1.3, 0.18, "thorax"], [0.98, 0.17, "abdomen"], [0.45, 0.12, "limbs"], [0.2, 0.12, "limbs"]] as const;
/** Gruz i belki uderzają w gracza, a gracz kopie drobny gruz: ten sam styk co dla zombie. */
function strikePlayer(dt: number): void {
  if (player.mode === "fly" || editor.active) return;
  playerBalance.step(dt);
  playerRecoil.step(dt);
  playerRecoil.x = playerRecoil.z = 0; // poziomy ruch po uderzeniu jest już w prędkości gracza (`player.push`)
  const f = player.feet;
  for (const q of strikeActor(bodySolids, PLAYER_SPHERES.map(([h, r, region]) => ({ p: { x: f.x, y: f.y + h * (1 - player.lowered / WALK_CFG.eyeM), z: f.z }, r, region, side: 0 })), f.y, playerBody, player.vel, playerRecoil, dt, kickBody)) {
    if (q.massKg < 0.2) continue;
    const bal = playerBalance.hit(q.impulse * Math.hypot(q.dir.x, q.dir.z), q.heightM);
    if (q.energyJ > 5) fx.shake(Math.min(0.6, 0.05 + q.energyJ / 400) + (bal === "fall" ? 0.3 : 0));
    dungeon?.strikePlayer(bluntLethality(q.region, q.energyJ), q.at);
  }
  player.push(playerRecoil.x, playerRecoil.z);
}
let locked = false;
// Chrome odrzuca ponowne przejęcie kursora tuż po jego opuszczeniu (wyjątek w obietnicy): to nie błąd gry.
function lockPointer(): void {
  try { (renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => undefined); } catch { /* za wcześnie po wyjściu z blokady */ }
}
/** Wczytywanie mapy: zasłona do czasu, aż wszystkie siatki są gotowe, potem gra czeka na ruch gracza (`ui/loading.ts`). */
const loadGate = new LoadGate();
/** Etap budowy doliny w tle (napis na ekranie wczytywania); null = gotowa albo inna mapa. */
let valleyLoading: string | null = null;
// Interfejs gracza (src/ui): HUD, szybki wybór broni w grupach, menu pauzy (Esc) z wyborem poziomu i ustawieniami.
const ui = new GameUi({
  weapons: WEAPONS,
  ammo: AMMO,
  scenes: BASE_LIST.filter((b) => b.id !== "levels").map((b) => ({ id: b.id, name: b.name })),
  levels: LEVELS.map((l) => ({ id: l.id, title: l.title, what: l.what, scenes: l.scenes.map((s) => ({ id: s.id, title: s.title })) })),
  current: () => ({ sceneId: mapFile.base, levelId: mapFile.base === "levels" ? activeLevel.levelId : undefined, levelSceneId: activeLevel.sceneId }),
  resume: () => lockPointer(),
  selectScene: (id) => { deferLoad(id as BaseId, () => switchScene(id as BaseId)); lockPointer(); },
  mapSeed: () => mapFile.gen ?? null,
  newMap: (seed) => { deferLoad(mapFile.base, () => newGenerated(seed)); lockPointer(); },
  selectLevel: (levelId, sceneId) => {
    guard("menu: poziom", () => levelPanel?.select(levelId, sceneId));
    ui.hud.toast(`${LEVELS.find((l) => l.id === levelId)?.title ?? levelId}  ·  Enter: start  ·  Backspace: restart  ·  L: panel poziomu`, 5);
    lockPointer();
  },
  openLevelPanel: () => levelPanel?.setOpen(true),
  applySettings: (s) => {
    baseFov = s.fov;
    camera.fov = s.fov;
    camera.updateProjectionMatrix();
    // FSR 1 powiększa najwyżej 2× na bok; przy niższej skali płótno jest mniejsze, a resztę dociąga kompozytor przeglądarki (3420×1970 przy
    // skali 0,35: ok. 4 ms GPU mniej). Napisy i HUD to DOM, więc zostają ostre.
    const out = Math.min(1, 2 * s.resolutionScale);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * out);
    upscaler.scale = s.resolutionScale / out;
    upscaler.aa = s.antialias;
    upscaler.postOn = s.effects;
    audio.setVolume(s.volume);
    if (dungeon?.active && (dungeon.mode !== s.gameMode || dungeon.difficulty !== s.difficulty)) loadGate.hold(); // nowa gra na tej samej mapie
    if (dungeon) { dungeon.zombiesOn = s.zombies; dungeon.showStatus = s.showStatus; dungeon.difficulty = s.difficulty; dungeon.mode = s.gameMode; }
  },
}, loadGate);
/** Menu pauzy widać, gdy kursor jest wolny, a nie używa go żaden panel narzędzi. */
function syncUi(): void { ui.syncMenu(locked, uiFree()); }
document.addEventListener("pointerlockchange", () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (locked) firing = false;
  syncUi();
});
// Tryb debugowania: kursor odblokowany; rozglądanie się przy wciśniętym prawym przycisku myszy.
let rmb = false;
/** Kursor odblokowany: devtools, edytor albo panel poziomów (L). */
let levelPanel: LevelPanel | null = null;
function uiFree(): boolean { return debug.enabled || editor.active || !!levelPanel?.open; }
addEventListener("mousedown", (e) => {
  if (e.button === 2) rmb = true;
});
addEventListener("mouseup", (e) => {
  if (e.button === 2) rmb = false;
});
addEventListener("contextmenu", (e) => {
  if (uiFree()) e.preventDefault();
});
document.addEventListener("mousemove", (e) => {
  if (!locked && !(uiFree() && rmb)) return;
  // Przy celowaniu (węższe pole widzenia) czułość maleje proporcjonalnie, żeby celownik przesuwał się po obrazie tak samo.
  const zoomK = Math.tan((camera.fov * Math.PI) / 360) / Math.tan((baseFov * Math.PI) / 360);
  const k = BASE_SENSITIVITY_RAD_PER_PX * ui.settings.sensitivity * zoomK;
  const p0 = pitch;
  yaw -= e.movementX * k;
  pitch = Math.max(-1.55, Math.min(1.55, pitch - e.movementY * k * (ui.settings.invertY ? -1 : 1)));
  lookYaw -= e.movementX * k;
  lookPitch += pitch - p0;
});
addEventListener("keydown", (e) => {
  if (isTyping(e)) return; // pola formularza edytora
  keys.add(e.code);
  if (e.code === "Tab") { e.preventDefault(); if (mapFile.base === "valley") ui.hud.toast("Edytor nie działa w dolinie"); else guard("edytor: Tab", toggleEditor); return; }
  if (valley.ready && !e.repeat && !e.ctrlKey && !e.metaKey && (locked || debug.enabled)) { let took = false; guard("dolina: klawisz", () => { took = valley.key(e.code); }); if (took) return; }
  let used = false;
  guard("edytor: klawisz", () => { used = editor.handleKey(e); });
  if (used) return;
  if (e.code === "F3" || e.code === "Backquote") {
    e.preventDefault();
    debug.toggle();
  }
  if (e.code === "Escape" && ui.menu.open) { lockPointer(); return; }
  if (e.code === "KeyL") { e.preventDefault(); levelPanel?.toggle(); return; }
  if (mapFile.base === "levels" && !e.repeat) {
    if (e.code === "Enter") { guard("poziom: start", startLevel); return; }
    if (e.code === "Backspace") { e.preventDefault(); guard("poziom: restart", restartLevel); return; }
  }
  if (e.code === "KeyF" && !e.repeat) note(`ruch: ${player.toggle() === "walk" ? "chodzenie" : "lot"}`);
  if (e.code === "KeyC" && !e.repeat && !editor.active) { downAt.set("KeyC", performance.now()); player.toggleCrouch(); }
  if ((e.code === "KeyQ" || e.code === "KeyE") && !e.repeat && locked && !e.ctrlKey && !e.metaKey) downAt.set(e.code, performance.now()); // akcja przy puszczeniu (`tapKey`), przytrzymanie = wychylenie
  if (e.code === "KeyR" && !viewmodel.throwing.active) startReload();
  if (e.code === "KeyG" && !e.repeat && locked) startThrow();
  if (e.code === "KeyV" && !e.repeat && locked && !e.ctrlKey && !e.metaKey) guard("atak z bliska", meleeAttack);
  if (e.code === "KeyX" && !e.repeat && locked && !e.ctrlKey && !e.metaKey) guard("rzut kamieniem", throwStone);
  if (e.code === "KeyH" && !e.repeat) toggleGrenadeArc();
  if (e.code === "KeyM" && !e.repeat) ui.toggleSetting("minimap", "minimapa włączona (M)", "minimapa ukryta (M)");
  if (e.code === "KeyZ" && !e.repeat && !e.ctrlKey && !e.metaKey && dungeon?.active) ui.toggleSetting("zombies", "ZOMBIE WŁĄCZONE (Z)", "ZOMBIE WYŁĄCZONE (Z)");
  if (e.code === "KeyB" && !e.repeat) toggleNoReload();
  if (e.code === "KeyJ") guard("inspekcja bryły (J)", inspectCrosshair); // diagnostyka „lewitujących” brył: zostaje też jako skrót
  const m = /^Digit([1-9])$/.exec(e.code);
  if (m && !e.repeat) selectAmmo(ui.pressSlot(Number(m[1]), ammoIdx));
});
addEventListener("wheel", (e) => {
  if (!locked || e.deltaY === 0) return;
  selectAmmo(ui.wheel(e.deltaY > 0 ? 1 : -1, ammoIdx));
}, { passive: true });
/** Zmiana amunicji (grupa 1–9 albo kółko); zmiana broni przerywa przeładowanie. */
function selectAmmo(i: number | null): void {
  if (i === null || i === ammoIdx) return;
  if (AMMO[i]!.caliber !== AMMO[ammoIdx]!.caliber) { reloadLeft = 0; audio.cancelReload(); viewmodel.anim.cancelReload(); }
  ammoIdx = i;
}
/** Q i E: krótko = apteczka / użyj, przytrzymane = wychylenie w lewo / w prawo; C przytrzymane = połóż się. Chwile wciśnięcia (ms). */
const downAt = new Map<string, number>(), HOLD_MS = 200, PRONE_HOLD_MS = 350;
const held = (code: string, ms: number): boolean => keys.has(code) && performance.now() - (downAt.get(code) ?? Infinity) > ms;
function stanceKeys(): void {
  player.lean = locked && !editor.active ? (held("KeyE", HOLD_MS) ? 1 : 0) - (held("KeyQ", HOLD_MS) ? 1 : 0) : 0;
  if (held("KeyC", PRONE_HOLD_MS)) { downAt.delete("KeyC"); if (!editor.active) player.goProne(); }
}
function tapKey(code: string): void {
  const t = downAt.get(code);
  downAt.delete(code);
  if (t === undefined || performance.now() - t > HOLD_MS || !locked) return;
  if (code === "KeyQ" && dungeon?.useMedkit() && reloadLeft > 0) { reloadLeft = 0; audio.cancelReload(); viewmodel.anim.cancelReload(); }
  if (code !== "KeyE") return;
  if (valley.crew || valley.nearGun) { valley.crew = !valley.crew; firing = false; player.setGround(valley.walk); return; }
  if (nearChest) { const c = nearChest; nearChest = null; guard("skrzynia", () => dungeon?.openChest(c)); return; }
  if (nearExit) { const lock = dungeon?.exitLock(nearExit.kind); if (lock) ui.hud.toast(lock); else useExit(nearExit); }
}
addEventListener("keyup", (e) => { keys.delete(e.code); if (downAt.has(e.code)) tapKey(e.code); });
addEventListener("blur", () => keys.clear());
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

function forward(): THREE.Vector3 {
  return new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
}

// --- strzelanie ---
let ammoIdx = 2;
let firing = false;
/** Konsola i e2e: granat trzymany bez klawisza G. */
let holdThrow = false;
let cooldown = 0;
// Magazynki i przeładowanie (R): każda broń ma własny magazynek (`weapons.json`); zapas bez limitu, a w trybie walki z ekwipunku (`bag`).
/** Skończone zapasy gracza albo null (inne sceny, wyłączone w ustawieniach, tryb B). */
const bag = (): Inventory | null => (dungeon?.active && ui.settings.limitedAmmo && !noReload ? dungeon.bag : null);
/** Wartość po ulepszeniach gracza (tylko w trybie gry). */
const perk = (stat: Stat, v: number): number => (dungeon?.active ? dungeon.bag.perks.value(stat, v) : v);
/** W trybie gry strzela się tylko ze znalezionej broni; inna w dłoni (start gry, zmiana ustawień) wraca do pistoletu. */
const hasWeapon = (id: string): boolean => bag()?.weapons.has(id) ?? true;
ui.loadout.usable = hasWeapon;
function checkWeapon(): void { if (!hasWeapon(currentWeapon().id)) selectAmmo(AMMO.findIndex((a) => WEAPONS.some((w) => w.caliber === a.caliber && hasWeapon(w.id)))); }
const fillMagazines = (): void => { for (const w of WEAPONS) magazines.set(w.id, w.magazine); };
const magazines = new Map<string, number>(WEAPONS.map((w) => [w.id, w.magazine]));
let reloadLeft = 0;
let recoilOffset = 0; // uniesienie lufy od odrzutu, które jeszcze wraca (rad)
let recoilPending = 0; // kopnięcie jeszcze nie wniesione w kamerę (narasta płynnie w RECOIL_RISE_S)
const currentWeapon = () => WEAPONS.find((x) => x.caliber === AMMO[ammoIdx]!.caliber)!;
function startReload(): void {
  if (noReload) return;
  const w = currentWeapon();
  if (reloadLeft > 0 || (magazines.get(w.id) ?? 0) >= w.magazine || bag()?.reserve(w.caliber) === 0 || (dungeon?.active && dungeon.bag.healLeft > 0)) return;
  dungeon?.noise(camera.position, SENSES_CFG.noiseM.reload);
  const s = perk("reload", w.reloadS);
  reloadLeft = s;
  audio.reload(s, w.id === "shotgun", w.id === "pistol");
  viewmodel.anim.startReload(s, w.id === "shotgun");
  note(`przeładowanie ${w.name} (${s.toFixed(2)} s)`);
}
/** Spust: magazynek, odrzut (pęd pocisku i gazów / masa broni → uniesienie lufy), puste → przeładowanie. */
/** Tryb debugowania „bez przeładowania” (B): magazynek się nie opróżnia; odrzut i szybkostrzelność bez zmian. */
let noReload = false;
function toggleNoReload(): void {
  noReload = !noReload;
  if (noReload) { reloadLeft = 0; fillMagazines(); }
  note(`tryb bez przeładowania: ${noReload ? "włączony" : "wyłączony"}`);
  ui.hud.toast(`Bez przeładowania: ${noReload ? "WŁĄCZONE" : "wyłączone"}  ·  B`, 2);
}
function pullTrigger(): void {
  const w = currentWeapon();
  if (reloadLeft > 0 || viewmodel.anim.switching || viewmodel.anim.jabbing || viewmodel.throwing.active || (dungeon?.active && (dungeon.bag.healLeft > 0 || !dungeon.health.alive))) return; // w trakcie zmiany broni nie da się strzelić
  const left = magazines.get(w.id) ?? 0;
  if (left <= 0) { audio.dryFire(); startReload(); return; }
  if (!noReload) magazines.set(w.id, left - 1);
  cooldown = 60 / w.rpm;
  guard("strzał", () => shoot());
  dungeon?.noise(camera.position, SENSES_CFG.noiseM.shot[w.caliber] ?? 40, true);
  const kick = perk("recoil", muzzleRise(AMMO[ammoIdx]!, w)) * (player.prone ? WALK_CFG.recoilProne : player.crouched ? WALK_CFG.recoilCrouch : 1);
  recoilPending += kick;
  viewmodel.anim.fire(recoilVelocity(AMMO[ammoIdx]!, w), kick, magazines.get(w.id) === 0 && !noReload, viewmodel.action);
  if (magazines.get(w.id) === 0) startReload();
}
function updateRecoil(dt: number): void {
  if (reloadLeft > 0) {
    reloadLeft -= dt;
    if (reloadLeft <= 0) { reloadLeft = 0; const w = currentWeapon(), have = magazines.get(w.id) ?? 0, b = bag(); magazines.set(w.id, b ? have + b.take(w.caliber, w.magazine - have) : w.magazine); }
  }
  if (recoilPending > 1e-6) {
    const up = recoilPending * (1 - Math.exp(-dt / RECOIL_RISE_S));
    pitch = Math.min(1.55, pitch + up);
    recoilOffset += up;
    recoilPending -= up;
  }
  if (recoilOffset > 1e-5) {
    const d = recoilOffset * (1 - Math.exp(-dt / RECOIL_RECOVERY_S));
    pitch -= d * RECOIL_RETURN_FRACTION;
    recoilOffset -= d;
  }
}
let lastShot = "—";
let lastImpacts: E2EImpact[] = [];
let shots = 0;
let lastRebuild = { chunks: 0, ms: 0 };
let lastSim = 0;
// Koszt solvera ciał (średnia ruchoma i najgorsza klatka z ostatnich ~2 s): do oceny na stoisku STOS.
let solverMs = 0;
let solverWorst = 0;

addEventListener("mousedown", (e) => {
  if (locked && e.button === 0) { if (viewmodel.throwing.active) releaseSpoon(); else firing = true; }
});
addEventListener("mouseup", (e) => {
  if (e.button === 0) firing = false;
});

/** `fixture`: strzał z ustalonego punktu i kierunku (e2e, poziomy testowe), a nie z lufy broni w kadrze. */
function shoot(fixture = false): void {
  const ammo = AMMO[ammoIdx]!;
  note(`strzał ${ammo.name} z (${camera.position.x.toFixed(2)}, ${camera.position.y.toFixed(2)}, ${camera.position.z.toFixed(2)}) yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)}`);
  const weapon = WEAPONS.find((w) => w.caliber === ammo.caliber)!;
  const dir = forward();
  camera.updateMatrixWorld();
  const eye = { x: camera.position.x, y: camera.position.y, z: camera.position.z }, mz = viewmodel.socketWorld("muzzle", camera);
  const from = fixture ? { pos: eye, dir } : muzzleShot(eye, { x: dir.x, y: dir.y, z: dir.z }, { x: mz.x, y: mz.y, z: mz.z }, (o, d, m) => world.raycast(o, d, m));
  guard("strzał: dźwięk i błysk", () => shotFx(ammo, weapon, dir));
  dir.set(from.dir.x, from.dir.y, from.dir.z);
  // Rozrzut stożkowy z spreadMoa.
  const spread = weapon.spreadMoa * MOA;
  const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, dir).normalize();
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.random()) * spread;
  dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

  // Śrut: każda kulka leci własnym torem w stożku wzoru (core/pellets.ts) i ma własną penetrację; reszta amunicji to jedna kulka.
  const dirs = ammo.pellets && ammo.patternDiameterPerMeter
    ? pelletDirections({ x: dir.x, y: dir.y, z: dir.z }, ammo.pellets, patternHalfAngle(ammo.patternDiameterPerMeter), createRng((Math.random() * 2 ** 32) >>> 0))
    : [{ x: dir.x, y: dir.y, z: dir.z }];
  const impacts: E2EImpact[] = [];
  const summaries: string[] = [];
  let simMs = 0;
  for (const [pi, d] of dirs.entries()) {
    const t0 = performance.now();
    const bullet = createBullet(
      ammo,
      { ...from.pos },
      d,
      ammo.muzzleVelocityMs * weapon.velocityFactor,
    );
    let trace = simulateShot(world, ammo, bullet, {
      rng: createRng((Math.random() * 2 ** 32) >>> 0),
      materials,
      maxTime: valley.valley ? 3 : 0.5,
      maxEvents: 24, // ściany warstwowe dają kilkanaście trafień na strzał
    });
    simMs += performance.now() - t0;
    // Pocisk z głowicą detonuje przy pierwszym trafieniu: tor kończy się tam (bez przebijania i rykoszetu kinetycznego).
    if (ammo.warhead) trace = truncateAtFirstImpact(trace);

    // Zniszczenia dzieją się w chwili, gdy pocisk dociera do danego trafienia (patrz pętla).
    if (pi === 0) drawTrace(trace.path);
    projectiles.spawn(trace, ammo, VIS_SPEEDS[visIdx]!, ammo.muzzleVelocityMs * weapon.velocityFactor);
    impacts.push(...trace.events.flatMap((e) => (e.kind === "impact" ? [{ materialId: e.hit.materialId, thicknessM: e.hit.thickness, outcome: e.result.outcome, energyBeforeJ: e.result.energyBefore, energyAfterJ: e.result.energyAfter, tunnelDepthM: e.result.tunnelDepth, point: { x: e.hit.point.x, y: e.hit.point.y, z: e.hit.point.z } }] : [])));
    if (pi === 0) {
      summaries.push(trace.events
        .flatMap((e) =>
          e.kind === "impact"
            ? [`${e.hit.materialId} ${(e.hit.thickness * 100).toFixed(0)}cm → ${e.result.outcome} (${e.result.energyAfter.toFixed(0)} J po)`]
            : [],
        )
        .join(" | ") || "chybiony");
    }
  }
  lastSim = simMs;
  shots++;
  lastImpacts = impacts;
  lastShot = dirs.length > 1 ? `${dirs.length} kulek; pierwsza: ${summaries[0]}` : summaries[0]!;
}

/** Strzał przeciwnika w deathmatchu: ten sam pocisk i ta sama penetracja co u gracza, z rozrzutem broni; dźwięk i błysk w miejscu strzału. */
function botShot(s: BotShot): void {
  const ammo = AMMO.find((a) => a.id === s.ammo)!, w = WEAPONS.find((q) => q.id === s.weapon)!, d = new THREE.Vector3(s.dir.x, s.dir.y, s.dir.z), v = ammo.muzzleVelocityMs * w.velocityFactor;
  guard("przeciwnik: dźwięk i błysk", () => {
    audio.gunshot(ammo, w.velocityFactor, s.muzzle);
    fx.muzzleFlash(new THREE.Vector3(s.muzzle.x, s.muzzle.y, s.muzzle.z), d, 0.6 + 0.6 * gunshotGain(muzzleEnergyJ(ammo, w.velocityFactor)));
  });
  const rng = createRng((Math.random() * 2 ** 32) >>> 0), half = ammo.pellets && ammo.patternDiameterPerMeter ? patternHalfAngle(ammo.patternDiameterPerMeter) : w.spreadMoa * MOA;
  for (const q of pelletDirections(s.dir, ammo.pellets ?? 1, half, rng)) {
    const trace = byShooter(s.owner, () => simulateShot(world, ammo, createBullet(ammo, { ...s.from }, q, v), { rng: createRng((rng() * 2 ** 32) >>> 0), materials, maxTime: 0.5, maxEvents: 24 }));
    projectiles.spawn(trace, ammo, VIS_SPEEDS[visIdx]!, v, s.owner);
  }
}

/** Wystrzał: dźwięk, błysk wylotowy przy lufie (prawy dolny róg kadru) i łuska z okna wyrzutowego. */
function shotFx(ammo: Ammo, weapon: (typeof WEAPONS)[number], dir: THREE.Vector3): void {
  audio.gunshot(ammo, weapon.velocityFactor);
  const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, dir).normalize();
  camera.updateMatrixWorld();
  const muzzle = viewmodel.socketWorld("muzzle", camera);
  const scale = ammo.warhead ? 2.2 : 0.6 + 0.6 * gunshotGain(muzzleEnergyJ(ammo, weapon.velocityFactor)) * ((ammo.pellets ?? 0) > 1 ? 1.3 : 1);
  fx.muzzleFlash(muzzle, dir, scale);
  // Strzelba wyrzuca łuskę dopiero przy ruchu czółenka w tył (`onPump`).
  if (!ammo.warhead && viewmodel.action !== "pump") fx.ejectCasing(viewmodel.socketWorld("port", camera), right, up, dir, false);
}
viewmodel.anim.onPump = (kind, eject, sound) => {
  if (sound) audio.pump(kind === "back" ? "pumpBack" : "pumpFwd");
  if (!eject) return;
  const dir = forward(), right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  fx.ejectCasing(viewmodel.socketWorld("port", camera), right, new THREE.Vector3().crossVectors(right, dir).normalize(), dir, true);
};

/**
 * Dźwięk i ślady trafienia: barwa wg materiału, iskry przy rykoszecie od twardego materiału i przy trafieniu w stal,
 * ślad po kuli na nieruchomej powierzchni wejścia i (po przebiciu) wyjścia. Głowice mają własny wybuch, więc pomijamy je tutaj.
 */
function impactFx(e: Parameters<typeof applyImpact>[1], ammo: Ammo): void {
  if (ammo.warhead) return;
  // Odłamki głowicy i strumień kumulacyjny: setki trafień naraz, słychać je w huku wybuchu (świsty rykoszetów piszczały).
  const silent = ammo.caliber === "frag" || ammo.caliber === "jet";
  const m = materials.get(e.hit.materialId);
  const p = e.hit.point, n = e.hit.normal;
  const at = new THREE.Vector3(p.x, p.y, p.z);
  const normal = new THREE.Vector3(n.x, n.y, n.z);
  const outcome = e.result.outcome;
  if (!e.hit.entryInterface && !silent) audio.impact(p, m, e.result.energyDeposited, outcome);
  const hard = !!m && (m.fracture === "ductile" ? m.densityKgM3 > 3000 || m.id.startsWith("sheet_steel") : m.fracture === "crumble" && m.densityKgM3 >= 1800);
  const va = e.result.velAfter;
  const vAfter = Math.hypot(va.x, va.y, va.z);
  if (outcome === "ricochet") {
    if (!silent) audio.ricochet(p, vAfter);
    if (hard && vAfter > 1) fx.sparks(at, new THREE.Vector3(va.x / vAfter, va.y / vAfter, va.z / vAfter), 10, Math.min(30, 6 + vAfter / 25), 0.35);
  } else if (hard && m!.fracture === "ductile" && !e.hit.entryInterface) {
    fx.sparks(at, normal, 8 + Math.min(12, e.result.energyDeposited / 200), 9, 0.7);
  }
  if (e.hit.body !== undefined || e.hit.chainSeg !== undefined || !m) return;
  const col = colorOf(materialIndex(e.hit.materialId));
  const d = ammo.diameterM;
  // Promień śladu: otwór pocisku i odprysk lica (materiały kruche łuszczą się szerzej niż drewno i metal).
  const k = m.fracture === "crumble" ? 2.4 : m.fracture === "shatter" ? 2.6 : m.fracture === "powder" ? 1.8 : m.fracture === "ductile" ? 1.1 : 1.3;
  const rim: [number, number, number] = m.fracture === "ductile" ? [Math.min(1, col[0] * 1.6 + 0.2), Math.min(1, col[1] * 1.6 + 0.2), Math.min(1, col[2] * 1.6 + 0.2)] : col;
  if (!e.hit.entryInterface) fx.decal(at, normal, Math.max(0.006, d * k * (outcome === "ricochet" ? 0.8 : 1)), rim);
  if (outcome === "penetrate" && !e.hit.exitInterface) {
    const t = e.hit.thickness;
    const exit = new THREE.Vector3(p.x + e.dir.x * t, p.y + e.dir.y * t, p.z + e.dir.z * t);
    fx.decal(exit, new THREE.Vector3(e.dir.x, e.dir.y, e.dir.z), Math.max(0.008, d * k * (m.fracture === "crumble" ? 1.8 : 1.2)), rim);
  }
}

/** Tor kończy się na pierwszym trafieniu (głowica detonuje na styku). */
function truncateAtFirstImpact(trace: ReturnType<typeof simulateShot>): ReturnType<typeof simulateShot> {
  const idx = trace.events.findIndex((e) => e.kind === "impact");
  if (idx < 0) return trace;
  const ev = trace.events[idx]!;
  if (ev.kind !== "impact") return trace;
  const pi = trace.path.indexOf(ev.hit.point);
  return { ...trace, events: trace.events.slice(0, idx + 1), path: pi >= 0 ? trace.path.slice(0, pi + 1) : trace.path };
}

/**
 * Detonacja głowicy w punkcie trafienia. Najpierw strumień kumulacyjny (wąski, bardzo szybki rdzeń leci dalej po osi pocisku
 * przez ten sam model penetracji co zwykły pocisk), potem wybuch: promienie z punktu tuż przed powierzchnią niszczą materiał
 * terenu i ciał, fala nadaje ciałom pęd. Ruch dalszych zniszczeń (odrywanie, przeciążenia) obsługuje ten sam kod co dla pocisków.
 */
/**
 * Przepuszczalność dla fali od `a` do `b` (0..1): teren (jak promienie wybuchu) i ruchome ciała na drodze (to samo koszt kruszenia
 * wg wytrzymałości i grubości). Ciało `self` (do którego liczymy) nie osłania samo siebie.
 */
function blastShield(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, energyJ: number, self?: number): number {
  const t = blastTransmission(field, materials, a, b, energyJ);
  return fragments.count === 0 ? t : bodiesTransmission(bodiesOnly, materials, a, b, energyJ, t, self);
}

// Fala w powietrzu: nadciśnienie dochodzi do szyb z prędkością dźwięku; pęknięcia stosujemy w chwili jej nadejścia.
/** Wspólny limit czasu na skutki zniszczeń w klatce (ms); kolejność etapów w `frame` = ważność. */
const budget = new FrameBudget(8);
const airWaves: Array<{ at: number; run: () => void }> = [];
const AIR_BLAST_RANGE_M = 40;
// Panele ścienne pod falą (`world/airload.ts`): analiza przyrostowa po detonacji, upadek panelu w chwili nadejścia fali.
interface PanelRun { job: AirPanelJob | RemotePanels; t0: number; c: THREE.Vector3; energyJ: number; field: typeof field; ms?: number; frames?: number; start?: number; taken?: number; scheduled?: number; bent?: number }
const panelJobs: PanelRun[] = [];
const PANEL_BUDGET_MS = 4;
const MAX_PANELS_PER_BLAST = 40;
function processAirPanels(): void {
  let local = true; // bez workera fizyki: jedna analiza naraz, w plastrach w tym wątku
  for (const run of [...panelJobs]) {
    if ("remote" in run.job) takePanels(run);
    else if (local) { local = false; budget.run("panele", PANEL_BUDGET_MS, (ms) => takePanels(run, ms)); }
  }
}
function takePanels(run: PanelRun, budgetMs = 0): void {
  if (run.field !== field) { panelJobs.splice(panelJobs.indexOf(run), 1); return; }
  const ts = performance.now();
  if (run.start === undefined) run.start = ts;
  if ("remote" in run.job) run.ms = run.job.ms;
  else { run.job.step(budgetMs); run.ms = (run.ms ?? 0) + performance.now() - ts; }
  run.frames = (run.frames ?? 0) + 1;
  if (run.job.done) {
    panelJobs.splice(panelJobs.indexOf(run), 1);
    note(`fala w powietrzu: analiza paneli${"remote" in run.job ? " (worker)" : ""} ${run.ms.toFixed(0)} ms obliczeń (ocena ${run.job.evalMs.toFixed(0)} ms) w ${run.frames} klatkach (${((performance.now() - run.start) / 1000).toFixed(2)} s; od detonacji ${((performance.now() - run.t0) / 1000).toFixed(2)} s)`);
    if (run.job.rooms.length > 0) note(`fala w powietrzu: ${run.job.rooms.length} paneli w zamkniętych pomieszczeniach (ciśnienie wewnątrz do ${(Math.max(...run.job.rooms.map((r) => r.peakPa)) / 1000).toFixed(1)} kPa)`);
    note(`fala w powietrzu: ${run.job.panels} paneli ściennych, pęka ${run.job.hits.length}${run.job.hits.length > (run.scheduled ?? 0) ? ` (rozpatrzone ${run.scheduled ?? 0})` : ""}`);
  }
  // Panele zgłoszone przez analizę idą od razu (B9), nie po przejrzeniu całego zasięgu: analiza trwa 0,3 s obliczeń w ok. 50 klatkach, a ciała
  // paneli czekały na jej koniec (opóźnienie detonacja → ciało ok. 1,1 s). Limit MAX_PANELS_PER_BLAST na wybuch.
  // Płyty ciągliwe ugięte trwale (przekroczona nośność, nie granica obrotu): pole wygina się w chwili dojścia fali (`DensityField.warp`, zanik ku podporom).
  const bent = run.bent ?? 0;
  if (run.job.bends.length > bent) {
    run.bent = run.job.bends.length;
    for (const bd of run.job.bends.slice(bent)) {
      if (bd.permanentM < 0.1 * field.cell) continue; // poniżej rozdzielczości pola nic nie widać
      airWaves.push({
        at: run.t0 + airArrivalS(bd.distance) * 1000,
        run: () => work.push(() => {
          if (run.field !== field) return;
          const u = bd.dir * bd.permanentM;
          const b = field.warp(bd.center.x, bd.center.y, bd.center.z, bd.radiusM, bd.axis === 0 ? u : 0, bd.axis === 1 ? u : 0, bd.axis === 2 ? u : 0);
          if (!b) return;
          note(`fala w powietrzu: płyta ${bd.materialId} ugięta trwale o ${(bd.permanentM * 100).toFixed(1)} cm (w ${bd.distance.toFixed(1)} m)`);
          chunks.markBounds(b);
          visibleChange("fala: ugięcie trwałe płyty", `${(bd.permanentM * 100).toFixed(1)} cm`);
        }),
      });
    }
  }
  const taken = run.taken ?? 0;
  if (run.job.hits.length <= taken) return;
  run.taken = run.job.hits.length;
  const room = Math.max(0, MAX_PANELS_PER_BLAST - (run.scheduled ?? 0));
  const hits = run.job.hits.slice(taken).sort((a, b) => a.distance - b.distance).slice(0, room);
  run.scheduled = (run.scheduled ?? 0) + hits.length;
  const { c, energyJ } = run;
  for (const h of hits) {
    note(`fala w powietrzu: panel ${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm, rozpiętość ${h.spanM.toFixed(1)} m, w ${h.distance.toFixed(1)} m: ${(h.pressurePa / 1000).toFixed(1)} kPa × ${h.dlf.toFixed(2)} (próg ${(h.failPa / 1000).toFixed(1)} kPa)`);
    airWaves.push({
      at: run.t0 + airArrivalS(h.distance) * 1000,
      run: () => {
        // Wycięcie panelu jest drogie (30–50 ms): po jednym na klatkę, w kolejce etapów następstw.
        work.push(() => {
          // Część panelu mogła zniknąć w kraterze; jeśli została mniej niż 40%, to nie ma czego wyrywać.
          const all = h.nodes();
          if (!all) return;
          const alive = all.filter((q) => field.dens[q]! >= ISO_D);
          if (alive.length < 0.4 * all.length) return;
          // Płyta zniszczona zginaniem rozpada się wzdłuż linii załomów (dwa trapezy i dwa trójkąty, `yieldLinePieces`); panel zerwany na połączeniu
          // odchodzi w całości. Części wycinamy po kolei, a odrywanie pozostałości i audyt spójności dopiero po ostatniej.
          if (h.mode === "plyta") stepGen(yieldLinePiecesGen(field, alive, h.axis, materials), (ps) => release(ps.map((p) => Int32Array.from(p))));
          else release([alive]);
          function release(pieces: Int32Array[]): void {
          note(`fala w powietrzu: panel ${h.materialId} wylatuje w ${pieces.length} częściach (${pieces.map((p) => p.length).join(", ")} węzłów)`);
          const ev = { dir: { x: 0, y: 0, z: 1 }, result: { energyDeposited: 0 }, blast: { center: { x: c.x, y: c.y, z: c.z }, energyJ }, hit: { point: h.center } };
          let union: Bounds | null = null;
          const next = (n: number): void => {
            if (n >= pieces.length) {
              const ub = union;
              if (!ub) return;
              // Odrywanie pozostałości osobnym etapem (następna klatka); audyt spójności (okładziny, tynk przy wyciętym panelu) dopiero
              // po jego ostatnim plastrze. Wcześniej audyt stał w kolejce przed plastrami odrywania, więc zgłaszał jako „przeoczony” dach,
              // który odrywanie zaraz wycinało (ekstremum 47 tys. węzłów, logs/ 2026-12-22 21:06).
              work.push(() => releaseFloating(ub, ev, true, undefined, () => auditRegion(ub, ev.blast)));
              return;
            }
            const part = pieces[n]!.filter((q) => field.dens[q]! >= ISO_D);
            if (part.length === 0) { next(n + 1); return; }
            // Wycięcie części (do kilkudziesięciu tysięcy punktów) idzie w plastrach w budżecie klatki.
            const pre = nodeBounds(part);
            holdCut(pre); // wycięcie w plastrach: blokada przed pierwszym plastrem
            stepGen(detachPointsGen(field, part, materials, `panel fali (${h.mode === "plyta" ? `płyta, część ${n + 1}/${pieces.length}` : "połączenie: cały panel"}) ${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm, rozpiętość ${h.spanM.toFixed(2)} m, ${(h.pressurePa / 1000).toFixed(0)} kPa wobec progu ${(h.failPa / 1000).toFixed(1)} kPa`), (res) => {
              moveCutHold(pre, res.bounds);
              spawnDetached([res], ev, true);
              const b = res.bounds;
              union = union ? { i0: Math.min(union.i0, b.i0), j0: Math.min(union.j0, b.j0), k0: Math.min(union.k0, b.k0), i1: Math.max(union.i1, b.i1), j1: Math.max(union.j1, b.j1), k1: Math.max(union.k1, b.k1) } : { ...b };
              work.push(() => next(n + 1));
            });
          };
          next(0);
          }
        });
      },
    });
  }
}
/** Opóźnienia detonacja → ciało kawałka (s), ostatnie 500: diagnostyka B10 (`__game.spawnDelays`). */
const spawnDelays: number[] = [];
/** Materiał o indeksie bajtu pola; indeks 0 (brak materiału: węzły z gęstością bez przypisanego materiału) daje undefined zamiast wyjątku. */
function matByIdx(idx: number): Material | undefined { return idx > 0 ? materials.get(materialIdFromIndex(idx)) : undefined; }
function queueAirBlast(c0: THREE.Vector3, energyJ: number): void {
  // Szukanie szyb w zasięgu i ich analiza (do 600 punktów, osobny marsz promienia dla każdej tafli) to kilkadziesiąt ms:
  // robimy to jako etap kolejki następstw, a czas dojścia fali liczymy od chwili detonacji.
  const tDet = performance.now();
  const c = c0.clone();
  const fld = field;
  // Panele ruszają od razu (B9), równolegle z szybami; otwory ze zbitych szyb dochodzą przed przebiegiem pomieszczeń (`setOpenings`).
  const route = (to: { x: number; y: number; z: number }) => airRoute((a, b) => blastShield(a, b, energyJ), c, to, (len) => airOverpressurePa(energyJ, len));
  const panel: PanelRun = { job: physClient ? physClient.airPanels(c, energyJ) : new AirPanelJob(field, materials, c, energyJ, route).awaitOpenings(), t0: tDet, c: c.clone(), energyJ, field };
  panelJobs.push(panel);
  work.unshift(() => { if (field === fld) queueAirBlastNow(c, energyJ, tDet, panel); else panel.job.setOpenings([]); });
}
function queueAirBlastNow(c: THREE.Vector3, energyJ: number, tDet: number, panel: PanelRun): void {
  const route = (to: { x: number; y: number; z: number }) => airRoute((a, b) => blastShield(a, b, energyJ), c, to, (len) => airOverpressurePa(energyJ, len));
  const tg = performance.now();
  const seeds = chunks.glassNear(c, AIR_BLAST_RANGE_M).slice(0, 600);
  if (performance.now() - tg > 8) note(`fala w powietrzu: szukanie szyb ${(performance.now() - tg).toFixed(0)} ms`);
  // Analiza tafli w porcjach po kilka punktów startowych (każda tafla to osobny marsz promienia); tafla widziana z kilku porcji liczy się raz.
  const hits: ReturnType<typeof airBlastPlates> = [];
  const seenKeys = new Set<string>();
  let at = 0;
  const step = (): void => {
    if (field !== fld0) return;
    const t0 = performance.now();
    while (at < seeds.length && performance.now() - t0 < sliceMs()) {
      for (const h of airBlastPlates(field, materials, c, energyJ, seeds.slice(at, at + 4), route)) {
        const key = `${h.center.x.toFixed(2)},${h.center.y.toFixed(2)},${h.center.z.toFixed(2)}`;
        if (!seenKeys.has(key)) { seenKeys.add(key); hits.push(h); }
      }
      at += 4;
    }
    if (at < seeds.length) { work.unshift(step); return; }
    finishAirBlast(c, energyJ, tDet, seeds.length, hits, panel);
  };
  const fld0 = field;
  if (seeds.length > 0) step(); else finishAirBlast(c, energyJ, tDet, 0, hits, panel);
}
function finishAirBlast(c: THREE.Vector3, energyJ: number, tDet: number, nSeeds: number, hits: ReturnType<typeof airBlastPlates>, panel: PanelRun): void {
  // Zbite szyby to otwory, którymi fala napełnia zamknięte pomieszczenia (ciśnienie wewnątrz w `AirPanelJob`).
  panel.job.setOpenings(hits.map((h) => ({ center: h.center, areaM2: h.areaM2, pressurePa: h.pressurePa, distance: h.distance })));
  if (nSeeds === 0) { note("fala w powietrzu: brak szyb w zasięgu"); return; }
  note(`fala w powietrzu: ${nSeeds} punktów szkła w zasięgu, pęka ${hits.length} tafli`);
  for (const h of hits) {
    note(`fala w powietrzu: szyba w ${h.distance.toFixed(1)} m, ${(h.pressurePa / 1000).toFixed(1)} kPa × ${h.dlf.toFixed(2)} (próg ${(h.failPa / 1000).toFixed(1)} kPa)`);
    airWaves.push({
      at: tDet + airArrivalS(h.distance) * 1000,
      run: () => {
        const b = h.apply();
        if (!b) return;
        chunks.markBounds(b);
        releaseFloating(b, { dir: { x: 0, y: 0, z: 1 }, result: { energyDeposited: 0 }, blast: { center: { x: c.x, y: c.y, z: c.z }, energyJ }, hit: { point: h.center } }, true);
      },
    });
  }
}
const AIR_WAVE_MS = 3;
function processAirWaves(ms: number): void {
  // Od najwcześniejszej, w budżecie: blisko wybuchu kilka szyb pęka w tej samej chwili (8 naraz: 208 ms w jednej klatce).
  const now = performance.now();
  while (airWaves.length > 0) {
    let n = 0;
    for (let i = 1; i < airWaves.length; i++) if (airWaves[i]!.at < airWaves[n]!.at) n = i;
    if (airWaves[n]!.at > now) return;
    airWaves.splice(n, 1)[0]!.run();
    if (performance.now() - now >= ms) return;
  }
}

/**
 * Odrywanie po odłamkach głowicy i granatu: setki trafień w jednej klatce (105 ms w logu), więc sąsiednie otwory łączymy w jeden obszar
 * i liczymy w budżecie czasu na klatkę. Analiza ta sama co po zwykłym pocisku.
 */
const fragReleases: Array<{ b: FieldBounds; e: Parameters<typeof applyImpact>[1]; field: typeof field }> = [];
const FRAG_RELEASE_MS = 3, FRAG_MERGE_CELLS = 8000;
const boundsCells = (b: FieldBounds): number => (b.i1 - b.i0 + 1) * (b.j1 - b.j0 + 1) * (b.k1 - b.k0 + 1);
function queueFragRelease(b: FieldBounds, e: Parameters<typeof applyImpact>[1]): void {
  for (const q of fragReleases) {
    const u = unionBounds(q.b, b)!;
    if (q.field === field && boundsCells(u) <= FRAG_MERGE_CELLS) { q.b = u; return; }
  }
  fragReleases.push({ b, e, field });
}
function processFragReleases(ms: number): void {
  const t0 = performance.now();
  while (fragReleases.length > 0 && performance.now() - t0 < ms) {
    const q = fragReleases.shift()!;
    if (q.field === field) releaseFloating(q.b, q.e, true);
  }
}
/** Zniszczenia od trafień w tej klatce: podparcie wbitych pocisków sprawdzamy od razu. */
let dirtyFrame = false;
/** Pocisk (albo granat przebijający szybę) dociera do trafienia: zniszczenia w polu lub ciele, odrywanie, dźwięk, ślady, głowica. */
function projectileImpact(e: Extract<TraceEvent, { kind: "impact" }>, ammo: Ammo, owner = 0): void {
  extreme("pocisk: energia oddana materiałowi [J]", e.result.energyDeposited, 0, 1e7, () => ({ ammo: ammo.name, outcome: e.result.outcome, material: e.hit.materialId, thicknessM: e.hit.thickness }));
  if (e.hit.actor !== undefined) {
    // Postać (zombie): energia do strefy ciała, krew; bez tunelu w terenie i odłamków materiału. Głowica i tak wybucha.
    guard("trafienie: zombie", () => dungeon?.onImpact(e, ammo, owner));
    addHitMarker(e.hit.point, e.result.outcome);
    if (ammo.warhead) guard("trafienie: detonacja", () => detonate(e, ammo));
    return;
  }
  if (valley.valley) {
    guard("dolina: trafienie", () => valley.impact(e));
    addHitMarker(e.hit.point, e.result.outcome);
    guard("trafienie: odłamki", () => spawnDebris(e));
    guard("trafienie: dźwięk i ślady", () => impactFx(e, ammo));
    if (ammo.warhead) guard("trafienie: detonacja", () => detonate(e, ammo));
    return;
  }
  if (e.hit.chainSeg !== undefined) {
    fragments.hitChain(e, ammo.massKg); // przebity drut zrywa ogniwo; reszta tylko szarpie łańcuch
  } else if (e.hit.body !== undefined) {
    guard("trafienie: ciało", () => hitFragment(e, ammo));
  } else {
    // Podetapy osobno, żeby log zacięć (`slow`) wskazywał, który z nich jest drogi.
    let bounds: ReturnType<typeof applyImpact> = null;
    guard("trafienie: applyImpact", () => { bounds = applyImpact(field, e, materials); });
    if (bounds) {
      impactStarted("trafienie pocisku");
      const bb = bounds as NonNullable<typeof bounds>;
      chunks.markBounds(bb);
      beams.damaged(bb);
      dirtyFrame = true;
      if (ammo.caliber === "frag") queueFragRelease(bb, e);
      else guard("trafienie: odrywanie (releaseFloating)", () => releaseFloating(bb, e, !!ammo.warhead)); // głowica daje duży obszar: etapy w kolejnych klatkach, jak po wybuchu
    }
  }
  guard("trafienie: cele", () => registerTargetHit(e));
  addHitMarker(e.hit.point, e.result.outcome);
  guard("trafienie: odłamki", () => spawnDebris(e));
  guard("trafienie: dźwięk i ślady", () => impactFx(e, ammo));
  if (ammo.warhead) guard("trafienie: detonacja", () => detonate(e, ammo));
}

/** Chwila ostatniej detonacji (ms, `performance.now`): pomiar opóźnienia detonacja → ciało kawałka (D4, docs/DEBRIS-ANALYSIS.md pkt 1). */
let lastDetonationAt = 0;
function detonate(e: Parameters<typeof applyImpact>[1], ammo: Ammo): void {
  const wh = getWarhead(ammo.warhead!);
  const hit = e.hit.point, n = e.hit.normal;
  note(`detonacja ${ammo.name} w (${hit.x.toFixed(2)}, ${hit.y.toFixed(2)}, ${hit.z.toFixed(2)}), materiał ${e.hit.materialId}`);
  // Środek wybuchu: komórkę przed powierzchnią (po stronie, z której przyleciał pocisk).
  const c = new THREE.Vector3(hit.x + n.x * field.cell, hit.y + n.y * field.cell, hit.z + n.z * field.cell);
  // Chmura termobaryczna rozwija się przed powierzchnią: środek odsunięty o `cloudOffsetM`, ale tylko tyle, ile jest wolnego miejsca.
  if (wh.cloudOffsetM) {
    const o = new THREE.Vector3(hit.x + n.x * 0.02, hit.y + n.y * 0.02, hit.z + n.z * 0.02);
    const free = world.raycast({ x: o.x, y: o.y, z: o.z }, { x: n.x, y: n.y, z: n.z }, wh.cloudOffsetM + 0.2);
    const d = Math.max(field.cell, Math.min(wh.cloudOffsetM, (free ? free.distance : wh.cloudOffsetM + 0.2) - 0.2));
    c.set(hit.x + n.x * d, hit.y + n.y * d, hit.z + n.z * d);
  }
  explode(wh, c, hit, n, e.hit.materialId, e.dir);
}
/**
 * Wybuch głowicy ze środkiem `c`: wspólny dla pocisków z głowicą i granatów. `hit` i `n` = trafiona powierzchnia (n = null: wybuch w powietrzu,
 * odłamki lecą we wszystkie strony), `dir` = kierunek lotu pocisku (strumień kumulacyjny).
 */
function explode(wh: Warhead, c: THREE.Vector3, hit: Vec3, normal: Vec3 | null, materialId: string | undefined, dir: Vec3 | null, owner = 0): void {
  lastDetonationAt = performance.now();
  if (valley.valley) { guard("dolina: wybuch", () => valley.explode(wh, c)); return; }
  const n = normal ?? { x: 0, y: 1, z: 0 };
  guard("detonacja: zombie", () => dungeon?.blast(c, wh.blastEnergyJ, owner));
  guard("detonacja: gracz", () => blastPlayer(c, wh.blastEnergyJ, owner));
  guard("detonacja: granaty", () => grenades.blast(c, (d) => blastBodyVelocity(wh.blastEnergyJ, d, Math.PI * GRENADE_CFG.radiusM ** 2, GRENADE_CFG.massKg)));
  const fragAmmo = fragmentAmmo(wh);
  if (fragAmmo) fragJobs.push({ c: c.clone(), n: normal ? new THREE.Vector3(n.x, n.y, n.z) : new THREE.Vector3(), ammo: fragAmmo, dirs: blastDirections(wh.fragments!.count), i: 0, seed: (Math.random() * 2 ** 32) >>> 0, owner });
  const jet = jetAmmo(wh);
  if (jet && dir) guard("detonacja: strumień kumulacyjny", () => {
    const jb = createBullet(jet, { x: hit.x - dir.x * 0.02, y: hit.y - dir.y * 0.02, z: hit.z - dir.z * 0.02 }, { x: dir.x, y: dir.y, z: dir.z }, jet.muzzleVelocityMs);
    const jt = simulateShot(world, jet, jb, { rng: createRng((Math.random() * 2 ** 32) >>> 0), materials, maxTime: 0.05, maxEvents: 24 });
    drawTrace(jt.path);
    projectiles.spawn(jt, jet, 600);
  });
  // Ciała w zasięgu: zniszczenia w ich polach tym samym marszem promieni, w osobnej pętli obok frontu w polu świata (nie na końcu kolejki
  // następstw: tam czekały sekundami, LOG-T3); pęd od fali dostają ich części po zniszczeniu.
  guard("detonacja: pęd ciał", () => {
    const at = performance.now();
    for (const job of fragments.blast(c, wh.blastEnergyJ, materials, (a, b, self) => blastShield(a, b, wh.blastEnergyJ, self), true, {
      sourceRadiusM: wh.sourceRadiusM ?? 0,
      onDone: (d) => guard("wybuch w ciele: następstwa", () => bodyBlastDone(d, c, wh.blastEnergyJ, at)),
    })) bodyBlasts.push(job);
    const tm = fragments.lastBlastTiming;
    if (tm && tm.totalMs! > 20) note(`detonacja: pęd ciał ${tm.totalMs!.toFixed(0)} ms: ${Object.entries(tm).filter(([k]) => k !== "totalMs").map(([k, v]) => `${k} ${Number.isInteger(v) ? v : v.toFixed(1)}`).join(", ")}`);
  });
  guard("detonacja: fala w powietrzu", () => queueAirBlast(c, wh.blastEnergyJ * (wh.airBlastFraction ?? 1)));
  // Kula ognia od razu (rozmiar z zasięgu w trafionym materiale), a krater rośnie falą w kolejnych klatkach (`blasts`).
  const struck = materials.get(materialId ?? "")?.strengthJPerCm3 ?? 200;
  explosions.spawn(c, Math.max(0.5, blastReach(wh.blastEnergyJ, struck) * 3));
  guard("detonacja: dźwięk i wstrząs", () => { const r = audio.explosion(c, wh.blastEnergyJ); fx.shake(r.shake, r.delayS); });
  const sm = smokeCloud(wh.blastEnergyJ);
  dust.smoke(c, new THREE.Vector3(n.x, n.y, n.z), sm.puffs, sm.radius);
  guard("detonacja: BlastJob", () => blasts.push({ job: new BlastJob(field, materials, c.x, c.y, c.z, wh.blastEnergyJ, undefined, undefined, wh.sourceRadiusM ?? 0), normal: { x: n.x, y: n.y, z: n.z }, hit: { x: hit.x, y: hit.y, z: hit.z }, energy: wh.blastEnergyJ, center: { x: c.x, y: c.y, z: c.z }, pendingRemoved: null, nextAudit: 0, field }));
}
/**
 * Odłamki obudowy (głowica odłamkowa): każdy to zwykły pocisk z `simulateShot`, startujący ze środka wybuchu promieniście (spirala Fibonacciego).
 * Tor liczymy w budżecie czasu na klatkę, a lot, trafienia i zniszczenia obsługuje ten sam `ProjectileSystem` co dla pocisków z broni.
 * Kierunki w powierzchnię trafioną przez głowicę pomijamy: te odłamki grzęzną na milimetrach, a ich energia jest w kraterze.
 */
interface FragJob { c: THREE.Vector3; n: THREE.Vector3; ammo: Ammo; dirs: Float64Array; i: number; seed: number; owner: number }
const fragJobs: FragJob[] = [];
const FRAG_BUDGET_MS = 5;
function processFragments(): void {
  const t0 = performance.now();
  while (fragJobs.length > 0 && performance.now() - t0 < FRAG_BUDGET_MS) {
    const j = fragJobs[0]!;
    const total = j.dirs.length / 3;
    if (j.i >= total) { fragJobs.shift(); note(`odłamki: wystrzelono ${total} kierunków (${j.ammo.name})`); continue; }
    const k = j.i++;
    const dx = j.dirs[k * 3]!, dy = j.dirs[k * 3 + 1]!, dz = j.dirs[k * 3 + 2]!;
    if (dx * j.n.x + dy * j.n.y + dz * j.n.z < 0) continue;
    const rng = createRng((j.seed + k * 2654435761) >>> 0);
    const v = j.ammo.muzzleVelocityMs * (0.92 + 0.16 * rng());
    const b = createBullet(j.ammo, { x: j.c.x, y: j.c.y, z: j.c.z }, { x: dx, y: dy, z: dz }, v);
    const tr = simulateShot(world, j.ammo, b, { rng, materials, maxTime: 0.15, maxEvents: 6 });
    projectiles.spawn(tr, j.ammo, 600, v, j.owner);
    if (player.mode !== "fly" && !editor.active) {
      const f = player.feet, E = fragmentHitJ(tr.path, tr.events, j.ammo, v, f.x, f.z, f.y, f.y + WALK_CFG.eyeM + 0.18 - player.lowered, 0.2); // skulony i leżący ma mniejszy cel
      if (E > 0) dungeon?.strikePlayer(GRENADE_CFG.fragmentLethality * Math.min(1, E / GRENADE_CFG.hazardJ), { x: f.x, y: f.y + 1.2, z: f.z }, "zabity odłamkiem", true, j.owner);
    }
  }
}
/** Fala z wybuchu (także własnego granatu lub głowicy RPG) uderza w gracza: uraz płuc i pęd; za przeszkodą połowa ciśnienia, jak dla zombie. */
function blastPlayer(c: THREE.Vector3, energyJ: number, owner = 0): void {
  if (player.mode === "fly" || editor.active) return;
  const f = player.feet, chest = { x: f.x, y: f.y + 1.3 * (1 - player.lowered / WALK_CFG.eyeM), z: f.z };
  const d = { x: chest.x - c.x, y: chest.y - c.y, z: chest.z - c.z }, r = Math.max(0.2, Math.hypot(d.x, d.y, d.z));
  if (r > 30) return;
  const h = (valley.valley ? world : new FieldWorld(field)).raycast({ x: c.x, y: c.y, z: c.z }, { x: d.x / r, y: d.y / r, z: d.z / r }, r), k = h && h.distance < r - 0.3 ? 0.5 : 1;
  dungeon?.strikePlayer(blastLethality(airOverpressurePa(energyJ, r) * k), chest, "zabity falą wybuchu", false, owner);
  const v = blastBodyVelocity(energyJ, r, 0.7, playerBody.massKg) * k;
  if (v > 0.05) player.push((d.x / r) * v, (d.z / r) * v);
}

// --- granaty ręczne (G) ---
/** Granat jako „amunicja” trafienia w taflę (dźwięk, odłamki szkła). */
const GRENADE_AMMO: Ammo = { id: "grenade", name: `granat ${GRENADE_CFG.name}`, caliber: "grenade", type: "SLUG", massKg: GRENADE_CFG.massKg, diameterM: GRENADE_CFG.radiusM * 2, muzzleVelocityMs: GRENADE_CFG.throwMs, dragCoefficient: GRENADE_CFG.dragCoefficient, penetration: 1, expansion: 1, ricochetFactor: 0 };
let grenadeField: { field: typeof field; collide: Collide } | null = null;
const grenadeRng = createRng((Math.random() * 2 ** 32) >>> 0);
const grenades = new GrenadeSystem({
  scene, rng: grenadeRng,
  collide: (x, y, z, r) => {
    if (grenadeField?.field !== field) grenadeField = { field, collide: valley.collide ?? bodySolids.collide(grenadeCollide(field)) };
    return grenadeField.collide(x, y, z, r);
  },
  surface: (at, n) => {
    const R = GRENADE_CFG.radiusM, h = world.raycast({ x: at.x + n.x * R, y: at.y + n.y * R, z: at.z + n.z * R }, { x: -n.x, y: -n.y, z: -n.z }, 3 * R);
    return { s: surfaceFor(materials.get(h?.materialId ?? "")?.fracture), materialId: h?.materialId };
  },
  strike: (g, at, n, vn, dry) => {
    const sp = Math.hypot(g.v.x, g.v.y, g.v.z);
    if (vn < 1) return null;
    const dir = { x: g.v.x / sp, y: g.v.y / sp, z: g.v.z / sp }, R = g.spec.radiusM;
    const hit = world.raycast({ x: at.x + n.x * R - dir.x * R, y: at.y + n.y * R - dir.y * R, z: at.z + n.z * R - dir.z * R }, dir, 4 * R), m = materials.get(hit?.materialId ?? "");
    const q = hit && m && hit.actor === undefined ? strikePane(g.spec.massKg, R, g.v, vn, hit, m) : null;
    if (!hit || !q) return null;
    if (!dry) {
      note(`rzut: ${q.passes ? "przebija" : "stłukł"} ${hit.materialId} przy ${sp.toFixed(1)} m/s`);
      projectileImpact({ kind: "impact", hit, result: q.result, dir }, GRENADE_AMMO);
    }
    if (!q.passes) return null;
    const d = hit.thickness + 1.5 * R;
    return { pos: { x: hit.point.x + dir.x * d, y: hit.point.y + dir.y * d, z: hit.point.z + dir.z * d }, vel: q.result.velAfter };
  },
  actor: (o, d, m) => dungeon?.raycast(o, d, m) ?? null,
  bounced: (at, id, energyJ, stone) => guard("granat: dźwięk odbicia", () => { audio.grenadeBounce(at, materials.get(id ?? ""), energyJ); dungeon?.noise(at, SENSES_CFG.noiseM[stone ? "stone" : "grenadeBounce"] * Math.min(1, energyJ / 1.5)); }),
  explode: (c, n, materialId, owner) => {
    const R = GRENADE_CFG.radiusM;
    note(`granat ${GRENADE_CFG.name} wybucha w (${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}), ${n ? `na ${materialId ?? "bryle"}` : "w powietrzu"}`);
    explode(getWarhead(GRENADE_CFG.warhead), new THREE.Vector3(c.x, c.y, c.z), n ? { x: c.x - n.x * R, y: c.y - n.y * R, z: c.z - n.z * R } : c, n, materialId, null, owner);
  },
});
/** Miejsce granatu w lewej dłoni w chwili wyrzutu; przy ścianie bliżej oka, żeby nie zaczynał za nią. */
function handPoint(): Vec3 {
  camera.updateMatrixWorld();
  const o = camera.position, p = new THREE.Vector3(-0.09, 0.02, -0.5).applyMatrix4(camera.matrixWorld), d = p.clone().sub(o), l = d.length(), R = GRENADE_CFG.radiusM;
  d.divideScalar(l);
  const h = world.raycast({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, l + R);
  p.copy(o).addScaledVector(d, h ? Math.max(0, h.distance - 1.5 * R) : l);
  return { x: p.x, y: p.y, z: p.z };
}
function startThrow(): void {
  if (editor.active || ui.paused || (dungeon?.active && (!dungeon.health.alive || dungeon.bag.healLeft > 0))) return;
  if (bag()?.grenades === 0) { ui.hud.toast("Brak granatów"); return; }
  if (!viewmodel.throwing.begin()) return;
  if (reloadLeft > 0) { reloadLeft = 0; audio.cancelReload(); viewmodel.anim.cancelReload(); }
}
/** Kamień (X): hałas w miejscu upadku odciąga zombie. */
let stoneAt = 0;
function throwStone(): void {
  const now = performance.now();
  if (editor.active || ui.paused || now - stoneAt < 1200 || viewmodel.throwing.active || viewmodel.anim.jabbing || (dungeon?.active && (!dungeon.health.alive || dungeon.bag.healLeft > 0))) return;
  stoneAt = now;
  viewmodel.anim.jab(0.35);
  grenades.throwStone(handPoint(), forward(), throwerVel());
}
/** Atak z bliska (V): w trybie gry rani albo po cichu zabija, w innych scenach samo pchnięcie bronią. */
function meleeAttack(): void {
  if (editor.active || ui.paused || viewmodel.throwing.active || viewmodel.anim.switching || viewmodel.anim.jabbing) return;
  if (dungeon?.active && !dungeon.melee()) return;
  if (reloadLeft > 0) { reloadLeft = 0; audio.cancelReload(); viewmodel.anim.cancelReload(); }
  viewmodel.anim.jab();
}
/** Łyżka puszczona jeszcze w dłoni (LPM): zapalnik biegnie, granat wybuchnie wcześniej po rzucie. */
function releaseSpoon(): void {
  if (!viewmodel.throwing.armed || grenades.handFuzeS !== null) return;
  grenades.handFuzeS = grenades.fuze();
  audio.grenade("spoon");
}
/** Prędkość własna rzucającego, dodawana do granatu. */
const throwerVel = (): Vec3 => (player.mode === "fly" ? { x: 0, y: 0, z: 0 } : player.vel);
/** Podgląd toru (H): widoczny, gdy granat jest gotowy w dłoni; z PPM pokazuje rzut spod ręki. */
const grenadeArc = new GrenadeArc(scene);
function toggleGrenadeArc(): void {
  const on = !ui.settings.grenadeArc;
  ui.setSettings({ ...ui.settings, grenadeArc: on });
  ui.hud.toast(`Tor granatu: ${on ? "WŁĄCZONY" : "wyłączony"}  ·  H`, 2);
}
/** Budżet liczenia toru na klatkę (ms); dłuższy tor dochodzi w następnych klatkach, do tego czasu widać poprzedni. */
const ARC_STEP_MS = 0.7;
let arcJob: ReturnType<GrenadeSystem["predictGen"]> | null = null, arcKey = "", arcAt = 0;
function updateGrenadeArc(): void {
  const t = viewmodel.throwing;
  if (!ui.settings.grenadeArc || !t.armed) { grenadeArc.hide(); arcJob = null; arcKey = ""; return; }
  const now = performance.now();
  if (!arcJob) {
    // Bez ruchu gracza tor się nie zmienia: odświeżamy go tylko co 0,25 s (świat mógł się zmienić).
    const p = handPoint(), d = forward(), own = throwerVel(), low = t.underhand ?? rmb;
    const key = [p.x, p.y, p.z, d.x, d.y, d.z, own.x, own.y, own.z].map((v) => v.toFixed(3)).join() + low + (grenades.handFuzeS !== null);
    if (key === arcKey && now - arcAt < 250) return;
    arcKey = key; arcAt = now;
    arcJob = grenades.predictGen(p, d, own, low);
  }
  do {
    const q = arcJob.next();
    if (q.done) { arcJob = null; grenadeArc.show(q.value, camera.position); return; }
  } while (performance.now() - now < ARC_STEP_MS);
}
viewmodel.throwing.onPin = () => audio.grenade("pin");
viewmodel.throwing.onRelease = (underhand) => guard("rzut granatem", () => {
  if (grenades.handFuzeS === null) audio.grenade("spoon");
  const b = bag();
  if (b) b.grenades = Math.max(0, b.grenades - 1);
  const g = grenades.throw(handPoint(), forward(), throwerVel(), underhand);
  note(`rzut granatem ${underhand ? "spod ręki " : ""}(${Math.hypot(g.v.x, g.v.y, g.v.z).toFixed(1)} m/s, zapalnik ${g.fuzeS.toFixed(1)} s)`);
});
interface BlastRun {
  job: BlastJob;
  normal: { x: number; y: number; z: number };
  hit: { x: number; y: number; z: number };
  energy: number;
  /** Środek ładunku (świat, m): od niego fala nadaje pęd oderwanym kawałkom. */
  center: { x: number; y: number; z: number };
  /** Materiał usunięty od ostatniego audytu wiszących brył i czas (ms) następnego: bryły odcięte frontem fali odpadają na bieżąco. */
  pendingRemoved: FieldBounds | null;
  nextAudit: number;
  /** Pole, w którym wybuch się odbywa (po resecie sceny porzucamy zadania starego pola). */
  field: typeof field;
}
const blasts: BlastRun[] = [];
/** Wybuchy w polach ciał (`FragmentSystem.blast`): zadanie zwraca false, dopóki marsz promieni trwa (plastry po 4 ms). */
const bodyBlasts: Array<() => void | false> = [];
/**
 * Gruz i pył z wybuchu: odłamki dominującego materiału i chmura z objętości sproszkowanej (kruchy rozkruszony w części, rozpylony falą w całości).
 * Wspólne dla krateru w polu świata (`finishBlast`) i w polu ciała (`bodyBlastDone`), LOG-T3.
 */
function blastDebris(byMaterial: Map<number, number>, pulverized: number, cell: number, at: THREE.Vector3, n: THREE.Vector3, energy: number): void {
  let top = 0, topN = 0;
  for (const [mi, cnt] of byMaterial) if (cnt > topN) { top = mi; topN = cnt; }
  // Wybuch, który nic nie usunął (np. stal), nie ma dominującego materiału: bez odłamków z kraterem (indeks 0 = brak materiału).
  const m = topN > 0 ? matByIdx(top) : undefined;
  if (topN > 0) debris.burst(at, n, debrisSpec(m?.fracture), colorOf(top), Math.min(30000, energy / 100));
  let powderNodes = 0.7 * pulverized;
  const tint: [number, number, number] = [0, 0, 0];
  for (const [mi, cnt] of byMaterial) {
    const part = cnt * powderFraction(matByIdx(mi)?.fracture);
    if (part <= 0) continue;
    powderNodes += part;
    const col = colorOf(mi);
    tint[0] += col[0] * part; tint[1] += col[1] * part; tint[2] += col[2] * part;
  }
  const cloud = dustCloud(powderNodes * cell ** 3);
  if (cloud.puffs > 0 && powderNodes > 0) {
    // Pył jest jaśniejszy od litego materiału (drobne ziarna rozpraszają światło): barwa materiału zmieszana z szarością.
    const k = 1 / Math.max(1, tint[0] + tint[1] + tint[2] > 0 ? powderNodes : 1);
    const col: [number, number, number] = [0.5 * (tint[0] * k) + 0.32, 0.5 * (tint[1] * k) + 0.32, 0.5 * (tint[2] * k) + 0.32];
    dust.dust(at, n, cloud.puffs, cloud.radius, col);
  }
}
/** Koniec wybuchu w polu ciała: gruz, pył, kruszenie resztek widoczne jak w polu świata, czas do logów (LOG-T3). */
function bodyBlastDone(d: BodyBlastDone, c: THREE.Vector3, energy: number, at: number): void {
  const s = (performance.now() - at) / 1000;
  extreme("wybuch w ciele: czas od detonacji do końca zniszczeń [s]", s, 0, 0.3, () => ({ bodyId: d.bodyId, massKg: +d.massKg.toFixed(1), slices: d.slices, destroyed: d.result.destroyed, parts: d.parts }));
  if (!d.crater) return;
  const r = d.result;
  note(`wybuch w ciele ${d.bodyId} (${d.massKg.toFixed(0)} kg): usunięto ${r.destroyed}, uszkodzono ${r.damaged}, pył od fali ${r.pulverized}, kruszenie ${d.crumbled?.removed ?? 0}, części ${d.parts}, ${(s * 1000).toFixed(0)} ms od detonacji (${d.slices} plastrów)`);
  visibleChange("wybuch w ciele", `${r.destroyed} węzłów, ${d.parts} części`);
  const n = new THREE.Vector3().subVectors(c, d.crater);
  if (n.lengthSq() < 1e-9) n.set(0, 1, 0);
  n.normalize();
  const cell = field.cell;
  blastDebris(r.byMaterial, r.pulverized, cell, d.crater, n, energy);
  const cr = d.crumbled;
  if (cr) {
    const m = matByIdx(cr.materialIdx);
    debris.burst(cr.center, n, debrisSpec(m?.fracture), colorOf(cr.materialIdx), Math.min(3000, cr.removed * 25));
    const cc = dustCloud(cr.removed * cell ** 3 * powderFraction(m?.fracture));
    if (cc.puffs > 0) { const col = colorOf(cr.materialIdx); dust.dust(cr.center, n, Math.min(6, cc.puffs), cc.radius, [0.5 * col[0] + 0.32, 0.5 * col[1] + 0.32, 0.5 * col[2] + 0.32]); }
  }
}
/** Budżet czasu (ms) na klatkę na front wybuchu (marsz promieni + nałożenie zmian). */
const BLAST_STEP_MS = 3;
/** Koniec wybuchu: odłamki z dominującego materiału i etapowe następstwa (kruszenie, odrywanie) w kolejnych klatkach. */
// Audyt „wiszącego” materiału: gdy po wybuchu wszystko ucichło (kolejki puste), sprawdzamy prostym zalewaniem od gruntu, czy
// w okolicy nie została bryła bez połączenia z ziemią (oderwanie ją przeoczyło). Zgłoszenie `extreme` ma środek i rozmiar brył.
// Osobne pudełka dla osobnych wybuchów (sąsiednie scalamy): jedno pudełko obejmujące dwa odległe strzały miałoby miliony komórek (904 ms w logu).
let auditBoxes: FieldBounds[] = [];
let auditDue = 0;
const AUDIT_DELAY_MS = 2500;
const AUDIT_STEP_MS = 60;
const AUDIT_MERGE_GAP = 12;
function unionBounds(a: FieldBounds | null, b: FieldBounds): FieldBounds {
  return a ? { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), k0: Math.min(a.k0, b.k0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1), k1: Math.max(a.k1, b.k1) } : { ...b };
}
const nearBox = (a: FieldBounds, b: FieldBounds): boolean =>
  a.i0 - AUDIT_MERGE_GAP <= b.i1 && b.i0 - AUDIT_MERGE_GAP <= a.i1 && a.j0 - AUDIT_MERGE_GAP <= b.j1 && b.j0 - AUDIT_MERGE_GAP <= a.j1 && a.k0 - AUDIT_MERGE_GAP <= b.k1 && b.k0 - AUDIT_MERGE_GAP <= a.k1;
function growAudit(b: FieldBounds): void {
  let merged: FieldBounds = { ...b };
  auditBoxes = auditBoxes.filter((x) => (nearBox(x, merged) ? ((merged = unionBounds(merged, x)), false) : true));
  auditBoxes.push(merged);
  auditDue = performance.now() + AUDIT_DELAY_MS;
}
function runAudit(): void {
  if (auditBoxes.length === 0 || performance.now() < auditDue) return;
  if (blasts.length > 0 || bodyBlasts.length > 0 || work.length > 0 || spawnQueue.length > 0 || overloadQueue.length > 0 || activeOverload) { auditDue = performance.now() + AUDIT_DELAY_MS; return; }
  const b = auditBoxes.shift()!; // jedno pudełko na klatkę
  auditRegion(b);
}
/**
 * Wycina z okolicy `b` bryły bez połączenia z gruntem (zwykła spójność 6-sąsiedztwem). Woła się to dwa razy: zaraz po wybuchu
 * (pierwszy etap kolejki, żeby wiszące cegły spadły od razu, a nie po kilku sekundach pracy reszty kolejki) i po jej opróżnieniu.
 */
/** `missed` = siatka bezpieczeństwa (każda znaleziona bryła to przeoczenie odrywania, zgłoszenie `extreme`); audyty na froncie wybuchu
 *  są zwykłą drogą odrywania (krater odcina bryły na bieżąco), więc ich znaleziska nie są błędem i nie trafiają do logów. */
function auditRegion(b: FieldBounds, blast?: { center: { x: number; y: number; z: number }; energyJ: number }, missed = true): void {
  // Po wszystkich etapach bryła bez połączenia z gruntem (zwykła spójność) nie ma prawa zostać w polu: odrywanie w oknie trafienia
  // jej nie widziało (np. resztka po wycięciu kawałka albo po kruszeniu). Wycinamy ją tym samym mechanizmem co każdy oderwany
  // kawałek (duża spada jako ciało, drobna rozsypuje się w pył) i zgłaszamy, żeby widzieć, jak często następstwa coś przeoczą.
  // Wykrywanie idzie w plastrach (`hangingComponentsGen`), żeby jedna zalewka dużego okna nie zajmowała klatki.
  const f0 = field;
  stepGen(hangingComponentsGen(f0, b, 6), (hang) => { if (field === f0) afterHang(hang, b, blast, missed); });
}
function afterHang(hang: ReturnType<typeof hangingComponents>, b: FieldBounds, blast?: { center: { x: number; y: number; z: number }; energyJ: number }, missed = true): void {
  if (hang.length === 0) return;
  const total = hang.reduce((s, h) => s + h.points, 0);
  if (missed) extreme("pole: materiał bez połączenia z gruntem po wybuchu [węzły]", total, 0, 0, () => ({
    components: hang.length,
    biggest: [...hang].sort((x, y) => y.points - x.points).slice(0, 8).map((h) => ({ points: h.points, strongPoints: h.strongPoints, center: [h.center.x, h.center.y, h.center.z].map((v) => +v.toFixed(2)), bounds: h.bounds })),
    bounds: b,
  }));
  visibleChange("audyt: wiszące bryły", `${hang.length} brył, ${total} węzłów`);
  // Wycinanie w plastrach (każda składowa osobno w budżecie klatki); kawałki powstają, gdy wszystkie są wycięte.
  const results: ReturnType<typeof detachFloating> = [];
  let pending = hang.length;
  for (const h of hang) {
    holdCut(h.bounds); // wycięcie w plastrach: blokada przed pierwszym plastrem
    stepGen(detachPointsGen(field, h.nodes, materials, `audyt wiszących (${missed ? "siatka bezpieczeństwa" : "front wybuchu"}): bryła bez połączenia z gruntem`), (r) => {
      moveCutHold(h.bounds, r.bounds);
      results.push(r);
      if (--pending === 0) spawnDetached(results, { dir: { x: 0, y: 1, z: 0 }, result: { energyDeposited: 0 }, blast }, true);
    });
  }
}
function finishBlast(run: BlastRun): void {
  impactStarted("koniec wybuchu");
  const res = run.job.result();
  extreme("wybuch: energia promieni / energia ładunku", run.job.rayUsedJ / run.energy, 0, 1, () => ({ rayUsedJ: run.job.rayUsedJ, energyJ: run.energy }));
  extreme("wybuch: usunięta objętość [m³]", res.destroyed * field.cell ** 3, 0, 1, () => ({ destroyed: res.destroyed, damaged: res.damaged, pulverized: res.pulverized }));
  note(`koniec wybuchu: usunięto ${res.destroyed}, uszkodzono ${res.damaged}, pył od fali ${res.pulverized}`);
  if (!res.bounds) return;
  growAudit(res.removedBounds ?? res.bounds);
  const n = run.normal, hit = run.hit;
  const at = res.center ? new THREE.Vector3(res.center.x, res.center.y, res.center.z) : new THREE.Vector3(hit.x, hit.y, hit.z);
  blastDebris(res.byMaterial, res.pulverized, field.cell, at, new THREE.Vector3(n.x, n.y, n.z), run.energy);
  releaseFloating(res.removedBounds ?? res.bounds, { dir: { x: -n.x, y: -n.y, z: -n.z }, result: { energyDeposited: run.energy }, blast: { center: at, energyJ: run.energy }, hit: { point: hit } }, true, res.bounds);
  // Wiszące bryły widać od razu po wybuchu: wycinamy je przed resztą następstw (warstwy kruszenia i odrywania idą potem).
  const early = run.pendingRemoved ?? res.removedBounds ?? res.bounds;
  work.unshift(() => auditRegion(early, { center: run.center, energyJ: run.energy }, false));
}

// J: zrzut do logu, co trzyma bryłę pod celownikiem (zwykła spójność od gruntu, erozja, uszkodzenia). Do cegieł, które „wiszą”.
function inspectCrosshair(): void {
  const o = camera.position, d = new THREE.Vector3();
  camera.getWorldDirection(d);
  const h = world.raycast({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, 80);
  if (!h) { note("inspekcja J: celownik nie trafia w nic"); return; }
  const ins = inspectSolid(field, h.point);
  // Ciało (np. cegła na zawiasie): rodzaj, uśpienie, zawias i ile węzłów materiału trzyma przekrój wokół zawiasu (jak `held`).
  let body: unknown = null;
  if (h.body !== undefined) {
    const d = fragments.debugInfo().find((x) => x.id === h.body);
    if (d) {
      let solidAtPivot = -1;
      if (d.pivot) {
        solidAtPivot = 0;
        for (let dk = -3; dk <= 3; dk++) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (field.sample(d.pivot.x + di * field.cell, d.pivot.y + dj * field.cell, d.pivot.z + dk * field.cell) >= ISO) solidAtPivot++;
      }
      body = { id: d.id, kind: d.kind, asleep: d.asleep, massKg: +d.mass.toFixed(2), com: [d.com.x, d.com.y, d.com.z].map((v) => +v.toFixed(2)), pivot: d.pivot ? [d.pivot.x, d.pivot.y, d.pivot.z].map((v) => +v.toFixed(2)) : null, ratio: +d.ratio.toFixed(3), bendRad: +d.bend.toFixed(3), solidNodesAroundPivot: solidAtPivot, forceN: d.force ? +d.force.length().toFixed(1) : null };
    }
  }
  extreme("inspekcja (J): bryła pod celownikiem", 1, 0, 0, () => ({ point: [h.point.x, h.point.y, h.point.z].map((v) => +v.toFixed(3)), hitMaterial: h.materialId, body, inspection: ins }));
  note(`inspekcja J: ${h.materialId} w (${h.point.x.toFixed(2)}, ${h.point.y.toFixed(2)}, ${h.point.z.toFixed(2)})`);
}

let bigScene = false;
const sunAt = new THREE.Vector3(1e9, 0, 0);
/** Duża mapa: mapa cieni 110 × 110 m idzie za graczem, a przez lornetkę za miejscem, na które patrzy. */
function followSun(force = false): void {
  const zoom = valleyZoom() > 3 ? valley.pointed() : null, p = zoom ? new THREE.Vector3(zoom.at.x, zoom.at.y, zoom.at.z) : camera.position;
  if (!force && p.distanceTo(sunAt) < (zoom ? 25 : 10)) return;
  sunAt.copy(p);
  sun.target.position.copy(p); sun.position.set(p.x - 4 * 14, p.y + 8 * 14, p.z - 6 * 14);
  sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 320;
  sc.updateProjectionMatrix(); sun.target.updateMatrixWorld();
  shadowDirty = true;
}
/** Słońce i cień dopasowane do rozmiaru mapy (poligon 65 m, płaszczyzna 24 m). */
function fitSun(): void {
  const big = mapFile.base === "valley", fog = scene.fog;
  if (big !== bigScene) {
    bigScene = big;
    hemi.intensity = big ? 1.7 : 0.9; // otwarta dolina: całe niebo świeci w cień
    camera.near = big ? 0.08 : 0.02; camera.far = big ? 5200 : 100; camera.updateProjectionMatrix();
    if (fog instanceof THREE.Fog) { fog.near = big ? 350 : 20; fog.far = big ? 4300 : 60; }
    sun.shadow.bias = big ? -0.0002 : -0.0004; sun.shadow.normalBias = big ? 0.06 : 0.03;
    if (!big) { sc.near = 0.5; sc.far = 32; }
  }
  if (big) { followSun(true); return; }
  const sx = field.nx * field.cell, sz = field.nz * field.cell;
  sun.position.set(sx / 2 - 4, 9, sz / 2 - 6);
  sun.target.position.set(sx / 2, 1, sz / 2);
  sc.left = -(sx / 2 + 1); sc.right = sx / 2 + 1;
  sc.top = Math.max(9, sz / 2 + 2); sc.bottom = -sc.top;
  sc.updateProjectionMatrix();
  sun.target.updateMatrixWorld();
}
/** `state`: sektor odwiedzony wcześniej (zmiany pola i odkryta minimapa); `entry`: którym przejściem wchodzi gracz; `keepRun`: ta sama wyprawa w lochach (fala, zdrowie). */
function resetScene(state: SectorState | null = null, keepRun = false, entry: MapExit["kind"] = "prev"): void {
  if (BASES[mapFile.base].theme && !mapFile.gen) mapFile.gen = { seed: randomSeed(), sector: 0 };
  sectors.bind(mapFile);
  clearImpact();
  fragJobs.length = 0;
  grenades.clear();
  scene.remove(chunks.group);
  chunks.dispose();
  field = buildMapField(mapFile, field);
  sectors.memory.clear();
  if (state?.patch) sectors.memory.restore(field, state.patch);
  raster = null;
  rasterSeen = state?.seen ?? null;
  world = new CompositeWorld(new FieldWorld(field), () => fragments.bodyPoses(), extraHits);
  chunks = new ChunkManager(field, terrainMaterial, glassMaterial);
  chunks.onHoldExpired = onHoldExpired;
  chunks.onMark = onFieldMark;
  chunks.enableWorkers();
  scene.add(chunks.group);
  { const s = metaOf(field), p = (entry === "next" ? s?.exits.find((e) => e.kind === "next")?.arrive : s?.start) ?? camera.position; chunks.focusAt(p.x, p.y, p.z); }
  physSync = false;
  buildAll();
  warmDetach(field);
  physSync = true;
  physClient?.init(field, fragments, WORKER_STEP_BUDGET_MS);
  { const ts = fire.timeScale; fire = new FireField(field, materials); fire.timeScale = ts; fireAcc = 0; fireOverloadAcc = 0; } // nowe pole: nowa mapa temperatur
  clearTrace();
  projectiles.clear();
  debris.clear();
  dust.clear();
  fx.clear();
  fragments.clear();
  explosions.clear();
  blasts.length = 0;
  pileLeft = 0;
  airWaves.length = 0;
  panelJobs.length = 0;
  targetBase = [];
  targetStates.forEach((_, i) => { targetStates[i] = new TargetState(); });
  work.length = 0;
  spawnQueue.length = 0;
  // Wycinanie w plastrach przerwane razem z kolejką: bez tego `genBusy` zostawał true i każde następne wycięcie czekało w `genQueue` bez końca.
  genQueue.length = 0;
  genBusy = false;
  cutHolds.clear();
  chunks.clearHolds();
  overloadQueue.length = 0;
  activeOverload = null;
  bodyBlasts.length = 0;
  auditBoxes = []; // obszary ze starej mapy leżałyby poza nową (ujemny rozmiar okna)
  const range = BASES[mapFile.base].stands;
  labelsGroup.visible = range;
  if (range) {
    spawnPendulum();
    spawnBeamStand();
    dropImpactPieces();
    spawnBlastCrates();
  }
  fitSun();
  editor.bind(field, mapFile);
  player.setGround(null);
  valley.clear();
  valleyLoading = null;
  if (mapFile.base === "valley") {
    valleyLoading = "Budowa doliny…";
    valley.build((m) => { valleyLoading = m; }).then(() => {
      const v = valley.valley;
      if (!v) return;
      valleyLoading = null;
      const s = v.cfg.start;
      player.setGround(valley.walk);
      camera.position.set(s.x, v.terrain.height(s.x, s.z) + WALK_CFG.eyeM, s.z); yaw = (s.deg * Math.PI) / 180; pitch = s.pitch;
      followSun(true);
    }).catch((e) => { note(`dolina: ${String(e)}`); console.error(e); valleyLoading = null; ui.hud.toast("Nie udało się wczytać doliny", 6); });
  }
  guard("lochy: scena", () => dungeon?.setScene(BASES[mapFile.base].theme ? metaOf(field) : null, field, keepRun));
}

// --- edytor mapy (Tab) ---
const editor = new MapEditor({
  scene,
  camera,
  dom: renderer.domElement,
  getField: () => field,
  changed: (b) => { chunks.markBounds(b); shadowDirty = true; },
  checkSupport: (b) => growAudit(b),
  loadMap: (m) => {
    const same = m === mapFile; // „Przeładuj mapę”: kamera zostaje
    mapFile = m;
    sceneMaps.set(m.base, m);
    resetScene();
    if (!same) placeCamera(m.base);
    if (sceneSelect) sceneSelect.value = m.base;
    note(`mapa „${m.name}” wczytana (${m.ops.length} operacji)`);
  },
  note,
});
editor.bind(field, mapFile);
const valleyPanel = new ValleyPanel();
/** Lornetka (N) i celownik haubicy (PPM). */
const valleyZoom = (): number => !valley.ready || !locked && !debug.enabled ? 1 : keys.has("KeyN") ? 8 : valley.crew && rmb ? 4 : 1;
function toggleEditor(): void {
  const on = editor.toggle();
  document.getElementById("cross")!.style.display = on ? "none" : "";
  if (on) { document.exitPointerLock(); firing = false; }
  syncUi();
}

function placeCamera(base: BaseId): void {
  const m = metaOf(field)?.start, s = m ? { ...m, y: m.y + WALK_CFG.eyeM, pitch: 0 } : BASES[base].start;
  camera.position.set(s.x, s.y, s.z);
  yaw = s.yaw;
  pitch = s.pitch;
  player.mode = BASES[base].move;
  player.stand();
}
/** Zasłona na czas budowy mapy; po niej `loadGate` czeka na siatki, a w grze (mapy generowane) także na ruch gracza. */
function coverMap(id: BaseId, title = BASES[id].name): void {
  loadGate.begin(!!BASES[id].theme);
  if (!loadGate.covered) return;
  const mode = LOOP_CFG.modes[ui.settings.gameMode as GameMode], diff = LOOP_CFG.difficulty[ui.settings.difficulty as Difficulty];
  ui.loading.show(title, BASES[id].theme ? `${mode.name}, poziom trudności: ${diff.name.toLowerCase()}` : "");
}
/** Budowa mapy blokuje wątek na ok. 2 s: najpierw klatka z zasłoną, potem budowa. */
function deferLoad(id: BaseId, build: () => void): void {
  if (loadGate.building) return; // już trwa
  coverMap(id);
  if (!loadGate.building) { build(); return; }
  requestAnimationFrame(() => setTimeout(() => {
    build();
    if (loadGate.building) loadGate.cancel(); // nic nie zbudowano (ta sama scena)
  }, 0));
}
function switchScene(id: BaseId): void {
  if (id === mapFile.base) return;
  coverMap(id);
  const m = sceneMaps.get(id) ?? newMapFile(BASES[id].name, id);
  note(`scena: ${BASES[id].name}`);
  guard("zmiana sceny", () => {
    mapFile = m;
    sceneMaps.set(id, m);
    fillMagazines(); reloadLeft = 0;
    resetScene();
    placeCamera(id);
  });
  loadGate.built(performance.now());
}

// --- mapy generowane: ziarno, sektory i przejścia (world/gen) ---
const randomSeed = (): number => Math.floor(Math.random() * 1e6);
/** Nowa wyprawa na bieżącej mapie generowanej; null = losowe ziarno. */
function newGenerated(seed: number | null): void {
  const base = mapFile.base;
  if (!BASES[base].theme) return;
  sectors.reset();
  fillMagazines(); reloadLeft = 0;
  mapFile = { ...newMapFile(BASES[base].name, base), gen: { seed: seed ?? randomSeed(), sector: 0 } };
  sceneMaps.set(base, mapFile);
  coverMap(base);
  guard("nowa mapa", () => { resetScene(); placeCamera(base); });
  loadGate.built(performance.now());
  ui.hud.toast(`Ziarno ${mapFile.gen!.seed}`, 4);
}
let nearExit: MapExit | null = null;
let nearChest: Chest | null = null;
let travelling = false;
/** Szuka przejścia w zasięgu ręki i pokazuje podpowiedź. */
function updateExits(): void {
  const p = player.feet;
  nearExit = travelling || editor.active || (dungeon?.active && !dungeon.health.alive) ? null
    : metaOf(field)?.exits.find((e) => Math.hypot(e.at.x - p.x, e.at.z - p.z) < 1.3 && Math.abs(e.at.y - p.y) < 1.2) ?? null;
  nearChest = nearExit || travelling || editor.active ? null : dungeon?.nearChest() ?? null;
  ui.hud.prompt(nearExit ? dungeon?.exitLock(nearExit.kind) ?? `[E] ${nearExit.label}` : nearChest ? "[E] Otwórz skrzynię" : valley.crew ? "[LPM] ogień  [PPM] celownik  [E] odejdź" : valley.nearGun ? "[E] Obsadź haubicę" : !travelling && !editor.active && dungeon?.meleeTarget()?.quiet ? "[V] Cichy atak" : null);
}
function useExit(e: MapExit): void {
  if (travelling || !mapFile.gen) return;
  const sector = mapFile.gen.sector + (e.kind === "next" ? 1 : -1);
  travelling = true;
  const level = metaOf(field)?.text.level ?? "poziom";
  coverMap(mapFile.base, `${level.charAt(0).toUpperCase()}${level.slice(1)} ${sector + 1}`);
  // Budowa sektora blokuje wątek: najpierw klatka z zasłoną.
  requestAnimationFrame(() => setTimeout(() => {
    const t0 = performance.now();
    guard("zmiana sektora", () => {
      const next = sectors.travel(mapFile, field, raster?.seen ?? rasterSeen, sector);
      mapFile = next.map;
      sceneMaps.set(mapFile.base, mapFile);
      resetScene(next, true, e.kind === "next" ? "prev" : "next");
      const at = metaOf(field)?.exits.find((x) => x.kind === (e.kind === "next" ? "prev" : "next"))?.arrive;
      if (at) { player.stand(); camera.position.set(at.x, at.y + WALK_CFG.eyeM, at.z); yaw = at.yaw; pitch = 0; }
      note(`sektor ${sector + 1} (ziarno ${mapFile.gen!.seed}): ${(performance.now() - t0).toFixed(0)} ms, pamięć zmian ${(sectors.bytes / 1e6).toFixed(1)} MB`);
    });
    travelling = false;
    loadGate.built(performance.now());
  }, 0));
}
/** Klawisze i spust, które zaczynają grę po wczytaniu mapy (samo rozglądanie się myszą nie). */
const START_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"];
function updateLoading(): void {
  if (loadGate.paused) {
    const was = loadGate.phase, assets = mapFile.base === "valley" ? valleyLoading === null : !BASES[mapFile.base].theme || !dungeon || dungeon.zombies.ready;
    if (mapFile.base === "valley" && valleyLoading !== null) loadGate.busy(performance.now(), valleyLoading); // dolina buduje się w tle 3–10 s
    loadGate.step(performance.now(), chunks.pending, assets, editor.active || (locked && (firing || START_KEYS.some((k) => keys.has(k)))));
    if (loadGate.phase === "warm") shadowDirty = true;
    if (was !== loadGate.phase) note(`wczytywanie mapy: ${was} → ${loadGate.phase} (${loadGate.total} chunków)`);
  }
  ui.loading.update(loadGate, ui.menu.open);
}

// --- minimapa (M) ---
let revealAt = 0;
/** Poziom posadzki pod graczem z wysokości oczu (działa też, zanim ruch gracza ruszy). */
const eyeFloor = (): number => camera.position.y - WALK_CFG.eyeM + (player.mode === "walk" ? player.lowered : 0);
function updateMinimap(): void {
  const on = ui.settings.minimap && !editor.active && mapFile.base !== "valley", now = performance.now();
  if (on && !raster && !travelling) { raster = new MapRaster(field, metaOf(field)?.spawns[0]?.y ?? eyeFloor(), 0.2, rasterSeen ?? undefined); rasterSeen = raster.seen; }
  if (raster && now > revealAt) {
    revealAt = now + 150;
    raster.setLevel(eyeFloor());
    raster.refresh();
    raster.reveal(camera.position.x, camera.position.z, metaOf(field)?.env.revealM ?? 30);
  }
  ui.minimap.draw(on ? raster : null, ui.settings, { x: camera.position.x, z: camera.position.z, yaw }, [...(metaOf(field)?.exits ?? []).map((e) => ({ x: e.at.x, z: e.at.z, kind: e.kind })), ...(dungeon?.foes() ?? []).map((z) => ({ x: z.x, z: z.z, kind: "foe" as const })), ...(dungeon?.mates() ?? []).map((z) => ({ x: z.x, z: z.z, kind: "mate" as const }))]);
}

// --- poziomy testowe (L): panel, start i restart (docs/LEVELS.md) ---
let levelKey = "";
function startLevel(): void {
  if (mapFile.base !== "levels" || !activeLevel.built) { note("poziom: najpierw wybierz poziom (L)"); return; }
  const now = performance.now();
  for (const b of activeLevel.built.windows) {
    const c = field.cell;
    overloadQueue.push({ due: now, b, e: { dir: { x: 0, y: -1, z: 0 }, result: { energyDeposited: 0 }, hit: { point: { x: (b.i0 + b.i1) / 2 * c, y: (b.j0 + b.j1) / 2 * c, z: (b.k0 + b.k1) / 2 * c } } } as OverloadJob["e"] });
  }
  for (const sp of activeLevel.built.spawn ?? []) {
    const frag = fragmentFromField(sp.mini, materials);
    frag.origin = { ...sp.origin };
    if (sp.tether) {
      const a = sp.tether.anchor;
      fragments.addTethered(frag, { anchor: a, length: sp.tether.length, attach: sp.tether.attach, probe: { kind: "point", at: a } });
      const k = sp.tether.kick, id = fragments.debugInfo().at(-1)?.id;
      if (k && id !== undefined) fragments.kick(id, new THREE.Vector3(k.at.x, k.at.y, k.at.z), new THREE.Vector3(k.dir.x, k.dir.y, k.dir.z), k.impulse);
    } else fragments.add(frag, new THREE.Vector3(sp.velocity?.x ?? 0, sp.velocity?.y ?? 0, sp.velocity?.z ?? 0));
  }
  const bl = activeLevel.built.blast;
  if (bl) {
    const c = new THREE.Vector3(bl.pos.x, bl.pos.y, bl.pos.z);
    note(`poziom: wybuch ${(bl.energyJ / 4.184e6).toFixed(2)} kg TNT w (${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)})`);
    if (bl.crater) blasts.push({ job: new BlastJob(field, materials, c.x, c.y, c.z, bl.energyJ), normal: { ...bl.normal }, hit: { x: c.x, y: c.y, z: c.z }, energy: bl.energyJ, center: { x: c.x, y: c.y, z: c.z }, pendingRemoved: null, nextAudit: 0, field });
    if (bl.air) queueAirBlast(c, bl.energyJ);
    explosions.spawn(c, 1);
    { const r = audio.explosion(c, bl.energyJ); fx.shake(r.shake, r.delayS); }
  }
  const sh = activeLevel.built.shot;
  if (sh) {
    const ai = AMMO.findIndex((a) => a.id === sh.ammoId);
    if (ai >= 0) ammoIdx = ai;
    camera.position.set(sh.pos.x, sh.pos.y, sh.pos.z);
    yaw = sh.yaw;
    pitch = sh.pitch;
    shoot(true);
  }
  note(`poziom ${activeLevel.levelId}/${activeLevel.sceneId}: start (analiza nośności w ${activeLevel.built.windows.length} oknach, ${activeLevel.built.spawn?.length ?? 0} ciał)`);
}
function restartLevel(): void {
  if (mapFile.base !== "levels") return;
  resetScene();
  note(`poziom ${activeLevel.levelId}/${activeLevel.sceneId}: restart`);
}
levelPanel = new LevelPanel({
  levels: LEVELS,
  defaults: sceneParams,
  evaluate: (l, sc, p) => l.evaluate(sc, p),
  apply: (levelId, sceneId, params) => guard("poziom: zmiana sceny", () => {
    setActiveLevel(levelId, sceneId, params);
    const key = `${levelId}/${sceneId}`;
    if (mapFile.base !== "levels") switchScene("levels");
    else { resetScene(); if (key !== levelKey) placeCamera("levels"); }
    if (key !== levelKey && mapFile.base === "levels") placeCamera("levels");
    levelKey = key;
  }),
  start: startLevel,
  restart: restartLevel,
  onOpenChange: (open) => {
    document.getElementById("cross")!.style.display = open || editor.active ? "none" : "";
    if (open) { document.exitPointerLock(); firing = false; }
    syncUi();
  },
});
syncUi(); // ekran startowy
coverMap(mapFile.base);
loadGate.built(performance.now());

// --- devtools: akcje i stoiska (dawne skróty klawiszowe) ---
{
  const onRange = (name: string, fn: () => void) => () => {
    if (!BASES[mapFile.base].stands) { note(`${name}: tylko na poligonie`); return; }
    guard(name, fn);
  };
  debug.fold("Scena", true, true);
  sceneSelect = debug.select("Scena (mapa i baza)", BASE_LIST.map((b) => [b.id, b.name] as [string, string]), mapFile.base, (v) => deferLoad(v as BaseId, () => switchScene(v as BaseId)));
  debug.button("Przeładuj scenę (baza + operacje edytora)", () => guard("reset sceny", resetScene), "dawniej klawisz R");
  debug.button("Bez przeładowania: włącz / wyłącz (B)", () => guard("bez przeładowania", toggleNoReload), "magazynek się nie opróżnia (debug); na HUD ikona ∞");
  debug.button("Edytor mapy (Tab)", () => guard("edytor: przycisk", toggleEditor));
  debug.button("POZIOMY TESTOWE (L)", () => guard("poziomy: panel", () => levelPanel?.toggle()), "jeden poziom = jeden test fizyczny; formularz, start (Enter), restart (Backspace), wykresy teoria vs pomiar");
  debug.fold("Dolina i broń ciężka", false, true);
  debug.button("Odbuduj dolinę", () => { if (mapFile.base === "valley") deferLoad("valley", () => { guard("dolina: odbudowa", () => resetScene()); loadGate.built(performance.now()); }); else switchScene("valley"); });
  debug.fold("Stoiska i akcje (poligon)", true, true);
  debug.button("STOS: 40 cegieł", onRange("STOS", () => { pileLeft = PILE_BRICKS; }));
  debug.button("GRUZ: wyrzut cegieł", onRange("GRUZ: wyrzut cegieł", throwBricks));
  debug.button("SZKŁO: nowe szyby", onRange("SZKŁO: nowe szyby", () => { for (const b of rebuildGlassPanes(field)) chunks.markBounds(b); note("SZKŁO: nowe szyby"); }));
  debug.button("E2E: uruchom testy zgodności (świeża scena)", () => { void (window as unknown as { __e2e: { run(): Promise<unknown[]> } }).__e2e.run().then((r) => console.table(r)); });
  debug.button("CELE: ustaw manekiny", onRange("CELE: ustaw manekiny", resetTargets));
  debug.button("PRESETY: ustaw ponownie", onRange("PRESETY: ustaw ponownie", () => { for (const b of buildPresets(field)) chunks.markBounds(b); note("PRESETY: ustawione ponownie"); }));
  // Stoiska nośności (`world/loadstands.ts`): sam ciężar klocków, bez trafienia; analiza startuje w oknie przy klocku, reszta konstrukcji ma pełną wytrzymałość.
  debug.button("NOŚNOŚĆ: przelicz stoiska", () => guard("nośność stoisk", () => {
    const now = performance.now();
    for (const st of loadStandSeeds()) for (const b of st.windows) {
      const c = field.cell;
      overloadQueue.push({ due: now, b, e: { dir: { x: 0, y: -1, z: 0 }, result: { energyDeposited: 0 }, hit: { point: { x: (b.i0 + b.i1) / 2 * c, y: (b.j0 + b.j1) / 2 * c, z: (b.k0 + b.k1) / 2 * c } } } as OverloadJob["e"] });
    }
    note("NOŚNOŚĆ: stoiska przeliczone");
  }), "słupki (ściskanie, wyboczenie), belki na dwóch podporach, wsporniki; elementy, które nie wytrzymują, pękają pod ciężarem klocków");
  for (const [gi, g] of STAND_GROUPS.entries()) debug.button(`IDŹ DO: ${g.title}`, () => guard("teleport do grupy", () => {
    const v = groupView(gi);
    camera.position.set(v.x, 1.7, v.z); yaw = Math.PI; pitch = 0;
  }), "alejka przed pierwszym rzędem grupy, twarzą do stoisk");
  debug.button("BELKI: zrzuć sześciany", onRange("BELKI: zrzut", dropBeamCubes));
  debug.button("UDAR: upuść kawałki", onRange("UDAR: upuść kawałki", dropImpactPieces));
  debug.button("WYBUCHY: skrzynie sceny", onRange("WYBUCHY: skrzynie", spawnBlastCrates));
  debug.fold("Pociski i diagnostyka", false, true);
  debug.select("Prędkość lotu pocisku", VIS_SPEEDS.map((v, i) => [String(i), visLabel(v)] as [string, string]), String(visIdx), (v) => { visIdx = Number(v); });
  debug.check("Pokazuj smugę za pociskiem", showTracers, (v) => { showTracers = v; });
  debug.check("Pokazuj tor ostatniego strzału", showTrace, (v) => { showTrace = v; traceGroup.visible = v; });
  // Koszt GPU brył (LOG-T4: przy patrzeniu na gruz GPU 36–52 ms na klatkę): prosty materiał rozstrzyga shader kontra trójkąty, ukrycie daje udział brył.
  debug.check("Bryły: prosty materiał (test GPU)", drawTest.simple, (v) => { drawTest.simple = v; fragments.useMaterial(v ? simpleBodyMaterial : terrainMaterial); note(`test GPU: bryły ${v ? "prosty materiał" : "materiał terenu"}`); });
  debug.check("Bryły: ukryj (test GPU)", drawTest.hidden, (v) => { drawTest.hidden = v; note(`test GPU: bryły ${v ? "ukryte" : "widoczne"}`); });
  // Test 2026-12-24: ukrycie brył dało 16 → 19 kl./s, a w widoku było 0,67 mln trójkątów poza bryłami: koszt w terenie (kratery) lub efektach.
  debug.check("Teren: prosty materiał (test GPU)", drawTest.terrainSimple, (v) => { drawTest.terrainSimple = v; chunks.useMaterial(v ? simpleBodyMaterial : terrainMaterial); note(`test GPU: teren ${v ? "prosty materiał" : "materiał terenu"}`); });
  // Test 2026-12-24: prosty materiał terenu 22 → 54 kl./s, rozdzielczość 50% → 41: koszt w shaderze terenu na piksel. Który jego element?
  const gpuPart = (label: string, key: "x" | "y" | "z" | "w") => debug.check(label, false, (v) => {
    TERRAIN_TEX_UNIFORMS.uGpuTest.value[key] = v ? 1 : 0;
    note(`test GPU: ${label} ${v ? "wł." : "wył."}`);
  });
  debug.check("Teren: bez kafelkowania heksagonalnego", false, (v) => { TERRAIN_TEX_UNIFORMS.uGpuTest2.value.w = v ? 1 : 0; });
  debug.slider("Mapy normalnych terenu: zasięg [m]", 2, 40, 1, TERRAIN_TEX_UNIFORMS.uNormRange.value, (v) => { TERRAIN_TEX_UNIFORMS.uNormRange.value = v; });
  debug.slider("Rysy: zasięg szczegółu [m] (drobne do połowy)", 2, 30, 1, TERRAIN_TEX_UNIFORMS.uCrackRange.value, (v) => { TERRAIN_TEX_UNIFORMS.uCrackRange.value = v; });
  debug.button("Pomiar GPU: wszystkie warianty po kolei (1–2 min)", () => { void gpuBench(); }, "stój przed gruzem bez ruchu; wynik w logs/ (bench) i w konsoli");
  gpuPart("Teren: bez rys uszkodzeń (test GPU)", "x");
  gpuPart("Teren: jeden rzut tekstury zamiast trzech (test GPU)", "y");
  gpuPart("Teren: bez map normalnych (test GPU)", "z");
  gpuPart("Teren: bez plam szumu (test GPU)", "w");
  debug.check("Efekty: ukryj pył, odłamki i smugi (test GPU)", drawTest.fxHidden, (v) => { drawTest.fxHidden = v; note(`test GPU: efekty ${v ? "ukryte" : "widoczne"}`); });
  debug.button("Zrzut stanu bryły pod celownikiem do logu", () => guard("inspekcja bryły", inspectCrosshair), "dawniej klawisz J; wynik w logs/ (extreme „inspekcja”)");
  debug.fold("Fizyka brył", false, true);
  // Koszt fizyki rośnie proporcjonalnie do liczby kroków; niższa częstotliwość = taniej, ale większe wnikanie przy szybkim ruchu i mniej stabilne stosy.
  debug.slider("Fizyka: kroki na sekundę [Hz] (domyślnie 120)", 60, 240, 30, fragments.stepHz, (v) => { fragments.stepHz = v; physClient?.send({ t: "set", stepHz: v }); note(`fizyka: ${v} kroków/s`); });
  debug.slider("Fizyka: podkroki solvera na krok (domyślnie 1; styki raz na krok)", 1, 4, 1, fragments.substeps, (v) => { fragments.substeps = v; physClient?.send({ t: "set", substeps: v }); note(`fizyka: ${v} podkroki`); });
  // Budżet czasu kroków na klatkę: większy = fizyka rzadziej zwalnia przy wielu ciałach, ale klatka trwa dłużej.
  debug.check("Fizyka brył w osobnym wątku (worker; zmiana przeładowuje stronę)", physClient !== null, (v) => {
    try { localStorage.setItem(PHYS_MODE_KEY, v ? "worker" : "main"); } catch { /* tryb prywatny: bez zapamiętania */ }
    location.reload();
  });
  if (physClient) debug.check("Fizyka w workerze: wygładzanie ruchu brył (między dwiema ostatnimi pozami)", fragments.smoothing, (v) => { fragments.smoothing = v; note(`fizyka w workerze: wygładzanie ${v ? "włączone" : "wyłączone"}`); });
  debug.slider("Fizyka: budżet czasu na klatkę [ms] (domyślnie 6)", 2, 20, 1, fragments.stepBudgetMs, (v) => { fragments.stepBudgetMs = v; physClient?.setBudget(v); note(`fizyka: budżet ${v} ms`); });
  debug.fold("Ogień i temperatura", false, true);
  debug.button("OGIEŃ: podpal pod celownikiem (kula 0,6 m, ISO 834)", () => guard("ogień: zapłon", igniteAtCrosshair), "gazy o temperaturze krzywej ISO 834 od chwili zapłonu; stal słabnie wg EN 1993-1-2, drewno się zwęgla (β₀ = 0,65 mm/min)");
  debug.button("OGIEŃ: wygaś (ostygnięcie)", () => guard("ogień: gaszenie", () => { fire.extinguish(); note("OGIEŃ: wygaszono; temperatury nie spadają skokowo (stygną przez wymianę z otoczeniem)"); }));
  debug.slider("OGIEŃ: 1 s gry = N s pożaru", 1, 300, 1, 60, (v) => { fire.timeScale = v; });
}

// Wahadło: stalowa tarcza (osobne ciało) na łańcuchu pod wysięgnikiem; wisi, dopóki trzyma zaczep i całe są ogniwa.
function spawnPendulum(): void {
  const frag = fragmentFromField(buildPendulumDisc(), materials);
  const a = PENDULUM.anchor;
  fragments.addTethered(frag, {
    anchor: a,
    length: PENDULUM.length,
    attach: { x: 0, y: PENDULUM.radius, z: 0 }, // górna krawędź tarczy względem jej środka
    probe: { kind: "point", at: a },
  });
}
spawnPendulum();

// Stoisko UDAR: słup betonowy i pręt stalowy spadają z 2 m poprzecznie na płot (U: zrzuć ponownie, stare zostają).
function dropImpactPieces(): void {
  for (const p of impactDropPoints()) {
    const frag = fragmentFromField(buildImpactPiece(p.material, p.side), materials);
    const c = frag.comLocal;
    // Środek masy nad płotem: spód elementu IMPACT_FENCE.drop nad jego wierzchem.
    frag.origin = { x: p.x - c.x, y: impactFenceTop() + IMPACT_FENCE.drop + p.side / 2 - c.y, z: p.z - c.z };
    fragments.add(frag);
  }
}
dropImpactPieces();

// Stoisko GRUZ (N): cegły lecą łukiem wzdłuż linii strzału (rozrzut prędkości), żeby strzelać do nich w locie; po upadku zachowują się
// jak każde inne ciało (leżą, w spoczynku zasypiają).
function throwBricks(): void {
  const o = GRUZ_LAUNCH();
  for (let i = 0; i < 6; i++) {
    const frag = fragmentFromField(buildBrickBody(), materials);
    const c = frag.comLocal;
    frag.origin = { x: o.x - c.x, y: o.y + i * 0.02 - c.y, z: o.z - c.z };
    fragments.add(frag, new THREE.Vector3(2.0 + i * 0.7, 6.5 + (i % 3) * 0.8, 0));
  }
  note("GRUZ: wyrzucono 6 cegieł");
}

// Stoisko CELE (H): manekiny w polu gęstości; stan trafień per cel (energia w strefach), a integralność stref z pola (ile materiału zostało).
const targetStates = TARGETS().map(() => new TargetState());
let targetBase: Array<Map<string, number>> = [];
function regionSolid(t: { x: number; y: number; z: number }, r: TargetRegion): number {
  const c = field.cell;
  let n = 0;
  const i0 = Math.round((t.x + r.min[0]) / c), i1 = Math.round((t.x + r.max[0]) / c);
  const j0 = Math.round((t.y + r.min[1]) / c), j1 = Math.round((t.y + r.max[1]) / c);
  const k0 = Math.round((t.z + r.min[2]) / c), k1 = Math.round((t.z + r.max[2]) / c);
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (field.inRange(i, j, k) && field.dens[field.idx(i, j, k)]! >= ISO_D) n++;
  return n;
}
function measureTargets(): void {
  targetBase = TARGETS().map((t) => new Map(MANNEQUIN_REGIONS.map((r) => [r.id, Math.max(1, regionSolid(t, r))])));
}
function resetTargets(): void {
  for (const b of buildTargets(field)) chunks.markBounds(b);
  targetStates.forEach((s, i) => { targetStates[i] = new TargetState(); void s; });
  measureTargets();
  note("CELE: manekiny ustawione ponownie");
}
/** Trafienie w teren: jeśli punkt leży w strefie manekina, energia idzie na jego konto. */
function registerTargetHit(e: { hit: { point: { x: number; y: number; z: number } }; result: { energyDeposited: number } }): void {
  const ts = TARGETS();
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const r = targetStates[i]!.hit({ x: e.hit.point.x - t.x, y: e.hit.point.y - t.y, z: e.hit.point.z - t.z }, e.result.energyDeposited);
    if (r) { note(`CELE: cel ${i + 1}, ${targetStates[i]!.lastHit}`); return; }
  }
}
function targetReport(): Array<{ down: boolean; cause: string; energyJ: Record<string, number> }> {
  if (targetBase.length === 0) measureTargets(); // pierwszy odczyt po zbudowaniu świata (przed trafieniami)
  return TARGETS().map((t, i) => {
    const integrity = new Map(MANNEQUIN_REGIONS.map((r) => [r.id, regionSolid(t, r) / (targetBase[i]?.get(r.id) ?? 1)]));
    const st = targetStates[i]!.status(integrity);
    return { down: st.down, cause: st.cause ?? "", energyJ: Object.fromEntries(targetStates[i]!.energy) };
  });
}
function targetStatusLine(): string {
  const rep = targetReport();
  const down = rep.filter((r) => r.down).length;
  const parts = rep.map((r, i) => `${i + 1}:${r.down ? "X " + r.cause : "ok"}`);
  const last = targetStates.map((s) => s.lastHit).filter(Boolean).pop();
  return `cele: powalone ${down}/${rep.length}  ${parts.join("  ")}${last ? "  ostatnie: " + last : ""}`;
}

// Stoisko STOS (P): 40 cegieł sypie się partiami z 2 m na jedno miejsce; koszt solvera widać w HUD (`solver`, ciała w ruchu).
// Cegły spadają na siebie, więc tworzy się usypisko uśpionych ciał (bez wtapiania).
const PILE_BRICKS = 40;
let pileLeft = 0;
let pileNext = 0;
function spawnPileStep(): void {
  if (pileLeft <= 0 || performance.now() < pileNext) return;
  const o = STOS_ORIGIN();
  for (let i = 0; i < 4 && pileLeft > 0; i++, pileLeft--) {
    const frag = fragmentFromField(buildBrickBody(), materials);
    const c = frag.comLocal;
    const k = PILE_BRICKS - pileLeft;
    frag.origin = { x: o.x + ((k * 37) % 9) * 0.05 - c.x, y: o.y + 2.0 + i * 0.14 - c.y, z: o.z + ((k * 53) % 7) * 0.05 - c.z };
    fragments.add(frag, new THREE.Vector3(((k * 17) % 5) * 0.1 - 0.2, 0, ((k * 29) % 5) * 0.1 - 0.2));
  }
  pileNext = performance.now() + 250;
}

// Stoisko WYBUCHY: skrzynie (ciała trwałe: leżą, nie wtapiają się w teren) do porównania odrzutu; B: postaw ponownie.
const blastCrates: number[] = [];
function spawnBlastCrates(): void {
  while (blastCrates.length > 0) fragments.removeBody(blastCrates.pop()!);
  for (const c of blastCrateSpecs()) {
    const frag = fragmentFromField(buildCrate(c.side, c.material), materials);
    frag.origin = { x: c.x - frag.comLocal.x, y: groundY() + c.side / 2 + 0.003 - frag.comLocal.y, z: c.z - frag.comLocal.z };
    const id = fragments.addPersistent(frag);
    if (id !== null) blastCrates.push(id);
  }
}
spawnBlastCrates();

// Stoisko BELKI: deski na podporach (belki swobodnie podparte) z kostkami; obciążenie mierzymy ze styku kostek z deską.
const beams = new BeamSystem(() => field, materials, fragments, {
  onBounds: (b) => chunks.markBounds(b),
  onBreak: (parts, at, materialIdx) => {
    for (const r of parts) {
      chunks.markBounds(r.bounds);
      if (r.kind === "fragment") fragments.add(r.fragment);
    }
    const m = matByIdx(materialIdx);
    debris.burst(new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(0, 1, 0), debrisSpec(m?.fracture), colorOf(materialIdx), 600);
  },
});
const beamCubes: number[] = [];
const MAX_BEAM_CUBES = 12;
/** Stalowa kostka nad środkiem deski: `lift` m nad jej powierzchnią. */
function spawnBeamCube(beam: (typeof BEAMS)[number], lift: number): void {
  const frag = beamCube(beam, lift, materials);
  const id = fragments.addPersistent(frag);
  if (id === null) return;
  beamCubes.push(id);
  while (beamCubes.length > MAX_BEAM_CUBES) fragments.removeBody(beamCubes.shift()!);
}
function spawnBeamStand(): void {
  beamCubes.length = 0;
  beams.reset(BEAMS);
  for (const b of BEAMS) spawnBeamCube(b, 0.004);
}
/** K: dokłada kolejną kostkę na każdą deskę (spada z 30 cm), żeby sprawdzić, kiedy belka pęknie. */
function dropBeamCubes(): void {
  for (const b of BEAMS) spawnBeamCube(b, 0.3 + 0.27 * Math.min(beamCubes.length / 2, 6));
}
spawnBeamStand();

// Trafienie w oderwany kawałek: zniszczenia w jego polu, nowa siatka i pęd od pocisku.
function hitFragment(e: Parameters<typeof fragments.localEvent>[0], ammo: Ammo): void {
  const local = fragments.localEvent(e);
  if (!local) return; // kawałek zdążył zniknąć (pył przy limicie ciał)
  if (applyImpact(local.field, local.event, materials) && !fragments.split(local.id, materials)) fragments.remesh(local.id);
  // Pęd przekazany kawałkowi: pęd wlotowy pocisku minus wylotowy (zatrzymany oddaje cały, przebijający część).
  const ip = projectileImpulse(ammo.massKg, e.result.energyDeposited, e.dir, e.result.velAfter);
  const imp = new THREE.Vector3(ip.x, ip.y, ip.z);
  const j = imp.length();
  if (j > 1e-6) fragments.kick(local.id, new THREE.Vector3(e.hit.point.x, e.hit.point.y, e.hit.point.z), imp.divideScalar(j), j);
  // Pocisk, który utknął w ciele, staje się jego częścią: dodaje masę (przy cegle 2,5 kg to 0,3%, przy lekkiej szybie z odłamkiem więcej).
  if (e.result.outcome === "stop") fragments.addMass(local.id, ammo.massKg);
}

// Po zniszczeniu: bryły odcięte od fundamentu odpadają (duże jako ciała sztywne, drobne jako pył).
// `staged`: etapy (kruszenie, szukanie oderwanych, tworzenie ciał) idą w kolejnych klatkach, a nie wszystkie w jednej.
let lastDetachMs = 0;
type ReleaseEvent = { dir: { x: number; y: number; z: number }; result: { energyDeposited: number }; blast?: { center: { x: number; y: number; z: number }; energyJ: number }; hit: { point: { x: number; y: number; z: number } } };
type FieldBounds = Parameters<typeof chunks.markBounds>[0];
/** `done` wołane po ostatnim plastrze odrywania (pole ma już wycięte wszystkie oderwane bryły): np. audyt spójności. */
function releaseFloating(bounds: FieldBounds, e: ReleaseEvent, staged = false, cracked?: FieldBounds, done?: () => void): void {
  // Kruszenie jest lokalne (okno 5×5×5), więc dzieli się na warstwy wzdłuż najdłuższej osi; każda warstwa to osobny etap (klatka).
  const CRUMBLE_CELLS_PER_SLICE = 5000;
  const crumbleStage = (): void => {
    const dims = [bounds.i1 - bounds.i0 + 1, bounds.j1 - bounds.j0 + 1, bounds.k1 - bounds.k0 + 1];
    const volume = dims[0]! * dims[1]! * dims[2]!;
    const axis = dims[0]! >= dims[1]! && dims[0]! >= dims[2]! ? 0 : dims[1]! >= dims[2]! ? 1 : 2;
    const slices = staged ? Math.max(1, Math.min(dims[axis]!, Math.ceil(volume / CRUMBLE_CELLS_PER_SLICE))) : 1;
    let around: FieldBounds = bounds;
    let crumbledAny: typeof around | null = null;
    lastDetachMs = 0;
    const doSlice = (s: number): void => {
      const t0 = performance.now();
      const lo = Math.floor((dims[axis]! * s) / slices), hi = Math.floor((dims[axis]! * (s + 1)) / slices) - 1;
      const sb: FieldBounds = { ...bounds };
      if (axis === 0) { sb.i0 = bounds.i0 + lo; sb.i1 = bounds.i0 + hi; }
      else if (axis === 1) { sb.j0 = bounds.j0 + lo; sb.j1 = bounds.j0 + hi; }
      else { sb.k0 = bounds.k0 + lo; sb.k1 = bounds.k0 + hi; }
      // Słabe pozostałości (cienkie strzępy i mostki) kruszą się; kawałek, który na nich wisiał, traci podparcie.
      const crumbled = crumbleThin(field, sb, 3, undefined, (mi) => {
        const fr = matByIdx(mi)?.fracture;
        return fr === "crumble" || fr === "powder";
      });
      if (crumbled) {
        visibleChange("kruszenie cienkich resztek", `${crumbled.removed} węzłów`);
        chunks.markBounds(crumbled.bounds);
        const m = matByIdx(crumbled.materialIdx);
        debris.burst(new THREE.Vector3(crumbled.center.x, crumbled.center.y, crumbled.center.z), new THREE.Vector3(-e.dir.x, -e.dir.y, -e.dir.z), debrisSpec(m?.fracture), colorOf(crumbled.materialIdx), Math.min(3000, crumbled.removed * 25));
        const cc = dustCloud(crumbled.removed * field.cell ** 3 * powderFraction(m?.fracture));
        if (cc.puffs > 0) {
          const col = colorOf(crumbled.materialIdx);
          dust.dust(new THREE.Vector3(crumbled.center.x, crumbled.center.y, crumbled.center.z), new THREE.Vector3(-e.dir.x, -e.dir.y, -e.dir.z), Math.min(6, cc.puffs), cc.radius, [0.5 * col[0] + 0.32, 0.5 * col[1] + 0.32, 0.5 * col[2] + 0.32]);
        }
        const cb = crumbled.bounds;
        crumbledAny = crumbledAny
          ? { i0: Math.min(crumbledAny.i0, cb.i0), j0: Math.min(crumbledAny.j0, cb.j0), k0: Math.min(crumbledAny.k0, cb.k0), i1: Math.max(crumbledAny.i1, cb.i1), j1: Math.max(crumbledAny.j1, cb.j1), k1: Math.max(crumbledAny.k1, cb.k1) }
          : cb;
      }
      lastDetachMs += performance.now() - t0;
      if (s === slices - 1) {
        const ca = crumbledAny as FieldBounds | null;
        around = ca
          ? { i0: Math.min(bounds.i0, ca.i0), j0: Math.min(bounds.j0, ca.j0), k0: Math.min(bounds.k0, ca.k0), i1: Math.max(bounds.i1, ca.i1), j1: Math.max(bounds.j1, ca.j1), k1: Math.max(bounds.k1, ca.k1) }
          : bounds;
        if (staged) work.push(() => detachStage(around));
        else detachStage(around);
      }
    };
    if (staged) for (let s = 0; s < slices; s++) work.push(() => doSlice(s));
    else doSlice(0);
  };
  const detachStage = (around: FieldBounds): void => {
    const t0 = performance.now();
    if (staged) {
      // Szukanie i wycinanie warstwami (po ≤ DETACH_CELLS_PER_SLICE komórek): bryła przecinająca kilka warstw zostaje wycięta
      // w pierwszej z nich, więc kolejne jej już nie widzą.
      const dims = [around.i1 - around.i0 + 1, around.j1 - around.j0 + 1, around.k1 - around.k0 + 1];
      const axis = dims[0]! >= dims[1]! && dims[0]! >= dims[2]! ? 0 : dims[1]! >= dims[2]! ? 1 : 2;
      const slices = Math.max(1, Math.min(dims[axis]!, Math.ceil((dims[0]! * dims[1]! * dims[2]!) / DETACH_CELLS_PER_SLICE)));
      for (let s = 0; s < slices; s++) {
        work.push(() => {
          const lo = Math.floor((dims[axis]! * s) / slices), hi = Math.floor((dims[axis]! * (s + 1)) / slices) - 1;
          const sb: FieldBounds = { ...around };
          if (axis === 0) { sb.i0 = around.i0 + lo; sb.i1 = around.i0 + hi; }
          else if (axis === 1) { sb.j0 = around.j0 + lo; sb.j1 = around.j0 + hi; }
          else { sb.k0 = around.k0 + lo; sb.k1 = around.k0 + hi; }
          spawnDetached(heldResults(detachFloating(field, sb, materials, `odrywanie po ${e.blast ? "wybuchu" : "trafieniu"}: brak połączenia z gruntem`)), e, true);
        });
      }
      if (done) work.push(done);
    } else {
      spawnDetached(detachFloating(field, around, materials, `odrywanie po ${e.blast ? "wybuchu" : "trafieniu"}: brak połączenia z gruntem`), e, false);
      done?.();
    }
    // Wybuch: analiza przeciążeń obejmuje całą strefę spękań (uszkodzony materiał jest słabszy), w większym promieniu niż strzał.
    if (cracked) queueOverload(e, cracked, BLAST_OVERLOAD_RADIUS_CELLS);
    else queueOverload(e, around);
    lastDetachMs += performance.now() - t0;
  };
  crumbleStage();
}
/** Generator wykonywany w plastrach: każdy plaster to osobna porcja w kolejce `work` (na jej początku), więc mieści się w budżecie klatki; na końcu `done(wynik)`. */
const GEN_SLICE_MS = 4;
/** Plaster pracy w kolejce następstw: nie dłuższy, niż zostało wspólnego limitu klatki. */
const sliceMs = (): number => Math.max(1.5, Math.min(GEN_SLICE_MS, budget.left));
// Generatory modyfikujące lub skanujące pole idą po jednym naraz (kolejka FIFO): dwa wycinania w toku mogłyby objąć te same węzły
// (podwojona masa), a skanowanie wiszących brył w trakcie wycinania widziałoby pole w połowie zmienione.
const genQueue: Array<() => void> = [];
let genBusy = false;
function stepGen<T>(gen: Generator<void, T, void>, done: (r: T) => void): void {
  const finish = (): void => {
    genBusy = false;
    const next = genQueue.shift();
    if (next) next();
  };
  const run = (): void => {
    const t0 = performance.now();
    let r: IteratorResult<void, T>;
    try {
      r = gen.next();
      while (!r.done && performance.now() - t0 < sliceMs()) r = gen.next();
      if (r.done) done(r.value);
    } catch (e) {
      finish(); // błąd w plastrze nie może zostawić `genBusy` na zawsze (kolejne wycięcia czekałyby bez końca); `guard` zapisze wyjątek
      throw e;
    }
    if (r.done) finish(); else work.unshift(run);
  };
  const start = (): void => { genBusy = true; run(); };
  if (genBusy) genQueue.push(start); else start();
}
/** Porcja pracy z kolejki następstw: gdy trwa dłużej niż próg, zapisujemy ją (okruszek w logu, `window.__slowItems`) razem z początkiem kodu, żeby wiedzieć, która porcja przekracza budżet. */
const SLOW_ITEM_MS = 12;
const slowItems: Array<{ kind: string; ms: number; src: string; left: number }> = [];
function timedItem(kind: string, fn: () => void): void {
  const t0 = performance.now();
  guard(kind, fn);
  const ms = performance.now() - t0;
  if (ms < SLOW_ITEM_MS) return;
  const src = fn.toString().replace(/\s+/g, " ").slice(0, 110);
  note(`porcja „${kind}” ${ms.toFixed(0)} ms (w kolejce ${work.length}/${spawnQueue.length}): ${src}`);
  slowItems.push({ kind, ms: +ms.toFixed(1), src, left: work.length });
  if (slowItems.length > 60) slowItems.shift();
}
(window as unknown as Record<string, unknown>).__slowItems = slowItems;
/** Etapy następstw wybuchu: jeden na klatkę (kruszenie, szukanie oderwanych), żeby nie sumowały się w jedną długą klatkę. */
const work: Array<() => void> = [];
/** Oderwane kawałki czekające na utworzenie (znaczenie chunków + ciało razem), w budżecie czasu na klatkę. */
const spawnQueue: Array<() => void> = [];
const SPAWN_BUDGET_MS = 3;
const WORK_BUDGET_MS = 3;
/** Przy zaległości (kolejka etapów dłuższa niż próg) większy budżet: bez tego resztki po wybuchu wiszą wiele sekund i znikają warstwami. */
const WORK_BACKLOG = 100;
const WORK_BUDGET_BACKLOG_MS = 6;
const SUPPORT_CHECK_MS = 250;
let lastSupportCheck = 0;
const DETACH_CELLS_PER_SLICE = 5000;

// Konstrukcja osłabiona, ale jeszcze trzymająca się na wąskim przekroju, reaguje chwilę po trafieniu (kawałek zaczyna
// wisieć na zawiasie albo pęka). Sprawdzamy tylko okolicę trafienia (przekrój jest tuż przy zniszczeniu), a prace
// z kolejki wykonujemy po jednej na klatkę: szybki ogień nie sumuje okien w jedno ogromne przeszukiwanie.
const OVERLOAD_DELAY_MS = 200;
const OVERLOAD_RADIUS_CELLS = 10;
const BLAST_OVERLOAD_RADIUS_CELLS = 24;
const OVERLOAD_MAX_QUEUE = 10;
type OverloadJob = { due: number; b: Parameters<typeof chunks.markBounds>[0]; e: { dir: { x: number; y: number; z: number }; result: { energyDeposited: number }; blast?: { center: { x: number; y: number; z: number }; energyJ: number } } };
const overloadQueue: OverloadJob[] = [];
const volume = (b: OverloadJob["b"]) => (b.i1 - b.i0 + 1) * (b.j1 - b.j0 + 1) * (b.k1 - b.k0 + 1);
function queueOverload(e: OverloadJob["e"] & { hit: { point: { x: number; y: number; z: number } } }, around: OverloadJob["b"], radiusCells = OVERLOAD_RADIUS_CELLS): void {
  const c = field.cell;
  const hi = Math.round(e.hit.point.x / c), hj = Math.round(e.hit.point.y / c), hk = Math.round(e.hit.point.z / c);
  const R = radiusCells;
  const b = {
    i0: Math.max(around.i0, hi - R), j0: Math.max(around.j0, hj - R), k0: Math.max(around.k0, hk - R),
    i1: Math.min(around.i1, hi + R), j1: Math.min(around.j1, hj + R), k1: Math.min(around.k1, hk + R),
  };
  if (b.i0 > b.i1 || b.j0 > b.j1 || b.k0 > b.k1) return;
  const last = overloadQueue[overloadQueue.length - 1];
  if (last) {
    // Nakładające się okna (seria w to samo miejsce) łączymy, o ile wspólne okno pozostaje małe.
    const u = { i0: Math.min(last.b.i0, b.i0), j0: Math.min(last.b.j0, b.j0), k0: Math.min(last.b.k0, b.k0), i1: Math.max(last.b.i1, b.i1), j1: Math.max(last.b.j1, b.j1), k1: Math.max(last.b.k1, b.k1) };
    if (volume(u) <= 1.4 * (volume(last.b) + volume(b)) && volume(u) <= 20000) {
      last.b = u;
      last.e = e;
      return;
    }
  }
  overloadQueue.push({ due: performance.now() + OVERLOAD_DELAY_MS, b, e });
  if (overloadQueue.length > OVERLOAD_MAX_QUEUE) overloadQueue.shift();
}

// Ogień (world/fire.ts): źródła ognia o temperaturze ISO 834, przewodzenie ciepła w polu, zwęglanie drewna; wytrzymałość spada z temperaturą w `scanSections`.
let fire = new FireField(field, materials);
fire.timeScale = 60; // 1 s gry = 1 min pożaru (rzeczywisty pożar trwa dla gry zbyt długo); suwak w devtools
const FIRE_STEP_S = 2, FIRE_OVERLOAD_EVERY_S = 6; // krok ognia co 2 s gry (przy skali 60: 2 min pożaru), analiza nośności co 6 s
let fireAcc = 0, fireOverloadAcc = 0, fireBusy = false;
function igniteAtCrosshair(): void {
  const o = camera.position, d = new THREE.Vector3();
  camera.getWorldDirection(d);
  const h = world.raycast({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }, 80);
  if (!h) { note("OGIEŃ: celownik nie trafia w nic"); return; }
  // Źródło: kula 0,6 m przed trafioną powierzchnią (gazy pożaru obmywają ją od strony strzelającego; sięga 5 cm za nią, nie za cienką ścianę).
  fire.ignite(h.point.x - d.x * 0.55, h.point.y - d.y * 0.55, h.point.z - d.z * 0.55, 0.6);
  note(`OGIEŃ: zapłon w (${h.point.x.toFixed(1)}; ${h.point.y.toFixed(1)}; ${h.point.z.toFixed(1)}), źródeł ${fire.sources.length}`);
}
function stepFire(dt: number): void {
  if (fire.sources.length === 0 && (field.heat?.size ?? 0) === 0) return;
  fireAcc += dt;
  if (fireAcc < FIRE_STEP_S || fireBusy) return;
  const step = fireAcc; fireAcc = 0;
  fireBusy = true;
  const f0 = field, fire0 = fire;
  // Krok w plastrach (generator, jak inne następstwa): setki tysięcy węzłów nie mieszczą się w jednej klatce.
  stepGen(fire0.stepGen(step), (burned) => {
    fireBusy = false;
    if (field !== f0 || fire !== fire0) return;
    const c = field.cell;
    if (burned) chunks.markBounds(burned); // zwęglone węzły zmieniają kolor
    fireOverloadAcc += step;
    if (fireOverloadAcc >= FIRE_OVERLOAD_EVERY_S && field.heat && field.heat.size > 0) {
      fireOverloadAcc = 0;
      let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -Infinity, j1 = -Infinity, k1 = -Infinity;
      for (const q of field.heat.keys()) {
        const i = q % field.nx, j = Math.floor(q / field.nx) % field.ny, k = Math.floor(q / (field.nx * field.ny));
        if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
      }
      if (i0 <= i1) {
        const w = { i0, j0, k0, i1, j1, k1 };
        const center = { x: ((i0 + i1) / 2) * c, y: ((j0 + j1) / 2) * c, z: ((k0 + k1) / 2) * c };
        queueOverload({ dir: { x: 0, y: -1, z: 0 }, result: { energyDeposited: 0 }, hit: { point: center } } as OverloadJob["e"] & { hit: { point: { x: number; y: number; z: number } } }, w, 2);
      }
    }
  });
}
/** Analiza nośności w toku: generator w plastrach (duża konstrukcja to 50–200 ms naraz), po jednym zadaniu z kolejki. */
let activeOverload: { job: OverloadJob; gen: ReturnType<typeof detachOverloadedGen>; spentMs: number; seq0: number; t0: number; slices: number; stale: StaleCheck } | null = null;
/** Obszar analizy przeciążeń w komórkach: okno + zasięg zalewania (`OVERLOAD_REACH_BLOCKS` bloków po 2 komórki). */
const overloadArea = (w: Bounds): Bounds => {
  const R = OVERLOAD_REACH_BLOCKS * 2;
  return { i0: Math.max(0, w.i0 - R), j0: Math.max(0, w.j0 - R), k0: Math.max(0, w.k0 - R), i1: Math.min(field.nx - 1, w.i1 + R), j1: Math.min(field.ny - 1, w.j1 + R), k1: Math.min(field.nz - 1, w.k1 + R) };
};
/** Trwa plaster analizy przeciążeń (sonda oderwania wie, że wycięcie pochodzi z tej analizy). */
let overloadSlice = false;
/**
 * Kontekst analizy przeciążeń do raportu oderwania (LOG-T2): okno, zasięg zalewania, czas od startu, liczba plastrów (klatek) i zmiany pola
 * w obszarze analizy (okno + zasięg) oraz na samej bryle od startu analizy do wycięcia. Zmiany ≠ 0 znaczą, że przekrój liczono na innym stanie pola.
 */
function overloadAnalysis(ov: NonNullable<typeof activeOverload>, piece: Bounds): object {
  const w = ov.job.b, R = OVERLOAD_REACH_BLOCKS * 2, area = overloadArea(w);
  const now = performance.now();
  const fmt = (e: ReturnType<typeof editLog.since>) => ({ count: e.count, lowCount: e.lowCount, union: e.union, truncated: e.truncated, first: e.first.map((x) => ({ agoMs: Math.round(now - x.t), low: x.low, b: x.b })) });
  return {
    path: "detachOverloadedGen", window: { ...w }, reachCells: R, area, startedAgoMs: Math.round(now - ov.t0), slices: ov.slices, spentMs: +ov.spentMs.toFixed(1), rescans: ov.stale.rescans,
    editsInArea: fmt(editLog.since(ov.seq0, area)), editsOnPiece: fmt(editLog.since(ov.seq0, piece)),
  };
}
const OVERLOAD_BUDGET_MS = 3;
function processOverload(ms: number): void {
  if (!activeOverload) {
    const job = overloadQueue[0];
    if (!job || performance.now() < job.due) return;
    overloadQueue.shift();
    // Zmiany materiału na kawałku i jego przekroju od startu ostatniego skanu (dziennik `editLog`): analiza liczy przekroje od nowa (LOG-T2, T2b).
    let scanSeq = editLog.seq;
    const stale: StaleCheck = { rescans: 0, gaveUp: false, restart: () => { scanSeq = editLog.seq; }, changed: (pb) => {
      const e = editLog.since(scanSeq, pb, 0);
      return e.count > 0 || e.truncated;
    } };
    activeOverload = { job, gen: detachOverloadedGen(field, job.b, materials, (r) => { if (!(r.kind === "dust" && r.points === 0)) holdCut(r.bounds); }, `przeciążenie po ${job.e.blast ? "wybuchu" : "trafieniu"}`, stale), spentMs: 0, seq0: editLog.seq, t0: performance.now(), slices: 0, stale };
  }
  const t0 = performance.now();
  activeOverload.slices++;
  overloadSlice = true;
  let r: IteratorResult<void, DetachResult[]>;
  try {
    r = activeOverload.gen.next();
    while (!r.done && performance.now() - t0 < ms) r = activeOverload.gen.next();
  } finally {
    overloadSlice = false;
  }
  activeOverload.spentMs += performance.now() - t0;
  if (!r.done) return;
  const { job, spentMs, stale } = activeOverload;
  activeOverload = null;
  if (stale.rescans > 0) note(`analiza przeciążeń: pole zmieniło się w trakcie, przekroje liczone od nowa ${stale.rescans}×${stale.gaveUp ? "; porzucona, ponowienie za 0,5 s" : ""}`);
  if (stale.gaveUp) overloadQueue.push({ ...job, due: performance.now() + 500 });
  const found = r.value;
  spawnDetached(found, job.e);
  lastDetachMs = spentMs;
  debug.record({
    at: performance.now(), ms: lastDetachMs, bounds: job.b,
    results: found.map((r) => {
      if (r.kind === "dust") return { kind: "pył" as const, mass: 0, ratio: 0, center: r.center, normal: null };
      const n = r.neck ?? r.failed;
      return { kind: r.neck ? ("zawias" as const) : ("odpada" as const), mass: r.fragment.mass, ratio: n?.ratio ?? 0, center: n?.center ?? { x: r.fragment.origin.x, y: r.fragment.origin.y, z: r.fragment.origin.z }, normal: n?.normal ?? null, neck: n };
    }),
  });
}

// Kawałek wiszący na wąskim przekroju: ruchome ciało na zawiasie; zachowanie wg materiału (`joint` w data/materials.json).
function hingeFragment(frag: Parameters<typeof fragments.add>[0], neck: NonNullable<Extract<ReturnType<typeof detachFloating>[number], { kind: "fragment" }>["neck"]>): void {
  const mat = matByIdx(neck.materialIdx);
  const joint = mat?.joint ?? { mode: "brittle" as const, omega: 50 };
  const holdMPa = mat?.holdMPa ?? 0.3;
  const pv = neck.center;
  fragments.addHinged(frag, {
    neck,
    mode: joint.mode,
    omega: joint.omega,
    damping: (joint as { damping?: number }).damping,
    youngPa: (joint as { youngGPa?: number }).youngGPa ? ((joint as { youngGPa?: number }).youngGPa as number) * 1e9 : undefined,
    holdPa: fieldStrengthPa(mat, neck.grain, neck.normal, neck.damage),
    compPa: fieldCompStrengthPa(mat, neck.grain, neck.normal, neck.damage),
    friction: mat?.friction,
    yieldPa: (joint.yieldMPa ?? holdMPa * 0.3) * 1e6,
    ultimatePa: ((joint as { ultimateMPa?: number }).ultimateMPa ?? (joint.yieldMPa ?? holdMPa * 0.3) * DEFAULT_ULTIMATE_RATIO) * 1e6,
    maxBend: joint.maxBendRad ?? 0.6,
    // Zawias trzyma, dopóki wokół przekroju jest materiał (zniszczony przekrój zwalnia kawałek).
    probe: { kind: "around", at: { x: pv.x, y: pv.y, z: pv.z }, r: 3, min: 3 },
  });
}
fragments.onJointBreak = (at, materialIdx) => {
  const m = matByIdx(materialIdx);
  debris.burst(at.clone(), new THREE.Vector3(0, 1, 0), debrisSpec(m?.fracture), colorOf(materialIdx), 200);
};

/**
 * Wycięcie atomowe (D4/D5): węzły kawałka znikają z pola w etapie odrywania, a ciało powstaje później (kolejka `spawnQueue`, siatka dużego
 * ciała w plastrach). Do tej chwili chunki świata obejmujące wycięcie są zablokowane (`ChunkManager.hold`), więc materiał widać w starej siatce
 * świata, a nie dziurę. Blokady wiszą na obiekcie `bounds` wyniku odrywania; zdejmuje je zadanie tworzenia ciała, gdy ciało ma siatkę.
 */
const cutHolds = new Map<object, number[][]>();
function holdCut(b: FieldBounds, key: object = b): void {
  const list = cutHolds.get(key) ?? [];
  list.push(chunks.hold(b));
  cutHolds.set(key, list);
}
function moveCutHold(from: object, to: object): void {
  const list = cutHolds.get(from);
  if (!list) return;
  cutHolds.delete(from);
  cutHolds.set(to, [...(cutHolds.get(to) ?? []), ...list]);
}
function releaseCut(key: object): void {
  const list = cutHolds.get(key);
  if (!list) return;
  cutHolds.delete(key);
  for (const t of list) chunks.release(t);
}
/** Obwiednia węzłów z listy indeksów pola (do blokady przed wycięciem w plastrach). */
function nodeBounds(nodes: ArrayLike<number>): FieldBounds {
  let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -Infinity, j1 = -Infinity, k1 = -Infinity;
  const nx = field.nx, nxy = field.nx * field.ny;
  for (let n = 0; n < nodes.length; n++) {
    const q = nodes[n]!, i = q % nx, j = Math.floor(q / nx) % field.ny, k = Math.floor(q / nxy);
    if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
  }
  return { i0, j0, k0, i1, j1, k1 };
}
/** Wyniki odrywania z blokadą chunków do czasu utworzenia ich ciał (kolejka `spawnQueue`). */
function heldResults(results: ReturnType<typeof detachFloating>): ReturnType<typeof detachFloating> {
  for (const r of results) if (!(r.kind === "dust" && r.points === 0)) holdCut(r.bounds);
  return results;
}

/** Od tylu węzłów podział kawałka na spójne części idzie w plastrach. */
const BIG_PIECE_POINTS = 60_000;
function spawnDetached(results: ReturnType<typeof detachFloating>, e: OverloadJob["e"], queued = false): void {
  // Najbliżej środka najpierw: kawałki pojawiają się od miejsca wybuchu (przy kolejce bez kolejki kolejność nie ma znaczenia).
  const ordered = queued ? [...results].sort((a, b) => dist2(a.bounds, results) - dist2(b.bounds, results)) : results;
  for (const r of ordered) {
    if (r.kind === "dust" && r.points === 0) {
      // Wszystko zniknęło, zanim doszło do wycięcia (wybuch lub inne wycinanie w międzyczasie). Blokada mogła tu trafić przez `moveCutHold`
      // (wycięcie w plastrach: blokada wstępna przeniesiona na wynik), więc zdejmujemy ją od razu; bez tego wisiała 10 s i chunk się nie przebudowywał.
      releaseCut(r.bounds);
      continue;
    }
    let parts: Fragment[] | undefined; // duża bryła podzielona na spójne części w plastrach
    const task = (): void => {
      visibleChange(r.kind === "fragment" ? (r.neck ? "odrywanie: kawałek na zawiasie" : "odrywanie: swobodny kawałek") : "odrywanie: pył", r.kind === "fragment" ? `${r.fragment.mass.toFixed(1)} kg${e.blast ? " (wybuch)" : ""}` : `${r.points} węzłów`);
      chunks.markBounds(r.bounds);
      const idBefore = fragments.lastAddedId;
      try { makeBody(); } finally {
        // Blokada chunków świata trwa, dopóki ciało nie ma siatki (D5); pył i nieudane ciało zdejmują ją od razu.
        const id = fragments.lastAddedId;
        if (r.kind === "fragment" && id !== null && id !== idBefore) fragments.whenMeshed(id, () => releaseCut(r.bounds));
        else releaseCut(r.bounds);
      }
    };
    const makeBody = (): void => {
      if (r.kind === "fragment" && r.neck) {
        hingeFragment(r.fragment, r.neck);
      } else if (r.kind === "fragment") {
        if (e.blast) {
          // Wybuch: pęd od fali tym samym wzorem co dla ciał w jej zasięgu (zależy od masy, przekroju i odległości od ładunku).
          const c = new THREE.Vector3(e.blast.center.x, e.blast.center.y, e.blast.center.z);
          const tA = performance.now();
          fragments.addFromBlast(r.fragment, c, e.blast.energyJ, (a, b, self) => blastShield(a, b, e.blast!.energyJ, self), parts);
          // Pęd od fali przychodzi dopiero z ciałem: opóźnienie od detonacji (cel ok. 0,1 s; dziś 0,5–3 s, optymalizacja D8).
          if (lastDetonationAt > 0) spawnDelays.push(+((performance.now() - lastDetonationAt) / 1000).toFixed(3));
          if (spawnDelays.length > 500) spawnDelays.splice(0, spawnDelays.length - 500);
          if (lastDetonationAt > 0) extreme("wybuch: opóźnienie detonacja → ciało kawałka [s]", (performance.now() - lastDetonationAt) / 1000, 0, 0.3, () => ({ mass: +r.fragment.mass.toFixed(1), spawnQueue: spawnQueue.length, work: work.length, overloadQueue: overloadQueue.length }));
          if (performance.now() - tA > 8) note(`kawałek z wybuchu (${r.fragment.mass.toFixed(1)} kg, pole ${r.fragment.field.nx}×${r.fragment.field.ny}×${r.fragment.field.nz}): addFromBlast ${(performance.now() - tA).toFixed(0)} ms`);
        } else {
          // Kawałek dostaje część pędu pocisku (niewiele: pocisk jest lekki), ograniczoną do kilku m/s.
          const speed = Math.min(1.5, Math.sqrt((2 * 0.08 * e.result.energyDeposited) / r.fragment.mass));
          fragments.add(r.fragment, new THREE.Vector3(e.dir.x, e.dir.y, e.dir.z).multiplyScalar(speed), undefined, parts);
        }
      } else {
        const m = matByIdx(r.materialIdx);
        const at = new THREE.Vector3(r.center.x, r.center.y, r.center.z);
        debris.burst(at, new THREE.Vector3(0, 1, 0), debrisSpec(m?.fracture), colorOf(r.materialIdx), 300);
        // Szkło rozsypane na drobnicę (hartowane): kostki zostają leżeć na ziemi, a nie znikają jak pył.
        if (m?.fracture === "shatter") debris.cullet(at, r.points, colorOf(r.materialIdx), Math.max(0.03, Math.cbrt(r.points) * field.cell * 0.5));
      }
    };
    if (queued && r.kind === "fragment" && !r.neck && r.fragment.points > BIG_PIECE_POINTS) spawnQueue.push(() => stepGen(fragments.connectedFragmentsGen(r.fragment), (ps) => { parts = ps; spawnQueue.unshift(task); }));
    else if (queued) spawnQueue.push(task);
    else task();
  }
}
// Odległość do punktu wybuchu: środek granic wyniku względem środka wszystkich (pomocnicze do kolejności).
function dist2(b: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }, all: ReturnType<typeof detachFloating>): number {
  let cx = 0, cy = 0, cz = 0;
  for (const r of all) { cx += (r.bounds.i0 + r.bounds.i1) / 2; cy += (r.bounds.j0 + r.bounds.j1) / 2; cz += (r.bounds.k0 + r.bounds.k1) / 2; }
  cx /= all.length; cy /= all.length; cz /= all.length;
  return ((b.i0 + b.i1) / 2 - cx) ** 2 + ((b.j0 + b.j1) / 2 - cy) ** 2 + ((b.k0 + b.k1) / 2 - cz) ** 2;
}

// --- pętla ---
const REBUILD_BUDGET_MS = 4;
const REBUILD_BUDGET_LOAD_MS = 60;
/** W trakcie wybuchu przebudowa dostaje więcej czasu, żeby krater na ekranie nadążał za frontem fali. */
const REBUILD_BUDGET_BLAST_MS = 7;
let last = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 0;
let worstWindow = 0;
let worstAge = 0;
let worstMs = 0; // najdłuższa klatka z ostatnich ~2 s (skoki widać tu, nie w średnim FPS)
function frame(now: number): void {
  requestAnimationFrame(frame); // najpierw: wyjątek w etapie nie może zatrzymać pętli
  frameStart();
  const workStart = performance.now();
  const intervalMs = now - last;
  const dt = Math.min(intervalMs / 1000, 0.1);
  last = now;
  advanceGameClock(dt);
  fpsAcc += dt;
  fpsFrames++;
  worstWindow = Math.max(worstWindow, dt * 1000);
  worstAge += dt;
  if (worstAge >= 2) {
    worstMs = worstWindow;
    worstWindow = 0;
    worstAge = 0;
  }
  if (fpsAcc >= 0.5) {
    fps = fpsFrames / fpsAcc;
    fpsAcc = 0;
    fpsFrames = 0;
  }

  guard("wczytywanie mapy", updateLoading);
  guard("bryły dla postaci", () => bodySolids.set(fragments.solids()));
  guard("dźwięk: upadki brył", () => { for (const l of landings.update(bodySolids.list, dt)) { audio.land(l.at, matByIdx(l.materialIdx), l.massKg, l.energyJ); if (l.energyJ > SENSES_CFG.noiseM.rubbleMinJ) dungeon?.noise(l.at, Math.min(SENSES_CFG.noiseM.explosion, SENSES_CFG.noiseM.rubblePerSqrtJ * Math.sqrt(l.energyJ))); } });
  if (!ui.paused && !ui.menu.open) guard("ruch gracza", () => {
    const dead = !!dungeon?.active && !dungeon.health.alive;
    if (dead) player.stand(); else stanceKeys();
    player.lie = dead ? 1.3 : 0;
    if (mapFile.base === "valley" && (!valley.ready || valley.crew)) { if (valley.crew) { valley.crewAim(yaw, pitch); camera.position.copy(valley.crewEye()); } return; }
    player.update(field, keys, yaw, dt, { fly: editor.active, frozen: dead });
  });
  camera.rotation.set(pitch, yaw, player.roll, "YXZ");
  guard("dźwięk: słuchacz", () => audio.setListener(camera.position, forward(), new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)));
  fx.applyShake(camera);
  guard("edytor", () => editor.update());

  // Lot pocisków; każde dotarcie do powierzchni zadaje zniszczenia, a chunki przebudowujemy raz na klatkę.
  dirtyFrame = false;
  const sdt = ui.paused ? 0 : debug.simDt(dt); // menu pauzy (Esc); pauza / krok / skala czasu w trybie debugowania
  guard("odłamki głowicy", processFragments);
  guard("pociski", () => projectiles.update(sdt, (e, ammo, owner) => guard("trafienie pocisku", () => projectileImpact(e, ammo, owner)), flightHooks));
  // Przejezdność liczy się przed skutkami wybuchu, więc bierze to, co zostało z limitu w poprzedniej klatce.
  const navMs = budget.grant("przejezdność", 3, 1.5, 4);
  budget.begin();
  if (fragReleases.length > 0) guard("odłamki: odrywanie", () => { budget.run("odłamki", FRAG_RELEASE_MS, processFragReleases, 1.5, 1); });
  guard("granaty", () => { if (grenades.update(sdt, handPoint)) viewmodel.throwing.drop(); });
  guard("granaty: podgląd toru", updateGrenadeArc);
  if (!ui.menu.open && sdt > 0) guard("bryły: uderzenia w gracza", () => strikePlayer(sdt));
  guard("broń z ekwipunku", checkWeapon);
  guard("dolina", () => { if (!valley.ready) return; valley.update(dt, ui.menu.open ? 0 : sdt); followSun(); });
  guard("lochy", () => dungeon?.update(dt, ui.menu.open ? 0 : sdt, navMs)); // menu (także ekran startowy) zatrzymuje zombie
  // Wybuchy: front fali w budżecie czasu, krater rośnie z klatki na klatkę (zmienione chunki znaczymy od razu).
  // Kilka wybuchów naraz dzieli ten sam limit (dawniej każdy brał pełne 3 ms).
  const frontMs = budget.grant("front", BLAST_STEP_MS, 1.5, 0) / Math.max(1, blasts.length), frontAt = performance.now();
  for (let n = blasts.length - 1; n >= 0; n--) {
    const run = blasts[n]!;
    if (run.field !== field) { blasts.splice(n, 1); continue; }
    const ok = guard("front wybuchu", () => {
      const b = run.job.step(frontMs);
      if (b) {
        // Chunki z usuniętym materiałem (krater) mają pierwszeństwo; zmiana samego odcienia (uszkodzenia) czeka na ich przebudowę.
        // Tylko kostki, w których coś się zmieniło (`takeTiles`): obwiednia całego kroku oznaczała kilka razy więcej chunków i kopiowała je do fizyki.
        for (const t of run.job.takeTiles()) chunks.markBounds(t.b, !t.removed);
        if (run.job.lastRemoved) {
          chunks.focusOn(run.job.lastRemoved);
          run.pendingRemoved = unionBounds(run.pendingRemoved, run.job.lastRemoved);
        }
        beams.damaged(b);
        dirtyFrame = true;
      }
    });
    // Bryły odcięte od gruntu frontem fali odpadają na bieżąco (co AUDIT_STEP_MS), a nie wszystkie naraz po końcu wybuchu.
    if (ok && run.pendingRemoved && !run.job.done && performance.now() >= run.nextAudit) {
      const pb = run.pendingRemoved;
      run.pendingRemoved = null;
      run.nextAudit = performance.now() + AUDIT_STEP_MS;
      guard("wybuch: wiszące bryły na froncie fali", () => auditRegion(pb, { center: run.center, energyJ: run.energy }, false));
    }
    if (!ok) { blasts.splice(n, 1); continue; } // wybuch z błędem porzucamy (bez tego wywalałby się w każdej klatce)
    if (run.job.done) {
      guard("koniec wybuchu", () => finishBlast(run));
      blasts.splice(n, 1);
    }
  }
  // Wybuchy w polach ciał: ten sam budżet co front w polu świata, przed kolejką następstw (LOG-T3).
  budget.spend(performance.now() - frontAt);
  const tb = performance.now();
  while (bodyBlasts.length > 0 && performance.now() - tb < BLAST_STEP_MS) {
    const job = bodyBlasts[0]!;
    let more = false;
    if (!guard("wybuch w ciele", () => { more = job() === false; })) more = false; // błąd: zadanie porzucamy
    if (!more) bodyBlasts.shift();
  }
  // Następstwa: jeden etap na klatkę, potem tworzenie oderwanych kawałków w budżecie czasu.
  // Etapy następstw w budżecie czasu (co najmniej jeden na klatkę): wycinanie wielu małych brył rozkłada się na klatki.
  extreme("kolejka następstw [etapy]", work.length, 0, 600, () => ({ work: work.length, spawnQueue: spawnQueue.length, overloadQueue: overloadQueue.length }));
  extreme("kolejka tworzenia kawałków", spawnQueue.length, 0, 300, () => ({ work: work.length, spawnQueue: spawnQueue.length }));
  budget.spend(performance.now() - tb);
  const tw = performance.now(), workMs = work.length > 0 ? budget.grant("następstwa", work.length > WORK_BACKLOG ? WORK_BUDGET_BACKLOG_MS : WORK_BUDGET_MS, 1.5, 0) : 0;
  do {
    const stage = work.shift();
    if (!stage) break;
    timedItem("etap następstw", stage);
  } while (work.length > 0 && performance.now() - tw < workMs);
  budget.spend(performance.now() - tw);
  if (spawnQueue.length > 0) budget.run("kawałki", SPAWN_BUDGET_MS, (ms) => {
    const ts = performance.now();
    do timedItem("tworzenie kawałka", spawnQueue.shift()!); while (spawnQueue.length > 0 && performance.now() - ts < ms);
  }, 1.5, 1);
  // Pociski wbite w materiał, który zniknął, spadają. Materiał znika też później (kruszenie, odrywanie, przeciążenia), poza
  // klatką trafienia, więc oprócz klatek ze zmianą sprawdzamy podparcie okresowo (tanie: pocisków w ścianach jest niewiele).
  if (dirtyFrame || performance.now() - lastSupportCheck > SUPPORT_CHECK_MS) {
    guard("podparcie pocisków", () => projectiles.checkSupport());
    lastSupportCheck = performance.now();
  }
  // Przebudowa z budżetem czasu: duży strzał (np. przez ścianę) rozkłada się na kilka klatek zamiast jednej długiej.
  if (chunks.pending > 0) {
    guard("przebudowa chunków", () => {
      // Wczytanie sceny (setki chunków naraz): duży budżet na klatkę, żeby świat pojawił się w sekundę, nie w minutę; strzały: mały.
      const loading = loadGate.covered || (bulkLoad && chunks.pending > 60);
      if (chunks.pending <= 60) bulkLoad = false;
      const t0 = performance.now();
      lastRebuild = chunks.rebuildDirty(loading ? REBUILD_BUDGET_LOAD_MS : budget.grant("siatki", blasts.length > 0 || work.length > 0 || spawnQueue.length > 0 ? REBUILD_BUDGET_BLAST_MS : REBUILD_BUDGET_MS, 2, 0));
      if (!loading) budget.spend(performance.now() - t0);
      shadowDirty = true;
      if (lastRebuild.chunks > 0) visibleChange("siatka chunków", `${lastRebuild.chunks} chunków w ${lastRebuild.ms.toFixed(0)} ms, czeka ${chunks.pending}`);
    });
  }
  guard("ogień", () => stepFire(sdt));
  guard("odłamki", () => debris.update(sdt));
  guard("eksplozje", () => explosions.update(sdt));
  guard("pył i dym", () => dust.update(sdt));
  guard("efekty trafień", () => fx.update(sdt, ui.paused ? 0 : dt, showTracers ? projectiles.heads() : []));
  if (activeOverload || overloadQueue.length > 0) guard("analiza przeciążeń", () => { budget.run("przeciążenia", OVERLOAD_BUDGET_MS, processOverload, 2); });
  guard("stos cegieł", spawnPileStep);
  guard("fala: panele ścienne", processAirPanels);
  if (airWaves.length > 0) guard("fala w powietrzu", () => { budget.run("fala", AIR_WAVE_MS, processAirWaves, 1.5, 1); });
  guard("ciała sztywne", () => {
    const t0 = performance.now();
    fragments.update(sdt);
    const t1 = performance.now();
    physClient?.frame(fragments, sdt, camera.position);
    const ms = performance.now() - t0;
    if (physClient && ms > 40) note(`fizyka w workerze: etap ciał ${ms.toFixed(0)} ms (siatki i łańcuchy lalki ${(t1 - t0).toFixed(0)} ms, wynik kroku ${(performance.now() - t1).toFixed(0)} ms)`);
    solverMs = solverMs * 0.9 + ms * 0.1;
    solverWorst = Math.max(ms, solverWorst * 0.995);
  });
  guard("audyt wiszącego materiału", runAudit);
  guard("belki", () => beams.update());

  guard("broń w kadrze", () => {
    viewmodel.select(currentWeapon().id);
    viewmodel.visible = !editor.active && !valley.crew && valleyZoom() === 1;
    if (viewmodel.throwing.active && !ui.paused && !keys.has("KeyG") && !holdThrow) viewmodel.throwing.release(rmb);
    const aiming = ((rmb && locked && !uiFree()) || viewmodel.debugAim) && !viewmodel.throwing.active;
    const speed = dt > 0 ? Math.hypot(camera.position.x - lastCamPos.x, camera.position.z - lastCamPos.z) / dt : 0;
    lastCamPos.copy(camera.position);
    viewmodel.anim.loaded = (magazines.get(currentWeapon().id) ?? 0) > 0;
    viewmodel.update(ui.paused ? 0 : dt, { aiming, speed, lookYaw, lookPitch });
    lookYaw = 0; lookPitch = 0;
    // Celowanie: pole widzenia zwężone o powiększenie broni (tan(fov/2) / zoom), krzyżyk znika.
    const a = viewmodel.anim.ads, e = a * a * (3 - 2 * a);
    const z = valleyZoom() > 1 ? valleyZoom() : 1 + (viewmodel.zoom - 1) * e;
    const fov = (2 * Math.atan(Math.tan((baseFov * Math.PI) / 360) / z) * 180) / Math.PI;
    if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    const cross = document.getElementById("cross");
    if (cross) cross.style.opacity = String(!ui.settings.showCross ? 0 : viewmodel.visible ? 1 - e : 1);
  });
  cooldown -= dt;
  updateRecoil(dt);
  if (valley.crew) { if (firing && !loadGate.paused) valley.crewFire(); }
  else if (firing && !loadGate.paused && cooldown <= 0 && !ui.choice.open && valleyZoom() === 1) pullTrigger();


  guard("debug", () => debug.update(dt));
  if (loadGate.rendering) guard("render", () => { // pod zasłoną wczytywania czas idzie na siatki
    // Mapa cieni jest statyczna, a jej przerysowanie to cała mapa (miliony trójkątów): odświeżamy ją najwyżej kilka razy na sekundę.
    const now = performance.now();
    if (shadowDirty && now - lastShadowAt >= SHADOW_MIN_INTERVAL_MS) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      lastShadowAt = now;
    }
    const shadowWas = renderer.shadowMap.needsUpdate;
    const t0 = performance.now();
    if (drawTest.hidden) for (const g of fragments.groups) g.visible = false;
    const fxHid = drawTest.fxHidden ? fxObjects() : [];
    for (const o of fxHid) o.visible = false;
    projectiles.cullTiny(camera.position, (renderer.domElement.height * upscaler.scale) / THREE.MathUtils.degToRad(camera.fov));
    gpuTimer.begin();
    // Broń w kadrze: w tym samym buforze HDR co świat, przed AO, bloomem i krzywą filmową; bez efektów obrazu na płótnie po FSR.
    const drawn = upscaler.render(renderer, scene, camera, () => viewmodel.render(renderer, camera, sun, upscaler.post.lights, true));
    lastRender = { calls: drawn.calls, triangles: drawn.triangles, shadow: shadowWas };
    if (!upscaler.postOn) viewmodel.render(renderer, camera, sun, upscaler.post.lights, false);
    const gpuSeen = gpuTimer.samples;
    gpuTimer.end();
    if (gpuTimer.samples !== gpuSeen && gpuTimer.ms !== null) perfGpu(gpuTimer.ms);
    if (drawTest.hidden) for (const g of fragments.groups) g.visible = true;
    for (const o of fxHid) o.visible = true;
    renderMs = performance.now() - t0;
    if (renderMs > 120) note(`render ${renderMs.toFixed(0)} ms (cienie ${shadowWas ? "przerysowane" : "bez zmian"}, wywołania ${renderer.info.render.calls}, trójkąty ${renderer.info.render.triangles})`);
  });
  guard("dolina: panel", () => valleyPanel.update(valley.ready && !ui.menu.open ? valley.panel(valleyZoom()) : null));
  guard("przejścia sektorów", updateExits);
  guard("minimapa", updateMinimap);
  guard("HUD", () => {
    const w = currentWeapon(), b = bag();
    ui.hud.updateVitals(editor.active ? null : dungeon?.vitals(ui.settings.showDetect) ?? null, ui.settings.showStatus);
    ui.frame(intervalMs, performance.now() - workStart, renderMs, { ammoIdx, ammo: AMMO[ammoIdx]!, weapon: w, rounds: magazines.get(w.id) ?? 0, reloadLeft, reloadS: perk("reload", w.reloadS), noReload, reserve: b?.reserve(w.caliber), grenade: { name: GRENADE_CFG.name, count: b?.grenades, inHand: viewmodel.throwing.active, fuzeS: grenades.handFuzeS, arc: ui.settings.grenadeArc } });
  });
}
let lastRender = { calls: 0, triangles: 0, shadow: false } as { calls: number; triangles: number; shadow: boolean };
const gpuTimer = new GpuTimer(renderer.getContext());
// Raport `frame`: co rysowała poprzednia klatka (świat bez broni w kadrze), czas GPU i liczby obiektów (rozbicie „reszty” klatki).
setFrameExtra(() => ({
  gpuMs: gpuTimer.ms === null ? (gpuTimer.available ? "w toku" : "brak rozszerzenia") : +gpuTimer.ms.toFixed(1), gpuAgeFrames: gpuTimer.age,
  renderCpuMs: +renderMs.toFixed(1), pixels: [renderer.domElement.width, renderer.domElement.height], pixelRatio: +renderer.getPixelRatio().toFixed(2), renderScale: ui.settings.resolutionScale, calls: lastRender.calls, triangles: lastRender.triangles, shadowRedrawn: lastRender.shadow,
  geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length ?? null,
  sceneObjects: sceneObjectCount(), bodies: fragments.count, debris: debris.count, dust: dust.count,
  ...triangleSplit(), test: Object.values(drawTest).some(Boolean) || TERRAIN_TEX_UNIFORMS.uGpuTest.value.lengthSq() > 0 ? { ...drawTest, shader: TERRAIN_TEX_UNIFORMS.uGpuTest.value.toArray() } : undefined, crackRangeM: TERRAIN_TEX_UNIFORMS.uCrackRange.value, normRangeM: TERRAIN_TEX_UNIFORMS.uNormRange.value,
}));
/**
 * Trójkąty brył i reszty sceny: wszystkie i w polu widzenia (po kuli otaczającej siatki), plus liczba siatek brył w widoku i ile z nich
 * jest małych na ekranie (promień < 1% odległości: kandydaci do rzadszej siatki). Przechodzi całe drzewo: tylko do raportów.
 */
function triangleSplit(): Record<string, number> {
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const bodyGroups = new Set(fragments.groups);
  const out = { bodyTris: 0, bodyTrisInView: 0, bodyMeshesInView: 0, bodyMeshesTiny: 0, otherTris: 0, otherTrisInView: 0, terrainTrisInView: 0, terrainMeshesInView: 0 } as Record<string, number> & { bodyTris: number; bodyTrisInView: number; bodyMeshesInView: number; bodyMeshesTiny: number; otherTris: number; otherTrisInView: number; terrainTrisInView: number; terrainMeshesInView: number };
  const top = new Map<THREE.Object3D, string>();
  scene.children.forEach((o, i) => top.set(o, o === chunks.group ? "terrain" : o.name || `${o.type}${i}`));
  const sphere = new THREE.Sphere();
  const visit = (o: THREE.Object3D, inBody: boolean, cat: string): void => {
    if (!o.visible) return;
    const body = inBody || bodyGroups.has(o);
    cat = top.get(o) ?? cat;
    if (o instanceof THREE.BatchedMesh) {
      // Wspólny bufor chunków: trójkąty z części w widoku, nie z całego bufora.
      const v = chunks.solidsInView(frustum);
      out.terrainTrisInView += v.tris; out.terrainMeshesInView += v.parts; out.otherTris += chunks.triangles; out.otherTrisInView += v.tris;
    } else if (o instanceof THREE.Mesh && o.geometry) {
      const g = o.geometry as THREE.BufferGeometry;
      const tris = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
      if (!g.boundingSphere) g.computeBoundingSphere();
      sphere.copy(g.boundingSphere!).applyMatrix4(o.matrixWorld);
      const inView = frustum.intersectsSphere(sphere);
      if (body) {
        out.bodyTris += tris;
        if (inView) {
          out.bodyTrisInView += tris;
          out.bodyMeshesInView++;
          if (sphere.radius < 0.01 * sphere.center.distanceTo(camera.position)) out.bodyMeshesTiny++;
        }
      } else {
        out.otherTris += tris;
        if (inView) {
          out.otherTrisInView += tris;
          // Rozbicie reszty: teren (chunki) osobno, pozostałe wg obiektu najwyższego poziomu (pył, odłamki, efekty, stoiska).
          if (cat === "terrain") { out.terrainTrisInView += tris; out.terrainMeshesInView++; }
          else { const k = `inView:${cat}:${(o.material as THREE.Material).type}`; out[k] = (out[k] ?? 0) + Math.max(tris, 1); }
        }
      }
    }
    for (const c of o.children) visit(c, body, cat);
  };
  visit(scene, false, "scene");
  return out;
}
/**
 * Pomiar GPU (devtools): te same ujęcie, kolejne warianty rysowania (części shadera terenu, cienie, materiał, bryły, efekty),
 * mediana czasu GPU z ok. 15 pomiarów na wariant po rozgrzewce (nowy wariant shadera kompiluje się w pierwszych klatkach).
 * Wynik: okruszek, konsola i `logs/crash-*-bench.json`.
 */
let benchRunning = false;
async function gpuBench(): Promise<void> {
  if (benchRunning || !gpuTimer.available) { note(gpuTimer.available ? "pomiar GPU już trwa" : "pomiar GPU: brak rozszerzenia czasu GPU"); return; }
  benchRunning = true;
  const U = TERRAIN_TEX_UNIFORMS;
  const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
  const measure = async (): Promise<{ medianMs: number; n: number; fps: number }> => {
    for (let i = 0; i < 12; i++) await nextFrame(); // rozgrzewka: kompilacja wariantu, wyrównanie
    const v: number[] = [];
    let seen = gpuTimer.samples;
    const t0 = performance.now();
    let frames = 0;
    while (v.length < 11 && frames < 70) {
      await nextFrame();
      frames++;
      if (gpuTimer.samples !== seen && gpuTimer.ms !== null) { seen = gpuTimer.samples; v.push(gpuTimer.ms); }
    }
    v.sort((a, b) => a - b);
    return { medianMs: +(v[v.length >> 1] ?? NaN).toFixed(2), n: v.length, fps: +((frames * 1000) / (performance.now() - t0)).toFixed(1) };
  };
  const texs = (): THREE.Texture[] => [U.uColorArr.value, U.uNormArr.value, U.uRoughArr.value];
  const aniso0 = texs()[0]!.anisotropy;
  const setAniso = (a: number) => { for (const t of texs()) { t.anisotropy = a; t.needsUpdate = true; } };
  const setShadows = (on: boolean) => chunks.group.traverse((o) => { if (o instanceof THREE.Mesh) o.receiveShadow = on; });
  const variants: Array<[string, () => void, () => void]> = [
    ["bez zmian", () => {}, () => {}],
    ["teren: bez rys", () => { U.uGpuTest.value.x = 1; }, () => { U.uGpuTest.value.x = 0; }],
    ["teren: jeden rzut", () => { U.uGpuTest.value.y = 1; }, () => { U.uGpuTest.value.y = 0; }],
    ["teren: bez map normalnych", () => { U.uGpuTest.value.z = 1; }, () => { U.uGpuTest.value.z = 0; }],
    ["teren: bez plam szumu", () => { U.uGpuTest.value.w = 1; }, () => { U.uGpuTest.value.w = 0; }],
    ["teren: bez tekstur i szumu", () => { U.uGpuTest2.value.y = 1; }, () => { U.uGpuTest2.value.y = 0; }],
    ["teren: światła bez wkładu liczone (jak dawniej)", () => { U.uGpuTest2.value.x = 1; }, () => { U.uGpuTest2.value.x = 0; }],
    ["teren: szum z haszy (jak dawniej)", () => { U.uGpuTest2.value.z = 1; }, () => { U.uGpuTest2.value.z = 0; }],
    ["teren: bez heksagonów", () => { U.uGpuTest2.value.w = 1; }, () => { U.uGpuTest2.value.w = 0; }],
    ["teren: bez cieni", () => setShadows(false), () => setShadows(true)],
    [`teren: anizotropia 4 (jest ${aniso0})`, () => setAniso(4), () => setAniso(aniso0)],
    ["teren: anizotropia 2", () => setAniso(2), () => setAniso(aniso0)],
    ["teren: anizotropia 1", () => setAniso(1), () => setAniso(aniso0)],
    ["teren: prosty materiał", () => chunks.useMaterial(simpleBodyMaterial), () => chunks.useMaterial(terrainMaterial)],
    ["bryły ukryte", () => { drawTest.hidden = true; }, () => { drawTest.hidden = false; }],
    ["efekty ukryte", () => { drawTest.fxHidden = true; }, () => { drawTest.fxHidden = false; }],
    ["bez zmian (kontrola)", () => {}, () => {}],
  ];
  // Pary: przed każdym wariantem pomiar bez zmian (ujęcie, symulacja i zegary karty dryfują o 2–3 ms w ciągu minuty); zysk = różnica w parze.
  const results: Array<{ wariant: string; gpuMs: number; bazaMs: number; zyskMs: number; n: number; fps: number }> = [];
  const draw0 = triangleSplit();
  note("pomiar GPU: start");
  try {
    for (const [name, on, off] of variants.slice(1, -1)) {
      const b = await measure();
      on();
      try {
        const r = await measure();
        results.push({ wariant: name, gpuMs: r.medianMs, bazaMs: b.medianMs, zyskMs: +(b.medianMs - r.medianMs).toFixed(2), n: r.n, fps: r.fps });
      } finally { off(); }
    }
  } finally {
    benchRunning = false;
  }
  results.sort((a, b) => b.zyskMs - a.zyskMs);
  note(`pomiar GPU (zysk względem pomiaru tuż przed): ${results.map((r) => `${r.wariant} ${r.zyskMs} ms`).join("; ")}`);
  console.table(results);
  postBench("pomiar GPU", { results, pixels: [renderer.domElement.width, renderer.domElement.height], pixelRatio: renderer.getPixelRatio(), crackRangeM: TERRAIN_TEX_UNIFORMS.uCrackRange.value, normRangeM: TERRAIN_TEX_UNIFORMS.uNormRange.value, draw: draw0, camera: [camera.position.x, camera.position.y, camera.position.z] });
}

/** Liczba obiektów w scenie (przechodzi całe drzewo: tylko do raportów, nie w każdej klatce). */
function sceneObjectCount(): number {
  let n = 0;
  scene.traverse(() => { n++; });
  return n;
}
function debugStats(): string[] {
  const info = renderer.info;
  const dt = worstMs;
  return [
    `FPS ${fps.toFixed(0)}  najgorsza klatka (2 s) ${dt.toFixed(1)} ms  budżet 120 Hz = 8.3 ms  (HUD: ekran ${ui.meter.reading.refreshHz} Hz, zapas ${ui.meter.reading.headroomMs.toFixed(1)} ms)`,
    `render() ${renderMs.toFixed(1)} ms (CPU)  cienie co ${SHADOW_MIN_INTERVAL_MS} ms najczęściej`,
    `wywołania rysowania ${lastRender.calls}  trójkąty na ekranie ${lastRender.triangles.toLocaleString()}  w chunkach ${chunks.triangles.toLocaleString()}`,
    `geometrie ${info.memory.geometries}  tekstury ${info.memory.textures}  chunków w budowie ${chunks.pending}${chunks.usesWorkers ? ` (workery: ${chunks.workerJobs} siatek, śr. ${(chunks.workerMs / Math.max(1, chunks.workerJobs)).toFixed(1)} ms)` : ""}`,
    `symulacja strzału ${lastSim.toFixed(1)} ms  przebudowa ${lastRebuild.chunks} chunków / ${lastRebuild.ms.toFixed(1)} ms  pełna ${buildMs.toFixed(0)} ms`,
    `analiza nośności ${lastDetachMs.toFixed(1)} ms  kolejka ${overloadQueue.length}  pole ${field.nx}×${field.ny}×${field.nz} (${(field.nx * field.ny * field.nz / 1e6).toFixed(1)} mln komórek, komórka ${(field.cell * 100).toFixed(1)} cm)`,
    `dźwięk ${audio.active ? `głosy ${audio.voiceCount}, pominięte ${audio.dropped}` : "nieaktywny (kliknij w grę)"}  ślady ${fx.decalCount}, łuski ${fx.casingCount}  broń z pliku: ${viewmodel.loadedFromFile.join(", ") || "brak (modele zastępcze)"}`,
    `pociski w locie ${projectiles.active}, wbite ${projectiles.restingCount} (w ciałach ${projectiles.embedded}), odłamki ${debris.count}, ciała ${fragments.count}, strzały ${shots}`,
    `czas sim: ${debug.paused ? "PAUZA" : `x${debug.timeScale.toFixed(2)}`}  amunicja [${ammoIdx + 1}/${AMMO.length}] ${AMMO[ammoIdx]!.name}  magazynek ${magazines.get(currentWeapon().id)}/${currentWeapon().magazine}`,
    `solver ciał: ${solverMs.toFixed(2)} ms/klatkę (najgorsza ${solverWorst.toFixed(1)} ms), ciał ${fragments.count} (w ruchu ${fragments.activeCount}${fragments.slowdown > 0.02 ? `, spowolnienie ${(fragments.slowdown * 100).toFixed(0)}%` : ""})`,
    `lot pocisku: ${visLabel(VIS_SPEEDS[visIdx]!)}   w locie ${projectiles.active}, w ścianach ${projectiles.restingCount}, pyłu ${dust.count}, szukanie oderwań ${lastDetachMs.toFixed(1)} ms`,
    targetStatusLine(),
    ...beams.info().map((b) => `belka ${b.name}: obciążenie ${b.load.toFixed(0)} N  ugięcie ${(b.sag * 1000).toFixed(1)} mm  naprężenie/wytrzymałość ${b.ratio.toFixed(2)}${b.broken ? "  PĘKŁA" : ""}`),
    `kamera ${camera.position.x.toFixed(2)}, ${camera.position.y.toFixed(2)}, ${camera.position.z.toFixed(2)}   ostatni strzał: ${lastShot}`,
  ];
}

// Rozgrzewka: pierwsze użycie każdego rodzaju obiektu kompiluje shader (przycinka w trakcie gry), więc robimy to przy starcie.
{
  const dummies = AMMO.map((a) => {
    const m = createBulletModel(a);
    m.position.copy(camera.position);
    scene.add(m);
    return m;
  });
  addHitMarker({ x: camera.position.x, y: camera.position.y, z: camera.position.z }, "stop");
  debris.burst(camera.position.clone(), new THREE.Vector3(0, 1, 0), debrisSpec("crumble"), [0.5, 0.5, 0.5], 100);
  debris.burst(camera.position.clone(), new THREE.Vector3(0, 1, 0), debrisSpec("ductile"), [0.5, 0.5, 0.5], 100);
  debris.update(0.001);
  dust.smoke(camera.position.clone().add(new THREE.Vector3(0, 0, -2)), new THREE.Vector3(0, 1, 0), 1, 0.01);
  dust.update(0.2); // jeden kłąb w kadrze: kompilacja shadera pyłu przy starcie
  traceGeo.setDrawRange(0, 2);
  fx.warm(camera.position);
  viewmodel.warm(renderer);
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  dust.clear();
  explosions.warm(camera.position);
  for (const m of dummies) scene.remove(m);
  clearTrace();
  debris.clear();
  fx.clear();
}
setSnapshot(() => ({
  shots, ammo: AMMO[ammoIdx]?.name, lastShot, worstFrameMs: Math.round(worstMs),
  blasts: blasts.length, bodyBlasts: bodyBlasts.length, work: work.length, spawnQueue: spawnQueue.length, overloadQueue: overloadQueue.length, chunksPending: chunks.pending, chunksHeld: chunks.held, meshQueue: fragments.meshQueue,
  bodies: fragments.count, bodyKinds: fragments.debugInfo().reduce<Record<string, number>>((m, d) => { m[d.kind] = (m[d.kind] ?? 0) + 1; return m; }, {}), debris: debris.count, projectilesActive: projectiles.active, projectilesResting: projectiles.restingCount,
  camera: [camera.position.x, camera.position.y, camera.position.z].map((v) => +v.toFixed(2)), yaw: +yaw.toFixed(2), pitch: +pitch.toFixed(2),
  field: [field.nx, field.ny, field.nz], scena: mapFile.base, gen: mapFile.gen,
  // Wywołania i trójkąty świata (renderer.info po drugim przebiegu liczy tylko broń w kadrze; dawniej tak trafiało do migawki).
  render: { calls: lastRender.calls, triangles: lastRender.triangles, geometrie: renderer.info.memory.geometries, tekstury: renderer.info.memory.textures, renderMs: +renderMs.toFixed(1), gpuMs: gpuTimer.ms === null ? null : +gpuTimer.ms.toFixed(1) },
  heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576),
  // Z czego składa się sterta (MB): pole mapy z uszkodzeniami, bufory siatek terenu (kopia w JS), ciała. Reszta to śmieci do sprzątnięcia albo coś, co trzyma je kod.
  mem: {
    pole: Math.round((field.dens.byteLength + field.material.byteLength + field.grain.bytes + (field.damage?.bytes ?? 0)) / 1e6),
    odrywanie: Math.round(field.dens.length / 2e6), teren: Math.round(chunks.bufferBytes / 1e6), czesci: chunks.bufferStats.pages, ciala: fragments.memoryMB(),
  },
}));
requestAnimationFrame(frame);

// Do debugowania z konsoli / automatyzacji.
/**
 * Czas gry (suma kroków klatek, każdy ≤ 0,1 s). Testy e2e czekają na czas gry, nie zegar ścienny: przeglądarka wstrzymuje klatki (okno zasłonięte,
 * ciężka karta obok; w dzienniku przerwy 17–113 s) i test czekający `setTimeout` odczytywał wynik, zanim gra go policzyła (L1 200 kg „trzyma, brak ciał”
 * tylko w pełnym przebiegu). Bez klatek przez 180 s zegara ściennego czekanie i tak się kończy (z notatką), żeby test nie wisiał w nieskończoność.
 */
let gameClockMs = 0;
const clockWaiters: Array<{ at: number; done: () => void }> = [];
function advanceGameClock(dt: number): void {
  gameClockMs += dt * 1000;
  for (let i = clockWaiters.length - 1; i >= 0; i--) if (clockWaiters[i]!.at <= gameClockMs) { clockWaiters[i]!.done(); clockWaiters.splice(i, 1); }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => {
  let settled = false;
  const done = (): void => { if (!settled) { settled = true; clearTimeout(cap); r(); } };
  const cap = setTimeout(() => { note(`E2E: brak klatek przez 180 s (czekano ${ms} ms czasu gry)`); done(); }, Math.max(180_000, ms * 4));
  clockWaiters.push({ at: gameClockMs + ms, done });
});
const countSolid = (p: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }): number => {
  let n = 0;
  for (let k = p.k0; k < p.k1; k++) for (let j = p.j0; j < p.j1; j++) for (let i = p.i0; i < p.i1; i++) if (field.dens[field.idx(i, j, k)]! >= ISO_D) n++;
  return n;
};
let glassBase: number[] = [];
const e2eApi: E2EApi = {
  async shoot(o, y, p, ammoId) {
    const idx = AMMO.findIndex((a) => a.id === ammoId);
    if (idx < 0) throw new Error(`nieznana amunicja ${ammoId}`);
    camera.position.set(o.x, o.y, o.z); yaw = y; pitch = p; ammoIdx = idx;
    shoot(true);
    const impacts = lastImpacts;
    await sleep(1500); // zniszczenia i trafienia w cele dzieją się przy dolocie pocisku, następstwa po nim
    return impacts;
  },
  sleep,
  resetTargets,
  targets: targetReport,
  resetGlass() { for (const b of rebuildGlassPanes(field)) chunks.markBounds(b); glassBase = glassPanes().map(countSolid); },
  resetPresets() { for (const b of buildPresets(field)) chunks.markBounds(b); },
  glass(i) {
    const pane = glassPanes()[i]!;
    if (glassBase.length === 0) glassBase = glassPanes().map(countSolid);
    const c = field.cell;
    return { center: { x: ((pane.i0 + pane.i1) / 2) * c, y: ((pane.j0 + pane.j1) / 2) * c, z: pane.k0 * c }, solid: countSolid(pane) / Math.max(1, glassBase[i]!) };
  },
  airBlast(x, y, z, energyJ) { queueAirBlast(new THREE.Vector3(x, y, z), energyJ); },
  async grenade(p, v, fuzeS) {
    const g = grenades.spawn(p, v, { x: 0, y: 0, z: 0 }, fuzeS), live = () => grenades.live.some((l) => l.g === g), t0 = performance.now();
    while (live() && performance.now() - t0 < fuzeS * 4000 + 4000) await sleep(50);
    await sleep(300);
    return { end: { ...g.p }, asleep: g.asleep, exploded: !live() && g.fuzeS <= 0 };
  },
  surfaceZ(x, y) {
    const c = field.cell, i = Math.round(x / c), j = Math.round(y / c);
    for (let k = 0; k < field.nz; k++) if (field.dens[field.idx(i, j, k)]! >= ISO_D && field.material[field.idx(i, j, k)] !== 0 && k * c > 0.5) return k * c;
    return -1;
  },
  ignite: (x, y, z, r) => fire.ignite(x, y, z, r),
  advanceFire(seconds) {
    const ts = fire.timeScale;
    fire.timeScale = 1;
    for (let t = 0; t < seconds; t += 10) fire.step(Math.min(10, seconds - t));
    fire.timeScale = ts;
    let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -Infinity, j1 = -Infinity, k1 = -Infinity;
    for (const q of field.heat?.keys() ?? []) { const i = q % field.nx, j = Math.floor(q / field.nx) % field.ny, k = Math.floor(q / (field.nx * field.ny)); i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); k0 = Math.min(k0, k); k1 = Math.max(k1, k); }
    if (i0 <= i1) chunks.markBounds({ i0, j0, k0, i1, j1, k1 }); // przebarwienie zwęglonych węzłów
  },
  tempAt: (x, y, z) => fire.temperature(field.idx(Math.floor(x / field.cell), Math.floor(y / field.cell), Math.floor(z / field.cell))),
  materialAt: (x, y, z) => { const m = field.material[field.idx(Math.floor(x / field.cell), Math.floor(y / field.cell), Math.floor(z / field.cell))]!; return m ? materialIdFromIndex(m) : "air"; },
  clearFire() { fire.extinguish(); field.heat?.clear(); },
  dropBrick(x, z) {
    const c = field.cell, i = Math.round(x / c), k = Math.round(z / c);
    let top = 0;
    for (let j = field.ny - 1; j >= 0; j--) if (field.dens[field.idx(i, j, k)]! >= ISO_D) { top = (j + 0.5) * c; break; }
    const frag = fragmentFromField(buildBrickBody(), materials);
    const cl = frag.comLocal;
    frag.origin = { x: x - cl.x, y: top + 0.01 - 1.5 * c, z: z - cl.z }; // spód bryły leży 1,5 komórki nad początkiem pola cegły
    fragments.add(frag);
    const info = fragments.debugInfo().at(-1)!;
    return { id: info.id, y: info.com.y, massKg: frag.mass };
  },
  body(id) {
    const d = fragments.debugInfo().find((x) => x.id === id);
    return d ? { x: d.com.x, y: d.com.y, z: d.com.z, asleep: d.asleep } : null;
  },
  async freshRange() {
    if (mapFile.base !== "range") switchScene("range"); else resetScene();
    await settleScene(2500);
  },
  async level(levelId, sceneId, params) {
    const l = LEVELS.find((x) => x.id === levelId)!;
    const ev = l.evaluate(sceneId, params);
    setActiveLevel(levelId, sceneId, params);
    levelKey = `${levelId}/${sceneId}`;
    if (mapFile.base !== "levels") switchScene("levels"); else resetScene();
    await settleScene(1500);
    // Pomiar na żywym polu gry (po całym potoku budowy sceny), przed startem: najgorszy stosunek naprężenia do wytrzymałości w oknach analizy.
    let liveRatio = 0;
    for (const w of activeLevel.built!.windows) for (const sec of scanSections(field, w, materials, 1e-3, 1, 0, { spanMinRatio: 1e-3 })) liveRatio = Math.max(liveRatio, sec.neck.ratio);
    // To samo na świeżo zbudowanym polu bez gry (analiza bezgłowa): wynik musi być identyczny, jeśli potok sceny w grze niczego nie zmienia.
    const fresh = l.build(sceneId, params);
    let headlessRatio = 0;
    for (const w of fresh.windows) for (const sec of scanSections(fresh.field, w, materials, 1e-3, 1, 0, { spanMinRatio: 1e-3 })) headlessRatio = Math.max(headlessRatio, sec.neck.ratio);
    fragments.impactLog.length = 0;
    const solidCount = (): number => { let c = 0; for (let i = 0; i < field.dens.length; i++) if (field.dens[i]! >= ISO_D) c++; return c; };
    const solid0 = solidCount();
    startLevel();
    const lastPanelNote = (): string | undefined => recentNotes(200).filter((x) => x.includes("paneli ściennych")).pop();
    const panel0 = lastPanelNote();
    await sleep(activeLevel.built?.blast ? 6000 : 4500);
    // Analiza paneli pod falą idzie w tle (kolejka z budżetem klatki): czekamy na jej wynik w dzienniku, do 40 s.
    if (activeLevel.built?.blast?.air) for (let w = 0; w < 80 && lastPanelNote() === panel0; w++) await sleep(500);
    if (activeLevel.built?.blast?.air) await sleep(2500);
    const lostCm3 = (solid0 - solidCount()) * field.cell ** 3 * 1e6;
    // Trzyma: końcówka nadal w polu albo wisi na zawiasie (ciało „hinged”); pęka: końcówki nie ma w polu i żadne ciało nie wisi na zawiasie.
    const w = activeLevel.built!.windows[0] ?? { i0: 0, j0: 0, k0: 0, i1: 0, j1: 0, k1: 0 };
    let tip = 0;
    for (let k = w.k0; k < w.k1; k++) for (let j = w.j0; j < w.j1; j++) for (let i = w.i0; i < w.i1; i++) if (field.dens[field.idx(i, j, k)]! > ISO_D) tip++;
    const info = fragments.debugInfo();
    const kinds = info.map((b) => b.kind);
    const bend = Math.max(0, ...info.filter((b) => b.kind === "hinged").map((b) => b.bend));
    return { theoryRatio: ev.checks.find((c) => !c.knownGap)?.theory ?? NaN, bodies: kinds.length, held: tip > 0 || kinds.includes("hinged"), bend, liveRatio, headlessRatio, lostCm3, notes: recentNotes(40), shot: lastImpacts, impact: fragments.impactLog.flatMap((r) => r.sections.map((sec) => sec.effect)), bodyList: info.map((b) => `${b.kind} ${b.mass.toFixed(0)} kg`).join(", ") };
  },
  errorCount: () => ((window as unknown as { __crashes?: Array<{ kind: string }> }).__crashes ?? []).filter((c) => c.kind === "error").length,
  extremeCount: (prefix: string) => ((window as unknown as { __crashes?: Array<{ kind: string; stage?: string }> }).__crashes ?? []).filter((c) => c.kind === "extreme" && (c.stage ?? "").startsWith(prefix)).length,
};
/**
 * Czekanie e2e na gotową scenę: co najmniej `minMs`, potem aż kolejki następstw, wycięć, siatek chunków i paneli są puste (do 20 s). Stałe opóźnienie
 * nie wystarczało po ciężkim scenariuszu (przebudowa trwała dłużej) i kolejny test startował na niegotowej scenie: porażki zależne od kolejności.
 */
async function settleScene(minMs: number): Promise<void> {
  await sleep(minMs);
  const t0 = gameClockMs;
  let quiet = 0;
  while (gameClockMs - t0 < 20000) {
    const idle = work.length === 0 && !genBusy && genQueue.length === 0 && chunks.pending === 0 && panelJobs.length === 0;
    quiet = idle ? quiet + 1 : 0;
    if (quiet >= 5) return; // pięć kolejnych sprawdzeń (ok. 0,5 s) bez pracy w tle
    await sleep(100);
  }
  note("E2E: scena nie uspokoiła się w 20 s, test startuje mimo to");
}
/** Prostopadłościan z materiału `mat` (m) ze środkiem w `at` i prędkością `v` (m/s): próby zderzeń z postaciami w konsoli i e2e. */
function dropBox(mat: string, size: [number, number, number], at: [number, number, number], v: [number, number, number] = [0, 0, 0]): number | null {
  const n = size.map((q) => Math.max(1, Math.round(q / field.cell))) as [number, number, number];
  const mini = new DensityField(n[0] + 4, n[1] + 4, n[2] + 4, field.cell);
  mini.fillBox(2, 2, 2, n[0] + 2, n[1] + 2, n[2] + 2, mat);
  const frag = fragmentFromField(mini, materials), c = frag.comLocal;
  frag.origin = { x: at[0] - c.x, y: at[1] - c.y, z: at[2] - c.z };
  return fragments.addPersistent(frag, new THREE.Vector3(...v));
}
/** Testy zgodności z literaturą w działającej grze (src/e2e/scenarios.ts): `await __e2e.run()`; wyniki w `__e2eResults`. */
(window as unknown as Record<string, unknown>).__e2e = {
  api: e2eApi,
  /** Diagnostyka: ostatnie okruszki dziennika gry. */
  notes: (count = 20) => recentNotes(count),
  /** Diagnostyka: ciała sztywne (rodzaj, masa, spoczynek, zakres wysokości, zgięcie). */
  bodies: () => fragments.debugInfo().map((b) => `${b.kind} m=${b.mass.toFixed(0)} asleep=${b.asleep} at=(${b.com.x.toFixed(2)}, ${b.com.z.toFixed(2)}) y=${b.min.y.toFixed(2)}..${b.max.y.toFixed(2)} bend=${b.bend.toFixed(3)} ratio=${b.ratio.toFixed(2)}`),
  /** Diagnostyka: bieżący układ ognia (pomiar czasu plastrów w konsoli). */
  fire: () => fire,
  /** Diagnostyka siatkowania: czekające chunki, zadania workerów i ich średni czas (ms). */
  meshStats: () => ({ pending: chunks.pending, workers: chunks.usesWorkers, jobs: chunks.workerJobs, avgMs: chunks.workerMs / Math.max(1, chunks.workerJobs), triangles: chunks.triangles }),
  run: async (filter?: string) => {
    loadGate.disabled = true; loadGate.cancel(); // bez zasłony i czekania na ruch
    player.mode = "fly"; // testy stawiają kamerę w punkcie strzału: bez opadania na ziemię
    ui.menu.started = false; // menu nie zatrzymuje symulacji w trakcie testów (przeglądarka bez przejętego kursora)
    const res = await runScenarios(e2eApi, filter).finally(() => { player.mode = BASES[mapFile.base].move; loadGate.disabled = false; });
    (window as unknown as Record<string, unknown>).__e2eResults = res;
    note(`E2E: ${res.filter((r) => r.pass).length}/${res.length} zaliczonych`);
    return res;
  },
};
(window as unknown as Record<string, unknown>).__game = { /** Zaczyna grę po wczytaniu mapy bez ruchu gracza (próby w konsoli). */ begin: () => loadGate.cancel(), shoot: () => shoot(), get gpuMs() { return gpuTimer.ms; }, get field() { return field; }, camera, setView: (y: number, p: number) => { yaw = y; pitch = p; }, setAmmo: (i: number) => { ammoIdx = i; }, reset: () => resetScene(), spawnDelays, meshWorkers: (on: boolean) => { fragments.meshRemote = on ? remoteMesh : null; }, scanWorker: (on: boolean) => { fragments.scanRemote = on && scanWorker ? (req) => scanWorker.scan(req) : null; }, memory: () => ({ ...renderer.info.memory, bodies: fragments.count, chunksHeld: chunks.held }), scene: (id: string) => switchScene(id as BaseId), get dungeon() { return dungeon; }, get chunks() { return chunks; }, ui, upscaler, audio, player, valley, dropBox, useExit, newGenerated, get exits() { return metaOf(field)?.exits ?? []; }, get raster() { return raster; }, sectors, grenades, updateGrenadeArc, grenadeArc, get gpu() { return gpuTimer; }, throwGrenade: (hold = false) => { holdThrow = hold; startThrow(); }, releaseSpoon };
