import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { charDepthM, fireStrengthFactor, interpTable, iso834C, lumpedHeatingStepK, fireYoungFactor, specificHeatAt } from "../src/core/fire";
import { DensityField, materialIndex, ISO_D } from "../src/world/field";
import { FireField } from "../src/world/fire";

const mats = materialMap();

describe("ogień: wzory z norm", () => {
  it("krzywa ISO 834: 20 + 345·log10(8t+1): 30 min ≈ 842 °C, 60 min ≈ 945 °C (EN 1991-1-2 tab. 3.1)", () => {
    expect(iso834C(0)).toBeCloseTo(20, 9);
    expect(iso834C(30)).toBeCloseTo(842, 0);
    expect(iso834C(60)).toBeCloseTo(945, 0);
  });

  it("spadek wytrzymałości: stal 600 °C = 0,47, 700 °C = 0,23 (EN 1993-1-2 tab. 3.1), beton 500 °C = 0,60 (EN 1992-1-2), interpolacja liniowa", () => {
    const steel = mats.get("steel")!, conc = mats.get("concrete")!;
    expect(fireStrengthFactor(steel, 20)).toBe(1);
    expect(fireStrengthFactor(steel, 600)).toBeCloseTo(0.47, 9);
    expect(fireStrengthFactor(steel, 700)).toBeCloseTo(0.23, 9);
    expect(fireStrengthFactor(steel, 650)).toBeCloseTo(0.35, 9);
    expect(fireStrengthFactor(conc, 500)).toBeCloseTo(0.6, 9);
    expect(fireStrengthFactor(mats.get("glass"), 800)).toBe(1); // materiał bez tabeli: bez spadku
    expect(interpTable([[0, 1], [100, 0]], 25)).toBeCloseTo(0.75, 9);
  });

  it("stal niechroniona A_m/V = 200 1/m w pożarze ISO 834 osiąga 550 °C po ok. 10 min, 700 °C po ok. 15 min (model skupiony EN 1993-1-2 §4.2.5.1)", () => {
    let T = 20, t = 0, t550 = 0, t700 = 0;
    while (t < 1800) {
      T += lumpedHeatingStepK(200, T, iso834C(t / 60), 1);
      t++;
      if (!t550 && T >= 550) t550 = t / 60;
      if (!t700 && T >= 700) t700 = t / 60;
    }
    expect(t550).toBeGreaterThan(8);
    expect(t550).toBeLessThan(12);
    expect(t700).toBeGreaterThan(13);
    expect(t700).toBeLessThan(18);
  });

  it("głębokość zwęglenia drewna iglastego: β₀ = 0,65 mm/min, po 30 min 19,5 mm (EN 1995-1-2)", () => {
    expect(charDepthM(30 * 60)).toBeCloseTo(0.0195, 6);
  });
});

