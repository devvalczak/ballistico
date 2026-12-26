import type { Material, TraceEvent, Vec3 } from "../core";
import { createRng } from "../core/rng";
import type { Bounds, CarveOptions, DensityField, Grain } from "./field";
import { ISO, materialIdFromIndex, materialIndex, ISO_D } from "./field";
import { crackZoneDamage, crackZoneRadiusM, crackZoneStrengths } from "../core/crackzone";

export interface DamageParams {
  /** Mnożnik promienia tunelu względem fizycznego (kula 5.56 ma 3 mm, siatka 2,5 cm). */
  tunnelScale: number;
  /** Minimalny promień tunelu (w komórkach), by dziura była widoczna na siatce. */
  minTunnelCells: number;
  /** Stosunek głębokości/grubości, od którego pojawia się efekt po drugiej stronie. */
  backStart: number;
  /** Stosunek, przy którym efekt osiąga pełną siłę (1 = granica przebicia). */
  backFull: number;
  /** Maks. wysokość wybrzuszenia materiałów plastycznych (w komórkach). */
  bulgeMaxCells: number;
  /** Maks. głębokość odprysku kruchych materiałów jako ułamek grubości ściany. */
  spallMaxFraction: number;
  /** Wygięcie plastyczne: przemieszczenie (m) płyty o grubości `bendThickRef` przy energii 1000 J. */
  bendBase: number;
  /** Maks. przemieszczenie wygięcia (m); rośnie dla cienkich fragmentów, np. rogów i krawędzi. */
  bendMax: number;
  /** Promień strefy wygięcia (m). */
  bendRadius: number;
  /** Grubość odniesienia (m): cieńsze fragmenty giną się łatwiej, grubsze trudniej. */
  bendThickRef: number;
  /** Energia (J), przy której krater ma „nominalny” rozmiar; większa/mniejsza skaluje go pierwiastkiem. */
  referenceEnergy: number;
  /** Nominalny rozmiar krateru względem promienia z rdzenia (po przeskalowaniu do siatki). */
  craterScale: number;
  /** Maks. głębokość krateru jako ułamek promienia otwarcia (płytka czasza; 1 = półkula). */
  craterDepthRatio: number;
}

export const DEFAULT_DAMAGE: DamageParams = {
  tunnelScale: 2.5,
  minTunnelCells: 0.9,
  backStart: 0.12,
  backFull: 0.7,
  bulgeMaxCells: 2.0,
  spallMaxFraction: 0.35,
  bendBase: 0.02,
  bendMax: 0.1,
  bendRadius: 0.14,
  bendThickRef: 0.05,
  referenceEnergy: 1500,
  craterScale: 0.6,
  craterDepthRatio: 0.55,
};

type ImpactEvent = Extract<TraceEvent, { kind: "impact" }>;
type Fracture = NonNullable<Material["fracture"]>;

function union(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    i0: Math.min(a.i0, b.i0),
    j0: Math.min(a.j0, b.j0),
    k0: Math.min(a.k0, b.k0),
    i1: Math.max(a.i1, b.i1),
    j1: Math.max(a.j1, b.j1),
    k1: Math.max(a.k1, b.k1),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });

/** Baza stycznej do powierzchni o normalnej n. */
function tangents(n: Vec3): [Vec3, Vec3] {
  const h: Vec3 = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const t1 = norm(cross(n, h));
  return [t1, cross(n, t1)];
}

/** Kierunek słojów rzutowany na powierzchnię (jednostkowy); null, gdy brak lub słoje prostopadłe do powierzchni. */
function grainAlong(grain: Grain, n: Vec3): Vec3 | null {
  const g: Vec3 | null =
    grain === 1 ? { x: 1, y: 0, z: 0 } : grain === 2 ? { x: 0, y: 1, z: 0 } : grain === 3 ? { x: 0, y: 0, z: 1 } : null;
  if (!g) return null;
  const u = add(g, n, -dot(g, n));
  return Math.hypot(u.x, u.y, u.z) < 0.25 ? null : norm(u);
}

