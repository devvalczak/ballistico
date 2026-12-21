import { describe, expect, it } from "vitest";
import { DensityField, GRAIN, ISO, materialIndex } from "../src/world/field";
import { MapHistory, applyOp, capturePrefab, decodePrefab, encodePrefab, newMapFile, parseMapFile, pastePrefab, placementBox, replayOps, transformPrefab, trimPrefab, type Op } from "../src/world/mapedit";
import { buildMapField } from "../src/world/maps";
import { PRESETS, PRESET_W } from "../src/world/presets";
import { CELL } from "../src/world/scene";

const mk = () => {
  const f = new DensityField(80, 60, 80, CELL);
  f.fillBox(1, 1, 1, 79, 10, 79, "soil");
  return f;
};
const solid = (f: DensityField, mat?: string): number => {
  let c = 0;
  const m = mat ? materialIndex(mat) : 0;
  for (let q = 0; q < f.density.length; q++) if (f.density[q]! >= ISO && (!m || f.material[q] === m)) c++;
  return c;
};
const box = (i0: number, j0: number, k0: number, i1: number, j1: number, k1: number, mat = "concrete", grain = 0): Op => ({ t: "fill", shape: { k: "box", i0, j0, k0, i1, j1, k1 }, mat, grain });

describe("edytor mapy: operacje", () => {
  it("wypełnienie pudełka i kuli, wymazanie, malowanie", () => {
    const f = mk();
    applyOp(f, box(10, 10, 10, 20, 30, 14));
    expect(solid(f, "concrete")).toBe(10 * 20 * 4);
    applyOp(f, { t: "fill", shape: { k: "sphere", cx: 40, cy: 30, cz: 40, r: 6 }, mat: "steel", grain: 0 });
    const ball = solid(f, "steel");
    expect(ball).toBeGreaterThan((4 / 3) * Math.PI * 5 ** 3);
    expect(ball).toBeLessThan((4 / 3) * Math.PI * 7 ** 3);
    applyOp(f, { t: "erase", shape: { k: "box", i0: 10, j0: 10, k0: 10, i1: 15, j1: 30, k1: 14 } });
    expect(solid(f, "concrete")).toBe(5 * 20 * 4);
    applyOp(f, { t: "paint", shape: { k: "box", i0: 15, j0: 10, k0: 10, i1: 20, j1: 20, k1: 14 }, mat: "wood", grain: GRAIN.y });
    expect(solid(f, "wood")).toBe(5 * 10 * 4);
    expect(solid(f, "concrete")).toBe(5 * 10 * 4);
  });

  it("walec ma pionową oś i płaskie podstawy, a mur z cegieł powstaje w zadanej orientacji", () => {
    const f = mk();
    applyOp(f, { t: "fill", shape: { k: "cyl", cx: 30, cz: 30, j0: 10, j1: 30, r: 5 }, mat: "brick", grain: 0 });
    expect(f.density[f.idx(30, 10, 30)]).toBe(1);
    expect(f.density[f.idx(30, 29, 30)]).toBe(1);
    expect(f.density[f.idx(30, 30, 30)]).toBeLessThan(0.5);
    expect(f.density[f.idx(36, 20, 30)]).toBe(0);
    applyOp(f, { t: "brick", i: 5, j: 10, k: 50, L: 20, H: 12, T: 8, alongZ: false, plaster: false });
    expect(f.material[f.idx(10, 15, 52)]).toBeGreaterThan(0);
    expect(f.density[f.idx(10, 15, 60)]).toBe(0); // grubość 8 komórek w osi z
    applyOp(f, { t: "brick", i: 50, j: 10, k: 5, L: 20, H: 12, T: 8, alongZ: true, plaster: false });
    expect(f.density[f.idx(52, 15, 15)]).toBeGreaterThan(0);
    expect(f.density[f.idx(60, 15, 15)]).toBe(0);
  });

  it("operacje są przycinane do wnętrza pola (brzeg siatki zostaje zamknięty)", () => {
    const f = mk();
    applyOp(f, box(-10, 10, -10, 200, 20, 200));
    expect(f.density[f.idx(0, 12, 40)]).toBe(0);
    expect(f.density[f.idx(79, 12, 40)]).toBe(0);
    expect(f.density[f.idx(1, 12, 40)]).toBe(1);
    expect(applyOp(f, box(-50, 10, 5, -2, 20, 9))).toBeNull();
  });
});

