import { DensityField } from "./field";

/**
 * Mur z cegieł (komórki; ix,iy,iz = narożnik, L (wzdłuż x albo z) × H × T): cegła 10 × 2 komórek (25 × 5 cm) na całą grubość, spoiny 1 komórka
 * (2,5 cm) z zaprawy murarskiej: poziome co 3 komórki, pionowe co 10 komórek z przesunięciem o pół cegły w kolejnych warstwach
 * (wiązanie wozówkowe). Zaprawa jest dużo słabsza od cegły (`masonry_mortar`), więc wybuch niszczy najpierw spoiny, a cegły
 * odpadają w całości (patrz `world/blast.ts`).
 */
export function buildBrickWall(f: DensityField, ix: number, iy: number, iz: number, L: number, H: number, T: number, alongZ = false, plaster = false): void {
  // (u wzdłuż muru, v wysokość, w grubość) → pudełko w osiach pola.
  const box = (u0: number, v0: number, w0: number, u1: number, v1: number, w1: number, mat: string): void => {
    if (alongZ) f.fillBox(ix + w0, iy + v0, iz + u0, ix + w1, iy + v1, iz + u1, mat);
    else f.fillBox(ix + u0, iy + v0, iz + w0, ix + u1, iy + v1, iz + w1, mat);
  };
  // Spoina w rzeczywistości ma ~1 cm, a komórka 2,5 cm: warstwy zewnętrzne spoin mają gęstość 0,6 (wpuszczona fuga, cegły widać).
  const mortar = (u0: number, v0: number, u1: number, v1: number): void => {
    box(u0, v0, 0, u1, v1, T, "masonry_mortar");
    for (const w of [0, T - 1]) {
      for (let v = v0; v < v1; v++)
        for (let u = u0; u < u1; u++) {
          const [i, j, k] = alongZ ? [ix + w, iy + v, iz + u] : [ix + u, iy + v, iz + w];
          if (f.inRange(i, j, k)) f.density[f.idx(i, j, k)] = 0.6;
        }
    }
  };
  box(0, 0, 0, L, H, T, "brick");
  for (let j = 2; j < H; j += 3) mortar(0, j, L, j + 1); // spoiny poziome
  for (let course = 0, j = 0; j < H; j += 3, course++) {
    const off = course % 2 === 0 ? 0 : 5;
    for (let u = off + 9; u < L; u += 10) mortar(u, j, u + 1, Math.min(j + 2, H)); // spoiny pionowe
  }
  // Tynk: zewnętrzne warstwy komórek (po jednej z każdej strony, 2,5 cm) z osobnego, słabego materiału. Trzyma się wyłącznie przylegania
  // do muru, więc po wybiciu cegły pod spodem cienkie resztki kruszą się (`crumbleThin`) i tynk odpada wokół otworu.
  if (plaster) {
    for (const w of [0, T - 1]) box(0, 0, w, L, H, w + 1, "plaster");
  }
}

