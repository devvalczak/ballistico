import { describe, expect, it } from "vitest";
import { evenCells, profileCells } from "../src/world/levels/kit";

describe("AF3: zaokrąglenie przekroju do bloków 5 cm", () => {
  it("połowy bloku idą w górę mimo błędu zmiennoprzecinkowego (0,075/0,025 = 2,9999…)", () => {
    expect(evenCells(0.05)).toBe(2);
    expect(evenCells(0.075)).toBe(4); // dawniej 2 (5 cm)
    expect(evenCells(0.1)).toBe(4);
    expect(evenCells(0.125)).toBe(6);
    expect(evenCells(0.15)).toBe(6);
    expect(evenCells(0.01)).toBe(2); // minimum
  });
  it("przekrój 7,5 × 7,5 cm w polu to 10 × 10 cm (bliżej niż 5 × 5)", () => {
    const pc = profileCells({ kind: "rect", w: 0.075, h: 0.075 });
    expect(pc.hCells).toBe(4);
    expect(pc.wCells).toBe(4);
  });
});
