import { GRAIN, type Grain } from "./field";

/**
 * Kształty krzywe w polu gęstości: gęstość węzła 0–1 z odległości od powierzchni, więc siatka jest gładka zamiast schodkowej. Wspólne dla
 * edytora (`catalog.ts`) i map generowanych (`gen/brush.ts`): każdy daje swój zapis węzła (`DensityField.roundNode` w swoim układzie).
 */
export type RoundPut = (i: number, j: number, k: number, v: number, mat: string | null, grain?: Grain) => void;

/** Walec pionowy o osi (cx, cz) i promieniu r (węzły), `inner` > 0: pierścień; `mat` = null: wycina. */
export function roundCylinder(put: RoundPut, cx: number, cz: number, r: number, inner: number, y0: number, y1: number, mat: string | null, grain: Grain = 0): void {
  for (let k = Math.floor(cz - r - 0.5); k <= Math.ceil(cz + r + 0.5); k++) for (let i = Math.floor(cx - r - 0.5); i <= Math.ceil(cx + r + 0.5); i++) {
    const d = Math.hypot(i + 0.5 - cx, k + 0.5 - cz), v = Math.min(1, 0.5 + r - d, inner > 0 ? 0.5 + d - inner : 1);
    if (v > 0) for (let j = y0; j < y1; j++) put(i, j, k, v, mat, grain);
  }
}

/** Drzewo liściaste: pień o średnicy 25 cm, zwężony ku górze, i korona z kilku kęp liści (m od osi pnia; łącznie 3,4 m). */
const CROWN = [[0, 2.55, 0, 0.72], [-0.5, 2.2, 0.15, 0.46], [0.48, 2.25, -0.25, 0.48], [0.1, 2.15, 0.52, 0.42], [-0.15, 2.3, -0.52, 0.44], [0.35, 2.75, 0.3, 0.45], [-0.35, 2.85, -0.15, 0.44]] as const;
const CROWN_SLIM = [[0, 2.7, 0, 0.5], [0.16, 2.5, 0.12, 0.38], [-0.15, 2.85, -0.12, 0.38]] as const;
export function roundTree(put: RoundPut, cx: number, cz: number, cell: number, slim = false): void {
  const balls = slim ? CROWN_SLIM : CROWN, R = Math.ceil((slim ? 0.7 : 1.05) / cell);
  for (let j = Math.floor(1.6 / cell); j < Math.ceil(3.4 / cell); j++) for (let k = -R; k < R; k++) for (let i = -R; i < R; i++) {
    const x = (i + 0.5) * cell, y = (j + 0.5) * cell, z = (k + 0.5) * cell;
    let s = -1;
    for (const [a, b, c, r] of balls) s = Math.max(s, r - Math.hypot(x - a, y - b, z - c));
    if (s < -0.1) continue;
    // Nierówności kęp: suma fal w trzech skalach (stały wzór, bez losowości).
    s += 0.045 * Math.sin(11 * x + 3 * y) * Math.sin(12 * y - 4 * z) * Math.sin(10 * z + 5 * x) + 0.022 * Math.sin(29 * x + 7) * Math.sin(31 * y + 2) * Math.sin(27 * z + 4);
    const v = Math.min(1, 0.5 + s / cell);
    if (v > 0) put(Math.round(cx) + i, j, Math.round(cz) + k, v, "foliage");
  }
  for (let j = 0, top = Math.round(2.5 / cell); j < top; j++) roundCylinder(put, cx, cz, (0.13 - 0.03 * (j / top) + 0.04 * Math.exp(-j * cell / 0.12)) / cell, 0, j, j + 1, "wood", GRAIN.y);
}

/** Zaokrągla lico muru z worków: przy odsłoniętej powierzchni (do 3 węzłów w głąb) szew między workami jest wklęsły. `e` = głębokość od lica, `d` = odległość od szwu (węzły). */
export function bagDensity(e: number, d: number, r = 3): number {
  return e >= r ? 1 : Math.max(0, Math.min(1, 0.5 + r - Math.hypot(Math.max(0, r - d), r - e)));
}
