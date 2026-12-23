import { describe, expect, it } from "vitest";
import { friedlanderImpulse, rockingCollapseImpulse, plateBeta, reflectedPressurePa, TNT_J_PER_KG, airOverpressurePa, airPositiveDurationS, dynamicLoadFactor, materialMap, plateFailurePa, plateNaturalOmega, friedlanderPa, interiorPressureSeries, plateEquivalentPa, getWarhead } from "../src/core";
import { AirPanelJob, yieldLinePieces } from "../src/world/airload";
import { plasticPlateResponse } from "../src/core/blast";
import { airRoute, blastTransmission } from "../src/world/blast";
import { DamageStore, DensityField, GRAIN, materialIdFromIndex } from "../src/world/field";
const materialIdOf = (f: DensityField, q: number): string => materialIdFromIndex(f.material[q]! || 1);
import { buildBrickWall } from "../src/world/builders";
import { buildUsWall } from "../src/world/scene";
import { buildStreet } from "../src/world/street";

const mats = materialMap();
const CELL = 0.025;
const n = (m: number) => Math.round(m / CELL);

/** Ściana wolnostojąca 3 × 2,5 m (grubość t) wzdłuż x na gruncie; ładunek `d` m przed nią, na wysokości 1 m. */
function setup(build: (f: DensityField) => void): DensityField {
  const f = new DensityField(n(8), n(4), n(14), CELL);
  f.fillBox(0, 0, 0, n(8), n(0.2), n(14), "soil");
  build(f);
  return f;
}
const hitsAt = (f: DensityField, E: number, d: number, shield = 1): ReturnType<typeof run> => run(f, E, d, shield);
function run(f: DensityField, E: number, d: number, shield: number) {
  const c = { x: 4, y: 1, z: 6 + d };
  const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: shield, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500 });
  while (!job.done) job.step(1000);
  return job;
}
/** Największa odległość, z której panel jeszcze wylatuje (bisekcja do 0,25 m; zniszczenie maleje z odległością). */
const maxFailDistance = (f: DensityField, E: number): number => {
  let lo = 0.5, hi = 60;
  if (hitsAt(f, E, lo).hits.length === 0) return 0;
  while (hi - lo > 0.25) { const mid = (lo + hi) / 2; if (hitsAt(f, E, mid).hits.length > 0) lo = mid; else hi = mid; }
  return lo;
};
/** Próg zarysowania (Pa) panelu wykrytego z odległości d. */
const failPaAt = (f: DensityField, E: number, d: number): number => hitsAt(f, E, d).trace[0]!.failPa;
const solid = (build: (f: DensityField) => void) => setup(build);
const E3 = 3 * TNT_J_PER_KG;

