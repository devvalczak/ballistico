import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { createRng } from "../src/core/rng";
import { FragmentSystem } from "../src/render/fragments";
import { PhysicsHost } from "../src/render/physhost";
import { regionOf, type PhysCmd } from "../src/render/physproto";
import { snapshotField } from "../src/world/scanjob";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

// Fizyka brył w workerze (docs/PHYSICS-WORKER.md, F1): gospodarz (`PhysicsHost`) liczy ciała bez siatek, a wątek główny trzyma ich kopie
// („lalka”, `FragmentSystem.link`) ustawiane z póz. Ta sama scena liczona wprost i przez gospodarza ma dawać te same położenia co do bitu:
// polecenia idą w tej samej kolejności przed krokiem, a ciała dostają te same id. Wiadomości przechodzą przez `structuredClone` jak w `postMessage`.

const mats = materialMap();
const n = (m: number): number => Math.max(1, Math.round(m / CELL));

function ground(): DensityField {
  const f = new DensityField(n(4), n(3), n(4), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, n(0.4), f.nz - 1, "soil");
  return f;
}

/** Klocek `kind` o wymiarach w m, środek masy w (x, y, z). */
function brick(kind: string, w: number, h: number, d: number, x: number, y: number, z: number) {
  const mini = new DensityField(n(w) + 4, n(h) + 4, n(d) + 4, CELL);
  mini.fillBox(2, 2, 2, n(w) + 2, n(h) + 2, n(d) + 2, kind);
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
  return fr;
}

/** Scenariusz: co kilka klatek nowy klocek z prędkością, czasem pchnięcie; zwraca listę akcji na klatkę. */
type Action = (s: FragmentSystem) => void;
function scenario(seed: number): Action[][] {
  const rng = createRng(seed);
  const frames: Action[][] = Array.from({ length: 150 }, () => []);
  for (let i = 0; i < 12; i++) {
    const at = i * 6;
    const kind = ["brick", "concrete", "wood"][i % 3]!;
    const w = 0.1 + rng() * 0.2, h = 0.06 + rng() * 0.1, d = 0.1 + rng() * 0.15, x = 1.6 + rng() * 0.8, z = 1.6 + rng() * 0.8, y = 0.7 + rng() * 0.4;
    const vx = (rng() - 0.5) * 0.6, vz = (rng() - 0.5) * 0.6;
    frames[at]!.push((s) => { s.add(brick(kind, w, h, d, x, y, z), new THREE.Vector3(vx, 0, vz)); });
  }
  for (const at of [40, 90, 120]) frames[at]!.push((s) => {
    const id = 1 + (at % 7);
    s.kick(id, new THREE.Vector3(2, 0.6, 2), new THREE.Vector3(1, 0.3, 0).normalize(), 0.8);
  });
  return frames;
}

