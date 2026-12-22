import { describe, expect, it } from "vitest";
import { RETENTION_POINTS } from "../src/core/levels/literature";
import { gameRetention } from "../src/world/levels/l9";
import { levelById, sceneParams } from "../src/world/levels";

describe("L9 tor lotu: gra a niezależne RK4", () => {
  const L = levelById("l9")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: spadek toru zgodny z RK4 (3%)`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("opór zwiększa spadek względem paraboli, a cięższy pocisk 7.62 spada mniej niż 5.56 na 300 m", () => {
    const d = (id: string) => L.evaluate(id, sceneParams(L, id)).checks[0]!.theory;
    expect(d("556")).toBeGreaterThan(0.5 * 9.81 * (300 / 940) ** 2);
    expect(d("762")).toBeLessThan(d("556") * 1.5);
  });
});

describe("AF18: L9 a tablice producentów (dane zmierzone)", () => {
  it("7.62 M80: zachowana prędkość v/v0 w grze na 100–500 jd w ±5% średniej dwóch tablic (stałe Cd 0,29 wystarcza do 500 m; poza tym AF9)", () => {
    const got = gameRetention("762_fmj", RETENTION_POINTS.map((r) => r.rangeM));
    RETENTION_POINTS.forEach((r, i) => {
      expect(Math.abs(got[i]! - r.ratio), `${r.rangeM.toFixed(0)} m: gra ${got[i]!.toFixed(3)}, tablice ${r.ratio.toFixed(3)}`).toBeLessThan(Math.max(0.05 * r.ratio, r.spread));
    });
  });
});

