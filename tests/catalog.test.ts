import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { BASES, buildMapField } from "../src/world/maps";
import { applyOp, newMapFile, parseMapFile, shiftOp, type Op } from "../src/world/mapedit";
import { CATALOG, CATEGORIES } from "../src/world/catalog";
import { clampLength, placePreset, presetPrefab } from "../src/world/presetprefab";
import { CELL } from "../src/world/scene";
import { STREET_SIZE, buildStreet } from "../src/world/street";
import { GhostMesh } from "../src/render/ghostmesh";

const mats = materialMap();

function ground(nx = 300, ny = 220, nz = 240): DensityField {
  const f = new DensityField(nx, ny, nz, CELL);
  f.fillBox(1, 1, 1, f.nx - 1, 17, f.nz - 1, "soil");
  return f;
}

describe("katalog edytora", () => {
  it("ma kategorie i warianty: drzwi (drewniane, stalowe, kartonowe × z framugą / samo skrzydło), okna, ściany, belki, płoty, miasto", () => {
    expect(CATEGORIES).toEqual(expect.arrayContaining(["Drzwi", "Okna", "Ściany", "Konstrukcje", "Ogrodzenia", "Miasto", "Pojazdy"]));
    const ids = CATALOG.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const k of ["wood", "steel", "card"]) expect(ids).toEqual(expect.arrayContaining([k === "card" ? "door_card_framed" : `door_${k}_framed`, k === "card" ? "door_card" : `door_${k}`]));
    const doors = CATALOG.filter((p) => p.category === "Drzwi" && p.family?.startsWith("Drzwi "));
    expect(new Set(doors.map((d) => d.family)).size).toBe(3);
    for (const p of CATALOG) { expect(p.category && p.family && p.variant).toBeTruthy(); }
    expect(CATALOG.filter((p) => p.linear).map((p) => p.id)).toEqual(expect.arrayContaining(["beam_rc", "fence_wood", "frame_wall_l"]));
  });

  it("każdy element mieści się w swoim polu roboczym i nic z niego nie odpada bez trafienia", () => {
    for (const p of CATALOG) {
      const f = ground((p.linear?.def ?? p.box?.[0] ?? 72) + 50, (p.box?.[1] ?? 110) + 50, (p.box?.[2] ?? 40) + 50);
      p.build(f, 20, 16, 20, p.linear?.def);
      let i0 = 1e9, j0 = 1e9, k0 = 1e9, i1 = -1, j1 = -1, k1 = -1;
      for (let k = 18; k < f.nz - 1; k++) for (let j = 17; j < f.ny - 1; j++) for (let i = 1; i < f.nx - 1; i++) if (f.density[f.idx(i, j, k)]! >= 0.5) { i0 = Math.min(i0, i); j0 = Math.min(j0, j); k0 = Math.min(k0, k); i1 = Math.max(i1, i); j1 = Math.max(j1, j); k1 = Math.max(k1, k); }
      expect(i1, `${p.id} puste`).toBeGreaterThan(0);
      if (p.box) { expect(i1 - i0 + 1, `${p.id} x`).toBeLessThanOrEqual(p.box[0]); expect(j1 - j0 + 1, `${p.id} y`).toBeLessThanOrEqual(p.box[1]); expect(k1 - k0 + 1, `${p.id} z`).toBeLessThanOrEqual(p.box[2]); }
      const b = { i0: 10, j0: 17, k0: 10, i1: f.nx - 10, j1: f.ny - 2, k1: f.nz - 5 };
      expect(detachFloating(f, b, mats), `${p.id} odpada`).toHaveLength(0);
      // przeciążone kawałki mogą być tylko na zawiasie (drzwi, skrzynka, korona drzewa): nic nie spada swobodnie
      for (const r of detachOverloaded(f, b, mats)) if (r.kind === "fragment") expect(r.neck, `${p.id} spada`).toBeTruthy();
    }
  });

  it("element liniowy rośnie z długością (belka, płot, ściana), a długość jest przycinana do zakresu", () => {
    for (const id of ["beam_rc", "fence_wood", "frame_wall_l", "sandbags_l"]) {
      const p = CATALOG.find((x) => x.id === id)!;
      const a = presetPrefab(p, CELL, p.linear!.min), c = presetPrefab(p, CELL, 200);
      expect(c.w).toBeGreaterThan(a.w);
      expect(c.w).toBeGreaterThanOrEqual(190);
    }
    const p = CATALOG.find((x) => x.id === "beam_rc")!;
    expect(clampLength(p, 1)).toBe(p.linear!.min);
    expect(clampLength(p, 99999)).toBe(p.linear!.max);
    expect(clampLength(CATALOG.find((x) => x.id === "mailbox")!, 50)).toBeUndefined();
  });

  it("belka żelbetowa ma stal przy spodzie, betonowa nie; element wzdłuż osi z to ten sam kształt obrócony", () => {
    const count = (id: string, mat: string): number => {
      const pf = presetPrefab(CATALOG.find((x) => x.id === id)!, CELL, 96);
      const pi = pf.palette.indexOf(mat) + 1;
      return pi === 0 ? 0 : pf.mat.reduce((n, m) => n + (m === pi ? 1 : 0), 0);
    };
    expect(count("beam_rc", "steel")).toBeGreaterThan(300);
    expect(count("beam_concrete", "steel")).toBe(0);
    const f = ground();
    const p = CATALOG.find((x) => x.id === "fence_wood")!;
    const bx = placePreset(f, p, 20, 17, 20, 100, false)!;
    const bz = placePreset(f, p, 150, 17, 20, 100, true)!;
    expect(bx.i1 - bx.i0).toBeGreaterThan(bx.k1 - bx.k0);
    expect(bz.k1 - bz.k0).toBeGreaterThan(bz.i1 - bz.i0);
  });
});

