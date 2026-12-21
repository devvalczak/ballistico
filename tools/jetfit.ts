// Dopasowanie strumienia PG-7 (masa, średnica, penetration) do danych: 330 mm RHA (PG-7V), cegła ~1,1 m, żelbet ~0,8 m
// (PG-7VL: 500 mm RHA, cegła 1,7 m, żelbet 1,2 m wg producenta; PG-7V skalowane ×0,66 wg stali).
import { MATERIALS, maxPenetrationDepth, type Ammo } from "../src/core";
const T: Record<string, number> = { steel: 0.33, brick: 1.1, concrete: 0.8 };
let best = { e: 1e9, m: 0, d: 0, p: 0, v: 0 };
for (const v of [6000, 7000, 8000]) for (let m = 0.01; m <= 0.4; m *= 1.08) for (let d = 0.008; d <= 0.04; d += 0.002) for (let p = 1; p <= 40; p *= 1.1) {
  const a = { massKg: m, diameterM: d, muzzleVelocityMs: v, penetration: p, expansion: 1 } as Ammo;
  let e = 0;
  for (const [id, t] of Object.entries(T)) e += Math.log(maxPenetrationDepth(a, MATERIALS.find((x) => x.id === id)!, v) / t) ** 2;
  // energia strumienia ≤ ~25% energii chemicznej ładunku (0,73 kg HMX ≈ 4 MJ) → ≤ 1 MJ
  if (0.5 * m * v * v > 1.1e6) continue;
  if (e < best.e) best = { e, m, d, p, v };
}
console.log(best, "E_k [kJ]", (0.5 * best.m * best.v ** 2 / 1000).toFixed(0));
const a = { massKg: best.m, diameterM: best.d, muzzleVelocityMs: best.v, penetration: best.p, expansion: 1 } as Ammo;
for (const mm of MATERIALS.filter((x) => ["steel", "brick", "concrete", "wood", "soil", "sand"].includes(x.id))) console.log(mm.id, (maxPenetrationDepth(a, mm, best.v) * 100).toFixed(0), "cm");
