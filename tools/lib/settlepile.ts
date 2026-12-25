// Sterta gruzu do badania osiadania (`tools/settle.ts`, `tests/settle.test.ts`): N kawałków (kostki, płytki, belki, bryły z betonu, cegieł
// i drewna, 15% dużych, co drugi z wyciętym narożnikiem) zrzuconych z ziarnem losowania na płaski grunt 6 × 6 m.
import * as THREE from "three";
import { materialMap } from "../../src/core";
import { createRng } from "../../src/core/rng";
import { FragmentSystem } from "../../src/render/fragments";
import { fragmentFromField } from "../../src/world/detach";
import { DensityField } from "../../src/world/field";
import { CELL } from "../../src/world/scene";

export function settlePile(N: number, seed: number, stepHz?: number): FragmentSystem {
  const mats = materialMap();
  const rng = createRng(seed);
  const n = (m: number) => Math.max(1, Math.round(m / CELL));
  const f = new DensityField(n(6), n(4), n(6), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, n(0.5), f.nz - 1, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = mats;
  if (stepHz) sys.stepHz = stepHz;
  const kinds = ["brick", "concrete", "wood"] as const;
  for (let i = 0; i < N; i++) {
    const big = rng() < 0.15;
    const w = big ? 0.3 + rng() * 0.5 : 0.075 + rng() * 0.2, h = big ? 0.1 + rng() * 0.3 : 0.05 + rng() * 0.15, d = big ? 0.2 + rng() * 0.4 : 0.075 + rng() * 0.2;
    const mini = new DensityField(n(w) + 4, n(h) + 4, n(d) + 4, CELL);
    mini.fillBox(2, 2, 2, n(w) + 2, n(h) + 2, n(d) + 2, kinds[Math.floor(rng() * 3)]!);
    // Nieregularność: wycięty narożnik w co drugim kawałku (gruz nie jest prostopadłościanem).
    if (rng() < 0.5) {
      const cw = Math.max(1, Math.floor(n(w) / 2)), ch = Math.max(1, Math.floor(n(h) / 2)), cd = Math.max(1, Math.floor(n(d) / 2));
      for (let k = 2; k < 2 + cd; k++) for (let j = 2; j < 2 + ch; j++) for (let i = 2; i < 2 + cw; i++) { const q = mini.idx(i, j, k); mini.density[q] = 0; mini.material[q] = 0; }
    }
    const fr = fragmentFromField(mini, mats);
    const x = 3 + (rng() - 0.5) * 1.2, z = 3 + (rng() - 0.5) * 1.2, y = 0.7 + i * 0.06 + rng() * 0.3;
    fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6.3, rng() * 6.3, rng() * 6.3));
    sys.add(fr, new THREE.Vector3((rng() - 0.5) * 0.5, 0, (rng() - 0.5) * 0.5));
    const B = (sys as unknown as { bodies: Array<{ q: THREE.Quaternion }> }).bodies;
    B[B.length - 1]!.q.copy(q);
  }
  return sys;
}
