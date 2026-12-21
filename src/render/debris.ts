import * as THREE from "three";
import type { Material } from "../core";

export interface DebrisSpec {
  /** Liczba odłamków na trafienie przy energii referencyjnej. */
  count: number;
  /** Rozmiar (m): [min, max] długości boku. */
  size: [number, number];
  /** Rozciągnięcie wzdłuż jednej osi (drzazgi). */
  stretch: number;
  /** Prędkość wyrzutu (m/s): [min, max]. */
  speed: [number, number];
  /** Czas życia (s): [min, max]. */
  life: [number, number];
  spark?: boolean;
}

/** Charakter odłamków wynika ze sposobu pękania materiału. */
export function debrisSpec(fracture: Material["fracture"]): DebrisSpec {
  switch (fracture) {
    case "crumble": return { count: 16, size: [0.01, 0.035], stretch: 1, speed: [1.2, 4.5], life: [1.4, 2.6] };
    case "grain": return { count: 12, size: [0.006, 0.016], stretch: 5, speed: [1.0, 4.0], life: [1.2, 2.2] };
    case "ply": return { count: 12, size: [0.008, 0.022], stretch: 3, speed: [0.8, 3.2], life: [1.2, 2.2] };
    case "shatter": return { count: 26, size: [0.004, 0.014], stretch: 2.5, speed: [1.5, 6], life: [1.0, 2.0] };
    case "powder": return { count: 22, size: [0.004, 0.012], stretch: 1, speed: [0.6, 2.8], life: [0.8, 1.6] };
    case "ductile": return { count: 14, size: [0.004, 0.008], stretch: 2, speed: [3, 9], life: [0.25, 0.6], spark: true };
    default: return { count: 12, size: [0.008, 0.025], stretch: 1, speed: [1, 4], life: [1.2, 2.2] };
  }
}

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  size: number;
  stretch: number;
  axis: THREE.Vector3;
  color: THREE.Color;
  spark: boolean;
  rest: boolean;
}

const MAX = 3000;
/** Drobnica szkła hartowanego leży tak długo (s): potem znika (bufor cząstek jest wspólny z odłamkami trafień). */
const CULLET_LIFE_S: [number, number] = [40, 70];
/** Ile drobnych kawałków daje jeden węzeł pola szkła (kostki ok. 1,5 cm; węzeł to 2,5 cm). */
const CULLET_PER_NODE = 0.6;
const X = new THREE.Vector3(1, 0, 0);
const GRAVITY = 9.81;
const DOWN = new THREE.Vector3(0, -1, 0);
/** Odległość (m) pod leżącym odłamkiem, w której musi być materiał, żeby nadal leżał. */
const REST_PROBE = 0.06;

/**
 * Odłamki trafienia (kawałki betonu/cegły, drzazgi, pył, iskry ze stali). Lekka symulacja
 * na CPU: grawitacja, odbicia od pola gęstości (przez `isSolid`), krótki czas życia.
 * Dwa InstancedMesh: oświetlone odłamki i jasne iskry. Bufor cykliczny ogranicza ich liczbę.
 */
export class DebrisSystem {
  private particles: Particle[] = [];
  private chips: THREE.InstancedMesh;
  private sparks: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private rnd: () => number;
  private tmp = new THREE.Vector3();
  private frame = 0;

