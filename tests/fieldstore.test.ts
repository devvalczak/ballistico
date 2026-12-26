import { describe, expect, it } from "vitest";
import { ByteStore, D_ONE, DensityField, ISO, ISO_D, sheetNodeDensity, toD } from "../src/world/field";
import { fieldFromSnapshot, snapshotBuffers, snapshotField } from "../src/world/scanjob";

describe("zapis pola 16-bitowy", () => {
  it("0, ISO i 1 są dokładne, blacha 0,8 mm ma błąd grubości < 0,01 mm, a wartości spoza zakresu się nie przewijają", () => {
    for (const v of [0, ISO, 0.25, 1]) expect(toD(v) / D_ONE).toBe(v);
    expect(toD(ISO)).toBe(ISO_D);
    const c = 0.025;
    for (const t of [0.0008, 0.002, 0.004]) expect(Math.abs((2 - D_ONE / toD(sheetNodeDensity(t, c))) * c - t)).toBeLessThan(1e-5);
    expect(toD(-1)).toBe(0);
    expect(toD(5)).toBeGreaterThan(D_ONE);
    expect(toD(5)).toBeLessThan(65536);
  });

  it("strony: pełna, przycięta i nieistniejąca wracają takie same, a duża strona bez kopii", () => {
    const s = new ByteStore(), n = 3 * 65536 + 100;
    s.set(5, 7); s.set(65535, 9); s.set(3 * 65536 + 99, 4);
    const p = s.pack(n)!, r = ByteStore.unpack(p, n);
    expect([...p.keys]).toEqual([0, 3]);
    expect(p.data.length).toBe(65536 + 100);
    let diff = 0;
    for (let q = 0; q < n; q++) if (s.get(q) !== r.get(q)) diff++;
    expect(diff).toBe(0);
    r.set(3 * 65536 + 50, 1); r.set(2 * 65536 + 1, 2); // zapis po odtworzeniu: w stronie przyciętej do pola i w nowej
    expect([r.get(3 * 65536 + 50), r.get(2 * 65536 + 1), r.get(3 * 65536 + 99)]).toEqual([1, 2, 4]);
    expect(r.get(3 * 65536 + 500)).toBe(0); // za polem
    const small = new ByteStore(200); small.set(199, 3);
    expect([small.bytes, small.get(199), small.get(5000)]).toEqual([200, 3, 0]); // okruch nie trzyma całej strony
    expect(new ByteStore().pack(n)).toBeNull();
  });

  it("migawka po przeniesieniu buforów daje to samo pole, a oryginał jest nietknięty", () => {
    const f = new DensityField(50, 40, 60, 0.025);
    f.fillBox(5, 5, 5, 30, 20, 40, "wood", 2);
    f.raiseDamage(f.idx(10, 10, 10), 0.5);
    f.heat = new Map([[f.idx(6, 6, 6), 300]]);
    const s = snapshotField(f), m = structuredClone(s, { transfer: snapshotBuffers(s) });
    expect(s.dens.length).toBe(0); // przeniesione, nie skopiowane
    const g = fieldFromSnapshot(m);
    let diff = 0;
    for (let q = 0; q < f.dens.length; q++) if (f.dens[q] !== g.dens[q] || f.material[q] !== g.material[q] || f.grain.get(q) !== g.grain.get(q) || f.getDamage(q) !== g.getDamage(q)) diff++;
    expect(diff).toBe(0);
    expect(f.get(10, 10, 10)).toBe(1);
    expect(g.heat!.get(f.idx(6, 6, 6))).toBe(300);
    g.dens[0] = 5;
    expect(f.dens[0]).toBe(0);
  });
});
