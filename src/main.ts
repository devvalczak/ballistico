import { extreme } from "./core/extremes";
import { clearImpact, frameStart, guard, impactStarted, installCrashLog, note, setSnapshot, visibleChange } from "./render/crashlog";
import * as THREE from "three";
import { AMMO, WEAPONS, RECOIL_RECOVERY_S, RECOIL_RETURN_FRACTION, RECOIL_RISE_S, muzzleRise, createBullet, createRng, blastReach, airArrivalS, airOverpressurePa, MANNEQUIN_REGIONS, TargetState, type TargetRegion, projectileImpulse, dustCloud, powderFraction, smokeCloud, getWarhead, jetAmmo, fragmentAmmo, blastDirections, materialMap, simulateShot, type Ammo } from "./core";
import { ChunkManager, createGlassMaterial, createTerrainMaterial } from "./render/chunks";
import { DebrisSystem, debrisSpec } from "./render/debris";
import { BeamSystem, beamCube } from "./render/beams";
import { DebugOverlay } from "./render/debug";
import { DustSystem } from "./render/dust";
import { ExplosionSystem } from "./render/explosion";
import { FragmentSystem } from "./render/fragments";
import { addLabels } from "./render/labels";
import { ProjectileSystem, createBulletModel, type FlightHooks } from "./render/projectile";
import { applyImpact } from "./world/damage";
import { BlastJob, airRoute, blastTransmission, bodiesTransmission } from "./world/blast";
import { airBlastPlates } from "./world/airblast";
import { AirPanelJob } from "./world/airload";
import { CompositeWorld } from "./world/composite";
import { DEFAULT_ULTIMATE_RATIO, damagedCompStrengthPa, damagedStrengthPa } from "./core/section";
import { crumbleThin, detachFloating, detachOverloadedGen, grainFactor, fragmentFromField, detachPoints, hangingComponents, inspectSolid, warmDetach } from "./world/detach";
import { ISO, materialIdFromIndex, materialIndex } from "./world/field";
import { colorOf } from "./world/palette";
import { MapEditor, isTyping } from "./render/editor";
import { BASES, BASE_LIST, buildMapField } from "./world/maps";
import { newMapFile, type BaseId, type MapFile } from "./world/mapedit";
import { FieldWorld } from "./world/raycast";
import { STAND_GROUPS, groupView, TARGETS, buildPresets, loadStandSeeds, buildTargets, BEAMS, GRUZ_LAUNCH, STOS_ORIGIN, rebuildGlassPanes, IMPACT_FENCE, buildBrickBody, PENDULUM, RANGE_LABELS, WORLD_SIZE, blastCrateSpecs, buildCrate, buildImpactPiece, buildPendulumDisc, groundY, buildRangeLab, impactDropPoints, impactFenceTop } from "./world/scene";

installCrashLog(); // jak najwcześniej: błędy przy starcie modułu też trafiają do logs/
const MOA = 0.000290888;
const materials = materialMap();

// --- scena ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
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

scene.add(new THREE.HemisphereLight(0xdfeaff, 0x6b5a45, 0.9));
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

const terrainMaterial = createTerrainMaterial();
const glassMaterial = createGlassMaterial();
let field = buildRangeLab();
// Świat dla balistyki: teren plus ruchome, oderwane kawałki (też można w nie strzelać).
// Pocisk w locie a ruchome ciała: tor jest policzony przy strzale, a cegły i wahadło przesuwają się, zanim pocisk (zwłaszcza w slow-mo)
// do nich dotrze. Co klatkę sprawdzamy odcinek lotu względem aktualnych położeń ciał; gdy ciało wejdzie w tor, reszta toru liczona od nowa.
const bodiesOnly = new CompositeWorld({ raycast: () => null }, () => fragments.bodyPoses());
const flightHooks: FlightHooks = {
  sweep: (a, b) => {
    if (fragments.count === 0) return null;
    const d = b.clone().sub(a);
    const len = d.length();
    const h = bodiesOnly.raycast({ x: a.x, y: a.y, z: a.z }, { x: d.x / len, y: d.y / len, z: d.z / len }, len);
    return h && h.body !== undefined ? { distance: h.distance, body: h.body } : null;
  },
  retrace: (from, dir, speedMs, ammo) => {
    const t = simulateShot(world, ammo, createBullet(ammo, { x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z }, speedMs), {
      rng: createRng((Math.random() * 2 ** 32) >>> 0), materials, maxTime: 0.5, maxEvents: 24,
    });
    return ammo.warhead ? truncateAtFirstImpact(t) : t;
  },
};
let world: CompositeWorld = new CompositeWorld(new FieldWorld(field), () => fragments.bodyPoses(), (o, d, m) => fragments.chainRaycast(o, d, m));
let chunks = new ChunkManager(field, terrainMaterial, glassMaterial);
scene.add(chunks.group);
const labelsGroup = addLabels(scene, RANGE_LABELS); // podpisy ścian (tylko poligon)
// Mapa z edytora: baza + operacje (R wraca do niej; zniszczenia z gry nie są zapisywane).
let mapFile: MapFile = newMapFile("Poligon", "range");
// Ostatnia mapa każdej sceny: przełączenie sceny w devtoolsach nie gubi edycji (a edytor i tak autozapisuje).
const sceneMaps = new Map<BaseId, MapFile>([["range", mapFile]]);
let sceneSelect: HTMLSelectElement | null = null;

const hud = document.getElementById("hud")!;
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
let showTrace = true;
// Jedna linia o stałym buforze (bez alokacji geometrii na strzał) i wspólne zasoby znaczników trafień.
const TRACE_MAX = 256;
const traceBuf = new Float32Array(TRACE_MAX * 3);
const traceGeo = new THREE.BufferGeometry();
traceGeo.setAttribute("position", new THREE.BufferAttribute(traceBuf, 3));
traceGeo.setDrawRange(0, 0);
const traceLine = new THREE.Line(traceGeo, new THREE.LineBasicMaterial({ color: 0xffdd33 }));
traceLine.frustumCulled = false;
traceGroup.add(traceLine);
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

