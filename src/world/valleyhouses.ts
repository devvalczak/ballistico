/**
 * Budynki doliny: domy, stodoły, szopy i płoty typowe dla wsi Pogórza i Bieszczadów (wymiary poglądowe [P], bez wzorca konkretnego domu).
 * Pole 5 cm: ściany 15–30 cm mają po 3–6 komórek. Budowniczy dostaje poziom podłogi `y0` (m w polu); fundament schodzi `FOOT_M` niżej.
 */
import { DensityField, GRAIN } from "./field";
import { SiteField } from "./sitefield";

export const SITE_CELL = 0.05;
/** Ziemia pod najniższym punktem gruntu w polu (m) i zagłębienie fundamentu poniżej podłogi. */
export const FOOT_M = 1.4;
/** Wolne miejsce w polu wokół obrysu (m). */
export const MARGIN = 1;

export interface HouseKind {
  name: string;
  /** Obrys (m) i wysokość nad podłogą. */
  w: number; d: number; h: number;
  build: (b: Brush, w: number, d: number) => void;
  /** Siatka (m), margines wokół obrysu i ziemia pod podłogą, gdy inne niż domyślne (płot: sztachety 2,5 cm). */
  cell?: number; margin?: number;
}
type Box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => void;
export interface Brush {
  fill: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: string, g?: number) => void;
  cut: Box;
  c: number;
}

export function brush(f: DensityField, ox: number, oy: number, oz: number): Brush {
  const c = f.cell, r = (v: number) => Math.round(v / c);
  return {
    c,
    fill: (x0, y0, z0, x1, y1, z1, m, g = 0) => f.fillBox(r(ox + x0), r(oy + y0), r(oz + z0), Math.max(r(ox + x0) + 1, r(ox + x1)), Math.max(r(oy + y0) + 1, r(oy + y1)), Math.max(r(oz + z0) + 1, r(oz + z1)), m, g as never),
    cut: (x0, y0, z0, x1, y1, z1) => f.clearBox(r(ox + x0), r(oy + y0), r(oz + z0), r(ox + x1), r(oy + y1), r(oz + z1)),
  };
}

/** Dach dwuspadowy z kalenicą wzdłuż x: krokwie co 0,9 m, poszycie i pokrycie; szczyty z `gable`. `rise` = wysokość kalenicy nad okapem. */
function gableRoof(b: Brush, w: number, d: number, eave: number, rise: number, cover: string, gable: string, t: number, over = 0.4): void {
  const c = b.c, half = d / 2, slope = rise / half;
  for (let z = -over; z < d + over - 1e-9; z += c) {
    const y = eave + slope * (half - Math.abs(z + c / 2 - half));
    b.fill(-over, y, z, w + over, y + 0.05, z + c, "wood", GRAIN.x);
    b.fill(-over, y + 0.05, z, w + over, y + 0.1, z + c, cover);
    for (let x = 0; x <= w - 0.1; x += (w - 0.1) / Math.round(w / 0.9)) b.fill(x, y - 0.15, z, x + 0.1, y, z + c, "wood", GRAIN.z);
    if (z >= 0 && z < d) for (const x of [0, w - t]) b.fill(x, eave - 0.05, z, x + t, y, z + c, gable, gable === "wood" ? GRAIN.z : 0);
  }
  b.fill(0, eave + rise - 0.35, half - 0.1, w, eave + rise - 0.1, half + 0.1, "wood", GRAIN.x); // płatew kalenicowa
}
/** Okno w ścianie: otwór, rama z drewna, szyba. `along` = oś ściany. */
function windowAt(b: Brush, along: "x" | "z", u: number, y: number, at: number, t: number, w = 1.0, h = 1.2): void {
  const box = (u0: number, y0: number, v0: number, u1: number, y1: number, v1: number, m: string | null): void => {
    const a = along === "x" ? [u0, y0, at + v0, u1, y1, at + v1] as const : [at + v0, y0, u0, at + v1, y1, u1] as const;
    if (m) b.fill(...a, m); else b.cut(...a);
  };
  const m = t / 2;
  box(u, y, 0, u + w, y + h, t, null);
  box(u, y, m - 0.05, u + w, y + h, m + 0.05, "wood");
  box(u + 0.1, y + 0.1, m - 0.05, u + w - 0.1, y + h - 0.1, m + 0.05, null);
  box(u + 0.1, y + 0.1, m, u + w - 0.1, y + h - 0.1, m + b.c, "glass");
  box(u + w / 2 - 0.05, y, m - 0.05, u + w / 2 + 0.05, y + h, m + 0.05, "wood");
}
const door = (b: Brush, u: number, at: number, t: number, w = 0.95): void => {
  b.cut(u, 0, at, u + w, 2.05, at + t);
  b.fill(u, 0, at + t / 2, u + w, 2.05, at + t / 2 + 0.05, "wood", GRAIN.y);
};
function walls(b: Brush, w: number, d: number, y0: number, y1: number, t: number, m: string): void {
  const gx = m === "wood" ? GRAIN.x : 0, gz = m === "wood" ? GRAIN.z : 0;
  b.fill(0, y0, 0, w, y1, t, m, gx); b.fill(0, y0, d - t, w, y1, d, m, gx);
  b.fill(0, y0, t, t, y1, d - t, m, gz); b.fill(w - t, y0, t, w, y1, d - t, m, gz);
}
const footing = (b: Brush, w: number, d: number, t: number, mid?: number): void => {
  walls(b, w, d, -FOOT_M + 0.1, 0, t, "concrete");
  if (mid !== undefined) b.fill(mid, -FOOT_M + 0.1, t, mid + t, 0, d - t, "concrete");
};

