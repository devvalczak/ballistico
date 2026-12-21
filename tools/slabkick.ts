// Jaką prędkość fala wybuchu nadaje płycie 1×1×0,3 m (ok. 720 kg) leżącej na gruncie, gdy RPG wybucha tuż pod nią/obok niej.
import * as THREE from "three";
import { getWarhead, materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const E = getWarhead("pg7").blastEnergyJ;
console.log(`E = ${(E / 1e6).toFixed(2)} MJ`);
for (const d of [0.3, 0.5, 1, 2]) {
  const f = new DensityField(160, 100, 160, CELL);
  f.fillBox(1, 1, 1, 159, 16, 159, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  const mini = new DensityField(48, 24, 48, CELL);
  mini.fillBox(2, 2, 2, 42, 14, 42, "concrete"); // 1 × 0,3 × 1 m
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: 2 - fr.comLocal.x, y: 16 * CELL + 0.2 - fr.comLocal.y, z: 2 - fr.comLocal.z };
  sys.add(fr);
  const b = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; frag: { mass: number }; radius: number }> }).bodies[0]!;
  b.v.set(0, 0, 0); b.w.set(0, 0, 0);
  sys.blast(new THREE.Vector3(2, 16 * CELL - d + 0.3, 2), E, mats);
  console.log(`odległość ${d} m: masa ${b.frag.mass.toFixed(0)} kg, promień ${b.radius.toFixed(2)}, v = ${b.v.length().toFixed(2)} m/s, Ek = ${(0.5 * b.frag.mass * b.v.lengthSq() / 1000).toFixed(1)} kJ`);
}
