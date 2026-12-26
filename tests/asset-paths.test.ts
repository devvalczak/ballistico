import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Opublikowana gra stoi w podkatalogu (GitHub Pages: /<repo>/), a serwer dev w katalogu głównym: adres od „/” działa lokalnie, a na produkcji daje 404
// (2026-12-26: brak przeciwników i wszystkich dźwięków z nagrań).
describe("adresy zasobów z public/", () => {
  it("są względne (bez „/” na początku) w kodzie i danych", () => {
    const root = new URL("../", import.meta.url), dirs = readdirSync(new URL("public/", root)).join("|");
    const bad = new RegExp(`["'\`(]/(${dirs})/`), hits: string[] = [];
    expect(dirs).toContain("sounds");
    for (const d of ["src/", "data/"]) for (const f of readdirSync(new URL(d, root), { recursive: true }) as string[]) {
      if (!/\.(ts|css|json)$/.test(f)) continue;
      readFileSync(new URL(d + f, root), "utf8").split("\n").forEach((l, i) => { if (bad.test(l)) hits.push(`${d}${f}:${i + 1}`); });
    }
    expect(hits).toEqual([]);
  });
});
