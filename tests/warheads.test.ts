import { describe, expect, it } from "vitest";
import { AMMO, WARHEADS, WEAPONS, blastDirections, createBullet, createRng, fragmentAmmo, getWarhead, jetAmmo, materialMap, simulateShot } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL } from "../src/world/scene";

const mats = materialMap();

describe("głowice RPG-7: dane", () => {
  it("trzy rodzaje amunicji RPG (HEAT, HE-Frag, termobaryczna) wskazują istniejące głowice i wspólną broń", () => {
    const rpg = AMMO.filter((a) => a.caliber === "rpg");
    expect(rpg.map((a) => a.id)).toEqual(["rpg_he", "rpg_frag", "rpg_tb"]);
    for (const a of rpg) expect(WARHEADS.some((w) => w.id === a.warhead)).toBe(true);
    expect(WEAPONS.filter((w) => w.caliber === "rpg")).toHaveLength(1);
  });

  it("odłamkowa: bilans energii (wybuch + energia kinetyczna odłamków ≤ energia 210 g A-IX-1), masa i średnica odłamka z gęstości stali", () => {
    const wh = getWarhead("og7v");
    const fr = wh.fragments!;
    const ke = (fr.count * fr.massKg * fr.muzzleVelocityMs ** 2) / 2;
    expect(wh.blastEnergyJ + ke).toBeLessThanOrEqual(0.21 * 6.0e6);
    expect(wh.blastEnergyJ + ke).toBeGreaterThan(0.21 * 4.0e6);
    const steel = mats.get("steel")!.densityKgM3;
    const d = Math.cbrt((6 * fr.massKg) / (Math.PI * steel));
    expect(fr.diameterM).toBeGreaterThan(0.8 * d);
    expect(fr.diameterM).toBeLessThan(1.25 * d);
    expect(fragmentAmmo(wh)!.caliber).toBe("frag");
    expect(fragmentAmmo(getWarhead("pg7"))).toBeNull();
    expect(jetAmmo(wh)).toBeNull(); // bez strumienia kumulacyjnego
  });

  it("termobaryczna: dużo więcej energii niż HEAT, chmura zamiast punktu, bez odłamków i strumienia", () => {
    const tb = getWarhead("tbg7v"), he = getWarhead("pg7");
    expect(tb.blastEnergyJ).toBeGreaterThan(5 * he.blastEnergyJ);
    expect(tb.sourceRadiusM).toBeGreaterThan(0);
    expect(tb.cloudOffsetM).toBeGreaterThan(0);
    expect(tb.fragments).toBeUndefined();
    expect(jetAmmo(tb)).toBeNull();
  });
});

describe("odłamki obudowy: ten sam model pocisku", () => {
  const plate = (mat: string, thick: number) => {
    const f = new DensityField(100, 100, 100, CELL);
    f.fillBox(1, 1, 40, 99, 99, 40 + Math.round(thick / CELL), mat);
    return new FieldWorld(f);
  };
  const shoot = (mat: string, thick: number) => {
    const fa = fragmentAmmo(getWarhead("og7v"))!;
    return simulateShot(plate(mat, thick), fa, createBullet(fa, { x: 1.25, y: 1.25, z: 0.5 }, { x: 0, y: 0, z: 1 }, fa.muzzleVelocityMs), { rng: createRng(3), materials: mats, maxTime: 0.1, maxEvents: 6 });
  };
  it("przebija cienką sklejkę, ale grzęźnie w 25 cm betonu", () => {
    const thin = shoot("plywood", 0.02).events.filter((e) => e.kind === "impact");
    expect(thin.some((e) => e.kind === "impact" && e.result.outcome === "penetrate")).toBe(true);
    const thick = shoot("concrete", 0.25).events.filter((e) => e.kind === "impact");
    expect(thick.at(-1)!.kind === "impact" && thick.at(-1)!.kind === "impact" && (thick.at(-1) as { result: { outcome: string } }).result.outcome).toBe("stop");
  });
  it("kierunki odłamków pokrywają sferę równomiernie (połowa w półprzestrzeni przed powierzchnią)", () => {
    const d = blastDirections(getWarhead("og7v").fragments!.count);
    let front = 0;
    for (let k = 0; k < d.length / 3; k++) if (d[k * 3 + 2]! >= 0) front++;
    expect(front / (d.length / 3)).toBeGreaterThan(0.48);
    expect(front / (d.length / 3)).toBeLessThan(0.52);
  });
});

describe("źródło wybuchu o skończonym promieniu (chmura termobaryczna)", () => {
  const run = (R: number) => {
    const f = new DensityField(160, 100, 160, CELL);
    f.fillBox(1, 1, 40, 159, 99, 56, "brick");
    const job = new BlastJob(f, mats, 2.0, 2.0, 40 * CELL - 0.3, 3_000_000, undefined, undefined, R);
    while (!job.done) job.step(Infinity);
    return job.result();
  };
  it("R = 0 jest zwykłym wybuchem punktowym; ta sama energia w chmurze daje płytszy krater (mniej kumulacji przy źródle)", () => {
    const point = run(0), cloud = run(0.25);
    expect(point.destroyed).toBeGreaterThan(0);
    expect(cloud.destroyed).toBeLessThan(point.destroyed);
    expect(cloud.damaged + cloud.destroyed).toBeGreaterThan(0.5 * (point.damaged + point.destroyed)); // strefa pęknięć pozostaje szeroka (energia ta sama)
  });
});

describe("AF16: energia PG-7", () => {
  it("730 g OKFOL ≈ 4 MJ; fala w powietrzu 0,8 energii (ok. 0,76 kg TNT; strumień i obudowa biorą resztę)", () => {
    const wh = getWarhead("pg7");
    expect(wh.blastEnergyJ).toBeGreaterThan(3.5e6);
    expect(wh.blastEnergyJ).toBeLessThan(5e6);
    const tnt = (wh.blastEnergyJ * (wh.airBlastFraction ?? 1)) / 4.184e6;
    expect(tnt).toBeGreaterThan(0.6);
    expect(tnt).toBeLessThan(1);
  });
});
