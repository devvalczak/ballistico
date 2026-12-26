import { describe, expect, it } from "vitest";
import { AMMO, MATERIALS, SURFACE_BURST_FACTOR, TNT_J_PER_KG, airOverpressurePa, getWarhead, jetAmmo, maxPenetrationDepth, penetrate } from "../src/core";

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
  it("cegła: okładzina ok. 10 cm zatrzymuje 5.56 (FM 3-06.11), 7.62 wchodzi głębiej, pistolet kilka cm", () => {
    expect(cm("556_fmj", "brick")).toBeGreaterThan(5);
    expect(cm("556_fmj", "brick")).toBeLessThan(10);
    expect(cm("762_fmj", "brick")).toBeGreaterThan(cm("556_fmj", "brick"));
    expect(cm("9x19_fmj", "brick")).toBeLessThan(6);
  });
  it("drewno: 5.56 ok. 30–45 cm (kłody sosnowe 12″ wg CALL), 7.62 głębiej (kłody 30–46 cm przebite), pistolet 8–25 cm", () => {
    expect(cm("556_fmj", "wood")).toBeGreaterThan(25);
    expect(cm("556_fmj", "wood")).toBeLessThan(55);
    expect(cm("762_fmj", "wood")).toBeGreaterThan(cm("556_fmj", "wood"));
    expect(cm("9x19_fmj", "wood")).toBeGreaterThan(8);
    expect(cm("9x19_fmj", "wood")).toBeLessThan(25);
  });
  it("piasek: miękki pocisk grzybkuje i staje płytko (Børvik: 7.62 ball 98 mm, AP 202 mm), jedna warstwa worków zatrzymuje 5.56 (FM 3-06.11)", () => {
    const sand = { ...MATERIALS.find((m) => m.id === "sand")!, densityKgM3: 1726 };
    const at = (id: string, v: number) => maxPenetrationDepth(AMMO.find((x) => x.id === id)!, sand, v) * 1000;
    expect(Math.abs(at("762_fmj", 902) / 98 - 1)).toBeLessThan(0.1);
    expect(Math.abs(at("762_ap", 917) / 202 - 1)).toBeLessThan(0.1);
    expect(cm("556_fmj", "sand")).toBeLessThan(20);
  });
  it("drewno: CLT ze świerka 480 kg/m³ (Viessmann i in.): 9 mm między 120 a 160 mm, .223 317 mm, .308 387 mm (±20%)", () => {
    const clt = { ...MATERIALS.find((m) => m.id === "wood")!, densityKgM3: 480 };
    const at = (id: string, v: number) => maxPenetrationDepth(AMMO.find((x) => x.id === id)!, clt, v) * 1000;
    expect(at("9x19_fmj", 312)).toBeGreaterThan(120);
    expect(at("9x19_fmj", 312)).toBeLessThan(160);
    expect(Math.abs(at("556_fmj", 971) / 317 - 1)).toBeLessThan(0.2);
    expect(Math.abs(at("762_fmj", 828) / 387 - 1)).toBeLessThan(0.2);
  });
  it("blacha: prędkość 9 mm FMJ za blachą 1 i 2 mm wg pomiarów Durmuş i in. 2011 (±15% lub 35 m/s)", () => {
    const steel = MATERIALS.find((m) => m.id === "steel")!, a = AMMO.find((x) => x.id === "9x19_fmj")!;
    for (const [t, v, want] of [[1, 377, 339], [1, 300, 262], [1, 211, 158], [2, 371, 224], [2, 363, 209], [2, 338, 125]] as const) {
      const got = penetrate(a, a, steel, v, t / 1000).vExit;
      expect(Math.abs(got - want), `${t} mm, ${v} m/s: ${got}`).toBeLessThan(Math.max(35, 0.15 * want));
    }
    expect(penetrate(a, a, steel, 360, 0.003).vExit).toBe(0);
  });
  it("blacha rozmyta na komórkę (sheet_steel, 1 mm) daje to samo co lita blacha 1 mm", () => {
    const steel = MATERIALS.find((m) => m.id === "steel")!, sheet = MATERIALS.find((m) => m.id === "sheet_steel")!;
    for (const id of ["9x19_fmj", "556_fmj", "762_ap"]) { const a = AMMO.find((x) => x.id === id)!; expect(penetrate(a, a, sheet, a.muzzleVelocityMs, 0.025).vExit / penetrate(a, a, steel, a.muzzleVelocityMs, 0.001).vExit).toBeCloseTo(1, 3); }
  });
  it("grubsza warstwa nigdy nie daje szybszego pocisku, a grubość powyżej głębokości zatrzymania zatrzymuje", () => {
    for (const a of AMMO.filter((x) => !x.warhead)) for (const m of MATERIALS) {
      let prev = Infinity;
      for (const t of [0.0005, 0.001, 0.002, 0.004, 0.008, 0.016, 0.03, 0.06, 0.12, 0.25, 0.5]) { const v = penetrate(a, a, m, a.muzzleVelocityMs, t).vExit; expect(v, `${a.id} ${m.id} ${t}`).toBeLessThanOrEqual(prev + 1e-6); prev = v; }
    }
  });
  it("odkształcenie i zdarcie płaszcza zostają po wyjściu: drugi blok hamuje jak dalsza część jednego (±10%)", () => {
    for (const id of ["762_fmj", "762_ap"]) {
      const a = AMMO.find((x) => x.id === id)!, sand = MATERIALS.find((m) => m.id === "sand")!;
      const one = penetrate(a, a, sand, a.muzzleVelocityMs, 5).depthM, first = penetrate(a, a, sand, a.muzzleVelocityMs, 0.05);
      expect(Math.abs((0.05 + penetrate(first.after, a, sand, first.vExit, 5).depthM) / one - 1), id).toBeLessThan(0.1);
    }
  });
  it("relacja karabin/pistolet w drewnie 1,5–2,5× (źródła), bo 5.56 koziołkuje", () => {
    const r = cm("556_fmj", "wood") / cm("9x19_fmj", "wood");
    expect(r).toBeGreaterThan(1.5);
    expect(r).toBeLessThan(2.5);
  });
  it("AP wchodzi głębiej niż FMJ tam, gdzie miękki pocisk grzybkuje (beton, stal, piasek), a w drewnie niewiele", () => {
    expect(cm("762_ap", "steel")).toBeGreaterThan(1.5 * cm("762_fmj", "steel"));
    expect(cm("762_ap", "concrete")).toBeGreaterThan(1.2 * cm("762_fmj", "concrete"));
    expect(cm("762_ap", "wood")).toBeLessThan(1.3 * cm("762_fmj", "wood"));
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
