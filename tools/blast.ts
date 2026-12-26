// Wybuch głowicy PG-7 na ścianach range lab: promień krateru i ubytek objętości dla każdego materiału.
import { materialMap, getWarhead } from "../src/core";
import { blastField } from "../src/world/blast";
import { ISO, ISO_D } from "../src/world/field";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const wh = getWarhead("pg7");
const names = ["BETON", "CEGŁA", "DREWNO", "STAL", "USA", "EU"];
const WALL_X0 = (i: number) => 0.6 + i * 2.5;
const solid = (f: ReturnType<typeof buildRangeLab>) => { let n = 0; for (let i = 0; i < f.dens.length; i++) if (f.dens[i]! >= ISO_D) n++; return n; };
for (let i = 0; i < 6; i++) {
  const f = buildRangeLab();
  const before = solid(f);
  const x = WALL_X0(i) + 1.0, y = 0.4 + 1.2, z = 3.5 - CELL; // tuż przed ścianą, środek, na wysokości 1,2 m
  const t0 = performance.now();
  const r = blastField(f, mats, x, y, z, wh.blastEnergyJ);
  const ms = performance.now() - t0;
  const lost = before - solid(f);
  const v = lost * CELL ** 3;
  console.log(`${names[i]!.padEnd(6)} zniszczone węzły ${String(r.destroyed).padStart(6)}, ubytek ${(v * 1e6).toFixed(0).padStart(7)} cm³ (≈ kula r = ${(Math.cbrt((3 * v) / (4 * Math.PI)) * 100).toFixed(0)} cm), ${ms.toFixed(0)} ms`);
}
