// Cegła (albo inny kawałek) na zboczu gruntu o kącie θ: przy tan θ < μ (μ pary = √(μ₁μ₂)) w rzeczywistości leży. Drukuje drogę wzdłuż zbocza
// co sekundę i stan uśpienia. Pełzanie w dół przy θ poniżej kąta tarcia = błąd styku (korekta wnikania wzdłuż pochyłej normalnej, tarcie z niedokończonego nacisku).
// Użycie: npx tsx tools/slope.ts [kąt°=20] [materiał=brick] [sekundy=6] [rozmiar m=0.25]
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const deg = Number(process.argv[2] ?? 20), mat = process.argv[3] ?? "brick", T = Number(process.argv[4] ?? 6), size = Number(process.argv[5] ?? 0.25);
const mats = materialMap();
const n = (m: number) => Math.max(1, Math.round(m / CELL));
const f = new DensityField(n(4), n(3), n(2), CELL);
const tn = Math.tan((deg * Math.PI) / 180);
// Zbocze wzdłuż x: wysokość 0,3 m + x·tan θ; gęstość gładka (odległość od powierzchni), żeby normalna z gradientu była nachylona.
for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
  const x = i * CELL, y = j * CELL, h = 0.3 + x * tn;
  const sd = (h - y) * Math.cos((deg * Math.PI) / 180); // odległość od płaszczyzny (dodatnia pod powierzchnią)
  const d = Math.max(0, Math.min(1, 0.5 + sd / CELL));
  if (d <= 0 || k === 0 || k === f.nz - 1 || i === 0 || i === f.nx - 1) continue;
  const q = f.idx(i, j, k); f.density[q] = d; f.material[q] = f.material[f.idx(1, 1, 1)] || 0;
}
f.fillBox(1, 1, 1, f.nx - 1, 2, f.nz - 1, "soil");
for (let q = 0; q < f.density.length; q++) if (f.density[q]! > 0) f.material[q] = f.material[f.idx(2, 1, 2)]!;
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
if (process.env.STEP_HZ) sys.stepHz = Number(process.env.STEP_HZ);
const w = n(size), h = n(size * 0.4), d = n(size * 0.5);
const mini = new DensityField(w + 4, h + 4, d + 4, CELL);
mini.fillBox(2, 2, 2, w + 2, h + 2, d + 2, mat);
const fr = fragmentFromField(mini, mats);
const x0 = 2, z0 = 1;
const yS = 0.3 + x0 * tn + (size * 0.4) / 2 / Math.cos((deg * Math.PI) / 180) + 0.01;
fr.origin = { x: x0 - fr.comLocal.x, y: yS - fr.comLocal.y, z: z0 - fr.comLocal.z };
sys.add(fr);
const b = (sys as unknown as { bodies: Array<{ pos: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; asleep: boolean }> }).bodies[0]!;
b.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (deg * Math.PI) / 180);
const dirDown = new THREE.Vector3(-Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180), 0);
let p0: THREE.Vector3 | null = null;
const out: string[] = [];
for (let k = 0; k < T * 60; k++) {
  sys.update(1 / 60);
  if (k === 29) p0 = b.pos.clone();
  if (k % 60 === 59 && p0) out.push(`${((k + 1) / 60).toFixed(0)} s: ${(b.pos.clone().sub(p0).dot(dirDown) * 1000).toFixed(1)} mm${b.asleep ? " śpi" : ""}`);
}
console.log(`zbocze ${deg}°, ${mat} ${size} m (μ pary ${Math.sqrt((mats.get(mat)?.friction ?? 0.5) * 0.5).toFixed(2)}, kąt tarcia ${(Math.atan(Math.sqrt((mats.get(mat)?.friction ?? 0.5) * 0.5)) * 57.3).toFixed(1)}°): droga w dół zbocza od 0,5 s: ${out.join(", ")}`);
