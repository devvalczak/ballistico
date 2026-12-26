/**
 * Model glTF → prefab: `npx tsx tools/voxmodel.ts <plik.gltf> <opis.json> <wynik.json>`. Opis (tools/models/*.json): reguły część → materiał, tryb
 * i grubość. Stawia wynik na gruncie i drukuje masę, wymiary oraz to, co kod nośności by oderwał.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { materialMap } from "../src/core";
import { DensityField } from "../src/world/field";
import { decodePrefab, encodePrefab, pastePrefab } from "../src/world/mapedit";
import { CELL } from "../src/world/scene";
import { hangingComponents } from "../src/world/detach";
import { scanSections } from "../src/world/structure";
import { readGltf } from "./lib/gltf";
import { voxelize, type VoxOpts } from "./lib/meshvox";

const [, , file, desc, out] = process.argv, o = JSON.parse(readFileSync(desc!, "utf8")) as VoxOpts, t0 = performance.now();
const { prefab, report } = voxelize(readGltf(file!), { ...o, cell: CELL });
const data = encodePrefab(prefab), json = JSON.stringify(data), p = decodePrefab(data), mats = materialMap(), G = 10;
const f = new DensityField(p.w + 16, p.h + G + 8, p.d + 16, CELL);
f.fillBox(0, 0, 0, f.nx, G, f.nz, "soil");
pastePrefab(f, p, 8, G, 8, false);
console.log(`wymiary ${[p.w, p.h, p.d].map((v) => (v * CELL).toFixed(2)).join(" × ")} m, ${(json.length / 1024).toFixed(0)} KB, ${(performance.now() - t0).toFixed(0)} ms; pominięte części: ${report.skipped.length}, usunięte okruchy: ${report.crumbs} węzłów`);
let kg = 0;
const mass = new Map<string, number>();
for (let k = 0; k < f.nz; k++) for (let j = G; j < f.ny; j++) for (let i = 0; i < f.nx; i++) { const v = f.nodeFill(i, j, k); if (v > 0) { const m = [...mats.values()][f.getMaterial(i, j, k) - 1]!, q = v * CELL ** 3 * m.densityKgM3; mass.set(m.id, (mass.get(m.id) ?? 0) + q); kg += q; } }
console.log(`masa ${kg.toFixed(0)} kg: ${[...mass].map(([m, q]) => `${m} ${q.toFixed(1)}`).join(", ")}; objętość brył w modelu ${(report.meshVolume * 1000).toFixed(1)} l`);
const all = { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 }, hang = hangingComponents(f, all);
console.log(`bez połączenia z gruntem: ${hang.length} (${hang.slice(0, 8).map((h) => (h as { length?: number }).length ?? JSON.stringify(h).slice(0, 80)).join(", ")})`);
const s = scanSections(f, all, mats, 0.05, 8, 0, {}).sort((a, b) => b.neck.ratio - a.neck.ratio);
console.log(`najbardziej obciążone przekroje: ${s.slice(0, 5).map((q) => q.neck.ratio.toFixed(2)).join(", ") || "brak ≥ 5%"}`);
if (out) writeFileSync(out, json + "\n");
if (process.env.SLICE) { // przekroje: x=, y= lub z= w komórkach
  for (const s of process.env.SLICE.split(";")) {
    const [ax, v] = s.split("=") as [string, string], n = Number(v), at = (i: number, j: number, k: number) => { const a = i + p.w * (j + p.h * k); return p.dens[a]! >= 128 ? p.palette[p.mat[a]! - 1]!.replace("sheet_steel_red", "R").replace("sheet_steel", "b").replace("tempered_glass", "g").replace("laminated_glass", "l")[0]! : p.dens[a]! ? "." : " "; };
    console.log(`-- ${s}`);
    if (ax === "y") for (let i = 0; i < p.w; i++) console.log(Array.from({ length: p.d }, (_, k) => at(i, n, k)).join(""));
    else for (let j = p.h - 1; j >= 0; j--) console.log(Array.from({ length: ax === "x" ? p.d : p.w }, (_, q) => (ax === "x" ? at(n, j, q) : at(q, j, n))).join(""));
  }
}
