import { describe, expect, it } from "vitest";
import { cantilever } from "../src/core/levels/cantilever";
import { sceneParams, levelById } from "../src/world/levels";
import { levelSweep } from "./levelsweep";

describe("L1 wspornik: wzory", () => {
  it("δ = PL³/3EI i M = P·L dla stalowego pręta bez ciężaru własnego (wartości z podręcznika)", () => {
    // pręt 10×10 cm, L = 1 m, P = 1000 N na końcu; ρ → 0
    const r = cantilever({ profile: { kind: "rect", w: 0.1, h: 0.1 }, densityKgM3: 0, youngPa: 200e9, lengthM: 1, leverM: 1, massKg: 1000 / 9.81, strengthPa: 250e6 });
    expect(r.momentNm).toBeCloseTo(1000, 3);
    expect(r.tipDeflM).toBeCloseTo((1000 * 1) / (3 * 200e9 * (0.1 ** 4 / 12)), 9);
    expect(r.sigmaPa).toBeCloseTo(1000 / (0.1 ** 3 / 6), 0);
  });
});

describe("L1 wspornik: pomiar w polu zgodny z teorią (ta sama analiza przekrojów co przy trafieniu)", () => {
  const L1 = levelById("l1")!;
  for (const scene of L1.scenes) {
    it(`scena „${scene.title}”: wszystkie porównania w tolerancji`, () => {
      const ev = L1.evaluate(scene.id, sceneParams(L1, scene.id));
      for (const c of ev.checks) {
        if (c.knownGap) continue; // znany brak modelu (opisany w TASKS.md): UI pokazuje ostrzeżenie
        expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
      }
    });
  }
  it("pręt okrągły jest oznaczony jako znany rozjazd (front ukośny), rura jest zgodna z teorią (moduł przekroju z rozkładu materiału)", () => {
    const ev = L1.evaluate("embedded", { ...sceneParams(L1, "embedded"), mat: "steel", kind: "round", wCm: 10, mass: 150 });
    expect(ev.checks.every((c) => !!c.knownGap)).toBe(true);
    for (const mat of ["steel", "wood"]) {
      const tube = L1.evaluate("embedded", { ...sceneParams(L1, "embedded"), mat, kind: "tube", wCm: 10, mass: 150 });
      for (const c of tube.checks) {
        expect(c.knownGap, mat).toBeUndefined();
        expect(c.ok, `${mat} ${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
      }
    }
  });
  it("drewno poprzecznie do włókien pęka przy tej samej masie, która nie rusza drewna wzdłuż włókien", () => {
    const p = { ...sceneParams(L1, "embedded") };
    const along = L1.evaluate("embedded", { ...p, grain: "along" });
    const across = L1.evaluate("embedded", { ...p, grain: "across" });
    expect(across.checks[0]!.measured).toBeGreaterThan(8 * along.checks[0]!.measured);
  });
});

describe("L1: pętla po materiałach i wymiarach (AF19)", () => {
  levelSweep(levelById("l1")!, [{ wCm: 5, hCm: 5 }, { wCm: 10, hCm: 10 }, { wCm: 15, hCm: 20 }], {
    "embedded/wood/5x5": "element 5×5 cm = jeden blok analizy: front przy licu ściany obejmuje beton kieszeni (AF4, TASKS: normalna przekroju przy ścianie)",
    "embedded/pvc/5x5": "element 5×5 cm = jeden blok analizy: front przy licu ściany obejmuje beton kieszeni (AF4, TASKS: normalna przekroju przy ścianie)",
    "embedded/concrete/15x20": "przekrój przy licu ściany obejmuje beton wokół wbitego końca i jest odchylony (TASKS: rozjazdy poziomów, normalna przekroju przy ścianie)",
    "embedded/brick/15x20": "przekrój przy licu ściany jest odchylony (normalna −0,80/−0,60): schodki frontu nie są równomierne, współczynnik kształtu 1,11 po stronie rozciąganej; pomiar 0,32 wobec teorii 0,48 (przed 2026-12-23 z obwiednią 0,36) (TASKS: rozjazdy poziomów, normalna przekroju przy ścianie)",
    "bolted/concrete/15x20": "przekrój przy licu ściany obejmuje beton wokół wbitego końca i jest odchylony (TASKS: rozjazdy poziomów, normalna przekroju przy ścianie)",
    "embedded/pvc/15x20": "klocek z materiału elementu (PVC) przy 1,3–4 t to wieża wysoka na metry: przemiatanie L1 do zmiany na klocek stalowy (TASKS: rozjazdy poziomów)",
  }, { skip: (sc, mat) => sc === "welded" && mat !== "steel" });
});

describe("AF4: L1 z prętem i pasem cieńszym niż komórka", () => {
  const L = levelById("l1")!;
  for (const mat of ["steel", "wood"]) for (const [w, h] of [[0.5, 0.5], [1, 1], [2, 2], [10, 1], [1, 10]] as const) {
    it(`osadzony ${mat} ${w}×${h} cm: pole zgodne z teorią siatkową i nominalną`, () => {
      const ev = L.evaluate("embedded", { ...sceneParams(L, "embedded"), mat, wCm: w, hCm: h, kind: "rect" });
      for (const c of ev.checks) if (!c.knownGap) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
});
