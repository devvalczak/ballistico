import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createRng, materialMap } from "../src/core";
import { Balance, FOOT_BASE_M, STEP_BASE_M, actorContact, bluntLethality, standingBody, toppleMomentum } from "../src/core/bodyimpact";
import { Walker } from "../src/core/walker";
import { PIN_KG, ZOMBIE_CFG, createZombie, pinZombie, strikeZombie } from "../src/core/zombie";
import { FragmentSystem } from "../src/render/fragments";
import { BodySolids, Recoil, strikeActor, type HitSphere } from "../src/world/bodysolids";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { NavGrid, TileQueue, WalkColumns } from "../src/world/navgrid";
import { CELL } from "../src/world/scene";
import { fieldWalk } from "../src/world/walkworld";

const mats = materialMap();
/** Posadzka 25 cm (wierzch na 0,2375 m) i prostopadłościan a×b×c m ze środkiem w (x, y, z). */
function scene(size: [number, number, number], at: [number, number, number], mat = "wood") {
  const f = new DensityField(160, 120, 160, CELL);
  f.fillBox(0, 0, 0, 160, 10, 160, "concrete");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  const n = size.map((s) => Math.round(s / CELL)) as [number, number, number];
  const mini = new DensityField(n[0] + 4, n[1] + 4, n[2] + 4, CELL);
  mini.fillBox(2, 2, 2, n[0] + 2, n[1] + 2, n[2] + 2, mat);
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: at[0] - fr.comLocal.x, y: at[1] - fr.comLocal.y, z: at[2] - fr.comLocal.z };
  sys.add(fr);
  const body = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3; frag: { mass: number } }> }).bodies[0]!;
  body.v.set(0, 0, 0); body.w.set(0, 0, 0);
  const solids = new BodySolids();
  solids.set(sys.solids());
  return { f, sys, body, solids };
}
const FLOOR = 9.5 * CELL;
const spheres = (x: number, z: number): HitSphere[] => [
  { p: { x, y: FLOOR + 1.62, z }, r: 0.11, region: "head", side: 0 }, { p: { x, y: FLOOR + 1.3, z }, r: 0.17, region: "thorax", side: 0 }, { p: { x, y: FLOOR + 0.95, z }, r: 0.16, region: "abdomen", side: 0 },
];

describe("uderzenie bryły w postać: model", () => {
  it("śmiertelność uderzenia tępego przechodzi przez punkty tabeli 2 (AASTP-4, model szwajcarski)", () => {
    for (const [r, p79, p300] of [["head", 0.2, 0.999], ["thorax", 0.05, 0.7], ["abdomen", 0.001, 0.5], ["limbs", 0.0001, 0.1]] as const) {
      expect(Math.abs(bluntLethality(r, 79) - p79)).toBeLessThan(0.03 * p79 + 2e-5);
      expect(Math.abs(bluntLethality(r, 300) - p300)).toBeLessThan(0.02 * p300);
    }
    expect(bluntLethality("head", 0)).toBe(0);
  });
  it("styk plastyczny: pęd jest zachowany, a energia straty równa różnicy energii kinetycznych", () => {
    const a = { massKg: 80, comM: 1, inertia: Infinity }, c = actorContact(5, 1 / 20, a, 1);
    const vb = 5 - c.impulse / 20, va = c.impulse / 80;
    expect(vb).toBeCloseTo(va, 9);
    expect(c.energyJ).toBeCloseTo(0.5 * 20 * 25 - 0.5 * 20 * vb * vb - 0.5 * 80 * va * va, 9);
  });
  it("cios z góry nie ma ramienia: belka 14 kg z 5 m/s na głowę oddaje ponad 100 J i zwykle zabija, a ten sam cios z boku mniej", () => {
    const a = standingBody(70, 1.75), top = actorContact(5, 1 / 14, a, 1.62, 0), flank = actorContact(5, 1 / 14, a, 1.62, 1);
    expect(top.energyJ).toBeCloseTo(0.5 * 25 / (1 / 14 + 1 / 70), 6);
    expect(top.energyJ).toBeGreaterThan(1.2 * flank.energyJ);
    expect(bluntLethality("head", top.energyJ)).toBeGreaterThan(0.5);
  });
  it("przewrócenie: mały kamień nie rusza, cegła zatacza, belka przewraca; dawne uderzenia gasną", () => {
    const a = standingBody(70, 1.75);
    expect(toppleMomentum(a, STEP_BASE_M)).toBeGreaterThan(3 * toppleMomentum(a, FOOT_BASE_M));
    const hit = (m: number, v: number) => new Balance(a).hit(actorContact(v, 1 / m, a, 1.3).impulse, 1.3);
    expect(hit(0.3, 6)).toBe("stand");
    expect(hit(3.5, 10)).toBe("stagger");
    expect(hit(60, 6)).toBe("fall");
    const b = new Balance(a);
    let fell = false;
    for (let i = 0; i < 20; i++) { b.step(1); if (b.hit(15, 1.3) === "fall") fell = true; }
    expect(fell).toBe(false);
  });
  it("zombie: ciężkie uderzenie w głowę zabija, w nogę łamie (pełza), sam popęd powala; leżący pod ciężarem nie wstaje", () => {
    const mk = () => { const z = createZombie(1, 0, 0, 0, createRng(1)); z.mode = "walk"; return z; };
    const a = mk(); expect(strikeZombie(a, "head", 0, 400, 0.5, "stagger", { x: 1, z: 0 })?.kind).toBe("died"); expect(a.cause).toBe("gruz");
    const b = mk(); strikeZombie(b, "limbs", 1, 900, 0.3, "stand", { x: 1, z: 0 }); expect(b.crawl).toBe(true); expect(b.mode).toBe("down");
    const c = mk(); expect(strikeZombie(c, "thorax", 0, 30, 0.5, "fall", { x: 1, z: 0 })).toBeNull(); expect(c.mode).toBe("down");
    c.t = ZOMBIE_CFG.knockdownS; pinZombie(c, PIN_KG - 1); expect(c.t).toBe(ZOMBIE_CFG.knockdownS); pinZombie(c, 200); expect(c.t).toBeLessThan(ZOMBIE_CFG.knockdownS);
  });
});