interface Ctx {
  f: DensityField;
  rnd: () => number;
  c: number;
  seed: number;
}

/** Czasza kulista: promień otwarcia `a`, głębokość `d` w głąb (`inward`), wycinana tylko po stronie materiału. */
function cap(ctx: Ctx, p: Vec3, inward: Vec3, a: number, d: number, extra: CarveOptions = {}): Bounds | null {
  const R = (a * a + d * d) / (2 * d);
  const k = d - R; // środek kuli: za powierzchnią (k < 0) dla płytkiej czaszy
  // Czasza leży w odległości ≤ (promień otwarcia + głębokość) od punktu `p`: dalej nic nie wycinamy (kula bywa wielokrotnie większa od czaszy).
  const aPar = extra.stretch ? a / Math.max(extra.stretch.s, 1e-3) : a;
  // Nierówność powierzchni liczymy od rozmiaru czaszy (a + d), nie kuli: na płytkiej czaszy kula bywa wielokrotnie większa, a nierówność
  // rzędu promienia kuli wycinałaby metry poza czaszą (i, obcięta pudełkiem `reach`, dawała kwadratowe dziury). Dla czaszy o głębokości
  // ≥ 0,4·a to to samo co promień kuli (R ≤ a + d).
  const jitter = extra.jitter ? { ...extra.jitter, scale: Math.min(R, a + d) } : undefined;
  const reach = Math.max(a, aPar) + d + (jitter ? jitter.amp * jitter.scale! : 0) + 2 * ctx.c;
  return ctx.f.carveSphere(p.x + inward.x * k, p.y + inward.y * k, p.z + inward.z * k, R, {
    gate: { px: p.x, py: p.y, pz: p.z, nx: inward.x, ny: inward.y, nz: inward.z },
    reach,
    ...extra,
    ...(jitter ? { jitter } : {}),
  });
}

/** Czasza wydłużona wzdłuż kierunku u (w płaszczyźnie powierzchni): półoś u = aPar, w poprzek aPerp. */
function slotCap(
  ctx: Ctx, p: Vec3, inward: Vec3, u: Vec3, aPerp: number, aPar: number, d: number, jitter?: CarveOptions["jitter"],
): Bounds | null {
  return cap(ctx, p, inward, aPerp, d, {
    stretch: { ux: u.x, uy: u.y, uz: u.z, s: aPerp / aPar },
    ...(jitter ? { jitter } : {}),
  });
}

/**
 * Krater o kształcie zależnym od sposobu pękania materiału. Wszystkie warianty są ograniczone
 * do strony materiału (półprzestrzeń) i skalowane promieniem otwarcia `a` oraz głębokością `d`.
 */
