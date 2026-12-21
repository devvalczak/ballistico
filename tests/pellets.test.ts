import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, patternHalfAngle, pelletDirections, simulateShot } from "../src/core";
import { FieldWorld } from "../src/world/raycast";
import { buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const buck = AMMO.find((a) => a.id === "12ga_00buck")!;
const FWD = { x: 0, y: 0, z: 1 };

describe("śrut 00 buck: dane naboju", () => {
  it("kulka to ołowiana kula 8,4 mm (0,33″): masa 3,5 g z gęstości ołowiu, 9 kulek, ok. 400 m/s, energia 280 J na kulkę", () => {
    const m = 11340 * Math.PI * buck.diameterM ** 3 / 6;
    expect(Math.abs(buck.massKg / m - 1)).toBeLessThan(0.03);
    expect(buck.pellets).toBe(9);
    expect(buck.muzzleVelocityMs).toBeGreaterThan(380);
    expect(buck.muzzleVelocityMs).toBeLessThan(430);
    const e = 0.5 * buck.massKg * buck.muzzleVelocityMs ** 2;
    expect(e).toBeGreaterThan(260);
    expect(e).toBeLessThan(320);
  });
});

describe("śrut: wzór rozrzutu (cylinder, ok. 1 cal na jard)", () => {
  const half = patternHalfAngle(buck.patternDiameterPerMeter!);
  it("kierunki są jednostkowe, w stożku i odtwarzalne dla tego samego ziarna", () => {
    const a = pelletDirections(FWD, 9, half, createRng(5)), b = pelletDirections(FWD, 9, half, createRng(5));
    expect(a).toEqual(b);
    for (const d of a) {
      expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1, 9);
      expect(Math.acos(d.z)).toBeLessThanOrEqual(half + 1e-9);
    }
  });
  it("na 10 m wzór ma średnicę ok. 28 cm (1 cal/jard × 10,9 jarda), a średni promień kulki to 2/3 promienia wzoru (równomierny dysk)", () => {
    const rng = createRng(11);
    let sum = 0, n = 0, maxR = 0;
    for (let k = 0; k < 2000; k++) for (const d of pelletDirections(FWD, 9, half, rng)) {
      const r = Math.hypot(d.x, d.y) / d.z * 10; // promień trafienia na 10 m (m)
      sum += r; n++; maxR = Math.max(maxR, r);
    }
    const R = (0.0254 / 0.9144) * 10 / 2; // promień wzoru (m): 0,139 m
    expect(Math.abs(maxR / R - 1)).toBeLessThan(0.03);
    expect(Math.abs(sum / n / ((2 / 3) * R) - 1)).toBeLessThan(0.03);
  });
  it("kierunki działają dla dowolnej osi strzału, także pionowej", () => {
    for (const axis of [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0.6, y: 0.8, z: 0 }]) {
      for (const d of pelletDirections(axis, 9, half, createRng(3))) expect(Math.acos(d.x * axis.x + d.y * axis.y + d.z * axis.z)).toBeLessThanOrEqual(half + 1e-9);
    }
  });
});

describe("śrut: penetracja pojedynczej kulki (ściany poligonu)", () => {
  const f = buildRangeLab();
  const hit = (x: number) => {
    const t = simulateShot(new FieldWorld(f), buck, createBullet(buck, { x, y: 1.3, z: 1 }, FWD, buck.muzzleVelocityMs), { rng: createRng(3), materials: mats, maxTime: 0.5, maxEvents: 24 });
    return t.events.find((e) => e.kind === "impact") as Extract<(typeof t.events)[number], { kind: "impact" }>;
  };
  it("sosna: ok. 3–4 deski ¾″ (5,7–7,6 cm) wg prób strzeleckich (Box O' Truth, orientacyjnie): 4–8 cm", () => {
    const e = hit(6.6);
    expect(e.hit.materialId).toBe("wood");
    expect(e.result.tunnelDepth).toBeGreaterThan(0.04);
    expect(e.result.tunnelDepth).toBeLessThan(0.08);
  });
  it("beton i stal zatrzymują kulkę na powierzchni (kilka mm)", () => {
    expect(hit(1.6).result.outcome).toBe("stop");
    expect(hit(1.6).result.tunnelDepth).toBeLessThan(0.015);
    expect(hit(9.1).result.outcome).toBe("stop");
  });
  it("kulka ma mniejszą penetrację niż 9 mm FMJ w cegle (mniejsza energia na pole przekroju)", () => {
    const nine = AMMO.find((a) => a.id === "9x19_fmj")!;
    const tb = hit(4.1);
    const tn = simulateShot(new FieldWorld(f), nine, createBullet(nine, { x: 4.1, y: 1.3, z: 1 }, FWD, nine.muzzleVelocityMs), { rng: createRng(3), materials: mats, maxTime: 0.5, maxEvents: 24 }).events.find((e) => e.kind === "impact") as typeof tb;
    expect(tb.result.tunnelDepth).toBeLessThan(tn.result.tunnelDepth);
  });
});
