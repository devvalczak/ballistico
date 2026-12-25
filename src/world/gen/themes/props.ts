import { GRAIN } from "../../field";
import { nodes } from "../brush";
import { CELL } from "../../scene";
import type { Brush } from "../brush";
import type { Side } from "../layout";
import type { BuildCtx } from "../sector";

/**
 * Wyposażenie wspólne dla motywów map generowanych (`themes/`): oprawy, beczki, skrzynie, kraty, miejsca na przedmioty. Wszystko ze zwykłych
 * materiałów w polu. Wymiary w układzie presetu (m, y od posadzki). Mocowania opraw mają przekrój ≥ 5 × 10 cm: cieńsze to dla analizy
 * łączności „nitka” (`STRONG_SOLID_COUNT`) i oprawa odpadłaby jako luźna bryła.
 */

// --- wyposażenie ---
/** Pochodnia na ścianie w punkcie (x, z) lica; `n` = strona, w którą wystaje. */
export function torch(c: BuildCtx, x: number, z: number, n: Side, y = 1.75): void {
  const b = c.b, dx = [0, 1, 0, -1][n]!, dz = [-1, 0, 1, 0][n]!, L = 0.15;
  const span = (a: number, d: number): [number, number] => (d > 0 ? [a - 0.05, a + L] : d < 0 ? [a - L, a + 0.05] : [a - 0.025, a + 0.025]);
  const [x0, x1] = span(x, dx), [z0, z1] = span(z, dz);
  b.box(x0, y - 0.1, z0, x1, y, z1, "steel");
  const tx = x + dx * 0.125, tz = z + dz * 0.125;
  const stick = [tx - 0.025, y - 0.1, tz - 0.025, tx + 0.025, y + 0.15, tz + 0.025] as const;
  b.box(...stick, "wood", GRAIN.y);
  const p = b.center(...stick);
  c.meta.lights.push({ kind: "torch", x: p.x, y: b.floor + y + 0.225, z: p.z, mount: p });
}
/** Lampa na płaskowniku ze stropu o wysokości `ceil`. */
export function lamp(c: BuildCtx, x: number, z: number, ceil: number, drop = 0.75): void {
  const b = c.b, y = ceil - drop, rod = [x - 0.025, y + 0.225, z - 0.05, x + 0.025, ceil + 0.075, z + 0.05] as const;
  b.box(...rod, "steel");
  b.box(x - 0.1, y + 0.2, z - 0.1, x + 0.1, y + 0.25, z + 0.1, "sheet_steel");
  b.box(x - 0.1, y, z - 0.1, x + 0.1, y + 0.025, z + 0.1, "sheet_steel");
  b.pane(x - 0.1, y + 0.025, z - 0.1, x + 0.1, y + 0.2, z - 0.075, "glass");
  b.pane(x - 0.1, y + 0.025, z + 0.075, x + 0.1, y + 0.2, z + 0.1, "glass");
  b.pane(x - 0.1, y + 0.025, z - 0.1, x - 0.075, y + 0.2, z + 0.1, "glass");
  b.pane(x + 0.075, y + 0.025, z - 0.1, x + 0.1, y + 0.2, z + 0.1, "glass");
  const p = b.point(x, y + 0.1125, z);
  c.meta.lights.push({ kind: "lamp", ...p, mount: b.center(x - 0.025, y + 0.3, z - 0.05, x + 0.025, y + 0.35, z + 0.05) });
}
export function cask(b: Brush, x: number, z: number, h = 0.9, r = 0.3): void {
  b.cylinder(x, z, r, 0, 0, h, "wood", GRAIN.y);
  b.cylinder(x, z, r - 0.05, 0, 0.05, h - 0.05, null);
}
export function crate(b: Brush, x: number, z: number, s: number, y = 0): void {
  b.box(x, y, z, x + s, y + s, z + s, "wood", GRAIN.x);
  b.clear(x + 0.025, y + 0.025, z + 0.025, x + s - 0.025, y + s - 0.025, z + s - 0.025);
}
/** Prycza: deska na dwóch murkach, 5 cm od ściany (przyrośnięta bokiem do muru pękałaby w poprzek słojów). */
export function bunk(b: Brush, x: number, z: number, len = 1.8): void {
  b.box(x, 0, z, x + 0.8, 0.45, z + 0.2, "brick");
  b.box(x, 0, z + len - 0.2, x + 0.8, 0.45, z + len, "brick");
  b.box(x, 0.45, z, x + 0.8, 0.5, z + len, "wood", GRAIN.z);
}
/** Krata w płaszczyźnie x (pręty co 15 cm, trzy poprzeczki); w przedziale `gate` otwarte przejście ze skrzydłem w stronę +z. */
export function bars(b: Brush, x0: number, x1: number, z: number, head: (x: number) => number, gate?: [number, number]): void {
  const inGate = (x: number) => gate !== undefined && x > gate[0] - 0.02 && x < gate[1] + 0.02;
  for (let x = x0 + 0.1; x < x1 - 0.03; x += 0.15) b.box(x, inGate(x) ? 2.15 : 0, z, x + 0.025, head(x) + 0.05, z + 0.025, "steel");
  for (const [y, t] of [[0.15, 0], [1.1, 0], [2.15, 1]] as const) {
    if (!gate || t) b.box(x0, y, z, x1, y + 0.025, z + 0.025, "steel");
    else { b.box(x0, y, z, gate[0], y + 0.025, z + 0.025, "steel"); b.box(gate[1], y, z, x1, y + 0.025, z + 0.025, "steel"); }
  }
  if (!gate) return;
  const g = gate[0] - 0.025, w = gate[1] - gate[0];
  b.box(g, 0, z, gate[0], 2.175, z + 0.025, "steel"); // słupek zawiasów
  for (let k = 0.15; k <= w; k += 0.15) b.box(g, 0.05, z + k, gate[0], 2.1, z + k + 0.025, "steel");
  for (const y of [0.15, 1.1, 2.05]) b.box(g, y, z, gate[0], y + 0.025, z + w, "steel");
}

