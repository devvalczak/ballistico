import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";
import { regimeOf } from "../src/world/levels/l5";

describe("L5 plastyczność stali", () => {
  const L = levelById("l5")!;
  it("reżimy wg M/M_y: 0,6 sprężyście, 1,2 częściowo, 2 przegub, 4 załamanie", () => {
    expect([0.6, 1.2, 2, 4].map(regimeOf)).toEqual(["elastic", "partial", "hinge", "collapse"]);
  });
  it("M_p = 1,5·M_y: stal 10×5 cm płasko (250 MPa): M_y = 250e6·41,7e-6 = 10,4 kNm (wartość ze stoiska)", () => {
    const ev = L.evaluate("hinge", sceneParams(L, "hinge"));
    expect(ev.expected[1]).toMatch(/M_y = 10[0-9]{3} N·m/);
  });
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: pomiar w polu zgodny z teorią`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("trzy sceny dają trzy różne reżimy teoretyczne", () => {
    const regs = L.scenes.map((s) => regimeOf(L.evaluate(s.id, sceneParams(L, s.id)).checks[0]!.theory));
    expect(new Set(regs).size).toBe(3);
  });
});

describe("L5: element węższy niż blok analizy (5 cm) wbity w ścianę", () => {
  it("pręt stalowy 5×5 cm w betonie: pomiar zgodny z M/Z (±25%), a styk stal–beton nie jest wąskim gardłem (materiał pręta jest ciągły przez lico ściany)", () => {
    const L = levelById("l5")!;
    for (const mass of [0, 100]) {
      const ev = L.evaluate("hinge", { ...sceneParams(L, "hinge"), wCm: 5, hCm: 5, mass });
      const c = ev.checks[0]!;
      expect(c.measured / c.theory, `masa ${mass} kg`).toBeGreaterThan(0.75);
      expect(c.measured / c.theory, `masa ${mass} kg`).toBeLessThan(1.25);
    }
  });
});
