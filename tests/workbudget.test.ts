import { expect, it } from "vitest";
import { FrameBudget } from "../src/core/workbudget";

it("etapy dzielą jeden limit klatki, a pominięty dostaje porcję po kilku klatkach", () => {
  const b = new FrameBudget(8), low: number[] = [];
  for (let f = 0; f < 20; f++) {
    b.begin();
    let sum = 0;
    for (const [n, want] of [["krater", 3], ["odrywanie", 6]] as const) { const ms = b.grant(n, want, 1.5, 0); b.spend(ms); sum += ms; }
    expect(sum).toBe(8);
    low.push(b.grant("przeciążenia", 3, 2, 4));
  }
  expect(low.filter((v) => v > 0)).toEqual([2, 2, 2, 2]);
  expect(low.indexOf(2)).toBe(4);
});

it("w spokojnej klatce etap dostaje, ile chce, a ważny etap nigdy nie zostaje bez niczego", () => {
  const b = new FrameBudget(8);
  b.begin();
  expect(b.grant("przeciążenia", 3)).toBe(3);
  b.spend(50); // jedna niepodzielna porcja przekroczyła limit
  expect(b.left).toBe(0);
  expect(b.grant("siatki", 7, 2, 0)).toBe(2);
  expect(b.grant("panele", 4)).toBe(0);
  b.begin();
  expect(b.grant("panele", 4)).toBe(4);
});