/** Miejsce na przedmiot; `rich` = warto tu zajrzeć (magazyn, cela, ślepy koniec). */
export const loot = (c: BuildCtx, x: number, y: number, z: number, rich: boolean): void => { c.meta.loot.push({ ...c.b.point(x, y, z), rich }); };
/** Skrzynia z zapasami 120 × 50 × 45 cm od narożnika (x, z): deski 5 cm, wieko okute stalą. Wieko zdejmuje gracz (E), pocisk albo wybuch; rzeczy leżą na dnie. */
export function chest(c: BuildCtx, x: number, z: number, shut = false): void {
  const b = c.b, L = 1.2, D = 0.5, H = 0.45, t = 0.05;
  b.box(x, 0, z, x + L, H - t, z + D, "wood", GRAIN.x);
  b.clear(x + t, t, z + t, x + L - t, H - t, z + D - t);
  b.box(x, H - t, z, x + L, H, z + D, "wood", GRAIN.x);
  for (const u of [0.2, 0.9]) b.box(x + u, H - t, z, x + u + 0.1, H, z + D, "steel");
  const p = b.point(x, H - t, z), q = b.point(x + L, H, z + D);
  c.meta.chests.push({
    shut,
    at: b.point(x + L / 2, 0, z + D / 2),
    slots: [0.6, 0.25, 0.95].map((u) => ({ ...b.point(x + u, t, z + D / 2), yaw: b.rot % 2 ? Math.PI / 2 : 0 })),
    lid: { x0: Math.min(p.x, q.x), y0: p.y, z0: Math.min(p.z, q.z), x1: Math.max(p.x, q.x), y1: q.y, z1: Math.max(p.z, q.z) },
  });
}

