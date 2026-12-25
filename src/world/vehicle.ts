import { sheetNodeDensity, type Grain } from "./field";
import { getMaterial } from "../core/data";

/**
 * Samochód (mały hatchback 3,8 × 1,6 × 1,46 m) jako materiał w polu gęstości: jeden opis dla edytora i map generowanych. Karoseria to powłoka
 * blachy zastępczej wzdłuż powierzchni bryły zadanej odległością od niej (`bodyDist`), z gęstością węzłów 0–1, więc krzywizny są gładkie, a nie
 * schodkowe. Szyby, opony, blok silnika i osie to osobne materiały; nośność, przebicie i pożar liczy ten sam kod co wszędzie. Kształt i wymiary [P].
 */
export const CAR = { L: 3.8, W: 1.6, H: 1.5 } as const;
/** Lakier: szary, niebieski, czerwony (ta sama blacha). */
export const PAINTS = ["sheet_steel", "sheet_steel_blue", "sheet_steel_red"] as const;
export type Paint = (typeof PAINTS)[number];
/** Zapis węzła (i wzdłuż auta od przodu, j w górę od jezdni, k w poprzek); gęstość `v` 0–1, `null` = pusto. */
export type PutNode = (i: number, j: number, k: number, v: number, mat: string | null, grain?: Grain) => void;

const C = 0.025, MID = CAR.W / 2, AXLES = [0.72, 3.02] as const, WHEEL = { r: 0.3, rim: 0.19, in: 0.56, out: 0.76 } as const;
const lerpPts = (p: ReadonlyArray<readonly [number, number]>, x: number): number => {
  for (let i = 1; i < p.length; i++) if (x <= p[i]![0]) { const [a, u] = p[i - 1]!, [b, v] = p[i]!, t = Math.max(0, (x - a) / (b - a)); return u + (v - u) * t; }
  return p[p.length - 1]![1];
};
/** Minimum z zaokrągleniem krawędzi o promieniu ok. `k`. */
const smin = (a: number, b: number, k: number): number => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - (h * h * k) / 4; };
/** Górna krawędź nadwozia bez kabiny: maska, linia okien, tył. */
const BELT = [[0, 0.66], [0.2, 0.76], [1.0, 0.9], [1.3, 0.93], [3.3, 0.96], [3.8, 0.92]] as const;
const windshield = (x: number, y: number): number => ((x - 0.98) * 0.52 - (y - 0.9) * 0.64) / 0.825;
const hatch = (x: number, y: number): number => ((3.12 - x) * 0.47 + (1.42 - y) * 0.48) / 0.672;
const CABIN_W = 0.675;

/** Odległość od powierzchni karoserii (m, dodatnia w środku); `u` = odległość od osi auta. */
function bodyDist(x: number, y: number, u: number): number {
  const front = Math.max(0, 0.5 - x) / 0.5, back = Math.max(0, x - 3.4) / 0.4;
  const half = 0.785 - 0.05 * ((y - 0.55) / 0.35) ** 2 - 0.1 * front * front - 0.05 * back * back;
  let low = smin(lerpPts(BELT, x) - y, half - u, 0.1);
  low = smin(low, x - 0.02 - 0.06 * ((y - 0.45) / 0.3) ** 2, 0.1);
  low = smin(low, 3.78 - 0.04 * ((y - 0.5) / 0.4) ** 2 - x, 0.1);
  low = Math.min(low, y - 0.2);
  // Nadkola: z zewnątrz wycięte, od środka zamknięte tą samą powłoką.
  for (const a of AXLES) low = Math.min(low, Math.max(Math.hypot(x - a, y - WHEEL.r) - 0.355, 0.5 - u));
  if (y < 0.7) return low;
  const roof = 1.46 - 0.035 * ((x - 2.2) / 0.9) ** 2 - 0.03 * (u / 0.6) ** 2 - y;
  return Math.max(low, smin(smin(smin(windshield(x, y), hatch(x, y), 0.06), roof, 0.1), CABIN_W - u, 0.1));
}

