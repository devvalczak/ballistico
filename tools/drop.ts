// Pomiar zachowania ciężkiego bloku: zrzut z wysokości na płaski teren (wnikanie, odbicia, czas do spoczynku).
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const dims = (process.argv[2] ?? "1,0.3,1").split(",").map(Number) as [number, number, number];
const drop = Number(process.argv[3] ?? 1);
const matName = process.argv[4] ?? "concrete";

const f = new DensityField(120, 80, 120, CELL);
f.fillBox(1, 1, 1, 119, 10, 119, "soil");
const groundY = 10 * CELL; // powierzchnia gruntu (ISO w połowie komórki)
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});

const nx = Math.round(dims[0] / CELL), ny = Math.round(dims[1] / CELL), nz = Math.round(dims[2] / CELL);
const mini = new DensityField(nx + 2, ny + 2, nz + 2, CELL);
mini.fillBox(1, 1, 1, nx, ny, nz, matName);
const frag = fragmentFromField(mini, mats);
frag.origin = { x: 40 * CELL, y: groundY + drop, z: 40 * CELL };
sys.addPersistent(frag);
console.log(`blok ${dims.join("×")} m, ${matName}: masa ${frag.mass.toFixed(0)} kg, próbek ${frag.samples.length / 3}, wys. zrzutu ${drop} m`);

let maxH = 0; let t = 0, minGap = Infinity, prevV = 0, bounces: string[] = [], rest = -1, maxV = 0, hits = 0;
const comAbove = frag.comLocal.y; // środek masy nad spodem bloku
for (let s = 0; s < 240 * 6; s++) {
  sys.update(1 / 240);
  t += 1 / 240;
  const p = sys.poses()[0]!;
  // Powierzchnia gruntu leży 0,5·CELL nad ostatnim pełnym punktem (j=9), spód bloku 0,5·CELL nad swoim pierwszym punktem.
  const gap = p.pos.y - comAbove - groundY + CELL; // >0 nad gruntem, <0 wnika
  minGap = Math.min(minGap, gap);
  const body = (sys as any).bodies[0];
  const v = body.v.y; const vh = Math.hypot(body.v.x, body.v.z); maxH = Math.max(maxH, vh); 
  maxV = Math.max(maxV, -v);
  if (s > 0 && prevV < -0.3 && v > 0.05) { hits++; bounces.push(`t=${t.toFixed(2)} s: uderzenie ${prevV.toFixed(2)} → odbicie ${v.toFixed(2)} m/s`); }
  if (rest < 0 && s > 10 && Math.abs(v) < 0.01 && gap < 0.02) rest = t;
  prevV = v;
}
const p = sys.poses()[0]!;
console.log(`maks. prędkość opadania ${maxV.toFixed(2)} m/s, najgłębsze wnikanie ${(Math.min(0, minGap) * 100).toFixed(1)} cm, uderzeń ${hits}`);
for (const b of bounces.slice(0, 8)) console.log("  " + b);
console.log(`maks. prędkość pozioma ciała ${maxH.toFixed(2)} m/s`);
console.log(`spoczynek od t=${rest < 0 ? "brak" : rest.toFixed(2)} s; końcowa szczelina ${((p.pos.y - comAbove - groundY + CELL) * 100).toFixed(1)} cm; przesunięcie poziome ${(Math.hypot(p.pos.x - (40 * CELL + frag.comLocal.x), p.pos.z - (40 * CELL + frag.comLocal.z)) * 100).toFixed(1)} cm`);