// --- pod gołym niebem ---
/** Latarnia uliczna 3,4 m w punkcie (x, z), ramię 60 cm w stronę `n`, klosz pod nim. */
export function streetlamp(c: BuildCtx, x: number, z: number, n: Side): void {
  const b = c.b, dx = [0, 1, 0, -1][n]!, dz = [-1, 0, 1, 0][n]!, L = 0.6, H = 3.4;
  b.box(x - 0.1, 0, z - 0.1, x + 0.1, 0.3, z + 0.1, "concrete");
  b.box(x - 0.05, 0, z - 0.05, x + 0.05, H, z + 0.05, "steel");
  b.box(Math.min(x - 0.05, x + dx * L), H - 0.1, Math.min(z - 0.05, z + dz * L), Math.max(x + 0.05, x + dx * L), H, Math.max(z + 0.05, z + dz * L), "steel");
  const lx = x + dx * (L - 0.1), lz = z + dz * (L - 0.1);
  b.box(lx - 0.15, H - 0.15, lz - 0.15, lx + 0.15, H - 0.1, lz + 0.15, "sheet_steel");
  c.meta.lights.push({ kind: "lamp", ...b.point(lx, H - 0.24, lz), mount: b.center(lx - 0.05, H - 0.15, lz - 0.05, lx + 0.05, H - 0.1, lz + 0.05) });
}
/** Drzewo 3,3 m: pień 25 cm i korona z trzech kul liści; `slim` = jedna mała kula nad głową (ciasne miejsca). */
export function tree(b: Brush, x: number, z: number, slim = false): void {
  b.cylinder(x, z, 0.125, 0, 0, 2.5, "wood", GRAIN.y);
  for (const [ax, y, az, r] of (slim ? [[0, 2.75, 0, 0.6]] : [[0, 2.45, 0, 0.8], [-0.45, 2.1, 0.2, 0.5], [0.45, 2.2, -0.25, 0.5]]) as Array<[number, number, number, number]>) {
    for (let j = nodes(y - r); j < nodes(y + r); j++) for (let k = nodes(az - r); k < nodes(az + r); k++) {
      const q = r * r - ((j + 0.5) * CELL - y) ** 2 - ((k + 0.5) * CELL - az) ** 2, w = q > 0 ? Math.sqrt(q) : 0;
      if (w < CELL) continue;
      const trunk = j * CELL < 2.5 && Math.abs((k + 0.5) * CELL) < 0.125; // pień zostaje drewniany
      if (!trunk) b.box(x + ax - w, j * CELL, z + k * CELL, x + ax + w, (j + 1) * CELL, z + (k + 1) * CELL, "foliage");
      else { b.box(x + ax - w, j * CELL, z + k * CELL, x - 0.125, (j + 1) * CELL, z + (k + 1) * CELL, "foliage"); b.box(x + 0.125, j * CELL, z + k * CELL, x + ax + w, (j + 1) * CELL, z + (k + 1) * CELL, "foliage"); }
    }
  }
}
/** Samochód 3,8 × 1,6 × 1,35 m wzdłuż x od narożnika: blacha 2,5 cm (najcieńsza w polu), blok silnika, szyby hartowane, koła. */
export function car(b: Brush, x: number, z: number): void {
  const X = (v: number) => x + v, Z = (v: number) => z + v, box = (a: number, y0: number, c: number, d: number, y1: number, e: number, m: string) => b.box(X(a), y0, Z(c), X(d), y1, Z(e), m);
  for (const a of [0.45, 2.75]) for (const c of [0, 1.4]) { box(a, 0, c, a + 0.6, 0.6, c + 0.2, "pvc"); box(a + 0.2, 0.2, c, a + 0.4, 0.4, c + 0.2, "steel"); }
  box(0, 0.3, 0.05, 3.8, 0.8, 1.55, "sheet_steel");
  b.clear(X(0.05), 0.35, Z(0.1), X(3.75), 0.8, Z(1.5));
  box(0.45, 0.3, 0.05, 1.05, 0.35, 1.55, "sheet_steel");
  for (const [a, d] of [[0, 1.1], [3.0, 3.8]] as const) box(a, 0.775, 0.05, d, 0.825, 1.55, "sheet_steel"); // maska i klapa
  box(0.3, 0.35, 0.45, 0.95, 0.7, 1.15, "steel"); // silnik
  for (const c of [0.05, 1.5]) for (const a of [1.1, 2.0, 2.95]) box(a, 0.75, c, a + 0.05, 1.3, c + 0.05, "steel"); // słupki
  box(1.1, 1.3, 0.05, 3.0, 1.35, 1.55, "sheet_steel");
  for (const c of [0.05, 1.525]) for (const [a, d] of [[1.15, 2.0], [2.05, 2.95]] as const) b.pane(X(a), 0.8, Z(c), X(d), 1.3, Z(c + 0.025), "tempered_glass");
  for (const a of [1.1, 2.975]) b.pane(X(a), 0.825, Z(0.1), X(a + 0.025), 1.3, Z(1.5), "tempered_glass");
  for (const a of [1.5, 2.45]) { box(a, 0.35, 0.2, a + 0.5, 0.55, 1.4, "fabric"); box(a + 0.4, 0.55, 0.2, a + 0.5, 1.0, 1.4, "fabric"); } // siedzenia
}
/** Ławka 1,5 m wzdłuż x. */
export function bench(b: Brush, x: number, z: number): void {
  for (const a of [0.1, 1.2]) b.box(x + a, 0, z, x + a + 0.2, 0.4, z + 0.4, "concrete");
  b.box(x, 0.4, z, x + 1.5, 0.45, z + 0.4, "wood", GRAIN.x);
}
/** Kosz z blachy. */
export function bin(b: Brush, x: number, z: number): void {
  b.cylinder(x, z, 0.225, 0, 0, 0.8, "sheet_steel");
  b.cylinder(x, z, 0.175, 0, 0.05, 0.8, null);
}
