/** Dolina i broń ciężka (docs/VALLEY.md): teren z lejami, rozwiązanie strzału, drzewa, gazy w pomieszczeniu, budynki na stoku i ich walenie się. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import cfg from "../data/valley.json";
import { materialMap, stepBullet } from "../src/core";
import { gasDecayS, gasPressurePa, gasPushMs } from "../src/core/gasroom";
import { HEAVY, heavy, heavyState, solveDrop, solveElevation } from "../src/core/heavy";
import { severRadiusM, treeBlastRatio } from "../src/core/tree";
import { SiteHost } from "../src/render/sitehost";
import { gasRoom } from "../src/world/gasroom";
import { ISO_D, materialIdFromIndex } from "../src/world/field";
import { craterFor, Terrain, TILE } from "../src/world/terrain";
import { Valley, parseValley, type ValleyCfg } from "../src/world/valley";
import { buildSite, siteBox } from "../src/world/valleyhouses";

const KG = 4.184e6, mats = materialMap();

describe("teren i leje", () => {
  it("lej na powierzchni: 0,8·W^⅓ i ćwierć średnicy głębokości; wbity kopie więcej, w powietrzu nie ma leja", () => {
    const c = craterFor(100, 0)!;
    expect(c.diameterM).toBeCloseTo(0.8 * Math.cbrt(100), 6);
    expect(c.depthM / c.diameterM).toBeCloseTo(0.25, 6);
    expect(craterFor(100, -2)!.diameterM).toBeGreaterThan(c.diameterM * 1.5);
    expect(craterFor(100, 3)).toBeNull();
  });
  it("lej zostaje w wysokości gruntu, a wał nie zawiera więcej ziemi niż misa", () => {
    const n = 4 * TILE, t = new Terrain(n, n, new Float32Array(n * n).fill(10));
    t.crater(64, 64, { diameterM: 8, depthM: 2 });
    expect(t.height(64, 64)).toBeLessThan(8.5);
    expect(t.height(100, 100)).toBeCloseTo(10, 4);
    let bowl = 0, rim = 0;
    for (let z = 50; z < 78; z += 0.25) for (let x = 50; x < 78; x += 0.25) { const h = t.height(x, z) - 10; if (h < 0) bowl -= h; else rim += h; }
    expect(rim).toBeGreaterThan(0.1 * bowl);
    expect(rim).toBeLessThan(bowl);
    // Promień z góry trafia w dno leja, nie w dawną powierzchnię.
    expect(t.raycast({ x: 64, y: 40, z: 64 }, { x: 0, y: -1, z: 0 }, 100)!).toBeCloseTo(40 - t.height(64, 64), 1);
  });
});

describe("rozwiązanie strzału", () => {
  it("haubica (płasko) i moździerz (stromo) trafiają w cel tym samym lotem co pocisk", () => {
    for (const [id, range, dy] of [["howitzer", 540, -8], ["howitzer", 900, 40], ["mortar", 500, -10]] as const) {
      const w = heavy(id), s = solveElevation(w, range, dy)!;
      expect(s, id).not.toBeNull();
      if (w.high) expect(s.elev).toBeGreaterThan(Math.PI / 4); else expect(s.elev).toBeLessThan(0.2);
      let b = heavyState(w, { x: 0, y: 0, z: 0 }, { x: Math.cos(s.elev) * w.speedMs, y: Math.sin(s.elev) * w.speedMs, z: 0 });
      while (b.pos.x < range) b = stepBullet(b, 1 / 120);
      expect(Math.abs(b.pos.y - dy), id).toBeLessThan(w.high ? 3 : 1);
    }
    expect(solveElevation(heavy("mortar"), 5000, 0)).toBeNull();
  });
  it("bomba spada z 900 m nie szybciej niż w próżni", () => {
    const s = solveDrop(heavy("bomb"), 900);
    expect(s.t).toBeGreaterThanOrEqual(Math.sqrt((2 * 900) / 9.81) - 0.02);
    expect(s.t).toBeLessThan(16);
    expect(s.lead).toBeLessThan(220 * s.t);
  });
});

describe("drzewa pod falą", () => {
  it("skutek maleje z odległością; Mk 82 kładzie drzewo blisko, a nie z 100 m", () => {
    const E = 398e6 * 0.5;
    expect(treeBlastRatio(E, 4, 18, 0.35)).toBeGreaterThan(1); // kierunek i rząd wielkości; progu z pomiaru nie mamy [P]
    expect(treeBlastRatio(E, 100, 18, 0.35)).toBeLessThan(0.1);
    expect(treeBlastRatio(E, 10, 18, 0.35)).toBeGreaterThan(treeBlastRatio(E, 20, 18, 0.35));
    expect(severRadiusM(8 * KG)).toBeCloseTo(1, 6);
  });
});

describe("gazy w pomieszczeniu", () => {
  it("bilans energii, wypływ i pchnięcie panelu mają właściwe kierunki", () => {
    expect(gasPressurePa(4e6, 50)).toBeCloseTo(32000, 0);
    expect(gasDecayS(50, 5)).toBeLessThan(gasDecayS(50, 1));
    expect(gasDecayS(50, 0)).toBe(0.5);
    expect(gasPushMs(90e3, 60, 4, 540, 15)).toBeGreaterThan(gasPushMs(30e3, 60, 4, 540, 15));
    expect(gasPushMs(90e3, 60, 4, 540, 15)).toBeLessThan(20);
  });
  it("pokój domu z cegły to zamknięta kubatura z oknami jako ujściem; na zewnątrz pomieszczenia nie ma", () => {
    const b = siteBox("brick", 1.5), f = buildSite("brick", 1.5), r = gasRoom(f, mats, { x: 3 + b.ox, y: 1.3 + b.oy, z: 6.3 + b.oz })!;
    expect(r).not.toBeNull();
    expect(r.volumeM3).toBeGreaterThan(30); expect(r.volumeM3).toBeLessThan(70); // ok. 4,7 × 4 × 2,65 m
    expect(r.ventM2).toBeGreaterThan(1); expect(r.ventM2).toBeLessThan(9);
    expect(gasRoom(f, mats, { x: 3 + b.ox, y: 1.3 + b.oy, z: -0.5 + b.oz })).toBeNull();
  }, 20000);
});

describe("mapa doliny", () => {
  const bin = (n: string): ArrayBuffer => { const b = readFileSync(new URL(`../public/maps/valley/${n}.bin`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; };
  const v = new Valley(parseValley(bin("ground"), bin("water"), bin("canopy"), bin("far")), cfg as unknown as ValleyCfg);
  it("domy stoją na ziemi, poza wodą i bez nakładania się; układ domu i świata są odwrotne", () => {
    const h = v.sites.filter((s) => s.kind !== "fence");
    expect(h.length).toBe(cfg.houses.length);
    for (const s of h) {
      expect(v.waterDepth(s.x, s.z), `${s.kind} ${s.id}`).toBe(0);
      expect(Math.abs(s.y - v.terrain.height(s.x, s.z)), `${s.kind} ${s.id}`).toBeLessThan(1.5);
      const p = s.toWorld(s.toLocal({ x: s.x + 2, y: s.y + 1, z: s.z - 3 }));
      expect(Math.hypot(p.x - s.x - 2, p.y - s.y - 1, p.z - s.z + 3)).toBeLessThan(1e-6);
      for (const o of h) if (o.id < s.id) expect(Math.hypot(o.x - s.x, o.z - s.z), `${s.id}–${o.id}`).toBeGreaterThan(5);
    }
  });
  it("promień z góry trafia w dach domu, obok w ziemię", () => {
    const s = v.sites.find((q) => q.kind === "cube")!, down = { x: 0, y: -1, z: 0 };
    const roof = v.raycast({ x: s.x, y: s.y + 60, z: s.z }, down, 200)!;
    expect(roof.site).toBeDefined();
    expect(s.y + 60 - roof.distance).toBeGreaterThan(s.y + 4);
  });
});

/** Masa ponad podłogą (t). */
const tons = (h: SiteHost, box: { oy: number }): number => {
  const f = h.sites.get(1)!.f, d = new Float64Array(256);
  for (let m = 1; m < 256; m++) { try { d[m] = mats.get(materialIdFromIndex(m))?.densityKgM3 ?? 0; } catch { break; } }
  let kg = 0;
  for (let k = 0; k < f.nz; k++) for (let j = Math.ceil(box.oy / f.cell) + 1; j < f.ny; j++) for (let i = 0; i < f.nx; i++) { const n = f.idx(i, j, k); if (f.dens[n]! >= ISO_D) kg += d[f.material[n]!]! * f.cell ** 3; }
  return kg / 1000;
};
const explode = (kind: string, at: [number, number, number], E: number, air: number): { before: number; after: number } => {
  const h = new SiteHost(mats, false), b = siteBox(kind, 1.5);
  h.handle({ t: "open", id: 1, kind, under: 1.5, ground: { x0: -50, z0: -50, w: 2, d: 2, step: 200, h: new Float32Array(4).fill(1.4) } });
  const before = tons(h, b);
  h.handle({ t: "blast", id: 1, c: { x: at[0] + b.ox, y: at[1] + b.oy, z: at[2] + b.oz }, energyJ: E, airJ: E * air, sourceRadiusM: 0 });
  for (let k = 0; k < 40; k++) h.handle({ t: "step", dt: 1 / 60 });
  return { before, after: tons(h, b) };
};
describe("budynki pod bronią ciężką", () => {
  it("Mk 82 wewnątrz domu piętrowego zostawia mniej niż połowę budynku", () => {
    const r = explode("cube", [5, 1.5, 5], heavyE("mk82"), 0.5);
    expect(r.after / r.before).toBeLessThan(0.5);
  }, 60000);
  it("155 mm z 40 m nie wali domu z cegły", () => {
    const r = explode("brick", [5, 1.5, 48], heavyE("m107"), 0.33);
    expect(r.after / r.before).toBeGreaterThan(0.9);
  }, 60000);
});
function heavyE(id: string): number { return (JSON.parse(readFileSync(new URL("../data/warheads.json", import.meta.url), "utf8")) as Array<{ id: string; blastEnergyJ: number }>).find((w) => w.id === id)!.blastEnergyJ; }
it("każda broń ciężka ma głowicę w danych", () => { for (const w of HEAVY) expect(heavyE(w.warhead)).toBeGreaterThan(1e6); });