describe("podgląd (duch)", () => {
  it("przesunięta operacja daje ten sam kształt w polu tymczasowym", () => {
    const ops: Op[] = [
      { t: "fill", shape: { k: "sphere", cx: 60, cy: 40, cz: 50, r: 6 }, mat: "wood", grain: 0 },
      { t: "fill", shape: { k: "cyl", cx: 60, cz: 50, j0: 30, j1: 50, r: 4 }, mat: "steel", grain: 0 },
      { t: "brick", i: 50, j: 20, k: 40, L: 30, H: 12, T: 8, alongZ: false, plaster: true },
    ];
    for (const op of ops) {
      const a = new DensityField(120, 80, 100, CELL), b = new DensityField(60, 50, 60, CELL);
      applyOp(a, op);
      applyOp(b, shiftOp(op, -40, -15, -30));
      let diff = 0, solid = 0;
      for (let k = 0; k < 60; k++) for (let j = 0; j < 50; j++) for (let i = 0; i < 60; i++) {
        const x = a.density[a.idx(i + 40, j + 15, k + 30)]!, y = b.density[b.idx(i, j, k)]!;
        if (Math.abs(x - y) > 1e-6) diff++;
        if (x > 0.5) solid++;
      }
      expect(solid).toBeGreaterThan(50);
      expect(diff).toBe(0);
    }
  });

  it("półprzezroczysta siatka ma skończone wierzchołki, kolory materiału i znika przy zbyt dużym polu", () => {
    const g = new GhostMesh();
    const ok = g.show("a", [20, 20, 20], [10, 10, 10], CELL, (t) => t.fillBox(1, 1, 1, 21, 21, 21, "brick"));
    expect(ok).toBe(true);
    expect(g.mesh.visible).toBe(true);
    const pos = g.mesh.geometry.getAttribute("position");
    expect(pos.count).toBeGreaterThan(8);
    for (const v of pos.array) expect(Number.isFinite(v)).toBe(true);
    expect(g.mesh.position.x).toBeCloseTo(9 * CELL, 6);
    expect(g.show("b", [400, 400, 400], [1, 1, 1], CELL, () => { throw new Error("nie powinno się liczyć"); })).toBe(false);
    expect(g.mesh.visible).toBe(false);
  });
});

describe("scena: ulica", () => {
  it("jest bazą mapy (plik, parsowanie), a pole ma rozmiar ulicy", () => {
    expect(BASES.street.stands).toBe(false);
    const m = newMapFile("u", "street");
    const parsed = parseMapFile(JSON.stringify(m));
    expect(typeof parsed).not.toBe("string");
    expect(parseMapFile(JSON.stringify({ ...m, base: "nieznana" }))).toBe("nieznana baza mapy");
    expect(STREET_SIZE.x).toBeGreaterThan(20);
  });

  it("ma domy, płoty, drzewo, skrzynki, kosze i drogę, a nic w niej nie odpada ani nie wisi", () => {
    const f = buildMapField(newMapFile("u", "street"));
    expect([f.nx, f.ny, f.nz]).toEqual([Math.round(STREET_SIZE.x / CELL), Math.round(STREET_SIZE.y / CELL), Math.round(STREET_SIZE.z / CELL)]);
    const count = new Map<number, number>();
    for (let q = 0; q < f.material.length; q += 7) if (f.density[q]! >= 0.5) count.set(f.material[q]!, (count.get(f.material[q]!) ?? 0) + 1);
    const names = new Set([...count.keys()].map((i) => mats.size > 0 ? [...mats.keys()][i - 1] : ""));
    for (const m of ["asphalt", "concrete", "brick", "wood", "roof_tile", "foliage", "glass", "steel", "sheet_steel", "plaster"]) expect(names.has(m), m).toBe(true);
    const b = { i0: 1, j0: 1, k0: 1, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 };
    expect(detachFloating(f, b, mats)).toHaveLength(0);
  }, 120000);
});
