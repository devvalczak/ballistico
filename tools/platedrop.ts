// Cienka płyta (np. dach z desek, szyba) spadająca na teren z różnym przechyłem: szukamy niefizycznych prędkości kątowych.
// Użycie: tsx tools/platedrop.ts [materiał] [szer_m] [wys_m] [grub_m]
import * as THREE from "three";
import { setExtremeSink } from "../src/core/extremes";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { detachPoints } from "../src/world/detach";
import { DensityField, ISO_D } from "../src/world/field";
const mats = materialMap(); const CELL = 0.025; const n = (m: number) => Math.round(m / CELL);
const mat = process.argv[2] ?? "wood", W = Number(process.argv[3] ?? 3), H = Number(process.argv[4] ?? 2.4), T = Number(process.argv[5] ?? 0.05);
const worst = { w: 0, v: 0 };
setExtremeSink((e) => { console.log("EXTREME", e.name, e.value.toFixed(1), JSON.stringify(e.detail).slice(0, 160)); });
for (const tilt of [0, 0.3, 0.8, 1.4]) {
  const f = new DensityField(n(10), n(6), n(10), CELL);
  f.fillBox(0, 0, 0, n(10), n(0.4), n(10), "soil");
  f.fillBox(n(2), n(3), n(2), n(2) + n(W), n(3) + n(T), n(2) + n(H), mat);
  const idxs: number[] = [];
  for (let k = 0; k < f.nz; k++) for (let j = n(2.9); j < f.ny; j++) for (let i = 0; i < f.nx; i++) { const q = f.idx(i, j, k); if (f.dens[q]! >= ISO_D) idxs.push(q); }
  const r = detachPoints(f, Int32Array.from(idxs), mats);
  if (r.kind !== "fragment") continue;
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = mats;
  sys.add(r.fragment, new THREE.Vector3(0, -1, 0));
  const b = (sys as unknown as { bodies: Array<{ q: THREE.Quaternion; w: THREE.Vector3; v: THREE.Vector3; pos: THREE.Vector3 }> }).bodies[0]!;
  b.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0.4).normalize(), tilt);
  let wmax = 0, vmax = 0;
  for (let k = 0; k < 6 * 60; k++) { sys.update(1 / 60); wmax = Math.max(wmax, b.w.length()); vmax = Math.max(vmax, b.v.length()); }
  console.log(`${mat} ${W}×${H}×${T} m, ${r.fragment.mass.toFixed(0)} kg, przechył ${tilt}: ω max ${wmax.toFixed(1)} rad/s, v max ${vmax.toFixed(1)} m/s`);
  worst.w = Math.max(worst.w, wmax); worst.v = Math.max(worst.v, vmax);
}
