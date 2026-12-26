import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3, type Material } from "../src/core";
import { applyTrace } from "../src/world/damage";
import { DensityField, GRAIN, type Grain, ISO_D, D_ONE } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildEuWall } from "../src/world/scene";

const M = 60; // środek strzału (komórki)

function shootInto(f: DensityField, ammoId: string, materials: Map<string, Material>, from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }) {
  const a = getAmmo(ammoId);
  const t = simulateShot(new FieldWorld(f), a, createBullet(a, from, dir, a.muzzleVelocityMs), {
    rng: createRng(5),
    materials,
    maxTime: 0.3,
    maxEvents: 24,
  });
  applyTrace(f, t.events, materials);
  return t;
}

/** Strzał prostopadle w płytę materiału; zwraca ślad krateru na froncie i usuniętą objętość [cm³]. */
function study(mat: string, thickCells: number, grain: Grain, ammoId = "556_fmj", materials = materialMap()) {
  const f = new DensityField(120, 120, 60, CELL);
  f.fillBox(5, 5, 20, 115, 115, 20 + thickCells, mat, grain);
  const before = Float32Array.from(f.dens, (v) => v / D_ONE);
  shootInto(f, ammoId, materials, v3(M * CELL, M * CELL, 0.2), v3(0, 0, 1));
  const pts: [number, number][] = [];
  let removed = 0;
  for (let i = 0; i < before.length; i++) removed += Math.max(0, before[i]! - f.dAt(i));
  for (let k = 20; k <= 21; k++)
    for (let j = 0; j < f.ny; j++)
      for (let i = 0; i < f.nx; i++) {
        const n = f.idx(i, j, k);
        if (before[n]! >= 0.5 && f.dens[n]! < ISO_D) pts.push([(i - M) * CELL, (j - M) * CELL]);
      }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const width = pts.length ? Math.max(...xs) - Math.min(...xs) + CELL : 0;
  const height = pts.length ? Math.max(...ys) - Math.min(...ys) + CELL : 0;
  // Nierówność brzegu: odchylenie promienia zewnętrznego w przedziałach kątowych (tylko niepuste).
  const bins = new Array<number>(24).fill(0);
  for (const [x, y] of pts) {
    const b = Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * 24) % 24;
    bins[b] = Math.max(bins[b]!, Math.hypot(x, y));
  }
  const used = bins.filter((v) => v > 0);
  const mean = used.reduce((s, v) => s + v, 0) / (used.length || 1);
  const roughness = Math.sqrt(used.reduce((s, v) => s + (v - mean) ** 2, 0) / (used.length || 1)) / (mean || 1);
  return { pts, width, height, ratio: height / (width || 1), roughness, volumeCm3: removed * CELL ** 3 * 1e6, field: f };
}

