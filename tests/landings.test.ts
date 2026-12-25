import { describe, expect, it } from "vitest";
import materials from "../data/materials.json";
import { materialMap } from "../src/core";
import { impactVoiceName } from "../src/audio/acoustics";
import { SAMPLES, fallGroup } from "../src/audio/engine";
import { Landings } from "../src/audio/landings";
import type { SolidBody } from "../src/world/bodysolids";
import { DensityField, materialIndex } from "../src/world/field";

function body(id = 1, mass = 20): SolidBody {
  const f = new DensityField(12, 12, 12, 0.025);
  f.fillBox(2, 2, 2, 10, 10, 10, "wood");
  return { pose: { id, com: { x: 1, y: 2, z: 3 } } as SolidBody["pose"], field: f, massKg: mass, v: { x: 0, y: 0, z: 0 }, w: { x: 0, y: 0, z: 0 }, asleep: false, box: [0, 0, 0, 1, 1, 1], invMassAt: () => 1 / mass };
}
const DT = 1 / 60;

describe("dźwięk upadku brył", () => {
  it("spadek swobodny milczy, uderzenie o ziemię daje jeden dźwięk z energią ½mv² i materiałem bryły", () => {
    const l = new Landings(), b = body(), heard = [];
    l.update([b], DT);
    for (let i = 0; i < 30; i++) { b.v.y -= 9.81 * DT; heard.push(...l.update([b], DT)); }
    expect(heard).toHaveLength(0);
    const v = -b.v.y;
    b.v.y = 0;
    const hit = l.update([b], DT);
    expect(hit).toHaveLength(1);
    expect(hit[0]!.energyJ / (0.5 * 20 * v * v)).toBeGreaterThan(0.9);
    expect(hit[0]!.energyJ / (0.5 * 20 * v * v)).toBeLessThan(1.15);
    expect(hit[0]!.materialIdx).toBe(materialIndex("wood"));
    // Podskoki tuż po upadku nie terkoczą.
    b.v.y = -1.5; l.update([b], DT); b.v.y = 0;
    expect(l.update([b], DT)).toHaveLength(0);
  });
  it("wybuch, który rozpędza bryłę, nie jest upadkiem; lawina daje najwyżej 3 dźwięki na klatkę", () => {
    const l = new Landings(), list = Array.from({ length: 20 }, (_, i) => body(i, 5 + i));
    l.update(list, DT);
    for (const b of list) b.v.x = 8;
    expect(l.update(list, DT)).toHaveLength(0);
    for (const b of list) b.v.x = 0;
    const h = l.update(list, DT);
    expect(h).toHaveLength(3);
    expect(h[0]!.massKg).toBe(24);
  });
  it("każdy materiał ma nagranie trafienia (co najmniej 2 wersje) i upadku", () => {
    const mats = materialMap();
    for (const m of materials as { id: string }[]) {
      const voice = impactVoiceName(mats.get(m.id));
      expect(SAMPLES.impacts[voice]?.files.length ?? 0, m.id).toBeGreaterThanOrEqual(2);
      expect(SAMPLES.falls[fallGroup(voice)]?.files.length ?? 0, m.id).toBeGreaterThanOrEqual(3);
    }
  });
});
