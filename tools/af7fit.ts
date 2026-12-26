// AF7/AF8: dopasowanie penetracji z deformacją pocisku, rdzeniem AP i przebiciem blachy do pomiarów (źródła i liczby: docs/SOURCES.md).
// Liczy właściwa funkcja gry (`penetrate`), dopasowywane są tylko stałe. Uruchom: npx tsx tools/af7fit.ts (kilka sekund).
import { DEFORM, getAmmo, getMaterial, penetrate, speedAtRange, type Ammo, type Material } from "../src/core";
const x: Record<string, number> = { sandS: 13, sandC: 2.4, woodS: 40, concreteS: 170, steelS: 1100, Y: 420, al: 1.5, F: 2.5 };
const free = ["sandS", "sandC", "woodS", "concreteS", "Y", "al", "F"]; // stal: ciśnienie rozszerzania wnęki, nie dopasowanie
const RHO: Record<string, number> = { sand: 1726, wood: 480, concrete: 2400, steel: 7850 };
const mat = (id: string): Material => ({ ...getMaterial(id), densityKgM3: RHO[id]!, penResistMPa: x[id + "S"]!, penDragC: id === "sand" ? x.sandC : undefined, tumbles: id === "wood", platePerfGPa: undefined });
const am = (id: string, o: Partial<Ammo>): Ammo => ({ ...getAmmo(id), deformMPa: x.Y, penetration: 1, ...o });
const AM: Record<string, () => Ammo> = {
  "9": () => am("9x19_fmj", { deformMPa: 93 }), "556": () => am("556_fmj", { massKg: 0.00356 }), "762": () => am("762_fmj", {}),
  ap: () => am("762_ap", { massKg: 0.0105, core: { massKg: 0.005, diameterM: 0.0061 } }),
};
const v762 = (r: number) => speedAtRange(getAmmo("762_fmj"), getAmmo("762_fmj").muzzleVelocityMs, r);
const P: Array<[string, string, number, number, number, string]> = [
  ["762", "sand", 902, 0.098, 2, "Børvik"], ["ap", "sand", 917, 0.202, 2, "Børvik"],
  ["762", "sand", v762(25), 0.127, 1, "FM"], ["762", "sand", v762(100), 0.114, 1, "FM"], ["762", "sand", v762(200), 0.178, 1, "FM"],
  ["9", "wood", 312, 0.139, 2, "CLT 120–160"], ["556", "wood", 971, 0.317, 2, "CLT"], ["762", "wood", 828, 0.387, 2, "CLT"],
  ["762", "wood", v762(25), 0.33, 1, "FM"], ["762", "wood", v762(100), 0.457, 1, "FM"], ["762", "wood", v762(200), 1.041, 0.2, "FM"],
  ["762", "concrete", v762(25), 0.051, 1, "FM"], ["762", "concrete", v762(100), 0.051, 1, "FM"], ["762", "concrete", v762(200), 0.051, 1, "FM"], ["556", "concrete", 940, 0.045, 1, "FM ≤ 5 cm"],
  ["556", "steel", 930, 0.0107, 2, "3/8″ tak, 1/2″ nie"], ["762", "steel", v762(25), 0.0107, 2, "3/8″ tak, 1/2″ nie"],
];
const depth = (b: string, m: string, v: number) => penetrate(AM[b]!(), AM[b]!(), mat(m), v, 50).depthM;
// Piasek: 12,7 mm AP 505 mm przy 829 m/s i 498 mm przy 673 m/s (stosunek 0,986) – głębokość prawie nie zależy od prędkości.
const lnr = () => { const q = (v: number) => Math.log(1 + (x.sandC! * RHO.sand! * v * v) / (2e6 * x.sandS!)); return q(673) / q(829); };
const err = () => { DEFORM.exponent = x.al!; DEFORM.max = x.F!; return P.reduce((e, [b, m, v, d, w]) => e + w * Math.log(depth(b, m, v) / d) ** 2, 0) + 20 * Math.log(lnr() / 0.986) ** 2; };
let e = err();
for (let step = 0.3, it = 0; it < 3000 && step > 1e-3; it++) {
  let ok = false;
  for (const k of free) for (const s of [1 + step, 1 / (1 + step)]) {
    const old = x[k]!; x[k] = old * s;
    const q = x.sandC! > 3 || x.sandS! < 5 || x.al! > 4 || x.F! > 3.2 ? Infinity : err(); // F: średnica po grzybkowaniu ≤ 1,8 d (Durmuş: 15/9 = 1,7)
    if (q < e - 1e-9) { e = q; ok = true; } else x[k] = old;
  }
  if (!ok) step *= 0.6;
}
err();
console.log("błąd", e.toFixed(3), Object.fromEntries(Object.entries(x).map(([k, v]) => [k, +v.toPrecision(3)])), "piasek 673/829:", lnr().toFixed(3));
for (const [b, m, v, d, , src] of P) { const q = depth(b, m, v); console.log(b.padEnd(4), m.padEnd(9), v.toFixed(0).padStart(4), (d * 1000).toFixed(1).padStart(7), "→", (q * 1000).toFixed(1).padStart(7), `${((q / d - 1) * 100).toFixed(0)}%`.padStart(5), src); }
console.log("kontrola [mm]: AP beton", (depth("ap", "concrete", 850) * 1000).toFixed(0), "drewno", (depth("ap", "wood", 850) * 1000).toFixed(0), "stal", (depth("ap", "steel", 850) * 1000).toFixed(1), "| 9 mm piasek", (depth("9", "sand", 360) * 1000).toFixed(0), "beton", (depth("9", "concrete", 360) * 1000).toFixed(0), "stal", (depth("9", "steel", 360) * 1000).toFixed(1));
// Blacha (Durmuş i in. 2011, 9 mm FMJ 8 g): K z ubytku energii, K = ΔE/(d·t²), energia wyrwanego korka pominięta.
const T: Array<[number, Array<[number, number]>]> = [[0.001, [[377, 339], [370, 336], [341, 311], [329, 291], [311, 270], [300, 262], [272, 229], [260, 216], [238, 192], [211, 158], [153, 79], [137, 35], [97, 0]]], [0.002, [[371, 224], [363, 209], [338, 125], [332, 0]]]];
for (const [t, rows] of T) { const K = rows.map(([a, b]) => (0.004 * (a * a - b * b)) / (0.00901 * t * t) / 1e9); console.log(`blacha ${t * 1000} mm: K [GPa]`, K.map((q) => q.toFixed(1)).join(" "), "średnia", (K.reduce((a, b) => a + b) / K.length).toFixed(1)); }
