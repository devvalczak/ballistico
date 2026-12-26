import { describe, expect, it } from "vitest";
import { levelById, sceneParams } from "../src/world/levels";

describe("L10 szyby: klasy odporności wg grubości pakietu", () => {
  const L = levelById("l10")!;
  for (const sc of L.scenes) {
    it(`scena „${sc.title}”: wynik serii zgodny z klasą`, () => {
      const ev = L.evaluate(sc.id, sceneParams(L, sc.id));
      for (const c of ev.checks) expect(c.ok, `${c.name}: teoria ${c.theory}, pomiar ${c.measured}`).toBe(true);
    });
  }
  it("pakiet 58 mm: zatrzymuje 9 mm, 5.56 i slug, przepuszcza 7.62 FMJ i AP; podwójny 116 mm zatrzymuje 7.62 FMJ, a dla AP jest znany rozjazd (rdzeń nie pęka na szkle)", () => {
    const stops = (pack: string, ammo: string) => L.evaluate("armor", { pack, ammo, shots: 3 }).checks[0]!.measured === 3;
    for (const a of ["9x19_fmj", "556_fmj", "12ga_slug"]) expect(stops("armor", a), a).toBe(true);
    for (const a of ["762_fmj", "762_ap"]) expect(stops("armor", a), a).toBe(false);
    expect(stops("armor2", "762_fmj")).toBe(true);
    const ap = L.evaluate("armor", { pack: "armor2", ammo: "762_ap", shots: 3 }).checks[0]!;
    expect(ap.knownGap).toBeTruthy();
    expect(ap.ok, "rozjazd zniknął: usuń knownGap w l10.ts i odnotuj w TASKS.md").toBe(false);
  });
  it("zwykła i klejona szyba nie zatrzymują nawet pistoletu 9 mm", () => {
    for (const pack of ["single", "laminated", "tempered"]) expect(L.evaluate("armor", { pack, ammo: "9x19_fmj", shots: 1 }).checks[0]!.measured).toBe(0);
  });
});
