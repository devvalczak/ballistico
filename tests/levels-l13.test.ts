import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L13 ogień: słup w pożarze ISO 834", () => {
  const L = levelById("l13")!;
  it("słup stalowy 5×5 cm: temperatura i stosunek końcowy zgodne z modelem skupionym EN 1993-1-2 (± 15% / 30%)", () => {
    const ev = L.evaluate("steel", sceneParams(L, "steel"));
    for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
  }, 60000);
  it("słup drewniany: stosunek rośnie z czasem (zwęglanie zmniejsza przekrój) i ma znany brak rozdzielczości", () => {
    const ev = L.evaluate("wood", sceneParams(L, "wood"));
    const pts = ev.charts[0]!.curves.find((c) => c.kind === "measured")!.points;
    expect(pts[pts.length - 1]![1]).toBeGreaterThan(pts[0]![1] * 2);
    expect(ev.checks[0]!.knownGap).toBeTruthy();
  }, 60000);
});