describe("fala w powietrzu a panele ścienne", () => {
  it("mur z cegły na zaprawie (26 cm) pęka z bliska, a daleko stoi; próg z płyty swobodnie podpartej i współczynnika dynamicznego", () => {
    const f = solid((g) => buildBrickWall(g, n(2.5), n(0.2), n(6), n(3), n(2.5), n(0.26), false, false));
    const near = hitsAt(f, E3, 2);
    expect(near.hits).toHaveLength(1);
    const h = near.hits[0]!;
    expect(h.thicknessM).toBeGreaterThan(0.2);
    expect(h.thicknessM).toBeLessThan(0.32);
    // Próg to dokładnie plateFailurePa(najsłabsze ogniwo = zaprawa 0,3 MPa) dla rozpiętości 2,5 m, β(a/b) z Roarka (AF14).
    expect(h.failPa).toBeCloseTo(plateFailurePa(0.3e6, h.thicknessM, h.spanM, plateBeta(h.longM, h.spanM)), -2);
    expect(h.equivalentPa).toBeGreaterThanOrEqual(h.failPa);
    expect(hitsAt(f, E3, 80).hits).toHaveLength(0);
    // Z 6 m mur pęka od zginania (p·DLF > próg), ale zarysowany stoi: impuls fali jest mniejszy niż m·√(g·t) potrzebne do przewrócenia
    // (rocking, Doherty i in. 2002). Tabele TNO (rozbiórka domu przy 7 kPa) dotyczą dużych ładunków o długiej fazie dodatniej, tu impuls jest krótki.
    const mid = hitsAt(f, E3, 6);
    expect(mid.hits).toHaveLength(0);
    const tr = mid.trace[0]!;
    expect(tr.equivalentPa).toBeGreaterThanOrEqual(tr.failPa);
    const pr = reflectedPressurePa(airOverpressurePa(E3, tr.distance), 1);
    expect(friedlanderImpulse(pr, airPositiveDurationS(E3, tr.distance))).toBeLessThan(rockingCollapseImpulse(1800 * tr.thicknessM, tr.thicknessM));
  });

  it("ten sam mur z samej cegły (bez słabych spoin) jest wielokrotnie mocniejszy: decyduje najsłabsze ogniwo", () => {
    const weak = solid((g) => buildBrickWall(g, n(2.5), n(0.2), n(6), n(3), n(2.5), n(0.26), false, false));
    const strong = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6) + n(0.26), "brick"));
    expect(failPaAt(strong, E3, 6)).toBeGreaterThan(3 * failPaAt(weak, E3, 6));
  });

  it("beton 20 cm znosi więcej niż cegła na zaprawie; masyw 1 m nie jest płytą i stoi", () => {
    const brick = solid((g) => buildBrickWall(g, n(2.5), n(0.2), n(6), n(3), n(2.5), n(0.2), false, false));
    const conc = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete"));
    expect(failPaAt(conc, E3, 6)).toBeGreaterThan(failPaAt(brick, E3, 6));
    const massive = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(7), "concrete"));
    expect(hitsAt(massive, E3, 4).hits).toHaveLength(0);
  });

  it("osłona (np. przeszkoda na drodze fali) zmniejsza zasięg, a uszkodzenia z pola obniżają próg", () => {
    const f = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete"));
    const d0 = maxFailDistance(f, E3);
    expect(d0).toBeGreaterThan(1);
    expect(hitsAt(f, E3, d0, 0.01).hits).toHaveLength(0);
    const g = solid((q) => q.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete"));
    g.damage = new DamageStore();
    for (let q = 0; q < g.density.length; q++) g.damage.set(q, 200); // pęknięty beton
    expect(failPaAt(g, E3, 6)).toBeLessThan(failPaAt(f, E3, 6));
  });

  it("większy ładunek sięga dalej (skalowanie ok. ∛E), a ciśnienie zastępcze to p·DLF z odbiciem", () => {
    const f = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete"));
    const d1 = maxFailDistance(f, E3), d8 = maxFailDistance(f, 8 * E3);
    // Zasięg ograniczony impulsem rośnie szybciej niż ∛E (impuls blisko ładunku spada z odległością szybciej niż ciśnienie skalowane).
    expect(d8 / d1).toBeGreaterThan(1.4);
    expect(d8 / d1).toBeLessThan(4.5);
    const h = hitsAt(f, E3, 1.5).hits[0]!;
    expect(h.pressurePa).toBeLessThanOrEqual(reflectedPressurePa(airOverpressurePa(E3, h.distance), 1) * 1.001);
    expect(h.equivalentPa).toBeCloseTo(h.pressurePa * h.dlf, 0);
  });
});

describe("kolejność pracy analizy paneli (D8)", () => {
  it("pękający panel tuż przy ładunku jest zgłaszany przed zebraniem dalekiego zasięgu (pierwszy przebieg 3 m), a końcowy wynik się nie zmienia", () => {
    // Bliska ściana betonowa 10 cm 2 m od ładunku i dużo dalekiego materiału (ściany co 2 m do 30 m), który trzeba przejrzeć przed końcem analizy.
    const f = new DensityField(n(40), n(4), n(40), CELL);
    f.fillBox(0, 0, 0, n(40), n(0.2), n(40), "soil");
    f.fillBox(n(2), n(0.2), n(7), n(6), n(2.7), n(7.1), "concrete");
    for (let x = 10; x < 38; x += 2) f.fillBox(n(x), n(0.2), n(2), n(x + 0.2), n(2.7), n(38), "brick");
    const c = { x: 4, y: 1, z: 9 };
    const job = new AirPanelJob(f, mats, c, E3, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500 });
    let steps = 0, first = -1;
    const g = (job as unknown as { gen: Generator }).gen;
    while (!g.next().done) { steps++; if (first < 0 && job.hits.length > 0) first = steps; }
    expect(job.hits.some((h) => h.materialId === "concrete")).toBe(true);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.25 * steps);
  });
});

