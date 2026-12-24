import { describe, expect, it } from "vitest";
import { AMMO, MATERIALS } from "../src/core/data";
import { penetrationStopDepth, resistPa } from "../src/core/impact";

// Tkanka zombie = żelatyna balistyczna 10% (docs/SOURCES.md „Tkanka i żelatyna balistyczna”).
const tissue = MATERIALS.find((m) => m.id === "tissue")!;
const steel = MATERIALS.find((m) => m.id === "steel")!;
const IN = 0.0254;

describe("tkanka (żelatyna 10%) w modelu Ponceleta", () => {
  it("kalibracja FBI/INS: kulka BB .177 przy 183 m/s wchodzi na 8,3–9,5 cm", () => {
    const d = 0.177 * IN;
    const mass = steel.densityKgM3 * (Math.PI / 6) * d ** 3;
    const area = Math.PI * (d / 2) ** 2;
    for (const v of [180, 183, 186]) {
      const x = penetrationStopDepth(mass, area, v, tissue.penResistMPa! * 1e6, tissue.densityKgM3);
      expect(x).toBeGreaterThan(0.083 - 0.005);
      expect(x).toBeLessThan(0.095 + 0.005);
    }
  });

  it("9 mm JHP (rozszerzenie 1,8) zatrzymuje się w 27–40 cm (Brassfetcher: 124 gr JHP 27–32 cm, 147 gr 35–38 cm)", () => {
    const hp = AMMO.find((a) => a.id === "9x19_hp")!;
    const area = Math.PI * (hp.diameterM / 2) ** 2 * hp.expansion;
    const x = penetrationStopDepth(hp.massKg, area, hp.muzzleVelocityMs, resistPa(tissue, hp), tissue.densityKgM3);
    expect(x).toBeGreaterThan(0.27);
    expect(x).toBeLessThan(0.4);
  });

  it("pocisk pełnopłaszczowy 9 mm przechodzi przez tułów (ok. 25 cm), więc zombie nie jest tarczą", () => {
    const fmj = AMMO.find((a) => a.id === "9x19_fmj")!;
    const area = Math.PI * (fmj.diameterM / 2) ** 2;
    expect(penetrationStopDepth(fmj.massKg, area, fmj.muzzleVelocityMs, resistPa(tissue, fmj), tissue.densityKgM3)).toBeGreaterThan(0.25);
  });
});
