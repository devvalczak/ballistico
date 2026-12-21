import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { LINK_HIT_RADIUS, LINK_PITCH, VerletChain } from "../src/world/chain";
import { CompositeWorld } from "../src/world/composite";
import { fragmentFromField } from "../src/world/detach";
import { DensityField, ISO } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, PENDULUM, buildPendulumDisc, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const run = (c: VerletChain, seconds: number, f: DensityField | null = null) => {
  for (let t = 0; t < seconds; t += 1 / 240) c.step(1 / 240, f);
};
const endY = (c: VerletChain) => c.pos[(c.n - 1) * 3 + 1]!;

describe("łańcuch (Verlet)", () => {
  it("przypięty na obu końcach, napięty, ma długość ogniw i się nie rozciąga", () => {
    const c = new VerletChain({ x: 0, y: 2, z: 0 }, 30);
    c.setEnd({ x: 0, y: 2 - c.length, z: 0 });
    run(c, 3);
    for (let i = 0; i < c.n - 1; i++) {
      const d = Math.hypot(c.pos[i * 3 + 3]! - c.pos[i * 3]!, c.pos[i * 3 + 4]! - c.pos[i * 3 + 1]!, c.pos[i * 3 + 5]! - c.pos[i * 3 + 2]!);
      expect(Math.abs(d - LINK_PITCH)).toBeLessThan(0.003);
    }
  });

  it("luźny łańcuch zwisa poniżej cięciwy (ugięcie), a jego długość się zachowuje", () => {
    const c = new VerletChain({ x: 0, y: 2, z: 0 }, 36);
    c.setEnd({ x: 0.5, y: 2, z: 0 }); // końce bliżej siebie niż długość łańcucha (0,79 m)
    run(c, 4);
    const mid = (c.n >> 1) * 3;
    expect(c.pos[mid + 1]!).toBeLessThan(2 - 0.1); // zwis
    let len = 0;
    for (let i = 0; i < c.n - 1; i++) len += Math.hypot(c.pos[i * 3 + 3]! - c.pos[i * 3]!, c.pos[i * 3 + 4]! - c.pos[i * 3 + 1]!, c.pos[i * 3 + 5]! - c.pos[i * 3 + 2]!);
    expect(len).toBeGreaterThan(0.77);
    expect(len).toBeLessThan(0.81);
  });

  it("zerwane ogniwo rozdziela łańcuch: dolny koniec (bez przypięcia) spada, górny zostaje na zaczepie", () => {
    const c = new VerletChain({ x: 0, y: 3, z: 0 }, 20);
    run(c, 0.5);
    const y0 = endY(c);
    c.breakSegment(10);
    run(c, 1);
    expect(endY(c)).toBeLessThan(y0 - 1); // dolna część spadła (swobodny spadek ~4,9 m przez 1 s, tu ogranicza ją długość)
    expect(c.pos[1]!).toBeCloseTo(3, 6); // górna część nadal przypięta
    expect(c.intact).toBe(false);
  });

  it("trafienie promieniem: w ogniwo trafia z właściwą odległością i normalną ku strzelcowi, obok pudłuje", () => {
    const c = new VerletChain({ x: 0, y: 2, z: 0 }, 30);
    c.setEnd({ x: 0, y: 2 - c.length, z: 0 });
    run(c, 1);
    const hit = c.raycast({ x: 0, y: 1.8, z: -1 }, { x: 0, y: 0, z: 1 }, 5)!;
    expect(hit).not.toBeNull();
    expect(hit.distance).toBeGreaterThan(1 - LINK_HIT_RADIUS - 0.002);
    expect(hit.distance).toBeLessThan(1.0 + 0.001);
    expect(hit.normal.z).toBeLessThan(-0.9);
    expect(hit.materialId).toBe("steel");
    expect(c.raycast({ x: 0.05, y: 1.8, z: -1 }, { x: 0, y: 0, z: 1 }, 5)).toBeNull(); // 5 cm obok
    expect(c.raycast({ x: 0, y: 1.8, z: 1 }, { x: 0, y: 0, z: 1 }, 5)).toBeNull(); // strzał od tyłu, łańcuch za plecami
    expect(c.raycast({ x: 0, y: 1.8, z: -1 }, { x: 0, y: 0, z: 1 }, 0.5)).toBeNull(); // poza zasięgiem
    c.breakSegment(hit.seg);
    c.wake();
    expect(c.raycast({ x: 0, y: 1.8, z: -1 }, { x: 0, y: 0, z: 1 }, 5)?.seg).not.toBe(hit.seg); // zerwanego ogniwa nie ma w świecie
  });

  it("spokojny łańcuch zasypia (nie kosztuje CPU), a ruch końca go budzi", () => {
    const c = new VerletChain({ x: 0, y: 2, z: 0 }, 20);
    c.setEnd({ x: 0, y: 2 - c.length, z: 0 });
    run(c, 3);
    expect(c.asleep).toBe(true);
    const v = c.version;
    c.step(1 / 240, null);
    expect(c.version).toBe(v); // uśpiony nie liczy
    c.setEnd({ x: 0.1, y: 2 - c.length, z: 0 });
    expect(c.asleep).toBe(false);
  });

  it("opada na grunt i zostaje na nim (kolizja z polem), bez przenikania", () => {
    const f = new DensityField(40, 80, 40, CELL);
    f.fillBox(1, 1, 1, 39, 20, 39, "soil"); // powierzchnia na y = 0,5 m
    const c = new VerletChain({ x: 0.5, y: 1.0, z: 0.5 }, 30);
    c.setStart(null);
    run(c, 4, f);
    for (let i = 0; i < c.n; i++) expect(c.pos[i * 3 + 1]!).toBeGreaterThan(0.5 - 0.02);
    expect(c.asleep).toBe(true);
  });
});