describe("analiza paneli na żywym polu (gra wycina panel w trakcie)", () => {
  it("panel L12 (beton 10 cm, 1 kg TNT z 2 m) wycięty po zgłoszeniu nie pęka drugi raz z przebiegów zebranych przed wycięciem", async () => {
    const { L12 } = await import("../src/world/levels/l12");
    const built = L12.build("concrete", { mat: "concrete", tCm: 10, kg: 1, distance: 2 }); // jak e2e L12 (LEVEL_DEFAULTS.l12, 2 m)
    const bl = built.blast!, c = bl.pos;
    // Jak gra: zgłoszony panel znika z pola (wycięcie ciała) kilka klatek po zgłoszeniu (dojście fali, kolejka etapów), a analiza idzie dalej na tym polu.
    const counts: number[] = [];
    for (const delay of Array.from({ length: 60 }, (_, i) => i * 3)) {
      const f = L12.build("concrete", { mat: "concrete", tCm: 10, kg: 1, distance: 2 }).field;
      const job = new AirPanelJob(f, mats, c, bl.energyJ, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, bl.energyJ), c, to, (len) => airOverpressurePa(bl.energyJ, len)));
      const g = (job as unknown as { gen: Generator }).gen;
      const due: Array<{ at: number; i: number }> = [];
      let steps = 0, taken = 0;
      while (!g.next().done) {
        steps++;
        for (; taken < job.hits.length; taken++) due.push({ at: steps + delay, i: taken });
        for (const d of due.filter((x) => x.at === steps)) for (const q of job.hits[d.i]!.nodes() ?? []) f.density[q] = 0;
      }
      counts.push(job.hits.length);
    }
    expect(counts).toEqual(counts.map(() => 1));
  });
});

describe("stropy i dachy pod falą (panele poziome)", () => {
  /** Płyta (materiał, grubość, słoje) na dwóch ścianach betonowych z = 6 i 9 m; ładunek 8 m przed pierwszą ścianą. */
  const slabField = (mat: string, thick: number, grain = 0): DensityField => setup((g) => {
    g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete");
    g.fillBox(n(2.5), n(0.2), n(9), n(5.5), n(2.7), n(9.2), "concrete");
    g.fillBox(n(2.5), n(2.7), n(6), n(5.5), n(2.7) + n(thick), n(9.2), mat, grain as never);
  });
  const slabHits = (f: DensityField, E: number, d: number) => {
    const c = { x: 4, y: 1, z: 6 - d };
    const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500 });
    while (!job.done) job.step(1000);
    return job;
  };

  it("płyta żelbetowa 15 cm na dwóch ścianach jest panelem poziomym o progu z płyty podpartej (rozpiętość między ścianami)", () => {
    const f = slabField("concrete", 0.15);
    const job = slabHits(f, 8 * E3, 8);
    const horizontal = job.trace.filter((t) => t.axis === 1);
    expect(horizontal.length).toBeGreaterThan(0);
    const t = horizontal[0]!;
    expect(t.spanM).toBeGreaterThan(2.5);
    expect(t.spanM).toBeLessThan(3.2);
    // Oparta na dwóch ścianach (dwie krawędzie wolne): pas jednokierunkowy, β = 0,75 (Roark, płyta nieskończenie długa), nie płyta na obwodzie.
    expect(t.failPa).toBeCloseTo(plateFailurePa(3e6, t.thicknessM, t.spanM, 0.75), -2);
  });

  it("płyta leżąca na gruncie (fundament, jezdnia) jest podparta ciągle i nie jest panelem", () => {
    const f = setup((g) => g.fillBox(n(1), n(0.2), n(5), n(7), n(0.35), n(10), "concrete"));
    const job = slabHits(f, 50 * E3, 8);
    expect(job.trace.filter((t) => t.axis === 1)).toHaveLength(0);
    expect(job.hits.filter((h) => h.axis === 1)).toHaveLength(0);
  });

  it("deski dachu rozpięte w poprzek słojów są o rząd słabsze niż rozpięte wzdłuż słojów (kierunek słojów wchodzi do wytrzymałości)", () => {
    // Krótsza rozpiętość to z (2,8 m między ścianami; x = 3 m): słoje wzdłuż z leżą wzdłuż rozpiętości, wzdłuż x w poprzek.
    const along = slabHits(slabField("wood", 0.05, GRAIN.z), 8 * E3, 8).trace.find((t) => t.axis === 1)!;
    const across = slabHits(slabField("wood", 0.05, GRAIN.x), 8 * E3, 8).trace.find((t) => t.axis === 1)!;
    expect(along).toBeDefined();
    expect(across).toBeDefined();
    expect(across.failPa).toBeLessThan(along.failPa / 5);
  });

  it("mocny strop nie pęka od słabej fali, a ten sam strop z bliska pęka; hit niesie oś pionową", () => {
    const f = slabField("wood", 0.05, GRAIN.z);
    expect(slabHits(f, E3 / 8, 40).hits.filter((h) => h.axis === 1)).toHaveLength(0);
    const near = slabHits(f, 8 * E3, 3).hits.filter((h) => h.axis === 1);
    expect(near.length).toBeGreaterThan(0);
    expect(near[0]!.nodes()!.length).toBeGreaterThan(1000);
  });
});

