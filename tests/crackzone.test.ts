import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot } from "../src/core";
import { crackZoneDamage, crackZoneRadiusM, crackZoneStrengths } from "../src/core/crackzone";
import { applyImpact } from "../src/world/damage";
import { DensityField, ISO_D } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL } from "../src/world/scene";
import { scanSections } from "../src/world/structure";

const mats = materialMap();

describe("AF2: strefa spękań wokół tunelu pocisku (rozszerzanie wnęki cylindrycznej)", () => {
  it("c = a·√(p/f_t) i d = 1 − (r/c)²: beton (168 / 3 MPa) 7,5·a, drewno w poprzek włókien (33 / 2,5 MPa) 3,6·a", () => {
    const con = crackZoneStrengths(mats.get("concrete")!);
    expect(crackZoneRadiusM(0.003, con.cavityPa, con.tensilePa)).toBeCloseTo(0.003 * Math.sqrt(56), 6);
    const wood = crackZoneStrengths(mats.get("wood")!);
    expect(crackZoneRadiusM(1, wood.cavityPa, wood.tensilePa)).toBeCloseTo(Math.sqrt(33 / 2.5), 6);
    expect(crackZoneDamage(0, 0.05)).toBe(1);
    expect(crackZoneDamage(0.025, 0.05)).toBeCloseTo(0.75, 9);
    expect(crackZoneDamage(0.06, 0.05)).toBe(0);
    // Naprężenie obwodowe Lamé w odległości c jest równe f_t (granica strefy).
    const c = crackZoneRadiusM(0.003, con.cavityPa, con.tensilePa);
    expect(con.cavityPa * (0.003 / c) ** 2).toBeCloseTo(con.tensilePa, 0);
  });

  function shotInto(mat: string) {
    const f = new DensityField(40, 40, 40, CELL);
    f.fillBox(2, 2, 10, 38, 38, 30, mat);
    const a = getAmmo("556_fmj");
    const t = simulateShot(new FieldWorld(f), a, createBullet(a, { x: 20 * CELL + 0.004, y: 20 * CELL + 0.004, z: 2 * CELL }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng: createRng(3), materials: mats, maxTime: 0.05 });
    const hit = t.events.find((e) => e.kind === "impact")!;
    if (hit.kind !== "impact") throw new Error("brak trafienia");
    applyImpact(f, hit, mats);
    return { f, hit };
  }

  it("5.56 w beton: węzły w strefie mają uszkodzenie wg wzoru, poza nią nie; drewno ma węższą strefę", () => {
    const { f, hit } = shotInto("concrete");
    const { cavityPa, tensilePa } = crackZoneStrengths(mats.get("concrete")!);
    const cz = crackZoneRadiusM(hit.result.tunnelRadius, cavityPa, tensilePa);
    expect(cz).toBeGreaterThan(0.03); // kilka centymetrów (krater i spękania po pocisku karabinowym w betonie)
    const kMid = 11; // za kraterem wejścia, w tunelu (4,9 cm)
    let inside = 0, outside = 0;
    for (let j = 10; j <= 30; j++) for (let i = 10; i <= 30; i++) {
      const q = f.idx(i, j, kMid);
      if (f.dens[q]! < ISO_D) continue;
      const r = Math.hypot(i * CELL - hit.hit.point.x, j * CELL - hit.hit.point.y);
      const d = f.getDamage(q);
      if (r >= cz + CELL) expect(d).toBe(0);
      else if (r > CELL && crackZoneDamage(r, cz) > 0.05) { inside++; expect(Math.abs(d - crackZoneDamage(r, cz)), `r = ${r}`).toBeLessThan(0.05); }
      if (r >= cz + CELL) outside++;
    }
    expect(inside).toBeGreaterThan(2); // strefa ok. 3,4 cm: sąsiednie węzły siatki 2,5 cm
    expect(outside).toBeGreaterThan(100);
    const wood = shotInto("wood");
    let dmgWood = 0, dmgCon = 0;
    for (let q = 0; q < f.dens.length; q++) { dmgCon += f.getDamage(q); dmgWood += wood.f.getDamage(q); }
    expect(dmgWood).toBeLessThan(0.5 * dmgCon);
  });

  it("strefa spękań osłabia przekrój w analizie nośności: wspornik betonowy po trafieniu przy utwierdzeniu ma większy stosunek", () => {
    const build = () => {
      const f = new DensityField(80, 60, 40, CELL);
      f.fillBox(1, 1, 1, 79, 4, 39, "soil");
      f.fillBox(4, 4, 12, 14, 50, 28, "concrete"); // ściana
      f.fillBox(14, 30, 16, 50, 38, 24, "concrete"); // wspornik 0,9 m, 20×20 cm
      return f;
    };
    const win = { i0: 46, j0: 36, k0: 18, i1: 49, j1: 38, k1: 22 };
    const ratio = (f: DensityField) => Math.max(0, ...scanSections(f, win, mats, 1e-3, 1, 0).map((s) => s.neck.ratio));
    const f0 = build();
    const r0 = ratio(f0);
    const f1 = build();
    const a = getAmmo("556_fmj");
    for (const y of [31.5, 33.5, 35.5]) {
      const t = simulateShot(new FieldWorld(f1), a, createBullet(a, { x: 15.5 * CELL, y: y * CELL, z: 0.1 }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.05 });
      for (const e of t.events) if (e.kind === "impact") applyImpact(f1, e, mats);
    }
    const r1 = ratio(f1);
    expect(r0).toBeGreaterThan(0.05);
    expect(r1).toBeGreaterThan(1.15 * r0);
  });
});
