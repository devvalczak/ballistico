import { describe, expect, it } from "vitest";
import { WALK_CFG, Walker, type Feet } from "../src/core/walker";
import { DensityField } from "../src/world/field";
import { fieldWalk } from "../src/world/walkworld";

const C = 0.025, n = (m: number) => Math.round(m / C), dt = 1 / 60;
/** Posadzka 0,2 m, mur 5 cm przy x = 4 m z drzwiami, schodek 0,3 m i podest 1 m przy x = 6 m, strop na 2,6–2,8 m nad x < 2 m. */
function world(): DensityField {
  const f = new DensityField(n(8), n(5), n(4), C);
  f.fillBox(0, 0, 0, f.nx, n(0.2), f.nz, "concrete");
  f.fillBox(n(4), n(0.2), 0, n(4.05), n(2.5), n(2.5), "brick");
  f.fillBox(n(6), n(0.2), 0, f.nx, n(0.5), f.nz, "concrete");
  f.fillBox(n(7), n(0.2), 0, f.nx, n(1.2), f.nz, "concrete");
  f.fillBox(0, n(2.6), 0, n(2), n(2.8), f.nz, "concrete");
  return f;
}
const run = (p: Feet, w: Walker, vx: number, vz: number, s: number, f: DensityField, jump = false, h = dt): number => {
  const ww = fieldWalk(f);
  let top = p.y;
  for (let t = 0; t < s; t += h) { w.step(p, vx, vz, jump, h, ww); top = Math.max(top, p.y); }
  return top;
};

