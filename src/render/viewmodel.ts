import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneRigged } from "three/examples/jsm/utils/SkeletonUtils.js";
import viewJson from "../../data/viewmodels.json";
import { Hands } from "./hands";
import { backShadow } from "./shadowside";
import { ViewAnim, type HandPoseName, type ActionKind, type ViewInput, type V3t } from "./viewanim";
import { ThrowAnim, type ThrowFrame } from "./throwanim";

/**
 * Broń w kadrze: osobna scena w układzie kamery ze stałym polem widzenia (nie rozciąga się przy szerokim FOV gracza). Rysuje się do bufora HDR
 * świata przed obróbką obrazu (`render/postfx.ts`), więc ma to samo AO, bloom, krzywą filmową i korekcję barw. Głębia świata jest kasowana
 * tylko pod sylwetką broni (nie wchodzi w ściany). Światło z otoczenia: słońce z cieniem własnym (gaśnie, gdy gracz stoi w cieniu),
 * trzy najsilniejsze pochodnie, odbicia nieba albo lochów. Faktura metalu i tworzywa: szum w shaderze (modele nie mają tekstur). Modele GLB z `public/models/weapons/`
 * (konfiguracja `data/viewmodels.json`); zanim się wczytają albo gdy pliku brak, rysujemy prosty model zastępczy z brył o tej samej długości.
 * Punkty wylotu lufy i okna wyrzutowego przeliczamy do świata tak, żeby na ekranie leżały tam, gdzie widać je na modelu (błysk, łuski).
 */

export interface WeaponView {
  file: string;
  lengthM: number;
  hip: [number, number, number];
  adsZ: number;
  zoom: number;
  adsTimeS: number;
  boreY: number;
  sightY: number;
  portZ: number;
  /** Część długości od wylotu, w której szukamy najwyższego punktu linii celowania (gdy `sightY` = 0). */
  sightFront?: number;
  flip: boolean;
  /** Mechanika: domyślnie `auto` (zamek napędzany strzałem). */
  action?: ActionKind;
  /** Ruchome części modeli bez szkieletu: nazwy węzłów GLB i ruch przy pełnym wychyleniu. */
  parts?: PartDef[];
  rotationDeg: [number, number, number];
}
export const VIEWS = (viewJson as unknown as { weapons: Record<string, WeaponView> }).weapons;

export type PartRole = "slide" | "hammer" | "trigger" | "mag" | "pump" | "warhead";
export interface PartDef {
  nodes: string[];
  role: PartRole;
  /** Przesunięcie (m) w układzie broni: x w prawo, y w górę, z w tył. */
  move?: [number, number, number];
  /** Obrót wokół osi x (stopnie; dodatni unosi przód) i jego środek: ułamek długości od wylotu, ułamek wysokości od dołu. */
  turnDeg?: number;
  pivot?: [number, number];
}
interface Rigid { node: THREE.Object3D; def: PartDef; base: THREE.Matrix4; toParent: THREE.Matrix4; fromParent: THREE.Matrix4; pivot: THREE.Vector3 }

interface Loaded {
  group: THREE.Group;
  /** Gniazda w układzie modelu (po normalizacji): wylot lufy, okno wyrzutowe; wysokość linii celowania. */
  muzzle: THREE.Vector3;
  port: THREE.Vector3;
  sightY: number;
  /** Suwadło / zamek (część modelu zastępczego), przesuwane przy strzale. */
  slide: THREE.Object3D | null;
  /** Kości ruchomych części modelu (magazynek, zamek, rączka): położenie bazowe i przesunięcie na metr w układzie rodzica kości. */
  parts: Part[];
  rigid: Rigid[];
  fromFile: boolean;
}

interface Part { bone: THREE.Object3D; base: THREE.Vector3; perM: THREE.Vector3; role: "mag" | "bolt" | "handle" }

const VM_FOV = 54;
const DEG = Math.PI / 180;

