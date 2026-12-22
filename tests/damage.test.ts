import { describe, expect, it } from "vitest";
import { getWarhead, materialMap, sectionCheck } from "../src/core";
import { BlastJob } from "../src/world/blast";
import { detachFloating } from "../src/world/detach";
import { DensityField, ISO, materialIndex } from "../src/world/field";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const E = 1.5e6; // ładunek próbny 1,5 MJ (ok. 0,36 kg TNT): testy mechanizmu krateru, nie głowicy PG-7 (jej energia w data/warheads.json, AF16; skala krateru AF17)
const run = (f: DensityField, x: number, y: number, z: number) => {
  const job = new BlastJob(f, mats, x, y, z, E);
  while (!job.done) job.step(Infinity);
  return job;
};

describe("uszkodzenie materiału (pole damage)", () => {
  it("uszkodzenie obniża wytrzymałość przekroju w tym samym kryterium", () => {
    const m = mats.get("concrete")!;
    const load = { axial: 0, shear: 0, moment: 400 };
    const a = sectionCheck(m, 0, { x: 0, y: 1, z: 0 }, 0.01, 0.1, load);
    const b = sectionCheck(m, 0, { x: 0, y: 1, z: 0 }, 0.01, 0.1, load, undefined, 0.8);
    expect(b.ratio).toBeGreaterThan(a.ratio * 3);
  });
  it("wybuch zostawia gradient uszkodzeń wokół krateru, malejący z odległością", () => {
    const f = new DensityField(160, 100, 80, CELL);
    f.fillBox(0, 0, 40, 160, 100, 48, "concrete");
    const job = run(f, 2.0, 1.25, 40 * CELL - CELL);
    expect(job.damaged).toBeGreaterThan(500);
    // Wzdłuż lica od krawędzi krateru: uszkodzenie największe przy krawędzi, dalej maleje do zera (strefa spękań nie sięga metrów).
    const at = (d: number) => f.getDamage(f.idx(80 + d, 50, 40));
    let d0 = 0;
    while (d0 < 60 && f.density[f.idx(80 + d0, 50, 40)]! < 0.5) d0++;
    expect(at(d0)).toBeGreaterThan(0);
    expect(at(d0)).toBeGreaterThan(at(d0 + 10));
    expect(at(d0 + 30)).toBe(0);
  });
  it("odprysk od tyłu: cienka ściana traci materiał na tylnej powierzchni", () => {
    const f = new DensityField(160, 100, 80, CELL);
    f.fillBox(0, 0, 40, 160, 100, 46, "concrete"); // 15 cm: grubość porównywalna z kraterem
    const job = run(f, 2.0, 1.25, 40 * CELL - CELL);
    expect(job.spalled).toBeGreaterThan(0);
  });
});

describe("wybuch przyrostowy w zmieniającym się świecie", () => {
  it("węzły usunięte w trakcie wybuchu (jak kruszenie czy odrywanie) nie powodują błędu", () => {
    const f = new DensityField(160, 100, 80, CELL);
    f.fillBox(0, 0, 40, 160, 100, 46, "concrete");
    const job = new BlastJob(f, mats, 2.0, 1.25, 40 * CELL - CELL, E);
    let n = 0;
    while (!job.done) {
      job.step(0.5);
      // Świat zmienia się między krokami: usuwamy część bryły dokładnie tak jak removeFromWorld (gęstość, materiał, uszkodzenie).
      if (++n % 2 === 0) {
        for (let k = 41; k < 46; k++)
          for (let j = 40; j < 60; j++)
            for (let i = 70 + n; i < 80 + n && i < 160; i++) {
              const q = f.idx(i, j, k);
              f.density[q] = 0; f.material[q] = 0; f.grain.set(q, 0);
              if (f.damage) f.damage.set(q, 0);
            }
      }
    }
    expect(job.done).toBe(true);
  });
});

describe("mur z cegieł na zaprawie", () => {
  it("nieuszkodzony domek jest stabilny, a trafienie robi wyłom bez odrywania dużych płyt", () => {
    const f = buildRangeLab();
    const { ix, iz } = HOUSE_ORIGIN();
    const brick = materialIndex("brick");
    const job = run(f, (ix + 60) * CELL, 1.3, iz * CELL - CELL);
    expect(job.pulverized).toBeGreaterThan(500); // zaprawa (słabe spoiny) rozpada się dalej niż cegła
    const b = job.result().bounds!;
    const found = detachFloating(f, b, mats).filter((r) => r.kind === "fragment");
    // Dawniej oczekiwane > 3 luźne cegły: dawał je zasięg spękań 1,5–2 m (kryterium energii, błędne). Luźne cegły na krawędzi wyłomu: TASKS „wyłom”.
    for (const r of found) if (r.kind === "fragment") expect(r.fragment.mass).toBeLessThan(40); // cegły, nie płyty
    let intactBricks = 0;
    for (let i = ix; i < ix + 160; i++) if (f.density[f.idx(i, 20, iz + 4)]! >= ISO && f.material[f.idx(i, 20, iz + 4)] === brick) intactBricks++;
    expect(intactBricks).toBeGreaterThan(50);
  });
});

