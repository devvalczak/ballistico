// Profil następstw wybuchu: ile trwa każdy etap i ile chunków trzeba przemeshować (jak w main.ts: detonate → releaseFloating → rebuild).
import * as THREE from "three";
import { getWarhead, materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { blastField } from "../src/world/blast";
import { crumbleThin, detachFloating } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { CELL, HOUSE_ORIGIN, buildRangeLab } from "../src/world/scene";
import { CHUNK, meshChunk } from "../src/world/surfaceNets";

const mats = materialMap();
const wh = getWarhead("pg7");
const target = process.argv[2] ?? "wall"; // wall = ściana frontowa domku, door = drzwi, roof = dach
const f = buildRangeLab();
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
const { ix, iz } = HOUSE_ORIGIN();
const slot = target.startsWith("slot") ? Number(target.slice(4)) : -1;
const X = slot >= 0 ? (0.6 + slot * 2.5 + 1.0) : (ix + (target === "door" ? 118 : 60)) * CELL;
const Y = slot >= 0 ? 1.0 + 0.4 : target === "roof" ? 2.9 : 1.3;
const Z = slot >= 0 ? 3.5 - CELL : iz * CELL - CELL;
const t = (label: string, fn: () => unknown) => { const t0 = performance.now(); const r = fn(); console.log(`${label.padEnd(34)} ${(performance.now() - t0).toFixed(1).padStart(7)} ms`); return r; };
const res = t("blastField (teren)", () => blastField(f, mats, X, Y, Z, wh.blastEnergyJ)) as ReturnType<typeof blastField>;
console.log(`  zniszczone węzły ${res.destroyed}, bounds`, JSON.stringify(res.bounds));
t("sys.blast (ciała)", () => sys.blast(new THREE.Vector3(X, Y, Z), wh.blastEnergyJ, mats));
const b = res.bounds!;
const crumbled = t("crumbleThin", () => crumbleThin(f, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; })) as ReturnType<typeof crumbleThin>;
const around = crumbled ? { i0: Math.min(b.i0, crumbled.bounds.i0), j0: Math.min(b.j0, crumbled.bounds.j0), k0: Math.min(b.k0, crumbled.bounds.k0), i1: Math.max(b.i1, crumbled.bounds.i1), j1: Math.max(b.j1, crumbled.bounds.j1), k1: Math.max(b.k1, crumbled.bounds.k1) } : b;
const det = t("detachFloating", () => detachFloating(f, around, mats)) as ReturnType<typeof detachFloating>;
console.log(`  oddzielone: ${det.length} (ciała ${det.filter((r) => r.kind === "fragment").length}), w nich punkty ${det.reduce((s, r) => s + (r.kind === "fragment" ? r.fragment.points : 0), 0)}`);
const dirty = new Set<string>();
const mark = (bb: typeof b) => { for (let cz = Math.max(0, Math.ceil((bb.k0 - CHUNK) / CHUNK)); cz <= Math.floor((bb.k1 + 1) / CHUNK); cz++) for (let cy = Math.max(0, Math.ceil((bb.j0 - CHUNK) / CHUNK)); cy <= Math.floor((bb.j1 + 1) / CHUNK); cy++) for (let cx = Math.max(0, Math.ceil((bb.i0 - CHUNK) / CHUNK)); cx <= Math.floor((bb.i1 + 1) / CHUNK); cx++) dirty.add(`${cx},${cy},${cz}`); };
mark(b); if (crumbled) mark(crumbled.bounds); for (const r of det) mark(r.bounds);
let total = 0, worst = 0;
for (const k of dirty) { const [cx, cy, cz] = k.split(",").map(Number) as [number, number, number]; const t0 = performance.now(); meshChunk(f, cx, cy, cz); const ms = performance.now() - t0; total += ms; worst = Math.max(worst, ms); }
console.log(`chunków do przemeshowania: ${dirty.size}, razem ${total.toFixed(0)} ms, najdłuższy ${worst.toFixed(1)} ms (budżet klatki 4 ms)`);
let added = 0;
const t0 = performance.now();
for (const r of det) if (r.kind === "fragment") { sys.add(r.fragment); added++; }
console.log(`sys.add × ${added}: ${(performance.now() - t0).toFixed(1)} ms`);
const frames: number[] = [];
for (let i = 0; i < 120; i++) { const t1 = performance.now(); sys.update(1 / 60); frames.push(performance.now() - t1); }
frames.sort((a, c) => c - a);
console.log(`update ×120 klatek (po wybuchu): najgorsze ${frames.slice(0, 5).map((v) => v.toFixed(1)).join(", ")} ms, mediana ${frames[60]!.toFixed(2)} ms`);
