import { MATERIALS } from "../core/data";

const COLORS: Record<string, [number, number, number]> = {
  wood: [0.55, 0.38, 0.22],
  brick: [0.62, 0.27, 0.2],
  concrete: [0.58, 0.58, 0.56],
  steel: [0.42, 0.46, 0.5],
  glass: [0.6, 0.78, 0.85],
  tempered_glass: [0.55, 0.8, 0.8],
  laminated_glass: [0.62, 0.74, 0.88],
  soil: [0.36, 0.27, 0.18],
  plywood: [0.8, 0.64, 0.4],
  gypsum: [0.9, 0.9, 0.86],
  insulation: [0.95, 0.8, 0.42],
  mortar: [0.72, 0.7, 0.64],
  masonry_mortar: [0.76, 0.74, 0.68],
  plaster: [0.86, 0.83, 0.75],
  plaster_ochre: [0.8, 0.6, 0.32],
  plaster_blue: [0.42, 0.55, 0.62],
  pvc: [0.93, 0.93, 0.9],
  polycarbonate: [0.7, 0.85, 0.9],
  sheet_steel: [0.4, 0.44, 0.44],
  sheet_steel_red: [0.6, 0.15, 0.15],
  sheet_steel_blue: [0.13, 0.27, 0.5],
  rubber: [0.07, 0.07, 0.075],
  sand: [0.78, 0.68, 0.45],
  fabric: [0.55, 0.5, 0.35],
  fireclay: [0.8, 0.7, 0.5],
  asphalt: [0.2, 0.2, 0.22],
  cardboard: [0.7, 0.55, 0.35],
  foliage: [0.22, 0.45, 0.2],
  roof_tile: [0.55, 0.22, 0.16],
  char: [0.08, 0.07, 0.07],
  tissue: [0.42, 0.36, 0.3],
};

/** Kolor bazowy dla id materiału z pola (indeks + 1). */
export function colorOf(materialIdx: number): [number, number, number] {
  const m = MATERIALS[materialIdx - 1];
  return (m && COLORS[m.id]) || [0.7, 0.2, 0.7];
}
