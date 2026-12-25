// Kawałek na pochylonej powierzchni innego ciała (styk ciało–ciało): klin betonowy (pochylnia θ) leży na płaskim gruncie, na nim cegła.
// Przy tan θ < μ pary cegła powinna leżeć i zasnąć. Drukuje drogę cegły wzdłuż zbocza i ruch klina co sekundę.
// Użycie: npx tsx tools/slope2.ts [kąt°=20] [sekundy=6] [rozmiar cegły m=0.2]
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const deg = Number(process.argv[2] ?? 20), T = Number(process.argv[3] ?? 6), size = Number(process.argv[4] ?? 0.2);
const mats = materialMap();
const n = (m: number) => Math.max(1, Math.round(m / CELL));
const f = new DensityField(n(4), n(3), n(3), CELL);
f.fillBox(1, 1, 1, f.nx - 1, n(0.5), f.nz - 1, "soil");
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
if (process.env.STEP_HZ) sys.stepHz = Number(process.env.STEP_HZ);
const tn = Math.tan((deg * Math.PI) / 180);
// Klin: 1,2 m wzdłuż x, 1 m w z, wysokość 0,1 + x·tan θ.
const L = 1.2, W = 1.0;
const wedge = new DensityField(n(L) + 4, n(0.1 + L * tn) + 4, n(W) + 4, CELL);
for (let i = 0; i < n(L); i++) {
  const hh = n(0.1 + (i + 0.5) * CELL * tn);
  wedge.fillBox(2 + i, 2, 2, 3 + i, 2 + hh, 2 + n(W), "concrete");
}
const fw = fragmentFromField(wedge, mats);
fw.origin = { x: 1.4 - 2 * CELL, y: 0.5 + 0.005 - 2 * CELL, z: 1.0 - 2 * CELL };
sys.add(fw);
const w = n(size), h = n(size * 0.5), d = n(size * 0.6);
const mini = new DensityField(w + 4, h + 4, d + 4, CELL);
mini.fillBox(2, 2, 2, w + 2, h + 2, d + 2, process.env.MAT ?? "brick");
const fr = fragmentFromField(mini, mats);
const xb = 1.4 + 0.6;
const yb = 0.505 + 0.1 + (xb - 1.4) * tn + (size * 0.5) / 2 / Math.cos((deg * Math.PI) / 180) + 0.02;
fr.origin = { x: xb - fr.comLocal.x, y: yb - fr.comLocal.y, z: 1.5 - fr.comLocal.z };
sys.add(fr);
const B = (sys as unknown as { bodies: Array<{ id: number; pos: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; asleep: boolean; wokeBy?: string }> }).bodies;
const wb = B[0]!, b = B[1]!;
b.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (deg * Math.PI) / 180);
const dirDown = new THREE.Vector3(-Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180), 0);
let p0: THREE.Vector3 | null = null, w0: THREE.Vector3 | null = null;
const out: string[] = [];
for (let k = 0; k < T * 60; k++) {
  sys.update(1 / 60);
  if (k === 59) { p0 = b.pos.clone(); w0 = wb.pos.clone(); }
  if (k % 60 === 59 && p0) out.push(`${((k + 1) / 60).toFixed(0)} s: ${(b.pos.clone().sub(p0).dot(dirDown) * 1000).toFixed(1)} mm${b.asleep ? " śpi" : ""} (klin ${(wb.pos.distanceTo(w0!) * 1000).toFixed(1)} mm${wb.asleep ? " śpi" : ""})`);
}
const mu = Math.sqrt((mats.get(process.env.MAT ?? "brick")?.friction ?? 0.5) * (mats.get("concrete")?.friction ?? 0.5));
console.log(`klin ${deg}°, cegła ${size} m (μ pary ${mu.toFixed(2)}, kąt tarcia ${(Math.atan(mu) * 57.3).toFixed(1)}°): droga w dół od 1 s: ${out.join(", ")}`);
