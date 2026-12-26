import { describe, expect, it } from "vitest";
import {
  createBullet,
  createRng,
  getAmmo,
  kineticEnergy,
  length,
  materialMap,
  simulateShot,
  v3,
} from "../src/core";
import { emptyWorld, slabWorld } from "./helpers";

const opts = () => ({ rng: createRng(1), materials: materialMap() });

describe("lot pocisku", () => {
  it("opór powietrza zmniejsza prędkość z dystansem", () => {
    const ammo = getAmmo("556_fmj");
    const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
    const trace = simulateShot(emptyWorld, ammo, b, { ...opts(), maxTime: 0.5 });
    const end = trace.events.at(-1)!;
    expect(end.kind).toBe("end");
    if (end.kind === "end") expect(end.speed).toBeLessThan(ammo.muzzleVelocityMs);
  });

  it("grawitacja opuszcza tor (kilka-kilkanaście cm na 100 m)", () => {
    const ammo = getAmmo("556_fmj");
    const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
    const trace = simulateShot(emptyWorld, ammo, b, { ...opts(), maxTime: 0.2 });
    const p = trace.path.find((q) => q.x >= 100)!;
    expect(p).toBeDefined();
    const drop = 1.5 - p.y;
    expect(drop).toBeGreaterThan(0.03);
    expect(drop).toBeLessThan(0.3);
  });
});

describe("brak tunelowania", () => {
  it.each([1 / 30, 1 / 120, 1 / 240])("trafia cienką szybę przy dt=%f", (dt) => {
    const ammo = getAmmo("762_fmj");
    const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
    const trace = simulateShot(slabWorld("glass", 10, 0.004), ammo, b, { ...opts(), dt, maxTime: 0.1 });
    expect(trace.events.some((e) => e.kind === "impact")).toBe(true);
  });
});

describe("penetracja", () => {
  const shoot = (ammoId: string, material: string, thickness: number) => {
    const ammo = getAmmo(ammoId);
    const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
    const trace = simulateShot(slabWorld(material, 10, thickness), ammo, b, { ...opts(), maxTime: 0.2 });
    const impact = trace.events.find((e) => e.kind === "impact");
    return impact && impact.kind === "impact" ? impact.result : null;
  };

  it("5.56 FMJ przebija 3 cm drewna, ale nie 30 cm betonu", () => {
    expect(shoot("556_fmj", "wood", 0.03)?.outcome).toBe("penetrate");
    expect(shoot("556_fmj", "concrete", 0.3)?.outcome).toBe("stop");
  });

  it("grubsza przeszkoda = większa strata energii", () => {
    const thin = shoot("556_fmj", "brick", 0.05)!;
    const thick = shoot("556_fmj", "brick", 0.1)!;
    expect(thick.energyAfter).toBeLessThan(thin.energyAfter);
  });

  it("AP przebija stal, której FMJ nie przebija", () => {
    expect(shoot("762_fmj", "steel", 0.0127)?.outcome).toBe("stop");
    expect(shoot("762_ap", "steel", 0.0127)?.outcome).toBe("penetrate");
  });

  it("energia nigdy nie rośnie po zderzeniu", () => {
    for (const mat of ["wood", "brick", "concrete", "steel", "glass", "soil"]) {
      const r = shoot("556_fmj", mat, 0.05)!;
      expect(r.energyAfter).toBeLessThanOrEqual(r.energyBefore + 1e-9);
      expect(r.energyAfter + r.energyDeposited).toBeLessThanOrEqual(r.energyBefore + 1e-9 + r.energyBefore);
    }
  });

  it("HP oddaje więcej energii w drewnie niż FMJ (ekspansja)", () => {
    const fmj = shoot("9x19_fmj", "wood", 0.015)!;
    const hp = shoot("9x19_hp", "wood", 0.015)!;
    expect(hp.energyDeposited / hp.energyBefore).toBeGreaterThan(fmj.energyDeposited / fmj.energyBefore);
  });
});

describe("rykoszet", () => {
  it("ślizgowe trafienie w stal odbija pocisk, prostopadłe nie", () => {
    const ammo = getAmmo("556_fmj");
    const run = (tiltDeg: number, seed: number) => {
      const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
      const trace = simulateShot(slabWorld("steel", 10, 0.05, tiltDeg), ammo, b, {
        rng: createRng(seed),
        materials: materialMap(),
        maxTime: 0.05,
      });
      const e = trace.events.find((x) => x.kind === "impact");
      return e && e.kind === "impact" ? e.result : null;
    };
    // normalna pochylona o 85° od osi strzału -> kąt ślizgowy ≈ 5°
    const grazing = Array.from({ length: 20 }, (_, i) => run(85, i + 1));
    expect(grazing.filter((r) => r?.outcome === "ricochet").length).toBeGreaterThan(10);
    expect(run(0, 1)?.outcome).not.toBe("ricochet");
  });

  it("po rykoszecie pocisk ma mniej energii", () => {
    const ammo = getAmmo("556_fmj");
    const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0, 0), ammo.muzzleVelocityMs);
    const e0 = kineticEnergy(ammo.massKg, length(b.vel));
    for (let seed = 1; seed < 30; seed++) {
      const trace = simulateShot(slabWorld("steel", 10, 0.05, 88), ammo, b, {
        rng: createRng(seed),
        materials: materialMap(),
        maxTime: 0.05,
      });
      const ev = trace.events.find((x) => x.kind === "impact");
      if (ev && ev.kind === "impact" && ev.result.outcome === "ricochet") {
        expect(ev.result.energyAfter).toBeLessThan(e0 * 0.6);
        return;
      }
    }
    throw new Error("brak rykoszetu w 30 próbach");
  });
});

describe("determinizm", () => {
  it("ten sam seed daje identyczny wynik", () => {
    const ammo = getAmmo("556_fmj");
    const run = () => {
      const b = createBullet(ammo, v3(0, 1.5, 0), v3(1, 0.01, 0), ammo.muzzleVelocityMs);
      return simulateShot(slabWorld("wood", 10, 0.1), ammo, b, { rng: createRng(42), materials: materialMap() });
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });
});