describe("zniszczenia zależne od materiału", () => {
  it("drewno pęka wzdłuż słojów: pionowe słoje => wąska, wysoka szczelina; poziome => odwrotnie", () => {
    const v = study("wood", 4, GRAIN.y);
    const h = study("wood", 4, GRAIN.x);
    expect(v.ratio).toBeGreaterThan(1.8);
    expect(h.ratio).toBeLessThan(0.55);
    // Ten sam strzał z obróconymi słojami daje podobną długość szczeliny (z dokładnością do szumu).
    expect(v.height / h.width).toBeGreaterThan(0.7);
    expect(v.height / h.width).toBeLessThan(1.4);
  });

  it("sklejka pęka krzyżowo (oba kierunki), z przewagą kierunku włókna zewnętrznej warstwy", () => {
    const p = study("plywood", 1, GRAIN.cross);
    expect(p.width).toBeGreaterThan(0.04); // ramię poprzeczne krzyża (kula ma 0,56 cm); nierówność płatu liczona od rozmiaru czaszy, nie kuli
    expect(p.height).toBeGreaterThan(p.width * 1.3);
  });

  it("beton się kruszy: brzeg krateru jest wyraźnie bardziej poszarpany niż przy gładkim wgnieceniu", () => {
    const rough = materialMap();
    const smooth = materialMap();
    smooth.set("concrete", { ...smooth.get("concrete")!, fracture: "ductile" });
    const a = study("concrete", 12, GRAIN.none, "556_fmj", rough);
    const b = study("concrete", 12, GRAIN.none, "556_fmj", smooth);
    expect(a.roughness).toBeGreaterThan(b.roughness * 1.5);
  });

  it("krater po ciężkim pocisku (PG-7, 99 kJ) w betonie i cegle jest okrągły, nie kwadratowy (nierówność nie wychodzi poza czaszę)", () => {
    for (const mat of ["concrete", "brick"]) {
      const c = study(mat, 12, GRAIN.none, "rpg_he");
      expect(c.pts.length).toBeGreaterThan(50);
      // Kwadrat: najdalszy punkt po przekątnej jest ≈ 1,41× dalej niż po osi; koło ≈ 1,0 (nierówna krawędź do ok. 1,25).
      const axis = Math.max(...c.pts.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
      const diag = Math.max(...c.pts.map(([x, y]) => Math.hypot(x, y)));
      expect(diag / axis).toBeLessThan(1.3);
      // Wypełnienie prostokąta otaczającego: koło 0,79, kwadrat 1,0.
      expect(c.pts.length * CELL * CELL / (c.width * c.height)).toBeLessThan(0.9);
    }
  });

  it("rozmiar krateru zależy od energii: 9 mm robi mniejszy krater niż 7.62 w tym samym betonie", () => {
    const pistol = study("concrete", 12, GRAIN.none, "9x19_fmj");
    const rifle = study("concrete", 12, GRAIN.none, "762_fmj");
    expect(pistol.volumeCm3).toBeLessThan(rifle.volumeCm3 * 0.6);
  });

  it("zniszczenia są deterministyczne: ten sam strzał daje identyczne pole", () => {
    const a = study("concrete", 12, GRAIN.none);
    const b = study("concrete", 12, GRAIN.none);
    expect(Buffer.from(a.field.dens.buffer).equals(Buffer.from(b.field.dens.buffer))).toBe(true);
  });
});

describe("zniszczenia a kąt padania (ściana EU)", () => {
  const volumeAt = (deg: number) => {
    const f = new DensityField(160, 120, 80, CELL);
    buildEuWall(f, 40, 5, 20);
    const before = Float32Array.from(f.dens, (v) => v / D_ONE);
    const th = (deg * Math.PI) / 180;
    const dir = v3(Math.sin(th), 0, Math.cos(th));
    const target = { x: 40 * CELL + 1.0, y: 0.4, z: 20 * CELL };
    shootInto(f, "556_fmj", materialMap(), v3(target.x - dir.x * 1.5, target.y, target.z - dir.z * 1.5), dir);
    let removed = 0;
    for (let i = 0; i < before.length; i++) removed += Math.max(0, before[i]! - f.dAt(i));
    return removed * CELL ** 3 * 1e6;
  };

  it("jeden pocisk usuwa rząd litra materiału, a nie kilkadziesiąt litrów", () => {
    expect(volumeAt(0)).toBeLessThan(2500);
  });

  it("większy kąt nie powoduje proporcjonalnie większych zniszczeń", () => {
    const base = volumeAt(0);
    for (const deg of [20, 40, 55, 65, 75, 82]) expect(volumeAt(deg)).toBeLessThan(base * 2);
  });
});

describe("wygięcie plastyczne i odchylenie po przebiciu", () => {
  const mats = materialMap();
  const plate = () => {
    const f = new DensityField(120, 100, 60, CELL);
    f.fillBox(20, 10, 30, 100, 70, 32, "steel");
    return f;
  };
  const maxBack = (f: DensityField, cx: number, cy: number) => {
    let m = 0;
    for (let k = 0; k < f.nz; k++) for (let j = cy - 8; j <= cy + 8; j++) for (let i = cx - 8; i <= cx + 8; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) m = Math.max(m, k);
    return m;
  };
  const shoot = (f: DensityField, cx: number, cy: number) => {
    const a = getAmmo("556_fmj");
    const t = simulateShot(new FieldWorld(f), a, createBullet(a, v3(cx * CELL, cy * CELL, 0.3), v3(0, 0, 1), a.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.3 });
    applyTrace(f, t.events, mats);
  };

  it("stal, która przyjęła pocisk, wybrzusza się z tyłu (plastycznie, bez ubytku masy)", () => {
    const f = plate();
    const m0 = (f.dens.reduce((s, v) => s + v, 0) / D_ONE);
    shoot(f, 60, 40);
    expect(maxBack(f, 60, 40)).toBeGreaterThan(31);
    expect(Math.abs((f.dens.reduce((s, v) => s + v, 0) / D_ONE) / m0 - 1)).toBeLessThan(0.005);
  });

  it("róg płyty wygina się mocniej niż jej środek (mniej oparcia)", () => {
    const c = plate();
    const k = plate();
    shoot(c, 60, 40);
    shoot(k, 22, 69);
    expect(maxBack(k, 22, 69)).toBeGreaterThan(maxBack(c, 60, 40));
  });

  it("pocisk po przebiciu zmienia tor wyraźnie (kilka stopni), nie leci jak po sznurku", () => {
    const f = new DensityField(100, 100, 200, CELL);
    f.fillBox(0, 0, 40, 100, 100, 44, "wood", GRAIN.y);
    const a = getAmmo("556_fmj");
    let sum = 0;
    for (let s = 1; s <= 30; s++) {
      const t = simulateShot(new FieldWorld(f), a, createBullet(a, v3(1.25, 1.25, 0.2), v3(0, 0, 1), a.muzzleVelocityMs), { rng: createRng(s), materials: mats, maxTime: 0.2 });
      const last = t.path[t.path.length - 1]!;
      const first = t.path[0]!;
      sum += Math.hypot(last.x - first.x, last.y - first.y);
    }
    expect(sum / 30).toBeGreaterThan(0.03); // >3 cm bocznego rozrzutu na dalszym torze
  });
});
