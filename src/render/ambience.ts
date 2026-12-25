import * as THREE from "three";
import type { LightFixture } from "../world/gen/brush";
import type { EnvCfg, MapMeta } from "../world/gen/sector";
import { createNightSky } from "./sky";
import { createSkyline } from "./skyline";

/**
 * Otoczenie map generowanych (`EnvCfg` w `data/mapgen.json`): niebo, mgła, światło rozproszone i księżyc, migoczące pochodnie, lampy na prętach, latarka gracza (T), płomienie z cząstek, unoszący się kurz.
 * Światła: stała pula `POOL` świateł punktowych (bez cieni) przypisywana co 0,15 s do najbliższych zapalonych opraw; liczba świateł w scenie
 * nie zmienia się w trakcie gry (zmiana kompilowałaby wszystkie shadery), więc zgaszona oprawa i wyłączona latarka mają natężenie 0.
 * Latarka to `SpotLight` z cieniem 1024²: mapę cieni odświeżamy co klatkę tylko w lochach (słońce wyłączone, więc to tylko ona).
 * Oprawa gaśnie, gdy w punkcie mocowania nie ma już materiału (zestrzelony uchwyt albo pręt lampy, `solidAt`).
 */
const POOL = 6;
const SUN_SHADOW_S = 0.5;
const TORCH_COLOR = 0xff8a3c;
const LAMP_COLOR = 0xffcf8a;

export interface AmbienceDeps {
  scene: THREE.Scene;
  camera: THREE.Camera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  solidAt: (x: number, y: number, z: number) => boolean;
}

interface FixtureState { f: LightFixture; lit: boolean; seed: number; flame: THREE.Sprite[]; glow: THREE.Sprite }

export class DungeonAmbience {
  private group = new THREE.Group();
  readonly pool: THREE.PointLight[] = [];
  private fixtures: FixtureState[] = [];
  private flashlight: THREE.SpotLight;
  private saved: { bg: THREE.Color | THREE.Texture | null; fog: THREE.Fog | THREE.FogExp2 | null; hemi: number; sun: boolean; sunShadow: boolean; sunK: number; sunColor: THREE.Color } | null = null;
  private hemi: THREE.HemisphereLight | null = null;
  private hemiColors: [THREE.Color, THREE.Color] | null = null;
  private sunT = 0;
  private assignT = 0;
  private checkT = 0;
  private t = 0;
  private dust: THREE.Points;
  private dustVel: Float32Array;
  private embers: THREE.Points;
  private emberLife: Float32Array;
  private emberVel: Float32Array;
  private emberNext = 0;
  flashlightOn = true;
  active = false;

