import { describe, expect, it } from "vitest";
import { WEAPONS, createRng } from "../src/core";
import { better, clearCount, depthRunChance, gameTier, parseRecords, recordKey } from "../src/core/gameloop";
import { Inventory, LOOP_CFG as C, nextWeapon, rollLoot, weaponItem, type Item } from "../src/core/inventory";
import { Perks, UPGRADES } from "../src/core/upgrades";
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
    const roll = (s: number, seed: number) => rollLoot({ loot: pts, chests: [] }, s, createRng(seed), () => id++);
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

describe("broń, skrzynie, ulepszenia, trudność", () => {
  const chests = Array.from({ length: 3 }, (_, i) => ({ slots: [0, 1, 2].map((k) => ({ x: 10 * i + k, y: 0, z: 0 })) }));
  it("gra zaczyna się z pistoletem; każda broń z danych pojawia się w kolejności poziomów", () => {
    const b = new Inventory();
    expect([...b.weapons]).toEqual(["pistol"]);
    expect(Object.keys(C.weaponFrom).sort()).toEqual(WEAPONS.map((w) => w.id).sort());
    const got: Array<string | null> = [];
    for (let s = 0; s < 5; s++) { const w = nextWeapon(b.weapons, s); got.push(w); if (w) b.pick(weaponItem(1, w, { x: 0, y: 0, z: 0 })); }
    expect(got).toEqual(["shotgun", "rifle", "dmr", "rpg", null]);
    b.reset();
    expect(nextWeapon(b.weapons, 9)).toBe("shotgun"); // pominięta broń czeka, żadna nie przepada
  });
  it("druga taka sama broń daje naboje z magazynka", () => {
    const b = new Inventory(), at = { x: 0, y: 0, z: 0 };
    expect(b.pick(weaponItem(1, "shotgun", at))).toBe(1);
    expect(b.reserve("12ga")).toBe(0);
    expect(b.pick(weaponItem(2, "shotgun", at))).toBe(6);
    expect(b.reserve("12ga")).toBe(6);
  });
  it("skrzynia nigdy nie jest pusta, a broń leży zawsze dokładnie w jednej; amunicja tylko do dostępnej broni", () => {
    for (let seed = 0; seed < 200; seed++) {
      let id = 1;
      const its = rollLoot({ loot: [], chests }, 0, createRng(seed), () => id++, { weapon: "shotgun" });
      for (const c of chests) expect(its.filter((i) => c.slots.some((s) => s.x === i.x)).length).toBeGreaterThanOrEqual(C.chest.items[0]!);
      expect(its.filter((i) => i.kind === "weapon").length).toBe(1);
      expect(new Set(its.map((i) => i.x)).size).toBe(its.length); // nic na sobie nie leży
      expect(its.every((i) => !i.caliber || ["9x19", "12ga"].includes(i.caliber))).toBe(true);
    }
    for (let seed = 0; seed < 50; seed++) { let k = 1; expect(rollLoot({ loot: [], chests: [{ ...chests[0]!, shut: true }, chests[1]!] }, 0, createRng(seed), () => k++, { weapon: "shotgun" }).find((i) => i.kind === "weapon")!.x).toBe(10); }
    let id = 1;
    expect(rollLoot({ loot: [{ x: 1, y: 0, z: 0, rich: true }], chests: [] }, 1, createRng(1), () => id++, { weapon: "rifle" }).some((i) => i.weapon === "rifle")).toBe(true);
  });
  it("ulepszenia: różne w ofercie, do limitu, a każde naprawdę zmienia swoją cechę", () => {
    const p = new Perks(), rng = createRng(3);
    for (const u of UPGRADES) {
      const before = p.value(u.stat, 1);
      for (let k = 0; k < u.max; k++) expect(p.take(u.id)).toBe(true);
      expect(p.take(u.id), u.id).toBe(false);
      expect(p.value(u.stat, 1)).not.toBeCloseTo(before);
    }
    expect(p.offer(rng)).toEqual([]);
    p.reset();
    const o = p.offer(rng);
    expect(new Set(o.map((u) => u.id)).size).toBe(3);
    expect(p.take("nie ma takiego")).toBe(false);
  });
  it("ulepszenia w ekwipunku: większe limity, mocniejsza i szybsza apteczka, lepszy pancerz; nowa gra je kasuje", () => {
    const b = new Inventory(), ammo = b.maxAmmo("9x19"), hp = b.healHp, s = b.healS;
    for (const id of ["pack", "medic", "plates", "plates", "plates"]) b.perks.take(id);
    expect(b.maxAmmo("9x19")).toBeGreaterThan(ammo); expect(b.maxMedkits).toBe(C.medkit.max + 1);
    expect(b.healHp).toBe(hp + 20); expect(b.healS).toBeLessThan(s);
    b.pick(item({ kind: "armor", amount: 100 }));
    expect(b.absorb(10)).toBeCloseTo(1);
    b.reset();
    expect([b.maxAmmo("9x19"), b.healHp, b.perks.count]).toEqual([ammo, hp, 0]);
  });
  it("trudność zmienia liczbę zombie i biegaczy; fale dochodzą do kolejnej broni", () => {
    expect(clearCount(2, "easy")).toBeLessThan(clearCount(2)); expect(clearCount(2, "hard")).toBeGreaterThan(clearCount(2));
    expect(depthRunChance(0.05, 0, "easy")).toBe(0); expect(depthRunChance(0.2, 0, "hard")).toBeGreaterThan(depthRunChance(0.2, 0));
    const w = new WaveDirector(createRng(1));
    w.factor = 2; for (let t = 0; t < 5; t += 0.1) w.step(0.1, 0);
    expect(w.toSpawn + w.spawned).toBe(6);
    expect([gameTier(0, 0), gameTier(0, 5), gameTier(1, 2)]).toEqual([0, 2, 2]);
  });
  it("rekordy osobno dla mapy i trudności, a stare zapisy zostają", () => {
    const r = { mode: "clear" as const, sector: 3, wave: 0, kills: 20, timeS: 60 }, h = { ...r, map: "town", difficulty: "hard" as const };
    expect(recordKey(r)).toBe("clear"); expect(recordKey({ ...r, map: "dungeon", difficulty: "normal" })).toBe("clear");
    expect(recordKey(h)).toBe("town:clear:hard");
    expect(parseRecords(JSON.stringify({ clear: r, [recordKey(h)]: h, "town:inne:hard": h }))).toEqual({ clear: r, "town:clear:hard": h });
  });
});
