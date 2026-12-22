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
