// Tabela maks. penetracji: amunicja × materiał (prostopadłe uderzenie, v wylotowa).
// Użycie: npm run lab
import { AMMO, MATERIALS, maxPenetrationDepth } from "../src/core";

const pad = (s: string, n: number) => s.padEnd(n);
const header = pad("amunicja", 14) + MATERIALS.map((m) => pad(m.id, 12)).join("");
console.log("Maks. grubość przebicia [cm] przy prędkości wylotowej\n");
console.log(header);
console.log("-".repeat(header.length));
for (const a of AMMO) {
  const row = MATERIALS.map((m) => pad(((maxPenetrationDepth(a, m, a.muzzleVelocityMs) * 100).toFixed(1)), 12));
  console.log(pad(a.id, 14) + row.join(""));
}
