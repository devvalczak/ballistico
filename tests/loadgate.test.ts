import { describe, expect, it } from "vitest";
import { LoadGate } from "../src/ui/loading";

/** Przechodzi rozgrzewkę: klatki bez zmian w kolejce. */
function warmUp(g: LoadGate, now: number): void { for (let n = 0; n < 10 && g.phase === "warm"; n++) g.step(now, 0, true, false); }

describe("wczytywanie mapy", () => {
  it("gra stoi, dopóki nie dojdą wszystkie siatki i zasoby, a potem do ruchu gracza", () => {
    const g = new LoadGate();
    g.begin(true);
    expect([g.covered, g.paused, g.rendering]).toEqual([true, true, false]);
    g.step(0, 0, true, true);
    expect(g.phase).toBe("build"); // pusta kolejka przed zbudowaniem pola nic nie znaczy
    g.built(0);
    g.step(10, 100, true, true);
    g.step(20, 40, true, true);
    expect(g.phase).toBe("mesh");
    expect(g.progress).toBeCloseTo(0.12 + 0.84 * 0.6, 6);
    g.step(30, 0, false, true);
    expect(g.phase).toBe("mesh"); // modele postaci jeszcze w drodze
    g.step(40, 0, true, true);
    expect([g.phase, g.rendering, g.covered]).toEqual(["warm", true, true]);
    warmUp(g, 50);
    expect([g.phase, g.covered, g.paused]).toEqual(["hold", false, true]);
    g.step(60, 0, true, false);
    expect(g.paused).toBe(true);
    g.step(70, 0, true, true);
    expect(g.paused).toBe(false);
  });
  it("mapa bez przeciwników rusza sama po wczytaniu", () => {
    const g = new LoadGate();
    g.begin(false); g.built(0); g.step(1, 0, true, false); warmUp(g, 2);
    expect(g.phase).toBe("idle");
  });
  it("brak postępu albo zasób, który nie dojdzie, nie zatrzymuje gry na zawsze", () => {
    const g = new LoadGate();
    g.begin(true); g.built(0);
    g.step(9000, 5, true, false); g.step(18000, 4, true, false);
    expect(g.phase).toBe("mesh"); // postęp przesuwa limit
    g.step(28001, 4, true, false);
    expect(g.phase).toBe("warm");
    const h = new LoadGate();
    h.begin(true); h.built(0); h.step(1, 0, false, false); h.step(8000, 0, false, false);
    expect(h.phase).toBe("mesh");
    h.step(8002, 0, false, false);
    expect(h.phase).toBe("warm");
  });
  it("postęp nie cofa się poniżej zera, gdy kolejka rośnie; tryb e2e bez zasłony", () => {
    const g = new LoadGate();
    g.begin(true); g.built(0); g.step(1, 10, true, false); g.step(2, 50, true, false);
    expect(g.progress).toBeCloseTo(0.12, 6);
    const e = new LoadGate();
    e.disabled = true; e.begin(true); e.built(0); e.hold();
    expect(e.paused).toBe(false);
  });
  it("praca w tle dłuższa niż limit zasobów (dolina, 3–10 s) nie odsłania niegotowej mapy", () => {
    const g = new LoadGate();
    g.begin(false); g.built(0);
    for (let t = 0; t <= 20_000; t += 100) { g.busy(t, "Las"); g.step(t, 0, false, false); }
    expect([g.phase, g.detail]).toEqual(["mesh", "Las"]);
    g.step(20_100, 0, true, false);
    expect(g.phase).toBe("warm");
  });
});
