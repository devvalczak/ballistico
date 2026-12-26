/** Modele broni ciężkiej z brył: haubica holowana 155 mm (układ M114: rozstawione ogony, łoże, tarcza) i moździerz 120 mm. Wymiary poglądowe [P]. */
import * as THREE from "three";

const paint = new THREE.MeshStandardMaterial({ color: 0x78805a, roughness: 0.72, metalness: 0 });
const dark = new THREE.MeshStandardMaterial({ color: 0x4b4d44, roughness: 0.55, metalness: 0.2 });
const tyre = new THREE.MeshStandardMaterial({ color: 0x353533, roughness: 0.95 });
const steel = new THREE.MeshStandardMaterial({ color: 0x8b8d88, roughness: 0.35, metalness: 0.9 });

const put = (g: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = o.receiveShadow = true;
  g.add(o);
  return o;
};
const cyl = (r0: number, r1: number, h: number, n = 20) => new THREE.CylinderGeometry(r0, r1, h, n);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);

export interface GunModel {
  root: THREE.Group;
  /** Obrót w poziomie i podniesienie (oś czopów); lufa patrzy w +z. */
  turn: THREE.Group; tilt: THREE.Group;
  /** Część odrzucana przy strzale, wylot lufy (układ `tilt`). */
  recoil: THREE.Group; muzzle: THREE.Vector3;
}
export function howitzerModel(): GunModel {
  const root = new THREE.Group(), turn = new THREE.Group(), tilt = new THREE.Group(), recoil = new THREE.Group();
  // Łoże dolne: oś, koła, ogony z lemieszami.
  put(root, box(1.7, 0.22, 0.3), paint, 0, 0.62, 0);
  for (const s of [-1, 1]) {
    put(root, cyl(0.55, 0.55, 0.3, 28), tyre, s * 1.03, 0.55, 0, 0, 0, Math.PI / 2);
    put(root, cyl(0.29, 0.29, 0.32, 20), paint, s * 1.03, 0.55, 0, 0, 0, Math.PI / 2);
    for (let b = 0; b < 8; b++) put(root, cyl(0.018, 0.018, 0.35, 6), steel, s * 1.03, 0.55 + 0.17 * Math.sin(b * 0.785), 0.17 * Math.cos(b * 0.785), 0, 0, Math.PI / 2);
    const tail = new THREE.Group();
    tail.position.set(s * 0.5, 0.55, -0.1); tail.rotation.y = -s * 0.42;
    put(tail, box(0.2, 0.26, 3.5), paint, 0, -0.12, -1.75, 0.07);
    put(tail, box(0.24, 0.05, 3.2), dark, 0, 0.03, -1.7, 0.07);
    put(tail, box(0.7, 0.5, 0.06), paint, 0, -0.52, -3.5, -0.35);
    put(tail, cyl(0.025, 0.025, 0.5, 8), steel, 0, 0.16, -3.2, 0, 0, Math.PI / 2);
    root.add(tail);
  }
  put(root, cyl(0.34, 0.4, 0.3, 24), dark, 0, 0.82, 0);
  turn.position.y = 0.95;
  for (const s of [-1, 1]) {
    put(turn, box(0.09, 0.6, 0.75), paint, s * 0.34, 0.2, -0.1);
    // Tarcza: dwa pochylone skrzydła z wycięciem na lufę.
    put(turn, box(0.72, 0.95, 0.025), paint, s * 0.72, 0.32, 0.42, -0.2, s * 0.22);
    put(turn, box(0.72, 0.35, 0.025), paint, s * 0.7, 0.92, 0.27, -0.55, s * 0.22);
  }
  put(turn, cyl(0.1, 0.1, 0.05, 18), dark, -0.56, 0.28, -0.35, 0, 0, Math.PI / 2); // koła mechanizmów
  put(turn, cyl(0.1, 0.1, 0.05, 18), dark, 0.56, 0.18, -0.4, 0, 0, Math.PI / 2);
  put(turn, box(0.09, 0.2, 0.16), dark, -0.5, 0.62, -0.25); put(turn, cyl(0.03, 0.03, 0.22, 10), steel, -0.5, 0.74, -0.25, Math.PI / 2); // celownik
  tilt.position.set(0, 0.42, -0.1);
  put(tilt, box(0.36, 0.2, 2.1), paint, 0, -0.2, 0.55); // kołyska z oporopowrotnikiem
  put(tilt, cyl(0.075, 0.075, 1.9, 16), paint, 0, 0.27, 0.45, Math.PI / 2);
  put(tilt, cyl(0.055, 0.055, 1.5, 14), steel, 0, -0.33, 0.6, Math.PI / 2);
  put(tilt, cyl(0.09, 0.09, 0.8, 16), dark, 0, 0, 0, 0, 0, Math.PI / 2);
  put(recoil, cyl(0.115, 0.165, 2.4, 28), paint, 0, 0, 1.55, Math.PI / 2); // lufa 24,5 kalibra: ok. 3,8 m
  put(recoil, cyl(0.17, 0.17, 1.1, 28), paint, 0, 0, -0.15, Math.PI / 2);
  put(recoil, cyl(0.125, 0.115, 0.16, 28), dark, 0, 0, 2.83, Math.PI / 2);
  put(recoil, cyl(0.078, 0.078, 0.02, 24), new THREE.MeshBasicMaterial({ color: 0x050505 }), 0, 0, 2.905, Math.PI / 2);
  put(recoil, box(0.42, 0.42, 0.4), dark, 0, 0, -0.85); put(recoil, cyl(0.03, 0.03, 0.32, 8), steel, 0.27, 0.06, -0.95, 0.5);
  tilt.add(recoil); turn.add(tilt); root.add(turn);
  return { root, turn, tilt, recoil, muzzle: new THREE.Vector3(0, 0, 2.95) };
}
export function mortarModel(): GunModel {
  const root = new THREE.Group(), turn = new THREE.Group(), tilt = new THREE.Group(), recoil = new THREE.Group();
  put(root, cyl(0.45, 0.48, 0.07, 30), dark, 0, 0.03, 0);
  for (let i = 0; i < 6; i++) put(root, box(0.05, 0.09, 0.4), paint, 0.24 * Math.sin(i * 1.047), 0.08, 0.24 * Math.cos(i * 1.047), 0, i * 1.047);
  turn.position.y = 0.12;
  put(recoil, cyl(0.068, 0.078, 1.75, 24), paint, 0, 0, 0.87, Math.PI / 2);
  put(recoil, cyl(0.082, 0.082, 0.1, 24), dark, 0, 0, 1.7, Math.PI / 2);
  put(recoil, cyl(0.061, 0.061, 0.01, 20), new THREE.MeshBasicMaterial({ color: 0x050505 }), 0, 0, 1.756, Math.PI / 2);
  tilt.add(recoil); turn.add(tilt); root.add(turn);
  // Dwójnóg pod położenie bojowe ok. 70°.
  for (const s of [-1, 1]) put(turn, cyl(0.022, 0.026, 1.35, 10), dark, s * 0.24, 0.48, 0.78, -0.35, 0, s * 0.36);
  put(turn, box(0.3, 0.08, 0.1), dark, 0, 1.05, 0.42);
  return { root, turn, tilt, recoil, muzzle: new THREE.Vector3(0, 0, 1.76) };
}
/** Skrzynka i pociski obok działa. */
export function ammoPile(n: number): THREE.Group {
  const g = new THREE.Group(), wood = new THREE.MeshStandardMaterial({ color: 0x7a6242, roughness: 0.9 });
  put(g, box(1.1, 0.12, 0.8), wood, 0, 0.06, 0);
  for (let i = 0; i < n; i++) { const x = -0.42 + 0.2 * (i % 5), z = -0.2 + 0.36 * Math.floor(i / 5); put(g, cyl(0.0775, 0.0775, 0.42, 18), paint, x, 0.33, z); put(g, cyl(0.022, 0.0775, 0.26, 18), paint, x, 0.67, z); put(g, cyl(0.008, 0.026, 0.07, 10), steel, x, 0.83, z); }
  return g;
}
/** Pocisk w locie (oś +y); `kind` bomby ma brzechwy. */
export function roundModel(d: number, bomb: boolean): THREE.Group {
  const g = new THREE.Group(), L = bomb ? 2.2 : 0.7;
  put(g, cyl(d / 2, d / 2, L * 0.55, 16), paint, 0, 0, 0); put(g, cyl(0.02, d / 2, L * 0.28, 16), paint, 0, L * 0.41, 0); put(g, cyl(d / 2, d * 0.28, L * 0.2, 16), paint, 0, -L * 0.37, 0);
  if (bomb) for (let i = 0; i < 4; i++) put(g, box(0.36, 0.45, 0.012), dark, 0, -L * 0.45, 0, 0, (i * Math.PI) / 4);
  for (const c of g.children) c.castShadow = false;
  return g;
}