// Zgłoszenie 2026-12-23 (logs/ 19:09): PG-7 wewnątrz domu na ulicy podniósł cały dach. Dach dwuspadowy jest w polu schodkowy (deskowanie
// 15 cm, ok. 27°), a analiza paneli szukała jego warstwy na jednej wysokości: w wierszu widziała materiał co kilka komórek i przęsło 0,03 m,
// próg zginania 84 MPa, więc dach nie pękał nigdy, tylko po zerwaniu połączeń odlatywał w całości (jedna bryła 5,4 t).
describe("dach pochyły jest płytą o rozpiętości między ścianami (warstwa szukana w każdej kolumnie)", () => {
  it("dach domu na ulicy: rozpiętość 3,6 m, pęka od zginania na części, a nie jako jedna bryła po połączeniach", () => {
    const f = buildStreet();
    const wh = getWarhead("pg7");
    const c = { x: 16.87, y: 1.97, z: 4.31 }; // punkt detonacji z logu gry
    const E = wh.blastEnergyJ * (wh.airBlastFraction ?? 1);
    const job = new AirPanelJob(f, mats, c, E, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, E), c, to, (len) => airOverpressurePa(E, len)));
    while (!job.done) job.step(1e5);
    const roof = job.trace.find((t) => t.axis === 1 && t.materialId === "wood" && t.longM > 4.5 && t.distance < 3)!;
    expect(roof).toBeDefined();
    expect(roof.spanM).toBeGreaterThan(3); // przed poprawką 0,025 m
    expect(roof.failPa).toBeLessThan(20e3); // przed poprawką 84 MPa
    const hit = job.hits.find((h) => h.axis === 1 && h.materialId === "wood" && h.spanM > 3)!;
    expect(hit).toBeDefined();
    expect(hit.mode).toBe("plyta");
  }, 60_000);
});

describe("czysta fizyka fali: czas fazy dodatniej i obciążenie dynamiczne płyty", () => {
  it("czas trwania rośnie z odległością i ładunkiem (ok. ∛W) i jest rzędu milisekund", () => {
    const t5 = airPositiveDurationS(E3, 5), t20 = airPositiveDurationS(E3, 20);
    expect(t5).toBeGreaterThan(0.001);
    expect(t20).toBeLessThan(0.02);
    expect(t20).toBeGreaterThan(t5);
    expect(airPositiveDurationS(8 * E3, 10) / airPositiveDurationS(E3, 5)).toBeCloseTo(2, 1);
  });
  it("impuls krótki względem okresu płyty działa słabiej niż obciążenie statyczne, a długi do 2×", () => {
    const w = plateNaturalOmega(15e9, 1800, 0.26, 3, 2.5);
    expect(w).toBeGreaterThan(200);
    expect(w).toBeLessThan(2000);
    expect(dynamicLoadFactor(w, 0.0005)).toBeLessThan(1);
    expect(dynamicLoadFactor(w, 1)).toBe(2);
  });
});

