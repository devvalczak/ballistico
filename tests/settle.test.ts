import { describe, expect, it } from "vitest";
import { settlePile } from "../tools/lib/settlepile";

// Pełzanie sterty (Z8, docs/MATERIALS.md „Pełzanie sterty”): gruz zrzucony w kupę uspokaja się w rzeczywistości po 1–2 s od upadku.
// Sterta jest chaotyczna (zmiana ostatniego bitu zmienia przebieg), więc test patrzy na zespół ziaren, a nie na jedno. Przed poprawkami styku
// ciało–ciało (styk z uśpionym sąsiadem jego próbkami, normalna próbki w pełni wewnątrz, stała podpora jednostronna) na 32 stertach po 16 kawałków
// mediana zaśnięcia wynosiła 4,0 s, a 15 z 32 spało dopiero po 4,5 s albo wcale (6 nie zasnęło w 8 s); po poprawkach 2,9 s i 7 z 32.
const asleepAt = (N: number, seed: number, stepHz: number, maxS: number): number => {
  const sys = settlePile(N, seed, stepHz);
  const bodies = (sys as unknown as { bodies: Array<{ asleep: boolean }> }).bodies;
  for (let k = 1; k <= maxS * 60; k++) {
    sys.update(1 / 60);
    if (bodies.every((b) => b.asleep)) return k / 60;
  }
  return Infinity;
};

describe("osiadanie sterty gruzu (pełzanie)", () => {
  for (const hz of [120, 240]) {
    it(`${hz} Hz, 12 stert po 16 kawałków: mediana zaśnięcia < 3,5 s, co najmniej 8 z 12 śpi przed 4,5 s`, () => {
      const t = Array.from({ length: 12 }, (_, i) => asleepAt(16, i + 1, hz, 8)).sort((a, b) => a - b);
      expect((t[5]! + t[6]!) / 2).toBeLessThan(3.5);
      expect(t.filter((x) => x < 4.5).length).toBeGreaterThanOrEqual(8);
    }, 60_000);
  }
});
