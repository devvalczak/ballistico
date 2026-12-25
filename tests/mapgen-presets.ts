import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { hangingComponents, MIN_HINGE_RATIO } from "../src/world/detach";
import { SIDE_DX, SIDE_DZ, type Rot } from "../src/world/gen/layout";
import { buildSector, singleLayout } from "../src/world/gen/sector";
import { DUNGEON_THEME } from "../src/world/gen/themes/dungeon";
import { TOWN_THEME } from "../src/world/gen/themes/town";
import { scanSections } from "../src/world/structure";

/** Wspólny test presetów, podzielony na pliki `mapgen-presets-*.test.ts`, żeby liczyły się równolegle. */
const mats = materialMap(), THEMES = { dungeon: DUNGEON_THEME, town: TOWN_THEME };

export const presetSuite = (part: number, parts: number, theme: keyof typeof THEMES = "dungeon") => describe(`presety ${theme} ${part + 1}/${parts}`, () => {
  const T = THEMES[theme], m = T.cfg.module;
  for (const q of T.presets.filter((_, i) => i % parts === part)) for (const open of [true, false]) {
    it(`${q.id} (${open ? "wszystkie przejścia" : "jedno przejście"}): przejścia wolne, strop trzyma, nic nie wisi`, () => {
      const l = singleLayout(T, q.id, (q.id.length % 4) as Rot, q.sockets.map((_, i) => open || i === 0)), { field: f, meta } = buildSector(T, l, 1, 1);
      const c = f.cell, solid = (x: number, y: number, z: number) => f.sample(x, y, z) >= 0.5;
      // Światło przejścia: 1 m szerokości i 2,1 m wysokości, od 0,2 m w murze do 1 m w głąb elementu.
      for (const k of l.links) {
        const cx = m.marginM + (k.x + 0.5 + SIDE_DX[k.side] / 2) * m.sizeM, cz = m.marginM + (k.z + 0.5 + SIDE_DZ[k.side] / 2) * m.sizeM;
        for (let v = -0.15; v <= 1; v += 0.05) for (let u = -0.5; u <= 0.5; u += 0.1) for (let y = 0.05; y <= 2.1; y += 0.1) {
          const x = cx - SIDE_DX[k.side] * v + SIDE_DZ[k.side] * u, z = cz - SIDE_DZ[k.side] * v + SIDE_DX[k.side] * u;
          expect(solid(x, m.floorM + y, z), `${q.id}: ${k.side} v=${v.toFixed(2)} u=${u.toFixed(2)} y=${y.toFixed(2)}`).toBe(false);
        }
      }
      for (const s of meta.spawns) { // miejsce na stojącą postać i ≥ 2,3 m do stropu
        expect(solid(s.x, s.y - 0.05, s.z)).toBe(true);
        for (let y = 0.05; y < 2.3; y += 0.05) expect(solid(s.x, s.y + y, s.z), `${q.id}: zombie ${y}`).toBe(false);
      }
      for (const p of meta.loot) { // przedmiot leży na czymś i ma 25 cm miejsca nad sobą
        expect(solid(p.x, p.y - 0.015, p.z), `${q.id}: przedmiot (${p.x}, ${p.y}, ${p.z}) bez podłoża`).toBe(true);
        for (let y = 0.05; y < 0.25; y += 0.05) expect(solid(p.x, p.y + y, p.z), `${q.id}: przedmiot zasłonięty`).toBe(false);
      }
      for (const k of meta.chests) { // wieko całe, rzeczy na dnie z miejscem nad sobą, dojście od środka presetu nie sprawdzane tu, tylko w `mapgen`
        expect(solid((k.lid.x0 + k.lid.x1) / 2, (k.lid.y0 + k.lid.y1) / 2, (k.lid.z0 + k.lid.z1) / 2), `${q.id}: wieko`).toBe(true);
        for (const s of k.slots) { expect(solid(s.x, s.y - 0.015, s.z)).toBe(true); for (let y = 0.05; y < 0.3; y += 0.05) expect(solid(s.x, s.y + y, s.z), `${q.id}: skrzynia pełna`).toBe(false); }
      }
      for (const t of meta.lights) { expect(solid(t.mount.x, t.mount.y, t.mount.z), `${t.kind} mocowanie`).toBe(true); expect(solid(t.x, t.y, t.z), `${t.kind} płomień`).toBe(false); }
      const a = meta.areas[0]!, n = (v: number) => Math.round(v / c); // okno presetu ze ścianami; grunt dookoła jest oparciem
      const all = { i0: n(a.x0) - 14, j0: 12, k0: n(a.z0) - 14, i1: n(a.x1) + 14, j1: f.ny - 1, k1: n(a.z1) + 14 };
      expect(hangingComponents(f, all, 0).map((h) => [h.points, h.center.x * 1, h.center.y, h.center.z].map((v) => +v.toFixed(2)))).toEqual([]);
      const over = scanSections(f, all, mats, MIN_HINGE_RATIO, 64).filter((s) => s.neck.ratio > 1);
      expect(over.map((s) => [s.neck.ratio.toFixed(2), s.neck.center.x.toFixed(2), s.neck.center.y.toFixed(2), s.neck.center.z.toFixed(2), s.neck.load?.mass.toFixed(0)])).toEqual([]);
    }, 60000);
  }
});
