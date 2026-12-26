import { expect, it } from "vitest";
import * as THREE from "three";
import type { ChunkPart } from "../src/render/chunks";
import { OcclusionCuller } from "../src/render/occlusioncull";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { CHUNK } from "../src/world/surfaceNets";

/** Pomieszczenie przedzielone murem: część za murem ma zniknąć, a po wybiciu dziury wrócić. */
function room() {
  const f = new DensityField(CHUNK * 14, CHUNK * 2, CHUNK * 6, CELL);
  f.fillBox(CHUNK * 4, 0, 0, CHUNK * 5, f.ny, f.nz, "concrete");
  const S = CHUNK * CELL, parts: Array<ChunkPart & { on: boolean; calls: number }> = [];
  for (const cx of [2, 4, 12]) for (let cz = 0; cz < 6; cz++) parts.push({ lo: [cx * S, 0, cz * S], hi: [(cx + 1) * S, S, (cz + 1) * S], seen: 0, cast: true, slot: 0, on: true, calls: 0, apply(v) { this.on = v; this.calls++; } });
  const cull = new OcclusionCuller(() => parts), cam = new THREE.PerspectiveCamera(75, 1.5, 0.05, 100);
  cam.position.set(1.5 * S, 0.5 * S, 3 * S);
  cull.enter(f);
  let t = 100;
  const run = (s: number) => { for (let i = 0; i < s * 50; i++) cull.update(cam, (t += 0.02)); };
  return { f, S, parts, cull, cam, run, far: () => parts.filter((p) => p.lo[0] > 10 * S), near: () => parts.filter((p) => p.lo[0] < 3 * S) };
}

it("siatki za murem znikają; gdy kamera stoi, nic nie jest liczone, a obrót tego nie zmienia", () => {
  const { parts, cam, run, far, near } = room();
  run(6);
  expect(far().every((p) => !p.on)).toBe(true);
  expect(near().every((p) => p.on)).toBe(true);
  const calls = parts.reduce((s, p) => s + p.calls, 0);
  cam.rotation.y = 2;
  run(10);
  expect(parts.reduce((s, p) => s + p.calls, 0)).toBe(calls);
  // Ruch po długim postoju: widoczne nie gasną nawet na klatkę.
  cam.position.z += 0.1;
  run(0.02);
  expect(near().every((p) => p.on)).toBe(true);
  expect(parts.reduce((s, p) => s + p.calls, 0)).toBeGreaterThan(calls);
});

it("wybicie muru i nowa siatka wznawiają liczenie po postoju", () => {
  const { f, S, parts, cull, run, far } = room();
  run(6);
  f.dens.fill(0);
  cull.fieldChanged({ i0: 0, j0: 0, k0: 0, i1: f.nx, j1: f.ny, k1: f.nz });
  run(1);
  expect(far().every((p) => p.on)).toBe(true);
  run(6);
  const calls = parts[0]!.calls;
  parts.push({ lo: [2 * S, 0, 0], hi: [3 * S, S, S], seen: 1e6, cast: true, slot: 0, on: true, calls: 0, apply(v) { this.on = v; this.calls++; } });
  run(0.02);
  expect(parts[0]!.calls).toBe(calls + 1);
});
