import * as THREE from "three";
import { backShadow } from "./shadowside";

export interface GrenadeMesh { group: THREE.Group; /** Zawleczka z kółkiem. */ ring: THREE.Object3D; /** Łyżka (dźwignia bezpiecznika). */ spoon: THREE.Object3D }

let mats: { body: THREE.Material; band: THREE.Material; steel: THREE.Material } | null = null;

/** M67: stalowa kula Ø 64 mm w kolorze oliwkowym z żółtym paskiem u góry (FM 3-23.30), zapalnik, łyżka po stronie −x, zawleczka po stronie +x. Środek kuli w zerze, zapalnik ku +y. */
export function grenadeMesh(): GrenadeMesh {
  mats ??= {
    body: new THREE.MeshStandardMaterial({ color: 0x3f4430, roughness: 0.62, metalness: 0.15 }),
    band: new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.6, metalness: 0.05 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8d9088, roughness: 0.42, metalness: 0.85 }),
  };
  const g = new THREE.Group(), R = 0.032;
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = g): THREE.Mesh => {
    const q = new THREE.Mesh(geo, m);
    q.castShadow = q.receiveShadow = true;
    backShadow(q);
    parent.add(q);
    return q;
  };
  add(new THREE.SphereGeometry(R, 32, 24), mats.body);
  add(new THREE.TorusGeometry(R * 1.003, 0.0006, 6, 48), mats.body).rotation.x = Math.PI / 2; // szew dwóch połówek
  const a0 = 0.5, a1 = 0.62; // pasek przy szyjce
  add(new THREE.SphereGeometry(R * 1.006, 32, 3, 0, Math.PI * 2, a0, a1 - a0), mats.band);
  add(new THREE.CylinderGeometry(0.0095, 0.0115, 0.012, 20), mats.steel).position.y = R + 0.003;
  add(new THREE.CylinderGeometry(0.0075, 0.0085, 0.014, 20), mats.steel).position.y = R + 0.015;
  add(new THREE.BoxGeometry(0.016, 0.007, 0.011), mats.steel).position.set(-0.003, R + 0.021, 0);
  // Łyżka: blaszka od głowicy zapalnika w dół po krzywiźnie kuli.
  const spoon = new THREE.Group();
  g.add(spoon);
  const pts: [number, number][] = [[-0.004, R + 0.0255], [-0.017, R + 0.0235], [-0.0265, R + 0.008], [-0.0345, 0.012], [-0.0355, -0.006], [-0.031, -0.021]];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
    const q = add(new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0) + 0.001, 0.0012, 0.0105 - 0.0006 * i), mats.steel, spoon);
    q.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    q.rotation.z = Math.atan2(y1 - y0, x1 - x0);
  }
  const ring = new THREE.Group();
  ring.name = "ring";
  g.add(ring);
  const pin = add(new THREE.CylinderGeometry(0.0011, 0.0011, 0.022, 8), mats.steel, ring);
  pin.name = "ring"; pin.rotation.x = Math.PI / 2; pin.position.set(0.004, R + 0.0165, 0);
  const loop = add(new THREE.TorusGeometry(0.0125, 0.0011, 8, 28), mats.steel, ring);
  loop.name = "ring"; loop.position.set(0.006, R + 0.006, 0.0125); loop.rotation.y = Math.PI / 2 - 0.5;
  return { group: g, ring, spoon };
}
