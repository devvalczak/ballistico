import { describe, expect, it } from "vitest";
import { AMMO, MATERIALS, createRng, maxPenetrationDepth } from "../src/core";
import { PursuitDirector, better, clearCount, parseRecords, placedCount, recordKey } from "../src/core/gameloop";
import { Inventory, LOOP_CFG } from "../src/core/inventory";
import { SENSES_CFG, createMind, noiseStrength, stepMind } from "../src/core/senses";
import { KIND_CFG, createZombie, hitZombie, pickKind, startScream, stepZombie, takedown, unawareOf, type Zombie, type ZombieNav } from "../src/core/zombie";

const nav: ZombieNav = { direction: () => ({ x: 0, z: -1, dist: 5 }), lineWalkable: () => true, floorAt: () => 0 };
const idle = (kind: "armored" | "screamer" | "target" | null = null): Zombie => { const z = createZombie(1, 0, 0, 0, createRng(3), undefined, 0, kind); z.mode = "walk"; z.mind = createMind("idle"); z.heading = 0; return z; };
const ctx = (z: Zombie, dt = 1 / 60) => ({ nav, player: { x: 0, y: 0, z: -4 }, others: [z], rng: createRng(1), dt, playerAlive: true });

describe("typy zombie", () => {
  it("opancerzone i krzykacze dopiero od drugiego sektora i nie częściej niż w danych; w falach bez krzykaczy", () => {
    const count = (sector: number, alarm = true) => { const r = createRng(5), n = { armored: 0, screamer: 0 }; for (let i = 0; i < 4000; i++) { const k = pickKind(sector, r, alarm); if (k) n[k]++; } return n; };
    expect(count(0)).toEqual({ armored: 0, screamer: 0 });
    const deep = count(30);
    expect(deep.armored / 4000).toBeCloseTo(KIND_CFG.armored.max, 1); expect(deep.screamer / 4000).toBeCloseTo(KIND_CFG.screamer.max, 1);
    expect(count(30, false).screamer).toBe(0);
  });

  it("blacha pancerza zatrzymuje w modelu przebijania broń z pierwszych poziomów, a karabin ją przebija", () => {
    const steel = MATERIALS.find((m) => m.id === "steel")!, mm = (id: string) => { const a = AMMO.find((q) => q.id === id)!; return maxPenetrationDepth(a, steel, a.muzzleVelocityMs) * 1000; };
    for (const id of ["9x19_fmj", "9x19_hp", "12ga_slug", "12ga_00buck"]) expect(mm(id), id).toBeLessThan(KIND_CFG.armor.helmetMm);
    for (const id of ["556_fmj", "762_fmj"]) expect(mm(id), id).toBeGreaterThan(KIND_CFG.armor.chestMm);
  });

  it("cel polowania wytrzymuje więcej niż zwykłe zombie", () => {
    const a = idle(), b = idle("target"), hit = (z: Zombie) => hitZombie(z, "torso", 0, 1600, { x: 0, z: 1 });
    expect(hit(a)?.kind).toBe("died"); expect(hit(b)).toBeNull();
    hit(b); expect(hit(b)?.kind).toBe("died");
  });

  it("krzykacz krzyczy raz, stoi w tym czasie i alarmuje po chwili; zabity wcześniej nie zaalarmuje", () => {
    const z = idle("screamer"), kinds: string[] = [];
    expect(startScream(z)).toBe(true); expect(startScream(z)).toBe(false);
    for (let t = 0; t < 1.5; t += 1 / 60) for (const e of stepZombie(z, ctx(z))) kinds.push(e.kind);
    expect(kinds).toEqual(["scream", "alarm"]); expect(Math.hypot(z.x, z.z)).toBe(0);
    const q = idle("screamer"); startScream(q);
    const early = stepZombie(q, ctx(q)).map((e) => e.kind); takedown(q, { x: 0, z: 1 });
    for (let t = 0; t < 2; t += 1 / 60) early.push(...stepZombie(q, ctx(q)).map((e) => e.kind));
    expect(early).toEqual(["scream"]);
    expect(startScream(idle())).toBe(false);
  });
});

