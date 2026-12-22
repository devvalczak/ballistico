import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L11 wybuch: skalowanie krateru", () => {
  const L = levelById("l11")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: objętość krateru rośnie z masą ładunku (nachylenie log–log w granicach)`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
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
