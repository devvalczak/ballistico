import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, simulateShot, type ShotTrace, type World } from "../src/core";
import { ProjectileSystem, type FlightHooks, type ImpactEvent } from "../src/render/projectile";

const mats = materialMap();
const ammo = AMMO.find((a) => a.caliber === "5.56x45")!;
const open: World = { raycast: () => null };

function traceFrom(world: World, z: number): ShotTrace {
  return simulateShot(world, ammo, createBullet(ammo, { x: 0, y: 1, z }, { x: 0, y: 0, z: 1 }, 900), { rng: createRng(1), materials: mats, maxTime: 0.05 });
}

/** Ściana w płaszczyźnie z = zPlane: tylko płaszczyzna, którą promień przecina (jak ciało, które się przesunęło). */
const plane = (zPlane: number, body?: number): World => ({
  raycast: (o, d, max) => {
    if (d.z <= 1e-9) return null;
    const t = (zPlane - o.z) / d.z;
    if (t < 0 || t > max) return null;
    return { point: { x: o.x + d.x * t, y: o.y + d.y * t, z: zPlane }, normal: { x: 0, y: 0, z: -1 }, materialId: "wood", distance: t, thickness: 0.05, ...(body !== undefined ? { body } : {}) };
  },
});

describe("pocisk w locie a ruchome ciała", () => {
  it("trafienie niesie numer strzelca (domyślnie gracz, 0)", () => {
    const sys = new ProjectileSystem(new THREE.Scene(), () => true), t = traceFrom(plane(3), 0), by: number[] = [];
    sys.spawn(t, ammo, 900, 900, 4);
    sys.spawn(t, ammo, 900, 900);
    for (let i = 0; i < 60; i++) sys.update(1 / 60, (_e, _a, owner) => by.push(owner));
    expect(new Set(by)).toEqual(new Set([4, 0]));
  });

  it("ciało, które wejdzie w tor po strzale, zatrzymuje pocisk (reszta toru liczona od nowa)", () => {
    const scene = new THREE.Scene();
    const sys = new ProjectileSystem(scene, () => true);
    sys.spawn(traceFrom(open, 0), ammo, 30, 900); // tor policzony bez przeszkód
    const hits: ImpactEvent[] = [];
    let retraces = 0;
    // Od 2. klatki w torze pojawia się ciało (id 7) na z = 3.
    let frame = 0;
    const hooks: FlightHooks = {
      sweep: (a, b) => (frame >= 2 && a.z < 3 && b.z >= 3 ? { distance: 3 - a.z, body: 7 } : null),
      retrace: (from, dir, speed) => { retraces++; return simulateShot(plane(3, 7), ammo, createBullet(ammo, { x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z }, speed), { rng: createRng(2), materials: mats, maxTime: 0.05 }); },
    };
    for (; frame < 400; frame++) sys.update(1 / 60, (e) => hits.push(e), hooks);
    expect(retraces).toBe(1);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.hit.body).toBe(7);
    expect(hits[0]!.hit.point.z).toBeCloseTo(3, 1);
  });

  it("zaplanowane trafienie w ciało, które odjechało, nie trafia w pustkę: tor liczony od nowa i leci dalej", () => {
    const sys = new ProjectileSystem(new THREE.Scene(), () => true);
    sys.spawn(traceFrom(plane(2, 5), 0), ammo, 30, 900); // przy strzale ciało 5 stało na z = 2
    const hits: ImpactEvent[] = [];
    let retraces = 0;
    const hooks: FlightHooks = {
      sweep: () => null, // ciało odjechało: nic nie stoi na drodze
      retrace: (from, dir, speed) => { retraces++; return simulateShot(open, ammo, createBullet(ammo, { x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z }, speed), { rng: createRng(3), materials: mats, maxTime: 0.05 }); },
    };
    for (let i = 0; i < 400; i++) sys.update(1 / 60, (e) => hits.push(e), hooks);
    expect(retraces).toBe(1);
    expect(hits.length).toBe(0); // żadnego trafienia w starym miejscu
    expect(sys.active).toBe(0);
  });

  it("bez zaczepów lot działa jak dawniej (zaplanowane trafienie jest zgłaszane)", () => {
    const sys = new ProjectileSystem(new THREE.Scene(), () => true);
    sys.spawn(traceFrom(plane(2), 0), ammo, 30, 900);
    const hits: ImpactEvent[] = [];
    for (let i = 0; i < 400; i++) sys.update(1 / 60, (e) => hits.push(e));
    expect(hits.length).toBeGreaterThan(0);
  });

  it("pocisk wbity w ruchome ciało jedzie razem z nim, a po zniknięciu ciała spada", () => {
    const scene = new THREE.Scene();
    const sys = new ProjectileSystem(scene, () => true, () => false);
    const owner = new THREE.Group();
    scene.add(owner);
    sys.bodyGroup = (id) => (id === 5 ? owner : null);
    // Ciało 5 stoi na z = 0,5; mało energii pocisku → zatrzymanie w ciele.
    const slow = createBullet(ammo, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 60);
    const trace = simulateShot(plane(0.5, 5), ammo, slow, { rng: createRng(1), materials: mats, maxTime: 0.2 });
    sys.spawn(trace, ammo, 30, 60);
    for (let i = 0; i < 400; i++) sys.update(1 / 60, () => {});
    expect(sys.embedded).toBe(1);
    const mesh = owner.children.find((c) => c.userData.embedded)!;
    expect(mesh).toBeDefined();
    const z0 = mesh.getWorldPosition(new THREE.Vector3()).z;
    owner.position.z += 2; // ciało odjeżdża: pocisk razem z nim
    owner.updateMatrixWorld(true);
    expect(mesh.getWorldPosition(new THREE.Vector3()).z).toBeCloseTo(z0 + 2, 5);
    const at = mesh.getWorldPosition(new THREE.Vector3());
    sys.release(mesh); // ciało znika
    expect(sys.embedded).toBe(0);
    expect(mesh.parent).toBe(scene);
    expect(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(at)).toBeLessThan(1e-6);
    expect(sys.fallingCount).toBe(1);
  });
});
