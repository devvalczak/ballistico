import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extreme } from "../src/core/extremes";
import { clearImpact, connectExtremeLog, frameStart, guard, impactStarted, perfGpu, reports, setFrameExtra, setPerfWindow, visibleChange } from "../src/render/crashlog";

const busy = (ms: number): void => { const t = performance.now(); while (performance.now() - t < ms); };

describe("łapanie zacięć (crashlog)", () => {
  beforeEach(() => { vi.stubGlobal("fetch", () => Promise.resolve(new Response("ok"))); reports.length = 0; });
  afterEach(() => { vi.unstubAllGlobals(); clearImpact(); });

  it("wyjątek w etapie jest łapany (etap zwraca false), zapisywany ze stackiem i dedupowany: 1., 10. i 100. wystąpienie", () => {
    let ok = true;
    for (let i = 0; i < 100; i++) ok = guard("etap-błąd-test", () => { throw new Error("boom-test"); }) && ok;
    expect(ok).toBe(false);
    const rs = reports.filter((x) => x.kind === "error" && x.stage === "etap-błąd-test");
    expect(rs.map((x) => x.count)).toEqual([1, 10, 100]);
    expect(rs[0]!.message).toBe("boom-test");
    expect(rs[0]!.stack).toContain("boom-test");
    expect(guard("etap-ok-test", () => undefined)).toBe(true);
  });

  it("wartość fizyczna spoza zakresu (extreme) trafia do logu ze szczegółami; wartość w zakresie nie", () => {
    connectExtremeLog();
    extreme("test: prędkość [m/s]", 10, 0, 45, () => ({ x: 1 }));
    expect(reports.some((x) => x.kind === "extreme")).toBe(false);
    extreme("test: prędkość [m/s]", 99, 0, 45, () => ({ masa: 3 }));
    const r = reports.find((x) => x.kind === "extreme");
    expect(r).toBeTruthy();
    expect((r!.detail as { masa: number; value: number }).masa).toBe(3);
    expect((r!.detail as { value: number }).value).toBe(99);
  });

  it("bilans klatki liczy czas etapu zagnieżdżonego raz (LOG-T5c: ujemna „reszta”, gdy etap wewnątrz etapu doliczał się dwa razy)", () => {
    frameStart();
    guard("zewnętrzny-test", () => { busy(35); guard("wewnętrzny-test", () => busy(35)); });
    frameStart();
    const r = reports.find((x) => x.kind === "frame" && x.stage === "zewnętrzny-test");
    expect(r).toBeTruthy();
    const d = r!.detail as { gapMs: number; stagesMs: number; otherMs: number; topStages: Array<[string, number]> };
    expect(d.stagesMs).toBeLessThanOrEqual(d.gapMs + 0.5);
    expect(d.otherMs).toBeGreaterThanOrEqual(-0.5);
    expect(d.topStages.map(([k]) => k)).toContain("wewnętrzny-test"); // w rozbiciu oba etapy
  });

  it("etap dłuższy niż 40 ms jest zgłaszany jako slow z listą etapów ostatniej klatki", () => {
    guard("etap-A-test", () => busy(60));
    const r = reports.find((x) => x.kind === "slow" && x.stage === "etap-A-test");
    expect(r).toBeTruthy();
    expect(r!.ms).toBeGreaterThan(40);
    guard("etap-krotki-test", () => busy(5));
    expect(reports.some((x) => x.stage === "etap-krotki-test")).toBe(false);
  });

  it("klatka dłuższa niż 50 ms jest zgłaszana z rozbiciem na etapy i z podziałem kod gry / reszta", () => {
    frameStart();
    guard("render-test", () => busy(70));
    frameStart();
    const r = reports.find((x) => x.kind === "frame" && x.stage === "render-test");
    expect(r).toBeTruthy();
    const d = r!.detail as { topStages: Array<[string, number]>; gapMs: number; stagesMs: number };
    expect(d.topStages[0]![0]).toBe("render-test");
    expect(d.stagesMs).toBeGreaterThan(60);
    expect(r!.message).toContain("winny kod gry");
  });

  it("klatka z długą „resztą” niesie dane rysowania (`setFrameExtra`) i wskazuje GPU, gdy to ono zajęło resztę", () => {
    setFrameExtra(() => ({ gpuMs: 60, calls: 900, bodies: 200 }));
    frameStart();
    busy(70); // poza etapami gry: „reszta”
    frameStart();
    setFrameExtra(() => null);
    const r = reports.find((x) => x.kind === "frame" && /GPU 60 ms/.test(x.message));
    expect(r).toBeTruthy();
    const d = r!.detail as { draw: { calls: number; bodies: number }; gcMB: number };
    expect(d.draw.calls).toBe(900);
    expect(d.draw.bodies).toBe(200);
    expect(d.gcMB).toBeGreaterThanOrEqual(0);
  });

  it("podsumowanie `perf` zgłasza stałe wolne klatki (20–50 ms, poniżej progu `frame`) z rozbiciem na etapy gry i GPU", () => {
    setPerfWindow(100);
    frameStart();
    for (let i = 0; i < 6; i++) {
      guard("etap-perf-test", () => busy(25));
      perfGpu(4);
      frameStart();
    }
    setPerfWindow(10_000);
    const r = reports.find((x) => x.kind === "perf" && x.stage === "etap-perf-test"); // wcześniejsze okno (inne testy) też może się zgłosić
    expect(r).toBeTruthy();
    expect(r!.message).toContain("kod gry");
    const d = r!.detail as { avgFrameMs: number; gpuMs: number; stages: Array<{ etap: string; średnioMs: number }> };
    expect(d.avgFrameMs).toBeGreaterThan(20);
    expect(d.gpuMs).toBe(4);
    expect(d.stages[0]!.etap).toBe("etap-perf-test");
    expect(d.stages[0]!.średnioMs).toBeGreaterThan(20);
  });

  it("zmiana świata później niż 0,2 s po wybuchu jest zgłaszana z osią czasu; wcześniejsza nie", () => {
    impactStarted("test: koniec wybuchu");
    visibleChange("odrywanie: kawałek test", "2 kg");
    expect(reports.some((x) => x.kind === "late")).toBe(false);
    busy(230);
    visibleChange("kruszenie test", "100 węzłów");
    const r = reports.find((x) => x.kind === "late");
    expect(r).toBeTruthy();
    const d = r!.detail as { delayS: number; timeline: Array<{ stage: string }> };
    expect(d.delayS).toBeGreaterThan(0.2);
    expect(d.timeline.map((t) => t.stage)).toEqual(["odrywanie: kawałek test", "kruszenie test"]);
  });

  it("po zmianie sceny stare trafienia nie są punktem odniesienia", () => {
    impactStarted("stary wybuch");
    clearImpact();
    busy(230);
    visibleChange("siatka test", "wczytanie sceny");
    expect(reports.some((x) => x.kind === "late")).toBe(false);
  });
});
