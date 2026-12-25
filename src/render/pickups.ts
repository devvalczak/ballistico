import * as THREE from "three";
import type { Item, ItemKind } from "../core/inventory";

/** Przedmioty leżące na mapie: rysowanie, opadanie, gdy podłoże zniknie, i szukanie tych w zasięgu ręki. Co leży i ile, wie `core/inventory.ts`. */
const CALIBER_COLOR: Record<string, number> = { "9x19": 0xd9b44a, "5.56x45": 0x5f8f4e, "7.62x51": 0x4a6fa5, "12ga": 0xb5402f, rpg: 0xd97a2b };

export class PickupSystem {
  readonly group = new THREE.Group();
  items: Item[] = [];
  private views = new Map<number, THREE.Group>();
  private vy = new Map<number, number>();
  private box = new THREE.BoxGeometry(1, 1, 1);
  private ball = new THREE.SphereGeometry(0.035, 14, 10);
  private mats = new Map<number, THREE.MeshStandardMaterial>();
  private halo: THREE.SpriteMaterial;
  private t = 0;

  /** `solidAt`: czy w punkcie jest materiał (podłoże przedmiotu). */
  constructor(private scene: THREE.Scene, private solidAt: (x: number, y: number, z: number) => boolean, private weaponModel: (id: string) => THREE.Object3D | null) {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d")!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    this.halo = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xffe2a8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  }

  private mat(color: number, metal = 0): THREE.MeshStandardMaterial {
    let m = this.mats.get(color);
    // Lekka własna barwa: przedmiot da się dostrzec także w ciemnym kącie.
    if (!m) this.mats.set(color, (m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: metal, emissive: color, emissiveIntensity: 0.06 })));
    return m;
  }
  private part(g: THREE.Group, size: [number, number, number], at: [number, number, number], color: number, metal = 0): void {
    const m = new THREE.Mesh(this.box, this.mat(color, metal));
    m.scale.set(...size); m.position.set(...at); m.castShadow = true;
    g.add(m);
  }
  private build(kind: ItemKind, caliber?: string, weapon?: string): THREE.Group {
    const g = new THREE.Group();
    const gun = kind === "weapon" ? this.weaponModel(weapon!) : null;
    if (gun) {
      // Leży na boku; wysokość z obwiedni, żeby nie zapadała się w podłoże.
      const lay = new THREE.Group(); lay.add(gun); lay.rotation.set(0, Math.PI / 2, Math.PI / 2, "YXZ");
      const box = new THREE.Box3().setFromObject(lay), c = box.getCenter(new THREE.Vector3());
      lay.position.set(-c.x, 0.005 - box.min.y, -c.z);
      g.add(lay);
    } else if (kind === "ammo") {
      this.part(g, [0.2, 0.12, 0.11], [0, 0.06, 0], 0x4b5230);
      this.part(g, [0.206, 0.03, 0.116], [0, 0.085, 0], CALIBER_COLOR[caliber ?? ""] ?? 0xcccccc);
      this.part(g, [0.06, 0.012, 0.02], [0, 0.128, 0], 0x2a2a2a, 0.6);
    } else if (kind === "medkit") {
      this.part(g, [0.24, 0.09, 0.17], [0, 0.045, 0], 0x2f8f57);
      this.part(g, [0.1, 0.004, 0.03], [0, 0.092, 0], 0xf4f4f0);
      this.part(g, [0.03, 0.004, 0.1], [0, 0.092, 0], 0xf4f4f0);
    } else if (kind === "grenade") {
      const m = new THREE.Mesh(this.ball, this.mat(0x4a5a34)); m.position.y = 0.035; m.castShadow = true;
      g.add(m);
      this.part(g, [0.018, 0.03, 0.018], [0, 0.08, 0], 0x8a8a80, 0.7);
      this.part(g, [0.014, 0.045, 0.006], [0.014, 0.068, 0], 0x8a8a80, 0.7);
    } else if (kind === "key") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 8, 20), this.mat(0xe0b040, 0.8)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.01; ring.castShadow = true;
      g.add(ring);
      this.part(g, [0.12, 0.012, 0.014], [0.095, 0.01, 0], 0xe0b040, 0.8);
      this.part(g, [0.012, 0.012, 0.03], [0.14, 0.01, 0.018], 0xe0b040, 0.8); this.part(g, [0.012, 0.012, 0.024], [0.115, 0.01, 0.016], 0xe0b040, 0.8);
    } else {
      this.part(g, [0.26, 0.03, 0.32], [0, 0.015, 0], 0x39424a);
      this.part(g, [0.22, 0.012, 0.27], [0, 0.036, 0], 0x5b6873);
    }
    const h = new THREE.Sprite(this.halo); h.position.y = 0.1; h.scale.setScalar(kind === "key" ? 1.1 : 0.5);
    g.add(h);
    return g;
  }

  /** Po jednym z każdego rodzaju: do skompilowania shaderów pod zasłoną. */
  samples(): THREE.Group {
    const g = new THREE.Group();
    for (const k of ["ammo", "medkit", "grenade", "armor", "key"] as const) g.add(this.build(k));
    return g;
  }

  set(items: Item[]): void {
    this.clear();
    this.scene.add(this.group);
    for (const it of items) this.add(it);
  }
  add(it: Item): void {
    const v = this.build(it.kind, it.caliber, it.weapon);
    v.position.set(it.x, it.y, it.z); v.rotation.y = it.yaw ?? it.id * 2.4;
    this.items.push(it); this.views.set(it.id, v); this.group.add(v);
  }
  remove(it: Item): void {
    this.items.splice(this.items.indexOf(it), 1);
    const v = this.views.get(it.id);
    if (v) this.group.remove(v);
    this.views.delete(it.id); this.vy.delete(it.id);
  }
  clear(): void { this.scene.remove(this.group); this.group.clear(); this.items = []; this.views.clear(); this.vy.clear(); }

  update(dt: number): void {
    this.t += dt;
    this.halo.opacity = 0.22 + 0.1 * Math.sin(this.t * 2.5);
    for (const it of this.items) {
      if (this.solidAt(it.x, it.y - 0.015, it.z) || it.y < 0.1) { this.vy.delete(it.id); continue; }
      const v = (this.vy.get(it.id) ?? 0) + 9.81 * dt; // podłoże zniszczone: spada
      this.vy.set(it.id, v);
      for (let left = v * dt; left > 0 && !this.solidAt(it.x, it.y - 0.015, it.z) && it.y > 0.1; left -= 0.01) it.y -= Math.min(0.01, left);
      this.views.get(it.id)!.position.y = it.y;
    }
  }

  /** Przedmioty w zasięgu gracza stojącego w (x, y, z). */
  near(p: { x: number; y: number; z: number }, r: number): Item[] {
    return this.items.filter((i) => Math.hypot(i.x - p.x, i.z - p.z) < r && i.y - p.y > -0.6 && i.y - p.y < 1.6);
  }
}
