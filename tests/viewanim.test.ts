import { describe, expect, it } from "vitest";
import { AMMO, WEAPONS, muzzleRise, recoilVelocity } from "../src/core";
import { ViewAnim, reloadEvents, KICK_TIME_S, PUMP_HOME_S } from "../src/render/viewanim";
import views from "../data/viewmodels.json";
import credits from "../data/credits.json";
import { existsSync, readFileSync } from "node:fs";

const hip = { x: 0.13, y: -0.15, z: -0.36 }, ads = { x: 0, y: -0.06, z: -0.26 };
const still = { aiming: false, adsTimeS: 0.2, speed: 0, lookYaw: 0, lookPitch: 0 };
const run = (a: ViewAnim, s: number, inp = still) => { for (let t = 0; t < s; t += 1 / 120) a.update(1 / 120, inp); };
const weapon = (id: string) => WEAPONS.find((w) => w.id === id)!;
const ammoOf = (id: string) => AMMO.find((a) => a.caliber === weapon(id).caliber)!;

describe("animacja broni w kadrze", () => {
  it("przeładowanie: zdarzenia w kolejności i w czasie przeładowania (karabin i strzelba)", () => {
    for (const [d, sg] of [[2.2, false], [3.5, true]] as const) {
      const ev = reloadEvents(d, sg);
      expect(ev.length).toBeGreaterThan(2);
      for (let i = 1; i < ev.length; i++) expect(ev[i]!.t).toBeGreaterThan(ev[i - 1]!.t);
      expect(ev[0]!.t).toBeGreaterThan(0);
      expect(ev[ev.length - 1]!.t).toBeLessThan(d);
    }
    expect(reloadEvents(3.5, true).filter((e) => e.kind === "shell").length).toBeGreaterThanOrEqual(4);
  });

  it("odrzut: cofnięcie rzędu v·12 ms (centymetry), mocniejsza broń kopie dalej, po 0,6 s broń wraca", () => {
    const peak = (id: string) => {
      const a = new ViewAnim();
      a.fire(recoilVelocity(ammoOf(id), weapon(id)), muzzleRise(ammoOf(id), weapon(id)));
      let max = 0;
      for (let t = 0; t < 0.3; t += 1 / 240) { a.update(1 / 240, still); max = Math.max(max, a.pose(hip, ads).z - hip.z); }
      run(a, 0.6);
      return { max, rest: Math.abs(a.pose(hip, ads).z - hip.z) };
    };
    const r = peak("rifle"), d = peak("dmr");
    expect(r.max).toBeGreaterThan(0.005);
    expect(r.max).toBeLessThan(0.05);
    expect(d.max).toBeGreaterThan(r.max);
    expect(r.max).toBeLessThan(recoilVelocity(ammoOf("rifle"), weapon("rifle")) * KICK_TIME_S * 1.5);
    expect(r.rest).toBeLessThan(0.002);
  });

  it("celowanie: przy trzymanym PPM broń stoi w przyrządach (bez drgania co klatkę, także przy nierównym dt)", () => {
    const a = new ViewAnim();
    const aim = { ...still, aiming: true, adsTimeS: 0.14 };
    run(a, 0.3, aim);
    let min = 1;
    for (let i = 0; i < 60; i++) { a.update(i % 2 ? 1 / 30 : 1 / 60, aim); min = Math.min(min, a.ads); }
    expect(min).toBe(1);
  });

  it("celowanie: broń dochodzi do przyrządów w czasie złożenia i wraca po puszczeniu PPM", () => {
    const a = new ViewAnim();
    run(a, 0.25, { ...still, aiming: true, adsTimeS: 0.2 });
    expect(a.ads).toBe(1);
    const p = a.pose(hip, ads);
    expect(Math.abs(p.x - ads.x)).toBeLessThan(0.005);
    expect(Math.abs(p.y - ads.y)).toBeLessThan(0.005);
    run(a, 0.3);
    expect(a.ads).toBe(0);
  });

  it("zmiana broni: model podmieniany raz, w trakcie broń jest poza kadrem, potem wraca", () => {
    const a = new ViewAnim();
    let swaps = 0;
    a.onSwap = () => { swaps++; expect(a.pose(hip, ads).y).toBeLessThan(hip.y - 0.2); };
    a.switchWeapon();
    expect(a.switching).toBe(true);
    run(a, 0.6);
    expect(swaps).toBe(1);
    expect(a.switching).toBe(false);
    expect(Math.abs(a.pose(hip, ads).y - hip.y)).toBeLessThan(0.003);
  });

  it("przeładowanie wraca do pozycji wyjściowej; w trakcie nie da się celować", () => {
    const a = new ViewAnim();
    a.startReload(2.2, false);
    run(a, 1, { ...still, aiming: true });
    expect(a.ads).toBe(0);
    const p = a.pose(hip, ads); // broń uniesiona i przechylona gniazdem magazynka do gracza
    expect(p.y).toBeGreaterThan(hip.y + 0.03);
    expect(p.roll).toBeLessThan(-0.3);
    run(a, 1.3);
    expect(a.reloading).toBe(false);
    expect(Math.abs(a.pose(hip, ads).y - hip.y)).toBeLessThan(0.003);
  });

  it("pistolet: suwadło cofa się w pierwszej klatce i wraca, po ostatnim naboju zostaje w tyle do końca przeładowania", () => {
    const a = new ViewAnim();
    a.fire(1, 0.02);
    a.update(1 / 30, still);
    expect(a.boltBack).toBe(1); // widać także przy 30 kl./s
    run(a, 0.1);
    expect(a.boltBack).toBe(0);
    expect(a.hammer("auto")).toBe(1); // kurek zostaje napięty
    a.fire(1, 0.02, true);
    a.startReload(1.6, false);
    run(a, 1.2);
    expect(a.boltBack).toBe(1);
    run(a, 0.5);
    expect(a.boltBack).toBe(0);
  });

  it("strzelba: czółenko w tył i w przód mieści się między strzałami, łuska wypada raz, po ostatnim naboju dopiero przy przeładowaniu", () => {
    expect(PUMP_HOME_S).toBeLessThan(60 / weapon("shotgun").rpm);
    const a = new ViewAnim(), log: string[] = [];
    a.onPump = (k, eject, sound) => log.push(`${k}${eject ? "+łuska" : ""}${sound ? "+dźwięk" : ""}`);
    a.fire(3, 0.05, false, "pump");
    expect(a.boltBack).toBe(0);
    let max = 0;
    for (let t = 0; t < 0.8; t += 1 / 60) { a.update(1 / 60, still); max = Math.max(max, a.pumpBack); }
    expect(max).toBeGreaterThan(0.95);
    expect(a.pumpBack).toBe(0);
    expect(log).toEqual(["back+łuska+dźwięk", "fwd+dźwięk"]);
    a.fire(3, 0.05, true, "pump");
    a.startReload(3.5, true);
    run(a, 3);
    expect(log.length).toBe(2);
    run(a, 0.6);
    expect(log.slice(2)).toEqual(["back+łuska"]);
  });

  it("RPG: po strzale rura jest pusta, głowica wsuwa się przy przeładowaniu, kurek napinany na końcu", () => {
    const a = new ViewAnim();
    a.update(1 / 60, still);
    expect(a.warheadOut).toBe(0);
    a.fire(0.1, 0.01, true, "launcher");
    expect(a.warheadOut).toBeNull();
    expect(a.hammer("launcher")).toBe(0);
    a.loaded = false;
    a.startReload(4, false);
    run(a, 1);
    expect(a.warheadOut).toBeNull();
    run(a, 1);
    expect(a.warheadOut).toBeGreaterThan(0.1);
    run(a, 0.6);
    expect(a.warheadOut).toBe(0);
    run(a, 1.5);
    expect(a.warheadOut).toBe(0);
    expect(a.hammer("launcher")).toBe(1);
  });

  it("ruchome części z viewmodels.json istnieją w plikach GLB", () => {
    for (const [id, v] of Object.entries(views.weapons) as [string, { file: string; parts?: { nodes: string[] }[] }][]) {
      const b = readFileSync(`public/${v.file}`);
      const names = new Set((JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name?: string }[] }).nodes.map((n) => n.name));
      for (const p of v.parts ?? []) for (const n of p.nodes) expect(names.has(n), `${id}: ${n}`).toBe(true);
    }
  });

  it("każda broń z weapons.json ma wpis w data/viewmodels.json", () => {
    for (const w of WEAPONS) expect(views.weapons, w.id).toHaveProperty(w.id);
  });

  it("każdy plik modelu istnieje w public/ i ma wpis autora w data/credits.json (CC BY wymaga podpisu)", () => {
    for (const [id, v] of Object.entries(views.weapons)) {
      expect(existsSync(`public/${v.file}`), `${id}: public/${v.file}`).toBe(true);
      expect(credits.assets.some((a) => a.file === `public/${v.file}`), `${id}: brak podpisu`).toBe(true);
    }
  });
});
