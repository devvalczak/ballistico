// UWAGA: stary model sprzed AF7 (bez deformacji pocisku); nie używać do zapisu danych, zastępuje go tools/af7fit.ts.
// Wyznacza penResistMPa: kalibrowane materiały z ponceletfit, reszta tak, by 5.56 FMJ miał tę samą głębokość co stary model liniowy.
import { readFileSync, writeFileSync } from "node:fs";
import { AMMO, penetrationStopDepth } from "../src/core";
const FIT: Record<string, number> = { wood: 55, brick: 150, concrete: 750, sand: 6 };
const TARGET556: Record<string, number> = {};
const a = AMMO.find((x) => x.id === "556_fmj")!;
const A = Math.PI * (a.diameterM / 2) ** 2;
const path = "data/materials.json";
const mats = JSON.parse(readFileSync(path, "utf8")) as { id: string; densityKgM3: number; strengthJPerCm3: number }[];
let txt = readFileSync(path, "utf8");
for (const m of mats) {
  let s = FIT[m.id];
  if (s === undefined) {
    const old = TARGET556[m.id] ?? (0.5 * a.massKg * a.muzzleVelocityMs ** 2) / (m.strengthJPerCm3 * 1e6 * A);
    let lo = 1e-3, hi = 1e5; // MPa; głębokość maleje z S
    for (let i = 0; i < 80; i++) { const mid = Math.sqrt(lo * hi); (penetrationStopDepth(a.massKg, A, a.muzzleVelocityMs, mid * 1e6, m.densityKgM3) > old ? (lo = mid) : (hi = mid)); }
    s = Math.sqrt(lo * hi);
  }
  s = Math.max(s, 0.5);
  const v = s >= 10 ? Math.round(s) : Math.round(s * 100) / 100;
  txt = txt.replace(new RegExp(`("id": "${m.id}",[\\s\\S]*?"strengthJPerCm3": [^,]+,)`), `$1\n    "penResistMPa": ${v},`);
  console.log(m.id.padEnd(16), "S_wybuch", String(m.strengthJPerCm3).padStart(6), "-> penResist", v);
}
writeFileSync(path, txt);
