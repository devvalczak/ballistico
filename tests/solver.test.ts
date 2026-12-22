import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField, type Fragment } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

// Wspólny solver kontaktów (plan 2, punkt 2, 2026-12-22): kontakty wszystkich ciał w jednej pętli iteracji, impulsy pamiętane między krokami.
const mats = materialMap();
const G = 9.81;
const GROUND = 9.5 * CELL;
type BV = { id: number; v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3; asleep: boolean; frag: Fragment };
const bodies = (s: FragmentSystem) => (s as unknown as { bodies: BV[] }).bodies;

function block(w: number, h: number, d: number, material: string, x: number, bottom: number, z: number): Fragment {
  const nx = Math.round(w / CELL), ny = Math.round(h / CELL), nz = Math.round(d / CELL);
  const mini = new DensityField(nx + 2, ny + 2, nz + 2, CELL);
  mini.fillBox(1, 1, 1, nx + 1, ny + 1, nz + 1, material);
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x, y: bottom - CELL * 0.5, z };
  return fr;
}
function world(withMaterials = true) {
  const f = new DensityField(200, 140, 200, CELL);
  f.fillBox(1, 1, 1, 199, 10, 199, "concrete");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = withMaterials ? mats : null;
  return sys;
}
const run = (s: FragmentSystem, sec: number, each?: () => void) => { for (let t = 0; t < sec; t += 1 / 240) { each?.(); s.update(1 / 240); } };

describe("wspólny solver kontaktów", () => {
  it("cegła na cegle pchana stałą siłą poniżej μ·m·g nie ślizga się; powyżej ślizga się", () => {
    const s = world();
    s.add(block(0.25, 0.075, 0.125, "brick", 2, GROUND, 1.5));
    s.add(block(0.25, 0.075, 0.125, "brick", 2, GROUND + 0.0751, 1.5));
    run(s, 1.5);
    const bs = bodies(s);
    const top = bs.reduce((a, b) => (b.pos.y > a.pos.y ? b : a)), bot = bs.find((b) => b !== top)!;
    const slip = (acc: number) => {
      const r0 = top.pos.x - bot.pos.x;
      run(s, 1, () => { top.asleep = false; top.v.x += acc * G / 240; });
      return Math.abs(top.pos.x - bot.pos.x - r0);
    };
    expect(slip(0.4)).toBeLessThan(0.002); // μ cegła–cegła 0,65
    expect(slip(0.9)).toBeGreaterThan(0.1);
  });

  // Pomiar 2026-12-22: wierzch przesuwa się o 10,7 mm (pochylenie ok. 1°), stos zasypia po 1–2 s. Stary solver (każde ciało osobno, losowy obrót na starcie)
  // przewracał ten stos w ciągu 2 s. Prawdziwy stos nie dryfuje wcale: zostaje 1° pochylenia z nieznanego źródła (TASKS W2).
  it("stos 10 cegieł stoi: zasypia w ciągu 3 s, żadna nie przesuwa się o więcej niż 2 cm", () => {
    const s = world();
    for (let i = 0; i < 10; i++) s.add(block(0.25, 0.075, 0.125, "brick", 2, GROUND + i * 0.0751, 1.5));
    const p0 = bodies(s).map((b) => b.pos.clone());
    run(s, 3);
    expect(bodies(s).every((b) => b.asleep)).toBe(true);
    for (const [i, b] of bodies(s).entries()) expect(b.pos.distanceTo(p0[i]!)).toBeLessThan(0.02);
  });

  it("płyta 1,9 t pchnięta po betonie zatrzymuje się po drodze v²/(2μg) ±35%", () => {
    const s = world();
    s.add(block(1.0, 0.8, 1.0, "concrete", 2, GROUND, 2));
    run(s, 1);
    const b = bodies(s)[0]!;
    const x0 = b.pos.x, v0 = 2;
    b.asleep = false;
    b.v.set(v0, 0, 0);
    run(s, 3);
    const mu = mats.get("concrete")!.friction!; // beton po betonie: √(μ·μ) = μ
    const theory = (v0 * v0) / (2 * mu * G);
    expect(Math.abs(b.pos.x - x0 - theory) / theory).toBeLessThan(0.35);
  });

  it("uśpiona cegła pod spadającą płytą budzi się i nie zostaje wewnątrz płyty", () => {
    const s = world(false); // bez materiałów: sam solver, bez niszczenia przy udarze
    s.add(block(0.25, 0.075, 0.125, "brick", 2, GROUND, 2));
    run(s, 1.5);
    expect(bodies(s)[0]!.asleep).toBe(true);
    s.add(block(1.0, 0.4, 1.0, "concrete", 2, GROUND + 0.3, 2));
    run(s, 3);
    const brick = bodies(s).find((b) => b.frag.mass < 10)!, slab = bodies(s).find((b) => b.frag.mass > 100)!;
    // Środek cegły nie może leżeć w bryle płyty: albo cegła jest pod płytą (płyta na niej), albo wypchnięta w bok.
    const lp = brick.pos.clone().sub(slab.pos);
    const inside = Math.abs(lp.x) < 0.45 && Math.abs(lp.z) < 0.45 && Math.abs(lp.y) < 0.15;
    expect(inside).toBe(false);
  });
});

