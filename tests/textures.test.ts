import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { MATERIALS } from "../src/core/data";
import texJson from "../data/textures.json";
import credits from "../data/credits.json";
import { culledLightLoop } from "../src/render/chunks";
import { MAX_MATERIALS, NOISE_SIZE, noiseCube, textureTable } from "../src/render/textures";

const CFG = texJson as unknown as { textures: Record<string, { sizeM: [number, number] }>; materials: Record<string, { tex: string; scale?: number }> };

describe("tekstury materiałów (data/textures.json)", () => {
  it("każdy wpis wskazuje istniejący materiał i teksturę, a pliki color/normal/rough/height leżą w public/textures z podpisem w credits", () => {
    const ids = new Set(MATERIALS.map((m) => m.id));
    for (const [id, m] of Object.entries(CFG.materials)) {
      expect(ids.has(id), `materiał ${id}`).toBe(true);
      expect(CFG.textures[m.tex], `${id}: tekstura ${m.tex}`).toBeDefined();
    }
    for (const t of Object.keys(CFG.textures)) {
      for (const s of ["color", "normal", "rough", "height"]) expect(existsSync(`public/textures/${t}_${s}.jpg`), `${t}_${s}`).toBe(true);
      expect(credits.assets.some((a) => a.url.endsWith(`id=${t}`)), `${t}: brak podpisu`).toBe(true);
    }
  });

  it("indeks materiału w shaderze = pozycja w materials.json + 1, warstwy bez powtórzeń, reszta −1", () => {
    expect(MATERIALS.length + 1).toBeLessThanOrEqual(MAX_MATERIALS);
    const t = textureTable();
    expect(new Set(t.layers).size).toBe(t.layers.length);
    expect(t.layers.length).toBeLessThanOrEqual(16); // uAvg[16] w shaderze
    expect(t.layerOf[0]).toBe(-1); // puste
    MATERIALS.forEach((m, i) => {
      const cfg = CFG.materials[m.id];
      if (!cfg) expect(t.layerOf[i + 1], m.id).toBe(-1);
      else {
        expect(t.layers[t.layerOf[i + 1]!]).toBe(cfg.tex);
        // Kafel w metrach: skala = 1 / (sizeM · scale).
        expect(t.scale[(i + 1) * 2]).toBeCloseTo(1 / (CFG.textures[cfg.tex]!.sizeM[0] * (cfg.scale ?? 1)), 6);
      }
    });
    const glass = MATERIALS.findIndex((m) => m.id === "glass") + 1;
    expect(t.layerOf[glass]).toBe(-1);
  });

  it("`hex: false` wyłącza kafelkowanie heksagonalne tylko temu materiałowi", () => {
    const t = textureTable(), idx = (id: string) => MATERIALS.findIndex((m) => m.id === id) + 1;
    expect(t.rotate[idx("mortar")]).toBe(-1);
    expect(t.rotate[idx("brick")]).toBe(1);
    expect(t.rotate[idx("wood")]).toBe(0);
  });

  it("losy szumu: powtarzalne i równomierne (średnia i odchylenie jak rozkład jednostajny 0..255)", () => {
    const a = noiseCube();
    expect(a.length).toBe(NOISE_SIZE ** 3);
    expect(noiseCube()).toEqual(a);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
    expect(Math.abs(mean - 127.5)).toBeLessThan(2);
    expect(Math.abs(sd - 256 / Math.sqrt(12))).toBeLessThan(2);
  });

  it("pętla świateł three.js: każde światło za warunkiem wkładu (pilnuje po aktualizacji biblioteki)", () => {
    const s = culledLightLoop();
    const all = s.match(/RE_Direct\( directLight,/g)!.length;
    expect(all).toBeGreaterThanOrEqual(3); // punktowe, latarka, kierunkowe
    expect(s.match(/> 0\.0\)\) RE_Direct\( directLight,/g)!.length).toBe(all);
  });
});
