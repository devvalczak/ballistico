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
import { blastTransmission, bodiesTransmission } from "../src/world/blast";
import { CompositeWorld } from "../src/world/composite";
import { detachOverloaded } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";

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
      P.applyStep(r.events, r.poses); P.applyExtra(r);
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
    const rp = run(P, () => { const r = structuredClone(host.handle({ t: "step", dt, viewer: null })!); P.applyStep(r.events, r.poses); P.applyExtra(r); });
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
    for (let q = 0; q < a.dens.length; q++) if (w.dAt(q) !== a.dAt(q) || w.material[q] !== a.material[q]) diff++;
    expect(diff).toBe(0);
    expect(Array.from(a.dens).some((v, q) => v !== b.dens[q])).toBe(true); // wycięcie naprawdę zmieniło pole
    expect(w.getDamage(a.idx(20, 10, 20))).toBe(a.getDamage(a.idx(20, 10, 20)));
    expect(w.grain.get(a.idx(21, 10, 20))).toBe(2);
  });
  it("wybuch w ciałach i kawałek z wybuchu liczone w workerze dają to samo co wprost (zniszczenia, części, położenia co do bitu)", () => {
    const dt = 1 / 60;
    const E = 750000, c = new THREE.Vector3(2.05, 0.55, 2);
    const run = (sys: FragmentSystem, fld: DensityField, step: () => void) => {
      const done: Array<{ id: number; destroyed: number; parts: number }> = [];
      const world = new CompositeWorld({ raycast: () => null }, () => sys.bodyPoses());
      const shield = (a: THREE.Vector3, b: THREE.Vector3, self?: number) => {
        const t = blastTransmission(fld, mats, a, b, E);
        return sys.count === 0 ? t : bodiesTransmission(world, mats, a, b, E, t, self);
      };
      for (let i = 0; i < 8; i++) sys.add(brick(["brick", "concrete", "wood"][i % 3]!, 0.2, 0.08, 0.1, 1.7 + (i % 4) * 0.22, 0.5 + Math.floor(i / 4) * 0.1, 1.9 + (i % 2) * 0.15));
      for (let k = 0; k < 40; k++) { sys.update(dt); step(); }
      sys.blast(c, E, mats, shield, false, { onDone: (d) => done.push({ id: d.bodyId, destroyed: d.result.destroyed, parts: d.parts }) });
      sys.update(dt); step();
      sys.addFromBlast(brick("brick", 0.2, 0.08, 0.1, 2.3, 0.6, 2.3), c, E, shield);
      for (let k = 0; k < 80; k++) { sys.update(dt); step(); }
      const bodies = (sys as unknown as { bodies: Array<{ id: number; frag: { mass: number }; pos: THREE.Vector3 }> }).bodies;
      return { done, bodies: bodies.map((x) => ({ id: x.id, m: x.frag.mass, p: x.pos.toArray() })) };
    };
    const fA = ground();
    const A = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fA, () => {});
    A.materials = mats;
    const ra = run(A, fA, () => {});
    const fP = ground();
    const host = new PhysicsHost(mats);
    host.handle(structuredClone({ t: "init", field: snapshotField(fP), stepHz: A.stepHz, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
    const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fP, () => {});
    P.materials = mats;
    P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
    const rp = run(P, fP, () => { const r = structuredClone(host.handle({ t: "step", dt, viewer: null })!); P.applyStep(r.events, r.poses); P.applyExtra(r); });
    expect(ra.done.length).toBeGreaterThan(0);
    expect(ra.done.some((d) => d.destroyed > 0)).toBe(true);
    expect(rp.done).toEqual(ra.done);
    expect(rp.bodies.length).toBe(ra.bodies.length);
    const sa = [...ra.bodies].sort((a, b) => a.id - b.id), sp = [...rp.bodies].sort((a, b) => a.id - b.id);
    for (let i = 0; i < sa.length; i++) { expect(sp[i]!.m).toBe(sa[i]!.m); expect(sp[i]!.p).toEqual(sa[i]!.p); }
    // Fala coś przesunęła: kawałek z wybuchu odleciał od miejsca dodania.
    expect(Math.max(...ra.bodies.map((b) => Math.hypot(b.p[0]! - 2, b.p[2]! - 2)))).toBeGreaterThan(0.5);
  });
});

