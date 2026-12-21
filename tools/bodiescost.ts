// Koszt solvera ciał przy rosnącej liczbie kawałków (cegły spadające na grunt), ms na klatkę 60 Hz.
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
for (const n of [10, 20]) {
  const f = new DensityField(400, 200, 160, CELL);
  f.fillBox(0, 0, 0, 400, 20, 160, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  for (let i = 0; i < n; i++) {
    const mini = new DensityField(16, 16, 16, CELL);
    mini.fillBox(2, 2, 2, 12, 8, 10, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 1 + (i % 12) * 0.25 - fr.comLocal.x, y: 20 * CELL + 0.3 + Math.floor(i / 12) * 0.2 - fr.comLocal.y, z: 2 + (i % 3) * 0.2 - fr.comLocal.z };
    sys.add(fr);
  }
  const ms: number[] = [];
  for (let k = 0; k < 120; k++) { const t = performance.now(); sys.update(1 / 60); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  console.log(`${n} kawałków: mediana ${ms[60]!.toFixed(2)} ms, p95 ${ms[113]!.toFixed(2)} ms, max ${ms[119]!.toFixed(2)} ms na klatkę`);
}