function crater(ctx: Ctx, fracture: Fracture, grain: Grain, p: Vec3, inward: Vec3, a: number, d: number): Bounds | null {
  const { c, rnd } = ctx;
  let dirty: Bounds | null = null;
  const [t1, t2] = tangents(inward);

  switch (fracture) {
    case "ductile":
      return cap(ctx, p, inward, a, d);

    case "powder":
      // Pył: szeroki, płytszy, bardzo nierówny krater.
      return cap(ctx, p, inward, a * 1.25, Math.max(0.5 * c, d * 0.8), {
        jitter: { amp: 0.45, freq: 1 / (3 * c), seed: ctx.seed },
      });

    case "crumble": {
      // Kruszenie: nierówny brzeg + odpryski wokół krawędzi (wyszczerbiona krawędź).
      dirty = cap(ctx, p, inward, a, d, { jitter: { amp: 0.35, freq: 1 / (3 * c), seed: ctx.seed } });
      const chips = 3 + Math.floor(rnd() * 4);
      for (let i = 0; i < chips; i++) {
        const th = rnd() * Math.PI * 2;
        const rho = a * (0.7 + 0.5 * rnd());
        const q = add(add(p, t1, Math.cos(th) * rho), t2, Math.sin(th) * rho);
        const ac = Math.max(1.0 * c, a * (0.3 + 0.25 * rnd()));
        const dc = Math.max(0.5 * c, d * (0.35 + 0.3 * rnd()));
        dirty = union(dirty, cap(ctx, q, inward, ac, dc, { jitter: { amp: 0.3, freq: 1 / (2.5 * c), seed: ctx.seed + 7 + i } }));
      }
      return dirty;
    }

    case "shatter":
      return null; // pęknięcia tafli liczy `shatterCracks` (potrzebuje energii i grubości, więc woła je `applyImpact`)

    case "grain": {
      // Drewno pęka wzdłuż słojów: wąska, długa szczelina + drzazgi.
      const u = grainAlong(grain, inward) ?? t1;
      const aPerp = Math.max(1.4 * c, a * 0.5);
      const aPar = aPerp * 2.8;
      dirty = slotCap(ctx, p, inward, u, aPerp, aPar, d, { amp: 0.2, freq: 1 / (2.5 * c), seed: ctx.seed });
      const v = cross(inward, u);
      const splinters = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < splinters; i++) {
        const off = (rnd() * 2 - 1) * aPerp * 1.1;
        const along = (rnd() * 2 - 1) * aPar * 0.4;
        const len = aPar * (0.7 + 0.7 * rnd());
        const sgn = rnd() < 0.5 ? 1 : -1;
        const s0 = add(add(add(p, v, off), u, along), inward, Math.max(0.5 * c, d * 0.6));
        dirty = union(
          dirty,
          ctx.f.carveTube(s0.x, s0.y, s0.z, s0.x + u.x * len * sgn, s0.y + u.y * len * sgn, s0.z + u.z * len * sgn, 0.55 * c),
        );
      }
      return dirty;
    }

    case "ply": {
      // Sklejka: warstwy o krzyżowych włóknach pękają w dwóch kierunkach (krzyż) i rozwarstwiają się.
      const u1 = grainAlong(2, inward) ?? t1;
      const u2 = norm(cross(inward, u1));
      const aPerp = Math.max(1.4 * c, a * 0.5);
      dirty = slotCap(ctx, p, inward, u1, aPerp, aPerp * 3.2, d);
      dirty = union(dirty, slotCap(ctx, p, inward, u2, aPerp, aPerp * 2.2, d));
      // Rozwarstwienie: płytki płat zewnętrznej warstwy wokół otworu (mniejszy niż ramiona krzyża).
      return union(
        dirty,
        cap(ctx, p, inward, a * 1.1, Math.max(0.5 * c, d * 0.5), { jitter: { amp: 0.25, freq: 1 / (3 * c), seed: ctx.seed + 3 } }),
      );
    }
  }
}

/**
 * Szkło: dziura od pocisku (tunel liczy `applyImpact`) i pęknięcia. Promieniste wychodzą z punktu trafienia we wszystkich kierunkach
 * w płaszczyźnie tafli, długość każdego to `reach` (m) z jitterem; przy dłuższych jest też pierścień wokół otworu. Pęknięcie to ciąg
 * usuniętych węzłów (pas o szerokości węzła przez całą grubość), więc kawałek tafli otoczony pęknięciami, które dochodzą do ramy albo
 * zamykają się, traci spójność i odpada zwykłym mechanizmem odrywania (bez osobnej logiki „sypania” szyby).
 */
