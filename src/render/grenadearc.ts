import * as THREE from "three";
import type { Vec3 } from "../core";

/** Przewidziany ruch granatu: punkty co klatkę symulacji, pierwszy styk z podłożem (z normalną) i koniec (spoczynek albo wybuch; null = spada poza mapę). */
export interface ThrowPath { points: Vec3[]; land: { p: Vec3; n: Vec3; index: number } | null; end: Vec3 | null }

/** Odstęp kropek (m) i ich liczba; dalej niż `MAX · GAP_M` toru nie rysujemy. */
const GAP_M = 0.4, MAX = 160;
/** Bliżej oka kropki zasłaniałyby celownik (m). */
const NEAR_M = 1.2;
const Z = new THREE.Vector3(0, 0, 1);

/** Podgląd toru rzutu: kropki o stałej wielkości na ekranie, pierścień w miejscu upadku i kula tam, gdzie granat się zatrzyma. Bufory stałe. */
export class GrenadeArc {
  readonly group = new THREE.Group();
  private dots: THREE.InstancedMesh;
  private ring: THREE.Mesh;
  private stop: THREE.Mesh;
  private m = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const mat = (color: number, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), mat(0xffffff, 0.9), MAX);
    this.dots.setColorAt(0, this.c); // atrybut koloru od początku: bez rekompilacji shadera przy pierwszym użyciu
    this.dots.count = 0;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.22, 32), mat(0x4fd1ff, 0.95));
    this.stop = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat(0xff5a3c, 0.9));
    for (const o of [this.dots, this.ring, this.stop]) { o.frustumCulled = false; o.renderOrder = 5; this.group.add(o); }
    this.group.visible = false;
    scene.add(this.group);
  }

  hide(): void { this.group.visible = false; }

  show(path: ThrowPath, eye: Vec3): void {
    const { points, land, end } = path, dist = (p: Vec3) => Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    let n = 0, left = GAP_M;
    for (let i = 1; i < points.length && n < MAX; i++) {
      const a = points[i - 1]!, b = points[i]!, l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      let s = left;
      for (; s <= l && n < MAX; s += GAP_M) {
        const k = s / l, p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k }, d = dist(p);
        if (d < NEAR_M) continue;
        const r = 0.004 * Math.max(d, 2.5);
        this.dots.setMatrixAt(n, this.m.makeScale(r, r, r).setPosition(p.x, p.y, p.z));
        this.dots.setColorAt(n++, this.c.setHex(land && i > land.index ? 0xffa53c : 0x4fd1ff)); // po pierwszym odbiciu inny kolor
      }
      left = s - l;
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
    this.ring.visible = !!land;
    if (land) {
      this.ring.position.set(land.p.x + land.n.x * 0.02, land.p.y + land.n.y * 0.02, land.p.z + land.n.z * 0.02);
      this.ring.quaternion.setFromUnitVectors(Z, new THREE.Vector3(land.n.x, land.n.y, land.n.z).normalize());
      this.ring.scale.setScalar(Math.max(1, dist(land.p) / 8));
    }
    this.stop.visible = !!end;
    if (end) { this.stop.position.set(end.x, end.y, end.z); this.stop.scale.setScalar(Math.max(0.04, 0.009 * dist(end))); }
    this.group.visible = true;
  }
}
