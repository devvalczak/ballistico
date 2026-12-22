import { expect, it } from "vitest";
import type { Params } from "../src/core/levels/types";
import { sceneParams } from "../src/world/levels";
import type { LevelDef } from "../src/world/levels/types";

/**
 * AF19: poziom sprawdzany w pętli po materiałach formularza i 2–3 wymiarach, nie tylko w scenach z presetem.
 * `known`: kombinacje z rozjazdem teoria–pomiar przypisanym do otwartego zadania (klucz `scena/materiał/wymiar`, wartość = zadanie i przyczyna).
 * Taki przypadek musi nadal mieć rozjazd: gdy poprawka modelu go zamknie, test każe usunąć wpis (lista jest miarą dla AF1, AF2, AF4 ...).
 */
export function levelSweep(
  L: LevelDef,
  dims: Array<Record<string, number>>,
  known: Record<string, string>,
  opts: { scenes?: string[]; skip?: (scene: string, mat: string) => boolean } = {},
): void {
  const matSpec = L.params(L.scenes[0]!.id).find((p) => p.id === "mat");
  const mats = matSpec && matSpec.kind === "select" ? matSpec.options.map((o) => o[0]) : [];
  const scenes = opts.scenes ?? L.scenes.map((s) => s.id);
  const seen = new Set<string>();
  for (const sc of scenes) for (const mat of mats) {
    if (opts.skip?.(sc, mat)) continue;
    for (const d of dims) {
      const key = `${sc}/${mat}/${Object.values(d).join("x")}`;
      seen.add(key);
      it(key, () => {
        const p: Params = { ...sceneParams(L, sc), mat, ...d };
        const ev = L.evaluate(sc, p);
        const bad = ev.checks.filter((c) => !c.knownGap && !c.ok).map((c) => `${c.name}: teoria ${c.theory.toPrecision(3)}, pomiar ${c.measured.toPrecision(3)}`);
        if (known[key]) expect(bad.length, `${key}: znany rozjazd (${known[key]}) zniknął: usuń wpis z listy i odnotuj w TASKS.md`).toBeGreaterThan(0);
        else expect(bad, key).toEqual([]);
      });
    }
  }
  it("lista znanych rozjazdów zawiera tylko sprawdzane kombinacje", () => {
    expect(Object.keys(known).filter((k) => !seen.has(k))).toEqual([]);
  });
}
