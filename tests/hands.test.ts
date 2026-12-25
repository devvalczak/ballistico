import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import weapons from "../data/weapons.json";
import { HAND_POSES } from "../src/render/hands";
import { ViewAnim, handKeys, reloadEvents } from "../src/render/viewanim";
import { VIEWS } from "../src/render/viewmodel";

const IN = { aiming: false, adsTimeS: 0.2, speed: 0, lookYaw: 0, lookPitch: 0 };
describe("ręce na broni", () => {
  it("każda broń ma chwyt prawej i lewej ręki oraz pozy przeładowania; kwaterniony jednostkowe, zgięcia palców w zakresie stawów", () => {
    expect(existsSync(new URL("../public/models/hands/hand.glb", import.meta.url))).toBe(true);
    for (const [id, v] of Object.entries(VIEWS)) {
      const p = HAND_POSES[id]!, need = ["right", "hold", ...(v.action === "pump" ? ["shell"] : v.action === "launcher" ? ["mag"] : ["mag", "bolt"])] as (keyof typeof p)[];
      for (const n of need) {
        const h = p[n]!;
        expect(h, `${id} ${n}`).toBeDefined();
        expect(Math.hypot(...h.q)).toBeCloseTo(1, 2);
        for (const f of h.fingers) for (const a of f) expect(Math.abs(a), `${id} ${n}`).toBeLessThan(1.8);
        expect(Math.abs(h.at[2])).toBeLessThan(v.lengthM / 2 + 0.05);
      }
    }
  });
  it("lewa ręka jest na magazynku od wyjęcia do włożenia, na zamku przy jego ruchu i wraca na łoże", () => {
    for (const d of (weapons as { id: string; reloadS: number }[]).filter((w) => w.id !== "shotgun" && w.id !== "rpg").map((w) => w.reloadS)) {
      const keys = handKeys(d, false), ev = reloadEvents(d, false), at = (k: string) => ev.find((e) => e.kind === k)!.t;
      for (let i = 1; i < keys.length; i++) expect(keys[i]!.t).toBeGreaterThanOrEqual(keys[i - 1]!.t);
      const a = new ViewAnim();
      a.startReload(d, false);
      const pose = new Map<string, string>();
      for (let t = 0; t < d - 0.02; t += 0.01) { a.update(0.01, IN); for (const k of ["magOut", "magIn", "bolt", "boltHome"]) if (Math.abs(t + 0.01 - at(k)) < 0.006) { const m = a.leftHand("auto"); pose.set(k, m.k < 0.5 ? m.a : m.b); } }
      expect([...pose.entries()]).toEqual([["magOut", "mag"], ["magIn", "mag"], ["bolt", "bolt"], ["boltHome", "bolt"]]);
      a.update(0.1, IN);
      expect(a.leftHand("auto")).toMatchObject({ a: "hold", b: "hold" });
    }
  });
  it("strzelba: każdy nabój niesiony z ładownicy do okna, w chwili dźwięku ręka przy oknie; na końcu wraca na czółenko przed jego ruchem", () => {
    const d = (weapons as { id: string; reloadS: number }[]).find((w) => w.id === "shotgun")!.reloadS, keys = handKeys(d, true), ev = reloadEvents(d, true);
    for (let i = 1; i < keys.length; i++) expect(keys[i]!.t, `klucz ${i}`).toBeGreaterThan(keys[i - 1]!.t);
    const shells = ev.filter((e) => e.kind === "shell");
    expect(keys.filter((k) => k.pose === "pouch")).toHaveLength(shells.length);
    for (const e of shells) { const i = keys.findIndex((k) => k.t > e.t); expect(keys[i - 1]!.pose).toBe("shell"); expect(keys[i]!.pose).toBe("shell"); }
    expect(keys.find((k, i) => i > 0 && k.pose === "hold")!.t).toBeLessThan(ev.find((e) => e.kind === "pumpBack")!.t);
  });
});