describe("cichy atak i wabienie", () => {
  it("cicho ginie śpiące i odwrócone, nie to, które patrzy albo goni", () => {
    const front = { x: 0, z: -1 }, back = { x: 0, z: 1 }, z = idle(); // przód = −z
    expect(unawareOf(z, back)).toBe(true); expect(unawareOf(z, front)).toBe(false);
    z.mind = createMind("sleep"); expect(unawareOf(z, front)).toBe(true);
    z.mind = createMind("chase"); expect(unawareOf(z, back)).toBe(false);
    z.mind = createMind("idle"); expect(takedown(z, back)?.kind).toBe("died"); expect(unawareOf(z, back)).toBe(false);
  });

  it("kamień 5 m od zombie kieruje je do miejsca upadku, a nie do gracza", () => {
    const m = createMind("idle"), at = { x: 5, z: 0 }, strength = noiseStrength(SENSES_CFG.noiseM.stone, 5, 5);
    stepMind(m, { sight: 0, steps: 0, burst: { ...at, strength }, player: { x: -8, z: 0 }, playerAlive: true, dist: 8 }, 1 / 60);
    expect(["suspicious", "search"]).toContain(m.state); expect(m.target).toEqual(at);
  });
});

describe("tryby ucieczka i polowanie", () => {
  it("klucz podnosi się zawsze i nie zmienia zapasów", () => {
    const b = new Inventory(), it = { id: 1, kind: "key" as const, amount: 1, x: 0, y: 0, z: 0 }, armor = b.armor;
    expect(b.pick(it)).toBe(1); expect(it.amount).toBe(0); expect(b.armor).toBe(armor);
  });

  it("pościg rusza po przewadze gracza, gęstnieje i nie przekracza limitu", () => {
    const C = LOOP_CFG.escape, p = new PursuitDirector(1), at: number[] = [];
    for (let t = 0; t < 200; t += 0.05) if (p.step(0.05, 0)) at.push(t);
    expect(at[0]).toBeGreaterThan(C.headS - 0.2); expect(at[0]).toBeLessThan(C.headS + 0.2);
    expect(at[1]! - at[0]!).toBeGreaterThan(at.at(-1)! - at.at(-2)!); expect(at.at(-1)! - at.at(-2)!).toBeCloseTo(C.gapS[1]!, 0);
    const full = new PursuitDirector(1); let n = 0;
    for (let t = 0; t < 100; t += 0.05) if (full.step(0.05, C.maxAlive)) n++;
    expect(n).toBe(0);
  });

  it("liczba zombie na starcie, rekordy nowych trybów i odrzucanie nieznanych", () => {
    expect(placedCount("clear", 2)).toBe(clearCount(2)); expect(placedCount("waves", 2)).toBe(0);
    expect(placedCount("escape", 50)).toBe(LOOP_CFG.escape.max); expect(placedCount("hunt", 0, "hard")).toBeGreaterThan(placedCount("hunt", 0, "easy"));
    const r = { mode: "hunt" as const, map: "town", difficulty: "normal" as const, sector: 3, wave: 0, kills: 4, timeS: 90 };
    expect(better({ ...r, sector: 4, kills: 0 }, r)).toBe(true);
    const back = parseRecords(JSON.stringify({ [recordKey(r)]: r, "town:toString:normal": r, bzdura: r }));
    expect(Object.keys(back)).toEqual([recordKey(r)]); expect(back[recordKey(r)]!.mode).toBe("hunt");
  });
});

describe("barwione tynki", () => {
  it("mają te same własności mechaniczne co zwykły tynk", () => {
    const strip = (id: string) => { const { id: _i, name: _n, color: _c, ...r } = MATERIALS.find((m) => m.id === id)! as unknown as Record<string, unknown>; return r; };
    for (const id of ["plaster_ochre", "plaster_blue"]) expect(strip(id)).toEqual(strip("plaster"));
  });
});