// --- pociski w locie (slow-mo): prędkość wizualna, przełączana klawiszem T ---
const VIS_SPEEDS = [25, 120, 600];
let visIdx = 0;
const inWorld = (p: THREE.Vector3) => {
  const m = 2;
  return p.x > -m && p.y > -m && p.z > -m && p.x < field.nx * field.cell + m && p.y < field.ny * field.cell + m && p.z < field.nz * field.cell + m;
};
const solidAt = (p: THREE.Vector3) => field.sample(p.x, p.y, p.z) >= ISO;
const projectiles = new ProjectileSystem(scene, inWorld, solidAt);
const debris = new DebrisSystem(scene, solidAt);
// Oderwane fragmenty: po uspokojeniu wtapiają się w pole jako gruz, więc chunki wokół trzeba przemeshować.
const fragments = new FragmentSystem(scene, terrainMaterial, () => field, (b) => chunks.markBounds(b));
fragments.glassMaterial = glassMaterial;
projectiles.bodyGroup = (id) => fragments.groupOf(id);
fragments.onReleaseAttached = (o) => projectiles.release(o);
const explosions = new ExplosionSystem(scene);
const dust = new DustSystem(scene, solidAt);
// Kawałek, który nie ma gdzie się bezpiecznie wtopić (za dużo ciał w locie), rozsypuje się w pył zamiast zawisnąć w świecie.
fragments.onDissolve = (at, mass, mi) => {
  const m = materials.get(materialIdFromIndex(mi));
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
  fire: () => { guard("strzał", shoot); },
  onToggle: (on) => {
    if (on) {
      document.exitPointerLock();
      help.style.display = "none";
    } else {
      help.style.display = "flex";
      lockPointer();
    }
  },
});

