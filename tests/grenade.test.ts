import { describe, expect, it } from "vitest";
import { GRENADE_CFG, Grenade, airOverpressurePa, blastLethality, createBullet, createRng, fragmentAmmo, fragmentHitJ, getWarhead, materialMap, simulateShot, plateImpactEnergyJ, strikePane, surfaceFor, throwVelocity, type GrenadeEnv } from "../src/core";
import { grenadeCollide } from "../src/world/grenadeworld";
import { DensityField } from "../src/world/field";

const C = GRENADE_CFG, r = C.radiusM, zero = { x: 0, y: 0, z: 0 };
const floor = (s = surfaceFor("crumble")): GrenadeEnv => ({ collide: (_x, y, _z, q) => (y < q ? { nx: 0, ny: 1, nz: 0, depth: q - y } : null), surface: () => s });

describe("granat ręczny", () => {
  it("rzut pod 45° z 1,8 m leci ok. 35 m (FM 3-23.30: przeciętny żołnierz)", () => {
    const g = new Grenade(C, { x: 0, y: 1.8, z: 0 }, throwVelocity({ x: 1, y: 0, z: 0 }, C.maxThrowMs, 45, zero), zero, 9);
    while (!g.contact) g.step(1 / 60, floor());
    expect(g.p.x).toBeGreaterThan(33.5); expect(g.p.x).toBeLessThan(36.5);
  });
  it("zwykły rzut na wprost: upadek po 7–11 m, potem najwyżej drugie tyle toczenia", () => {
    const g = new Grenade(C, { x: 0, y: 1.65, z: 0 }, throwVelocity({ x: 1, y: 0, z: 0 }, C.throwMs, C.liftDeg, zero), zero, 9);
    let land = 0;
    for (let i = 0; i < 5.5 * 60; i++) { g.step(1 / 60, floor()); if (!land && g.contact) land = g.p.x; }
    expect(land).toBeGreaterThan(7); expect(land).toBeLessThan(11);
    expect(g.p.x).toBeLessThan(2 * land); expect(Math.hypot(g.v.x, g.v.y, g.v.z)).toBeLessThan(0.1);
  });
  it("odbicie pionowe: wysokość e²·h", () => {
    const s = { restitution: 0.5, friction: 0.5, rolling: 0 }, g = new Grenade({ ...C, dragCoefficient: 0 }, { x: 0, y: 1 + r, z: 0 }, zero, zero, 9);
    let hit = false, top = 0;
    for (let i = 0; i < 1200 && !(hit && g.v.y < 0 && top > 0.05); i++) { g.step(1 / 1000, floor(s)); if (g.contact) hit = true; if (hit) top = Math.max(top, g.p.y - r); }
    expect(top).toBeCloseTo(0.25, 1);
  });
  it("kula puszczona poślizgiem toczy się z 5/7 prędkości początkowej", () => {
    const g = new Grenade({ ...C, dragCoefficient: 0 }, { x: 0, y: r, z: 0 }, { x: 5, y: 0, z: 0 }, zero, 9);
    for (let i = 0; i < 60; i++) g.step(1 / 60, floor({ restitution: 0, friction: 0.5, rolling: 0 }));
    expect(g.v.x).toBeCloseTo((5 * 5) / 7, 1);
    expect(g.w.z).toBeCloseTo(-g.v.x / r, 0);
  });
  it("na piasku zatrzymuje się wcześniej niż na betonie, zasypia i wybucha po czasie zapalnika", () => {
    const run = (f: string) => {
      const g = new Grenade(C, { x: 0, y: 1, z: 0 }, { x: 8, y: 0, z: 0 }, zero, 5);
      let t = 0; while (!g.step(1 / 60, floor(surfaceFor(f)))) t += 1 / 60;
      return { x: g.p.x, t, asleep: g.asleep };
    };
    const sand = run("powder"), concrete = run("crumble");
    expect(sand.x).toBeLessThan(concrete.x);
    expect(sand.asleep).toBe(true);
    expect(sand.t).toBeCloseTo(5, 1);
  });
  it("pole gęstości: odbija się od ściany, nie przechodzi, leży na podłodze", () => {
    const f = new DensityField(80, 60, 40, 0.025);
    f.fillBox(0, 0, 0, 80, 8, 40, "concrete");
    f.fillBox(60, 0, 0, 62, 60, 40, "concrete");
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
      const g = new Grenade(C, { x: 0.3, y: 0.8, z: 0.5 }, { x: 17, y: 1, z: 0.4 }, { x: 0, y: 0, z: -10 }, 1);
      let min = Infinity, wall = false;
      while (!g.step(dt, { collide: grenadeCollide(f), surface: () => surfaceFor("crumble") })) { min = Math.min(min, g.p.y); if (g.contact && g.contact.x < -0.9) wall = true; expect(g.p.x).toBeLessThan(1.5); if (g.p.x < 0.1) break; }
      expect(wall).toBe(true);
      expect(min).toBeGreaterThan(0.2 + r - 0.012);
    }
  });
  it("przebita szyba: granat leci dalej z prędkością po przebiciu", () => {
    const wall: GrenadeEnv = { ...floor(), collide: (x, _y, _z, q) => (Math.abs(x - 1) < q ? { nx: -1, ny: 0, nz: 0, depth: 0.001 } : null), onHit: () => ({ pos: { x: 1.1, y: 2, z: 0 }, vel: { x: 6, y: 0, z: 0 } }) };
    const g = new Grenade(C, { x: 0, y: 2, z: 0 }, { x: 15, y: 0, z: 0 }, zero, 5);
    g.step(0.1, wall);
    expect(g.p.x).toBeGreaterThan(1.1); expect(g.v.x).toBeCloseTo(6, 0);
  });
  it("szyba: tafla 4 mm pęka przy rzucie, klejona trzyma na folii, hartowana wytrzymuje więcej, beton bez zmian", () => {
    const M = materialMap(), hit = { thickness: 0.004, normal: { x: -1, y: 0, z: 0 }, point: zero, distance: 0, materialId: "glass" } as never;
    const at = (id: string, v: number) => strikePane(C.massKg, r, { x: v, y: 0, z: 0 }, v, hit, M.get(id)!);
    expect(at("glass", 15)!.passes).toBe(true);
    expect(at("glass", 15)!.result.velAfter.x).toBeGreaterThan(8); expect(at("glass", 15)!.result.velAfter.x).toBeLessThan(15);
    expect(at("glass", 0.5)).toBeNull();
    expect(at("laminated_glass", 15)!.passes).toBe(false);
    expect(at("concrete", 15)).toBeNull();
    expect(plateImpactEnergyJ(0.004, 0.3, 120e6, 70e9) / plateImpactEnergyJ(0.004, 0.3, 40e6, 70e9)).toBeCloseTo(9, 5);
  });
  it("głowica M67: bilans masy i energii; odłamek 15 m dalej wciąż groźny (≥ 79 J), 5 m od wybuchu fala nie zabija", () => {
    const w = getWarhead(C.warhead), a = fragmentAmmo(w)!, n = w.fragments!.count, filler = 6.5 * 0.02835;
    expect(n * a.massKg).toBeLessThan(C.massKg - filler);
    // Gurney, kula: V = √2E·(M/C + 3/5)^−½, kruchy korpus ok. 80% (docs/SOURCES.md)
    const v = 2700 * (n * a.massKg / filler + 0.6) ** -0.5 * 0.8;
    expect(Math.abs(a.muzzleVelocityMs / v - 1)).toBeLessThan(0.05);
    expect(w.blastEnergyJ + n * 0.5 * a.massKg * a.muzzleVelocityMs ** 2).toBeLessThan(filler * 5.4e6);
    const far = simulateShot({ raycast: () => null }, a, createBullet(a, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, a.muzzleVelocityMs), { rng: createRng(1), materials: materialMap(), maxTime: 0.05 });
    expect(fragmentHitJ(far.path, far.events, a, a.muzzleVelocityMs, 15, 0, 0, 1.8, 0.2)).toBeGreaterThan(C.hazardJ);
    expect(fragmentHitJ(far.path, far.events, a, a.muzzleVelocityMs, 15, 1, 0, 1.8, 0.2)).toBe(0);
    expect(blastLethality(airOverpressurePa(w.blastEnergyJ, 5))).toBe(0);
    expect(blastLethality(airOverpressurePa(w.blastEnergyJ, 0.7))).toBe(1);
  });
});