describe("chodzenie gracza w dowolnym polu gęstości", () => {
  it("spada na podłogę, a upadek trwa jak spadek swobodny (√(2h/g))", () => {
    const f = world(), w = new Walker(), p = { x: 3, y: 2, z: 1 }, ww = fieldWalk(f);
    let t = 0;
    while (!w.grounded && t < 3) { w.step(p, 0, 0, false, dt, ww); t += dt; }
    const floor = p.y;
    expect(floor).toBeCloseTo(0.2, 1);
    expect(t).toBeGreaterThan(Math.sqrt((2 * (2 - floor)) / 9.81) - 0.03);
    expect(t).toBeLessThan(Math.sqrt((2 * (2 - floor)) / 9.81) + 0.05);
  });
  it("ściana 5 cm zatrzymuje także sprint i klatkę 0,1 s, skos ślizga się wzdłuż niej do drzwi", () => {
    const f = world();
    for (const h of [dt, 0.1]) {
      const p = { x: 3, y: 0.2, z: 1 };
      run(p, new Walker(), WALK_CFG.sprintMs, 0, 2, f, false, h);
      expect(p.x).toBeLessThan(4 - WALK_CFG.radiusM + 0.03);
      expect(p.x).toBeGreaterThan(3.3);
    }
    const p = { x: 3.5, y: 0.2, z: 1 };
    run(p, new Walker(), 2, 2, 2.2, f);
    expect(p.x).toBeGreaterThan(4.3);
  });
  it("wchodzi na schodek 0,3 m, a podest 0,7 m wymaga skoku", () => {
    const f = world(), p = { x: 5.4, y: 0.2, z: 1 }, w = new Walker();
    run(p, w, 2, 0, 2, f);
    expect(p.y).toBeCloseTo(0.5, 1);
    expect(p.x).toBeLessThan(7);
    run(p, w, 2, 0, 1.5, f, true);
    expect(p.y).toBeGreaterThan(1.1);
  });
  it("skok ma wysokość v²/2g, strop go ogranicza, a na strop można wejść z góry", () => {
    const f = world(), w = new Walker(), p = { x: 3, y: 0.2, z: 1 };
    run(p, w, 0, 0, 0.1, f);
    const y0 = p.y, top = run(p, w, 0, 0, 0.6, f, true);
    expect(top - y0).toBeCloseTo(WALK_CFG.jumpMs ** 2 / 2 / 9.81, 1);
    const q = { x: 1, y: 0.2, z: 1 }, wq = new Walker();
    run(q, wq, 0, 0, 0.1, f);
    expect(run(q, wq, 0, 0, 0.6, f, true) + WALK_CFG.eyeM).toBeLessThan(2.62);
    const r = { x: 1, y: 3.5, z: 1 };
    run(r, new Walker(), 0, 0, 1, f);
    expect(r.y).toBeCloseTo(2.8, 1);
  });
  it("zniszczona podłoga przestaje trzymać od razu", () => {
    const f = world(), w = new Walker(), p = { x: 1, y: 2.8, z: 1 };
    run(p, w, 0, 0, 0.2, f);
    expect(p.y).toBeCloseTo(2.8, 1);
    f.carveSphere(1, 2.7, 1, 0.6);
    run(p, w, 0, 0, 1.5, f);
    expect(p.y).toBeLessThan(0.3);
  });
  it("kucając mieści się pod belką 1,3 m nad posadzką i nie wstaje, dopóki jest pod nią", () => {
    const f = new DensityField(n(6), n(3), n(3), C);
    f.fillBox(0, 0, 0, f.nx, n(0.2), f.nz, "concrete");
    f.fillBox(n(2), n(1.5), 0, n(4), n(1.8), f.nz, "wood");
    const ww = fieldWalk(f), p = { x: 1, y: 0.2, z: 1.5 }, w = new Walker();
    run(p, w, 1.5, 0, 2, f);
    expect(p.x).toBeLessThan(2);
    for (let t = 0; t < 0.4; t += dt) w.stance(p, "crouch", dt, ww);
    expect(w.eye).toBe(WALK_CFG.crouchEyeM);
    run(p, w, 1.5, 0, 1, f);
    expect(p.x).toBeGreaterThan(2.4);
    for (let t = 0; t < 1; t += dt) w.stance(p, "stand", dt, ww);
    expect(w.eye).toBeLessThan(1.3);
    run(p, w, 1.5, 0, 1.5, f);
    for (let t = 0; t < 1; t += dt) w.stance(p, "stand", dt, ww);
    expect(w.eye).toBe(WALK_CFG.eyeM);
  });
  it("leżąc przeczołga się pod belką 0,6 m, ale nie pod 0,3 m, i nie wejdzie na próg 0,3 m; ściana nadal zatrzymuje", () => {
    const f = new DensityField(n(8), n(3), n(3), C), ww = fieldWalk(f);
    f.fillBox(0, 0, 0, f.nx, n(0.2), f.nz, "concrete");
    f.fillBox(n(2), n(0.8), 0, n(3), n(1.2), f.nz, "wood");
    f.fillBox(n(5), n(0.2), 0, n(5.5), n(0.5), f.nz, "concrete");
    const p = { x: 1, y: 0.2, z: 1.5 }, w = new Walker();
    for (let t = 0; t < 1; t += dt) w.stance(p, "prone", dt, ww);
    expect(w.eye).toBe(WALK_CFG.proneEyeM);
    run(p, w, 0.7, 0, 2.2, f);
    expect(p.x).toBeGreaterThan(2.3);
    for (let t = 0; t < 1; t += dt) w.stance(p, "stand", dt, ww);
    expect(w.eye).toBeLessThan(0.6);
    run(p, w, 0.7, 0, 6, f);
    expect(p.x).toBeLessThan(5); expect(p.x).toBeGreaterThan(4.4);
    expect(p.y).toBeCloseTo(0.2, 1);
  });
  it("wychylenie: swobodne w powietrzu, przy ścianie tylko do niej", () => {
    const f = world(), ww = fieldWalk(f), w = new Walker();
    expect(w.leanRoom({ x: 3, y: 0.2, z: 1 }, 0.4, 0, ww)).toBe(1);
    expect(w.leanRoom({ x: 3.65, y: 0.2, z: 1 }, 0.4, 0, ww)).toBeLessThan(0.7);
  });
});