describe("FireField: przewodzenie ciepła w polu", () => {
  it("cienka blacha stalowa 4 mm (A_m/V ≈ 500 1/m) grzeje się jak model skupiony (± 5%) i niezależnie od kroku czasu", () => {
    const run = (dt: number) => {
      const g = new DensityField(60, 60, 8, 0.002);
      g.fillBox(8, 8, 3, 52, 52, 5, "steel");
      const fg = new FireField(g, mats);
      fg.ignite(0.06, 0.06, 0.008, 0.5);
      for (let s = 0; s < 120 / dt; s++) fg.step(dt);
      return fg.temperature(g.idx(30, 30, 3));
    };
    let T = 20, t = 0;
    // c_a(θ) stali z EN 1993-1-2 (`specificHeatTable`), ta sama tabela co w polu.
    while (t < 120) { T += lumpedHeatingStepK(500, T, iso834C(t / 60), 0.1, specificHeatAt(mats.get("steel"), T)); t += 0.1; }
    const a = run(2), b = run(5);
    expect(Math.abs(a / T - 1)).toBeLessThan(0.06);
    expect(Math.abs(b / a - 1)).toBeLessThan(0.03);
  });

  it("drewno: po 30 min ISO 834 warstwa zwęglona ma ok. 19,5 mm (β₀ = 0,65 mm/min; zwęglone węzły izolują, nie znikają)", () => {
    const c = 0.005;
    const f = new DensityField(60, 8, 8, c);
    f.fillBox(10, 0, 0, 56, 8, 8, "wood");
    const fire = new FireField(f, mats);
    fire.ignite(0.02, 0.02, 0.02, 0.06);
    // Powietrze po lewej (x < 10 komórek): źródło ognia tam; drewno zaczyna się w komórce 10, a zwęglenie liczymy wzdłuż rzędu środkowego.
    for (let i = 0; i < 10; i++) for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) { f.dens[f.idx(i, j, k)] = 0; f.material[f.idx(i, j, k)] = 0; }
    const ch = materialIndex("char");
    for (let s = 0; s < 360; s++) fire.step(5);
    let n = 0;
    for (let i = 10; i < 56; i++) if (f.material[f.idx(i, 4, 4)] === ch) n++;
    const depthMm = n * 5;
    expect(depthMm).toBeGreaterThanOrEqual(0.65 * 19.5);
    expect(depthMm).toBeLessThanOrEqual(1.35 * 19.5);
    // Głębiej drewno jest zimne (izolacja drewna i węgla): węzeł 6 cm od powierzchni zwęglonej poniżej 100 °C.
    expect(fire.temperature(f.idx(10 + n + 12, 4, 4))).toBeLessThan(100);
  });

  it("beton po 60 min ISO 834: ok. 500 °C na głębokości 30 mm, ok. 350 °C na 50 mm, ok. 100 °C na 100 mm (EN 1992-1-2 Annex A, płyta z kruszywem krzemionkowym)", () => {
    const c = 0.005;
    const f = new DensityField(70, 8, 8, c);
    f.fillBox(10, 0, 0, 70, 8, 8, "concrete");
    const fire = new FireField(f, mats);
    fire.ignite(0.02, 0.02, 0.02, 0.06);
    for (let s = 0; s < 720; s++) fire.step(5);
    const at = (d: number) => fire.temperature(f.idx(10 + Math.floor(d / c), 4, 4));
    expect(at(0.03)).toBeGreaterThan(450);
    expect(at(0.03)).toBeLessThan(570);
    expect(at(0.05)).toBeGreaterThan(290);
    expect(at(0.05)).toBeLessThan(400);
    expect(at(0.1)).toBeGreaterThan(70);
    expect(at(0.1)).toBeLessThan(140);
  });

  it("bez źródła ognia pole zostaje w temperaturze otoczenia i nie ma wpisów (zero kosztu)", () => {
    const f = new DensityField(20, 20, 8, 0.01);
    f.fillBox(5, 5, 3, 15, 15, 5, "steel");
    const fire = new FireField(f, mats);
    fire.step(10);
    expect(f.heat!.size).toBe(0);
  });
});