describe("ciśnienie wewnątrz (rdzeń)", () => {
  it("odpowiedź płyty zgadza się z współczynnikiem dynamicznym: impuls krótki ≈ ω·t_d/2, długi → do 2", () => {
    const peak = 20e3;
    for (const [omega, td] of [[50, 0.004], [2000, 0.02]] as const) {
      const eq = plateEquivalentPa(omega, (t) => friedlanderPa(peak, td, t), Math.max(0.05, 6 / omega * 3));
      const dlf = eq / peak;
      const ref = dynamicLoadFactor(omega, td);
      expect(dlf).toBeGreaterThan(ref * 0.4);
      expect(dlf).toBeLessThan(ref * 1.6);
    }
  });
  it("większa kubatura = mniejsze ciśnienie wewnątrz; większy otwór = większe; zamknięte pomieszczenie bez otworu zostaje 0", () => {
    const op = { areaM2: 1, openS: 0, peakPa: 30e3, durationS: 0.005, arrivalS: 0 };
    const peak = (v: number, a: number) => Math.max(...interiorPressureSeries(v, a > 0 ? [{ ...op, areaM2: a }] : [], 1e-5, 0.03));
    expect(peak(30, 0)).toBe(0);
    expect(peak(300, 1)).toBeLessThan(peak(30, 1));
    expect(peak(30, 0.2)).toBeLessThan(peak(30, 2));
    expect(peak(30, 2)).toBeLessThanOrEqual(30e3);
  });
});

describe("ciśnienie wewnątrz pomieszczenia (panele)", () => {
  /** Zamknięty pokój 3 × 2,5 m, ściana frontowa z oknem (szkło w polu); tylna ściana osłonięta od fali zewnętrznej. */
  const roomField = (): DensityField => setup((g) => {
    g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.5), "concrete");
    g.fillBox(n(2.5), n(0.2), n(9), n(5.5), n(2.7), n(9.1), "brick");
    g.fillBox(n(2.5), n(0.2), n(6), n(2.8), n(2.7), n(9.1), "concrete");
    g.fillBox(n(5.2), n(0.2), n(6), n(5.5), n(2.7), n(9.1), "concrete");
    g.fillBox(n(2.5), n(2.7), n(6), n(5.5), n(3.1), n(9.1), "concrete");
    g.fillBox(n(3.25), n(1), n(6), n(4.75), n(2.5), n(6.5), "glass");
  });
  const run2 = (withWindow: boolean) => {
    const f = roomField();
    const c = { x: 4, y: 1, z: -6 };
    const E = 12 * TNT_J_PER_KG;
    const opening = { center: { x: 4, y: 1.75, z: 6.2 }, areaM2: 2.25, pressurePa: 2 * airOverpressurePa(E, 12), distance: 12 };
    const job = new AirPanelJob(f, mats, c, E, (to) => ({ t: to.z > 6.6 ? 0 : 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500, openings: withWindow ? [opening] : [] });
    while (!job.done) job.step(1000);
    return job;
  };

  it("zbita szyba napełnia zamknięty pokój i wypycha osłoniętą tylną ścianę; bez otworu ściana stoi", () => {
    const closed = run2(false);
    expect(closed.rooms).toHaveLength(0);
    expect(closed.hits.filter((h) => h.center.z > 8.9)).toHaveLength(0);
    const open = run2(true);
    expect(open.rooms.length).toBeGreaterThan(0);
    const room = open.rooms[0]!;
    expect(room.volumeM3).toBeGreaterThan(10);
    expect(room.volumeM3).toBeLessThan(25);
    expect(room.peakPa).toBeGreaterThan(5e3);
    expect(open.hits.filter((h) => h.center.z > 8.9).length).toBeGreaterThan(0);
  });
});

describe("panel pod falą z prawdziwą drogą fali (osłanianie terenem)", () => {
  it("wolnostojąca ściana nie osłania sama siebie: droga fali liczy się do jej lica, więc ta sama ściana pęka z tą drogą co ze stałą przepuszczalnością", () => {
    const f = setup((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.1), "concrete"));
    const c = { x: 4, y: 1, z: 4.5 };
    const E = 1 * TNT_J_PER_KG;
    const real = new AirPanelJob(f, mats, c, E, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, E), c, to, (len) => airOverpressurePa(E, len)), { maxRangeM: 60, minPa: 500 });
    while (!real.done) real.step(1000);
    const flat = new AirPanelJob(f, mats, c, E, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500 });
    while (!flat.done) flat.step(1000);
    expect(flat.hits).toHaveLength(1);
    expect(real.hits).toHaveLength(1);
    // Lico tylne dostaje falę objazdem krawędzi z osłonięciem wg drogi, więc obie wersje różnią się o kilka procent (samoosłonięcie dałoby ok. 0).
    expect(Math.abs(real.hits[0]!.equivalentPa / flat.hits[0]!.equivalentPa - 1)).toBeLessThan(0.05);
  });
  it("ściana za inną ścianą (osłona) nadal jest osłonięta", () => {
    const f = setup((g) => { g.fillBox(n(0), n(0.2), n(4), n(8), n(3.5), n(4.3), "concrete"); g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.1), "concrete"); });
    const c = { x: 4, y: 1, z: 2 };
    const E = 1 * TNT_J_PER_KG;
    const real = new AirPanelJob(f, mats, c, E, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, E), c, to, (len) => airOverpressurePa(E, len)), { maxRangeM: 60, minPa: 500 });
    while (!real.done) real.step(1000);
    const behind = real.trace.find((t) => t.distance > 3.5);
    expect(behind === undefined || behind.equivalentPa < behind.failPa).toBe(true);
  });
});

