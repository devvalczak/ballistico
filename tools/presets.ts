// Presety: stabilność statyczna każdego (czy coś odpada bez trafienia) i ostrzał różną amunicją.
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab, standIndex, standOrigin } from "../src/world/scene";
import { PRESET_W, PRESETS } from "../src/world/presets";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL);
const only = process.argv[2];
const origin = (i: number) => standOrigin(standIndex(PRESETS[i]!.id)).ix;
PRESETS.forEach((p, i) => {
  if (only && p.id !== only) return;
  const f = buildRangeLab();
  const b = { i0: origin(i) - 4, j0: n(0.4), k0: standOrigin(standIndex(p.id)).iz - 4, i1: origin(i) + PRESET_W + 4, j1: n(0.4) + 100, k1: standOrigin(standIndex(p.id)).iz + 40 };
  const fl = detachFloating(f, b, mats);
  const ov = detachOverloaded(f, b, mats);
  console.log(p.id.padEnd(12), "odpada bez trafienia:", fl.length, "przeciążone:", ov.length, ov.map((r) => (r.kind === "fragment" && r.neck ? r.neck.ratio.toFixed(2) : "-")).join(","));
});