// --- gracz (noclip) ---
camera.position.set(17.1, 1.7, 0.8); // środek dawnej mapy (stoiska GRUZ/SZKŁO/STOS są dalej, za domkiem: idź w prawo)
// Konwencja Three.js: rotation.y = yaw, przód = (-sin yaw, 0, -cos yaw). yaw = π => patrzy w +Z.
let yaw = Math.PI;
let pitch = 0;
const keys = new Set<string>();
let locked = false;
// Chrome odrzuca ponowne przejęcie kursora tuż po jego opuszczeniu (wyjątek w obietnicy): to nie błąd gry.
function lockPointer(): void {
  try { (renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => undefined); } catch { /* za wcześnie po wyjściu z blokady */ }
}
const help = document.getElementById("help")!;
help.addEventListener("click", () => lockPointer());
document.addEventListener("pointerlockchange", () => {
  locked = document.pointerLockElement === renderer.domElement;
  help.style.display = locked || debug.enabled || editor.active ? "none" : "flex";
});
// Tryb debugowania: kursor odblokowany; rozglądanie się przy wciśniętym prawym przycisku myszy.
let rmb = false;
addEventListener("mousedown", (e) => {
  if (e.button === 2) rmb = true;
});
addEventListener("mouseup", (e) => {
  if (e.button === 2) rmb = false;
});
addEventListener("contextmenu", (e) => {
  if (debug.enabled || editor.active) e.preventDefault();
});
document.addEventListener("mousemove", (e) => {
  if (!locked && !((debug.enabled || editor.active) && rmb)) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.55, Math.min(1.55, pitch - e.movementY * 0.0022));
});
addEventListener("keydown", (e) => {
  if (isTyping(e)) return; // pola formularza edytora
  keys.add(e.code);
  if (e.code === "Tab") { e.preventDefault(); guard("edytor: Tab", toggleEditor); return; }
  let used = false;
  guard("edytor: klawisz", () => { used = editor.handleKey(e); });
  if (used) return;
  if (e.code === "F3" || e.code === "Backquote") {
    e.preventDefault();
    debug.toggle();
  }
  if (e.code === "KeyV") startReload();
  if (e.code === "KeyJ") guard("inspekcja bryły (J)", inspectCrosshair); // diagnostyka „lewitujących” brył: zostaje też jako skrót
  const n = e.code === "Digit0" ? 10 : Number(e.key);
  if (n >= 1 && n <= AMMO.length && n - 1 !== ammoIdx) { ammoIdx = n - 1; reloadLeft = 0; } // zmiana broni przerywa przeładowanie
});
addEventListener("keyup", (e) => keys.delete(e.code));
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
let cooldown = 0;
// Magazynki i przeładowanie (V): każda broń ma własny magazynek (`weapons.json`), zapas amunicji bez limitu.
const magazines = new Map<string, number>(WEAPONS.map((w) => [w.id, w.magazine]));
let reloadLeft = 0;
let recoilOffset = 0; // uniesienie lufy od odrzutu, które jeszcze wraca (rad)
let recoilPending = 0; // kopnięcie jeszcze nie wniesione w kamerę (narasta płynnie w RECOIL_RISE_S)
const currentWeapon = () => WEAPONS.find((x) => x.caliber === AMMO[ammoIdx]!.caliber)!;
function startReload(): void {
  const w = currentWeapon();
  if (reloadLeft > 0 || (magazines.get(w.id) ?? 0) >= w.magazine) return;
  reloadLeft = w.reloadS;
  note(`przeładowanie ${w.name} (${w.reloadS} s)`);
}
/** Spust: magazynek, odrzut (pęd pocisku i gazów / masa broni → uniesienie lufy), puste → przeładowanie. */
function pullTrigger(): void {
  const w = currentWeapon();
  if (reloadLeft > 0) return;
  const left = magazines.get(w.id) ?? 0;
  if (left <= 0) { startReload(); return; }
  magazines.set(w.id, left - 1);
  cooldown = 60 / w.rpm;
  guard("strzał", shoot);
  const kick = muzzleRise(AMMO[ammoIdx]!, w);
  recoilPending += kick;
  if (magazines.get(w.id) === 0) startReload();
}
function updateRecoil(dt: number): void {
  if (reloadLeft > 0) {
    reloadLeft -= dt;
    if (reloadLeft <= 0) { reloadLeft = 0; const w = currentWeapon(); magazines.set(w.id, w.magazine); }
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
let shots = 0;
let lastRebuild = { chunks: 0, ms: 0 };
let lastSim = 0;
// Koszt solvera ciał (średnia ruchoma i najgorsza klatka z ostatnich ~2 s): do oceny na stoisku STOS.
let solverMs = 0;
let solverWorst = 0;

addEventListener("mousedown", (e) => {
  if (locked && e.button === 0) firing = true;
});
addEventListener("mouseup", (e) => {
  if (e.button === 0) firing = false;
});

function shoot(): void {
  const ammo = AMMO[ammoIdx]!;
  note(`strzał ${ammo.name} z (${camera.position.x.toFixed(2)}, ${camera.position.y.toFixed(2)}, ${camera.position.z.toFixed(2)}) yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)}`);
  const weapon = WEAPONS.find((w) => w.caliber === ammo.caliber)!;
  const dir = forward();
  // Rozrzut stożkowy z spreadMoa.
  const spread = weapon.spreadMoa * MOA;
  const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, dir).normalize();
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.random()) * spread;
  dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

  const t0 = performance.now();
  const bullet = createBullet(
    ammo,
    { x: camera.position.x, y: camera.position.y, z: camera.position.z },
    { x: dir.x, y: dir.y, z: dir.z },
    ammo.muzzleVelocityMs * weapon.velocityFactor,
  );
  let trace = simulateShot(world, ammo, bullet, {
    rng: createRng((Math.random() * 2 ** 32) >>> 0),
    materials,
    maxTime: 0.5,
    maxEvents: 24, // ściany warstwowe dają kilkanaście trafień na strzał
  });
  lastSim = performance.now() - t0;
  // Pocisk z głowicą detonuje przy pierwszym trafieniu: tor kończy się tam (bez przebijania i rykoszetu kinetycznego).
  if (ammo.warhead) trace = truncateAtFirstImpact(trace);

  // Zniszczenia dzieją się w chwili, gdy pocisk dociera do danego trafienia (patrz pętla).
  drawTrace(trace.path);
  projectiles.spawn(trace, ammo, VIS_SPEEDS[visIdx]!, ammo.muzzleVelocityMs * weapon.velocityFactor);
  shots++;
  lastShot = trace.events
    .flatMap((e) =>
      e.kind === "impact"
        ? [`${e.hit.materialId} ${(e.hit.thickness * 100).toFixed(0)}cm → ${e.result.outcome} (${e.result.energyAfter.toFixed(0)} J po)`]
        : [],
    )
    .join(" | ") || "chybiony";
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
const airWaves: Array<{ at: number; run: () => void }> = [];
const AIR_BLAST_RANGE_M = 40;
// Panele ścienne pod falą (`world/airload.ts`): analiza przyrostowa po detonacji, upadek panelu w chwili nadejścia fali.
interface PanelRun { job: AirPanelJob; t0: number; c: THREE.Vector3; energyJ: number; field: typeof field }
const panelJobs: PanelRun[] = [];
const PANEL_BUDGET_MS = 4;
const MAX_PANELS_PER_BLAST = 40;
function processAirPanels(): void {
  const run = panelJobs[0];
  if (!run) return;
  if (run.field !== field) { panelJobs.shift(); return; }
  run.job.step(PANEL_BUDGET_MS);
  if (!run.job.done) return;
  panelJobs.shift();
  const { c, energyJ } = run;
  const hits = [...run.job.hits].sort((a, b) => a.distance - b.distance).slice(0, MAX_PANELS_PER_BLAST);
  if (run.job.rooms.length > 0) note(`fala w powietrzu: ${run.job.rooms.length} paneli w zamkniętych pomieszczeniach (ciśnienie wewnątrz do ${(Math.max(...run.job.rooms.map((r) => r.peakPa)) / 1000).toFixed(1)} kPa)`);
  note(`fala w powietrzu: ${run.job.panels} paneli ściennych, pęka ${run.job.hits.length}${run.job.hits.length > hits.length ? ` (rozpatrzone ${hits.length} najbliższych)` : ""}`);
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
          const alive = all.filter((q) => field.density[q]! >= ISO);
          if (alive.length < 0.4 * all.length) return;
          const res = detachPoints(field, alive, materials);
          const ev = { dir: { x: 0, y: 0, z: 1 }, result: { energyDeposited: 0 }, blast: { center: { x: c.x, y: c.y, z: c.z }, energyJ }, hit: { point: h.center } };
          spawnDetached([res], ev);
          work.push(() => releaseFloating(res.bounds, ev, true)); // odrywanie pozostałości osobnym etapem (następna klatka)
          // Okładziny (tynk, cienka warstwa na murze) przylegające do wyciętego panelu zostają same: zwykły audyt spójności je zbiera od razu.
          work.push(() => auditRegion(res.bounds, ev.blast));
        });
      },
    });
  }
}
function queueAirBlast(c: THREE.Vector3, energyJ: number): void {
  const route = (to: { x: number; y: number; z: number }) => airRoute((a, b) => blastShield(a, b, energyJ), c, to, (len) => airOverpressurePa(energyJ, len));
  const seeds = chunks.glassNear(c, AIR_BLAST_RANGE_M).slice(0, 600);
  const hits = seeds.length > 0 ? airBlastPlates(field, materials, c, energyJ, seeds, route) : [];
  // Zbite szyby to otwory, którymi fala napełnia zamknięte pomieszczenia (ciśnienie wewnątrz w `AirPanelJob`).
  const openings = hits.map((h) => ({ center: h.center, areaM2: h.areaM2, pressurePa: h.pressurePa, distance: h.distance }));
  panelJobs.push({ job: new AirPanelJob(field, materials, c, energyJ, route, { openings }), t0: performance.now(), c: c.clone(), energyJ, field });
  if (seeds.length === 0) { note("fala w powietrzu: brak szyb w zasięgu"); return; }
  const t0 = performance.now();
  note(`fala w powietrzu: ${seeds.length} punktów szkła w zasięgu, pęka ${hits.length} tafli`);
  for (const h of hits) {
    note(`fala w powietrzu: szyba w ${h.distance.toFixed(1)} m, ${(h.pressurePa / 1000).toFixed(1)} kPa (próg ${(h.failPa / 1000).toFixed(1)} kPa)`);
    airWaves.push({
      at: t0 + airArrivalS(h.distance) * 1000,
      run: () => {
        const b = h.apply();
        if (!b) return;
        chunks.markBounds(b);
        releaseFloating(b, { dir: { x: 0, y: 0, z: 1 }, result: { energyDeposited: 0 }, blast: { center: { x: c.x, y: c.y, z: c.z }, energyJ }, hit: { point: h.center } }, true);
      },
    });
  }
}
function processAirWaves(): void {
  const now = performance.now();
  for (let i = airWaves.length - 1; i >= 0; i--) {
    if (airWaves[i]!.at > now) continue;
    const w = airWaves.splice(i, 1)[0]!;
    w.run();
  }
}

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
  const fragAmmo = fragmentAmmo(wh);
  if (fragAmmo) fragJobs.push({ c: c.clone(), n: new THREE.Vector3(n.x, n.y, n.z), ammo: fragAmmo, dirs: blastDirections(wh.fragments!.count), i: 0, seed: (Math.random() * 2 ** 32) >>> 0 });
  const jet = jetAmmo(wh);
  if (jet) guard("detonacja: strumień kumulacyjny", () => {
    const dir = e.dir;
    const jb = createBullet(jet, { x: hit.x - dir.x * 0.02, y: hit.y - dir.y * 0.02, z: hit.z - dir.z * 0.02 }, { x: dir.x, y: dir.y, z: dir.z }, jet.muzzleVelocityMs);
    const jt = simulateShot(world, jet, jb, { rng: createRng((Math.random() * 2 ** 32) >>> 0), materials, maxTime: 0.05, maxEvents: 24 });
    drawTrace(jt.path);
    projectiles.spawn(jt, jet, VIS_SPEEDS[VIS_SPEEDS.length - 1]!);
  });
  // Pęd ciała dostają od razu, a zniszczenia w ich polach (drogie) idą do kolejki etapów, po jednym ciele na etap.
  guard("detonacja: pęd ciał", () => {
    for (const job of fragments.blast(c, wh.blastEnergyJ, materials, (a, b, self) => blastShield(a, b, wh.blastEnergyJ, self), true)) work.push(job);
  });
  guard("detonacja: fala w powietrzu", () => queueAirBlast(c, wh.blastEnergyJ * (wh.airBlastFraction ?? 1)));
  // Kula ognia od razu (rozmiar z zasięgu w trafionym materiale), a krater rośnie falą w kolejnych klatkach (`blasts`).
  const struck = materials.get(e.hit.materialId)?.strengthJPerCm3 ?? 200;
  explosions.spawn(c, Math.max(0.5, blastReach(wh.blastEnergyJ, struck) * 3));
  const sm = smokeCloud(wh.blastEnergyJ);
  dust.smoke(c, new THREE.Vector3(n.x, n.y, n.z), sm.puffs, sm.radius);
  guard("detonacja: BlastJob", () => blasts.push({ job: new BlastJob(field, materials, c.x, c.y, c.z, wh.blastEnergyJ, undefined, undefined, wh.sourceRadiusM ?? 0), normal: { x: n.x, y: n.y, z: n.z }, hit: { x: hit.x, y: hit.y, z: hit.z }, energy: wh.blastEnergyJ, center: { x: c.x, y: c.y, z: c.z }, pendingRemoved: null, nextAudit: 0, field }));
}
/**
 * Odłamki obudowy (głowica odłamkowa): każdy to zwykły pocisk z `simulateShot`, startujący ze środka wybuchu promieniście (spirala Fibonacciego).
 * Tor liczymy w budżecie czasu na klatkę, a lot, trafienia i zniszczenia obsługuje ten sam `ProjectileSystem` co dla pocisków z broni.
 * Kierunki w powierzchnię trafioną przez głowicę pomijamy: te odłamki grzęzną na milimetrach, a ich energia jest w kraterze.
 */
