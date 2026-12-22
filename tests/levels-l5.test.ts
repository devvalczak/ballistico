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
  it("trzy sceny dają trzy różne reżimy: sprężyście, przegub plastyczny, załamanie", () => {
    const txt = L.scenes.map((s) => L.evaluate(s.id, sceneParams(L, s.id)).expected[2]!);
    expect(txt[0]).toMatch(/SPRĘŻYŚCIE/);
    expect(txt[1]).toMatch(/PRZEGUB PLASTYCZNY/);
    expect(txt[2]).toMatch(/ZAŁAMANIE/);
  });
  it("ta sama masa 1,5 t: wisząca pod belką zgina ją trwale (stabilnie), leżąca na belce ją załamuje (ramię rośnie przy obrocie)", () => {
    const below = L.evaluate("hinge", { ...sceneParams(L, "hinge"), mass: 1500, mount: "below" }).checks[1]!;
    const on = L.evaluate("hinge", { ...sceneParams(L, "hinge"), mass: 2500, mount: "on" }).checks[1]!;
    expect(below.theory).toBeGreaterThan(0.1); // z umocnieniem stali (M_cap rośnie do f_u/f_y·M_p) zgięcie jest mniejsze niż w modelu idealnie plastycznym (0,2)
    expect(below.theory).toBeLessThan(1.3);
    expect(below.measured).toBeGreaterThan(0.1);
    expect(below.measured).toBeLessThan(1.3);
    expect(on.measured).toBeGreaterThanOrEqual(1.29); // zerwany: ponad zdolność obrotu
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

describe("core/levels/plastic: rozwiązanie energetyczne przegubu", () => {
  it("masa nad osią (dy > 0) nie zatrzymuje obrotu po uplastycznieniu, masa pod osią tak (M₀ sinθ = M_p θ dla dy = 0)", async () => {
    const { plasticStopAngle } = await import("../src/core/levels/plastic");
    const w = 10000, dx = 1;
    const mp = 0.9 * w * dx; // M₀ = 1,11 M_p
    const flat = plasticStopAngle([{ weightN: w, dx, dy: 0 }], mp);
    expect(Math.sin(flat) / flat).toBeCloseTo(0.9, 2); // sinθ/θ = M_p/M₀
    expect(plasticStopAngle([{ weightN: w, dx, dy: -0.5 }], mp)).toBeLessThan(flat);
    expect(plasticStopAngle([{ weightN: w, dx, dy: 0.5 }], mp)).toBeGreaterThan(flat);
    expect(plasticStopAngle([{ weightN: w, dx, dy: 0 }], 1.2 * w * dx)).toBe(0);
  });
});