describe("edytor mapy: prefaby", () => {
  it("kopiowanie, kompresja i wklejenie dają ten sam materiał (z gęstością do 1/255)", () => {
    const f = mk();
    applyOp(f, box(10, 10, 10, 30, 30, 14, "brick"));
    applyOp(f, box(12, 12, 10, 18, 20, 14, "glass"));
    const p = capturePrefab(f, { i0: 8, j0: 10, k0: 8, i1: 32, j1: 32, k1: 16 });
    const back = decodePrefab(encodePrefab(p));
    expect(back.dens).toEqual(p.dens);
    expect(back.mat).toEqual(p.mat);
    expect(back.palette).toEqual(p.palette);
    const g = mk();
    pastePrefab(g, trimPrefab(back), 40, 10, 40, false);
    expect(solid(g, "brick")).toBe(solid(f, "brick"));
    expect(solid(g, "glass")).toBe(solid(f, "glass"));
  });

  it("obrót o 90° zamienia osie, cztery obroty wracają do stanu wyjściowego, odbicie jest inwolucją, słoje x/z się zamieniają", () => {
    const f = mk();
    applyOp(f, box(10, 10, 10, 30, 14, 12, "wood", GRAIN.x)); // belka 20 × 4 × 2 ze słojami wzdłuż x
    applyOp(f, box(10, 14, 10, 12, 20, 12, "steel", 0)); // słupek w rogu
    const p = trimPrefab(capturePrefab(f, { i0: 5, j0: 10, k0: 5, i1: 40, j1: 30, k1: 20 }));
    expect([p.w, p.h, p.d]).toEqual([20, 10, 2]);
    const r = transformPrefab(p, 1, false);
    expect([r.w, r.h, r.d]).toEqual([2, 10, 20]);
    expect(r.grain[r.dens.findIndex((d, i) => d > 0 && r.mat[i] === 1)]).toBe(GRAIN.z);
    let c = p;
    for (let i = 0; i < 4; i++) c = transformPrefab(c, 1, false);
    expect(c.dens).toEqual(p.dens);
    expect(c.grain).toEqual(p.grain);
    const m = transformPrefab(transformPrefab(p, 0, true), 0, true);
    expect(m.dens).toEqual(p.dens);
    const mirrored = transformPrefab(p, 0, true);
    // słupek był w lewym rogu (x = 0), po odbiciu jest w prawym
    const stalIdx = mirrored.palette.indexOf("steel") + 1;
    expect(mirrored.mat[(mirrored.w - 1) + mirrored.w * (4 + mirrored.h * 0)]).toBe(stalIdx);
  });

  it("wbudowane presety dają się skopiować, obrócić i wkleić (cały preset: masa zachowana)", () => {
    for (const pr of PRESETS.slice(0, 3)) {
      const src = new DensityField(PRESET_W + 8, 110, 40, CELL);
      pr.build(src, 4, 2, 4);
      const p = trimPrefab(capturePrefab(src, { i0: 0, j0: 0, k0: 0, i1: src.nx, j1: src.ny, k1: src.nz }));
      const r = transformPrefab(p, 1, true);
      const dst = new DensityField(120, 130, 120, CELL);
      pastePrefab(dst, r, 5, 2, 5, false);
      expect(solid(dst), pr.id).toBe(solid(src));
    }
  });

  it("wklejanie z nadpisywaniem pustymi komórkami wycina otwory", () => {
    const f = mk();
    applyOp(f, box(10, 10, 10, 40, 40, 14));
    const p = capturePrefab(mk(), { i0: 0, j0: 30, k0: 0, i1: 4, j1: 34, k1: 4 }); // pusty kawałek
    pastePrefab(f, p, 20, 20, 10, false);
    expect(f.density[f.idx(21, 21, 11)]).toBe(1);
    pastePrefab(f, p, 20, 20, 10, true);
    expect(f.density[f.idx(21, 21, 11)]).toBe(0);
  });
});

