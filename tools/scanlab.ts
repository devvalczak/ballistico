// Skan nośności nietkniętego poligonu: największy iloraz naprężenie/wytrzymałość w każdej konstrukcji i tryb zawodu.
import { materialMap } from "../src/core";
import { scanSections } from "../src/world/structure";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const f = buildRangeLab();
const n = (m: number) => Math.round(m / CELL);
const names = ["beton 30 cm", "cegła 20 cm", "drewno 10 cm", "stal 5 cm", "ściana USA", "ściana EU", "słup+wysięgnik"];
const GROUND = 0.4, WALL_W = 2.0, WALL_H = 2.5, WALL_Z = 3.5;
names.forEach((name, i) => {
  const x0 = 0.6 + i * 2.5;
  const b = { i0: n(x0) - 3, j0: n(GROUND) - 1, k0: n(WALL_Z) - 3, i1: n(x0 + WALL_W) + 3, j1: n(GROUND + WALL_H + 0.6), k1: n(WALL_Z + 0.9) };
  const t0 = performance.now();
  const secs = scanSections(f, b, mats, 1e-6, 1, 0);
  const ms = performance.now() - t0;
  const top = secs.sort((a, c) => c.neck.ratio - a.neck.ratio).slice(0, 2).map((s) => `${(s.neck.ratio * 100).toFixed(1)}% ${s.neck.load?.mode} (${s.mass.toFixed(0)} kg)`);
  console.log(`${name.padEnd(16)} ${ms.toFixed(0).padStart(4)} ms  sekcji ${String(secs.length).padStart(2)}  najwyższe: ${top.join(" | ") || "—"}`);
});
