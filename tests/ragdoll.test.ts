import { describe, expect, it } from "vitest";
import { Ragdoll, floorCollide } from "../src/core/ragdoll";

describe("ragdoll (Verlet, więzy, tarcie)", () => {
  it("punkt spada swobodnie z przyspieszeniem g", () => {
    const r = new Ragdoll([{ x: 0, y: 10, z: 0 }], 0.05, { drag: 0 });
    for (let i = 0; i < 60; i++) r.step(1 / 60, () => null);
    // s = g t² / 2 = 4,905 m po 1 s (Verlet z krokiem 1/120: błąd rzędu g·h·t/2).
    expect(10 - r.point(0).y).toBeCloseTo(4.905, 1);
  });

  it("tarcie zatrzymuje ślizg po posadzce", () => {
    const r = new Ragdoll([{ x: 0, y: 0.05, z: 0 }], 0.05, { friction: 0.6 });
    r.setVelocity(0, 3, 0, 0);
    for (let i = 0; i < 120; i++) r.step(1 / 60, floorCollide(0));
    // Droga hamowania v²/(2 μ g) ≈ 0,76 m.
    expect(r.point(0).x).toBeGreaterThan(0.4);
    expect(r.point(0).x).toBeLessThan(1.2);
    expect(Math.abs(r.velocity(0).x)).toBeLessThan(0.05);
  });
});
