import * as THREE from "three";

interface Puff {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  r0: number;
  r1: number;
  alpha: number;
  /** Przyspieszenie pionowe (m/s²): dym unosi się (+), pył opada powoli (−). */
  rise: number;
  /** Tłumienie ruchu (1/s). */
  drag: number;
  color: [number, number, number];
  seed: number;
  /** Przyspieszenie losowe (m/s²): turbulencja, żeby kłęby się kłębiły. */
  turb: number;
}

const MAX = 1600;

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute float iSize;
attribute vec4 iColor;
attribute float iSeed;
varying vec2 vUv;
varying vec4 vColor;
varying float vSeed;
varying float vNear;
varying float vSoft;
void main() {
  vSoft = smoothstep(0.25, 1.4, iSize);
  vUv = position.xy * 2.0;
  vColor = iColor;
  vSeed = iSeed;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  // Kłąb zawsze zwrócony do kamery (billboard), obrócony o losowy kąt.
  float a = iSeed * 6.2831853;
  vec2 p = mat2(cos(a), -sin(a), sin(a), cos(a)) * (position.xy * 2.0);
  mv.xy += p * iSize;
  // Kłąb tuż przed kamerą wygasza się, żeby nie zakrywał całego ekranu.
  vNear = smoothstep(0.3 * iSize, 1.5 * iSize, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vColor;
varying float vSeed;
varying float vNear;
varying float vSoft;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float d = length(vUv);
  if (d >= 1.0) discard;
  vec2 o = vec2(vSeed * 91.7, vSeed * 53.3);
  // Postrzępiona krawędź (szum w dwóch skalach) zamiast miękkiej kuli: kłąb wygląda jak kawałek chmury, nie rozmyta plama.
  float edge = 0.55 + 0.30 * vnoise(vUv * 2.6 + o) + 0.15 * vnoise(vUv * 6.5 + o * 1.7);
  // Duży kłąb (wybuch na otwartym terenie) ma miękki brzeg; mały zostaje postrzępiony.
  float a = smoothstep(edge, edge - mix(0.14, 0.62, vSoft), d);
  // Gęstość wewnątrz też nierówna (ciemniejsze i jaśniejsze płaty).
  float body = 0.72 + 0.28 * vnoise(vUv * 4.0 + o * 0.6);
  float shade = 0.78 + 0.22 * (vUv.y * 0.5 + 0.5) * body;
  gl_FragColor = vec4(vColor.rgb * shade, vColor.a * a * vNear);
}`;

/**
 * Pył i dym: małe kłęby (billboardy) z postrzępioną krawędzią, bez świateł; zderzają się z polem gęstości (ściany je zatrzymują). Pył z kruszonego materiału opada powoli,
 * dym z ładunku unosi się. Ilość i rozmiar wynikają z fizyki wybuchu (`core/blast.ts: dustCloud, smokeCloud`).
 * Instancje w jednym wywołaniu rysowania; bufor stały, nadmiar usuwa najstarsze kłęby.
 */
export class DustSystem {
  private puffs: Puff[] = [];
  private geo: THREE.InstancedBufferGeometry;
  private posA = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private sizeA = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  private colA = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private seedA = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  private mesh: THREE.Mesh;
  private tmp = new THREE.Vector3();

  constructor(scene: THREE.Scene, private isSolid: (p: THREE.Vector3) => boolean, private rnd: () => number = Math.random) {
    const plane = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = plane.index;
    this.geo.setAttribute("position", plane.getAttribute("position"));
    this.geo.setAttribute("uv", plane.getAttribute("uv"));
    for (const a of [this.posA, this.sizeA, this.colA, this.seedA]) a.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("iPos", this.posA);
    this.geo.setAttribute("iSize", this.sizeA);
    this.geo.setAttribute("iColor", this.colA);
    this.geo.setAttribute("iSeed", this.seedA);
    this.geo.instanceCount = 0; // program shadera kompiluje się przy pierwszym renderze, nie przy pierwszym wybuchu
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  get count(): number {
    return this.puffs.length;
  }

  /** Pozycje żywych kłębów (diagnostyka i testy). */
  positions(): THREE.Vector3[] {
    return this.puffs.map((p) => p.pos.clone());
  }

  private add(p: Puff, center: THREE.Vector3): void {
    // Losowe przesunięcie od środka bywa większe niż odległość do ściany: kłąb w materiale cofamy do środka (powietrze).
    if (this.isSolid(p.pos)) p.pos.copy(center);
    this.puffs.push(p);
    while (this.puffs.length > MAX) this.puffs.shift();
  }

  /**
   * Chmura pyłu: `count` małych kłębów wokół `at`; `radius` (m) to promień całej chmury, kłęby są dużo mniejsze (kilka do
   * kilkunastu cm). Rozchodzą się od ściany (`out` = kierunek wyrzutu, jednostkowy), szybko hamują, potem wolno opadają.
   */
  dust(at: THREE.Vector3, out: THREE.Vector3, count: number, radius: number, color: [number, number, number]): void {
    const r = this.rnd;
    const puffR = Math.min(0.26, Math.max(0.07, radius * 0.22));
    for (let i = 0; i < count; i++) {
      const jit = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(2);
      const pos = at.clone().addScaledVector(jit, radius * 0.25);
      const speed = radius * (1.2 + 1.8 * r());
      const vel = out.clone().multiplyScalar(speed * (0.3 + 0.7 * r())).addScaledVector(jit, speed * 0.7);
      const shade = 0.85 + 0.3 * r();
      this.add({
        pos, vel, age: 0, life: 2.5 + 2 * r(),
        r0: puffR * 0.4, r1: puffR * (0.8 + 0.6 * r()),
        alpha: 0.3 + 0.2 * r(), rise: -0.15, drag: 2.6, turb: 0.8,
        color: [Math.min(1, color[0] * shade), Math.min(1, color[1] * shade), Math.min(1, color[2] * shade)],
        seed: r(),
      }, at);
    }
  }

  /**
   * Duża chmura na otwartym terenie (`render/valley`): słup ziemi z leja, słup wody, dym i kurz walącego się muru. `radius` = promień chmury (m).
   */
  plume(at: THREE.Vector3, radius: number, color: [number, number, number], kind: "earth" | "smoke" | "dust" | "water"): void {
    const r = this.rnd, up = kind === "earth" ? 2.6 : kind === "water" ? 3.4 : kind === "smoke" ? 1.1 : 0.45, n = Math.min(70, Math.round((kind === "dust" ? 9 : 22) + 5 * radius));
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, h = r(), out = (kind === "dust" ? 1.5 : 0.75) * r(), v0 = radius * (kind === "water" || kind === "earth" ? 2.6 : 1.6);
      const pos = at.clone().add(new THREE.Vector3(Math.cos(a) * radius * 0.25 * r(), radius * 0.15 * h, Math.sin(a) * radius * 0.25 * r())), g = 0.8 + 0.4 * r();
      const low = kind !== "dust" && i % 3 === 0; // przyziemny pierścień kurzu u podstawy słupa
      this.add({
        pos, vel: new THREE.Vector3(Math.cos(a) * out * v0 * (low ? 1.5 : 0.6), (low ? 0.15 : up * (0.35 + 0.65 * h)) * v0 * 0.7, Math.sin(a) * out * v0 * (low ? 1.5 : 0.6)), age: 0,
        life: (kind === "water" ? 2 : kind === "smoke" ? 6 : 5) * (0.7 + 0.8 * r()) * Math.min(1.8, 0.75 + radius / 8),
        r0: radius * 0.12, r1: radius * (0.3 + 0.3 * r()), alpha: kind === "dust" ? 0.3 : 0.55, rise: kind === "smoke" ? 0.7 : kind === "water" ? -7 : kind === "earth" ? -1.1 : -0.15, drag: kind === "water" ? 0.7 : 1.5, turb: 0.25 * radius,
        color: [Math.min(1, color[0] * g), Math.min(1, color[1] * g), Math.min(1, color[2] * g)], seed: r(),
      }, at);
    }
  }

  /** Dym z ładunku: ciemnoszare kłęby, które rozchodzą się z wybuchu, hamują i unoszą się. */
  smoke(at: THREE.Vector3, out: THREE.Vector3, count: number, radius: number): void {
    const r = this.rnd;
    const puffR = Math.min(0.3, Math.max(0.08, radius * 0.25));
    for (let i = 0; i < count; i++) {
      const jit = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(2);
      const pos = at.clone().addScaledVector(jit, radius * 0.2);
      const speed = radius * (1.5 + 2.0 * r());
      const vel = out.clone().multiplyScalar(speed * (0.3 + 0.7 * r())).addScaledVector(jit, speed * 0.6);
      const g = 0.38 + 0.2 * r();
      this.add({
        pos, vel, age: 0, life: 2 + 1.5 * r(),
        r0: puffR * 0.4, r1: puffR * (0.9 + 0.7 * r()),
        alpha: 0.28 + 0.17 * r(), rise: 1.0 + 0.9 * r(), drag: 2.2, turb: 1.4,
        color: [g, g * 0.97, g * 0.94], seed: r(),
      }, at);
    }
  }

  update(dt: number): void {
    let n = 0;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        this.puffs.splice(i, 1);
        continue;
      }
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.vel.y += p.rise * dt;
      p.vel.x += (this.rnd() - 0.5) * 2 * p.turb * dt;
      p.vel.y += (this.rnd() - 0.5) * 2 * p.turb * dt;
      p.vel.z += (this.rnd() - 0.5) * 2 * p.turb * dt;
      // Ściany ograniczają kłęby: w materiał nie wchodzą, tylko ślizgają się po nim (osie testowane osobno).
      const t = this.tmp;
      t.copy(p.pos).addScaledVector(p.vel, dt);
      if (!this.isSolid(t)) {
        p.pos.copy(t);
      } else {
        for (const axis of ["x", "y", "z"] as const) {
          t.copy(p.pos);
          t[axis] += p.vel[axis] * dt;
          if (this.isSolid(t)) p.vel[axis] *= -0.15;
          else p.pos[axis] = t[axis];
        }
      }
    }
    for (const p of this.puffs) {
      const t = p.age / p.life;
      // Rozmiar: szybki wzrost na początku (rozprężanie), potem powolny; krycie: narastanie 0,12 s i wygaszanie w drugiej połowie życia.
      const grow = 1 - Math.exp(-p.age * 2.2);
      const size = p.r0 + (p.r1 - p.r0) * grow;
      const a = p.alpha * Math.min(1, p.age / 0.12) * (1 - Math.max(0, (t - 0.25) / 0.75)) ** 1.5;
      this.posA.setXYZ(n, p.pos.x, p.pos.y, p.pos.z);
      this.sizeA.setX(n, size);
      this.colA.setXYZW(n, p.color[0], p.color[1], p.color[2], a);
      this.seedA.setX(n, p.seed);
      n++;
    }
    this.geo.instanceCount = n;
    this.posA.needsUpdate = this.sizeA.needsUpdate = this.colA.needsUpdate = this.seedA.needsUpdate = true;
  }

  clear(): void {
    this.puffs = [];
    this.geo.instanceCount = 0;
  }
}
