// Łańcuch następstw jak w grze (bez grafiki) na scenie „Ulica z domami”: detonacje głowicy w podanych punktach (z okruszków logu), krater,
// kruszenie, odrywanie, panele pod falą (płyta w częściach albo cały panel przy zerwanym połączeniu), przeciążenia z zawiasami, pęd od fali
// dla istniejących ciał, potem fizyka ciał. Ekstrema ciał zapisują zrzuty do odtworzenia (tools/replay.ts) w katalogu wyjściowym.
//   npx tsx tools/streetsim.ts [katalog-zrzutów] [x,y,z;x,y,z ...] [sekundy-między] [sekundy-po]
import { mkdirSync, writeFileSync } from "node:fs";
import * as THREE from "three";
import { airOverpressurePa, getWarhead, materialMap } from "../src/core";
import { setExtremeSink } from "../src/core/extremes";
import { fieldCompStrengthPa, fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { AirPanelJob, yieldLinePieces } from "../src/world/airload";
import { BlastJob, airRoute, blastTransmission } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded, detachPoints, setDetachProbe, type DetachResult } from "../src/world/detach";
import { detachReport } from "../src/render/replay";
import { ISO, materialIdFromIndex, type Bounds } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { buildStreet } from "../src/world/street";

const outDir = process.argv[2] ?? "streetsim-out";
const points = (process.argv[3] ?? "16.87,1.97,4.31;18.49,0.62,0.59").split(";").map((s) => s.split(",").map(Number) as [number, number, number]);
const gapS = Number(process.argv[4] ?? 5.1), afterS = Number(process.argv[5] ?? 15);
mkdirSync(outDir, { recursive: true });
const mats = materialMap();
const wh = getWarhead(process.env.WH ?? "pg7"); // WH=og7v | tbg7v: inna głowica
const f = buildStreet();
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
let simT = 0;
const ext = new Map<string, { n: number; worst: number; at: number; detail?: unknown }>();
setExtremeSink((e) => { const r = ext.get(e.name) ?? { n: 0, worst: 0, at: simT }; r.n++; if (Math.abs(e.value) > Math.abs(r.worst) || !Number.isFinite(e.value)) { r.worst = e.value; r.detail = e.detail; r.at = simT; } ext.set(e.name, r); });
let dumpN = 0;
// Raport oderwania bryły ≥ 1 t (próg: zmienna DETACH_KG; ten sam co w grze: `detachReport`, plik czyta `tools/detach-report.ts`).
let detachN = 0;
setDetachProbe((pf, idxs, bb, why) => {
  if (pf !== f || idxs.length < 2000) return;
  let kg = 0;
  for (const n of idxs) kg += (mats.get(materialIdFromIndex(pf.material[n]!) ?? "")?.densityKgM3 ?? 2000) * pf.cell ** 3;
  if (kg < Number(process.env.DETACH_KG ?? 1000)) return;
  const rep = detachReport(pf, idxs, bb, why, kg);
  if (!rep) return;
  const k = ++detachN;
  void rep.then((d) => { const file = `${outDir}/detach-${String(k).padStart(2, "0")}.json`; writeFileSync(file, JSON.stringify({ kind: "detach", stage: "streetsim", at: `sim ${simT.toFixed(2)} s`, summary: `${kg.toFixed(0)} kg: ${why}`, ...d })); console.log(`  [raport oderwania ${file}: ${kg.toFixed(0)} kg]`); });
});
sys.onReplay = (p) => { const k = ++dumpN; void p.then((d) => { const file = `${outDir}/replay-${String(k).padStart(2, "0")}.json`; writeFileSync(file, JSON.stringify({ kind: "replay", at: `sim ${simT.toFixed(2)} s`, ...d })); console.log(`  [zrzut ${file}: ${d.extreme.name} = ${(+d.extreme.value).toPrecision(4)}, ciało ${d.extreme.bodyId}]`); }); };