describe("udar ciężkiego ciała na podparte lekkie (plan 2, punkt 3)", () => {
  it("płyta 1,9 t spada 0,3 m na cegłę leżącą na betonie: energia udaru z masy płyty, nie cegły; beton płyty (30 MPa) nie kruszy się o cegłę (12 MPa)", () => {
    const s = world();
    s.add(block(0.25, 0.075, 0.125, "brick", 2.375, GROUND, 2.4375)); // pod środkiem płyty
    run(s, 1);
    s.add(block(1.0, 0.8, 1.0, "concrete", 2, GROUND + 0.4, 2));
    run(s, 0.6);
    const log = (s as unknown as { impactLog: Array<{ energy: number; closing: number }> }).impactLog;
    const first = log[0]!;
    // Energia udaru ½·m·v²·(1 − e²) z masą płyty (cegła podparta betonem ma w kierunku uderzenia masę podłoża); z masą zredukowaną cegły było ok. 12 J.
    const full = 0.5 * 1920 * first.closing ** 2 * (1 - 0.12 ** 2);
    expect(first.energy).toBeGreaterThan(0.8 * full);
    const slab = bodies(s).reduce((a, b) => (b.frag.mass > a.frag.mass ? b : a));
    expect(slab.frag.mass).toBeGreaterThan(0.97 * 1920);
  });
});

describe("ciężkie ciało na lekkich (W5: sprzężenie jednostronne)", () => {
  it("ściana 2,25 t leżąca na czterech cegłach zasypia w 1 s, nie drży i nie wyciska cegieł", () => {
    const s = world(false);
    for (const [x, z] of [[2.2, 2.2], [3.6, 2.2], [2.2, 4.1], [3.6, 4.1]]) s.add(block(0.25, 0.075, 0.125, "brick", x!, GROUND, z!));
    run(s, 0.5);
    const p0 = bodies(s).map((b) => b.pos.clone());
    s.add(block(2.0, 0.25, 2.5, "brick", 2.0, GROUND + 0.0771, 2.0));
    run(s, 1.5);
    const all = bodies(s);
    expect(all.every((b) => b.asleep)).toBe(true);
    for (let i = 0; i < 4; i++) expect(all[i]!.pos.distanceTo(p0[i]!)).toBeLessThan(0.005);
  });
});

describe("siatka ciała w workerach (B7/B8)", () => {
  it("ciało rusza od razu (pęd przy dodaniu), a `whenMeshed` czeka na siatkę z workera", async () => {
    const s = world(false);
    let release: (() => void) | null = null;
    const gate = new Promise<void>((r) => { release = r; });
    let calls = 0;
    s.meshRemote = async (f, cx, cy, cz) => { calls++; await gate; const { meshChunk } = await import("../src/world/surfaceNets"); return meshChunk(f, cx, cy, cz); };
    s.add(block(0.25, 0.075, 0.125, "brick", 2, GROUND + 1, 2), new THREE.Vector3(3, 0, 0));
    const b = bodies(s)[0]! as BV & { group: THREE.Group };
    let meshed = false;
    s.whenMeshed(b.id, () => { meshed = true; });
    const x0 = b.pos.x;
    run(s, 0.1);
    expect(calls).toBeGreaterThan(0);
    expect(b.pos.x - x0).toBeGreaterThan(0.25); // 3 m/s przez 0,1 s, bez czekania na siatkę
    expect(meshed).toBe(false);
    expect(b.group.children.length).toBe(0);
    release!();
    await new Promise((r) => setTimeout(r, 20));
    expect(meshed).toBe(true);
    expect(b.group.children.length).toBeGreaterThan(0);
  });
});

// Lewitacja przez dach (zgłoszenie 2026-12-22): kawałek ściany, którego wierzch tkwi w stropie, był wypychany w górę przez cały strop,
// bo próbki głęboko we wnętrzu (bez gradientu pola) dostawały stałą normalną „w górę”. Teraz normalna wskazuje ku środkowi masy ciała.
describe("korekta wnikania w teren", () => {
  const slabCase = (overCells: number) => {
    const f = new DensityField(120, 140, 120, CELL);
    f.fillBox(1, 1, 1, 119, 10, 119, "concrete");
    const top = 10 + Math.round(1 / CELL);
    f.fillBox(30, top, 30, 90, top + 6, 90, "wood"); // strop 15 cm na wysokości 1 m
    const ny = Math.round(1 / CELL) + Math.max(0, overCells);
    const mini = new DensityField(10, ny + 2, 32, CELL);
    mini.fillBox(1, 1, 1, 9, ny + 1, 31, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 60 * CELL, y: 10 * CELL - CELL * 0.5 + Math.min(0, overCells) * CELL, z: 60 * CELL };
    const s = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    s.materials = mats;
    s.add(fr);
    const b = bodies(s)[0]!;
    const y0 = b.pos.y;
    run(s, 3);
    return b.pos.y - y0;
  };
  it("kawałek wbity wierzchem w strop nie przechodzi przez strop w górę", () => {
    for (const over of [1, 2, 4]) expect(slabCase(over)).toBeLessThan(0.005);
  });
  it("kawałek wbity dołem w grunt (7,5 cm) wychodzi w górę", () => {
    expect(slabCase(-3)).toBeGreaterThan(0.05);
  });
});
