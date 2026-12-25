import { describe, expect, it } from "vitest";
import { WEAPONS, createRng } from "../src/core";
import { better, clearCount, parseRecords } from "../src/core/gameloop";
import { Inventory, LOOP_CFG as C, rollLoot, type Item } from "../src/core/inventory";
import { PlayerHealth, WaveDirector } from "../src/core/zombie";

const item = (o: Partial<Item>): Item => ({ id: 1, kind: "ammo", amount: 1, x: 0, y: 0, z: 0, ...o });

describe("ekwipunek", () => {
  it("każdy kaliber broni ma zapas startowy, wielkość znaleziska i limit", () => {
    for (const w of WEAPONS) { expect(C.start.ammo[w.caliber], w.caliber).toBeGreaterThanOrEqual(0); expect(C.ammo[w.caliber]!.max).toBeGreaterThanOrEqual(C.start.ammo[w.caliber]!); }
  });
  it("przeładowanie bierze tyle, ile jest; podniesienie do limitu, reszta zostaje na ziemi", () => {
    const b = new Inventory(), n = b.reserve("9x19");
    expect(b.take("9x19", 10)).toBe(10);
    expect(b.reserve("9x19")).toBe(n - 10);
    expect(b.take("9x19", 999)).toBe(n - 10);
    expect(b.take("9x19", 5)).toBe(0);
    const it = item({ caliber: "9x19", amount: C.ammo["9x19"]!.max + 7 });
    expect(b.pick(it)).toBe(C.ammo["9x19"]!.max);
    expect(it.amount).toBe(7);
    expect(b.pick(it)).toBe(0);
  });
  it("pancerz pochłania 60% i tyle samo się zużywa, potem przepuszcza wszystko", () => {
    const b = new Inventory();
    b.pick(item({ kind: "armor", amount: 30 }));
    expect(b.absorb(20)).toBeCloseTo(8);
    expect(b.armor).toBeCloseTo(18);
    expect(b.absorb(100)).toBeCloseTo(82);
    expect(b.absorb(20)).toBe(20);
  });
  it("apteczka leczy raz, po czasie użycia; nie zaczyna przy pełnym życiu", () => {
    const b = new Inventory(), hp = new PlayerHealth(), n = b.medkits;
    expect(b.startHeal(hp.hp, hp.max)).toBe(false);
    hp.damage(70);
    expect(b.startHeal(hp.hp, hp.max)).toBe(true);
    let t = 0;
    while (b.healLeft > 0) { hp.heal(b.stepHeal(0.05)); hp.step(0.05); t += 0.05; }
    expect(t).toBeCloseTo(C.medkit.useS, 1);
    expect([hp.hp, b.medkits]).toEqual([80, n - 1]);
    for (let i = 0; i < 100; i++) hp.step(0.5);
    expect(hp.hp).toBe(80); // życie nie wraca samo
  });
});

describe("łupy i postęp", () => {
  const pts = Array.from({ length: 400 }, (_, i) => ({ x: i, y: 0, z: 0, rich: i % 2 === 0 }));
  it("to samo ziarno = te same łupy; w bogatych miejscach więcej, głębiej mniej", () => {
    let id = 1;
    const roll = (s: number, seed: number) => rollLoot(pts, s, createRng(seed), () => id++);
    const a = roll(0, 5), b = roll(0, 5), deep = roll(20, 5);
    expect(b.map((i) => [i.kind, i.caliber, i.x])).toEqual(a.map((i) => [i.kind, i.caliber, i.x]));
    expect(a.filter((i) => i.x % 2 === 0).length).toBeGreaterThan(1.7 * a.filter((i) => i.x % 2).length);
    expect(deep.length).toBeLessThan(a.length * 0.65);
    expect(new Set(a.map((i) => i.kind)).size).toBe(4);
  });
  it("głębiej więcej zombie, ale do limitu; fale rosną też z głębokością", () => {
    expect(clearCount(0)).toBe(C.clear.first);
    expect(clearCount(1)).toBeGreaterThan(clearCount(0));
    expect(clearCount(99)).toBe(C.clear.max);
    const w = new WaveDirector(createRng(1)), v = new WaveDirector(createRng(1));
    v.extra = 3;
    for (const q of [w, v]) for (let t = 0; t < 5; t += 0.1) q.step(0.1, 0);
    expect(v.toSpawn + v.spawned - (w.toSpawn + w.spawned)).toBe(3);
  });
  it("rekordy: głębokość albo fala, przy remisie zabite; uszkodzony zapis = brak rekordu", () => {
    const r = { mode: "clear" as const, sector: 3, wave: 0, kills: 20, timeS: 60 };
    expect(better(r, undefined)).toBe(true);
    expect(better({ ...r, sector: 2, kills: 99 }, r)).toBe(false);
    expect(better({ ...r, kills: 21 }, r)).toBe(true);
    expect(better(r, r)).toBe(false);
    expect(parseRecords(JSON.stringify({ clear: r, waves: { wave: "x" } }))).toEqual({ clear: r });
    expect(parseRecords("{nie json")).toEqual({});
    expect(parseRecords("null")).toEqual({});
  });
});
