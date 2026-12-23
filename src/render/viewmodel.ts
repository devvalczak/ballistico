import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import viewJson from "../../data/viewmodels.json";
import { ViewAnim, type ViewInput, type V3t } from "./viewanim";

/**
 * Broń w kadrze: osobna scena w układzie kamery rysowana po świecie na wyczyszczonej głębi (nie wchodzi w ściany), ze stałym polem
 * widzenia (nie rozciąga się przy szerokim FOV gracza), z oświetleniem kopiującym słońce. Modele GLB z `public/models/weapons/`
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
  rotationDeg: [number, number, number];
}
export const VIEWS = (viewJson as unknown as { weapons: Record<string, WeaponView> }).weapons;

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
  fromFile: boolean;
}

interface Part { bone: THREE.Object3D; base: THREE.Vector3; perM: THREE.Vector3; role: "mag" | "bolt" }

const VM_FOV = 54;
const DEG = Math.PI / 180;

export class ViewModel {
  readonly anim = new ViewAnim();
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(VM_FOV, 1, 0.01, 10);
  private root = new THREE.Group();
  private models = new Map<string, Loaded>();
  private current = "";
  private pending = "";
  private hemi = new THREE.HemisphereLight(0xdfeaff, 0x6b5a45, 0.9);
  private sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
  private tmp = new THREE.Vector3();
  visible = true;
  /** Strojenie i e2e: celowanie bez PPM. */
  debugAim = false;
  /** Komunikaty (wczytanie / brak pliku) do okruszków crashlogu. */
  onNote: ((msg: string) => void) | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.scene.add(this.root, this.hemi, this.sun, this.sun.target);
    // Odbicia dla metalu: bez mapy otoczenia materiały PBR z GLB wychodzą prawie czarne.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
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
        const was = this.models.get(id);
        this.models.set(id, m);
        if (this.current === id && was) { this.root.remove(was.group); this.root.add(m.group); }
        this.onNote?.(`broń w kadrze: wczytano ${v.file}`);
      },
      undefined,
      () => this.onNote?.(`broń w kadrze: brak ${v.file}, model zastępczy`),
    );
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

  get adsTimeS(): number { return VIEWS[this.current]?.adsTimeS ?? 0.2; }
  get zoom(): number { return VIEWS[this.current]?.zoom ?? 1; }

  update(dt: number, inp: Omit<ViewInput, "adsTimeS">): void {
    this.anim.update(dt, { ...inp, adsTimeS: this.adsTimeS });
    const v = VIEWS[this.current];
    if (!v) return;
    const hip = { x: v.hip[0], y: v.hip[1], z: v.hip[2] };
    const p = this.anim.pose(hip, this.adsPos());
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(p.pitch, p.yaw, p.roll, "YXZ");
    const m = this.models.get(this.current);
    if (m?.slide) m.slide.position.z = (m.slide.userData.z0 as number) + this.anim.slide * v.lengthM * 0.12;
    if (m) for (const part of m.parts) {
      // Magazynek wychodzi w dół o 25 cm (poza kadr), zamek cofa się o 8% długości broni (ok. skok zamka karabinu).
      const d = part.role === "mag" ? this.anim.magOut * 0.25 : this.anim.boltBack * v.lengthM * 0.08;
      part.bone.position.copy(part.base).addScaledVector(part.perM, d);
    }
    this.root.updateMatrixWorld(true);
  }

  /** Rysuje broń na obrazie świata (po `renderer.render(scene, camera)`). Oświetlenie: słońce przeliczone do układu kamery. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, sunLight: THREE.DirectionalLight): void {
    if (!this.visible || !this.current) return;
    this.cam.aspect = camera.aspect;
    this.cam.updateProjectionMatrix();
    const inv = camera.quaternion.clone().invert();
    this.tmp.copy(sunLight.position).sub(sunLight.target.position).normalize().applyQuaternion(inv);
    this.sun.position.copy(this.tmp).multiplyScalar(5);
    this.sun.intensity = sunLight.intensity;
    const auto = renderer.autoClear;
    const shadow = renderer.shadowMap.enabled;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.cam);
    renderer.autoClear = auto;
    renderer.shadowMap.enabled = shadow;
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
function normalize(src: THREE.Object3D, v: WeaponView): Loaded {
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
    if (mesh.isMesh) { mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false; }
  });
  const h = box.max.y - box.min.y;
  const boreY = box.min.y + v.boreY * h;
  group.updateMatrixWorld(true);
  const parts: Part[] = [];
  const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert();
  group.traverse((o) => {
    const name = o.name.toLowerCase();
    const role = /^mag_\d/.test(name) ? "mag" : /^(bolt|charginghandle)_\d/.test(name) ? "bolt" : null;
    if (!role || !o.parent) return;
    // Kierunek ruchu w układzie broni (magazynek w dół, zamek w tył = +Z) przeliczony na 1 m w układzie rodzica kości.
    const dir = role === "mag" ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 0, 1);
    const parentToGroup = new THREE.Matrix4().multiplyMatrices(toGroup, o.parent.matrixWorld);
    const inv = parentToGroup.clone().invert();
    const a = new THREE.Vector3(0, 0, 0).applyMatrix4(parentToGroup);
    const perM = a.clone().add(dir).applyMatrix4(inv).sub(new THREE.Vector3(0, 0, 0).applyMatrix4(parentToGroup).applyMatrix4(inv));
    parts.push({ bone: o, base: o.position.clone(), perM, role });
  });
  return {
    group,
    muzzle: new THREE.Vector3(0, boreY, box.min.z),
    port: new THREE.Vector3(box.max.x * 0.8, boreY, box.min.z + v.portZ * (box.max.z - box.min.z)),
    sightY: v.sightY > 0 ? box.min.y + v.sightY * h : frontSightY(group, box, v.sightFront ?? 0.35),
    slide: null,
    parts,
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
  g.traverse((o) => { o.frustumCulled = false; });
  const port = id === "pistol" ? new THREE.Vector3(0.016, 0.02, -L * 0.1) : new THREE.Vector3(0.03, 0.012, L * 0.02);
  return { parts: [], group: g, muzzle: new THREE.Vector3(0, bore, -L / 2 - (id === "rpg" ? 0.27 : 0)), port, sightY: sight, slide, fromFile: false };
}