interface FragJob { c: THREE.Vector3; n: THREE.Vector3; ammo: Ammo; dirs: Float64Array; i: number; seed: number }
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
    projectiles.spawn(tr, j.ammo, VIS_SPEEDS[VIS_SPEEDS.length - 1]!, v);
  }
}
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
  if (blasts.length > 0 || work.length > 0 || spawnQueue.length > 0 || overloadQueue.length > 0 || activeOverload) { auditDue = performance.now() + AUDIT_DELAY_MS; return; }
  const b = auditBoxes.shift()!; // jedno pudełko na klatkę
  auditRegion(b);
}
/**
 * Wycina z okolicy `b` bryły bez połączenia z gruntem (zwykła spójność 6-sąsiedztwem). Woła się to dwa razy: zaraz po wybuchu
 * (pierwszy etap kolejki, żeby wiszące cegły spadły od razu, a nie po kilku sekundach pracy reszty kolejki) i po jej opróżnieniu.
 */
function auditRegion(b: FieldBounds, blast?: { center: { x: number; y: number; z: number }; energyJ: number }): void {
  // Po wszystkich etapach bryła bez połączenia z gruntem (zwykła spójność) nie ma prawa zostać w polu: odrywanie w oknie trafienia
  // jej nie widziało (np. resztka po wycięciu kawałka albo po kruszeniu). Wycinamy ją tym samym mechanizmem co każdy oderwany
  // kawałek (duża spada jako ciało, drobna rozsypuje się w pył) i zgłaszamy, żeby widzieć, jak często następstwa coś przeoczą.
  const hang = hangingComponents(field, b, 6);
  if (hang.length === 0) return;
  const total = hang.reduce((s, h) => s + h.points, 0);
  extreme("pole: materiał bez połączenia z gruntem po wybuchu [węzły]", total, 0, 0, () => ({
    components: hang.length,
    biggest: [...hang].sort((x, y) => y.points - x.points).slice(0, 8).map((h) => ({ points: h.points, strongPoints: h.strongPoints, center: [h.center.x, h.center.y, h.center.z].map((v) => +v.toFixed(2)), bounds: h.bounds })),
    bounds: b,
  }));
  visibleChange("audyt: wiszące bryły", `${hang.length} brył, ${total} węzłów`);
  const results = hang.map((h) => detachPoints(field, h.nodes, materials));
  spawnDetached(results, { dir: { x: 0, y: 1, z: 0 }, result: { energyDeposited: 0 }, blast }, true);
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
  let top = 0, topN = 0;
  for (const [mi, cnt] of res.byMaterial) if (cnt > topN) { top = mi; topN = cnt; }
  // Wybuch, który nic nie usunął (np. stal), nie ma dominującego materiału: bez odłamków z kraterem (indeks 0 = brak materiału).
  const m = topN > 0 ? materials.get(materialIdFromIndex(top)) : undefined;
  const at = res.center ? new THREE.Vector3(res.center.x, res.center.y, res.center.z) : new THREE.Vector3(hit.x, hit.y, hit.z);
  if (topN > 0) debris.burst(at, new THREE.Vector3(n.x, n.y, n.z), debrisSpec(m?.fracture), colorOf(top), Math.min(30000, run.energy / 100));
  // Pył: objętość sproszkowanego materiału (kruchy rozkruszony w części, rozpylony falą w całości) → chmura o barwie tego materiału.
  let powderNodes = 0.7 * res.pulverized;
  const tint: [number, number, number] = [0, 0, 0];
  for (const [mi, cnt] of res.byMaterial) {
    const part = cnt * powderFraction(materials.get(materialIdFromIndex(mi))?.fracture);
    if (part <= 0) continue;
    powderNodes += part;
    const col = colorOf(mi);
    tint[0] += col[0] * part; tint[1] += col[1] * part; tint[2] += col[2] * part;
  }
  const cloud = dustCloud(powderNodes * field.cell ** 3);
  if (cloud.puffs > 0 && powderNodes > 0) {
    // Pył jest jaśniejszy od litego materiału (drobne ziarna rozpraszają światło): barwa materiału zmieszana z szarością.
    const k = 1 / Math.max(1, tint[0] + tint[1] + tint[2] > 0 ? powderNodes : 1);
    const col: [number, number, number] = [0.5 * (tint[0] * k) + 0.32, 0.5 * (tint[1] * k) + 0.32, 0.5 * (tint[2] * k) + 0.32];
    dust.dust(at, new THREE.Vector3(n.x, n.y, n.z), cloud.puffs, cloud.radius, col);
  }
  releaseFloating(res.removedBounds ?? res.bounds, { dir: { x: -n.x, y: -n.y, z: -n.z }, result: { energyDeposited: run.energy }, blast: { center: at, energyJ: run.energy }, hit: { point: hit } }, true, res.bounds);
  // Wiszące bryły widać od razu po wybuchu: wycinamy je przed resztą następstw (warstwy kruszenia i odrywania idą potem).
  const early = run.pendingRemoved ?? res.removedBounds ?? res.bounds;
  work.unshift(() => auditRegion(early, { center: run.center, energyJ: run.energy }));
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

/** Słońce i cień dopasowane do rozmiaru mapy (poligon 65 m, płaszczyzna 24 m). */
function fitSun(): void {
  const sx = field.nx * field.cell, sz = field.nz * field.cell;
  sun.position.set(sx / 2 - 4, 9, sz / 2 - 6);
  sun.target.position.set(sx / 2, 1, sz / 2);
  sc.left = -(sx / 2 + 1); sc.right = sx / 2 + 1;
  sc.top = Math.max(9, sz / 2 + 2); sc.bottom = -sc.top;
  sc.updateProjectionMatrix();
  sun.target.updateMatrixWorld();
}
function resetScene(): void {
  clearImpact();
  fragJobs.length = 0;
  scene.remove(chunks.group);
  field = buildMapField(mapFile);
  world = new CompositeWorld(new FieldWorld(field), () => fragments.bodyPoses(), (o, d, m) => fragments.chainRaycast(o, d, m));
  chunks = new ChunkManager(field, terrainMaterial, glassMaterial);
  scene.add(chunks.group);
  buildAll();
  warmDetach(field);
  clearTrace();
  projectiles.clear();
  debris.clear();
  dust.clear();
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
  overloadQueue.length = 0;
  activeOverload = null;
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
function toggleEditor(): void {
  const on = editor.toggle();
  document.getElementById("cross")!.style.display = on ? "none" : "";
  if (on) { document.exitPointerLock(); help.style.display = "none"; firing = false; }
  else if (!debug.enabled) help.style.display = locked ? "none" : "flex";
}

function placeCamera(base: BaseId): void {
  const s = BASES[base].start;
  camera.position.set(s.x, s.y, s.z);
  yaw = s.yaw;
  pitch = s.pitch;
}
function switchScene(id: BaseId): void {
  if (id === mapFile.base) return;
  const m = sceneMaps.get(id) ?? newMapFile(BASES[id].name, id);
  note(`scena: ${BASES[id].name}`);
  guard("zmiana sceny", () => {
    mapFile = m;
    sceneMaps.set(id, m);
    resetScene();
    placeCamera(id);
  });
}

// --- devtools: akcje i stoiska (dawne skróty klawiszowe) ---
{
  const onRange = (name: string, fn: () => void) => () => {
    if (!BASES[mapFile.base].stands) { note(`${name}: tylko na poligonie`); return; }
    guard(name, fn);
  };
  debug.fold("Scena", true, true);
  sceneSelect = debug.select("Scena (mapa i baza)", BASE_LIST.map((b) => [b.id, b.name] as [string, string]), mapFile.base, (v) => switchScene(v as BaseId));
  debug.button("Przeładuj scenę (baza + operacje edytora)", () => guard("reset sceny", resetScene), "dawniej klawisz R");
  debug.button("Edytor mapy (Tab)", () => guard("edytor: przycisk", toggleEditor));
  debug.fold("Stoiska i akcje (poligon)", true, true);
  debug.button("STOS: 40 cegieł", onRange("STOS", () => { pileLeft = PILE_BRICKS; }));
  debug.button("GRUZ: wyrzut cegieł", onRange("GRUZ: wyrzut cegieł", throwBricks));
  debug.button("SZKŁO: nowe szyby", onRange("SZKŁO: nowe szyby", () => { for (const b of rebuildGlassPanes(field)) chunks.markBounds(b); note("SZKŁO: nowe szyby"); }));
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
  debug.select("Prędkość lotu pocisku", VIS_SPEEDS.map((v, i) => [String(i), `${v} m/s${i === 0 ? " (slow-mo)" : ""}`] as [string, string]), String(visIdx), (v) => { visIdx = Number(v); });
  debug.check("Pokazuj tor ostatniego strzału", showTrace, (v) => { showTrace = v; traceGroup.visible = v; });
  debug.button("Zrzut stanu bryły pod celownikiem do logu", () => guard("inspekcja bryły", inspectCrosshair), "dawniej klawisz J; wynik w logs/ (extreme „inspekcja”)");
}

// Wahadło: stalowa tarcza (osobne ciało) na łańcuchu pod wysięgnikiem; wisi, dopóki trzyma zaczep i całe są ogniwa.
function spawnPendulum(): void {
  const frag = fragmentFromField(buildPendulumDisc(), materials);
  const a = PENDULUM.anchor;
  fragments.addTethered(frag, {
    anchor: a,
    length: PENDULUM.length,
    attach: { x: 0, y: PENDULUM.radius, z: 0 }, // górna krawędź tarczy względem jej środka
    held: () => field.sample(a.x, a.y + field.cell / 2, a.z) >= ISO,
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
// jak każde inne ciało (leżą, wtapiają się podparte od dołu).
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
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (field.inRange(i, j, k) && field.density[field.idx(i, j, k)]! >= 0.5) n++;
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
function targetStatusLine(): string {
  if (targetBase.length === 0) measureTargets(); // pierwszy odczyt po zbudowaniu świata (przed trafieniami)
  const ts = TARGETS();
  let down = 0;
  const parts = ts.map((t, i) => {
    const integrity = new Map(MANNEQUIN_REGIONS.map((r) => [r.id, regionSolid(t, r) / (targetBase[i]?.get(r.id) ?? 1)]));
    const st = targetStates[i]!.status(integrity);
    if (st.down) down++;
    return `${i + 1}:${st.down ? "X " + st.cause : "ok"}`;
  });
  const last = targetStates.map((s) => s.lastHit).filter(Boolean).pop();
  return `cele: powalone ${down}/${ts.length}  ${parts.join("  ")}${last ? "  ostatnie: " + last : ""}`;
}

// Stoisko STOS (P): 40 cegieł sypie się partiami z 2 m na jedno miejsce; ciała ponad limit są wtapiane/rozsypywane, a koszt solvera
// widać w HUD (`solver`). Cegły spadają na siebie, więc tworzy się usypisko (wtapiane od dołu, gdy leżą stabilnie).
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
    const m = materials.get(materialIdFromIndex(materialIdx));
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
  if (!local) return; // kawałek zdążył się wtopić w teren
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
function releaseFloating(bounds: FieldBounds, e: ReleaseEvent, staged = false, cracked?: FieldBounds): void {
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
        const fr = materials.get(materialIdFromIndex(mi))?.fracture;
        return fr === "crumble" || fr === "powder";
      });
      if (crumbled) {
        visibleChange("kruszenie cienkich resztek", `${crumbled.removed} węzłów`);
        chunks.markBounds(crumbled.bounds);
        const m = materials.get(materialIdFromIndex(crumbled.materialIdx));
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
          spawnDetached(detachFloating(field, sb, materials), e, true);
        });
      }
    } else {
      spawnDetached(detachFloating(field, around, materials), e, false);
    }
    // Wybuch: analiza przeciążeń obejmuje całą strefę spękań (uszkodzony materiał jest słabszy), w większym promieniu niż strzał.
    if (cracked) queueOverload(e, cracked, BLAST_OVERLOAD_RADIUS_CELLS);
    else queueOverload(e, around);
    lastDetachMs += performance.now() - t0;
  };
  crumbleStage();
}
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
/** Analiza nośności w toku: generator w plastrach (duża konstrukcja to 50–200 ms naraz), po jednym zadaniu z kolejki. */
let activeOverload: { job: OverloadJob; gen: ReturnType<typeof detachOverloadedGen>; spentMs: number } | null = null;
const OVERLOAD_BUDGET_MS = 3;
function processOverload(): void {
  if (!activeOverload) {
    const job = overloadQueue[0];
    if (!job || performance.now() < job.due) return;
    overloadQueue.shift();
    activeOverload = { job, gen: detachOverloadedGen(field, job.b, materials), spentMs: 0 };
  }
  const t0 = performance.now();
  let r = activeOverload.gen.next();
  while (!r.done && performance.now() - t0 < OVERLOAD_BUDGET_MS) r = activeOverload.gen.next();
  activeOverload.spentMs += performance.now() - t0;
  if (!r.done) return;
  const { job, spentMs } = activeOverload;
  activeOverload = null;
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
  const mat = materials.get(materialIdFromIndex(neck.materialIdx));
  const joint = mat?.joint ?? { mode: "brittle" as const, omega: 50 };
  const holdMPa = mat?.holdMPa ?? 0.3;
  const pv = neck.center;
  fragments.addHinged(frag, {
    neck,
    mode: joint.mode,
    omega: joint.omega,
    damping: (joint as { damping?: number }).damping,
    youngPa: (joint as { youngGPa?: number }).youngGPa ? ((joint as { youngGPa?: number }).youngGPa as number) * 1e9 : undefined,
    holdPa: damagedStrengthPa(mat, neck.grain, neck.normal),
    compPa: damagedCompStrengthPa(mat, neck.grain, neck.normal),
    friction: mat?.friction,
    yieldPa: (joint.yieldMPa ?? holdMPa * 0.3) * 1e6,
    ultimatePa: ((joint as { ultimateMPa?: number }).ultimateMPa ?? (joint.yieldMPa ?? holdMPa * 0.3) * DEFAULT_ULTIMATE_RATIO) * 1e6,
    maxBend: joint.maxBendRad ?? 0.6,
    // Zawias trzyma, dopóki wokół przekroju jest materiał (zniszczony przekrój zwalnia kawałek).
    held: () => {
      let cnt = 0;
      for (let dk = -3; dk <= 3; dk++) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (field.sample(pv.x + di * field.cell, pv.y + dj * field.cell, pv.z + dk * field.cell) >= ISO) cnt++;
      return cnt >= 3;
    },
  });
}
fragments.onJointBreak = (at, materialIdx) => {
  const m = materials.get(materialIdFromIndex(materialIdx));
  debris.burst(at.clone(), new THREE.Vector3(0, 1, 0), debrisSpec(m?.fracture), colorOf(materialIdx), 200);
};