describe("odrywanie warstwami (rozkład na klatki)", () => {
  it("szukanie w kolejnych warstwach daje te same bryły co jedno szukanie (bryła przecinająca warstwy wycinana raz)", () => {
    const build = () => {
      const f = new DensityField(100, 60, 60, CELL);
      f.fillBox(0, 0, 0, 100, 4, 60, "concrete"); // fundament
      f.fillBox(40, 10, 20, 80, 18, 28, "brick"); // długa wisząca belka, przecina warstwy
      f.fillBox(10, 10, 40, 18, 18, 48, "brick"); // druga, krótka
      return f;
    };
    const whole = { i0: 0, j0: 0, k0: 0, i1: 99, j1: 59, k1: 59 };
    const mass = (rs: ReturnType<typeof detachFloating>) => rs.reduce((a, r) => a + (r.kind === "fragment" ? r.fragment.mass : 0), 0);
    const once = detachFloating(build(), whole, mats).filter((r) => r.kind === "fragment");
    const f = build();
    const sliced = [];
    for (let i = 0; i < 100; i += 20) sliced.push(...detachFloating(f, { ...whole, i0: i, i1: i + 19 }, mats).filter((r) => r.kind === "fragment"));
    expect(sliced.length).toBe(once.length);
    expect(mass(sliced)).toBeCloseTo(mass(once), 3);
  });
});

describe("DamageStore: uszkodzenia w stronach", () => {
  it("nie alokuje pamięci dla zer, a niezerowy zapis dotyka tylko jednej strony", async () => {
    const { DamageStore } = await import("../src/world/field");
    const d = new DamageStore();
    d.set(5, 0);
    d.set(3_000_000, 0);
    expect(d.pageCount).toBe(0);
    expect(d.get(123456789)).toBe(0);
    d.set(3_000_000, 200);
    d.set(3_000_001, 40);
    expect(d.pageCount).toBe(1);
    expect(d.get(3_000_000)).toBe(200);
    expect(d.get(3_000_001)).toBe(40);
    expect(d.get(3_000_002)).toBe(0);
    d.set(3_000_000, 0);
    expect(d.get(3_000_000)).toBe(0);
  });

  it("pole po jednym uszkodzeniu trzyma jedną stronę, nie tablicę rozmiaru pola", async () => {
    const { DensityField } = await import("../src/world/field");
    const f = new DensityField(200, 100, 200, 0.05);
    f.raiseDamage(f.idx(100, 50, 100), 0.5);
    expect(f.damage!.pageCount).toBe(1);
    expect(f.getDamage(f.idx(100, 50, 100))).toBeCloseTo(0.5, 2);
    expect(f.getDamage(f.idx(0, 0, 0))).toBe(0);
  });
});

describe("ByteStore: słoje w stronach", () => {
  it("pole bez drewna nie alokuje stron słojów, a słoje drewna odczytują się tak jak zapisane", async () => {
    const { DensityField, GRAIN } = await import("../src/world/field");
    const f = new DensityField(200, 100, 200, 0.05);
    f.fillBox(0, 0, 0, 200, 4, 200, "concrete"); // beton: słoje 0, bez stron
    expect(f.grain.pageCount).toBe(0);
    f.fillBox(10, 10, 10, 30, 20, 20, "wood", GRAIN.z);
    expect(f.grain.pageCount).toBeGreaterThan(0);
    expect(f.grain.pageCount).toBeLessThan(10);
    expect(f.grainAt(20 * 0.05, 15 * 0.05, 15 * 0.05)).toBe(GRAIN.z);
    expect(f.grainAt(100 * 0.05, 2 * 0.05, 100 * 0.05)).toBe(0);
  });
});

describe("zasięg spękań po wybuchu PG-7 (ciśnienie odbite vs wytrzymałość na ściskanie)", () => {
  it("PG-7 w pełny mur frontu domku: materiał uszkodzony ponad 50% tylko do ok. 1,2 m od środka", () => {
    // Pełny mur między oknem a drzwiami, nisko (okno od 0,7 m): przy samym oknie fala wchodzi do środka i uszkadza wnętrze, co jest poprawne.
    const f = buildRangeLab();
    const { ix, iz } = HOUSE_ORIGIN();
    const x = (ix + 78) * CELL, y = 0.5, z = iz * CELL - CELL;
    const job = new BlastJob(f, mats, x, y, z, getWarhead("pg7").blastEnergyJ);
    while (!job.done) job.step(Infinity);
    let far = 0, near = 0;
    for (let q = 0; q < f.density.length; q++) {
      if (f.density[q]! < ISO || f.getDamage(q) < 0.5) continue;
      const i = q % f.nx, j = Math.floor(q / f.nx) % f.ny, k = Math.floor(q / (f.nx * f.ny));
      if (Math.hypot(i * CELL - x, j * CELL - y, k * CELL - z) > 1.2) far++; else near++;
    }
    expect(near).toBeGreaterThan(100);
    expect(far).toBeLessThan(near * 0.05);
  });
});