/** Ten sam scenariusz wprost (A) i przez gospodarza (P, lalka): `run` dostaje system, jego pole i funkcję kroku. */
function pair<T>(makeField: () => DensityField, run: (sys: FragmentSystem, f: DensityField, step: () => void) => T, dt = 1 / 60): { a: T; p: T } {
  const fA = makeField();
  const A = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fA, () => {});
  A.materials = mats;
  const a = run(A, fA, () => A.update(dt));
  const fP = makeField();
  const host = new PhysicsHost(mats);
  host.handle(structuredClone({ t: "init", field: snapshotField(fP), stepHz: A.stepHz, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
  const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fP, () => {});
  P.materials = mats;
  P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
  const p = run(P, fP, () => { P.update(dt); const r = structuredClone(host.handle({ t: "step", dt, viewer: null })!); P.applyStep(r.events, r.poses); P.applyExtra(r); });
  return { a, p };
}
const posesOf = (sys: FragmentSystem) => sys.poses().map((x) => [...x.pos.toArray(), ...x.q.toArray()]);

describe("fizyka brył w workerze: zawiasy, liny, belki", () => {
  it("ciało na łańcuchu: wahanie po pchnięciu, zerwane ogniwo i upadek jak wprost (co do bitu); stan łańcucha dochodzi do lalki", () => {
    const field = () => {
      const f = ground();
      f.fillBox(n(1.7), n(2.0), n(1.7), n(2.3), n(2.2), n(2.3), "concrete"); // wysięgnik z zaczepem od spodu
      return f;
    };
    const r = pair(field, (sys, f, step) => {
      const a = { x: 2, y: 2.0, z: 2 };
      sys.addTethered(brick("wood", 0.2, 0.2, 0.05, 2, 1.2, 2), { anchor: a, length: 0.8, attach: { x: 0, y: 0.1, z: 0 }, probe: { kind: "point", at: a } });
      for (let k = 0; k < 20; k++) step();
      sys.kick(sys.debugInfo()[0]!.id, new THREE.Vector3(2, 1.1, 2), new THREE.Vector3(1, 0, 0), 0.6);
      for (let k = 0; k < 60; k++) step();
      const kinds = [sys.debugInfo()[0]!.kind];
      // Pocisk przebija ogniwo w połowie łańcucha: ciało spada.
      const hit = sys.chainRaycast({ x: 1.5, y: 1.6, z: 2 }, { x: 1, y: 0, z: 0 }, 2) ?? sys.chainRaycast({ x: 2, y: 1.6, z: 1.5 }, { x: 0, y: 0, z: 1 }, 2);
      const seg = hit?.chainSeg;
      const broke = hit ? sys.hitChain({ kind: "impact", hit, dir: { x: 1, y: 0, z: 0 }, result: { outcome: "penetrate", energyDeposited: 50, velAfter: 600 } } as never, 0.004) : false;
      for (let k = 0; k < 90; k++) step();
      kinds.push(sys.debugInfo()[0]!.kind);
      return { poses: posesOf(sys), kinds, seg, broke, y: sys.poses()[0]!.pos.y };
    });
    expect(r.a.kinds).toEqual(["tethered", "free"]);
    expect(r.p.kinds).toEqual(r.a.kinds);
    expect(r.a.broke).toBe(true);
    expect(r.p.seg).toBe(r.a.seg);
    expect(r.a.y).toBeLessThan(0.75); // spadło na ziemię
    expect(r.p.poses).toEqual(r.a.poses);
  });

  it("zawias stalowy: zgięcie i zerwanie przy ok. 4 M_p jak wprost (co do bitu), pęknięcie wraca zdarzeniem", () => {
    const steelField = (kg: number, len: number) => () => {
      const nn = (m: number) => Math.round(m / CELL / 2) * 2;
      const f = new DensityField(nn(len + 1.4), nn(6.0), nn(0.8), CELL);
      f.fillBox(1, 1, 1, f.nx - 1, 8, f.nz - 1, "soil");
      const y0 = 8, z0 = nn(0.3), root = nn(0.3);
      f.fillBox(2, y0, 2, root, y0 + nn(4.0), f.nz - 2, "concrete");
      const yA = y0 + nn(3.2), x1 = root + nn(len);
      f.fillBox(root - 4, yA, z0, x1, yA + nn(0.05), z0 + nn(0.1), "steel");
      const side = nn(0.4), hh = Math.max(2, Math.round(kg / 7850 / (0.4 * 0.3) / CELL / 2) * 2);
      f.fillBox(x1 - side, yA + nn(0.05), z0 - nn(0.1), x1, yA + nn(0.05) + hh, z0 + nn(0.2), "steel");
      (f as DensityField & { box?: unknown }).box = { i0: x1 - 3, j0: yA + nn(0.05) + hh - 2, k0: z0 - 2, i1: x1 - 1, j1: yA + nn(0.05) + hh, k1: z0 + 2 };
      return f;
    };
    for (const [kg, len] of [[900, 2.0], [2200, 3.0]] as const) {
      const r = pair(steelField(kg, len), (sys, f, step) => {
        const box = (f as DensityField & { box: Parameters<typeof detachOverloaded>[1] }).box;
        const root = detachOverloaded(f, box, mats).find((x) => x.kind === "fragment" && x.neck && x.neck.load!.mode === "tension");
        if (!root || root.kind !== "fragment" || !root.neck) throw new Error("oczekiwano zawiasu");
        // Wycięcie kawałka z pola: w grze idzie do lustra przez `onFieldMark` (każde `markBounds`), tu wprost.
        sys.link?.send({ t: "field", region: regionOf(f, { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 }) });
        const j = mats.get(materialIdFromIndex(root.neck.materialIdx))!.joint!;
        let breaks = 0;
        sys.onJointBreak = () => { breaks++; };
        const c = root.neck.center;
        sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: 230e6, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, probe: { kind: "around", at: { x: c.x, y: c.y, z: c.z }, r: 3, min: 3 } });
        const kinds: string[] = [];
        for (let k = 0; k < 480; k++) { step(); if (k % 120 === 0) kinds.push(sys.debugInfo()[0]?.kind ?? "-"); }
        kinds.push(sys.debugInfo()[0]?.kind ?? "-");
        return { poses: posesOf(sys), kinds, breaks };
      });
      expect(r.p.kinds).toEqual(r.a.kinds);
      expect(r.p.breaks).toBe(r.a.breaks);
      expect(r.p.poses).toEqual(r.a.poses);
      if (kg === 900) expect(r.a.kinds.at(-1)).toBe("hinged"); // zgięty, trzyma
      else expect(r.a.kinds.at(-1)).toBe("free"); // zerwany
    }
  });

  it("nacisk na belkę: suma impulsów styków w obszarze belki z workera równa sumie wprost", () => {
    const box = [1.6, 2.4, 0.3, 0.55, 1.6, 2.4];
    const r = pair(ground, (sys, _f, step) => {
      let acc = 0;
      sys.contactSink = (x, y, z, imp) => { if (x >= box[0]! && x <= box[1]! && y >= box[2]! && y <= box[3]! && z >= box[4]! && z <= box[5]!) acc += imp; };
      sys.setSinkBoxes(box);
      sys.add(brick("concrete", 0.3, 0.15, 0.3, 2, 0.7, 2));
      for (let k = 0; k < 120; k++) step();
      return acc;
    });
    // 120 klatek po 1/60 s, kostka ok. 32 kg: impuls ok. m·g·t na leżąco plus udar (≥ połowa ciężaru przez 2 s).
    expect(r.a).toBeGreaterThan(0.5 * 32 * 9.81 * 1.5);
    expect(r.p).toBeCloseTo(r.a, 6);
  });
});