describe("edytor mapy: umiejscowienie", () => {
  it("na ziemi (normalna w górę) pudełko stoi tuż nad powierzchnią i jest wyrównane do siatki", () => {
    const hit = { point: { x: 20.3 * CELL, y: 10.3 * CELL, z: 30.2 * CELL }, normal: { x: 0, y: 1, z: 0 } };
    const b = placementBox(hit, [8, 4, 6], CELL, 4, 0);
    expect(b.j0).toBe(11);
    expect(b.j1).toBe(15);
    expect(b.i0 % 4).toBe(0);
    expect(b.k0 % 4).toBe(0);
    expect(b.i1 - b.i0).toBe(8);
    expect(b.k1 - b.k0).toBe(6);
    expect(placementBox(hit, [8, 4, 6], CELL, 1, 3).j0).toBe(14);
  });
  it("przy ścianie (normalna w bok) pudełko rośnie od ściany, a pod sufitem w dół", () => {
    const side = placementBox({ point: { x: 30.4 * CELL, y: 20 * CELL, z: 40 * CELL }, normal: { x: 1, y: 0, z: 0 } }, [6, 4, 4], CELL, 1, 0);
    expect(side.i0).toBe(31);
    const left = placementBox({ point: { x: 30.4 * CELL, y: 20 * CELL, z: 40 * CELL }, normal: { x: -1, y: 0, z: 0 } }, [6, 4, 4], CELL, 1, 0);
    expect(left.i1).toBe(31);
    const ceil = placementBox({ point: { x: 30 * CELL, y: 20.4 * CELL, z: 40 * CELL }, normal: { x: 0, y: -1, z: 0 } }, [4, 6, 4], CELL, 1, 0);
    expect(ceil.j1).toBe(21);
  });
});

describe("edytor mapy: historia i plik", () => {
  it("cofnij i ponów przywracają dokładnie pole sprzed operacji (także po nadpisaniu istniejącego materiału)", () => {
    const f = mk();
    const h = new MapHistory(f);
    h.do(box(10, 10, 10, 30, 30, 30));
    const after1 = Float32Array.from(f.density);
    h.do({ t: "erase", shape: { k: "sphere", cx: 20, cy: 20, cz: 20, r: 8 } });
    h.do(box(15, 15, 15, 25, 25, 25, "steel"));
    expect(h.count).toBe(3);
    h.undo(); h.undo();
    expect(Float32Array.from(f.density)).toEqual(after1);
    expect(h.count).toBe(1);
    expect(h.canRedo).toBe(true);
    h.redo(); h.redo();
    expect(solid(f, "steel")).toBe(10 ** 3);
    h.undo(); h.undo(); h.undo();
    expect(solid(f, "concrete")).toBe(0);
    expect(h.canUndo).toBe(false);
    h.redo();
    h.do(box(1, 12, 1, 3, 14, 3)); // nowa operacja czyści ponawianie
    expect(h.canRedo).toBe(false);
  });

  it("mapa = baza + operacje: zapis do tekstu i odczyt dają to samo pole, a zepsuty plik jest odrzucony z komunikatem", () => {
    const file = newMapFile("test", "flat");
    const f = buildMapField(file);
    const h = new MapHistory(f, file.ops);
    h.do(box(100, 10, 100, 140, 50, 108, "brick"));
    h.do({ t: "fill", shape: { k: "sphere", cx: 200, cy: 30, cz: 120, r: 10 }, mat: "wood", grain: GRAIN.y });
    h.do({ t: "paste", i: 300, j: 17, k: 100, overwrite: false, prefab: encodePrefab(transformPrefab(capturePrefab(f, { i0: 100, j0: 10, k0: 100, i1: 140, j1: 50, k1: 108 }), 1, false)) });
    const text = JSON.stringify(file);
    const parsed = parseMapFile(text);
    expect(typeof parsed).toBe("object");
    const g = buildMapField(parsed as typeof file);
    let diff = 0;
    for (let q = 0; q < f.density.length; q++) if (f.density[q] !== g.density[q] || f.material[q] !== g.material[q]) diff++;
    expect(diff).toBe(0);
    expect(text.length).toBeLessThan(5000);
    expect(parseMapFile("nie json")).toMatch(/JSON/);
    expect(parseMapFile('{"format":"inne"}')).toMatch(/format/);
    expect(parseMapFile(JSON.stringify({ ...file, ops: [{ t: "fill", shape: file.ops, mat: "unobtainium", grain: 0 }] }))).toMatch(/unobtainium/);
    replayOps(g, []);
  });
});
