import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ammo from "../data/ammo.json";
import { SAMPLES } from "../src/audio/engine";
import { reloadEvents } from "../src/render/viewanim";

const files = (o: unknown): string[] => {
  if (!o || typeof o !== "object") return [];
  const f = (o as { files?: string[] }).files;
  return Array.isArray(f) ? f : Object.values(o).flatMap(files);
};

describe("nagrania dźwięków", () => {
  it("każdy wpis z data/samples.json ma plik", () => {
    const list = files(SAMPLES);
    expect(list.length).toBeGreaterThan(50);
    for (const f of list) expect(existsSync(new URL(`../public/sounds/${f}.ogg`, import.meta.url)), f).toBe(true);
  });
  it("każdy kaliber broni lufowej ma co najmniej 3 wersje strzału, każde zdarzenie przeładowania ma nagranie", () => {
    for (const a of ammo as { caliber: string; warhead?: unknown }[]) if (!a.warhead) expect(SAMPLES.shots[a.caliber]?.files.length ?? 0, a.caliber).toBeGreaterThanOrEqual(3);
    for (const e of [...reloadEvents(2, false), ...reloadEvents(3.5, true)]) expect(SAMPLES.reload[e.kind], e.kind).toBeDefined();
  });
});
