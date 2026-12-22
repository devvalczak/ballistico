import { describe, expect, it } from "vitest";
import { TNT_J_PER_KG, airOverpressurePa, connectionSpec, materialMap, reflectedPressurePa, releaseUnderLoad } from "../src/core";
import { AirPanelJob } from "../src/world/airload";
import { DensityField } from "../src/world/field";
import { scanSections } from "../src/world/structure";

const mats = materialMap();
const CELL = 0.025;
const n = (m: number) => Math.round(m / CELL);

describe("połączenia elementów (data/connections.json)", () => {
  it("wpis dla pary jest symetryczny i w jednostkach SI; brak wpisu = słabsze holdMPa, ścinanie 1,5×", () => {
    const a = connectionSpec(mats.get("wood"), mats.get("brick")), b = connectionSpec(mats.get("brick"), mats.get("wood"));
    expect(a).toEqual(b);
    expect(a.tensionPa).toBeGreaterThan(1e3);
    expect(a.tensionPa).toBeLessThan(1e5); // smugłowane łączniki, nie wytrzymałość drewna ani cegły
    const d = connectionSpec(mats.get("fabric"), mats.get("pvc"));
    const hold = Math.min(mats.get("fabric")!.holdMPa ?? 0.3, mats.get("pvc")!.holdMPa ?? 0.3) * 1e6;
    expect(d.tensionPa).toBeCloseTo(hold, 3);
    expect(d.shearPa).toBeCloseTo(1.5 * hold, 3);
  });
  it("mur na zaprawie i spoina stalowa trzymają o rzędy wielkości mocniej niż poszycie na gwoździach", () => {
    const nails = connectionSpec(mats.get("wood"), mats.get("wood")).tensionPa;
    expect(connectionSpec(mats.get("brick"), mats.get("brick")).tensionPa).toBeGreaterThan(50 * nails);
    expect(connectionSpec(mats.get("steel"), mats.get("steel")).tensionPa).toBeGreaterThan(1e4 * nails);
  });
});

describe("oderwanie od podpory pod obciążeniem w czasie", () => {
  const m = 200, cap = 20e3;
  it("siła poniżej nośności (z ciężarem) nic nie rusza, powyżej oderwie", () => {
    expect(releaseUnderLoad(m, () => 15e3, cap, m * 9.81, 0.01, 0.2).released).toBe(false);
    const r = releaseUnderLoad(m, () => 60e3, cap, m * 9.81, 0.01, 0.2);
    expect(r.released).toBe(true);
    expect(r.v).toBeGreaterThan(0);
  });
  it("zbyt krótki impuls nie przesunie masy o poślizg (bezwładność), długi tej samej siły tak", () => {
    const F = 80e3;
    expect(releaseUnderLoad(m, (t) => (t < 0.002 ? F : 0), cap, 0, 0.02, 0.5).released).toBe(false);
    expect(releaseUnderLoad(m, (t) => (t < 0.05 ? F : 0), cap, 0, 0.02, 0.5).released).toBe(true);
  });
  it("słabsze łączniki puszczają wcześniej i przy mniejszym obciążeniu", () => {
    const F = (t: number) => (t < 0.02 ? 30e3 : 0);
    expect(releaseUnderLoad(m, F, 10e3, 0, 0.01, 0.3).released).toBe(true);
    expect(releaseUnderLoad(m, F, 40e3, 0, 0.01, 0.3).released).toBe(false);
  });
});

describe("dach i ściany: połączenia panelu z podporą (airload)", () => {
  /** Pokój 3 × 2,5 m ze ścianami betonowymi 30 cm, okno w froncie, dach z desek 5 cm (materiał `roof`) na koronie ścian. */
  const house = (roof: string): DensityField => {
    const f = new DensityField(n(8), n(4), n(14), CELL);
    f.fillBox(0, 0, 0, n(8), n(0.2), n(14), "soil");
    f.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.4), "concrete");
    f.fillBox(n(2.5), n(0.2), n(9), n(5.5), n(2.7), n(9.4), "concrete");
    f.fillBox(n(2.5), n(0.2), n(6), n(2.8), n(2.7), n(9.4), "concrete");
    f.fillBox(n(5.2), n(0.2), n(6), n(5.5), n(2.7), n(9.4), "concrete");
    f.fillBox(n(2.5), n(2.7), n(6), n(5.5), n(2.75), n(9.4), roof);
    f.fillBox(n(3.25), n(1), n(6), n(4.75), n(2.5), n(6.4), "glass");
    return f;
  };
  const run = (f: DensityField, kg: number, window: boolean, areaM2 = 2.25) => {
    const E = kg * TNT_J_PER_KG, c = { x: 4, y: 1, z: -8 };
    const opening = { center: { x: 4, y: 1.75, z: 6.2 }, areaM2, pressurePa: reflectedPressurePa(airOverpressurePa(E, 14), 1), distance: 14 };
    const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500, openings: window ? [opening] : [] });
    while (!job.done) job.step(1000);
    return job;
  };
  const contacts = (job: AirPanelJob) => (job as unknown as { cands: Array<{ axis: number; contact: () => { tensionPlus: number; tensionMinus: number; blockMinus: boolean; overlap: unknown[] } }> }).cands;

  it("dach na koronie ściany jest trzymany od spodu łącznikami (rozciąganie), a na dół podparty (blokada ściskania)", () => {
    const job = run(house("wood"), 1, true);
    const roof = contacts(job).find((c) => c.axis === 1)!;
    const ct = roof.contact();
    expect(ct.blockMinus).toBe(true); // ruch w dół ściska koronę ściany
    expect(ct.tensionPlus).toBeGreaterThan(5e3);
    expect(ct.tensionPlus).toBeLessThan(2e5);
    expect(ct.overlap.length).toBeGreaterThan(50);
  });

  // 34 kg: przednia ściana 40 cm pęka przy β(a/b) Roarka (AF14: próg 272 kPa; przy dawnym β = 0,5 pękała już od 30 kg); dach odrywa się dopiero z oknem.
  it("ciśnienie wewnątrz unosi dach: puszcza połączenie, a nie płyta; sam podmuch z zewnątrz (bez otworu) dachu nie unosi", () => {
    const f = house("wood");
    expect(run(f, 34, false).hits.filter((h) => h.axis === 1)).toHaveLength(0);
    // Otwór 7,5 m² (okno z drzwiami): przy samym oknie 2,25 m² przednia ściana 40 cm już nie wylatuje (pęka, ale stoi: za mały impuls do
    // przewrócenia), więc nie dokłada otworu, a przez okno ciśnienie wewnątrz nie unosi dachu.
    const hit = run(f, 34, true, 7.5).hits.filter((h) => h.axis === 1);
    expect(hit.length).toBe(1);
    expect(hit[0]!.mode).toBe("polaczenie");
    expect(hit[0]!.nodes()!.length).toBeGreaterThan(20000); // panel razem z zakładką nad koroną ściany
  });

  it("mocniejsze łączniki (dach betonowy na betonie) nie odrywają się od ścian przy tym samym obciążeniu: najwyżej pęka płyta, nie połączenie", () => {
    expect(run(house("concrete"), 34, true, 7.5).hits.filter((h) => h.axis === 1 && h.mode === "polaczenie")).toHaveLength(0);
  });
});