function spawnDetached(results: ReturnType<typeof detachFloating>, e: OverloadJob["e"], queued = false): void {
  // Najbliżej środka najpierw: kawałki pojawiają się od miejsca wybuchu (przy kolejce bez kolejki kolejność nie ma znaczenia).
  const ordered = queued ? [...results].sort((a, b) => dist2(a.bounds, results) - dist2(b.bounds, results)) : results;
  for (const r of ordered) {
    const task = (): void => {
      visibleChange(r.kind === "fragment" ? (r.neck ? "odrywanie: kawałek na zawiasie" : "odrywanie: swobodny kawałek") : "odrywanie: pył", r.kind === "fragment" ? `${r.fragment.mass.toFixed(1)} kg${e.blast ? " (wybuch)" : ""}` : `${r.points} węzłów`);
      chunks.markBounds(r.bounds);
      if (r.kind === "fragment" && r.neck) {
        hingeFragment(r.fragment, r.neck);
      } else if (r.kind === "fragment") {
        if (e.blast) {
          // Wybuch: pęd od fali tym samym wzorem co dla ciał w jej zasięgu (zależy od masy, przekroju i odległości od ładunku).
          const c = new THREE.Vector3(e.blast.center.x, e.blast.center.y, e.blast.center.z);
          fragments.addFromBlast(r.fragment, c, e.blast.energyJ, (a, b, self) => blastShield(a, b, e.blast!.energyJ, self));
        } else {
          // Kawałek dostaje część pędu pocisku (niewiele: pocisk jest lekki), ograniczoną do kilku m/s.
          const speed = Math.min(1.5, Math.sqrt((2 * 0.08 * e.result.energyDeposited) / r.fragment.mass));
          fragments.add(r.fragment, new THREE.Vector3(e.dir.x, e.dir.y, e.dir.z).multiplyScalar(speed));
        }
      } else {
        const m = materials.get(materialIdFromIndex(r.materialIdx));
        const at = new THREE.Vector3(r.center.x, r.center.y, r.center.z);
        debris.burst(at, new THREE.Vector3(0, 1, 0), debrisSpec(m?.fracture), colorOf(r.materialIdx), 300);
        // Szkło rozsypane na drobnicę (hartowane): kostki zostają leżeć na ziemi, a nie znikają jak pył.
        if (m?.fracture === "shatter") debris.cullet(at, r.points, colorOf(r.materialIdx), Math.max(0.03, Math.cbrt(r.points) * field.cell * 0.5));
      }
    };
    if (queued) spawnQueue.push(task);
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
let hudAcc = 1;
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
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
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

  const speed = (keys.has("ShiftLeft") ? 8 : 3) * dt;
  const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  if (keys.has("KeyW")) camera.position.addScaledVector(f, speed);
  if (keys.has("KeyS")) camera.position.addScaledVector(f, -speed);
  if (keys.has("KeyD")) camera.position.addScaledVector(r, speed);
  if (keys.has("KeyA")) camera.position.addScaledVector(r, -speed);
  if (keys.has("Space")) camera.position.y += speed;
  if (keys.has("KeyC")) camera.position.y -= speed;
  camera.rotation.set(pitch, yaw, 0, "YXZ");
  guard("edytor", () => editor.update());

  // Lot pocisków; każde dotarcie do powierzchni zadaje zniszczenia, a chunki przebudowujemy raz na klatkę.
  let dirtyFrame = false;
  const sdt = debug.simDt(dt); // pauza / krok / skala czasu w trybie debugowania
  guard("odłamki głowicy", processFragments);
  guard("pociski", () => projectiles.update(sdt, (e, ammo) => guard("trafienie pocisku", () => {
    extreme("pocisk: energia oddana materiałowi [J]", e.result.energyDeposited, 0, 1e7, () => ({ ammo: ammo.name, outcome: e.result.outcome, material: e.hit.materialId, thicknessM: e.hit.thickness }));
    if (e.hit.chainSeg !== undefined) {
      fragments.hitChain(e, ammo.massKg); // przebity drut zrywa ogniwo; reszta tylko szarpie łańcuch
    } else if (e.hit.body !== undefined) {
      hitFragment(e, ammo);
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
        guard("trafienie: odrywanie (releaseFloating)", () => releaseFloating(bb, e, !!ammo.warhead)); // głowica daje duży obszar: etapy w kolejnych klatkach, jak po wybuchu
      }
    }
    guard("trafienie: cele", () => registerTargetHit(e));
    addHitMarker(e.hit.point, e.result.outcome);
    guard("trafienie: odłamki", () => spawnDebris(e));
    if (ammo.warhead) guard("trafienie: detonacja", () => detonate(e, ammo));
  }), flightHooks));
  // Wybuchy: front fali w budżecie czasu, krater rośnie z klatki na klatkę (zmienione chunki znaczymy od razu).
  for (let n = blasts.length - 1; n >= 0; n--) {
    const run = blasts[n]!;
    if (run.field !== field) { blasts.splice(n, 1); continue; }
    const ok = guard("front wybuchu", () => {
      const b = run.job.step(BLAST_STEP_MS);
      if (b) {
        // Chunki z usuniętym materiałem (krater) mają pierwszeństwo; zmiana samego odcienia (uszkodzenia) czeka na ich przebudowę.
        if (run.job.lastRemoved) {
          chunks.markBounds(run.job.lastRemoved);
          run.pendingRemoved = unionBounds(run.pendingRemoved, run.job.lastRemoved);
        }
        chunks.markBounds(b, true);
        beams.damaged(b);
        dirtyFrame = true;
      }
    });
    // Bryły odcięte od gruntu frontem fali odpadają na bieżąco (co AUDIT_STEP_MS), a nie wszystkie naraz po końcu wybuchu.
    if (ok && run.pendingRemoved && !run.job.done && performance.now() >= run.nextAudit) {
      const pb = run.pendingRemoved;
      run.pendingRemoved = null;
      run.nextAudit = performance.now() + AUDIT_STEP_MS;
      guard("wybuch: wiszące bryły na froncie fali", () => auditRegion(pb, { center: run.center, energyJ: run.energy }));
    }
    if (!ok) { blasts.splice(n, 1); continue; } // wybuch z błędem porzucamy (bez tego wywalałby się w każdej klatce)
    if (run.job.done) {
      guard("koniec wybuchu", () => finishBlast(run));
      blasts.splice(n, 1);
    }
  }
  // Następstwa: jeden etap na klatkę, potem tworzenie oderwanych kawałków w budżecie czasu.
  // Etapy następstw w budżecie czasu (co najmniej jeden na klatkę): wycinanie wielu małych brył rozkłada się na klatki.
  extreme("kolejka następstw [etapy]", work.length, 0, 600, () => ({ work: work.length, spawnQueue: spawnQueue.length, overloadQueue: overloadQueue.length }));
  extreme("kolejka tworzenia kawałków", spawnQueue.length, 0, 300, () => ({ work: work.length, spawnQueue: spawnQueue.length }));
  const tw = performance.now();
  do {
    const stage = work.shift();
    if (!stage) break;
    guard("etap następstw", stage);
  } while (work.length > 0 && performance.now() - tw < (work.length > WORK_BACKLOG ? WORK_BUDGET_BACKLOG_MS : WORK_BUDGET_MS));
  const ts = performance.now();
  while (spawnQueue.length > 0 && performance.now() - ts < SPAWN_BUDGET_MS) guard("tworzenie kawałka", spawnQueue.shift()!);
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
      const loading = bulkLoad && chunks.pending > 60;
      if (chunks.pending <= 60) bulkLoad = false;
      lastRebuild = chunks.rebuildDirty(loading ? REBUILD_BUDGET_LOAD_MS : blasts.length > 0 || work.length > 0 || spawnQueue.length > 0 ? REBUILD_BUDGET_BLAST_MS : REBUILD_BUDGET_MS);
      shadowDirty = true;
      if (lastRebuild.chunks > 0) visibleChange("siatka chunków", `${lastRebuild.chunks} chunków w ${lastRebuild.ms.toFixed(0)} ms, czeka ${chunks.pending}`);
    });
  }
  guard("odłamki", () => debris.update(sdt));
  guard("eksplozje", () => explosions.update(sdt));
  guard("pył i dym", () => dust.update(sdt));
  guard("analiza przeciążeń", processOverload);
  guard("stos cegieł", spawnPileStep);
  guard("fala: panele ścienne", processAirPanels);
  guard("fala w powietrzu", processAirWaves);
  guard("ciała sztywne", () => {
    const t0 = performance.now();
    fragments.update(sdt);
    const ms = performance.now() - t0;
    solverMs = solverMs * 0.9 + ms * 0.1;
    solverWorst = Math.max(ms, solverWorst * 0.995);
  });
  guard("audyt wiszącego materiału", runAudit);
  guard("belki", () => beams.update());

  cooldown -= dt;
  updateRecoil(dt);
  if (firing && cooldown <= 0) pullTrigger();

  hudAcc += dt;
  if (hudAcc >= 0.25) {
    hudAcc = 0;
    guard("HUD", updateHud);
  }

  guard("debug", () => debug.update(dt));
  guard("render", () => {
    // Mapa cieni jest statyczna, a jej przerysowanie to cała mapa (miliony trójkątów): odświeżamy ją najwyżej kilka razy na sekundę.
    const now = performance.now();
    if (shadowDirty && now - lastShadowAt >= SHADOW_MIN_INTERVAL_MS) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      lastShadowAt = now;
    }
    const shadowWas = renderer.shadowMap.needsUpdate;
    const t0 = performance.now();
    renderer.render(scene, camera);
    renderMs = performance.now() - t0;
    if (renderMs > 120) note(`render ${renderMs.toFixed(0)} ms (cienie ${shadowWas ? "przerysowane" : "bez zmian"}, wywołania ${renderer.info.render.calls}, trójkąty ${renderer.info.render.triangles})`);
    lastRender = renderer.info.render;
  });
}
let lastRender = { calls: 0, triangles: 0 } as { calls: number; triangles: number };
function debugStats(): string[] {
  const info = renderer.info;
  const dt = worstMs;
  return [
    `FPS ${fps.toFixed(0)}  najgorsza klatka (2 s) ${dt.toFixed(1)} ms  budżet 120 Hz = 8.3 ms`,
    `render() ${renderMs.toFixed(1)} ms (CPU)  cienie co ${SHADOW_MIN_INTERVAL_MS} ms najczęściej`,
    `wywołania rysowania ${lastRender.calls}  trójkąty na ekranie ${lastRender.triangles.toLocaleString()}  w chunkach ${chunks.triangles.toLocaleString()}`,
    `geometrie ${info.memory.geometries}  tekstury ${info.memory.textures}  chunków w budowie ${chunks.pending}`,
    `symulacja strzału ${lastSim.toFixed(1)} ms  przebudowa ${lastRebuild.chunks} chunków / ${lastRebuild.ms.toFixed(1)} ms  pełna ${buildMs.toFixed(0)} ms`,
    `analiza nośności ${lastDetachMs.toFixed(1)} ms  kolejka ${overloadQueue.length}  pole ${field.nx}×${field.ny}×${field.nz} (${(field.nx * field.ny * field.nz / 1e6).toFixed(1)} mln komórek, komórka ${(field.cell * 100).toFixed(1)} cm)`,
    `pociski w locie ${projectiles.active}, wbite ${projectiles.restingCount} (w ciałach ${projectiles.embedded}), odłamki ${debris.count}, ciała ${fragments.count}, strzały ${shots}`,
    `czas sim: ${debug.paused ? "PAUZA" : `x${debug.timeScale.toFixed(2)}`}  amunicja ${AMMO[ammoIdx]!.name}`,
    ...beams.info().map((b) => `belka ${b.name}: obciążenie ${b.load.toFixed(0)} N  ugięcie ${(b.sag * 1000).toFixed(1)} mm  naprężenie/wytrzymałość ${b.ratio.toFixed(2)}${b.broken ? "  PĘKŁA" : ""}`),
    `kamera ${camera.position.x.toFixed(2)}, ${camera.position.y.toFixed(2)}, ${camera.position.z.toFixed(2)}   ostatni strzał: ${lastShot}`,
  ];
}
function updateHud(): void {
  const ammo = AMMO[ammoIdx]!;
  hud.textContent =
    `FPS ${fps.toFixed(0)}  najgorsza klatka ${worstMs.toFixed(1)} ms   trójkąty ${chunks.triangles.toLocaleString()}   pełna budowa ${buildMs.toFixed(0)} ms\n` +
    `amunicja [${ammoIdx + 1}/${AMMO.length}] ${ammo.name}  (${ammo.muzzleVelocityMs} m/s, ${(ammo.massKg * 1000).toFixed(1)} g)\n` +
    `magazynek ${magazines.get(currentWeapon().id)}/${currentWeapon().magazine}${reloadLeft > 0 ? `  PRZEŁADOWANIE ${reloadLeft.toFixed(1)} s` : ""}   [V] przeładuj\n` +
    `${targetStatusLine()}\n` +
    `solver ciał: ${solverMs.toFixed(2)} ms/klatkę (najgorsza ${solverWorst.toFixed(1)} ms), ciał ${fragments.count}\n` +
    `lot pocisku: ${VIS_SPEEDS[visIdx]} m/s${visIdx === 0 ? " (slow-mo)" : ""}   w locie ${projectiles.active}, w ścianach ${projectiles.restingCount}, odłamków ${debris.count}, pyłu ${dust.count}, oderwanych ${fragments.count} (szukanie ${lastDetachMs.toFixed(1)} ms)\n` +
    `strzały ${shots}   symulacja ${lastSim.toFixed(1)} ms   przebudowa ${lastRebuild.chunks} chunków / ${lastRebuild.ms.toFixed(1)} ms\n` +
    `ostatni: ${lastShot}`;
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
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  dust.clear();
  explosions.warm(camera.position);
  for (const m of dummies) scene.remove(m);
  clearTrace();
  debris.clear();
}
setSnapshot(() => ({
  shots, ammo: AMMO[ammoIdx]?.name, lastShot, worstFrameMs: Math.round(worstMs),
  blasts: blasts.length, work: work.length, spawnQueue: spawnQueue.length, overloadQueue: overloadQueue.length, chunksPending: chunks.pending,
  bodies: fragments.count, bodyKinds: fragments.debugInfo().reduce<Record<string, number>>((m, d) => { m[d.kind] = (m[d.kind] ?? 0) + 1; return m; }, {}), debris: debris.count, projectilesActive: projectiles.active, projectilesResting: projectiles.restingCount,
  camera: [camera.position.x, camera.position.y, camera.position.z].map((v) => +v.toFixed(2)), yaw: +yaw.toFixed(2), pitch: +pitch.toFixed(2),
  field: [field.nx, field.ny, field.nz], scena: mapFile.base,
  render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometrie: renderer.info.memory.geometries, tekstury: renderer.info.memory.textures, renderMs: +renderMs.toFixed(1) },
  heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576),
}));
requestAnimationFrame(frame);

// Do debugowania z konsoli / automatyzacji.
(window as unknown as Record<string, unknown>).__game = { shoot, get field() { return field; }, camera, setView: (y: number, p: number) => { yaw = y; pitch = p; }, setAmmo: (i: number) => { ammoIdx = i; } };
