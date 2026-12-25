import { describe, expect, it } from "vitest";
import { createRng } from "../src/core";
import { AMMO, WEAPONS } from "../src/core/data";
import { Match, botCount, pickSpawn } from "../src/core/deathmatch";
import { better, parseRecords, recordKey, type RunResult } from "../src/core/gameloop";
import { DM_CFG, aimSigma, alertShooter, bulletDamage, createShooter, pickWeapon, stepShooter, type Foe, type ShotOrder } from "../src/core/shooter";
import { createMind } from "../src/core/senses";
import { createZombie, hitZombie, stepZombie, strikeZombie, woundSoldier, type ZombieNav } from "../src/core/zombie";

const nav: ZombieNav = { direction: () => null, lineWalkable: () => true, floorAt: () => 0, path: (_a, _b, x, z) => [{ x, z }] };
const soldier = (x = 0, z = 0, id = 1) => { const b = createZombie(id, x, 0, z, createRng(id), undefined, 0, "soldier"); b.mode = "walk"; b.mind = createMind("idle"); b.heading = 0; return b; };
const foe = (x: number, z: number, visible = true, id = 0): Foe => ({ id, x, y: 0, z, chestM: 1.25, headM: 1.62, visible });
const run = (seconds: number, foes: (t: number) => Foe[], o: { seed?: number; weapon?: string; skill?: "easy" | "normal" | "hard"; roam?: () => { x: number; z: number } | null } = {}) => {
  const rng = createRng(o.seed ?? 3), b = soldier(), s = createShooter(o.weapon ?? "rifle", rng), shots: Array<ShotOrder & { t: number }> = [], sideways: number[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) {
    const x = b.x, z = b.z, q = stepShooter(b, s, { dt: 1 / 60, rng, nav, foes: foes(t), skill: DM_CFG.skill[o.skill ?? "normal"], roam: o.roam ?? (() => null) });
    if (q) shots.push({ ...q, t });
    const dx = b.x - x, dz = b.z - z;
    sideways.push(Math.abs(dx * Math.cos(b.heading) - dz * Math.sin(b.heading)));
  }
  return { b, s, shots, sideways };
};

describe("deathmatch: strzelec", () => {
  it("nie strzela przed czasem reakcji ani do kogoś, kogo nie widzi; broń i amunicja z danych istnieją", () => {
    const r = run(4, () => [foe(0, -8)]);
    expect(r.shots.length).toBeGreaterThan(3);
    expect(r.shots[0]!.t).toBeGreaterThanOrEqual(DM_CFG.skill.normal.reactS - 0.02);
    expect(run(4, () => [foe(0, -8, false)]).shots).toHaveLength(0);
    for (const [id, w] of Object.entries(DM_CFG.weapons)) { expect(WEAPONS.some((q) => q.id === id)).toBe(true); expect(AMMO.some((a) => a.id === w.ammo && a.caliber === WEAPONS.find((q) => q.id === id)!.caliber)).toBe(true); }
  });
  it("cel za plecami: najpierw się obraca, dopiero potem strzela", () => {
    const r = run(1.25, () => [foe(0, 8)]);
    expect(Math.abs(Math.abs(r.b.heading) - Math.PI)).toBeLessThan(0.7);
    expect(r.shots[0]!.t).toBeGreaterThan(run(3, () => [foe(0, -8)]).shots[0]!.t);
  });
  it("chodzi tylko przodem, także przy zmianie miejsca w walce", () => {
    let k = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = run(12, (t) => [foe(6 * Math.sin(t), -10, t % 5 < 3)], { seed, roam: () => ({ x: 8 * Math.cos(++k), z: 8 * Math.sin(k) }) });
      expect(Math.max(...r.sideways)).toBeLessThan(1e-6);
    }
  });
  it("celność rośnie z czasem patrzenia i z trudnością", () => {
    const S = DM_CFG.skill;
    expect(aimSigma(S.normal.reactS + S.normal.settleS, S.normal)).toBeLessThan(aimSigma(S.normal.reactS, S.normal));
    expect(aimSigma(9, S.hard)).toBeLessThan(aimSigma(9, S.normal)); expect(aimSigma(9, S.normal)).toBeLessThan(aimSigma(9, S.easy));
  });
  it("po opróżnieniu magazynka przeładowuje tak długo jak gracz", () => {
    const { shots } = run(40, () => [foe(0, -8)], { weapon: "pistol" }), w = WEAPONS.find((q) => q.id === "pistol")!;
    expect(shots.length).toBeGreaterThan(w.magazine);
    expect(shots[w.magazine]!.t - shots[w.magazine - 1]!.t).toBeGreaterThanOrEqual(w.reloadS - 0.05);
  });
  it("idzie sprawdzić usłyszany strzał", () => {
    const rng = createRng(1), b = soldier(), s = createShooter("rifle", rng);
    alertShooter(s, { x: 5, z: 0 });
    for (let i = 0; i < 180; i++) stepShooter(b, s, { dt: 1 / 60, rng, nav, foes: [], skill: DM_CFG.skill.normal, roam: () => null });
    expect(Math.hypot(b.x - 5, b.z)).toBeLessThan(0.6);
  });
  it("losuje każdą broń z danych", () => {
    const rng = createRng(5), got = new Set(Array.from({ length: 200 }, () => pickWeapon(rng)));
    expect([...got].sort()).toEqual(Object.keys(DM_CFG.weapons).sort());
  });
});