export class ViewModel {
  readonly anim = new ViewAnim();
  /** Rzut granatem lewą ręką. */
  readonly throwing = new ThrowAnim();
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(VM_FOV, 1, 0.01, 10);
  private root = new THREE.Group();
  readonly hands = new Hands((m) => this.onNote?.(m));
  private models = new Map<string, Loaded>();
  private current = "";
  private pending = "";
  private hemi = new THREE.HemisphereLight(0xdfeaff, 0x6b5a45, 0.9);
  private sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
  private tmp = new THREE.Vector3();
  private lamps = [0, 1, 2].map(() => new THREE.PointLight(0xffffff, 0, 9, 2));
  private envDay: THREE.Texture;
  private envDark: THREE.Texture;
  /** Udział słońca (0 = gracz w cieniu), wygładzany; `sunlit` sprawdza promień do słońca. */
  private lit = 1;
  private litT = 0;
  sunlit: (() => boolean) | null = null;
  /** Kasowanie głębi pod sylwetką broni: głębokość 1 niezależnie od tego, co jest w buforze. */
  private punch = new THREE.MeshBasicMaterial({ colorWrite: false, depthFunc: THREE.AlwaysDepth });
  visible = true;
  /** Strojenie i e2e: celowanie bez PPM. */
  debugAim = false;
  /** Komunikaty (wczytanie / brak pliku) do okruszków crashlogu. */
  onNote: ((msg: string) => void) | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.root.add(this.hands.group);
    this.scene.add(this.root, this.hemi, this.sun, this.sun.target, ...this.lamps);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -0.7, right: 0.7, top: 0.7, bottom: -0.7, near: 0.5, far: 5 });
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.004;
    this.sun.shadow.radius = 3;
    this.sun.target.position.set(0.12, -0.12, -0.45);
    // Odbicia dla metalu: bez mapy otoczenia materiały PBR z GLB wychodzą prawie czarne.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envDay = pmrem.fromScene(dayEnvironment(), 0.02, 0.05, 20).texture;
    this.envDark = pmrem.fromScene(darkEnvironment(), 0.02, 0.05, 20).texture;
    this.scene.environment = this.envDay;
    pmrem.dispose();
    for (const [id, v] of Object.entries(VIEWS)) {
      this.models.set(id, placeholder(id, v));
      this.load(id, v);
    }
    this.anim.onSwap = () => this.show(this.pending);
  }

  private load(id: string, v: WeaponView): void {
    new GLTFLoader().load(
      v.file,
      (gltf) => {
        fixSpecGloss(gltf);
        const m = normalize(gltf.scene, v);
        gunSurface(m.group);
        const was = this.models.get(id);
        this.models.set(id, m);
        if (this.current === id && was) { this.root.remove(was.group); this.root.add(m.group); }
        this.onNote?.(`broń w kadrze: wczytano ${v.file}`);
      },
      undefined,
      () => this.onNote?.(`broń w kadrze: brak ${v.file}, model zastępczy`),
    );
  }

  /** Kopia modelu broni do pokazania w świecie (leży na ziemi); null = brak modelu. */
  displayModel(id: string): THREE.Object3D | null {
    const m = this.models.get(id);
    if (!m) return null;
    const c = cloneRigged(m.group);
    c.position.set(0, 0, 0); c.rotation.set(0, 0, 0);
    c.traverse((o) => { o.frustumCulled = true; });
    return c;
  }
  get weaponId(): string { return this.current; }
  get loadedFromFile(): string[] { return [...this.models].filter(([, m]) => m.fromFile).map(([id]) => id); }

  /** Wybór broni: przy pierwszym wywołaniu od razu, potem przez animację zmiany. */
  select(id: string): void {
    if (!this.models.has(id) || id === this.pending) return;
    this.pending = id;
    if (!this.current) this.show(id);
    else this.anim.switchWeapon();
  }

  private show(id: string): void {
    const prev = this.models.get(this.current);
    if (prev) this.root.remove(prev.group);
    this.current = id;
    const m = this.models.get(id);
    if (m) this.root.add(m.group);
  }

  /** Położenie bazowe przy celowaniu: linia celowania w osi kamery. */
  private adsPos(): V3t {
    const v = VIEWS[this.current]!, m = this.models.get(this.current)!;
    return { x: 0, y: -m.sightY, z: v.adsZ };
  }

  get action(): ActionKind { return VIEWS[this.current]?.action ?? "auto"; }
  get adsTimeS(): number { return VIEWS[this.current]?.adsTimeS ?? 0.2; }
  get zoom(): number { return VIEWS[this.current]?.zoom ?? 1; }

  update(dt: number, inp: Omit<ViewInput, "adsTimeS">): void {
    this.anim.update(dt, { ...inp, adsTimeS: this.adsTimeS });
    const v = VIEWS[this.current];
    if (!v) return;
    const hip = { x: v.hip[0], y: v.hip[1], z: v.hip[2] };
    const p = this.anim.pose(hip, this.adsPos());
    this.throwing.update(dt);
    this.thrown = this.throwing.frame();
    if (this.thrown) { const k = this.thrown.low; p.x += 0.03 * k; p.y -= 0.07 * k; p.pitch -= 0.12 * k; p.roll += 0.22 * k; }
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(p.pitch, p.yaw, p.roll, "YXZ");
    const m = this.models.get(this.current);
    if (m?.slide) m.slide.position.z = (m.slide.userData.z0 as number) + this.anim.slide * v.lengthM * 0.12;
    if (m) for (const part of m.parts) {
      // Magazynek wychodzi w dół o 25 cm (poza kadr), zamek cofa się o 8% długości broni (ok. skok zamka karabinu).
      const d = part.role === "mag" ? this.anim.magOut * 0.25 : (part.role === "handle" ? this.anim.handleBack : this.anim.boltBack) * v.lengthM * 0.08;
      part.bone.position.copy(part.base).addScaledVector(part.perM, d);
    }
    this.updateHands(v, m);
    if (m) for (const r of m.rigid) this.moveRigid(r, v.action ?? "auto");
    this.root.updateMatrixWorld(true);
  }

  /** Przesunięcie (m, układ broni) części, którą trzyma lewa ręka w danej pozie. */
  private handOffset(pose: HandPoseName, v: WeaponView): [number, number, number] {
    const a = this.anim, part = (role: PartRole) => v.parts?.find((p) => p.role === role)?.move;
    const by = (mv: [number, number, number] | undefined, k: number): [number, number, number] => (mv ? [mv[0] * k, mv[1] * k, mv[2] * k] : [0, 0, 0]);
    switch (pose) {
      case "hold": return by(part("pump"), a.pumpBack);
      case "mag": return v.action === "launcher" ? by(part("warhead"), a.warheadOut ?? 1) : by(part("mag") ?? [0, -0.25, 0], a.magOut);
      case "bolt": return by(part("slide") ?? [0, 0, v.lengthM * 0.08], part("slide") ? a.boltBack : a.handleBack);
      case "shell": return [0, 0, 0];
      case "pouch": return [-0.1, -0.34, 0.16];
    }
  }
  private updateHands(v: WeaponView, m: Loaded | undefined): void {
    const mix = this.anim.leftHand(v.action ?? "auto");
    this.root.updateMatrix();
    this.hands.update(m?.fromFile ? this.current : "", this.root.matrix, mix, this.handOffset(mix.a, v), this.handOffset(mix.b, v), this.anim.trigger, mix.carrying && mix.hold === "shell", this.anim.ads, this.thrown);
    this.carrying = mix.carrying && mix.hold === "mag";
  }
  private carrying = false;
  private thrown: ThrowFrame | null = null;

  private moveRigid(r: Rigid, action: ActionKind): void {
    const a = this.anim, d = r.def;
    let k = 0;
    switch (d.role) {
      case "slide": k = a.boltBack; break;
      case "hammer": k = a.hammer(action); break;
      case "trigger": k = a.trigger; break;
      case "mag": k = a.magOut; break;
      case "pump": k = a.pumpBack; break;
      case "warhead": { const w = a.warheadOut; r.node.visible = w !== null; k = w ?? 0; break; }
    }
    const mv = d.move ?? [0, 0, 0];
    if (d.role === "warhead" && this.carrying) { r.node.matrix.copy(r.toParent).multiply(this.hands.carry).multiply(r.fromParent).multiply(r.base); return; }
    // Ruch w układzie broni przeniesiony do układu rodzica węzła: T·R(wokół środka obrotu).
    M1.makeTranslation(r.pivot.x + mv[0] * k, r.pivot.y + mv[1] * k, r.pivot.z + mv[2] * k);
    M1.multiply(M2.makeRotationX((d.turnDeg ?? 0) * DEG * k)).multiply(M2.makeTranslation(-r.pivot.x, -r.pivot.y, -r.pivot.z));
    r.node.matrix.copy(r.toParent).multiply(M1).multiply(r.fromParent).multiply(r.base);
  }

  /**
   * Rysuje broń na obrazie świata. `hdr` = bieżący cel to bufor HDR świata z głębią (dalej idzie obróbka obrazu); inaczej na płótno z własną
   * krzywą filmową. `lights`: światła punktowe w pobliżu (pula lochów).
   */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, sunLight: THREE.DirectionalLight, lights: readonly THREE.PointLight[], hdr: boolean): void {
    if (!this.visible || !this.current) return;
    const cam = this.cam, day = sunLight.visible;
    // Ta sama bliska i daleka płaszczyzna co w świecie: AO czyta głębię broni i świata z jednego bufora.
    cam.aspect = camera.aspect; cam.near = camera.near; cam.far = camera.far;
    cam.updateProjectionMatrix();
    const inv = QI.copy(camera.quaternion).invert();
    if (--this.litT <= 0) { this.litT = 6; this.lit += ((day && (this.sunlit?.() ?? true) ? 1 : 0) - this.lit) * 0.5; }
    if (day) this.tmp.copy(sunLight.position).sub(sunLight.target.position).normalize().applyQuaternion(inv);
    else this.tmp.set(-0.5, 0.8, 0.3).normalize(); // lochy: słabe światło odbite od latarki i murów
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.tmp, 2.5);
    this.sun.intensity = day ? sunLight.intensity * (0.06 + 0.94 * this.lit) : 0.35;
    this.sun.color.setHex(day ? 0xfff2dc : 0xffd2a0);
    this.hemi.intensity = day ? 0.55 : 0.12;
    this.hemi.position.set(0, 1, 0).applyQuaternion(inv);
    this.scene.environment = day ? this.envDay : this.envDark;
    this.scene.environmentIntensity = day ? 0.55 + 0.35 * this.lit : 0.5;
    // Odbicia obracają się ze światem: niebo zostaje nad głową, gdy gracz patrzy w dół.
    this.scene.environmentRotation.setFromQuaternion(inv);
    // Trzy pochodnie, które najmocniej świecą na gracza, w układzie kamery.
    const near = lights.filter((l) => l.intensity > 0).map((l) => ({ l, e: l.intensity / Math.max(0.3, l.position.distanceToSquared(camera.position)) })).sort((p, q) => q.e - p.e);
    this.lamps.forEach((o, i) => {
      const l = near[i]?.l;
      o.intensity = l?.intensity ?? 0;
      if (!l) return;
      o.color.copy(l.color); o.distance = l.distance; o.decay = l.decay;
      o.position.copy(l.position).sub(camera.position).applyQuaternion(inv);
    });
    const auto = renderer.autoClear, map = renderer.shadowMap.needsUpdate, tone = renderer.toneMapping, expo = renderer.toneMappingExposure;
    renderer.autoClear = false;
    renderer.shadowMap.needsUpdate = false; // kasowanie głębi bez cieni: mapa cieni przy zakresie 1..1 byłaby pusta
    if (hdr) {
      const gl = renderer.getContext();
      gl.depthRange(1, 1);
      this.scene.overrideMaterial = this.punch;
      renderer.render(this.scene, cam);
      this.scene.overrideMaterial = null;
      gl.depthRange(0, 1);
    } else {
      renderer.clearDepth();
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.25;
    }
    renderer.shadowMap.needsUpdate = true;
    renderer.render(this.scene, cam);
    renderer.toneMapping = tone; renderer.toneMappingExposure = expo;
    renderer.autoClear = auto;
    renderer.shadowMap.needsUpdate = map;
  }

  /** Punkt świata, który na ekranie pokrywa się z gniazdem modelu (wylot lufy albo okno wyrzutowe). */
  socketWorld(which: "muzzle" | "port", camera: THREE.PerspectiveCamera, out = new THREE.Vector3()): THREE.Vector3 {
    const m = this.models.get(this.current);
    if (!m) return out.copy(camera.position);
    this.cam.aspect = camera.aspect;
    this.cam.updateProjectionMatrix();
    const local = (which === "muzzle" ? m.muzzle : m.port).clone().applyMatrix4(m.group.matrixWorld); // układ kamery broni
    const dist = local.length();
    const ndc = local.clone().project(this.cam);
    const dir = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize();
    return out.copy(camera.position).addScaledVector(dir, dist);
  }

  /** Rozgrzewka shaderów modeli (wszystkie bronie raz). */
  warm(renderer: THREE.WebGLRenderer): void {
    for (const m of this.models.values()) this.root.add(m.group);
    renderer.compile(this.scene, this.cam);
    for (const m of this.models.values()) this.root.remove(m.group);
    const cur = this.models.get(this.current);
    if (cur) this.root.add(cur.group);
  }
}

