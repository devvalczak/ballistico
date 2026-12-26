// Łańcuch następstw jak w grze (bez grafiki) na scenie „Ulica z domami”: detonacje głowicy w podanych punktach (z okruszków logu), krater,
// kruszenie, odrywanie, panele pod falą (płyta w częściach albo cały panel przy zerwanym połączeniu), przeciążenia z zawiasami, pęd od fali
// dla istniejących ciał, potem fizyka ciał. Ekstrema ciał zapisują zrzuty do odtworzenia (tools/replay.ts) w katalogu wyjściowym.
//   npx tsx tools/streetsim.ts [katalog-zrzutów] [x,y,z;x,y,z ...] [sekundy-między] [sekundy-po]   (SCENE=dungeon: lochy, SCENE=range: poligon)
//   Punkt „x,y,z@t” detonuje w chwili t s od startu (jak czas okruszka w logu gry); bez @t co [sekundy-między]. VIEWER=x,y,z: pozycja gracza
//   (limit 300 ciał rozsypuje najpierw dalekie uśpione kawałki, dalekie ciała liczą solver taniej).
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
import { ISO, materialIdFromIndex, type Bounds, ISO_D } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { buildStreet } from "../src/world/street";
import { buildMapField } from "../src/world/maps";
import { newMapFile } from "../src/world/mapedit";
import { buildRangeLab } from "../src/world/scene";