describe("fizyka brył w workerze (F1)", () => {
  it("lalka z gospodarzem daje te same położenia co liczenie wprost (co do bitu, 150 klatek, 12 klocków, pchnięcia)", () => {
    const frames = scenario(7);
    const dt = 1 / 60;

    const fA = ground();
    const A = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fA, () => {});
    A.materials = mats;
    for (const acts of frames) { for (const a of acts) a(A); A.update(dt); }

    const fP = ground();
    const host = new PhysicsHost(mats);
    host.handle(structuredClone({ t: "init", field: snapshotField(fP), stepHz: A.stepHz, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
    const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fP, () => {});
    P.materials = mats;
    P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
    for (const acts of frames) {
      for (const a of acts) a(P);
      P.update(dt);
      const r = structuredClone(host.handle({ t: "step", dt, viewer: null })!);
      P.applyStep(r.events, r.poses);
    }

    const pa = A.poses(), pp = P.poses();
    expect(pp.length).toBe(pa.length);
    expect(pa.length).toBeGreaterThan(8);
    for (let i = 0; i < pa.length; i++) {
      expect(pp[i]!.pos.toArray()).toEqual(pa[i]!.pos.toArray());
      expect(pp[i]!.q.toArray()).toEqual(pa[i]!.q.toArray());
    }
    // Ciała coś przeszły (spadły i leżą), a nie stoją w miejscu dodania.
    expect(Math.min(...pa.map((p) => p.pos.y))).toBeLessThan(0.6);
  });

  it("trafienie w ciało w wątku głównym dzieli je w workerze tak samo jak wprost (belka przecięta na dwie części)", () => {
    const dt = 1 / 60;
    type B = { id: number; frag: { field: DensityField; mass: number } };
    const run = (sys: FragmentSystem, step: () => void): Array<{ m: number; p: number[] }> => {
      sys.add(brick("wood", 0.8, 0.08, 0.08, 2, 0.6, 2));
      for (let k = 0; k < 40; k++) { sys.update(dt); step(); }
      const b = (sys as unknown as { bodies: B[] }).bodies[0]!;
      const f = b.frag.field;
      f.carveSphere((f.nx * f.cell) / 2, (f.ny * f.cell) / 2, (f.nz * f.cell) / 2, 0.09); // przecięcie w połowie belki
      if (!sys.split(b.id, mats)) sys.remesh(b.id);
      for (let k = 0; k < 60; k++) { sys.update(dt); step(); }
      return (sys as unknown as { bodies: Array<B & { pos: THREE.Vector3 }> }).bodies.map((x) => ({ m: x.frag.mass, p: x.pos.toArray() })).sort((a, b) => a.m - b.m);
    };
    const fA = ground();
    const A = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fA, () => {});
    A.materials = mats;
    const ra = run(A, () => {});
    const fP = ground();
    const host = new PhysicsHost(mats);
    host.handle(structuredClone({ t: "init", field: snapshotField(fP), stepHz: A.stepHz, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
    const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fP, () => {});
    P.materials = mats;
    P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
    const rp = run(P, () => { const r = structuredClone(host.handle({ t: "step", dt, viewer: null })!); P.applyStep(r.events, r.poses); });
    expect(ra.length).toBe(2);
    expect(rp.length).toBe(2);
    for (let i = 0; i < 2; i++) { expect(rp[i]!.m).toBe(ra[i]!.m); expect(rp[i]!.p).toEqual(ra[i]!.p); }
  });

  it("wycinek pola przechodzi w obie strony bez zmiany (gęstość, materiał, słoje, uszkodzenia)", () => {
    const a = ground(), b = ground();
    const cut = a.carveSphere(0.6, 0.4, 0.6, 0.2)!;
    a.raiseDamage(a.idx(20, 10, 20), 0.5);
    a.grain.set(a.idx(21, 10, 20), 2);
    const bounds = { i0: Math.min(cut.i0, 20), j0: Math.min(cut.j0, 10), k0: Math.min(cut.k0, 20), i1: Math.max(cut.i1, 21), j1: Math.max(cut.j1, 10), k1: Math.max(cut.k1, 20) };
    const m = structuredClone(regionOf(a, bounds));
    const host = new PhysicsHost(mats);
    host.handle({ t: "init", field: snapshotField(b), stepHz: 120, substeps: 1, stepBudgetMs: Infinity });
    host.handle({ t: "field", region: m });
    const w = host.field!;
    let diff = 0;
    for (let q = 0; q < a.density.length; q++) if (w.density[q] !== a.density[q] || w.material[q] !== a.material[q]) diff++;
    expect(diff).toBe(0);
    expect(Array.from(a.density).some((v, q) => v !== b.density[q])).toBe(true); // wycięcie naprawdę zmieniło pole
    expect(w.getDamage(a.idx(20, 10, 20))).toBe(a.getDamage(a.idx(20, 10, 20)));
    expect(w.grain.get(a.idx(21, 10, 20))).toBe(2);
  });
});