  constructor(
    scene: THREE.Scene,
    private isSolid: (p: THREE.Vector3) => boolean,
    rnd: () => number = Math.random,
  ) {
    this.rnd = rnd;
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.chips = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.9 }), MAX);
    this.sparks = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xffb040 }), MAX);
    // Bufor kolorów tworzymy od razu: jego późniejsze pojawienie się zmienia wariant shadera (kompilacja w trakcie gry).
    this.chips.setColorAt(0, new THREE.Color(1, 1, 1));
    for (const im of [this.chips, this.sparks]) {
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = false;
      scene.add(im);
    }
  }

  get count(): number {
    return this.particles.length;
  }

  /** Pozycje żywych odłamków (diagnostyka i testy). */
  positions(): THREE.Vector3[] {
    return this.particles.map((p) => p.pos.clone());
  }

  /**
   * Rozpryskuje odłamki z punktu `p` w stożku wokół `normal` (kierunek wyrzutu).
   * `energy` skaluje liczbę i prędkość (pierwiastek względem 1500 J).
   */
  burst(p: THREE.Vector3, normal: THREE.Vector3, spec: DebrisSpec, color: [number, number, number], energy: number): void {
    const k = Math.min(1.6, Math.max(0.35, Math.sqrt(energy / 1500)));
    const n = Math.max(2, Math.round(spec.count * k));
    const r = this.rnd;
    for (let i = 0; i < n; i++) {
      const dir = normal.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.4)).normalize();
      const speed = (spec.speed[0] + (spec.speed[1] - spec.speed[0]) * r()) * (0.6 + 0.4 * k);
      const shade = 0.7 + 0.5 * r();
      this.particles.push({
        pos: p.clone().addScaledVector(normal, 0.004),
        vel: dir.multiplyScalar(speed),
        life: spec.life[0] + (spec.life[1] - spec.life[0]) * r(),
        size: spec.size[0] + (spec.size[1] - spec.size[0]) * r(),
        stretch: spec.stretch,
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        color: new THREE.Color(color[0] * shade, color[1] * shade, color[2] * shade),
        spark: !!spec.spark,
        rest: false,
      });
    }
    while (this.particles.length > MAX) this.particles.shift();
  }

  /**
   * Drobnica z rozsypanej tafli (szkło hartowane): `points` węzłów pola daje setki kostek, które spadają od miejsca, gdzie była taflą,
   * i zostają leżeć (długi czas życia, bez ruchu po wytraceniu prędkości, więc prawie nie kosztują). Granica ilości jak w `burst`.
   */
  cullet(center: THREE.Vector3, points: number, color: [number, number, number], spread = 0.12): number {
    const n = Math.max(2, Math.min(400, Math.round(points * CULLET_PER_NODE)));
    const r = this.rnd;
    for (let i = 0; i < n; i++) {
      const shade = 0.85 + 0.3 * r();
      this.particles.push({
        pos: new THREE.Vector3(center.x + (r() - 0.5) * 2 * spread, center.y + (r() - 0.5) * 2 * spread, center.z + (r() - 0.5) * 0.04),
        vel: new THREE.Vector3((r() - 0.5) * 1.2, r() * 0.6, (r() - 0.5) * 1.2),
        life: CULLET_LIFE_S[0] + (CULLET_LIFE_S[1] - CULLET_LIFE_S[0]) * r(),
        size: 0.008 + 0.012 * r(),
        stretch: 1,
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        color: new THREE.Color(color[0] * shade, color[1] * shade, color[2] * shade),
        spark: false,
        rest: false,
      });
    }
    while (this.particles.length > MAX) this.particles.shift();
    return n;
  }

  update(dt: number): void {
    this.frame++;
    let ci = 0;
    let si = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      // Odłamek leżący na materiale, który zniknął (kolejny wybuch, odpadnięta ściana), znowu spada zamiast wisieć w powietrzu.
      if (p.rest && ((i + this.frame) & 7) === 0 && !this.isSolid(this.tmp.copy(p.pos).addScaledVector(DOWN, REST_PROBE))) p.rest = false;
      if (!p.rest) {
        p.vel.y -= GRAVITY * dt;
        const next = this.tmp.copy(p.pos).addScaledVector(p.vel, dt);
        if (this.isSolid(next)) {
          // Odbicie z tłumieniem; wolne odłamki zostają leżeć do końca życia.
          p.vel.y = Math.abs(p.vel.y) * 0.25;
          p.vel.x *= 0.45;
          p.vel.z *= 0.45;
          if (p.vel.length() < 0.5) p.rest = true;
        } else p.pos.copy(next);
      }
    }
    // Zapis instancji (kolejność nieistotna).
    for (const p of this.particles) {
      const fade = p.spark ? Math.min(1, p.life / 0.2) : Math.min(1, p.life / 0.4);
      const sz = p.size * (0.4 + 0.6 * fade);
      this.q.setFromUnitVectors(X, p.axis);
      this.s.set(sz * p.stretch, sz, sz);
      this.m.compose(p.pos, this.q, this.s);
      if (p.spark) this.sparks.setMatrixAt(si++, this.m);
      else {
        this.chips.setMatrixAt(ci, this.m);
        this.chips.setColorAt(ci, p.color);
        ci++;
      }
    }
    this.chips.count = ci;
    this.sparks.count = si;
    this.chips.instanceMatrix.needsUpdate = true;
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.particles = [];
    this.chips.count = 0;
    this.sparks.count = 0;
  }
}