describe("przewrócenie zarysowanej ściany (rocking, Doherty i in. 2002)", () => {
  it("impuls do przewrócenia I = m·√(g·t): mur 20 cm (360 kg/m²) ok. 504 Pa·s, grubsza ściana wymaga więcej; impuls Friedlandera = P·t_d/e", () => {
    expect(rockingCollapseImpulse(360, 0.2)).toBeCloseTo(504, -1);
    expect(rockingCollapseImpulse(1800 * 0.4, 0.4)).toBeGreaterThan(2.5 * rockingCollapseImpulse(360, 0.2));
    expect(friedlanderImpulse(100e3, 0.002)).toBeCloseTo(73.6, 0);
  });
});

describe("zerwany panel rozpada się wzdłuż linii załomów (Johansen)", () => {
  it("płyta 3 × 2,5 m podparta na obwodzie: dwa trójkąty przy krótszych bokach (b²/4 = 1,56 m² każdy) i dwa trapezy (a·b/2 − b²/4 = 2,19 m²)", () => {
    const f = solid((g) => g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete"));
    const h = hitsAt(f, E3, 1).hits[0]!;
    expect(h.mode).toBe("plyta");
    const nodes = h.nodes()!;
    const parts = yieldLinePieces(f, nodes, h.axis, mats).map((p) => p.length / nodes.length).sort((a, b) => a - b);
    expect(parts).toHaveLength(4);
    const tri = 2.5 ** 2 / 4 / 7.5, trap = (7.5 / 2 - 2.5 ** 2 / 4) / 7.5;
    expect(parts[0]!).toBeCloseTo(tri, 1);
    expect(parts[1]!).toBeCloseTo(tri, 1);
    expect(parts[2]!).toBeCloseTo(trap, 1);
    expect(parts[3]!).toBeCloseTo(trap, 1);
  });
});

describe("linia załomu zależy od materiału (ten sam podział, bez wyjątków)", () => {
  // Panel 3 × 2,5 m w płaszczyźnie xy (normalna z), węzły = cały prostopadłościan.
  const panel = (build: (f: DensityField) => void): { f: DensityField; nodes: number[] } => {
    const f = new DensityField(n(4), n(3), n(1), CELL);
    build(f);
    const nodes: number[] = [];
    for (let q = 0; q < f.density.length; q++) if (f.density[q]! >= 0.5) nodes.push(q);
    return { f, nodes };
  };
  it("stal (ciągliwa): linie załomów to przeguby plastyczne, płyta zostaje jednym kawałkiem (Menkes i Opat 1973: ugięcie albo oderwanie od podpór w całości)", () => {
    const { f, nodes } = panel((g) => g.fillBox(n(0.5), n(0.25), 0, n(3.5), n(2.75), 1, "steel"));
    const parts = yieldLinePieces(f, nodes, 2, mats);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.length).toBe(nodes.length);
  });
  it("drewno ze słojami pionowo (ortotropia, twierdzenie afiniczne Johansena): grzbiet w poprzek włókien, górna i dolna połowa, końcówki małe", () => {
    const { f, nodes } = panel((g) => g.fillBox(n(0.5), n(0.25), 0, n(3.5), n(2.75), 2, "wood", GRAIN.y));
    const parts = yieldLinePieces(f, nodes, 2, mats).map((p) => p.length / nodes.length).sort((a, b) => b - a);
    // Zbrojenie poziome (w poprzek włókien) 2,5 MPa, pionowe 45 MPa: izotropowy odpowiednik ma szerokość wydłużoną do 3/√(2,5/45) = 12,7 m przy
    // wysokości 2,5 m (MIT 1.054 Outline 11: praca m_x·θ_x·y₀ + m_y·θ_y·x₀). Grzbiet poziomy w połowie wysokości; trójkąty przy bokach po
    // b²/4 / (a'·b) = 1,56/31,8 ≈ 5%, górny i dolny trapez razem ok. 90% (deski pionowe pękają jak belki: poziomo, w połowie rozpiętości).
    expect(parts[0]! + parts[1]!).toBeCloseTo(0.9, 1);
    expect(parts[1]!).toBeGreaterThan(0.4);
    // Każdy z dwóch dużych kawałków to pas poziomy: rozciąga się na prawie całą szerokość, a wysoki na ok. połowę.
    for (const p of yieldLinePieces(f, nodes, 2, mats).sort((a, b) => b.length - a.length).slice(0, 2)) {
      let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
      for (const q of p) { const j = Math.floor(q / f.nx) % f.ny, i = q % f.nx; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
      expect((i1 - i0 + 1) * CELL).toBeGreaterThan(2.8);
      expect((j1 - j0 + 1) * CELL).toBeLessThan(1.4);
    }
  });
  it("ściana szkieletowa USA (słupki pionowe co 40 cm): pęka poziomo przez słupki, nie pionowo wzdłuż nich (Lacroix i Doudak 2013: zginanie słupków)", () => {
    const f = new DensityField(n(3), n(3), 8, CELL);
    buildUsWall(f, 4, 4, 1, 80, 100);
    const nodes: number[] = [];
    for (let q = 0; q < f.density.length; q++) if (f.density[q]! >= 0.5) nodes.push(q);
    const parts = yieldLinePieces(f, nodes, 2, mats).sort((a, b) => b.length - a.length);
    for (const p of parts.slice(0, 2)) {
      let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
      for (const q of p) { const j = Math.floor(q / f.nx) % f.ny, i = q % f.nx; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
      expect(i1 - i0 + 1).toBeGreaterThan(70); // prawie cała szerokość (80 komórek)
      expect(j1 - j0 + 1).toBeLessThan(60); // ok. połowa wysokości (100 komórek)
    }
  });
  it("mur z cegieł na zaprawie: pęknięcia idą spoinami (schodkowo, EN 1996-1-1), żadna cegła nie jest przecięta", () => {
    const f = new DensityField(n(4), n(3), n(1), CELL);
    buildBrickWall(f, n(0.5), n(0.25), 0, n(3), n(2.5), n(0.2), false, false);
    const nodes: number[] = [];
    for (let q = 0; q < f.density.length; q++) if (f.density[q]! >= 0.5) nodes.push(q);
    const parts = yieldLinePieces(f, nodes, 2, mats);
    expect(parts.length).toBe(4);
    const pieceOf = new Map<number, number>();
    parts.forEach((p, i) => { for (const q of p) pieceOf.set(q, i); });
    // Sąsiednie węzły cegły (ten sam materiał „brick”) zawsze w tej samej części.
    let cut = 0, pairs = 0;
    for (const q of nodes) {
      if (materialIdOf(f, q) !== "brick") continue;
      for (const st of [1, f.nx, f.nx * f.ny]) {
        const r = q + st;
        if (!pieceOf.has(r) || materialIdOf(f, r) !== "brick") continue;
        pairs++;
        if (pieceOf.get(q) !== pieceOf.get(r)) cut++;
      }
    }
    expect(pairs).toBeGreaterThan(1000);
    expect(cut).toBe(0);
  });
});

// Płyty ciągliwe (stal, żelbet z przeważającą stalą) po przekroczeniu nośności płyną plastycznie i odpadają dopiero po przekroczeniu granicznego
// obrotu podpory: PDC-TR-06-08 (żelbet: 2° umiarkowane, 5° ciężkie, 10° zniszczenie niebezpieczne), UFC 3-340-02 (stal: 12°). Dawniej płyta
// ciągliwa nie odpadała od zginania nigdy (tylko przez połączenia), więc nawet tona TNT obok stalowego stropu go nie zrywała.
describe("płyta ciągliwa: odpowiedź sprężysto-plastyczna i granica obrotu podpory", () => {
  it("impuls krótki: ugięcie maksymalne z bilansu energii I²/(2m) = r_u·(y_m − y_e/2) (Biggs 1964)", () => {
    const omega = 100, ru = 1e4, m = 50, p0 = 3e5, td = 1e-3; // I = 300 Pa·s, ω·t_d = 0,1
    const r = plasticPlateResponse(omega, (t) => (t < td ? p0 : 0), 0.2, ru, m, Infinity, td);
    const I = p0 * td, ue = ru / omega ** 2;
    const ym = (I * I / (2 * ru) + ue / 2) / m;
    expect(r.maxDeflM).toBeGreaterThan(ym * 0.93);
    expect(r.maxDeflM).toBeLessThan(ym * 1.07);
    expect(r.failS).toBe(Infinity);
    // Ta sama płyta z granicą ugięcia poniżej y_m zawodzi, a czas zawiedzenia leży w fazie plastycznej.
    const lim = plasticPlateResponse(omega, (t) => (t < td ? p0 : 0), 0.2, ru, m, ym / 2, td);
    expect(lim.failS).toBeLessThan(0.2);
  });

  const n0 = (m: number) => Math.round(m / CELL);
  const steelSlab = (): DensityField => setup((g) => {
    g.fillBox(n(2.5), n(0.2), n(6), n(5.5), n(2.7), n(6.2), "concrete");
    g.fillBox(n(2.5), n(0.2), n(9), n(5.5), n(2.7), n(9.2), "concrete");
    g.fillBox(n(2.5), n(2.7), n(6), n(5.5), n(2.75), n(9.2), "steel");
  });
  const slab = (kg: number, d: number) => {
    const f = steelSlab(), c = { x: 4, y: 1, z: 6 - d };
    const job = new AirPanelJob(f, mats, c, kg * TNT_J_PER_KG, (to) => ({ t: 1, length: Math.hypot(to.x - c.x, to.y - c.y, to.z - c.z) }), { maxRangeM: 60, minPa: 500 });
    while (!job.done) job.step(1000);
    return { t: job.trace.find((t) => t.axis === 1)!, hits: job.hits.filter((h) => h.axis === 1), bends: job.bends.filter((x) => x.axis === 1), f };
  };
  it("strop stalowy 5 cm (rozpiętość 2,9 m): 30 kg TNT z 1 m ugina go trwale o kilka stopni i zostaje, 1 t z 2 m przekracza 12° i odpada", () => {
    const bend = slab(30, 1);
    expect(bend.t.equivalentPa).toBeGreaterThan(bend.t.failPa); // przekroczona nośność sprężysta: płynie plastycznie
    expect(bend.t.rotationDeg).toBeGreaterThan(1);
    expect(bend.t.rotationDeg).toBeLessThan(12);
    expect(bend.hits.filter((h) => h.mode === "plyta")).toHaveLength(0);
    // Ugięcie trwałe = ugięcie maksymalne minus sprężyste (Biggs): mniejsze niż maksymalne z obrotu, dodatnie; płyta zerwana go nie ma.
    expect(bend.bends).toHaveLength(1);
    const ymax = (bend.t.spanM / 2) * Math.tan((bend.t.rotationDeg * Math.PI) / 180);
    expect(bend.bends[0]!.permanentM).toBeGreaterThan(0.3 * ymax);
    expect(bend.bends[0]!.permanentM).toBeLessThan(ymax);
    expect(bend.bends[0]!.dir).toBe(-1); // kierunek obciążenia panelu poziomego w modelu (`uw`): w dół
    // Zastosowane do pola (jak w grze, `DensityField.warp`): środek płyty przesuwa się, podpory nie.
    const bd = bend.bends[0]!, fy = (y: number) => { let n = 0; for (let k = n0(bd.center.z); k <= n0(bd.center.z); k++) for (let j = 0; j < bend.f.ny; j++) if (bend.f.density[bend.f.idx(n0(bd.center.x), j, k)]! >= 0.5) n += j; return n; };
    const before = fy(0);
    bend.f.warp(bd.center.x, bd.center.y, bd.center.z, bd.radiusM, 0, bd.dir * bd.permanentM, 0);
    expect(fy(0)).not.toBe(before);
    const blow = slab(1000, 2);
    expect(blow.t.rotationDeg).toBeGreaterThan(12);
    expect(blow.hits.some((h) => h.mode === "plyta")).toBe(true);
  });
});
