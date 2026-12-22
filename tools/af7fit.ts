// AF7 (badanie, niewdrożone): dopasowanie modelu z deformacją pocisku (pole czoła ×(p/Y_p)^α, p = S + ½ρv², najwyżej F) i C na ośrodek
// do FM 3-06.11 tab. 7-3 i punktów kalibracji. Wynik i powód wstrzymania: TASKS.md AF7.
import { AMMO, MATERIALS, frontalArea, penetrationStopDepth } from "../src/core";
import { velocityAtRange } from "../src/world/levels/l8";
// [ammo, mat, rangeM, depthM, weight]
const P: Array<[string, string, number, number, number]> = [
  ["762_fmj", "wood", 25, 0.33, 1], ["762_fmj", "wood", 100, 0.457, 1], ["762_fmj", "wood", 200, 1.041, 1],
  ["762_fmj", "sand", 25, 0.127, 1], ["762_fmj", "sand", 100, 0.114, 1], ["762_fmj", "sand", 200, 0.178, 1],
  ["762_fmj", "concrete", 25, 0.051, 1], ["762_fmj", "concrete", 200, 0.051, 1],
  ["556_fmj", "concrete", 25, 0.05, 1], ["9x19_fmj", "concrete", 5, 0.015, 0.5],
  ["9x19_fmj", "wood", 5, 0.20, 0.7], ["556_fmj", "wood", 25, 0.30, 0.7],
  ["9x19_fmj", "brick", 5, 0.04, 0.7], ["556_fmj", "brick", 25, 0.14, 0.7], ["762_fmj", "brick", 25, 0.18, 0.7],
  ["556_fmj", "sand", 25, 0.13, 0.5],
];
const mats = ["wood", "sand", "concrete", "brick"];
const rho = (m: string) => MATERIALS.find((x) => x.id === m)!.densityKgM3;
const am = (id: string) => AMMO.find((x) => x.id === id)!;
const vAt = (id: string, r: number) => id === "9x19_fmj" ? am(id).muzzleVelocityMs : velocityAtRange(id, r);
function depth(id: string, m: string, v: number, S: number, Y: number, Cm: number, al: number, F: number) { const C = Cm;
  const a = am(id); const p = S + 0.5 * rho(m) * v * v; const f = Math.min(F, Math.max(1, (p / Y) ** al));
  const A = frontalArea(a.diameterM) * f; const k = C * rho(m) * A;
  return (a.massKg / k) * Math.log(1 + (C * rho(m) * v * v) / (2 * S));
}
function err(S: Record<string, number>, Y: Record<string, number>, C: Record<string, number>, al: number, F: number) {
  let e = 0; for (const [id, m, r, d, w] of P) e += w * Math.log(depth(id, m, vAt(id, r), S[m]!, Y[id]!, C[m]!, al, F) / d) ** 2; return e;
}
// coordinate descent
let S: Record<string, number> = { wood: 30e6, sand: 5e6, concrete: 500e6, brick: 100e6 };
let Y: Record<string, number> = { "9x19_fmj": 200e6, "556_fmj": 200e6, "762_fmj": 170e6 };
let C: Record<string, number> = { wood: 0.5, sand: 1, concrete: 1, brick: 1 }; let al = 3, F = 4;
let best = err(S, Y, C, al, F);
for (let it = 0; it < 300; it++) {
  for (const m of mats) for (const s of [0.7, 0.85, 0.95, 1.05, 1.2, 1.4]) { const t = { ...S, [m]: S[m]! * s }; const e = err(t, Y, C, al, F); if (e < best) { best = e; S = t; } }
  for (const id of Object.keys(Y)) for (const s of [0.8, 0.95, 1.05, 1.25]) { const t = { ...Y, [id]: Y[id]! * s }; const e = err(S, t, C, al, F); if (e < best) { best = e; Y = t; } }
  for (const m of mats) for (const s2 of [0.5, 0.8, 0.95, 1.05, 1.25, 2]) { const t = { ...C, [m]: Math.max(0.005, C[m]! * s2) }; const e = err(S, Y, t, al, F); if (e < best) { best = e; C = t; } }
  for (const a2 of [al - 0.5, al + 0.5]) if (a2 > 0.5) { const e = err(S, Y, C, a2, F); if (e < best) { best = e; al = a2; } }
  for (const f2 of [F * 0.9, F * 1.1]) if (f2 >= 1.5) { const e = err(S, Y, C, al, f2); if (e < best) { best = e; F = f2; } }
}
console.log("err", best.toFixed(3), "C", JSON.stringify(C), "al", al, "F", F.toFixed(2));
console.log("S MPa", Object.fromEntries(Object.entries(S).map(([k, v]) => [k, +(v / 1e6).toFixed(1)])), "Y MPa", Object.fromEntries(Object.entries(Y).map(([k, v]) => [k, +(v / 1e6).toFixed(0)])));
for (const [id, m, r, d] of P) { const v = vAt(id, r); const p = S[m]! + 0.5 * rho(m) * v * v; console.log(id.padEnd(9), m.padEnd(9), String(r).padStart(4), "lit", (d * 100).toFixed(1).padStart(6), "fit", (depth(id, m, v, S[m]!, Y[id]!, C[m]!, al, F) * 100).toFixed(1).padStart(6), " f", Math.min(F, Math.max(1, (p / Y[id]!) ** al)).toFixed(2)); }