export const HOUSES: Record<string, HouseKind> = {
  /** Chałupa z bali pod blachą: sień pośrodku, dwie izby. */
  cottage: {
    name: "chałupa z bali", w: 11, d: 5.6, h: 6.2,
    build: (b, w, d) => {
      const t = 0.15, H = 2.45;
      footing(b, w, d, 0.3, 4);
      b.fill(0.3, -0.15, 0.3, w - 0.3, 0, d - 0.3, "wood", GRAIN.x); b.fill(0, -0.15, 0, w, 0, 0.3, "concrete"); b.fill(0, -0.15, d - 0.3, w, 0, d, "concrete");
      walls(b, w, d, 0, H, t, "wood");
      for (const x of [4, 6]) { b.fill(x, 0, t, x + t, H, d - t, "wood", GRAIN.z); b.cut(x, 0, 2.2, x + t, 2, 3.1); }
      for (let x = 0.5; x < w - 0.3; x += 0.9) b.fill(x, H, 0, x + 0.15, H + 0.2, d, "wood", GRAIN.z); // belki stropu
      b.fill(0, H + 0.2, 0, w, H + 0.25, d, "wood", GRAIN.x);
      gableRoof(b, w, d, H + 0.25, 3.2, "sheet_steel", "wood", 0.1);
      door(b, 4.6, d - t, t);
      for (const x of [0.9, 2.5, 7, 9]) windowAt(b, "x", x, 0.8, d - t, t, 0.9, 1.1);
      for (const x of [1.4, 8]) windowAt(b, "x", x, 0.8, 0, t, 0.9, 1.1);
      b.fill(4.8, 0, 2.3, 5.4, 6.2, 2.9, "brick"); b.cut(4.95, 0.3, 2.45, 5.25, 6.2, 2.75); // komin
    },
  },
  /** Dom murowany parterowy z poddaszem, strop żelbetowy, dachówka. */
  brick: {
    name: "dom murowany", w: 10, d: 8.6, h: 7.4,
    build: (b, w, d) => {
      const t = 0.3, H = 2.65;
      footing(b, w, d, t, 5);
      b.fill(0, -0.15, 0, w, 0, d, "concrete");
      walls(b, w, d, 0, H, t, "brick");
      for (const [a0, a1, m] of [[0, 0.05, "plaster_ochre"]] as const) { b.fill(-a1, 0, -a1, w + a1, H, a0, m); b.fill(-a1, 0, d, w + a1, H, d + a1, m); b.fill(-a1, 0, 0, a0, H, d, m); b.fill(w, 0, 0, w + a1, H, d, m); }
      b.fill(5, 0, t, 5.25, H, d - t, "brick"); b.cut(5, 0, 5.4, 5.25, 2.05, 6.3);
      b.fill(t, 0, 4.2, 5, H, 4.35, "brick"); b.cut(3.4, 0, 4.2, 4.3, 2.05, 4.35);
      b.fill(0, H, 0, w, H + 0.2, d, "concrete");
      gableRoof(b, w, d, H + 0.2, 3.9, "roof_tile", "brick", 0.25, 0.45);
      door(b, 5.6, d - t, t + 0.05);
      for (const x of [1.6, 7.6]) windowAt(b, "x", x, 0.9, d - t, t + 0.05, 1.4, 1.4);
      for (const x of [1.4, 6.6]) windowAt(b, "x", x, 0.9, -0.05, t + 0.05, 1.4, 1.4);
      windowAt(b, "z", 5.8, 0.9, -0.05, t + 0.05, 1.2, 1.4); windowAt(b, "z", 2, 0.9, w - t, t + 0.05, 1.2, 1.4);
      b.fill(4.6, 0, 3.4, 5.3, 7.4, 4.0, "brick"); b.cut(4.8, 0.3, 3.6, 5.1, 7.4, 3.8);
    },
  },
  /** „Kostka” z lat 70.: dwie kondygnacje, stropy żelbetowe, dach płaski. */
  cube: {
    name: "kostka piętrowa", w: 9.6, d: 9.2, h: 6.8,
    build: (b, w, d) => {
      const t = 0.3, H = 2.6;
      footing(b, w, d, t, 4.6);
      b.fill(0, -0.15, 0, w, 0, d, "concrete");
      for (let s = 0; s < 2; s++) {
        const y = s * (H + 0.2);
        walls(b, w, d, y, y + H, t, "brick");
        b.fill(4.6, y, t, 4.9, y + H, d - t, "brick"); b.cut(4.6, y, 5.6, 4.9, y + 2.05, 6.6);
        b.fill(t, y, 4.6, 4.6, y + H, 4.75, "brick"); b.cut(3.2, y, 4.6, 4.1, y + 2.05, 4.75);
        b.fill(0, y + H, 0, w, y + H + 0.2, d, "concrete");
        for (const x of [1.3, 6.4]) { windowAt(b, "x", x, y + 0.9, 0, t, 1.7, 1.4); if (s || x < 5) windowAt(b, "x", x, y + 0.9, d - t, t, 1.7, 1.4); }
        windowAt(b, "z", 2, y + 0.9, 0, t, 1.2, 1.4); windowAt(b, "z", 6.4, y + 0.9, w - t, t, 1.2, 1.4);
      }
      door(b, 6.8, d - t, t);
      b.fill(-0.25, 5.6, -0.25, w + 0.25, 5.65, d + 0.25, "asphalt"); // papa
      b.fill(5.2, 5.6, 4, 5.9, 6.8, 4.6, "brick");
    },
  },
  /** Stodoła: szkielet ze słupów i rygli, deski, wrota, blacha. */
  barn: {
    name: "stodoła", w: 13, d: 7.6, h: 7.6,
    build: (b, w, d) => {
      const H = 3.4;
      walls(b, w, d, -FOOT_M + 0.1, 0.1, 0.3, "concrete");
      const px = [0, 3.2, 4.8, 8, 9.6, w - 0.2];
      for (const z of [0, d - 0.2]) { for (const x of px) b.fill(x, 0.1, z, x + 0.2, H, z + 0.2, "wood", GRAIN.y); for (const y of [0.1, 1.7, H - 0.2]) b.fill(0, y, z, w, y + 0.2, z + 0.2, "wood", GRAIN.x); }
      for (const x of [0, w - 0.2]) { for (const z of [2.4, 5]) b.fill(x, 0.1, z, x + 0.2, H, z + 0.2, "wood", GRAIN.y); for (const y of [0.1, 1.7, H - 0.2]) b.fill(x, y, 0, x + 0.2, y + 0.2, d, "wood", GRAIN.z); }
      for (const x of px) b.fill(x, H - 0.2, 0, x + 0.2, H, d, "wood", GRAIN.z); // ściągi
      b.fill(0, 0.1, -0.05, w, H, 0, "wood", GRAIN.y); b.fill(0, 0.1, d, w, H, d + 0.05, "wood", GRAIN.y);
      b.fill(-0.05, 0.1, 0, 0, H, d, "wood", GRAIN.y); b.fill(w, 0.1, 0, w + 0.05, H, d, "wood", GRAIN.y);
      b.cut(5, 0.1, d - 0.2, 8, 3.1, d + 0.05); // wrota otwarte
      gableRoof(b, w, d, H, 3.9, "sheet_steel", "wood", 0.05);
    },
  },
  shed: {
    name: "szopa", w: 4.4, d: 3.2, h: 3.2,
    build: (b, w, d) => {
      const H = 2.1;
      for (const x of [0, w - 0.15]) for (const z of [0, d - 0.15]) b.fill(x, -0.6, z, x + 0.15, H, z + 0.15, "wood", GRAIN.y);
      walls(b, w, d, 0, H, 0.05, "wood"); b.cut(1.6, 0, d - 0.05, 2.6, 2, d);
      b.fill(0, H - 0.1, 0, w, H, 0.15, "wood", GRAIN.x); b.fill(0, H - 0.1, d - 0.15, w, H, d, "wood", GRAIN.x);
      gableRoof(b, w, d, H, 0.9, "sheet_steel", "wood", 0.05, 0.2);
    },
  },
  /** Przęsła płotu sztachetowego 6 m: słupki, dwie żerdzie, sztachety. */
  fence: {
    name: "płot", w: 6, d: 0.2, h: 1.3, cell: 0.025, margin: 0.25,
    build: (b, w) => {
      for (const x of [0, 2, 4, w - 0.1]) b.fill(x, -0.7, 0, x + 0.1, 1.15, 0.1, "wood", GRAIN.y);
      for (const y of [0.3, 0.85]) b.fill(0, y, 0.1, w, y + 0.1, 0.15, "wood", GRAIN.x);
      for (let x = 0.05; x < w - 0.05; x += 0.15) b.fill(x, 0.1, 0.15, x + 0.1, 1.15, 0.2, "wood", GRAIN.y);
    },
  },
};
export type HouseId = string;

export interface SiteBox { nx: number; ny: number; nz: number; ox: number; oy: number; oz: number; cell: number }
/** Rozmiar pola i położenie podłogi w nim: obrys z marginesem, `under` m ziemi pod podłogą. */
export function siteBox(id: HouseId, under: number): SiteBox {
  const k = HOUSES[id]!, c = k.cell ?? SITE_CELL, m = k.margin ?? MARGIN, n = (v: number) => Math.ceil(v / c / 2) * 2;
  return { nx: n(k.w + 2 * m), ny: n(under + k.h + 0.3), nz: n(k.d + 2 * m), ox: m, oy: under, oz: m, cell: c };
}
export function buildSite(id: HouseId, under: number): SiteField {
  const s = siteBox(id, under), f = new SiteField(s.nx, s.ny, s.nz, s.cell);
  HOUSES[id]!.build(brush(f, s.ox, s.oy, s.oz), HOUSES[id]!.w, HOUSES[id]!.d);
  return f;
}
