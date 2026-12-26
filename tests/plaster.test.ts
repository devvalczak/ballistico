import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { DensityField, ISO_D } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildBrickWall } from "../src/world/scene";

const mats = materialMap();
const ids = [...mats.keys()];

function shoot(ammoId: string, plaster: boolean): { plasterLeft: number; plasterTotal: number; brickRemoved: number } {
  const f = new DensityField(200, 120, 80, CELL);
  f.fillBox(0, 0, 0, 200, 4, 80, "concrete");
  buildBrickWall(f, 20, 4, 30, 140, 90, 6, false, plaster);
  const pi = ids.indexOf("plaster") + 1;
  const count = (mi: number) => { let n = 0; for (let k = 30; k < 36; k++) for (let j = 4; j < 94; j++) for (let i = 20; i < 160; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D && f.getMaterial(i, j, k) === mi) n++; return n; };
  const total = count(pi);
  const brick0 = count(ids.indexOf("brick") + 1);
  const ammo = AMMO.find((a) => a.id === ammoId)!;
  const tr = simulateShot(new FieldWorld(f), ammo, createBullet(ammo, { x: 90 * CELL, y: 50 * CELL, z: 0.2 }, { x: 0, y: 0, z: 1 }, ammo.muzzleVelocityMs), { rng: createRng(5), materials: mats, maxTime: 0.05 });
  for (const e of tr.events) if (e.kind === "impact") applyImpact(f, e, mats);
  return { plasterLeft: count(pi), plasterTotal: total, brickRemoved: brick0 - count(ids.indexOf("brick") + 1) };
}

describe("tynk na murze z cegły", () => {
  it("mur bez tynku nie ma warstwy tynku, z tynkiem ma po jednej warstwie z każdej strony", () => {
    expect(shoot("762_fmj", false).plasterTotal).toBe(0);
    expect(shoot("762_fmj", true).plasterTotal).toBe(2 * 140 * 90);
  });

  it("uderzenie w cegłę odspaja tynk wokół otworu (większy ubytek niż sam otwór pocisku), im mocniejsze, tym większy krąg", () => {
    const small = shoot("556_fmj", true), big = shoot("762_fmj", true);
    const removedSmall = small.plasterTotal - small.plasterLeft, removedBig = big.plasterTotal - big.plasterLeft;
    expect(removedSmall).toBeGreaterThan(5);
    expect(removedBig).toBeGreaterThan(removedSmall);
    expect(removedBig).toBeGreaterThan(20); // dużo więcej niż otwór kalibru 7,62 mm (kilka węzłów)
    // Tynk odpada na większej powierzchni niż cegła pod nim (nie ma krateru wlotowego w cegle przy przylegającym tynku).
    expect(removedBig).toBeGreaterThan(big.brickRemoved * 0.25);
  });
});