type Frag = Extract<DetachResult, { kind: "fragment" }>;
const hinge = (r: Frag): void => {
  const neck = r.neck!, mat = mats.get(materialIdFromIndex(neck.materialIdx));
  const joint = mat?.joint ?? { mode: "brittle" as const, omega: 50 };
  const holdMPa = mat?.holdMPa ?? 0.3, pv = neck.center;
  sys.addHinged(r.fragment, {
    neck, mode: joint.mode, omega: joint.omega, damping: (joint as { damping?: number }).damping,
    youngPa: (joint as { youngGPa?: number }).youngGPa ? (joint as { youngGPa: number }).youngGPa * 1e9 : undefined,
    holdPa: fieldStrengthPa(mat, neck.grain, neck.normal, neck.damage), compPa: fieldCompStrengthPa(mat, neck.grain, neck.normal, neck.damage),
    friction: mat?.friction, yieldPa: (joint.yieldMPa ?? holdMPa * 0.3) * 1e6, ultimatePa: joint.ultimateMPa ? joint.ultimateMPa * 1e6 : undefined, maxBend: joint.maxBendRad ?? 0.6,
    held: () => { let c = 0; for (let dk = -3; dk <= 3; dk++) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (f.sample(pv.x + di * CELL, pv.y + dj * CELL, pv.z + dk * CELL) >= ISO) c++; return c >= 3; },
  });
};
const spawn = (rs: DetachResult[], at: THREE.Vector3, E: number, label: string): void => {
  for (const r of rs) {
    if (r.kind !== "fragment") continue;
    if (r.neck) { hinge(r); console.log(`    ${label}: kawałek na zawiasie ${r.fragment.mass.toFixed(0)} kg (przekrój ${(r.neck.area * 1e4).toFixed(0)} cm², obciążenie ${(r.neck.ratio * 100).toFixed(0)}%)`); }
    else { sys.addFromBlast(r.fragment, at, E, (a, b) => blastTransmission(f, mats, a, b, E)); if (r.fragment.mass > 200) console.log(`    ${label}: swobodny ${r.fragment.mass.toFixed(0)} kg`); }
  }
};
const grow = (a: Bounds | null, b: Bounds): Bounds => (a ? { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), k0: Math.min(a.k0, b.k0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1), k1: Math.max(a.k1, b.k1) } : { ...b });
const crumble = (b: Bounds): Bounds => { const cr = crumbleThin(f, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; }); return cr ? grow(b, cr.bounds) : b; };
const overload = (around: Bounds, c: { x: number; y: number; z: number }, R: number): Bounds => {
  const hi = Math.round(c.x / CELL), hj = Math.round(c.y / CELL), hk = Math.round(c.z / CELL);
  return { i0: Math.max(around.i0, hi - R), j0: Math.max(around.j0, hj - R), k0: Math.max(around.k0, hk - R), i1: Math.min(around.i1, hi + R), j1: Math.min(around.j1, hj + R), k1: Math.min(around.k1, hk + R) };
};
const big = (label: string): void => {
  const info = sys.debugInfo().filter((b) => b.mass > 300);
  console.log(`${label}: ciał ${sys.count}; ponad 300 kg: ${info.map((b) => `#${b.id} ${b.mass.toFixed(0)} kg ${b.kind}${b.asleep ? " (śpi)" : ""} dół ${b.min.y.toFixed(2)} m`).join("; ") || "brak"}`);
};
// Co sekundę: ile ciał w ruchu i dlaczego nie śpią (`activeCensus`, ten sam bilans co raport `perf` w grze).
const run = (s: number): void => {
  for (let k = 0; k < Math.round(s * 60); k++) {
    sys.update(1 / 60); simT += 1 / 60;
    if (process.env.CENSUS && k % 60 === 59) { const st = sys.takePhysStats(); console.log(`  t=${simT.toFixed(0)} s: ${JSON.stringify(st)}`); }
  }
};

points.forEach(([x, y, z], idx) => {
  const E = wh.blastEnergyJ, Eair = E * (wh.airBlastFraction ?? 1), at = new THREE.Vector3(x, y, z);
  const t0 = performance.now();
  sys.blast(at, E, mats, (a, b) => blastTransmission(f, mats, a, b, E)); // pęd i zniszczenia istniejących ciał
  const job = new BlastJob(f, mats, x, y, z, E, undefined, undefined, wh.sourceRadiusM ?? 0);
  while (!job.done) job.step(Infinity);
  const res = job.result();
  console.log(`strzał ${idx + 1} w (${x}, ${y}, ${z}): usunięto ${res.destroyed} węzłów (${(performance.now() - t0).toFixed(0)} ms)`);
  if (res.bounds) {
    const around = crumble(res.removedBounds ?? res.bounds);
    spawn(detachFloating(f, around, mats), at, E, "odrywanie");
    spawn(detachOverloaded(f, overload(res.bounds, at, 24), mats), at, E, "przeciążenie");
  }
  const air = new AirPanelJob(f, mats, at, Eair, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, Eair), at, to, (len) => airOverpressurePa(Eair, len)));
  while (!air.done) air.step(Infinity);
  let union: Bounds | null = null;
  for (const h of air.hits.sort((a, b) => a.distance - b.distance).slice(0, 40)) {
    const all = h.nodes();
    if (!all) continue;
    const alive = all.filter((q) => f.density[q]! >= ISO);
    if (alive.length < 0.4 * all.length) continue;
    const pieces = h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis, mats) : [Array.from(alive)];
    console.log(`  panel ${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm, rozpiętość ${h.spanM.toFixed(2)} m, ${h.mode}, ${(h.pressurePa / 1000).toFixed(0)} kPa (próg ${(h.failPa / 1000).toFixed(0)} kPa): ${pieces.length} części (${pieces.map((p) => p.length).join(", ")} węzłów)`);
    for (const p of pieces) {
      const part = Int32Array.from(p).filter((q) => f.density[q]! >= ISO);
      if (part.length === 0) continue;
      const r = detachPoints(f, part, mats);
      if (r.kind === "fragment") { spawn([r], at, E, "panel"); union = grow(union, r.bounds); }
    }
  }
  if (union) {
    spawn(detachFloating(f, union, mats), at, E, "odrywanie po panelach");
    spawn(detachOverloaded(f, overload(union, at, 24), mats), at, E, "przeciążenie po panelach");
  }
  if (process.env.WHOLE) {
    // Okno przeciążeń na cały dom wokół punktu (gra: kolejka okien po wybuchu, audyt, odrywanie po panelach): czy powstaje bryła na zawiasie.
    const R = Number(process.env.WHOLE);
    spawn(detachOverloaded(f, overload({ i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 }, at, R), mats), at, E, `przeciążenie (okno ±${R})`);
  }
  big(`  po następstwach strzału ${idx + 1}`);
  run(idx < points.length - 1 ? gapS : afterS);
  big(`  ${idx < points.length - 1 ? gapS : afterS} s później`);
});
await new Promise((r) => setTimeout(r, 200));
console.log(ext.size === 0 ? "ekstrema: brak" : "ekstrema:\n" + [...ext].map(([k, v]) => `  ${k}: ${v.n}× (najgorsze ${typeof v.worst === "number" ? +v.worst.toPrecision(4) : v.worst} przy t=${v.at.toFixed(2)} s) ${JSON.stringify(v.detail).slice(0, 200)}`).join("\n"));