describe("fizyka brył w workerze: wygładzanie ruchu lalki", () => {
  // Wynik kroku przychodzi nierówno (krok workera dłuższy niż klatka): co 1–3 klatki, z sumą czasu. Bez wygładzania rysowana bryła stoi
  // i skacze; z wygładzaniem idzie między dwiema ostatnimi pozami według czasu symulacji.
  const run = (smooth: boolean) => {
    const dt = 1 / 60;
    const f = ground();
    const host = new PhysicsHost(mats);
    host.handle(structuredClone({ t: "init", field: snapshotField(f), stepHz: 120, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
    const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    P.materials = mats;
    P.smoothing = smooth;
    P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
    P.add(brick("brick", 0.2, 0.1, 0.1, 2, 2.6, 2));
    const gaps = [1, 3, 1, 2, 1, 1, 3, 2];
    const ys: number[] = [];
    let pending = 0, wait = 0, gi = 0;
    for (let k = 0; k < 240; k++) {
      P.update(dt);
      pending += dt;
      if (--wait <= 0) {
        const r = structuredClone(host.handle({ t: "step", dt: pending, viewer: null })!);
        pending = 0;
        wait = gaps[gi++ % gaps.length]!;
        P.applyStep(r.events, r.poses, r.clock);
        P.applyExtra(r);
      }
      P.smoothStep(dt);
      ys.push(P.poses()[0]!.pos.y);
    }
    // Szarpanie w locie (pierwsze 0,9 s: swobodny spadek z 2,6 m trwa ok. 0,8 s do ziemi na 0,45 m): suma |Δ²y| na klatkę.
    let rough = 0;
    for (let k = 12; k < 50; k++) rough += Math.abs(ys[k + 1]! - 2 * ys[k]! + ys[k - 1]!);
    const hostY = host.sys!.poses()[0]!.pos.y;
    return { rough, endY: ys.at(-1)!, hostY };
  };

  it("w locie rysowana bryła szarpie kilka razy mniej niż bez wygładzania, a po osiadnięciu stoi dokładnie w pozie z workera", () => {
    const raw = run(false), sm = run(true);
    expect(raw.rough).toBeGreaterThan(0.05);
    expect(sm.rough).toBeLessThan(raw.rough / 3);
    expect(sm.endY).toBe(sm.hostY);
    expect(raw.endY).toBe(raw.hostY);
  });
  it("wiele wersji jednego ciała w wyniku kroku: lalka stosuje tylko ostatnią i ma tę samą bryłę co worker", () => {
    const fP = ground(), host = new PhysicsHost(mats);
    host.handle(structuredClone({ t: "init", field: snapshotField(fP), stepHz: 120, substeps: 1, stepBudgetMs: Infinity } as PhysCmd));
    const P = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => fP, () => {});
    P.materials = mats;
    P.link = { send: (cmd) => { host.handle(structuredClone(cmd)); } };
    const step = () => { const r = structuredClone(host.handle({ t: "step", dt: 1 / 60, viewer: null })!); P.applyStep(r.events, r.poses); P.applyExtra(r); return r; };
    P.add(brick("wood", 0.8, 0.2, 0.2, 2, 0.6, 2));
    step();
    type B = { id: number; frag: { field: DensityField; mass: number; samples: Float32Array; comLocal: object } };
    const b = (P as unknown as { bodies: B[] }).bodies[0]!, f = b.frag.field, m0 = b.frag.mass;
    for (let n = 0; n < 6; n++) { f.carveSphere((0.2 + n * 0.1) * 1, 0.25, 0.15, 0.04); P.split(b.id, mats); } // seria trafień między krokami
    const r = step();
    expect(r.events.filter((e) => e.t === "reshaped").length).toBeGreaterThan(3);
    expect(P.lastApplyTiming.reshaped!.n).toBe(1);
    const h = (host as unknown as { sys: { bodies: B[] } }).sys.bodies.find((x) => x.id === b.id)!;
    expect(b.frag.mass).toBeLessThan(m0);
    expect(b.frag.mass).toBe(h.frag.mass);
    expect(b.frag.comLocal).toEqual(h.frag.comLocal);
    expect(b.frag.field.dens).toEqual(h.frag.field.dens);
    expect(b.frag.samples).toEqual(h.frag.samples);
  });
});
