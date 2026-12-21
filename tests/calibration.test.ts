import { describe, expect, it } from "vitest";
import { AMMO, MATERIALS, SURFACE_BURST_FACTOR, TNT_J_PER_KG, airOverpressurePa, getWarhead, jetAmmo, maxPenetrationDepth } from "../src/core";

/**
 * Kalibracja do danych z literatury (docs/BALLISTICS.md „Kalibracja do danych”): głębokość zatrzymania pocisku przy prędkości wylotowej
 * i nadciśnienie fali. Przedziały są szerokie (±30–60%), bo źródła to podręczniki i raporty z różną amunicją i odległością;
 * pilnują rzędu wielkości i relacji (karabin głębiej niż pistolet, 7.62 głębiej niż 5.56 w piasku i drewnie), nie jednej liczby.
 */
const cm = (ammoId: string, matId: string): number => {
  const a = AMMO.find((x) => x.id === ammoId)!;
  return maxPenetrationDepth(a, MATERIALS.find((m) => m.id === matId)!, a.muzzleVelocityMs) * 100;
};

describe("penetracja pocisków: dane z literatury (Poncelet)", () => {
  it("beton: 5.56 zatrzymuje 2″ (5 cm) betonu bez zbrojenia (FM 90-10), 7.62 wchodzi głębiej, pistolet ledwo rysuje", () => {
    expect(cm("556_fmj", "concrete")).toBeGreaterThan(3);
    expect(cm("556_fmj", "concrete")).toBeLessThan(7);
    expect(cm("762_fmj", "concrete")).toBeGreaterThan(cm("556_fmj", "concrete"));
    expect(cm("762_fmj", "concrete")).toBeLessThan(10);
    expect(cm("9x19_fmj", "concrete")).toBeLessThan(2);
  });
  it("cegła: karabin wchodzi na kilkanaście cm (przebija pojedynczą warstwę przy 90°), pistolet kilka cm", () => {
    expect(cm("556_fmj", "brick")).toBeGreaterThan(8);
    expect(cm("556_fmj", "brick")).toBeLessThan(20);
    expect(cm("762_fmj", "brick")).toBeGreaterThan(12);
    expect(cm("762_fmj", "brick")).toBeLessThan(25);
    expect(cm("9x19_fmj", "brick")).toBeLessThan(6);
  });
  it("drewno: 5.56 ok. 30–45 cm (kłody sosnowe 12″ wg CALL), 7.62 głębiej (kłody 30–46 cm przebite), pistolet 8–25 cm", () => {
    expect(cm("556_fmj", "wood")).toBeGreaterThan(25);
    expect(cm("556_fmj", "wood")).toBeLessThan(55);
    expect(cm("762_fmj", "wood")).toBeGreaterThan(cm("556_fmj", "wood"));
    expect(cm("9x19_fmj", "wood")).toBeGreaterThan(8);
    expect(cm("9x19_fmj", "wood")).toBeLessThan(25);
  });
  it("piasek: 5.56 ok. 30–60 cm (podwójne worki 20″ = 51 cm), 7.62 wyraźnie głębiej, pistolet 15–30 cm", () => {
    expect(cm("556_fmj", "sand")).toBeGreaterThan(30);
    expect(cm("556_fmj", "sand")).toBeLessThan(60);
    expect(cm("762_fmj", "sand")).toBeGreaterThan(1.2 * cm("556_fmj", "sand"));
    expect(cm("9x19_fmj", "sand")).toBeGreaterThan(15);
    expect(cm("9x19_fmj", "sand")).toBeLessThan(30);
  });
  it("relacja karabin/pistolet w drewnie: model 2–5× (źródła: 1,5–2,5×; kula 5.56 koziołkuje w drewnie, czego model nie ma – znane ograniczenie)", () => {
    const r = cm("556_fmj", "wood") / cm("9x19_fmj", "wood");
    expect(r).toBeGreaterThan(2);
    expect(r).toBeLessThan(5);
  });
  it("AP wchodzi głębiej niż FMJ w twardych materiałach (beton, stal), a w miękkich niewiele", () => {
    expect(cm("762_ap", "steel")).toBeGreaterThan(1.5 * cm("762_fmj", "steel"));
    expect(cm("762_ap", "concrete")).toBeGreaterThan(1.2 * cm("762_fmj", "concrete"));
    expect(cm("762_ap", "soil")).toBeLessThan(1.3 * cm("762_fmj", "soil"));
  });
});

describe("głowica kumulacyjna PG-7: strumień (producent: 330 mm RHA, PG-7VL cegła 1,7 m / żelbet 1,2 m)", () => {
  const jet = jetAmmo(getWarhead("pg7"))!;
  const jm = (id: string) => maxPenetrationDepth(jet, MATERIALS.find((m) => m.id === id)!, jet.muzzleVelocityMs) * 100;
  it("stal 20–45 cm, cegła 0,9–1,8 m, beton 0,6–1,3 m", () => {
    expect(jm("steel")).toBeGreaterThan(20);
    expect(jm("steel")).toBeLessThan(45);
    expect(jm("brick")).toBeGreaterThan(90);
    expect(jm("brick")).toBeLessThan(180);
    expect(jm("concrete")).toBeGreaterThan(60);
    expect(jm("concrete")).toBeLessThan(130);
  });
  it("energia kinetyczna strumienia mieści się w energii chemicznej ładunku (0,73 kg HMX ≈ 4 MJ)", () => {
    expect(0.5 * jet.massKg * jet.muzzleVelocityMs ** 2).toBeLessThan(0.3 * 0.73 * 5.7e6 * 1.2);
  });
});

describe("fala uderzeniowa: Kinney–Graham, wybuch na powierzchni", () => {
  // Wartości z wzoru Kinneya–Grahama (Ps/p0 = 808·[1+(Z/4,5)²] / √(…)) dla W = 1 kg efektywnego (1,8 kg TNT wybuchu naziemnego odpowiada 1 kg swobodnego).
  const E1 = TNT_J_PER_KG / SURFACE_BURST_FACTOR; // energia, której W_eff = 1 kg
  const kpa = (r: number) => airOverpressurePa(E1, r) / 1000;
  it("Z = 1, 2, 5, 10, 20 m/kg^1/3", () => {
    expect(kpa(1)).toBeGreaterThan(980);
    expect(kpa(1)).toBeLessThan(1040);
    expect(kpa(2)).toBeGreaterThan(200);
    expect(kpa(2)).toBeLessThan(216);
    expect(kpa(10)).toBeGreaterThan(9.6);
    expect(kpa(10)).toBeLessThan(10.4);
    expect(kpa(20)).toBeGreaterThan(4.2);
    expect(kpa(20)).toBeLessThan(4.6);
  });
  it("skalowanie sześcienne: 8× ładunek = 2× odległość, to samo ciśnienie", () => {
    expect(airOverpressurePa(8 * E1, 10) / airOverpressurePa(E1, 5)).toBeCloseTo(1, 3);
  });
  it("progi z tabel TNO: ok. 1 kPa (szyby) dla 3 kg TNT leży ok. 150 m od ładunku, 7 kPa (domy) kilkanaście", () => {
    const E = 3 * TNT_J_PER_KG;
    const at = (kPa: number) => { let r = 1; while (airOverpressurePa(E, r) / 1000 > kPa) r += 0.5; return r; };
    expect(at(7)).toBeGreaterThan(10);
    expect(at(7)).toBeLessThan(25);
    expect(at(1)).toBeGreaterThan(100);
    expect(at(1)).toBeLessThan(200);
  });
});