const QI = new THREE.Quaternion(), M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4();

/** Odbicia na otwartym terenie: jasny pas horyzontu, niebo z chmurami (barwa uśredniona, bez głębokiego błękitu zenitu) i nasłoneczniona ziemia. */
function dayEnvironment(): THREE.Scene {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(8, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    vertexShader: "varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vD; void main() {
  vec3 d = normalize(vD);
  float cloud = smoothstep(0.1, 0.9, 0.5 + 0.5 * sin(d.x * 5.0 + 1.3) * cos(d.z * 4.0 + d.x * 2.0));
  vec3 sky = mix(vec3(1.0, 0.95, 0.87), mix(vec3(0.30, 0.36, 0.46), vec3(0.95, 0.93, 0.9), cloud * 0.6), smoothstep(0.0, 0.55, d.y));
  vec3 ground = mix(vec3(0.30, 0.23, 0.15), vec3(0.13, 0.10, 0.07), smoothstep(0.0, -0.8, d.y));
  gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.02, 0.03, d.y)), 1.0);
}`,
  })));
  return s;
}
/** Odbicia w lochach: ciemny mur, kilka ciepłych płomieni i jaśniejsza posadzka w świetle latarki. */
function darkEnvironment(): THREE.Scene {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0.012, 0.009, 0.007);
  const patch = (x: number, y: number, z: number, w: number, h: number, c: THREE.Color) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  patch(-4, 1.2, -2, 0.7, 1.1, new THREE.Color(9, 4, 1.3)); patch(3.5, 1.4, -4, 0.6, 0.9, new THREE.Color(7, 3, 1)); patch(1, 1.6, 5, 0.7, 1, new THREE.Color(7, 3.2, 1.1));
  patch(0, -1.6, -3, 4, 3, new THREE.Color(0.1, 0.085, 0.07)); patch(0, 2.6, 0, 3, 5, new THREE.Color(0.05, 0.03, 0.02));
  return s;
}

/**
 * Powierzchnia broni: modele mają jednolite kolory bez tekstur, więc wyglądały jak z papieru. Szare i czarne części to oksydowany metal
 * i tworzywo (częściowe odbicia), a shader dodaje w układzie modelu drobną fakturę: zmienną chropowatość, zabrudzenia, rysy i mikrorelief.
 */
function gunSurface(group: THREE.Object3D): void {
  const done = new Set<THREE.Material>(), p = new THREE.Vector3(), q = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // Skala: ile metrów broni przypada na jednostkę wierzchołka (także przez kości modelu ze szkieletem).
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute, sk = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
    const at = (i: number, out: THREE.Vector3) => { if (sk) sk.getVertexPosition(i, out); else out.fromBufferAttribute(pos, i); return out.applyMatrix4(mesh.matrixWorld); };
    const raw = new THREE.Box3().setFromBufferAttribute(pos), real = new THREE.Box3();
    for (let i = 0; i < pos.count; i += Math.max(1, pos.count >> 9)) real.expandByPoint(at(i, p));
    const scale = real.getSize(p).length() / Math.max(1e-6, raw.getSize(q).length());
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const m = mat as THREE.MeshStandardMaterial;
      if (!m.isMeshStandardMaterial || done.has(m)) continue;
      done.add(m);
      const c = m.color, hi = Math.max(c.r, c.g, c.b), lo = Math.min(c.r, c.g, c.b);
      // Czernie autorów (albedo 0,4–3%) są ciemniejsze niż sadza; oksydowana stal i polimer odbijają ok. 5–12% [P].
      if (!m.map && hi < 0.12) c.setRGB(0.066 + c.r * 1.6, 0.064 + c.g * 1.6, 0.062 + c.b * 1.6);
      if (!m.map && hi - lo < 0.06) { m.metalness = Math.max(m.metalness, 0.4); m.roughness = Math.min(0.52, Math.max(0.34, m.roughness)); }
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uGunScale = { value: scale };
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vGun; uniform float uGunScale;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvGun = position * uGunScale;");
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", `#include <common>
varying vec3 vGun; float gGrime, gFine;
float gh(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float gn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
          .replace("#include <color_fragment>", `#include <color_fragment>
gGrime = gn(vGun * 38.0) * 0.6 + gn(vGun * 95.0) * 0.4; gFine = gn(vGun * 900.0);
diffuseColor.rgb *= 0.72 + 0.5 * gGrime;
// Starcia do gołego metalu: drobne kropki i krótkie rysy wzdłuż broni.
float gWear = smoothstep(0.80, 0.9, gn(vGun * 420.0)) * 0.5 + smoothstep(0.83, 0.92, gn(vGun * vec3(700.0, 700.0, 90.0))) * 0.5;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.33, 0.31), gWear * smoothstep(0.45, 0.7, gGrime) * 0.6);`)
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (gGrime - 0.5) * 0.38 + (gFine - 0.5) * 0.12, 0.2, 1.0);")
          .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
{ // Mikrorelief z pochodnych szumu (ziarno parkeryzacji i tworzywa), zanika, gdy ziarno jest mniejsze od piksela.
  vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
  float k = 0.00005 * smoothstep(1.2, 0.3, length(fwidth(vGun)) * 900.0), hx = dFdx(gFine) * k, hy = dFdy(gFine) * k;
  vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1);
  normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2));
}`);
      };
      m.customProgramCacheKey = () => "gun-surface";
      m.needsUpdate = true;
    }
  });
}

/**
 * Materiały w starym rozszerzeniu KHR_materials_pbrSpecularGlossiness (część eksportów Sketchfab): Three.js r150+ go nie czyta i daje
 * biały materiał. Przepisujemy kolor rozproszenia na `color`, połysk na chropowatość (1 − glossiness), metal = 0.
 */
function fixSpecGloss(gltf: { scene: THREE.Object3D; parser: { json: { materials?: Array<{ extensions?: Record<string, { diffuseFactor?: number[]; glossinessFactor?: number }> }> }; associations: Map<object, { materials?: number }> } }): void {
  const defs = gltf.parser.json.materials ?? [];
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const idx = gltf.parser.associations.get(mat)?.materials;
      const sg = idx !== undefined ? defs[idx]?.extensions?.KHR_materials_pbrSpecularGlossiness : undefined;
      if (!sg) continue;
      const std = mat as THREE.MeshStandardMaterial;
      const d = sg.diffuseFactor ?? [1, 1, 1, 1];
      std.color.setRGB(d[0]!, d[1]!, d[2]!, THREE.LinearSRGBColorSpace);
      std.roughness = 1 - (sg.glossinessFactor ?? 0);
      std.metalness = 0;
      std.needsUpdate = true;
    }
  });
}

/** Model GLB → najdłuższa oś wzdłuż Z, wylot w −Z, skala do `lengthM`, środek prostopadłościanu w zerze. */
export function normalize(src: THREE.Object3D, v: WeaponView): Loaded {
  // Lampy i kamery ze sceny autora (eksport Sketchfab) zmieniałyby oświetlenie sceny broni: usuwamy.
  const extra: THREE.Object3D[] = [];
  src.traverse((o) => { if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) extra.push(o); });
  for (const o of extra) o.removeFromParent();
  const inner = new THREE.Group();
  inner.add(src);
  src.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(src);
  const size = box.getSize(new THREE.Vector3());
  if (size.x >= size.y && size.x >= size.z) src.rotation.y = Math.PI / 2;
  else if (size.y >= size.x && size.y >= size.z) src.rotation.x = Math.PI / 2;
  if (v.flip) src.rotation.y += Math.PI;
  inner.rotation.set(v.rotationDeg[0] * DEG, v.rotationDeg[1] * DEG, v.rotationDeg[2] * DEG);
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const len = box.max.z - box.min.z;
  const s = v.lengthM / Math.max(len, 1e-6);
  const group = new THREE.Group();
  group.add(inner);
  inner.scale.setScalar(s);
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.sub(c);
  box.translate(c.clone().negate());
  src.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; backShadow(mesh); }
  });
  const h = box.max.y - box.min.y;
  const boreY = box.min.y + v.boreY * h;
  group.updateMatrixWorld(true);
  const parts: Part[] = [];
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  group.traverse((o) => {
    const name = o.name.toLowerCase();
    const role = /^mag_\d/.test(name) ? "mag" : /^bolt_\d/.test(name) ? "bolt" : /^charginghandle_\d/.test(name) ? "handle" : null;
    if (!role || !o.parent) return;
    // Kierunek ruchu w układzie broni (magazynek w dół, zamek w tył = +Z) przeliczony na 1 m w układzie rodzica kości.
    const dir = role === "mag" ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 0, 1);
    const parentToGroup = new THREE.Matrix4().multiplyMatrices(toGroup, o.parent.matrixWorld);
    const inv = parentToGroup.clone().invert();
    const a = new THREE.Vector3(0, 0, 0).applyMatrix4(parentToGroup);
    const perM = a.clone().add(dir).applyMatrix4(inv).sub(new THREE.Vector3(0, 0, 0).applyMatrix4(parentToGroup).applyMatrix4(inv));
    parts.push({ bone: o, base: o.position.clone(), perM, role });
  });
  const rigid: Rigid[] = [];
  for (const def of v.parts ?? []) for (const name of def.nodes) {
    const node = group.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name));
    if (!node?.parent) continue;
    node.updateMatrix();
    const fromParent = new THREE.Matrix4().multiplyMatrices(toGroup, node.parent.matrixWorld);
    const [pz, py] = def.pivot ?? [0, 0];
    node.matrixAutoUpdate = false;
    rigid.push({ node, def, base: node.matrix.clone(), fromParent, toParent: fromParent.clone().invert(), pivot: new THREE.Vector3(0, box.min.y + py * h, box.min.z + pz * (box.max.z - box.min.z)) });
  }
  return {
    group,
    muzzle: new THREE.Vector3(0, boreY, box.min.z),
    port: new THREE.Vector3(box.max.x * 0.8, boreY, box.min.z + v.portZ * (box.max.z - box.min.z)),
    sightY: v.sightY > 0 ? box.min.y + v.sightY * h : frontSightY(group, box, v.sightFront ?? 0.35),
    slide: null,
    parts,
    rigid,
    fromFile: true,
  };
}

/** Linia celowania: najwyższy punkt przedniej części broni (domyślnie 35% długości od wylotu: muszka, przyrządy RPG; strzelba bez szyny: komora). */
function frontSightY(group: THREE.Object3D, box: THREE.Box3, front = 0.35): number {
  const zMax = box.min.z + front * (box.max.z - box.min.z);
  let y = -Infinity;
  const p = new THREE.Vector3();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const pos = mesh.isMesh ? (mesh.geometry.attributes.position as THREE.BufferAttribute | undefined) : undefined;
    if (!pos) return;
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
    for (let i = 0; i < pos.count; i++) {
      if (skinned) skinned.getVertexPosition(i, p); // model ze szkieletem: pozycja po przekształceniu kośćmi
      else p.fromBufferAttribute(pos, i);
      p.applyMatrix4(mesh.matrixWorld);
      if (p.z <= zMax && p.y > y) y = p.y;
    }
  });
  return Number.isFinite(y) ? y + 0.004 : box.max.y;
}

/** Model zastępczy z brył (do czasu wczytania GLB): proporcje typowej broni danej klasy, ta sama długość. */
function placeholder(id: string, v: WeaponView): Loaded {
  const L = v.lengthM;
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.7, roughness: 0.45 });
  const poly = new THREE.MeshStandardMaterial({ color: 0x3a3631, metalness: 0.05, roughness: 0.8 });
  const g = new THREE.Group();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const tube = (r: number, len: number, z: number, y: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14), mat);
    m.rotation.x = Math.PI / 2;
    m.position.set(0, y, z);
    g.add(m);
    return m;
  };
  let slide: THREE.Object3D | null = null;
  let bore = 0, sight = 0.02;
  if (id === "pistol") {
    slide = box(0.03, 0.032, L, 0, 0.012, 0, metal);
    box(0.028, 0.03, L * 0.75, 0, -0.018, L * 0.1, poly);
    const grip = box(0.028, 0.11, 0.045, 0, -0.07, L * 0.32, poly);
    grip.rotation.x = -0.25;
    bore = 0.012; sight = 0.034;
  } else if (id === "rpg") {
    tube(0.02, L, 0, 0, metal);
    tube(0.04, 0.12, -L / 2 - 0.05, 0, poly).scale.set(1, 1, 1);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.16, 14), poly);
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(0, 0, -L / 2 - 0.19);
    g.add(cone);
    box(0.03, 0.09, 0.04, 0, -0.06, -0.05, poly);
    box(0.03, 0.09, 0.04, 0, -0.06, 0.12, poly);
    box(0.012, 0.05, 0.05, -0.03, 0.04, -0.02, metal);
    bore = 0; sight = 0.06;
  } else {
    // Karabin / strzelba: komora, lufa, magazynek (strzelba: rura magazynka), chwyt, kolba, szyna z przyrządami.
    const shotgun = id === "shotgun";
    box(0.05, 0.07, L * 0.32, 0, 0, L * 0.02, metal);
    tube(shotgun ? 0.012 : 0.009, L * 0.5, -L * 0.36, 0.01, metal);
    box(0.055, 0.06, L * 0.25, 0, -0.005, -L * 0.24, poly);
    if (shotgun) tube(0.012, L * 0.4, -L * 0.24, -0.028, metal);
    else box(0.025, 0.12, 0.05, 0, -0.085, -L * 0.04, metal).rotation.x = 0.2;
    box(0.03, 0.09, 0.04, 0, -0.075, L * 0.13, poly).rotation.x = -0.3;
    box(0.04, 0.08, L * 0.3, 0, -0.02, L * 0.35, poly);
    box(0.02, 0.012, L * 0.28, 0, 0.041, -L * 0.02, metal);
    box(0.006, 0.03, 0.01, 0, 0.055, -L * 0.45, metal);
    slide = box(0.012, 0.012, 0.05, 0.028, 0.012, L * 0.02, metal);
    bore = 0.01; sight = 0.065;
  }
  if (slide) slide.userData.z0 = slide.position.z;
  g.traverse((o) => { o.frustumCulled = false; o.castShadow = true; o.receiveShadow = true; });
  const port = id === "pistol" ? new THREE.Vector3(0.016, 0.02, -L * 0.1) : new THREE.Vector3(0.03, 0.012, L * 0.02);
  return { parts: [], rigid: [], group: g, muzzle: new THREE.Vector3(0, bore, -L / 2 - (id === "rpg" ? 0.27 : 0)), port, sightY: sight, slide, fromFile: false };
}