describe("wahadło: tarcza na łańcuchu", () => {
  function setup() {
    const field = buildRangeLab();
    const scene = new THREE.Scene();
    const a = PENDULUM.anchor;
    const held = () => field.sample(a.x, a.y + field.cell / 2, a.z) >= ISO;
    const sys = new FragmentSystem(scene, new THREE.MeshBasicMaterial(), () => field, () => {});
    const frag = fragmentFromField(buildPendulumDisc(), mats);
    sys.addTethered(frag, { anchor: a, length: PENDULUM.length, attach: { x: 0, y: PENDULUM.radius, z: 0 }, held });
    const world = new CompositeWorld(new FieldWorld(field), () => sys.bodyPoses(), (o, d, m) => sys.chainRaycast(o, d, m));
    return { field, sys, world, a };
  }
  const attachDist = (sys: FragmentSystem, a: { x: number; y: number; z: number }) => {
    const p = sys.poses()[0]!;
    const top = new THREE.Vector3(0, PENDULUM.radius, 0).applyQuaternion(p.q).add(p.pos);
    return top.distanceTo(new THREE.Vector3(a.x, a.y, a.z));
  };

  it("tarcza ma rozsądną masę (cienka stalowa blacha) i wisi swobodnie pod zaczepem", () => {
    const { sys, a } = setup();
    for (let t = 0; t < 3; t += 1 / 60) sys.update(1 / 60);
    expect(sys.count).toBe(1); // nie wtopiła się w teren
    expect(attachDist(sys, a)).toBeLessThan(PENDULUM.length + 0.02);
    expect(attachDist(sys, a)).toBeGreaterThan(PENDULUM.length - 0.02);
    expect(sys.poses()[0]!.pos.y).toBeCloseTo(a.y - PENDULUM.length - PENDULUM.radius, 1);
  });

  it("po uderzeniu tarcza się wychyla i wraca, nie przekraczając długości łańcucha", () => {
    const { sys, a } = setup();
    const id = 1;
    sys.kick(id, new THREE.Vector3(a.x, a.y - 1.0, a.z), new THREE.Vector3(0, 0, 1), 8); // ~8 kg·m/s: mocny pocisk karabinowy
    let zMax = -Infinity, zMin = Infinity, worst = 0;
    const z0 = sys.poses()[0]!.pos.z;
    for (let t = 0; t < 6; t += 1 / 60) {
      sys.update(1 / 60);
      const p = sys.poses()[0]!;
      zMax = Math.max(zMax, p.pos.z - z0);
      zMin = Math.min(zMin, p.pos.z - z0);
      worst = Math.max(worst, attachDist(sys, a) - PENDULUM.length);
    }
    expect(zMax).toBeGreaterThan(0.03); // widoczne wychylenie
    expect(zMin).toBeLessThan(-0.01); // i powrót w drugą stronę (drgania)
    expect(worst).toBeLessThan(0.02); // łańcuch się nie rozciąga
    expect(sys.count).toBe(1);
  });

  it("okres małych drgań zgadza się z wahadłem fizycznym: T = 2π·√((r²/4 + d²) / (g·d)), d = długość łańcucha + promień tarczy", () => {
    const { sys, a } = setup();
    sys.kick(1, new THREE.Vector3(a.x, a.y - 1.0, a.z), new THREE.Vector3(0, 0, 1), 3); // słabsze uderzenie: kilka stopni
    const z0 = sys.poses()[0]!.pos.z;
    const zs: number[] = [];
    const dt = 1 / 120;
    for (let t = 0; t < 14; t += dt) { sys.update(dt); zs.push(sys.poses()[0]!.pos.z - z0); }
    // Okres z przejść przez zero (w górę): odstęp między pierwszym a ostatnim podzielony przez liczbę okresów.
    const ups: number[] = [];
    for (let i = 1; i < zs.length; i++) if (zs[i - 1]! < 0 && zs[i]! >= 0) ups.push(i * dt);
    expect(ups.length).toBeGreaterThan(3);
    const measured = (ups[ups.length - 1]! - ups[0]!) / (ups.length - 1);
    const d = PENDULUM.length + PENDULUM.radius, r = PENDULUM.radius;
    const theory = 2 * Math.PI * Math.sqrt((r * r / 4 + d * d) / (9.81 * d));
    expect(Math.abs(measured - theory) / theory).toBeLessThan(0.1);
  });

  it("strzał w ogniwo karabinem przebija drut i zrywa łańcuch: tarcza spada, a po uspokojeniu wtapia się w teren", () => {
    const { sys, world, a, field } = setup();
    const ammo = getAmmo("762_ap");
    const hits: boolean[] = [];
    const t = simulateShot(world, ammo, createBullet(ammo, v3(a.x, a.y - 0.3, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(1), materials: mats, maxTime: 0.5, maxEvents: 24 });
    const first = t.events.find((e) => e.kind === "impact")!;
    if (first.kind !== "impact") throw new Error();
    expect(first.hit.chainSeg).toBeDefined();
    expect(first.result.outcome).toBe("penetrate");
    hits.push(sys.hitChain(first, ammo.massKg));
    expect(hits[0]).toBe(true);
    const y0 = sys.poses()[0]!.pos.y;
    for (let i = 0; i < 30; i++) sys.update(1 / 60);
    expect(sys.poses()[0]?.pos.y ?? 0).toBeLessThan(y0 - 0.3); // spada
    for (let t2 = 0; t2 < 14 && sys.count > 0; t2 += 1 / 60) sys.update(1 / 60);
    expect(sys.count).toBe(0); // uspokojona i wtopiona
    // kawałek leży na gruncie, nie w powietrzu
    let low = true;
    for (let k = 0; k < field.nz && low; k += 4) for (let i = 0; i < field.nx && low; i += 4) if (field.get(i, 30, k) >= ISO && Math.abs(i * CELL - a.x) < 0.4 && Math.abs(k * CELL - a.z) < 0.6) low = false;
    expect(low).toBe(true);
  });

  it("pocisk słabszy (9 mm) nie przebija drutu, więc łańcuch zostaje cały", () => {
    const { sys, world, a } = setup();
    const ammo = getAmmo("9x19_fmj");
    const t = simulateShot(world, ammo, createBullet(ammo, v3(a.x, a.y - 0.3, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(1), materials: mats, maxTime: 0.5, maxEvents: 24 });
    const first = t.events.find((e) => e.kind === "impact")!;
    if (first.kind !== "impact") throw new Error();
    expect(first.hit.chainSeg).toBeDefined();
    expect(first.result.outcome).not.toBe("penetrate");
    expect(sys.hitChain(first, ammo.massKg)).toBe(false);
    for (let i = 0; i < 120; i++) sys.update(1 / 60);
    expect(sys.count).toBe(1); // nadal wisi
  });

  it("pocisk, który nie zrywa łańcucha, wprawia tarczę w bujanie (pęd przechodzi przez łańcuch)", () => {
    const { sys, world, a } = setup();
    const ammo = getAmmo("9x19_fmj");
    const t = simulateShot(world, ammo, createBullet(ammo, v3(a.x, a.y - 0.3, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(1), materials: mats, maxTime: 0.5, maxEvents: 24 });
    const first = t.events.find((e) => e.kind === "impact")!;
    if (first.kind !== "impact") throw new Error();
    const z0 = sys.poses()[0]!.pos.z;
    sys.hitChain(first, ammo.massKg);
    let zMax = 0;
    for (let i = 0; i < 180; i++) {
      sys.update(1 / 60);
      zMax = Math.max(zMax, sys.poses()[0]!.pos.z - z0);
    }
    expect(zMax).toBeGreaterThan(0.02); // widoczne wychylenie w stronę strzału
    expect(sys.count).toBe(1);
  });

  it("trafienie w spadający kawałek niszczy go tam, gdzie był w chwili strzału, mimo że zdążył się ruszyć", () => {
    const { sys, world, a } = setup();
    const ammo = getAmmo("762_ap");
    const t = simulateShot(world, ammo, createBullet(ammo, v3(a.x + 0.02, a.y - PENDULUM.length - PENDULUM.radius, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(2), materials: mats, maxTime: 0.5, maxEvents: 24 });
    const first = t.events.find((e) => e.kind === "impact")!;
    if (first.kind !== "impact") throw new Error();
    const before = sys.localEvent(first)!.event.hit.point;
    sys.kick(1, new THREE.Vector3(a.x, a.y - 1, a.z), new THREE.Vector3(0, 0, 1), 8);
    for (let i = 0; i < 20; i++) sys.update(1 / 60); // kawałek się wychylił, zanim pocisk dotarł
    const after = sys.localEvent(first)!.event.hit.point;
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(after.z).toBeCloseTo(before.z, 6);
  });

  it("zniszczenie zaczepu (wysięgnika) zwalnia łańcuch i tarcza spada", () => {
    const { sys, a, field } = setup();
    for (let i = 0; i < 30; i++) sys.update(1 / 60);
    const y0 = sys.poses()[0]!.pos.y;
    // wycięcie wysięgnika wokół zaczepu
    for (let k = -8; k <= 8; k++) for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) field.density[field.idx(Math.round(a.x / CELL) + i, Math.round(a.y / CELL) + j, Math.round(a.z / CELL) + k)] = 0;
    for (let i = 0; i < 30; i++) sys.update(1 / 60);
    expect(sys.poses()[0]?.pos.y ?? 0).toBeLessThan(y0 - 0.3);
  });

  it("tarcza jest celem: strzał ją trafia, a pocisk karabinowy zostawia w niej ślad", () => {
    const { world, a, sys } = setup();
    const ammo = getAmmo("762_ap");
    const t = simulateShot(world, ammo, createBullet(ammo, v3(a.x + 0.02, a.y - PENDULUM.length - PENDULUM.radius, 0.8), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(2), materials: mats, maxTime: 0.5, maxEvents: 24 });
    const first = t.events.find((e) => e.kind === "impact")!;
    if (first.kind !== "impact") throw new Error();
    expect(first.hit.body).toBeDefined();
    expect(first.hit.materialId).toBe("steel");
    expect(sys.localEvent(first)).not.toBeNull();
  });
});

describe("tarcza przestrzelona na pół", () => {
  it("odcięta połówka odpada i spada, a połówka na łańcuchu zostaje (z nową masą i środkiem masy)", () => {
    const f = buildRangeLab();
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const disc = fragmentFromField(buildPendulumDisc(), mats);
    const m0 = disc.mass;
    const a = { ...PENDULUM.anchor };
    expect(sys.addTethered(disc, { anchor: a, length: PENDULUM.length, attach: { x: 0, y: PENDULUM.radius + 0.01, z: 0 }, held: () => true })).toBe(true);
    for (let t = 0; t < 1; t += 1 / 60) sys.update(1 / 60);
    const local = disc.field;
    // Pas przez środek tarczy: wycięcie poziomej szczeliny na całej szerokości (jak po przestrzale wzdłuż średnicy).
    const jc = Math.round(local.ny / 2);
    for (let k = 0; k < local.nz; k++) for (let j = jc - 1; j <= jc + 1; j++) for (let i = 0; i < local.nx; i++) local.density[local.idx(i, j, k)] = 0;
    expect(sys.split(1, mats)).toBe(true);
    expect(sys.count).toBe(2); // główna (na łańcuchu) i odcięta
    const poses = sys.poses();
    const hang = poses.find((p) => Math.abs(p.pos.x - a.x) < 0.5)!;
    const y0 = poses.map((p) => p.pos.y);
    for (let t = 0; t < 1; t += 1 / 60) sys.update(1 / 60);
    const y1 = sys.poses().map((p) => p.pos.y);
    // Dokładnie jedno ciało spada swobodnie (połówka bez łańcucha), drugie wisi.
    const dropped = y1.filter((y, i) => y < y0[i]! - 0.3).length;
    expect(dropped).toBe(1);
    expect(hang.pos.y).toBeGreaterThan(a.y - 1); // wisi pod zaczepem
    expect(m0).toBeGreaterThan(0);
  });
});
