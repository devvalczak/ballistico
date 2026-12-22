import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { CELL, HOUSE, HOUSE_ORIGIN, buildRangeLab, emptyBox, groundY } from "../src/world/scene";

// Stoisko DACH: domek ze stoiska WYBUCHY po utracie ścian. Oczekiwania znane z rzeczywistości:
// stoi nietknięty; dach 5 cm trzymany tylko jedną ścianą (wspornik 4 m) pęka; bez żadnej ściany i przegrody spada.
const mats = materialMap();
const { ix, iz } = HOUSE_ORIGIN();
const { w, d, h, t } = HOUSE;
const y0 = Math.round(groundY() / CELL) + 4;
type Wall = "front" | "back" | "left" | "right";
const box = (wl: Wall): [number, number, number, number, number, number] =>
  wl === "front" ? [ix, y0, iz, ix + w, y0 + h, iz + t]
  : wl === "back" ? [ix, y0, iz + d - t, ix + w, y0 + h, iz + d]
  : wl === "left" ? [ix, y0, iz + t, ix + t, y0 + h, iz + d - t]
  : [ix + w - t, y0, iz + t, ix + w, y0 + h, iz + d - t];
const run = (walls: Wall[], partition: boolean) => {
  const f = buildRangeLab();
  for (const wl of walls) emptyBox(f, ...box(wl));
  if (!partition) emptyBox(f, ix + w / 2, y0, iz + t, ix + w / 2 + 2, y0 + h, iz + d - t);
  const b = { i0: ix - 8, j0: 0, k0: iz - 10, i1: ix + w + 10, j1: 150, k1: iz + d + 10 };
  const frags = (rs: ReturnType<typeof detachOverloaded>) => rs.filter((r) => r.kind === "fragment");
  return { overloaded: frags(detachOverloaded(f, b, mats)), floating: frags(detachFloating(f, b, mats)) };
};

describe("stoisko DACH (domek po utracie ścian)", () => {
  it("nietknięty domek stoi", () => {
    const r = run([], true);
    expect(r.overloaded.length + r.floating.length).toBe(0);
  });
  // Znany rozjazd (TASKS.md: „Dach z desek jako lity materiał”): w rzeczywistości deski 5 cm wysunięte 4 m w poprzek włókien nie mają ciągłości
  // (osobne deski), więc dach odpada. W polu dach jest litym drewnem z rozciąganiem w poprzek włókien 2,5 MPa: σ = 1,7 MPa, stosunek 0,68.
  // Do AF2 test przechodził tylko dzięki założonemu osłabieniu przy oknie analizy (1,12). `it.fails`: gdy model desek to naprawi, usuń `.fails`.
  it.fails("dach oparty tylko na jednej ścianie (wspornik 4 m z desek 5 cm) pęka i odpada", () => {
    const r = run(["front", "back", "left"], true);
    const failed = r.overloaded.filter((x) => x.kind === "fragment" && x.failed);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.some((x) => x.kind === "fragment" && x.fragment.mass > 200)).toBe(true); // cały dach, nie okruch
  });
  it("bez ścian i przegrody dach nie ma podparcia i spada", () => {
    const r = run(["front", "back", "left", "right"], false);
    expect(r.floating.some((x) => x.kind === "fragment" && x.fragment.mass > 200)).toBe(true);
  });
  it("dach 3,6 m w poprzek słojów (bez frontu i tyłu) nośność ok. 50%: stoi", () => {
    // Obliczenie ręczne: q = 794 N/m, M = qL²/8 = 1,3 kN·m, Z = 0,0011 m³ → 1,1 MPa wobec 2,5 MPa w poprzek słojów (ok. 45%).
    // Uwaga: ten test przechodzi także dlatego, że analiza nie widzi zginania belki na dwóch podporach (patrz docs/MATERIALS.md,
    // „Znane ograniczenie: rozpiętość między podporami”), więc nie dowodzi poprawności dla rozpiętości bliskiej nośności.
    const r = run(["front", "back"], false);
    expect(r.overloaded.filter((x) => x.kind === "fragment" && x.failed).length).toBe(0);
  });
});
