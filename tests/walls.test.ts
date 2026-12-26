import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3, type TraceEvent } from "../src/core";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { CELL, RANGE_LABELS, WORLD_SIZE, buildEuWall, buildUsWall } from "../src/world/scene";

type Impact = Extract<TraceEvent, { kind: "impact" }>;
const impacts = (events: TraceEvent[]): Impact[] => events.filter((e): e is Impact => e.kind === "impact");
const seq = (events: TraceEvent[]) => impacts(events).map((e) => e.hit.materialId);

function shoot(f: DensityField, ammoId: string, x: number, y: number) {
  const ammo = getAmmo(ammoId);
  const bullet = createBullet(ammo, v3(x, y, 0.05), v3(0, 0, 1), ammo.muzzleVelocityMs);
  return simulateShot(new FieldWorld(f), ammo, bullet, { rng: createRng(5), materials: materialMap(), maxTime: 0.2 }).events;
}

// Ściany w osobnych polach, żeby wyniki nie mieszały się z drugą ścianą za nimi.
const usField = () => {
  const f = new DensityField(100, 120, 40, CELL);
  buildUsWall(f, 10, 5, 10);
  return f;
};
const euField = () => {
  const f = new DensityField(100, 120, 50, CELL);
  buildEuWall(f, 10, 5, 10);
  return f;
};
const BAY = 18 * CELL; // między słupkami (słupki w komórkach 10–12, 26–28, ...)
const STUD = 10.5 * CELL;
const Y = 20 * CELL;

describe("raycast po warstwach", () => {
  it("granica materiałów dzieli bryłę na osobne trafienia", () => {
    const f = new DensityField(40, 40, 50, CELL);
    f.fillBox(5, 5, 20, 35, 35, 24, "wood");
    f.fillBox(5, 5, 24, 35, 35, 28, "concrete");
    const w = new FieldWorld(f);
    const a = w.raycast(v3(0.5, 0.5, 0.1), v3(0, 0, 1), 10)!;
    expect(a.materialId).toBe("wood");
    expect(a.thickness).toBeCloseTo(4 * CELL, 2);
    expect(a.exitInterface).toBe(true);
    expect(a.entryInterface).toBeUndefined();
    const b = w.raycast(v3(0.5, 0.5, a.point.z + a.thickness + 1e-3), v3(0, 0, 1), 10)!;
    expect(b.materialId).toBe("concrete");
    expect(b.entryInterface).toBe(true);
    expect(b.thickness).toBeCloseTo(4 * CELL, 2);
    expect(b.exitInterface).toBeUndefined();
  });
});

describe("ściana amerykańska (sklejka + słupki + wełna + płyta g-k)", () => {
  it("pole między słupkami: sklejka → wełna → płyta g-k, o realnych grubościach", () => {
    const events = shoot(usField(), "556_fmj", BAY, Y);
    const [a, b, c] = impacts(events);
    expect([a, b, c].map((e) => e!.hit.materialId)).toEqual(["plywood", "insulation", "gypsum"]);
    expect(a!.hit.thickness).toBeCloseTo(CELL, 2);
    expect(b!.hit.thickness).toBeCloseTo(4 * CELL, 2);
    // Płyta g-k 12,5 mm jest blachą (AF10); przylega do wełny, więc strona przy pełnym sąsiedzie liczy się do pół komórki: 17,9 mm (dawniej 25).
    expect(c!.hit.thickness).toBeGreaterThan(0.0125);
    expect(c!.hit.thickness).toBeLessThan(0.02);
    expect(b!.hit.entryInterface).toBe(true);
  });

  it("w słupku trafienie to sklejka → lite drewno (10 cm) → płyta g-k", () => {
    expect(seq(shoot(usField(), "556_fmj", STUD, Y))).toEqual(["plywood", "wood", "gypsum"]);
  });

  it("9 mm przechodzi między słupkami, a w słupku (10 cm drewna) traci ponad połowę energii (CLT: 120 mm przebite, 160 mm zatrzymuje)", () => {
    const bay = impacts(shoot(usField(), "9x19_fmj", BAY, Y));
    expect(bay.every((e) => e.result.outcome === "penetrate")).toBe(true);
    const stud = impacts(shoot(usField(), "9x19_fmj", STUD, Y));
    const wood = stud.find((e) => e.hit.materialId === "wood")!;
    expect(wood.result.outcome).toBe("penetrate");
    expect(wood.result.energyAfter).toBeLessThan(0.5 * wood.result.energyBefore);
  });

  it("5.56 przebija ścianę na wylot także przez słupek", () => {
    const stud = impacts(shoot(usField(), "556_fmj", STUD, Y));
    expect(stud.every((e) => e.result.outcome === "penetrate")).toBe(true);
  });
});

