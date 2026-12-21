// Stos ciężkich bloków: stabilność (brak eksplozji i przenikania) i koszt kroku.
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const f = new DensityField(160, 80, 160, CELL);
f.fillBox(1, 1, 1, 159, 10, 159, "soil");
const GROUND = 9.5 * CELL;
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
const N = Number(process.argv[2] ?? 10);
const specs = [["concrete", 0.8, 0.3, 0.8], ["wood", 0.6, 0.2, 0.4], ["concrete", 0.4, 0.4, 0.4], ["steel", 0.2, 0.2, 0.2], ["wood", 1.0, 0.1, 0.5]] as const;
const frags: ReturnType<typeof fragmentFromField>[] = [];
for (let i = 0; i < N; i++) {
  const [m, w, h, d] = specs[i % specs.length]!;
  const mini = new DensityField(Math.round(w / CELL) + 2, Math.round(h / CELL) + 2, Math.round(d / CELL) + 2, CELL);
  mini.fillBox(1, 1, 1, Math.round(w / CELL) + 1, Math.round(h / CELL) + 1, Math.round(d / CELL) + 1, m);
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: 3 + (i % 3) * 0.15, y: GROUND + 0.3 + i * 0.45, z: 3 + ((i * 7) % 3) * 0.1 };
  frags.push(fr);
  sys.add(fr, new THREE.Vector3(0, 0, 0));
}
const bodies = (sys as any).bodies as Array<{ pos: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3 }>;
let maxV = 0, worst = 0, total = 0, steps = 0;
for (let s = 0; s < 240 * 8; s++) {
  const t0 = performance.now();
  sys.update(1 / 240);
  const dt = performance.now() - t0;
  total += dt; steps++; worst = Math.max(worst, dt);
  for (const b of bodies) maxV = Math.max(maxV, b.v.length());
}
const left = (sys as any).bodies.length;
console.log(`${N} bloków, po 8 s zostało ${left} (reszta wtopiona w teren po uspokojeniu); maks. prędkość ${maxV.toFixed(1)} m/s`);
console.log(`koszt kroku 1/240 s: średnio ${(total / steps).toFixed(3)} ms, najgorszy ${worst.toFixed(2)} ms → na klatkę 1/120 s (2 kroki) ok. ${(2 * total / steps).toFixed(2)} ms`);
void frags;
