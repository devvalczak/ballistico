// Stos cegieł (stoisko STOS): N cegieł wysypanych z kilku wysokości; koszt klatki solvera i liczba ciał w czasie.
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL, buildBrickBody } from "../src/world/scene";

const mats = materialMap();
const f = new DensityField(200, 100, 200, CELL);
f.fillBox(1, 1, 1, 199, 10, 199, "soil");
const GROUND = 9.5 * CELL;
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
const N = Number(process.argv[2] ?? 30);
// Bez limitu miękkiego (w grze kawałki ponad MAX_BODIES są wtapiane/rozsypywane): mierzymy sam solver.
(sys as unknown as { constructor: unknown }).constructor;
for (let i = 0; i < N; i++) {
  const fr = fragmentFromField(buildBrickBody(), mats);
  fr.origin = { x: 2.5 + (i % 5) * 0.3, y: GROUND + 0.15 + Math.floor(i / 5) * 0.12, z: 2.5 + ((i * 3) % 4) * 0.14 };
  sys.add(fr, new THREE.Vector3(0, 0, 0));
}
const prof: Record<string, { t: number; n: number }> = {};
if (process.env.PROF) {
  const proto = Object.getPrototypeOf(sys) as Record<string, (...a: unknown[]) => unknown>;
  for (const name of ["gatherTerrain", "gatherBodies", "solveContact", "detectImpact", "step", "finishContact", "checkExtremes", "processImpacts"]) {
    const orig = proto[name]!;
    prof[name] = { t: 0, n: 0 };
    proto[name] = function (this: unknown, ...a: unknown[]) { const t0 = performance.now(); const r = orig.apply(this, a); prof[name]!.t += performance.now() - t0; prof[name]!.n++; return r; };
  }
}
const frames: number[] = [];
const counts: number[] = [];
for (let s = 0; s < 6 * 120; s++) {
  const t0 = performance.now();
  sys.update(1 / 120);
  frames.push(performance.now() - t0);
  if (s % 120 === 0) counts.push((sys as unknown as { bodies: unknown[] }).bodies.length);
}
const sorted = [...frames].sort((a, b) => a - b);
const p = (q: number) => sorted[Math.floor(q * (sorted.length - 1))]!.toFixed(2);
console.log(`N=${N}: ciał co sekundę ${counts.join(" → ")}; klatka 1/120 s: mediana ${p(0.5)} ms, p95 ${p(0.95)} ms, max ${p(1)} ms, suma ${(frames.reduce((a, b) => a + b, 0) / 1000).toFixed(2)} s`);

for (const [k, v] of Object.entries(prof)) console.log(`  ${k.padEnd(16)} ${v.t.toFixed(0).padStart(6)} ms  ${v.n} wywołań  ${(v.t / Math.max(1, v.n) * 1000).toFixed(1)} µs/wywołanie`);