  constructor(private d: AmbienceDeps) {
    for (let i = 0; i < POOL; i++) {
      const l = new THREE.PointLight(TORCH_COLOR, 0, 9, 2);
      l.castShadow = false;
      this.pool.push(l);
      this.group.add(l);
    }
    this.flashlight = new THREE.SpotLight(0xf3f0e6, 0, 30, 0.6, 1, 1.5);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.bias = -0.0006;
    this.flashlight.shadow.normalBias = 0.02;
    this.flashlight.shadow.camera.near = 0.1;
    this.group.add(this.flashlight, this.flashlight.target);
    // Kurz: 1500 drobin w sześcianie 10 m wokół kamery, dryf i powolne opadanie; świecą tylko w świetle (addytywne, ciemne).
    const N = 1500, pos = new Float32Array(N * 3);
    this.dustVel = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 10; pos[i * 3 + 1] = Math.random() * 3.5; pos[i * 3 + 2] = (Math.random() - 0.5) * 10;
      this.dustVel[i * 3] = (Math.random() - 0.5) * 0.04; this.dustVel[i * 3 + 1] = -0.01 - Math.random() * 0.02; this.dustVel[i * 3 + 2] = (Math.random() - 0.5) * 0.04;
    }
    const dot = glowTexture();
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x8a7a60, size: 0.01, map: dot, transparent: true, opacity: 0.4, depthWrite: false }));
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
    // Iskry z pochodni: pula 200 punktów unoszących się i gasnących.
    const E = 200;
    this.emberLife = new Float32Array(E);
    this.emberVel = new Float32Array(E * 3);
    const ep = new Float32Array(E * 3).fill(-100);
    const eg = new THREE.BufferGeometry();
    eg.setAttribute("position", new THREE.BufferAttribute(ep, 3));
    this.embers = new THREE.Points(eg, new THREE.PointsMaterial({ color: new THREE.Color(5, 1.9, 0.5), size: 0.016, map: dot, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    this.embers.frustumCulled = false;
    this.group.add(this.embers);
  }

  private night: ReturnType<typeof createNightSky> | null = null;
  private skyline: THREE.Mesh | null = null;
  private signs: Array<{ mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; mount: { x: number; y: number; z: number } }> = [];

  enter(meta: Pick<MapMeta, "lights" | "env" | "signs" | "seed" | "sector" | "start">, size: { x: number; z: number }): void {
    if (this.active) this.exit();
    const fixtures = meta.lights, env = meta.env;
    const { scene, sun } = this.d;
    this.hemi = scene.children.find((o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight) ?? null;
    this.saved = { bg: scene.background as THREE.Color, fog: scene.fog as THREE.Fog, hemi: this.hemi?.intensity ?? 0, sun: sun.visible, sunShadow: sun.castShadow, sunK: sun.intensity, sunColor: sun.color.clone() };
    const sky = scene.getObjectByName("niebo");
    if (sky) sky.visible = false;
    scene.background = new THREE.Color(env.sky);
    scene.fog = new THREE.FogExp2(env.fog, env.fogDensity);
    if (this.hemi) {
      // Światło rozproszone (pod ziemią odbite od murów): słabe i chłodne, żeby cienie nie były czarną plamą (kontrast z ciepłymi pochodniami).
      this.hemiColors = [this.hemi.color.clone(), this.hemi.groundColor.clone()];
      this.hemi.intensity = env.hemi;
      this.hemi.color.set(env.hemiSky);
      this.hemi.groundColor.set(env.hemiGround);
    }
    sun.visible = sun.castShadow = env.sun > 0;
    sun.intensity = env.sun;
    sun.color.set(env.sunColor);
    // Latarka odświeża cienie co klatkę; księżyc stoi, więc jego mapę liczymy najwyżej co `SUN_SHADOW_S`.
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
    this.sunT = 0;
    if (env.stars) {
      this.night ??= createNightSky();
      const u = this.night.material.uniforms;
      u.uMoon!.value.copy(sun.position).sub(sun.target.position).normalize(); u.uHorizon!.value.set(env.fog); u.uStars!.value = env.stars;
      this.group.add(this.night);
    }
    if (env.skyline) this.group.add((this.skyline = createSkyline(size, meta.seed * 31 + meta.sector + 1, meta.start.y)));
    this.signs = meta.signs.map((s) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ map: signTexture(s.text, s.color, s.w / s.h), color: new THREE.Color(1.5, 1.5, 1.5) }));
      mesh.position.set(s.x, s.y, s.z); mesh.rotation.y = s.yaw + Math.PI; // lico w stronę, w którą patrzy kamera o tym obrocie
      this.group.add(mesh);
      return { mesh, mount: s.mount };
    });
    const flameTex = flameTexture(), glowTex = glowTexture();
    this.fixtures = fixtures.map((f, i) => {
      const torch = f.kind === "torch";
      const flame: THREE.Sprite[] = [];
      if (torch) for (let k = 0; k < 3; k++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, color: k === 0 ? new THREE.Color(5, 3.4, 1.6) : new THREE.Color(3.4, 1.15, 0.28), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        s.position.set(f.x, f.y, f.z);
        this.group.add(s);
        flame.push(s);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: torch ? 0xff7a28 : 0xffc070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: torch ? 0.35 : 0.5 }));
      glow.position.set(f.x, f.y, f.z);
      glow.scale.setScalar(torch ? 0.9 : 0.6);
      this.group.add(glow);
      return { f, lit: true, seed: i * 7.31, flame, glow };
    });
    scene.add(this.group);
    this.active = true;
    this.assignT = 0;
  }

  exit(): void {
    if (!this.active) return;
    const { scene, sun } = this.d;
    for (const s of this.fixtures) { for (const fl of s.flame) { this.group.remove(fl); fl.material.dispose(); } this.group.remove(s.glow); s.glow.material.dispose(); }
    this.fixtures = [];
    if (this.night) this.group.remove(this.night);
    for (const m of [...this.signs.map((s) => s.mesh), ...(this.skyline ? [this.skyline] : [])]) {
      const mat = m.material as THREE.MeshBasicMaterial;
      this.group.remove(m); m.geometry.dispose(); mat.map?.dispose(); mat.dispose();
    }
    this.signs = []; this.skyline = null;
    scene.remove(this.group);
    const sky = scene.getObjectByName("niebo");
    if (sky) sky.visible = true;
    if (this.saved) {
      scene.background = this.saved.bg as THREE.Color;
      scene.fog = this.saved.fog;
      if (this.hemi) { this.hemi.intensity = this.saved.hemi; if (this.hemiColors) { this.hemi.color.copy(this.hemiColors[0]); this.hemi.groundColor.copy(this.hemiColors[1]); } }
      sun.visible = this.saved.sun;
      sun.castShadow = this.saved.sunShadow;
      sun.intensity = this.saved.sunK;
      sun.color.copy(this.saved.sunColor);
      sun.shadow.autoUpdate = true;
    }
    this.active = false;
  }

  /** Jasność miejsca 0–1 od zapalonych opraw (`clear`: czy nic nie zasłania oprawy); do wzroku zombie, nie do rysowania. */
  lightAt(p: { x: number; y: number; z: number }, clear: (from: { x: number; y: number; z: number }) => boolean): number {
    let sum = 0;
    for (const s of this.fixtures) {
      if (!s.lit) continue;
      const R = s.f.kind === "torch" ? 9.5 : 11, d = Math.hypot(s.f.x - p.x, s.f.y - p.y, s.f.z - p.z);
      if (d < R && clear(s.f)) sum += (1 - d / R) ** 4; // stromo, jak naprawdę gaśnie światło oprawy: między pochodniami zostaje półmrok
      if (sum >= 1) return 1;
    }
    return sum;
  }

  /** Zapalone / zgaszone oprawy (do HUD i testów). */
  litCount(): number { return this.fixtures.filter((s) => s.lit).length; }

  update(dt: number): void {
    if (!this.active) return;
    this.t += dt;
    const cam = this.d.camera;
    const cp = cam.position;
    // Oprawy: co 0,25 s sprawdzamy mocowanie w polu (zestrzelone gaśnie na stałe).
    this.checkT -= dt;
    if (this.checkT <= 0) {
      this.checkT = 0.25;
      for (const s of this.fixtures) {
        if (!s.lit) continue;
        const m = s.f.mount;
        if (!this.d.solidAt(m.x, m.y, m.z)) {
          s.lit = false;
          for (const fl of s.flame) fl.visible = false;
          s.glow.visible = false;
        }
      }
    }
    if (this.checkT === 0.25) for (const s of this.signs) if (s.mesh.visible && !this.d.solidAt(s.mount.x, s.mount.y, s.mount.z)) s.mesh.visible = false;
    if (this.night) this.night.material.uniforms.uTime!.value = this.t;
    // Pula świateł: najbliższe zapalone oprawy (co 0,15 s); migotanie co klatkę.
    this.assignT -= dt;
    if (this.assignT <= 0) {
      this.assignT = 0.15;
      const lit = this.fixtures.filter((s) => s.lit).sort((a, b) => dist2(a.f, cp) - dist2(b.f, cp));
      this.pool.forEach((l, i) => { l.userData.fx = lit[i] ?? null; });
    }
    for (const l of this.pool) {
      const s = l.userData.fx as FixtureState | null;
      if (!s || !s.lit) { l.intensity = 0; continue; }
      const torch = s.f.kind === "torch";
      const fl = flicker(this.t * (torch ? 9 : 3), s.seed);
      l.color.setHex(torch ? TORCH_COLOR : LAMP_COLOR);
      l.intensity = torch ? 3.2 * (0.78 + 0.22 * fl) : 2.8 * (0.94 + 0.06 * fl);
      l.distance = torch ? 9.5 : 11;
      l.position.set(s.f.x + (torch ? (fl - 0.5) * 0.03 : 0), s.f.y + (torch ? 0.05 : -0.05), s.f.z);
    }
    // Płomienie: trzy nakładające się, drgające sprite'y; iskry.
    for (const s of this.fixtures) {
      if (!s.lit) continue;
      s.flame.forEach((fl, k) => {
        const a = this.t * (7 + k * 3) + s.seed + k;
        const h = 0.16 + 0.05 * Math.sin(a) + 0.03 * Math.sin(a * 2.3);
        fl.scale.set(0.11 - k * 0.02 + 0.015 * Math.sin(a * 1.7), h * (1 - k * 0.15), 1);
        fl.position.set(s.f.x + 0.012 * Math.sin(a * 1.3), s.f.y + h * 0.35 + k * 0.01, s.f.z + 0.012 * Math.cos(a * 1.1));
      });
      if (s.f.kind === "torch" && Math.random() < dt * 3) this.ember(s.f);
    }
    this.stepEmbers(dt);
    this.stepDust(dt, cp);
    // Latarka: przy kamerze (lekko w prawo i w dół jak w dłoni), świeci w kierunku patrzenia.
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    this.flashlight.position.copy(cp).addScaledVector(right, 0.18).add(new THREE.Vector3(0, -0.12, 0));
    this.flashlight.target.position.copy(cp).addScaledVector(fwd, 6);
    this.flashlight.target.updateMatrixWorld();
    this.flashlight.intensity = this.flashlightOn ? 20 : 0;
    if (this.d.sun.visible && (this.sunT -= dt) <= 0) { this.sunT = SUN_SHADOW_S; this.d.sun.shadow.needsUpdate = true; this.d.renderer.shadowMap.needsUpdate = true; }
    // Mapa cieni latarki: porusza się z graczem.
    if (this.flashlightOn) this.d.renderer.shadowMap.needsUpdate = true;
  }

  private ember(f: LightFixture): void {
    const k = this.emberNext;
    this.emberNext = (k + 1) % this.emberLife.length;
    const p = this.embers.geometry.getAttribute("position") as THREE.BufferAttribute;
    p.setXYZ(k, f.x + (Math.random() - 0.5) * 0.04, f.y + 0.08, f.z + (Math.random() - 0.5) * 0.04);
    this.emberVel[k * 3] = (Math.random() - 0.5) * 0.15;
    this.emberVel[k * 3 + 1] = 0.35 + Math.random() * 0.4;
    this.emberVel[k * 3 + 2] = (Math.random() - 0.5) * 0.15;
    this.emberLife[k] = 0.6 + Math.random() * 0.9;
  }

  private stepEmbers(dt: number): void {
    const p = this.embers.geometry.getAttribute("position") as THREE.BufferAttribute;
    const a = p.array as Float32Array;
    for (let k = 0; k < this.emberLife.length; k++) {
      if (this.emberLife[k]! <= 0) continue;
      this.emberLife[k]! -= dt;
      if (this.emberLife[k]! <= 0) { a[k * 3 + 1] = -100; continue; }
      const ev = this.emberVel;
      ev[k * 3] = ev[k * 3]! + (Math.random() - 0.5) * dt * 0.6;
      a[k * 3] = a[k * 3]! + ev[k * 3]! * dt; a[k * 3 + 1] = a[k * 3 + 1]! + ev[k * 3 + 1]! * dt; a[k * 3 + 2] = a[k * 3 + 2]! + ev[k * 3 + 2]! * dt;
    }
    p.needsUpdate = true;
  }

  private stepDust(dt: number, cp: THREE.Vector3): void {
    const p = this.dust.geometry.getAttribute("position") as THREE.BufferAttribute;
    const a = p.array as Float32Array, v = this.dustVel;
    for (let i = 0; i < a.length; i += 3) {
      a[i] = a[i]! + (v[i]! + 0.02 * Math.sin(this.t * 0.3 + i)) * dt; a[i + 1] = a[i + 1]! + v[i + 1]! * dt; a[i + 2] = a[i + 2]! + v[i + 2]! * dt;
      // Drobiny trzymają się sześcianu wokół kamery (zawijanie), wysokość 0–3,5 m.
      if (a[i]! - cp.x > 5) a[i] = a[i]! - 10; else if (a[i]! - cp.x < -5) a[i] = a[i]! + 10;
      if (a[i + 2]! - cp.z > 5) a[i + 2] = a[i + 2]! - 10; else if (a[i + 2]! - cp.z < -5) a[i + 2] = a[i + 2]! + 10;
      if (a[i + 1]! < 0.4) a[i + 1] = 3.5;
    }
    p.needsUpdate = true;
  }
}