describe("AF12: styki z literatury", () => {
  it("spoina cegła–zaprawa ma f_xk1 = 0,5 MPa (EC6), a szew roboczy beton–beton jest słabszy niż monolit (EN 1992-1-1 §6.2.5, c·f_ctm ≈ 0,6 MPa)", () => {
    expect(connectionSpec(mats.get("brick"), mats.get("mortar")).tensionPa).toBeCloseTo(0.5e6, -3);
    expect(connectionSpec(mats.get("brick"), mats.get("brick")).tensionPa).toBeCloseTo(0.5e6, -3);
    const seam = connectionSpec(mats.get("concrete"), mats.get("concrete")).tensionPa;
    expect(seam).toBeCloseTo(0.6e6, -3);
    expect(seam).toBeLessThan(mats.get("concrete")!.flexMPa! * 1e6 * 0.5);
  });
});

describe("AF6: pręt osadzony w betonie trzyma się przyczepnością na obwodzie × długość zakotwienia", () => {
  // Nadproże betonowe na dwóch słupach, pręt stalowy 5×5 cm wpuszczony w nadproże na L_e, pod nim klocek stalowy.
  const C = 0.025;
  const pull = (embedCells: number, massKg: number) => {
    const f = new DensityField(80, 120, 40, C);
    f.fillBox(1, 1, 1, 79, 10, 39, "soil");
    f.fillBox(5, 10, 12, 13, 110, 28, "concrete");
    f.fillBox(67, 10, 12, 75, 110, 28, "concrete");
    f.fillBox(5, 90, 12, 75, 110, 28, "concrete");
    // Pręt: wycięcie w nadprożu wypełnione stalą (osadzenie), poniżej 0,6 m wolnej długości.
    f.fillBox(39, 66, 19, 41, 90 + embedCells, 21, "steel");
    const side = 16, hb = Math.max(2, Math.round(massKg / (7850 * C ** 3 * side * side)));
    f.fillBox(40 - side / 2, 66 - hb, 20 - side / 2, 40 + side / 2, 66, 20 + side / 2, "steel");
    const mats = materialMap();
    const realKg = 7850 * C ** 3 * side * side * hb;
    const secs = scanSections(f, { i0: 36, j0: 66 - hb, k0: 16, i1: 44, j1: 66 - hb + 2, k1: 24 }, mats, 1e-3, 1, 0, { spanMinRatio: 1e-3 })
      .filter((s) => s.neck.center.y > 80 * C && s.neck.center.y < 95 * C).sort((a, b) => b.neck.ratio - a.neck.ratio);
    return { ratio: secs[0]?.neck.ratio ?? 0, realKg };
  };
  it("L_e 10 cm: nośność ≈ τ_bd·obwód·L_e + czoło (EC2 f_bd 2,25 MPa), ±30%; dwa razy dłuższe osadzenie trzyma ok. dwa razy więcej", () => {
    const spec = connectionSpec(materialMap().get("steel"), materialMap().get("concrete"));
    const a = pull(4, 1500), b = pull(8, 1500);
    const cap = (Le: number) => spec.bondPa * 4 * 0.05 * Le + spec.tensionPa * 0.05 * 0.05;
    const theory = (kg: number, Le: number) => (kg * 9.81) / cap(Le);
    expect(a.ratio / theory(a.realKg, 0.1)).toBeGreaterThan(0.7);
    expect(a.ratio / theory(a.realKg, 0.1)).toBeLessThan(1.3);
    expect(b.ratio / theory(b.realKg, 0.2)).toBeGreaterThan(0.7);
    expect(b.ratio / theory(b.realKg, 0.2)).toBeLessThan(1.3);
  });
});
