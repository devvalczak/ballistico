import { describe, expect, it } from "vitest";
import { settlePile } from "../tools/lib/settlepile";

// Pełzanie sterty (Z8, docs/MATERIALS.md „Pełzanie sterty”): gruz zrzucony w kupę uspokaja się w rzeczywistości po 1–2 s od upadku.
// Przed poprawkami styku ciało–ciało (styk z uśpionym sąsiadem jego próbkami, normalna próbki w pełni wewnątrz, stała podpora jednostronna)
// sterta 16 kawałków z ziarnem 1 nie zasypiała w ogóle przy 120 Hz, a ziarna 3–5 dopiero po 5,5–9,4 s.
const allAsleepAt = (N: number, seed: number, stepHz: number, maxS: number): number => {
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
    for (const seed of [1, 3, 4, 5]) {
      it(`${hz} Hz, 16 kawałków, ziarno ${seed}: wszystkie śpią przed 4,5 s`, () => {
        expect(allAsleepAt(16, seed, hz, 6)).toBeLessThan(4.5);
      });
    }
  }
});