function shatterCracks(ctx: Ctx, p: Vec3, inward: Vec3, thickness: number, reach: number, spacing = 0, cohesive = false): Bounds | null {
  const { c, rnd, f } = ctx;
  const [t1, t2] = tangents(inward);
  // Płaszczyzna pęknięć: środek grubości tafli.
  const mid = add(p, inward, Math.max(0, Math.min(thickness, 4 * c)) * 0.5);
  // Pęknięcia biegną tylko w materiale tafli (nie w betonowej ramie ani w sąsiedniej szybie): materiał z węzła przy środku pęknięć.
  let only = 0;
  for (const o of [0, 0.5, -0.5, 1, -1]) { only = f.materialAt(mid.x + inward.x * o * c, mid.y + inward.y * o * c, mid.z + inward.z * o * c); if (only > 0) break; }
  if (only === 0) return null;
  const radius = 0.72 * c; // odcinek pęknięcia obejmuje po jednym węźle w poprzek, także po przekątnej siatki
  const n = Math.round(clamp(5 + reach * 5, 6, 10));
  const phase = rnd() * Math.PI * 2;
  let dirty: Bounds | null = null;
  for (let i = 0; i < n; i++) {
    const th = phase + ((i + 0.6 * (rnd() - 0.5)) / n) * Math.PI * 2;
    const len = reach * (0.65 + 0.7 * rnd());
    const e = add(add(mid, t1, Math.cos(th) * len), t2, Math.sin(th) * len);
    dirty = union(dirty, f.fractureTube(mid.x, mid.y, mid.z, e.x, e.y, e.z, radius, cohesive, only));
  }
  // Pierścień (pęknięcie obwodowe) wokół otworu: odcina środek tafli, gdy pęknięcia są długie.
  const ringR = reach * 0.45;
  if (reach > 0.3 && ringR > 2.5 * c) {
    const segs = 18;
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2;
      const q0 = add(add(mid, t1, Math.cos(a0) * ringR), t2, Math.sin(a0) * ringR);
      const q1 = add(add(mid, t1, Math.cos(a1) * ringR), t2, Math.sin(a1) * ringR);
      dirty = union(dirty, f.fractureTube(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z, radius, cohesive, only));
    }
  }
  // Szkło hartowane: siatka pęknięć w całym zasięgu (kwadrat o boku 2·reach, ograniczony do 1,5 m od trafienia).
  if (spacing > 0) {
    const half = Math.min(reach, 1.5);
    const lines = Math.floor(half / spacing);
    for (let q = -lines; q <= lines; q++) {
      const o1 = add(mid, t1, q * spacing);
      const a1 = add(o1, t2, -half), b1 = add(o1, t2, half);
      dirty = union(dirty, f.fractureTube(a1.x, a1.y, a1.z, b1.x, b1.y, b1.z, radius, cohesive, only));
      const o2 = add(mid, t2, q * spacing);
      const a2 = add(o2, t1, -half), b2 = add(o2, t1, half);
      dirty = union(dirty, f.fractureTube(a2.x, a2.y, a2.z, b2.x, b2.y, b2.z, radius, cohesive, only));
    }
  }
  return dirty;
}

/**
 * Pęknięcie całej tafli od fali (nie od pocisku): energia `energyJ` wprowadzona w płytę rozchodzi się jak po trafieniu (te same
 * pęknięcia promieniste, siatka hartowanego, folia klejonego), tylko środek jest w środku masy tafli.
 */
export function shatterPlate(f: DensityField, center: Vec3, inward: Vec3, thickness: number, energyJ: number, mat: Material, seed = 1): Bounds | null {
  const c = f.cell;
  const ctx: Ctx = { f, rnd: createRng(seed >>> 0), c, seed: (seed % 1000) / 10 };
  const reach = (mat.crackReachMPerSqrtJ ?? 0.07) * Math.sqrt(Math.max(0, energyJ));
  return shatterCracks(ctx, center, inward, thickness, reach, mat.crackSpacingM ?? 0, mat.crackCohesive ?? false);
}

/** Normalna zewnętrzna powierzchni w punkcie (−gradient gęstości); `fallback`, gdy pole jest płaskie. */
function outwardNormal(f: DensityField, p: Vec3, fallback: Vec3): Vec3 {
  const g = f.gradient(p.x, p.y, p.z);
  const l = Math.hypot(g[0], g[1], g[2]);
  return l < 1e-6 ? fallback : { x: -g[0] / l, y: -g[1] / l, z: -g[2] / l };
}

/**
 * Jaka część otoczenia punktu uderzenia (tarcza o promieniu R prostopadła do toru, w połowie
 * grubości) jest litym materiałem: ~1 w środku płyty, ~0,5 przy krawędzi, ~0,25 w rogu.
 * Im mniej materiału dookoła, tym łatwiej się wygina (wspornik zamiast podpartej płyty).
 */
