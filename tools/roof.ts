// Dach domku (stoisko WYBUCHY) po utracie ścian: co mówi analiza nośności. Każdy scenariusz na świeżym polu.
import { materialMap } from "../src/core";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { HOUSE, HOUSE_ORIGIN, buildRangeLab, emptyBox, CELL, groundY } from "../src/world/scene";

const mats = materialMap();
const { ix, iz } = HOUSE_ORIGIN();
const { w, d, t } = HOUSE;
const y0 = Math.round(groundY() / CELL) + 4; // poziom podłogi (nad płytą 10 cm)
type Wall = "front" | "back" | "left" | "right";
const scenarios: Array<[string, Wall[], boolean?]> = [
  ["nietknięty", []],
  ["bez frontu", ["front"]],
  ["bez bocznych (rozpiętość 2,4 m wzdłuż słojów)", ["left", "right"]],
  ["bez frontu i tyłu (rozpiętość 4 m w poprzek słojów)", ["front", "back"]],
  ["tylko prawa ściana", ["front", "back", "left"]],
  ["bez frontu i tyłu, bez przegrody", ["front", "back"], true],
  ["bez bocznych, bez przegrody", ["left", "right"], true],
  ["bez wszystkich ścian", ["front", "back", "left", "right"]],
  ["bez wszystkich ścian i przegrody", ["front", "back", "left", "right"], true],
];
const wallBox = (wl: Wall): [number, number, number, number, number, number] => {
  if (wl === "front") return [ix, y0, iz, ix + w, y0 + HOUSE.h, iz + t];
  if (wl === "back") return [ix, y0, iz + d - t, ix + w, y0 + HOUSE.h, iz + d];
  if (wl === "left") return [ix, y0, iz + t, ix + t, y0 + HOUSE.h, iz + d - t];
  return [ix + w - t, y0, iz + t, ix + w, y0 + HOUSE.h, iz + d - t];
};
for (const [name, walls, noPartition] of scenarios) {
  const f = buildRangeLab();
  // dokładnie wysokość murów: od y0 (podłoga) do wysokości dachu; sprawdzamy poziom z geometrii domku
  for (const wl of walls) emptyBox(f, ...wallBox(wl));
  if (noPartition) emptyBox(f, ix + w / 2, y0, iz + t, ix + w / 2 + 2, y0 + HOUSE.h, iz + d - t);
  const b = { i0: ix - 8, j0: 0, k0: iz - 10, i1: ix + w + 10, j1: 150, k1: iz + d + 10 };
  const t0 = performance.now();
  const ov = detachOverloaded(f, b, mats);
  const fl = detachFloating(f, b, mats);
  const desc = (r: ReturnType<typeof detachOverloaded>[number]) => r.kind === "fragment" ? `${r.fragment.mass.toFixed(0)} kg${r.failed ? " PĘKA (" + (r.failed.ratio * 100).toFixed(0) + "%)" : r.neck ? " zawias " + (r.neck.ratio * 100).toFixed(0) + "% " + r.neck.load?.mode : ""}` : r.kind;
  console.log(`${name}: ${(performance.now() - t0).toFixed(0)} ms`);
  console.log(`   przeciążenia: ${ov.filter((r) => r.kind === "fragment").map(desc).join("; ") || "brak"}`);
  console.log(`   oderwane: ${fl.filter((r) => r.kind === "fragment").map(desc).join("; ") || "brak"}`);
}
