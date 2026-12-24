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

import { resolveImpact, tumblingArea } from "../src/core/impact";
import type { Ammo, BulletState, SurfaceHit } from "../src/core/types";

/** Pocisk wchodzi w blok tkanki grubości `t` (m); `state` = stan z poprzedniej warstwy. */
function block(ammo: Ammo, v: number, t: number, state: Partial<BulletState> = {}) {
  const b: BulletState = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: -v }, massKg: ammo.massKg, diameterM: ammo.diameterM, dragCoefficient: 0.3, ...state };
  const hit: SurfaceHit = { point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, materialId: "tissue", distance: 0, thickness: t };
  return resolveImpact(b, ammo, hit, tissue, () => 0.5);
}
const ammo = (id: string) => AMMO.find((a) => a.id === id)!;

describe("koziołkowanie pocisku karabinowego w tkance (Material.tumbles, Ammo.yawDepthM)", () => {
  it("średni przekrój koziołkującego walca: (2/π)(L·d + πd²/4)", () => {
    // Walec L = 4d: bokiem L·d = 4d², przodem 0,785d²; średnio (2/π)(4 + 0,785)d² ≈ 3,05d².
    expect(tumblingArea(0.04, 0.01) / 1e-4).toBeCloseTo((2 / Math.PI) * (4 + Math.PI / 4), 6);
  });

  it("5.56 FMJ zatrzymuje się w 25–55 cm (rzeczywistość: 38–51 cm, Wikipedia [B]); wcześniej model dawał ok. 1 m", () => {
    const r = block(ammo("556_fmj"), 940, 2);
    expect(r.outcome).toBe("stop");
    expect(r.tunnelDepth).toBeGreaterThan(0.25);
    expect(r.tunnelDepth).toBeLessThan(0.55);
    // Prędkość uderzenia ≥ 762 m/s: pocisk po obrocie łamie się na kanelurze.
    expect(r.bulletAfter?.fragmented).toBe(true);
  });

  it("poniżej progu prędkości uderzenia (600 m/s) 5.56 obraca się, ale nie rozpada", () => {
    const r = block(ammo("556_fmj"), 600, 2);
    expect(r.bulletAfter?.yawed).toBe(true);
    expect(r.bulletAfter?.fragmented).toBe(false);
  });

  it("stan niesiony między warstwami: ręka 8 cm + tułów daje tę samą głębokość co jeden blok (±1 cm)", () => {
    const a = ammo("556_fmj");
    const one = block(a, 940, 2).tunnelDepth;
    const arm = block(a, 940, 0.08);
    expect(arm.outcome).toBe("penetrate");
    const v = Math.hypot(arm.velAfter.x, arm.velAfter.y, arm.velAfter.z);
    const rest = block(a, v, 2, { massKg: arm.bulletAfter!.massKg, mediumPathM: arm.bulletAfter!.mediumPathM, mediumEntryMs: arm.bulletAfter!.mediumEntryMs, yawed: arm.bulletAfter!.yawed, fragmented: arm.bulletAfter!.fragmented });
    expect(Math.abs(0.08 + rest.tunnelDepth - one)).toBeLessThan(0.01);
  });

  it("za tułowiem (24 cm) zostaje koziołkującemu pociskowi < 20% energii, którą miałby lecący ostrzem", () => {
    const a = ammo("556_fmj");
    const r = block(a, 940, 0.24);
    const straight = block({ ...a, yawDepthM: undefined }, 940, 0.24);
    expect(r.energyDeposited).toBeGreaterThan(straight.energyDeposited);
    expect(r.energyAfter).toBeLessThan(0.2 * straight.energyAfter);
  });

  it("9 mm bez danych o koziołkowaniu: model bez zmian", () => {
    const a = ammo("9x19_fmj");
    expect(a.yawDepthM).toBeUndefined();
    expect(block(a, 360, 2).tunnelDepth).toBeGreaterThan(0.25);
  });
});