/** Buduje samochód przodem w stronę −x; `paint` = materiał blachy. */
export function buildVehicle(put: PutNode, paint: Paint = "sheet_steel_red"): void {
  const T = 1.25 * C, n = (m: number) => Math.round(m / C), lamp = paint === "sheet_steel_red" ? "polycarbonate" : "sheet_steel_red";
  const pane = (m: string): number => sheetNodeDensity(getMaterial(m).typicalThicknessM ?? 0.004, C);
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string | null): void => {
    for (let k = n(z0 + MID); k < n(z1 + MID); k++) for (let j = n(y0); j < n(y1); j++) for (let i = n(x0); i < n(x1); i++) put(i, j, k, 1, mat);
  };
  for (let k = 0; k < n(CAR.W); k++) for (let j = n(0.15); j < n(CAR.H); j++) for (let i = 0; i < n(CAR.L); i++) {
    const x = (i + 0.5) * C, y = (j + 0.5) * C, u = Math.abs((k + 0.5) * C - MID), s = bodyDist(x, y, u);
    if (s < -C || s > T + C) continue;
    // Szyby: jedna warstwa węzłów o grubości szkła zamiast blachy.
    if (y > 0.985 && y < 1.345) {
      const w = windshield(x, y), h = hatch(x, y), side = CABIN_W - u, slope = 1.41 * C;
      if (w < T + C && u < 0.585) { if (w >= 0 && w < slope) put(i, j, k, pane("laminated_glass"), "laminated_glass"); continue; }
      if (h < T + C && u < 0.585) { if (h >= 0 && h < slope) put(i, j, k, pane("tempered_glass"), "tempered_glass"); continue; }
      if (side < T + C && w > 0.09 && h > 0.12 && x < 2.95 && (x < 2.07 || x > 2.17)) { if (side >= 0 && side < C) put(i, j, k, pane("tempered_glass"), "tempered_glass"); continue; }
    }
    const v = Math.min(1, 0.5 + Math.min(s, T - s) / C);
    if (v <= 0) continue;
    const low = y < 0.95, seam = low && y > 0.31 && u > 0.68 && [1.2125, 2.1125, 2.9125].some((q) => Math.abs(x - q) < 0.6 * C);
    const nose = x < 0.3, tail = x > 3.6;
    let mat: string = paint;
    if (seam) mat = "rubber";
    else if (y < 0.47 && (x < 0.2 || x > 3.62)) mat = u < 0.26 && y > 0.335 && y < 0.45 && (x < 0.12 || x > 3.72) ? "pvc" : "rubber"; // zderzaki i tablice
    else if (nose && y > 0.57 && y < 0.695 && u > 0.4 && u < 0.7) mat = "polycarbonate"; // reflektory
    else if (nose && y > 0.52 && y < 0.6 && u < 0.36) mat = "rubber"; // wlot powietrza
    else if (tail && y > 0.66 && y < 0.88 && u > 0.5) mat = lamp;
    put(i, j, k, v, mat);
  }
  // Rama: osie, podłużnice i słupki dachu ze stali przenoszą ciężar na koła.
  for (const a of AXLES) box(a - 0.025, 0.275, -0.68, a + 0.025, 0.325, 0.68, "steel");
  for (const z of [-0.45, 0.4]) box(0.5, 0.225, z, 3.25, 0.275, z + 0.05, "steel");
  // Silnik: odlew o ściankach 2,5 cm na przedniej osi.
  box(0.45, 0.325, -0.275, 0.9, 0.7, 0.275, "steel"); box(0.475, 0.35, -0.25, 0.875, 0.675, 0.25, null);
  // Wnętrze: deska rozdzielcza, dwa fotele, kanapa.
  box(1.2, 0.7, -0.7, 1.4, 0.9, 0.7, "rubber");
  for (const [x, z0, z1] of [[1.65, -0.575, -0.1], [1.65, 0.1, 0.575], [2.5, -0.55, 0.55]] as const) {
    box(x, 0.225, z0, x + 0.45, 0.5, z1, "fabric"); box(x + 0.35, 0.5, z0, x + 0.45, 1.05, z1, "fabric");
  }
  for (const s of [-1, 1]) {
    // Lusterka na podszybiu i klamki.
    const m = (z0: number, z1: number): [number, number] => (s > 0 ? [z0, z1] : [-z1, -z0]), [a, b] = m(0.65, 0.8), [c, d] = m(0.75, 0.8);
    box(1.35, 0.9, a, 1.45, 0.975, b, "rubber"); box(1.35, 0.975, c, 1.45, 1.05, d, "rubber");
    for (const x of [1.925, 2.75]) box(x, 0.8, c, x + 0.125, 0.825, d, "rubber");
    for (const ax of AXLES) for (let j = 0; j < n(2 * WHEEL.r); j++) for (let i = n(ax - WHEEL.r); i < n(ax + WHEEL.r); i++) {
      const dx = (i + 0.5) * C - ax, dy = (j + 0.5) * C - WHEEL.r, r = Math.hypot(dx, dy), v = Math.min(1, 0.5 + (WHEEL.r - r) / C);
      const spoke = r < 0.07 || r > 0.15 || Math.cos(5 * Math.atan2(dy, dx)) > 0.1;
      for (let q = n(WHEEL.in); q < n(WHEEL.out); q++) {
        const k = s > 0 ? n(MID) + q : n(MID) - 1 - q, face = q >= n(0.675) && q < n(0.725);
        if (r > WHEEL.rim) { if (v > 0) put(i, j, k, v, "rubber"); }
        else if (r > WHEEL.rim - 0.025 || (face && spoke) || r < 0.045) put(i, j, k, 1, "steel");
        else put(i, j, k, 0, null);
      }
    }
  }
}