function supportFraction(f: DensityField, center: Vec3, dir: Vec3, R: number): number {
  const [u, v] = tangents(dir);
  const step = f.cell;
  let solid = 0;
  let total = 0;
  for (let a = -R; a <= R; a += step)
    for (let b = -R; b <= R; b += step) {
      if (Math.hypot(a, b) > R) continue;
      total++;
      if (f.sample(center.x + u.x * a + v.x * b, center.y + u.y * a + v.y * b, center.z + u.z * a + v.z * b) >= 0.5) solid++;
    }
  return total ? solid / total : 1;
}

/**
 * Odspojenie warstwy przylegającej (tynk): uderzenie w podłoże pod nią wprawia warstwę w drganie i odspaja krąg o polu E/G
 * (G = `bondEnergyJPerM2` warstwy), a odspojony tynk odpada razem z kratera. Węzły tej warstwy w kręgu (do 1,6 komórki od powierzchni
 * podłoża, na zewnątrz) znikają. Zwraca obszar zmiany (null, gdy nad podłożem nie ma takiej warstwy).
 */
function skinSpall(ctx: Ctx, p: Vec3, outward: Vec3, energyJ: number, materials: Map<string, Material>): Bounds | null {
  const { f, c } = ctx;
  // Od strony wlotu tunel jest już wycięty w samej warstwie, więc gdy na osi jest pusto, sondujemy tuż obok otworu.
  const [t1, t2] = tangents(outward);
  let probe = 0, g: number | undefined;
  for (const [a, b] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]] as const) {
    const q = add(add(add(p, outward, 0.75 * c), t1, a * c), t2, b * c);
    if (f.sample(q.x, q.y, q.z) < 0.5) continue;
    probe = f.materialAt(q.x, q.y, q.z);
    g = probe > 0 ? materials.get(materialIdFromIndex(probe))?.bondEnergyJPerM2 : undefined;
    break;
  }
  if (!g) return null;
  const R = Math.min(0.5, Math.sqrt(Math.max(0, energyJ) / (Math.PI * g)));
  if (R < c) return null;
  const reach = R + 2 * c;
  const i0 = Math.max(0, Math.floor((p.x - reach) / c)), i1 = Math.min(f.nx - 1, Math.ceil((p.x + reach) / c));
  const j0 = Math.max(0, Math.floor((p.y - reach) / c)), j1 = Math.min(f.ny - 1, Math.ceil((p.y + reach) / c));
  const k0 = Math.max(0, Math.floor((p.z - reach) / c)), k1 = Math.min(f.nz - 1, Math.ceil((p.z + reach) / c));
  let changed = false;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const n = f.idx(i, j, k);
        if (f.dens[n]! <= 0 || f.getMaterial(i, j, k) !== probe) continue;
        const dx = i * c - p.x, dy = j * c - p.y, dz = k * c - p.z;
        const h = dx * outward.x + dy * outward.y + dz * outward.z; // wysokość nad powierzchnią podłoża
        if (h < -0.5 * c || h > 1.6 * c) continue;
        const rad = Math.hypot(dx - h * outward.x, dy - h * outward.y, dz - h * outward.z);
        if (rad > R) continue;
        f.dens[n] = 0;
        changed = true;
      }
  return changed ? { i0: i0 - 1, j0: j0 - 1, k0: k0 - 1, i1: i1 + 1, j1: j1 + 1, k1: k1 + 1 } : null;
}

function seedFor(p: Vec3): number {
  const h = (Math.floor(p.x * 1000) * 73856093) ^ (Math.floor(p.y * 1000) * 19349663) ^ (Math.floor(p.z * 1000) * 83492791);
  return h >>> 0;
}