describe("rzut w kadrze", () => {
  it("krótkie naciśnięcie i przytrzymanie: jedna zawleczka, jeden wyrzut, granat w dłoni do wyrzutu, ręka wraca", async () => {
    const { ThrowAnim, THROW_MIN_S } = await import("../src/render/throwanim");
    for (const holdS of [0.02, 1.5]) for (const dt of [1 / 144, 1 / 30]) {
      const a = new ThrowAnim(), log: string[] = [];
      let t = 0, at = 0;
      a.onPin = () => log.push("pin"); a.onRelease = () => { log.push("rzut"); at = t; };
      expect(a.begin()).toBe(true); expect(a.begin()).toBe(false);
      let released = false;
      while (a.active && t < 5) {
        if (!released && t >= holdS) { a.release(false); released = true; }
        const f = a.frame()!;
        expect(f.held && log.includes("rzut")).toBe(false);
        t += dt; a.update(dt);
      }
      expect(log).toEqual(["pin", "rzut"]);
      expect(at).toBeGreaterThan(Math.max(THROW_MIN_S, holdS + 0.2) - 0.05); expect(at).toBeLessThan(Math.max(THROW_MIN_S, holdS + 0.23) + 0.1);
    }
  });
  it("wybuch w dłoni: nie ma drugiego wyrzutu", async () => {
    const { ThrowAnim } = await import("../src/render/throwanim");
    const a = new ThrowAnim(); let n = 0; a.onRelease = () => n++;
    a.begin(); for (let i = 0; i < 40; i++) a.update(1 / 60);
    a.drop(); a.release(false); for (let i = 0; i < 60; i++) a.update(1 / 60);
    expect(n).toBe(0); expect(a.active).toBe(false);
  });
});

