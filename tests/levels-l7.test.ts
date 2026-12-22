import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";
import { connectionSpec } from "../src/core/connection";
import { matOf } from "../src/world/levels/kit";

describe("L7 połączenia: nośność styku na pole", () => {
  const L = levelById("l7")!;
  it("odrywanie: pomiar w polu zgodny z F_max = τ·A (masa niszcząca w 10%)", () => {
    const ev = L.evaluate("pull", sceneParams(L, "pull"));
    for (const c of ev.checks) expect(c.ok, `${c.name}: ${c.theory} vs ${c.measured}`).toBe(true);
  });
  it("drewno na betonie: masa niszcząca = τ_rozc.·A/g − masa płyty", () => {
    const ev = L.evaluate("pull", sceneParams(L, "pull"));
    const spec = connectionSpec(matOf("wood"), matOf("concrete"));
    const fail = ev.checks.find((c) => c.name.includes("masa niszcząca"))!;
    expect(fail.theory).toBeGreaterThan((spec.tensionPa * 0.04) / 9.81 - 20);
    expect(fail.theory).toBeLessThan((spec.tensionPa * 0.04) / 9.81);
  });
  it("ścinanie jest zgłoszone jako znany brak, a teoria używa nośności ścinania", () => {
    const ev = L.evaluate("shear", sceneParams(L, "shear"));
    expect(ev.checks.every((c) => c.knownGap)).toBe(true);
    expect(ev.warnings.length).toBeGreaterThan(0);
  });
});