/**
 * Zamienia jedno zderzenie na zmiany pola gęstości:
 *  - rykoszet: płytki żłobek,
 *  - wejście: krater o kształcie zależnym od materiału (kruszenie, szczelina wzdłuż słojów, krzyż
 *    sklejki, pył, gładkie wgniecenie) + tunel,
 *  - przebicie: odprysk po stronie wyjścia (też zależny od materiału),
 *  - zatrzymanie blisko tylnej ściany: materiały plastyczne (stal) wybrzuszają się, pozostałe
 *    odpryskują po drugiej stronie bez przebicia.
 * Rozmiar krateru skaluje się pierwiastkiem z energii oddanej tej warstwie, więc cienka ścianka
 * pustaka nie dostaje takiego krateru jak lity beton. Granice warstw wewnątrz ściany nie mają wolnej
 * powierzchni, więc nie powstaje tam krater wejścia ani odprysk wyjścia.
 */
export function applyImpact(
  f: DensityField,
  e: ImpactEvent,
  materials: Map<string, Material>,
  params: DamageParams = DEFAULT_DAMAGE,
  rnd?: () => number,
): Bounds | null {
  const { hit, result: r, dir } = e;
  const mat = materials.get(hit.materialId);
  if (!mat) return null;
  const c = f.cell;
  const p = hit.point;
  const T = hit.thickness;
  const seed = seedFor(p);
  const ctx: Ctx = { f, rnd: rnd ?? createRng(seed), c, seed: (seed % 1000) / 10 };
  const fracture: Fracture = mat.fracture ?? (mat.brittleness < 0.4 ? "ductile" : "crumble");

  // Czasze ustawiamy względem powierzchni (nie toru), a głębokości liczymy wzdłuż normalnej:
  // przy ukosie ta sama energia daje płytszy, a nie głębszy krater.
  const inN: Vec3 = { x: -hit.normal.x, y: -hit.normal.y, z: -hit.normal.z };
  const cosInc = clamp(-dot(dir, hit.normal), 0.15, 1);
  const Tn = T * cosInc;

  const tunnelR = Math.max(r.tunnelRadius * params.tunnelScale, c * params.minTunnelCells);
  const ef = clamp(Math.sqrt(r.energyDeposited / params.referenceEnergy), 0.35, 1.5);
  const floorA = c * (1.0 + Math.min(ef, 1)); // poniżej ~2 komórek kratery wychodzą kwadratowe
  const a = Math.max(tunnelR * (r.entryCraterRadius / r.tunnelRadius) * ef * params.craterScale, floorA);
  const grain = f.grainAt(p.x + dir.x * c * 0.5, p.y + dir.y * c * 0.5, p.z + dir.z * c * 0.5);

  if (r.outcome === "ricochet") {
    const rr = a * 0.8;
    return cap(ctx, p, inN, rr, Math.max(0.5 * c, rr * 0.3));
  }

  // Granice warstw nie mają wolnej powierzchni: bez krateru wejścia / odprysku wyjścia.
  const entryInt = !!hit.entryInterface;
  const exitInt = !!hit.exitInterface;
  let dirty: Bounds | null = null;

  // Materiał plastyczny, który zatrzymał pocisk, przyjął całą jego energię: wygina się
  // (wgniecenie z przodu + wybrzuszenie z tyłu). Cieńszy fragment (róg, krawędź) wygina się mocniej,
  // bo ma mniej materiału, który pracuje. Robimy to przed kraterem, na nienaruszonej geometrii.
  if (fracture === "ductile" && r.outcome === "stop" && !exitInt) {
    const mid = Math.min(T * 0.5, r.tunnelDepth + 0.5 * T);
    const center: Vec3 = { x: p.x + dir.x * mid, y: p.y + dir.y * mid, z: p.z + dir.z * mid };
    // Zasięg wybrzuszenia rośnie z pierwiastkiem grubości (długość fali zginania płyty): cienka tafla wygina się lokalnie, gruba płyta na większym obszarze.
    const R = Math.max(params.bendRadius * Math.sqrt(clamp(T / params.bendThickRef, 0.25, 4)), a * 2.2);
    const support = clamp(supportFraction(f, center, dir, R), 0.2, 1);
    const stiff = clamp(T / params.bendThickRef, 0.3, 3) * support;
    const D = clamp((params.bendBase * Math.sqrt(r.energyDeposited / 1000)) / stiff, 0, params.bendMax);
    if (D >= 0.1 * c) dirty = union(dirty, f.warp(center.x, center.y, center.z, R, dir.x * D, dir.y * D, dir.z * D));
  }

  // Warstwa przylegająca od strony wejścia (tynk na murze): odspaja się w kręgu o polu E/G.
  if (entryInt) dirty = union(dirty, skinSpall(ctx, p, hit.normal, r.energyDeposited, materials));
  if (exitInt && r.outcome === "penetrate") {
    const px: Vec3 = { x: p.x + dir.x * T, y: p.y + dir.y * T, z: p.z + dir.z * T };
    dirty = union(dirty, skinSpall(ctx, px, dir, r.energyDeposited * 0.5, materials)); // od tyłu słabiej: szok przechodzi przez materiał
  }

  if (fracture === "shatter" && !entryInt) {
    const reach = (mat.crackReachMPerSqrtJ ?? 0.07) * Math.sqrt(Math.max(0, r.energyDeposited));
    dirty = union(dirty, shatterCracks(ctx, p, inN, T, reach, mat.crackSpacingM ?? 0, mat.crackCohesive ?? false));
  }

  if (!entryInt && fracture !== "shatter") {
    const dEntry = clamp(r.tunnelDepth * cosInc, 0.6 * c, Math.max(0.5 * c, Math.min(params.craterDepthRatio * a, 0.5 * Tn)));
    dirty = union(dirty, crater(ctx, fracture, grain, p, inN, a, dEntry));
  }

  // Tunel to walec o płaskich końcach, żeby tunele kolejnych warstw łączyły się bez kulistych
  // „gryzów" na granicach. Półkulisty koniec ma tylko tunel zatrzymanego pocisku, i to od
  // głębokości zatrzymania pomniejszonej o promień (inaczej byłby głębszy, niż pozwala energia).
  if (r.outcome === "penetrate") {
    const L = r.tunnelDepth;
    dirty = union(dirty, f.carveTube(p.x, p.y, p.z, p.x + dir.x * L, p.y + dir.y * L, p.z + dir.z * L, tunnelR));
  } else {
    const L = r.tunnelDepth - tunnelR; // płytsze zatrzymanie to samo wgłębienie, bez tunelu
    if (L > 0)
      dirty = union(dirty, f.carveTube(p.x, p.y, p.z, p.x + dir.x * L, p.y + dir.y * L, p.z + dir.z * L, tunnelR, false, true));
  }

  // Strefa spękań wokół tunelu (AF2): uszkodzenie z rozszerzania wnęki zapisane w polu; analiza nośności widzi tylko je.
  if (fracture !== "shatter") dirty = union(dirty, crackZone(f, hit.materialId, mat, p, dir, Math.max(r.tunnelDepth, 0), r.tunnelRadius));

  const back: Vec3 = { x: p.x + dir.x * T, y: p.y + dir.y * T, z: p.z + dir.z * T };

  if (r.outcome === "penetrate") {
    if (exitInt || fracture === "shatter") return dirty; // szkło: pęknięcia już policzone przy wejściu, bez krateru wyjścia
    const a2 = Math.max(tunnelR * (r.exitCraterRadius / r.tunnelRadius) * ef * params.craterScale, floorA);
    const exitIn = outwardNormal(f, back, dir);
    const d2 = clamp(0.5 * Tn, 0.5 * c, Math.max(0.5 * c, params.craterDepthRatio * a2 * 1.4)); // odprysk z tyłu jest głębszy niż krater wejścia
    return union(dirty, crater(ctx, fracture, grain, back, { x: -exitIn.x, y: -exitIn.y, z: -exitIn.z }, a2, d2));
  }

  // Zatrzymany: efekt po drugiej stronie rośnie w miarę zbliżania się do granicy przebicia.
  if (exitInt) return dirty;
  const q = r.tunnelDepth / Math.max(T, 1e-6);
  const s = clamp((q - params.backStart) / (params.backFull - params.backStart), 0, 1);
  if (s <= 0) return dirty;
  const bn = outwardNormal(f, back, dir); // zewnętrzna normalna tylnej powierzchni
  const bIn: Vec3 = { x: -bn.x, y: -bn.y, z: -bn.z };

  // Materiały plastyczne zostały już wygięte powyżej; pozostałe odpryskują po drugiej stronie (szkło pęka w całej grubości naraz).
  if (fracture === "ductile" || fracture === "shatter") return dirty;

  // Odprysk (spalling) po stronie tylnej: krater, ale ściana nie jest przebita.
  const aS = a * 1.2;
  const dS = Math.min(s * params.spallMaxFraction * Tn, params.craterDepthRatio * aS, 0.8 * (T - r.tunnelDepth) * cosInc);
  if (dS >= 0.3 * c) dirty = union(dirty, crater(ctx, fracture, grain, back, bIn, aS, dS));
  return dirty;
}