function dist2(a: { x: number; y: number; z: number }, b: THREE.Vector3): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
}

/** Migotanie 0..1: suma kilku sinusów o niewspółmiernych częstotliwościach (bez losowania co klatkę: płynnie). */
function flicker(t: number, seed: number): number {
  return 0.5 + 0.25 * Math.sin(t + seed) + 0.15 * Math.sin(t * 2.31 + seed * 1.7) + 0.1 * Math.sin(t * 5.17 + seed * 0.3);
}

/** Szyld: litery w barwie neonu na ciemnej tablicy z ramką. */
function signTexture(text: string, color: string, aspect: number): THREE.Texture {
  const c = document.createElement("canvas"), H = 96;
  c.height = H; c.width = Math.round(H * aspect);
  const g = c.getContext("2d")!;
  g.fillStyle = "#14161b"; g.fillRect(0, 0, c.width, H);
  g.strokeStyle = color; g.lineWidth = 4; g.strokeRect(6, 6, c.width - 12, H - 12);
  g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = "700 54px system-ui, sans-serif";
  g.fillText(text, c.width / 2, H / 2 + 3, c.width - 36);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function flameTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 32; c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(16, 44, 2, 16, 36, 30);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.35, "rgba(255,200,120,0.8)");
  grd.addColorStop(1, "rgba(255,80,0,0)");
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(16, 0);
  g.bezierCurveTo(30, 28, 30, 60, 16, 62);
  g.bezierCurveTo(2, 60, 2, 28, 16, 0);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,0.9)");
  grd.addColorStop(0.3, "rgba(255,255,255,0.25)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