describe("podgląd toru", () => {
  it("pokrywa się z prawdziwym rzutem i nie zmienia świata", async () => {
    const { GrenadeSystem } = await import("../src/render/grenades");
    const THREE = await import("three");
    let damage = 0;
    const sys = new GrenadeSystem({
      scene: new THREE.Scene(), collide: floor().collide, surface: () => ({ s: surfaceFor("crumble") }), actor: () => null, rng: () => 0.5,
      strike: (_g, _at, _n, _vn, dry) => { if (!dry) damage++; return null; }, bounced: () => {}, explode: () => {},
    });
    for (const low of [false, true]) {
      const from = { x: 0, y: 1.6, z: 0 }, dir = { x: 0.6, y: 0.2, z: -0.77 }, own = { x: 1, y: 0, z: 0 };
      damage = 0;
      const path = sys.predict(from, dir, own, low);
      expect(damage).toBe(0); expect(sys.live.length).toBe(0); expect(path.land).not.toBeNull();
      const g = sys.throw(from, dir, own, low);
      let land: number | null = null;
      for (let i = 0; i < 200 && !g.asleep; i++) { sys.update(1 / 60, () => from); if (land === null && g.contact) land = g.p.x; }
      expect(damage).toBeGreaterThan(0);
      expect(path.land!.p.x).toBeCloseTo(land!, 2);
      expect(Math.hypot(path.end!.x - g.p.x, path.end!.z - g.p.z)).toBeLessThan(0.05);
      sys.clear();
    }
  });
});