describe("bryły jako otoczenie postaci", () => {
  it("lecąca belka uderza w postać raz: pęd postaci i belki sumuje się do początkowego, belka zwalnia", () => {
    const { sys, body, solids } = scene([0.15, 0.15, 1], [1.5, FLOOR + 1.3, 2]);
    const m = body.frag.mass, v0 = 8;
    body.v.set(v0, 0, 0);
    let J = 0, n = 0; const rc = new Recoil();
    const dt = 1 / 60;
    for (let k = 0; k < 30; k++) {
      for (const s of strikeActor(solids, spheres(2.2, 2), FLOOR, standingBody(70, 1.75), { x: 0, y: 0, z: 0 }, rc, dt, (id, at, d, j) => sys.kick(id, new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(d.x, d.y, d.z), j))) { J += s.impulse * s.dir.x; n++; expect(s.dir.x).toBeGreaterThan(0.7); }
      body.pos.addScaledVector(body.v, dt);
      solids.set(sys.solids());
    }
    expect(n).toBeGreaterThan(0);
    expect(m * body.v.x + J).toBeCloseTo(m * v0, 3);
    expect(body.v.x).toBeLessThan(0.9 * v0);
  });
  it("blok betonu 150 kg z 4 m/s oddaje w tułów prawie całą energię styku plastycznego z masą człowieka", () => {
    const { sys, body, solids } = scene([0.4, 0.4, 0.4], [1.5, FLOOR + 1.25, 2], "concrete");
    body.v.set(4, 0, 0);
    let E = 0; const log: string[] = [], rc = new Recoil();
    for (let k = 0; k < 30; k++) {
      for (const s of strikeActor(solids, spheres(2.2, 2), FLOOR, standingBody(80, 1.8), { x: 0, y: 0, z: 0 }, rc, 1 / 60, (id, at, d, j) => sys.kick(id, new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(d.x, d.y, d.z), j))) { E += s.energyJ; log.push(`${s.region} ${s.energyJ.toFixed(0)} J h ${s.heightM.toFixed(2)} n ${s.dir.x.toFixed(2)},${s.dir.y.toFixed(2)}`); }
      body.pos.addScaledVector(body.v, 1 / 60);
      solids.set(sys.solids());
    }
    const m = body.frag.mass, full = (0.5 * 16) / (1 / m + 1 / 80);
    expect(E / full, log.join(" | ")).toBeGreaterThan(0.6);
    expect(E / full).toBeLessThan(1.05);
  });
  it("szybka cegła (30 m/s, 0,5 m na klatkę) nie przelatuje przez postać", () => {
    let hits = 0;
    for (let s = 0; s < 8; s++) {
      const { sys, body, solids } = scene([0.12, 0.065, 0.1], [1 + s * 0.06, FLOOR + 1.3, 2], "brick");
      body.v.set(30, 0, 0);
      let hit = false;
      for (let k = 0; k < 8; k++) {
        if (strikeActor(solids, spheres(2.4, 2), FLOOR, standingBody(70, 1.75), { x: 0, y: 0, z: 0 }, new Recoil(), 1 / 60, () => {}).length) hit = true;
        body.pos.addScaledVector(body.v, 1 / 60);
        solids.set(sys.solids());
      }
      if (hit) hits++;
    }
    expect(hits).toBe(8);
  });
  it("gracz staje na niskiej bryle, wysoka go zatrzymuje, a po jej zniknięciu przechodzi", () => {
    const walk = (h: number, gone = false) => {
      const { f, solids } = scene([0.6, h, 1.2], [2, FLOOR + h / 2, 2], "concrete");
      if (gone) solids.set([]);
      const w = solids.walk(fieldWalk(f)), p = { x: 1, y: FLOOR, z: 2 }, wk = new Walker();
      let top = 0;
      for (let k = 0; k < 120; k++) { wk.step(p, 1.5, 0, false, 1 / 60, w); top = Math.max(top, p.y - FLOOR); }
      return { x: p.x, top };
    };
    const low = walk(0.3), high = walk(1), none = walk(1, true);
    expect(low.x).toBeGreaterThan(3); expect(low.top).toBeGreaterThan(0.25); expect(low.top).toBeLessThan(0.35);
    expect(high.x).toBeLessThan(1.55); expect(high.top).toBeLessThan(0.05);
    expect(none.x).toBeGreaterThan(3);
  });
  it("ragdoll opiera się o bryłę: kula na jej wierzchu jest wypychana w górę, a leżący pod nią zna jej masę", () => {
    const { solids, body } = scene([0.8, 0.3, 0.8], [2, FLOOR + 0.15, 2], "concrete");
    const h = solids.collide(() => null)(2, FLOOR + 0.35, 2, 0.1)!;
    expect(h.ny).toBeGreaterThan(0.95); expect(h.depth).toBeGreaterThan(0.03); expect(h.depth).toBeLessThan(0.08);
    expect(solids.pressing({ x: 2, y: FLOOR + 0.35, z: 2 }, 0.1)).toBeCloseTo(body.frag.mass, 6);
    expect(solids.pressing({ x: 3, y: FLOOR + 0.35, z: 2 }, 0.1)).toBe(0);
  });
  it("leżąca bryła zamyka zombie drogę w siatce przejezdności, a po zabraniu ją otwiera", () => {
    const { f, solids } = scene([0.3, 1.2, 4], [2, FLOOR + 0.6, 2], "concrete");
    const cols = new WalkColumns(f, 1.6);
    cols.extra = (x0, z0, x1, z1) => solids.solidIn(x0, z0, x1, z1, () => true);
    const nav = new NavGrid(cols, 0.25, 0.42), all = { i0: 0, j0: 0, k0: 0, i1: 160, j1: 0, k1: 160 };
    const reach = () => { cols.updateBounds(all); nav.rebuildBounds(all); nav.flow(3.4, 2); return nav.direction(0.6, 2) !== null; };
    expect(reach()).toBe(false);
    solids.set([]);
    expect(reach()).toBe(true);
  });
  it("pion przez pochylone bryły daje te same węzły co pytanie każdej bryły w każdym węźle, a kafle tę samą siatkę co cały obszar", () => {
    const { f, solids, body } = scene([1.2, 0.1, 1.6], [2, FLOOR + 0.5, 2]);
    const q = (body as unknown as { q: THREE.Quaternion }).q;
    for (const [ax, ay, az, t] of [[0, 0, 1, 0], [0.3, 0.5, 1, 0.7], [1, 0, 0, Math.PI / 2]] as const) {
      q.setFromAxisAngle(new THREE.Vector3(ax, ay, az).normalize(), t);
      const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
      const b = { ...solids.list[0]!, pose: { ...solids.list[0]!.pose, e: m } }, one = new BodySolids();
      one.set([b]);
      const s = one.solidIn(0, 0, 4, 4, () => true)!;
      const slow = (x: number, y: number, z: number): boolean => {
        const l = new THREE.Vector3(x, y, z).sub(b.pose.com as THREE.Vector3).applyMatrix4(new THREE.Matrix4().fromArray(m).transpose()).add(new THREE.Vector3(b.pose.comLocal.x, b.pose.comLocal.y, b.pose.comLocal.z)), k = b.box;
        return !(l.x < k[0]! || l.y < k[1]! || l.z < k[2]! || l.x > k[3]! || l.y > k[4]! || l.z > k[5]!) && b.field.sample(l.x, l.y, l.z) >= 0.5;
      };
      let n = 0, bad = 0;
      for (let i = 30; i < 130; i += 3) for (let k = 30; k < 130; k += 3) {
        const x = i * CELL, z = k * CELL, any = s.column(x, z);
        for (let j = 0; j < 90; j++) { const y = j * CELL, w = slow(x, y, z), g = any && y >= s.y0 && y <= s.y1 && s.at(y); if (w) n++; if (w !== g) bad++; }
      }
      expect(n).toBeGreaterThan(200);
      expect(bad).toBe(0);
    }
    const make = () => { const c = new WalkColumns(f, 1.6), nav = new NavGrid(c, 0.25, 0.42); c.extra = (a, b, d, e) => solids.solidIn(a, b, d, e, () => true); return { c, nav }; };
    const all = { i0: 20, j0: 0, k0: 25, i1: 140, j1: 0, k1: 133 }, A = make(), B = make();
    A.c.updateBounds(all); A.nav.rebuildBounds(all);
    // Kolejka: obszar podany kawałkami w odwrotnej kolejności i dwa razy; każdy kafel liczony raz.
    const queue = new TileQueue(f.nx, f.nz);
    for (let i = 120; i >= 20; i -= 20) queue.add({ ...all, i0: i, i1: Math.min(140, i + 25) });
    const n = queue.size;
    queue.add(all);
    expect(queue.size).toBe(n);
    let steps = 0;
    while (queue.step(B.c, B.nav)) steps++;
    expect(steps).toBe(n);
    expect(B.nav.floor).toEqual(A.nav.floor);
    expect(A.nav.floor).not.toEqual(new NavGrid(new WalkColumns(f, 1.6), 0.25, 0.42).floor);
  });
});
