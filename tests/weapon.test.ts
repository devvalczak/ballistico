import { describe, expect, it } from "vitest";
import { AMMO, WEAPONS, muzzleRise, recoilImpulse, recoilVelocity } from "../src/core";

const weaponFor = (caliber: string) => WEAPONS.find((w) => w.caliber === caliber)!;
const ammoFor = (id: string) => AMMO.find((a) => a.id === id) ?? AMMO.find((a) => a.caliber === id)!;

describe("odrzut i magazynki", () => {
  it("każda broń ma magazynek, czas przeładowania i masę", () => {
    for (const w of WEAPONS) {
      expect(w.magazine).toBeGreaterThanOrEqual(1);
      expect(w.reloadS).toBeGreaterThan(0);
      expect(w.massKg).toBeGreaterThan(0);
    }
  });

  it("odrzut to pęd pocisku i gazów przez masę broni", () => {
    const a = AMMO.find((x) => x.caliber === "5.56x45")!;
    const w = weaponFor("5.56x45");
    const p = a.massKg * a.muzzleVelocityMs * 1.25;
    expect(recoilImpulse(a, w)).toBeCloseTo(p, 6);
    expect(recoilVelocity(a, w)).toBeCloseTo(p / w.massKg, 6);
    // Karabin 5.56: ok. 1–2 m/s odrzutu swobodnego (dane z literatury: 1,2–1,8 m/s).
    expect(recoilVelocity(a, w)).toBeGreaterThan(0.8);
    expect(recoilVelocity(a, w)).toBeLessThan(2.5);
  });

  it("cięższy pocisk i lżejsza broń dają silniejszy odrzut; RPG-7 prawie go nie ma", () => {
    const rise = (cal: string) => muzzleRise(AMMO.find((x) => x.caliber === cal)!, weaponFor(cal));
    expect(rise("12ga")).toBeGreaterThan(rise("5.56x45"));
    expect(rise("9x19")).toBeGreaterThan(rise("7.62x51")); // lekki pistolet podskakuje bardziej niż ciężki karabin
    expect(rise("rpg")).toBeLessThan(rise("5.56x45"));
  });
});