const outDir = process.argv[2] ?? "streetsim-out";
const points = (process.argv[3] ?? "16.87,1.97,4.31;18.49,0.62,0.59").split(";").map((s) => {
  const [xyz, at] = s.split("@");
  return [...(xyz!.split(",").map(Number) as [number, number, number]), at === undefined ? NaN : Number(at)] as [number, number, number, number];
});
const gapS = Number(process.argv[4] ?? 5.1), afterS = Number(process.argv[5] ?? 15);
mkdirSync(outDir, { recursive: true });
const mats = materialMap();
const wh = getWarhead(process.env.WH ?? "pg7"); // WH=og7v | tbg7v: inna głowica
const f = process.env.SCENE === "dungeon" || process.env.SCENE === "town" ? buildMapField({ ...newMapFile("mapa", process.env.SCENE), gen: { seed: Number(process.env.SEED ?? 1), sector: Number(process.env.SECTOR ?? 0) } }) : process.env.SCENE === "range" ? buildRangeLab() : buildStreet(); // SCENE=dungeon: lochy z ziarna SEED i sektora SECTOR (w logach gry: okruszek „sektor …”, migawka `gen`), range: poligon
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
if (process.env.VIEWER) { const [vx, vy, vz] = process.env.VIEWER.split(",").map(Number); sys.viewer = { x: vx!, y: vy!, z: vz! }; }
if (process.env.CHEAPFAR) (sys as any).forceCheapFar = process.env.CHEAPFAR === "1"; // CHEAPFAR=0/1: wymuszenie połowy iteracji dla dalekich ciał
if (process.env.STEP_HZ) sys.stepHz = Number(process.env.STEP_HZ); // STEP_HZ=240: porównanie z dawną częstotliwością kroku
if (process.env.SUBSTEPS) sys.substeps = Number(process.env.SUBSTEPS); // SUBSTEPS=2: podkroki solvera (styki raz na krok)
// TRACE=id,t0,t1: co krok fizyki stan ciała id w oknie czasu [t0, t1] s: v, ω, przesunięcie, styki (teren/ciała, głębokość, impuls, normalne).
if (process.env.TRACE) {
  const [tid, ta, tb] = process.env.TRACE.split(",").map(Number);
  let last: any = null;
  sys.onStepEnd = () => {
    const S = sys as any;
    if (simT < ta! || simT > tb!) return; // czas symulacji narzędzia (zegar ciał startuje z pierwszym ciałem)
    const b = S.bodies.find((x: any) => x.id === tid);
    if (!b) return;
    const cs: string[] = [];
    for (let c = b.cStart ?? 0; c < (b.cStart ?? 0) + (b.cCount ?? 0); c++) {
      const ct = S.contacts[c];
      const vp = b.w.clone().cross(ct.rA).add(b.v);
      cs.push(`${ct.other ? "#" + ct.other.id : "T"} d${(ct.depth * 1000).toFixed(1)} n(${ct.n.x.toFixed(2)},${ct.n.y.toFixed(2)},${ct.n.z.toFixed(2)}) r(${ct.rA.x.toFixed(3)},${ct.rA.y.toFixed(3)},${ct.rA.z.toFixed(3)}) vp(${(vp.x*100).toFixed(1)},${(vp.y*100).toFixed(1)},${(vp.z*100).toFixed(1)}) jt(${ct.accT1.toFixed(4)},${ct.accT2.toFixed(4)}) b${ct.bias.toFixed(3)} μ${ct.mu} j${ct.accSum.toFixed(3)}${ct.fixA ? " fA" : ""}${ct.fixB ? " fB" : ""}${ct.pbias > 0 ? " pb" + ct.pbias.toFixed(3) : ""}`);
    }
    const dp = last ? Math.hypot(b.pos.x - last.x, b.pos.y - last.y, b.pos.z - last.z) * 1000 : 0;
    last = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
    console.log(`  [ślad t=${S.clock.toFixed(4)}] #${tid} ${b.frag.mass.toFixed(1)} kg v ${(b.v.length() * 100).toFixed(2)} cm/s (${(b.v.x*100).toFixed(1)},${(b.v.y*100).toFixed(1)},${(b.v.z*100).toFixed(1)}) ω ${b.w.length().toFixed(3)} (${b.w.x.toFixed(2)},${b.w.y.toFixed(2)},${b.w.z.toFixed(2)}) pos(${b.pos.x.toFixed(4)},${b.pos.y.toFixed(4)},${b.pos.z.toFixed(4)}) Δ ${dp.toFixed(3)} mm calm ${b.calm.toFixed(3)} śpi ${b.asleep} budzi [${b.wokeBy ?? ""}] | ${cs.length} styków: ${cs.slice(0, process.env.TRACEALL ? 999 : 8).join("; ")}`);
  };
}
// IMPACTS=1: każdy udar (resolveImpact + analiza przekrojów): masa ciała i partnera, prędkość zbliżania, energia, czas, wynik (ratio, skutek).
if (process.env.IMPACTS) {
  const P = FragmentSystem.prototype as any;
  const res0 = P.resolveImpact, app0 = P.applyImpactSections;
  const T: Record<string, number> = ((globalThis as any).__impT = {});
  for (const name of ["crush", "crushTerrain", "impactBody", "split", "remesh", "stepImpactJobsInner", "applyImpactSections", "breakPieces", "bendPieces", "materialAtWorld", "bodyContactCap", "terrainContactCap"]) {
    const f0 = P[name];
    if (!f0) continue;
    P[name] = function (...a: any[]) { const t0 = performance.now(); try { return f0.apply(this, a); } finally { T[name] = (T[name] ?? 0) + performance.now() - t0; } };
  }
  process.on("exit", () => console.log("  [udar-czasy ms] " + JSON.stringify(Object.fromEntries(Object.entries(T).map(([k, v]) => [k, Math.round(v)])))));
  P.resolveImpact = function (ev: any) {
    const t0 = performance.now();
    const A = this.bodies.find((x: any) => x.id === ev.id), B = ev.otherId !== null ? this.bodies.find((x: any) => x.id === ev.otherId) : null;
    res0.call(this, ev);
    console.log(`  [udar] #${ev.id} ${A ? A.frag.mass.toFixed(1) : "?"} kg (${A ? A.frag.field.nx * A.frag.field.ny * A.frag.field.nz : 0} węzłów) o ${B ? `#${B.id} ${B.frag.mass.toFixed(1)} kg` : "teren"} v ${ev.closing.toFixed(2)} m/s pkt ${ev.points.length} ${(performance.now() - t0).toFixed(1)} ms`);
  };
  const app1 = P.applyImpactSections;
  P.applyImpactSections = function (X: any, other: any, ev: any, n: any, energy: number, mid: any, secs: any[]) {
    const mx = secs.reduce((m: number, q: any) => Math.max(m, q.neck.ratio), 0);
    console.log(`  [udar-wynik] #${X.id} ${X.frag.mass.toFixed(1)} kg E ${energy.toFixed(0)} J przekroje ${secs.length} max ratio ${mx.toFixed(3)}`);
    return app1.call(this, X, other, ev, n, energy, mid, secs);
  };
}
sys.materials = mats;
let simT = 0;
const ext = new Map<string, { n: number; worst: number; at: number; detail?: unknown; ids: Set<number> }>();
setExtremeSink((e) => { const r = ext.get(e.name) ?? { n: 0, worst: 0, at: simT, ids: new Set<number>() }; r.n++; const id = (e.detail as { id?: number } | undefined)?.id; if (typeof id === "number") r.ids.add(id); if (Math.abs(e.value) > Math.abs(r.worst) || !Number.isFinite(e.value)) { r.worst = e.value; r.detail = e.detail; r.at = simT; } ext.set(e.name, r); });
let dumpN = 0;
// Raport oderwania bryły ≥ 1 t (próg: zmienna DETACH_KG; ten sam co w grze: `detachReport`, plik czyta `tools/detach-report.ts`).
let detachN = 0;
setDetachProbe((pf, idxs, bb, why) => {
  if (process.env.PAIR && pf === f) {
    // Czy bryła wycinana właśnie z pola zawiera węzły, w których leżą próbki ciała a (PAIR=a,b): ten sam materiał w dwóch ciałach?
    const a = Number(process.env.PAIR.split(",")[0]);
    const A = (sys as unknown as { bodies: any[] }).bodies.find((x) => x.id === a);
    if (A) {
      const set = new Set<number>(idxs);
      let hit = 0, solid = 0;
      for (const w of A.world) {
        const i = Math.round((w.x + A.pos.x) / f.cell), j = Math.round((w.y + A.pos.y) / f.cell), k = Math.round((w.z + A.pos.z) / f.cell);
        if (!f.inRange(i, j, k)) continue;
        const n = f.idx(i, j, k);
        if (set.has(n)) hit++;
        if (f.dens[n]! >= ISO_D) solid++;
      }
      if (hit > 0 || solid > 0) console.log(`  [sonda t=${simT.toFixed(3)}] wycinane ${idxs.length} węzłów (${why}): próbki #${a} na węzłach bryły ${hit}, na materiale pola ${solid} z ${A.world.length}`);
    }
  }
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
// CREEP=1: co sekundę ciała swobodne, które nie śpią mimo wolnego ruchu (pełzanie): przesunięcie przez ostatnią sekundę, prędkość,
// styki ostatniego kroku (teren / ciała, głębokość, nacisk), podparcie. Do szukania przyczyny pełzania sterty.
const creepPrev = new Map<number, { x: number; y: number; z: number }>();
const creepWatch = (k: number): void => {
  if (k % 60 !== 59) return;
  const S = sys as unknown as { bodies: any[]; contacts: any[]; nContacts: number };
  const byBody = new Map<number, { nT: number; nB: number; maxD: number; jN: number; up: number; others: Set<number> }>();
  for (let c = 0; c < S.nContacts; c++) {
    const ct = S.contacts[c]; const id = ct.body.id;
    const e = byBody.get(id) ?? { nT: 0, nB: 0, maxD: 0, jN: 0, up: 0, others: new Set<number>() };
    if (ct.other) { e.nB++; e.others.add(ct.other.id); } else e.nT++;
    e.maxD = Math.max(e.maxD, ct.depth); e.jN += ct.accN ?? 0; if (ct.n.y > 0.5) e.up++;
    byBody.set(id, e);
  }
  const rows: string[] = [];
  for (const b of S.bodies) {
    const prev = creepPrev.get(b.id); creepPrev.set(b.id, { x: b.pos.x, y: b.pos.y, z: b.pos.z });
    if (b.asleep || b.joint || b.tether || b.persistent || !prev) continue;
    const v = b.v.length();
    if (v > 0.1) continue;
    const dx = b.pos.x - prev.x, dy = b.pos.y - prev.y, dz = b.pos.z - prev.z;
    const e = byBody.get(b.id);
    rows.push(`#${b.id} ${b.frag.mass.toFixed(1)} kg r ${b.radius.toFixed(2)}: 1 s Δ (${(dx * 100).toFixed(1)}, ${(dy * 100).toFixed(1)}, ${(dz * 100).toFixed(1)}) cm, v ${(v * 100).toFixed(1)} cm/s ω ${b.w.length().toFixed(2)}, styki teren ${e?.nT ?? 0} ciała ${e?.nB ?? 0} [${[...(e?.others ?? [])].join(",")}] w górę ${e?.up ?? 0}, głęb. ${((e?.maxD ?? 0) * 1000).toFixed(1)} mm, ` +
      `podparte ${b.supported}, calm ${b.calm.toFixed(2)} s, restsOn ${(b.restsOn ?? []).map((o: any) => o.id).join(",")}, budzi [${b.wokeBy ?? ""}]`);
  }
  if (rows.length) console.log(`  [pełzanie t=${simT.toFixed(0)} s] ${rows.length} ciał:\n    ` + rows.slice(0, Number(process.env.CREEP)).join("\n    "));
};
// PAIR=a,b: co krok gry (1/60 s) styki między ciałami a i b (liczba, największa głębokość, normalne), ich prędkości i masy; do śledzenia wnikania.
const pairWatch = (): void => {
  const [a, b] = process.env.PAIR!.split(",").map(Number);
  const S = sys as unknown as { bodies: any[]; contacts: any[]; nContacts: number };
  const A = S.bodies.find((x) => x.id === a), B = b === -1 ? null : S.bodies.find((x) => x.id === b);
  if (!A) return;
  if (b === -1) {
    // Styki ciała a z terenem (polem świata): liczba, największa głębokość, normalne.
    let n = 0, maxD = 0; const ns: string[] = [];
    for (let c = 0; c < S.nContacts; c++) { const ct = S.contacts[c]; if (ct.body.id !== a || ct.other) continue; n++; if (ct.depth > maxD) { maxD = ct.depth; ns[0] = `n(${ct.n.x.toFixed(2)},${ct.n.y.toFixed(2)},${ct.n.z.toFixed(2)}) p(${ct.p.x.toFixed(2)},${ct.p.y.toFixed(2)},${ct.p.z.toFixed(2)})`; } }
    // Próbki ciała w materiale terenu (gęstość ≥ ISO) i ich podział na rzadkie (pierwsze 512) i gęste.
    let inC = 0, inD = 0;
    for (let q = 0; q < A.world.length; q++) { const w = A.world[q]; if (f.sample(w.x + A.pos.x, w.y + A.pos.y, w.z + A.pos.z) >= ISO) { if (q < 512) inC++; else inD++; } }
    console.log(`  [teren t=${simT.toFixed(3)}] #${a} ${A.asleep ? "śpi" : ""} styki ${n} maks ${(maxD * 1000).toFixed(1)} mm ${ns[0] ?? ""} p(${A.pos.x.toFixed(3)},${A.pos.y.toFixed(3)},${A.pos.z.toFixed(3)}) v ${(A.v.length() * 100).toFixed(1)} cm/s | próbek ${A.world.length}, w terenie rzadkich ${inC} gęstych ${inD}`);
    return;
  }
  if (!B) {
    // Drugiego ciała jeszcze nie ma: ile próbek ciała a leży w materiale świata (pole ≥ ISO) – czy jego bryła nadal jest w polu.
    let inside = 0;
    for (const w of A.world) if (f.sample(w.x + A.pos.x, w.y + A.pos.y, w.z + A.pos.z) >= ISO) inside++;
    if (inside > 0) console.log(`  [w polu t=${simT.toFixed(3)}] #${a}: ${inside}/${A.world.length} próbek w materiale świata`);
    return;
  }
  {
    // Ile próbek ciała a leży w materiale ciała b (pole b w jego układzie, gęstość ≥ ISO / ≥ 0,9): wnikanie niezależne od styków solvera.
    const inv = B.q.clone().invert(); let inIso = 0, inDeep = 0;
    for (const w of A.world) {
      const lp = w.clone().add(A.pos).sub(B.pos).applyQuaternion(inv);
      const d = B.frag.field.sample(lp.x + B.frag.comLocal.x, lp.y + B.frag.comLocal.y, lp.z + B.frag.comLocal.z);
      if (d >= ISO) inIso++; if (d >= 0.9) inDeep++;
    }
    if (process.env.PAIR_IN) console.log(`  [w ciele t=${simT.toFixed(3)}] próbki #${a} w materiale #${b}: ${inIso} (głęboko ${inDeep}) z ${A.world.length}; #${b} ${B.frag.mass.toFixed(0)} kg`);
  }
  let n = 0, maxD = 0, ny = 0, sat = 0; const ns: string[] = [];
  for (let c = 0; c < S.nContacts; c++) {
    const ct = S.contacts[c];
    if (!ct.other || !((ct.body.id === a && ct.other.id === b) || (ct.body.id === b && ct.other.id === a))) continue;
    n++; maxD = Math.max(maxD, ct.depth); ny += ct.n.y; if (ct.depth > 0.02) sat++;
    if (ns.length < 3) ns.push(`${ct.body.id}:(${ct.n.x.toFixed(2)},${ct.n.y.toFixed(2)},${ct.n.z.toFixed(2)}) d${(ct.depth * 1000).toFixed(0)} pb${(ct.pbias ?? 0).toFixed(2)} fA${ct.fixA ? 1 : 0}fB${ct.fixB ? 1 : 0}`);
  }
  const fmt = (x: any) => `#${x.id} ${x.frag.mass.toFixed(0)} kg ${x.asleep ? "śpi" : ""} p(${x.pos.x.toFixed(3)},${x.pos.y.toFixed(3)},${x.pos.z.toFixed(3)}) v(${x.v.x.toFixed(2)},${x.v.y.toFixed(2)},${x.v.z.toFixed(2)})`;
  if (process.env.PAIR_DUMP && n > 0 && !(globalThis as any).__pairDumped) {
    (globalThis as any).__pairDumped = true;
    for (let c = 0; c < S.nContacts; c++) {
      const ct = S.contacts[c];
      if (!ct.other || !((ct.body.id === a && ct.other.id === b) || (ct.body.id === b && ct.other.id === a)) || ct.depth < 0.01) continue;
      console.log(`    głęboki styk: próbka #${ct.body.id} p(${ct.p.x.toFixed(3)},${ct.p.y.toFixed(3)},${ct.p.z.toFixed(3)}) n(${ct.n.x.toFixed(2)},${ct.n.y.toFixed(2)},${ct.n.z.toFixed(2)}) ${(ct.depth * 1000).toFixed(1)} mm, pole świata ${f.sample(ct.p.x, ct.p.y, ct.p.z).toFixed(2)}`);
    }
    const box = (x: any) => { const lo: number[] = [1e9, 1e9, 1e9], hi: number[] = [-1e9, -1e9, -1e9]; for (const w of x.world) { lo[0] = Math.min(lo[0]!, w.x + x.pos.x); lo[1] = Math.min(lo[1]!, w.y + x.pos.y); lo[2] = Math.min(lo[2]!, w.z + x.pos.z); hi[0] = Math.max(hi[0]!, w.x + x.pos.x); hi[1] = Math.max(hi[1]!, w.y + x.pos.y); hi[2] = Math.max(hi[2]!, w.z + x.pos.z); } return lo.map((v, i) => `${v.toFixed(2)}..${hi[i]!.toFixed(2)}`).join(" "); };
    console.log(`    obwiednie: #${a} ${box(A)} | #${b} ${box(B)}`);
  }
  console.log(`  [para t=${simT.toFixed(3)}] styki ${n} (głębokie ${sat}) maks ${(maxD * 1000).toFixed(1)} mm śr. ny ${(n ? ny / n : 0).toFixed(2)} | ${fmt(A)} | ${fmt(B)} | ${ns.join(" ")}`);
};
// SINK=id: co 0,5 s styki ciała id z sąsiadami z obu stron pary (próbki id w sąsiedzie i próbki sąsiada w id): masa, prędkość sąsiada, liczba
// styków, największa głębokość, impuls normalny w górę (na id), sprzężenie jednostronne; do szukania, dlaczego ciężkie ciało osiada na gruzie.
let sinkK = 0;
const sinkWatch = (): void => {
  if (++sinkK % 30 !== 0) return;
  const id = Number(process.env.SINK);
  const S = sys as unknown as { bodies: any[]; contacts: any[]; nContacts: number };
  const B = S.bodies.find((x) => x.id === id);
  if (!B) return;
  const per = new Map<number, { m: number; v: number; n: number; d: number; up: number; fix: number; own: number }>();
  let terr = 0, terrUp = 0;
  for (let c = 0; c < S.nContacts; c++) {
    const ct = S.contacts[c];
    const mine = ct.body.id === id, theirs = ct.other?.id === id;
    if (!mine && !theirs) continue;
    if (mine && !ct.other) { terr++; terrUp += ct.accSum * ct.n.y; continue; }
    const o = mine ? ct.other : ct.body;
    const e = per.get(o.id) ?? { m: o.frag.mass, v: o.v.length(), n: 0, d: 0, up: 0, fix: 0, own: 0 };
    e.n++; e.d = Math.max(e.d, ct.depth); e.up += (mine ? 1 : -1) * ct.accSum * ct.n.y; if (ct.fixA || ct.fixB) e.fix++; if (mine) e.own++;
    per.set(o.id, e);
  }
  const w = B.frag.mass * 9.81 / sys.stepHz;
  console.log(`  [osiada t=${simT.toFixed(2)}] #${id} ${B.frag.mass.toFixed(0)} kg y ${B.pos.y.toFixed(3)} v ${(B.v.length() * 100).toFixed(1)} cm/s ${B.asleep ? "śpi" : ""} | ciężar/krok ${w.toFixed(2)} N·s, teren ${terr} styków (w górę ${terrUp.toFixed(2)}) | ` +
    [...per].sort((a, b) => b[1].up - a[1].up).map(([k, e]) => `#${k} ${e.m.toFixed(1)} kg v${(e.v * 100).toFixed(1)} n${e.n}(${e.own} moich) d${(e.d * 1000).toFixed(1)} up${e.up.toFixed(2)}${e.fix ? " fix" + e.fix : ""}`).join("; "));
};
// BIRTHS=1: nowe ciała w tym kroku gry: id, masa, pozycja i ostatni wpis dziennika zmian (`mark`: np. „część z podziału ciała N”).
const seen = new Set<number>();
const births = (): void => {
  const S = sys as unknown as { bodies: any[] };
  for (const b of S.bodies) {
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    const par = /podziału ciała (\d+)/.exec(b.lastWrite ?? "");
    const P = par ? S.bodies.find((x) => x.id === Number(par[1])) : null;
    const parTxt = par ? (P ? ` | rodzic #${P.id} teraz ${P.frag.mass.toFixed(1)} kg, punktów pola ${P.frag.points}` : ` | rodzica #${par[1]} już nie ma`) : "";
    console.log(`  [nowe t=${simT.toFixed(3)}] #${b.id} pkt ${b.frag.points}${parTxt}`);
    console.log(`  [nowe t=${simT.toFixed(3)}] #${b.id} ${b.frag.mass.toFixed(1)} kg p(${b.pos.x.toFixed(2)},${b.pos.y.toFixed(2)},${b.pos.z.toFixed(2)}) r ${b.radius.toFixed(2)} ${b.lastWrite ?? ""}`);
  }
};
// Co sekundę: ile ciał w ruchu i dlaczego nie śpią (`activeCensus`, ten sam bilans co raport `perf` w grze).
const run = (s: number): void => {
  for (let k = 0; k < Math.round(s * 60); k++) {
    sys.update(1 / 60); simT += 1 / 60;
    if (process.env.CENSUS && k % 60 === 59) { const st = sys.takePhysStats(); console.log(`  t=${simT.toFixed(0)} s: ${JSON.stringify(st)}`); }
    if (process.env.CREEP) creepWatch(k);
    if (process.env.PAIR) pairWatch();
    if (process.env.SINK) sinkWatch();
    if (process.env.BIRTHS) births();
    if (process.env.POSDUMP && k % 6 === 5) {
      // Położenia ciał co 0,1 s do porównania dwóch wersji kodu (równoważność optymalizacji).
      const S = sys as unknown as { bodies: any[] };
      console.log(`  [poz t=${simT.toFixed(2)}] ` + S.bodies.map((x) => `${x.id}:${x.pos.x.toFixed(9)},${x.pos.y.toFixed(9)},${x.pos.z.toFixed(9)}`).join(" "));
    }
  }
};

if (Number.isFinite(points[0]![3])) run(points[0]![3]!);
// JITTER=k: każdy punkt detonacji przesunięty o k cm w stałym wzorze (zespół przebiegów do porównań: sterta gruzu jest chaotyczna).
const jit = Number(process.env.JITTER ?? 0) * 0.01;
points.forEach(([x0, y0, z0], idx) => {
  const x = x0 + jit * Math.cos(idx * 2.4), y = y0, z = z0 + jit * Math.sin(idx * 2.4);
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
    const alive = all.filter((q) => f.dens[q]! >= ISO_D);
    if (alive.length < 0.4 * all.length) continue;
    const pieces = h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis, mats) : [Array.from(alive)];
    console.log(`  panel ${h.materialId} ${(h.thicknessM * 100).toFixed(0)} cm, rozpiętość ${h.spanM.toFixed(2)} m, ${h.mode}, ${(h.pressurePa / 1000).toFixed(0)} kPa (próg ${(h.failPa / 1000).toFixed(0)} kPa): ${pieces.length} części (${pieces.map((p) => p.length).join(", ")} węzłów)`);
    for (const p of pieces) {
      const part = Int32Array.from(p).filter((q) => f.dens[q]! >= ISO_D);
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
  const nextAt = points[idx + 1]?.[3];
  const wait = idx < points.length - 1 ? (Number.isFinite(nextAt) ? Math.max(0, nextAt! - simT) : gapS) : afterS;
  run(wait);
  big(`  ${wait.toFixed(1)} s później`);
});
if (process.env.SPARSE) {
  // Ciała lekkie o dużym promieniu: ile spójnych części (6-sąsiedztwo, gęstość ≥ ISO) ma ich pole i ile węzłów w największej.
  for (const b of (sys as unknown as { bodies: any[] }).bodies) {
    if (b.radius < 1 || b.frag.mass > 50) continue;
    const fl = b.frag.field, seen = new Uint8Array(fl.nx * fl.ny * fl.nz); const sizes: number[] = [];
    for (let n = 0; n < seen.length; n++) {
      if (seen[n] || fl.dens[n]! < ISO_D) continue;
      let cnt = 0; const st = [n]; seen[n] = 1;
      while (st.length) { const q = st.pop()!; cnt++; const k = Math.floor(q / (fl.nx * fl.ny)), j = Math.floor((q % (fl.nx * fl.ny)) / fl.nx), i = q % fl.nx;
        for (const [di, dj, dk] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const) { const a = i + di, bb = j + dj, c = k + dk; if (a < 0 || bb < 0 || c < 0 || a >= fl.nx || bb >= fl.ny || c >= fl.nz) continue; const m = fl.idx(a, bb, c); if (!seen[m] && fl.dens[m]! >= ISO_D) { seen[m] = 1; st.push(m); } } }
      sizes.push(cnt);
    }
    sizes.sort((x, y) => y - x);
    console.log(`  [rzadkie] #${b.id} ${b.frag.mass.toFixed(1)} kg r ${b.radius.toFixed(2)} pole ${fl.nx}×${fl.ny}×${fl.nz}: części ${sizes.length}, węzły ${sizes.slice(0, 8).join(", ")}${sizes.length > 8 ? " …" : ""}; ${b.lastWrite ?? ""}`);
  }
}
await new Promise((r) => setTimeout(r, 200));
if ((globalThis as any).__gb) console.log("gatherBodies [ms]", JSON.stringify((globalThis as any).__gb, (k, v) => (typeof v === "number" ? Math.round(v) : v)));
console.log(ext.size === 0 ? "ekstrema: brak" : "ekstrema:\n" + [...ext].map(([k, v]) => `  ${k}: ${v.n}×${v.ids.size ? ` (${v.ids.size} ciał)` : ""} (najgorsze ${typeof v.worst === "number" ? +v.worst.toPrecision(4) : v.worst} przy t=${v.at.toFixed(2)} s) ${JSON.stringify(v.detail).slice(0, 200)}`).join("\n"));