describe("ogień w analizie nośności: wytrzymałość spada z temperaturą (wspólny model przekrojów)", () => {
  // Wspornik stalowy 10×5 cm płasko, 2 m, z klockiem 400 kg na końcu, wyjęty z betonowej ściany (jak w plastic.test.ts).
  const n = (m: number) => Math.round(m / 0.025 / 2) * 2;
  const build = (mat: string, kg: number) => {
    const CELL = 0.025, len = 2.0;
    const f = new DensityField(n(len + 1.4), n(6.0), n(0.8), CELL);
    f.fillBox(1, 1, 1, f.nx - 1, 8, f.nz - 1, "soil");
    const y0 = 8, z0 = n(0.3), root = n(0.3);
    f.fillBox(2, y0, 2, root, y0 + n(4.0), f.nz - 2, "concrete");
    const yA = y0 + n(3.2), x1 = root + n(len);
    f.fillBox(root - 4, yA, z0, x1, yA + n(0.05), z0 + n(0.1), mat);
    const side = n(0.4), hh = Math.max(2, Math.round(kg / 7850 / (0.4 * 0.3) / CELL / 2) * 2);
    f.fillBox(x1 - side, yA + n(0.05), z0 - n(0.1), x1, yA + n(0.05) + hh, z0 + n(0.2), "steel");
    const box = { i0: x1 - 3, j0: yA + n(0.05) + hh - 2, k0: z0 - 2, i1: x1 - 1, j1: yA + n(0.05) + hh, k1: z0 + 2 };
    return { f, box, yA, root, z0, x1 };
  };
  const ratioAt = async (tempC: number, kg: number): Promise<number> => {
    const { detachOverloaded } = await import("../src/world/detach");
    const s = build("steel", kg);
    if (tempC > 20) {
      s.f.heat = new Map();
      for (let k = 0; k < s.f.nz; k++) for (let j = 0; j < s.f.ny; j++) for (let i = 0; i < s.f.nx; i++) {
        const q = s.f.idx(i, j, k);
        if (s.f.dens[q]! >= ISO_D && s.f.material[q] === materialIndex("steel")) s.f.heat.set(q, tempC);
      }
    }
    const res = detachOverloaded(s.f, s.box, mats).filter((r) => r.kind === "fragment");
    const root = res.find((r) => r.kind === "fragment" && (r.neck ?? r.failed)!.load!.mode === "tension");
    if (!root || root.kind !== "fragment") throw new Error("oczekiwano zawiasu");
    return (root.neck ?? root.failed)!.ratio;
  };

  it("wspornik stalowy w 600 °C ma iloraz obciążenia 1/0,47 raza większy niż w 20 °C (EN 1993-1-2: k_y,θ(600 °C) = 0,47)", async () => {
    const cold = await ratioAt(20, 400), hot = await ratioAt(600, 400);
    expect(hot / cold).toBeGreaterThan(1 / 0.47 * 0.93);
    expect(hot / cold).toBeLessThan(1 / 0.47 * 1.07);
    expect(cold).toBeLessThan(1); // w 20 °C trzyma
    expect(hot).toBeGreaterThan(1); // w 600 °C przeciążony (zawias plastyczny lub odpada)
  });
});

describe("AF12: dane materiałów z literatury", () => {
  const steel = mats.get("steel");
  it("stal: k_E,θ osobno od k_y,θ (EN 1993-1-2 tab. 3.1): 600 °C E 31%, f_y 47%; 200 °C E 90%, f_y 100%", () => {
    expect(fireYoungFactor(steel, 600)).toBeCloseTo(0.31, 9);
    expect(fireStrengthFactor(steel, 600)).toBeCloseTo(0.47, 9);
    expect(fireYoungFactor(steel, 200)).toBeCloseTo(0.9, 9);
    expect(fireStrengthFactor(steel, 200)).toBe(1);
  });
  it("stal: c_a(θ) wg EN 1993-1-2 §3.4.1.2 (20 °C ok. 440, 600 °C ok. 760, pik 5000 przy 735 °C, ≥ 900 °C 650 J/(kg·K))", () => {
    expect(specificHeatAt(steel, 20)).toBeCloseTo(440, -1);
    expect(specificHeatAt(steel, 600)).toBeCloseTo(760, -1);
    expect(specificHeatAt(steel, 735)).toBe(5000);
    expect(specificHeatAt(steel, 1000)).toBe(650);
    expect(specificHeatAt(mats.get("concrete"), 500)).toBe(mats.get("concrete")!.fire!.specificHeatJkgK); // bez tabeli: stała
  });
  it("szkło f_c ok. 1000 MPa, g-k MOR 5,2 / 1,8 MPa (ASTM C1396, 1/2″)", () => {
    expect(mats.get("glass")!.compMPa).toBe(1000);
    expect(mats.get("gypsum")!.flexMPa).toBe(5.2);
    expect(mats.get("gypsum")!.crossFlexMPa).toBe(1.8);
  });
});