describe("ściana europejska (pustak + tynk cementowy)", () => {
  // Pierwsza warstwa pustaka (y: komórki 5–13, bez przesunięcia), żebra poprzeczne w komórkach 0 i 7 od krawędzi ściany.
  const Y0 = 9 * CELL;
  const CAVITY_X = 13 * CELL; // komórka 3 od krawędzi: komora
  const RIB_X = 10 * CELL; // komórka 0: żebro poprzeczne

  it("w komorze: tynk → ścianka zew. → 2 ścianki wewn. → ścianka zew. → tynk, z pustką między nimi", () => {
    // 5.56 FMJ grzybkuje i zostaje w ceramice (FM 3-06.11: okładzina z cegły zatrzymuje 5.56); przez całą ścianę przechodzi rdzeń AP.
    expect(impacts(shoot(euField(), "556_fmj", CAVITY_X, Y0)).at(-1)!.result.outcome).toBe("stop");
    const events = shoot(euField(), "762_ap", CAVITY_X, Y0);
    expect(seq(events)).toEqual(["mortar", "brick", "brick", "brick", "brick", "mortar"]);
    const im = impacts(events);
    expect(im[1]!.hit.entryInterface).toBe(true); // tynk → ścianka: bez wolnej powierzchni
    expect(im[2]!.hit.entryInterface).toBeUndefined(); // ścianka wewn. po pustce: wolna powierzchnia
    expect(im.every((e) => e.result.outcome === "penetrate")).toBe(true);
  });

  it("w żebrze poprzecznym pocisk trafia w ~25 cm litej cegły i grzęźnie", () => {
    const im = impacts(shoot(euField(), "556_fmj", RIB_X, Y0));
    const brick = im.find((e) => e.hit.materialId === "brick")!;
    expect(brick.hit.thickness).toBeGreaterThan(0.2);
    expect(im.at(-1)!.result.outcome).toBe("stop");
  });

  it("9 mm FMJ nie przebija ściany (grzęźnie w tynku/cegle)", () => {
    const im = impacts(shoot(euField(), "9x19_fmj", CAVITY_X, Y0));
    expect(im.at(-1)!.result.outcome).toBe("stop");
    expect(im.some((e) => e.hit.materialId === "mortar")).toBe(true);
  });
});

describe("podpisy mapy", () => {
  it("jest podpis dla każdego stoiska (6 ścian + słupy + wahadło + belki + deski + udar + wybuchy + gruz + szkło + stos + 15 stoisk w trzech grupach + 3 podpisy grup), nad nim i w granicach świata", () => {
    expect(RANGE_LABELS).toHaveLength(34);
    for (const l of RANGE_LABELS) {
      expect(l.lines[0].length).toBeGreaterThan(0);
      expect(l.lines[1].length).toBeGreaterThan(0);
      expect(l.y).toBeGreaterThan(2.9);
      expect(l.x).toBeGreaterThan(0);
      expect(l.x).toBeLessThan(WORLD_SIZE.x);
      expect(l.z).toBeGreaterThan(0);
      expect(l.z).toBeLessThan(WORLD_SIZE.z);
    }
    // stare ściany i stoiska za domkiem idą w jednej linii (rosnące x), stoiska grup stoją w siatce: żadne dwa podpisy nie leżą w tym samym miejscu
    const lineXs = RANGE_LABELS.slice(0, 16).map((l) => l.x);
    expect([...lineXs].sort((a, b) => a - b)).toEqual(lineXs);
    const keys = RANGE_LABELS.map((l) => `${l.x.toFixed(2)}:${l.y.toFixed(2)}:${l.z.toFixed(2)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