describe("deathmatch: obrażenia", () => {
  it("głowa groźniejsza niż tułów, tułów niż kończyny; limit na trafienie", () => {
    const d = (r: "head" | "torso" | "arm" | "leg") => bulletDamage(r, 500);
    expect(d("head")).toBeGreaterThan(100); expect(d("torso")).toBe(20); expect(d("leg")).toBeLessThan(d("torso")); expect(d("arm")).toBeLessThan(d("leg") + 1);
    expect(bulletDamage("torso", 1e5)).toBe(DM_CFG.damage.torso.max); expect(bulletDamage("torso", -5)).toBe(0);
  });
  it("pancerz pochłania tylko trafienia w tułów; zero życia = śmierć i nie wstaje", () => {
    const a = soldier(); a.armor = 50; // 60% trafienia w tułów idzie w pancerz
    woundSoldier(a, 40, "torso", { x: 1, z: 0 }, 0.6); expect(a.hp).toBeCloseTo(84); expect(a.armor).toBeCloseTo(26);
    woundSoldier(a, 20, "leg", { x: 1, z: 0 }, 0.6); expect(a.hp).toBeCloseTo(64);
    expect(woundSoldier(a, 200, "head", { x: 1, z: 0 }, 0.6)?.kind).toBe("died");
    stepZombie(a, { nav, player: { x: 0, y: 0, z: 0 }, others: [], rng: () => 0.5, dt: 5, playerAlive: true }); expect(a.mode).toBe("dead");
  });
  it("żołnierz sam nie atakuje wręcz i nie pełza po złamaniu nogi; zombie działa jak dotąd", () => {
    const a = soldier(), z = createZombie(2, 0, 0, 0, createRng(2)); z.mode = "walk";
    expect(stepZombie(a, { nav, player: { x: 0, y: 0, z: -0.5 }, others: [], rng: () => 0.5, dt: 0.1, playerAlive: true })).toHaveLength(0); expect(a.mode).toBe("walk");
    strikeZombie(a, "limbs", 0, 1e5, 0, "fall", { x: 1, z: 0 }); expect(a.crawl).toBe(false); expect(a.mode).toBe("down");
    expect(hitZombie(z, "head", 0, 5000, { x: 1, z: 0 })?.kind).toBe("died");
  });
});

describe("deathmatch: mecz", () => {
  const start = () => { const m = new Match(3, createRng(1)); for (const f of m.step(0.1)) m.revive(f.id); return m; };
  it("przeciwnicy pojawiają się od razu, nazwy bez powtórzeń, liczba zależy od trudności", () => {
    const m = start();
    expect(m.fighters.every((f) => f.alive)).toBe(true); expect(new Set(m.fighters.map((f) => f.name)).size).toBe(4);
    expect(botCount("easy")).toBeLessThan(botCount("hard"));
  });
  it("punkt tylko za cudzą śmierć, odrodzenie po czasie, dwa trafienia w zabitego to jedna śmierć", () => {
    const m = start();
    m.kill(1, 0, "karabin"); m.kill(1, 0, "karabin"); expect(m.fighters[0]!.kills).toBe(1); expect(m.fighters[1]!.deaths).toBe(1);
    m.kill(0, 0, "granat"); m.kill(2, null, "gruz"); expect(m.fighters[0]).toMatchObject({ kills: 1, deaths: 1, alive: false });
    expect(m.step(DM_CFG.match.respawnS / 2)).toHaveLength(0);
    expect(m.step(DM_CFG.match.respawnS / 2 + 0.01).map((f) => f.id)).toEqual([0, 1, 2]);
    m.revive(0); expect(m.fighters[0]!.safe).toBeGreaterThan(0);
  });
  it("koniec po limicie zabić albo czasu; potem nic się nie zmienia; miejsce gracza", () => {
    const m = start();
    for (let i = 0; i < DM_CFG.match.killLimit; i++) { m.kill(1, 2, "pistolet"); m.revive(1); }
    expect(m.over).toBe(true); expect(m.ranking()[0]!.id).toBe(2); expect(m.place).toBe(2);
    m.revive(3); m.kill(3, 0, "x"); expect(m.fighters[0]!.kills).toBe(0); expect(m.step(1)).toHaveLength(0);
    const q = start(); q.step(DM_CFG.match.timeS + 1); expect(q.over).toBe(true);
  });
  it("odrodzenie z dala od innych, na widoku tylko z braku miejsca", () => {
    const spots = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }], rng = () => 0;
    expect(pickSpawn(spots, [{ x: 0, z: 0 }], () => false, rng)).toBe(spots[2]);
    expect(pickSpawn(spots, [{ x: 0, z: 0 }], (p) => p.x === 20, rng)).toBe(spots[1]);
    expect(pickSpawn([], [], () => false, rng)).toBeNull();
  });
  it("rekord: więcej zabić, przy remisie krótszy czas; zapis się wczytuje", () => {
    const r = (kills: number, timeS: number): RunResult => ({ mode: "deathmatch", map: "town", difficulty: "hard", sector: 1, wave: 1, kills, timeS });
    expect(better(r(5, 300), r(4, 100))).toBe(true); expect(better(r(15, 200), r(15, 300))).toBe(true); expect(better(r(15, 300), r(15, 200))).toBe(false);
    expect(parseRecords(JSON.stringify({ [recordKey(r(3, 9))]: r(3, 9) }))[recordKey(r(3, 9))]?.kills).toBe(3);
  });
});
