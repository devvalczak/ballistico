import { describe, expect, it } from "vitest";
import { AIM_FAR_M, muzzleShot, type Vec3 } from "../src/core";

const eye = { x: 0, y: 1.6, z: 0 }, dir = { x: 0, y: 0, z: -1 }, muzzle = { x: 0.15, y: 1.45, z: -0.9 };
/** Ściana prostopadła do osi z w odległości `w` od oka. */
const wall = (w: number) => (o: Vec3, d: Vec3, max: number) => { const t = d.z < 0 ? (o.z + w) / -d.z : Infinity; return t >= 0 && t <= max ? { distance: t } : null; };

describe("strzał z wylotu lufy", () => {
  it("leci z lufy i trafia w punkt pod celownikiem, blisko i daleko", () => {
    for (const w of [2, 8, 40]) {
      const s = muzzleShot(eye, dir, muzzle, wall(w));
      expect(s.fromEye).toBe(false);
      expect(s.pos).toEqual(muzzle);
      const t = (s.pos.z + w) / -s.dir.z;
      expect(s.pos.x + s.dir.x * t).toBeCloseTo(0, 9);
      expect(s.pos.y + s.dir.y * t).toBeCloseTo(1.6, 9);
      expect(Math.hypot(s.dir.x, s.dir.y, s.dir.z)).toBeCloseTo(1, 12);
    }
  });
  it("w pustkę celuje w punkt odległy o AIM_FAR_M", () => {
    const s = muzzleShot(eye, dir, muzzle, () => null), t = (AIM_FAR_M - 0.9) / -s.dir.z;
    expect(s.pos.x + s.dir.x * t).toBeCloseTo(0, 9);
  });
  it("lufa w ścianie albo cel tuż przed nią: strzał z oka, nie przez mur", () => {
    expect(muzzleShot(eye, dir, muzzle, wall(0.6))).toEqual({ pos: eye, dir, fromEye: true });
    expect(muzzleShot(eye, dir, muzzle, wall(1.1)).fromEye).toBe(true);
  });
});
