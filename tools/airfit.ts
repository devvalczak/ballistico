// Nadciśnienie czołowe fali: nasza funkcja `airOverpressurePa` (Kinney–Graham, wybuch naziemny) vs Kinney–Graham wolna przestrzeń i dawny wzór Millsa (1772/Z³ − 114/Z² + 108/Z).
import { airOverpressurePa, SURFACE_BURST_FACTOR, TNT_J_PER_KG } from "../src/core/blast";
const kg = (z: number) => {
  const a = 808 * (1 + (z / 4.5) ** 2);
  const b = Math.sqrt(1 + (z / 0.048) ** 2) * Math.sqrt(1 + (z / 0.32) ** 2) * Math.sqrt(1 + (z / 1.35) ** 2);
  return (a / b) * 101.325; // kPa
};
console.log("Z[m/kg^1/3]  gra[kPa]  K-G wolna  dawny Mills");
for (const z of [0.8, 1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40]) {
  const game = airOverpressurePa(TNT_J_PER_KG / SURFACE_BURST_FACTOR, z) / 1000; // W_eff = 1 kg, więc r = Z
  const mills = 1772 / z ** 3 - 114 / z ** 2 + 108 / z;
  console.log(String(z).padStart(5), game.toFixed(1).padStart(10), kg(z).toFixed(1).padStart(10), mills.toFixed(1).padStart(12));
}
