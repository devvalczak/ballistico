// UWAGA: stary model sprzed AF7 (bez deformacji pocisku); nie używać do zapisu danych, zastępuje go tools/af7fit.ts.
// Dopasowanie modelu Ponceleta (p = S + ½·C·ρ·v²) do punktów z literatury (głębokość zatrzymania przy prędkości wylotowej).
// Punkty [cm]: FM 90-10 / CALL / USAMU (patrz docs/BALLISTICS.md „Kalibracja do danych”). Przybliżone; służą do rzędu wielkości.
import { AMMO, MATERIALS } from "../src/core";
const T: Record<string, Record<string, number>> = {
  wood: { "9x19_fmj": 20, "556_fmj": 30, "762_fmj": 55 },
  brick: { "9x19_fmj": 4, "556_fmj": 12, "762_fmj": 20 },
  concrete: { "9x19_fmj": 1.5, "556_fmj": 5, "762_fmj": 8 },
  sand: { "9x19_fmj": 22, "556_fmj": 45, "762_fmj": 80 },
};
const depth = (m: number, A: number, v: number, S: number, rho: number, C: number) => {
  const Sp = S * 1e6, k = C * rho * A;
  if (k < 1e-9) return (0.5 * m * v * v) / (Sp * A);
  return (m / k) * Math.log(1 + (C * rho * v * v) / (2 * Sp));
};
const sse = (mat: string, S: number, C: number) => {
  const m = MATERIALS.find((x) => x.id === mat)!;
  let s = 0;
  for (const [id, cm] of Object.entries(T[mat]!)) {
    const a = AMMO.find((x) => x.id === id)!;
    const A = Math.PI * (a.diameterM / 2) ** 2;
    const d = depth(a.massKg, A, a.muzzleVelocityMs, S, m.densityKgM3, C) * 100;
    s += Math.log(d / cm) ** 2;
  }
  return s;
};
let best = { C: 0, tot: 1e9, S: {} as Record<string, number> };
for (let C = 0; C <= 3.01; C += 0.05) {
  let tot = 0; const Ss: Record<string, number> = {};
  for (const mat of Object.keys(T)) {
    let bs = 1e9, bS = 0;
    for (let S = 5; S <= 2000; S *= 1.03) { const e = sse(mat, S, C); if (e < bs) { bs = e; bS = S; } }
    tot += bs; Ss[mat] = bS;
  }
  if (tot < best.tot) best = { C, tot, S: Ss };
}
console.log("best C", best.C.toFixed(2), "sse", best.tot.toFixed(3), Object.fromEntries(Object.entries(best.S).map(([k, v]) => [k, +v.toFixed(0)])));
for (const mat of Object.keys(T)) {
  const m = MATERIALS.find((x) => x.id === mat)!;
  console.log(mat, "(S =", m.strengthJPerCm3, "dziś ->", best.S[mat]!.toFixed(0), ")");
  for (const [id, cm] of Object.entries(T[mat]!)) {
    const a = AMMO.find((x) => x.id === id)!; const A = Math.PI * (a.diameterM / 2) ** 2;
    console.log("  ", id.padEnd(10), "cel", String(cm).padStart(5), "model", (depth(a.massKg, A, a.muzzleVelocityMs, best.S[mat]!, m.densityKgM3, best.C) * 100).toFixed(1).padStart(6), " dziś(liniowy)", (depth(a.massKg, A, a.muzzleVelocityMs, m.strengthJPerCm3, m.densityKgM3, 0) * 100).toFixed(1));
  }
}
