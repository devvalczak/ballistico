import * as THREE from "three";

interface Blast {
  mesh: THREE.Mesh;
  ring: THREE.Mesh;
  age: number;
  life: number;
  radius: number;
}

const MAX = 6;

/**
 * Wizualny efekt wybuchu: rozszerzająca się kula ognia i pierścień fali uderzeniowej (addytywne, bez świateł w scenie,
 * żeby nie zmieniać liczby świateł i nie wymuszać rekompilacji shaderów). Fizyka wybuchu jest w `world/blast.ts`.
 */
export class ExplosionSystem {
  private active: Blast[] = [];
  private fireGeo = new THREE.SphereGeometry(1, 20, 14);
  private ringGeo = new THREE.SphereGeometry(1, 24, 16);
  private pool: Blast[] = [];

  constructor(private scene: THREE.Scene) {
    for (let i = 0; i < MAX; i++) {
      const mesh = new THREE.Mesh(this.fireGeo, new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0xfff0d0, transparent: true, opacity: 0, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending }));
      mesh.visible = ring.visible = false;
      mesh.frustumCulled = ring.frustumCulled = false;
      scene.add(mesh, ring);
      this.pool.push({ mesh, ring, age: 0, life: 0, radius: 0 });
    }
  }

  /** Kompilacja shaderów przy starcie (pierwszy wybuch w trakcie gry nie może zacinać). */
  warm(at: THREE.Vector3): void {
    for (const b of this.pool) {
      b.mesh.position.copy(at);
      b.ring.position.copy(at);
      b.mesh.scale.setScalar(1e-4);
      b.ring.scale.setScalar(1e-4);
      b.mesh.visible = b.ring.visible = true;
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = 0.001;
      (b.ring.material as THREE.MeshBasicMaterial).opacity = 0.001;
    }
    setTimeout(() => {
      for (const b of this.pool) b.mesh.visible = b.ring.visible = false;
    }, 100);
  }

  spawn(at: THREE.Vector3, radius: number): void {
    const b = this.pool.pop();
    if (!b) return;
    b.age = 0;
    b.life = 0.25 + 0.5 * Math.min(1, radius / 2);
    b.radius = radius;
    b.mesh.position.copy(at);
    b.ring.position.copy(at);
    b.mesh.visible = b.ring.visible = true;
    this.active.push(b);
  }

  update(dt: number): void {
    for (let n = this.active.length - 1; n >= 0; n--) {
      const b = this.active[n]!;
      b.age += dt;
      const t = b.age / b.life;
      if (t >= 1) {
        b.mesh.visible = b.ring.visible = false;
        this.active.splice(n, 1);
        this.pool.push(b);
        continue;
      }
      // Kula ognia rośnie szybko (pierwiastek) i gaśnie; pierścień fali wybiega dalej i znika wcześniej.
      const grow = Math.sqrt(t);
      b.mesh.scale.setScalar(Math.max(1e-3, b.radius * (0.35 + 0.65 * grow)));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t) ** 1.5;
      (b.mesh.material as THREE.MeshBasicMaterial).color.setHSL(0.09 - 0.07 * t, 1, 0.55 - 0.2 * t);
      b.ring.scale.setScalar(Math.max(1e-3, b.radius * (0.5 + 3 * t)));
      (b.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 * Math.max(0, 1 - t * 2.5);
    }
  }

  clear(): void {
    for (const b of this.active) {
      b.mesh.visible = b.ring.visible = false;
      this.pool.push(b);
    }
    this.active = [];
  }
}
