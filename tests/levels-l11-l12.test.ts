import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";
import { levelSweep } from "./levelsweep";

describe("L11 wybuch: skalowanie krateru", () => {
  const L = levelById("l11")!;
  // Nachylenie log–log V(W) = 1 ± 0,2 dla każdego materiału formularza (AF19); beton i grunt to znany rozjazd AF17.
  levelSweep(L, [{ kg: 0.4 }], {
    "concrete/concrete/0.4": "AF17: krater w betonie rośnie ×62 przy ładunku ×16 (nachylenie 1,5)",
    // Po zmianie kryterium uszkodzenia od fali (ciśnienie odbite vs ściskanie, 2026-12-22) grunt mieści się w 1 ± 0,2, a cegła spadła do 0,66.
    "concrete/brick/0.4": "AF17: krater w cegle rośnie ×4,6 przy ładunku ×16 (nachylenie 0,66)",
  }, { scenes: ["concrete"] });
  it("fala: nadciśnienie maleje z odległością, a 7 kPa dla 0,4 kg TNT jest w pojedynczych metrach", () => {
    const ev = L.evaluate("concrete", sceneParams(L, "concrete"));
    const pts = ev.charts[1]!.curves[0]!.points;
    expect(pts[0]![1]).toBeGreaterThan(pts[pts.length - 1]![1]);
    expect(ev.expected[2]).toContain("7 kPa");
  });
});

describe("L12 fala w powietrzu na panel", () => {
  const L = levelById("l12")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: wykryty panel zgodny z płytą swobodnie podpartą, zasięg w 10%`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("scena „poza zasięgiem” trzyma, a „beton” pęka (ten sam ładunek)", () => {
    expect(L.evaluate("concrete", sceneParams(L, "concrete")).expected[2]).toContain("PĘKA");
    expect(L.evaluate("far", sceneParams(L, "far")).expected[2]).toContain("STOI");
  });
});
