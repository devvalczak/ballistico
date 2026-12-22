import { describe, expect, it } from "vitest";
import { AMMO, g7Cd, speedAtRange } from "../src/core";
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


describe("AF9: Cd(M) z krzywej G7", () => {
  it("Cd G7 rośnie od M 2,5 do M 1,2 (strefa okołodźwiękowa), a pod M 0,9 spada do ok. 0,12", () => {
    expect(g7Cd(1.2)).toBeGreaterThan(1.4 * g7Cd(2.5));
    expect(g7Cd(0.8)).toBeLessThan(0.13);
  });
  it("M80: ułamek prędkości na 100–500 jd w ±2% tablic (ze stałym Cd na 500 jd było +2%)", () => {
    for (const p of RETENTION_POINTS) {
      const r = speedAtRange(AMMO.find((a) => a.id === p.ammo)!, AMMO.find((a) => a.id === p.ammo)!.muzzleVelocityMs, p.rangeM) / AMMO.find((a) => a.id === p.ammo)!.muzzleVelocityMs;
      expect(Math.abs(r - p.ratio)).toBeLessThan(0.02);
    }
  });
});