/**
 * Strefa spękań wokół tunelu długości `L` od punktu `p` wzdłuż `dir` (AF2, `core/crackzone.ts`): węzły tego samego materiału w odległości r < c
 * od osi dostają uszkodzenie 1 − (r/c)² (tylko podnoszone, nigdy zmniejszane). Zwraca zakres zmienionych węzłów (cieniowanie spękań w siatce).
 */
export function crackZone(f: DensityField, materialId: string, mat: Material, p: Vec3, dir: Vec3, L: number, tunnelRadiusM: number): Bounds | null {
  const { cavityPa, tensilePa } = crackZoneStrengths(mat);
  const cz = crackZoneRadiusM(tunnelRadiusM, cavityPa, tensilePa);
  const c = f.cell;
  if (cz < 0.5 * c) return null; // strefa węższa niż pół komórki nie obejmuje żadnego węzła poza tunelem
  const mi = materialIndex(materialId);
  const ex = p.x + dir.x * L, ey = p.y + dir.y * L, ez = p.z + dir.z * L;
  const i0 = Math.max(0, Math.floor((Math.min(p.x, ex) - cz) / c)), i1 = Math.min(f.nx - 1, Math.ceil((Math.max(p.x, ex) + cz) / c));
  const j0 = Math.max(0, Math.floor((Math.min(p.y, ey) - cz) / c)), j1 = Math.min(f.ny - 1, Math.ceil((Math.max(p.y, ey) + cz) / c));
  const k0 = Math.max(0, Math.floor((Math.min(p.z, ez) - cz) / c)), k1 = Math.min(f.nz - 1, Math.ceil((Math.max(p.z, ez) + cz) / c));
  let b: Bounds | null = null;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const n = f.idx(i, j, k);
        if (f.material[n] !== mi || f.dens[n]! < ISO_D) continue;
        const wx = i * c - p.x, wy = j * c - p.y, wz = k * c - p.z;
        const t = Math.min(L, Math.max(0, wx * dir.x + wy * dir.y + wz * dir.z));
        const r = Math.hypot(wx - dir.x * t, wy - dir.y * t, wz - dir.z * t);
        const d = crackZoneDamage(r, cz);
        if (d < 0.02 || d <= f.getDamage(n) + 0.01) continue;
        f.raiseDamage(n, d);
        b = union(b, { i0: i, j0: j, k0: k, i1: i, j1: j, k1: k });
      }
  return b;
}

/**
 * Stosuje wszystkie zderzenia z symulacji naraz. Wywoływane po całej symulacji,
 * więc wszystkie raycasty widziały to samo, nienaruszone pole.
 * Zwraca zakres zmienionych punktów (do przebudowy chunków) albo null.
 */
export function applyTrace(
  f: DensityField,
  events: TraceEvent[],
  materials: Map<string, Material>,
  params: DamageParams = DEFAULT_DAMAGE,
): Bounds | null {
  let dirty: Bounds | null = null;
  for (const e of events) if (e.kind === "impact") dirty = union(dirty, applyImpact(f, e, materials, params));
  return dirty;
}
