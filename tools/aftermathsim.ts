// Pełny łańcuch następstw wybuchu jak w grze (kruszenie, odrywanie, przeciążenia z zawiasami, fizyka ciał) na ścianie EU,
// potem 10 s symulacji ciał: ile kawałków zostaje w powietrzu (nie leży, nie spada) i dlaczego.
import * as THREE from "three";
import { setExtremeSink } from "../src/core/extremes";
import { AMMO, createBullet, createRng, getWarhead, jetAmmo, materialMap, simulateShot } from "../src/core";
import { fieldCompStrengthPa, fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { BlastJob, blastTransmission } from "../src/world/blast";
import { crumbleThin, detachFloating, detachOverloaded, hangingComponents } from "../src/world/detach";
import { ISO, materialIdFromIndex } from "../src/world/field";
import { applyImpact } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const extremes = new Map<string, { n: number; worst: number; detail?: unknown }>();
setExtremeSink((e) => { const r = extremes.get(e.name) ?? { n: 0, worst: 0 }; r.n++; if (Math.abs(e.value) > Math.abs(r.worst) || !Number.isFinite(e.value)) { r.worst = e.value; r.detail = e.detail; } extremes.set(e.name, r); });
const wh = getWarhead("pg7");
const f = buildRangeLab();
const euX = 0.6 + 5 * 2.5;
const shots = (process.argv[2] ?? "1.0,1.3;1.0,1.3;0.6,1.0").split(";").map((s) => s.split(",").map(Number) as [number, number]);
const baked: number[] = [];
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => baked.push(1));
sys.materials = mats;
let dissolved = 0;
sys.onDissolve = () => { dissolved++; };

type Res = ReturnType<typeof detachFloating>[number];
const hinge = (r: Extract<Res, { kind: "fragment" }>): void => {
  const neck = r.neck!;
  const mat = mats.get(materialIdFromIndex(neck.materialIdx));
  const joint = mat?.joint ?? { mode: "brittle" as const, omega: 50 };
  const holdMPa = mat?.holdMPa ?? 0.3;
  const pv = neck.center;
  sys.addHinged(r.fragment, {
    neck, mode: joint.mode, omega: joint.omega, damping: (joint as { damping?: number }).damping,
    youngPa: (joint as { youngGPa?: number }).youngGPa ? ((joint as { youngGPa?: number }).youngGPa as number) * 1e9 : undefined,
    holdPa: fieldStrengthPa(mat, neck.grain, neck.normal, neck.damage), compPa: fieldCompStrengthPa(mat, neck.grain, neck.normal, neck.damage),
    friction: mat?.friction, yieldPa: (joint.yieldMPa ?? holdMPa * 0.3) * 1e6, maxBend: joint.maxBendRad ?? 0.6,
    held: () => { let c = 0; for (let dk = -3; dk <= 3; dk++) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (f.sample(pv.x + di * CELL, pv.y + dj * CELL, pv.z + dk * CELL) >= ISO) c++; return c >= 3; },
  });
};
let blastAt: THREE.Vector3 | null = null;
const spawn = (rs: Res[]): { frag: number; hinged: number; dust: number } => {
  const n = { frag: 0, hinged: 0, dust: 0 };
  for (const r of rs) {
    if (r.kind === "fragment" && r.neck) { hinge(r); n.hinged++; }
    else if (r.kind === "fragment") {
      if (blastAt) sys.addFromBlast(r.fragment, blastAt, wh.blastEnergyJ, (a, b) => blastTransmission(f, mats, a, b, wh.blastEnergyJ)); else sys.add(r.fragment, new THREE.Vector3());
      const bd = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; frag: { mass: number } }> }).bodies.at(-1)!;
      if (blastAt) console.log(`    ciało ${bd.frag.mass.toFixed(0)} kg, v = ${bd.v.length().toFixed(2)} m/s`);
      n.frag++;
    }
    else n.dust++;
  }
  return n;
};
const slices = (b: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }, fn: (sb: typeof b) => void): void => {
  const dims = [b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, b.k1 - b.k0 + 1];
  const axis = dims[0]! >= dims[1]! && dims[0]! >= dims[2]! ? 0 : dims[1]! >= dims[2]! ? 1 : 2;
  const n = Math.max(1, Math.min(dims[axis]!, Math.ceil((dims[0]! * dims[1]! * dims[2]!) / 5000)));
  for (let s = 0; s < n; s++) {
    const lo = Math.floor((dims[axis]! * s) / n), hi = Math.floor((dims[axis]! * (s + 1)) / n) - 1;
    const sb = { ...b };
    if (axis === 0) { sb.i0 = b.i0 + lo; sb.i1 = b.i0 + hi; } else if (axis === 1) { sb.j0 = b.j0 + lo; sb.j1 = b.j0 + hi; } else { sb.k0 = b.k0 + lo; sb.k1 = b.k0 + hi; }
    fn(sb);
  }
};

const timeBlast = (): void => {
  const info = sys.debugInfo();
  const ctr = new THREE.Vector3(euX + 1.0, 1.0, 3.5 - CELL);
  const shield = (a: THREE.Vector3, b: THREE.Vector3) => blastTransmission(f, mats, a, b, wh.blastEnergyJ);
  const t0 = performance.now();
  let tt = 0;
  for (const b of info) { const q0 = performance.now(); shield(ctr, new THREE.Vector3(b.min.x, b.min.y, b.min.z)); tt += performance.now() - q0; }
  const t1 = performance.now();
  sys.blast(ctr, wh.blastEnergyJ, mats, shield);
  console.log(`kolejny wybuch przy ${info.length} ciałach: sys.blast ${(performance.now() - t1).toFixed(0)} ms (z tego przesłanianie ${(tt).toFixed(0)} ms przy ${info.length} próbach)`);
  void t0;
};
const report = (label: string): void => {
  const info = sys.debugInfo();
  const ground = 0.4;
  const air = info.filter((b) => !b.asleep && b.kind === "free" && b.min.y > ground + 0.15);
  const hingedUp = info.filter((b) => b.kind === "hinged");
  const hingedAir = hingedUp.filter((b) => b.min.y > ground + 0.15);
  console.log(`${label}: ciał ${info.length} (swobodnych ${info.filter((b) => b.kind === "free").length}, na zawiasie ${hingedUp.length}, uśpionych ${info.filter((b) => b.asleep).length}); swobodne w powietrzu: ${air.length}; na zawiasie w powietrzu: ${hingedAir.length}; wtopionych ${baked.length}, rozsypanych ${dissolved}`);
  for (const b of hingedAir.slice(0, 8)) console.log(`   zawias #${b.id}: ${b.mass.toFixed(1)} kg, dół ${b.min.y.toFixed(2)} m, obciążenie ${(b.ratio * 100).toFixed(0)}%`);
};

const world = new FieldWorld(f);
// Zwykłe trafienie (pocisk i strumień kumulacyjny): applyImpact, potem od razu kruszenie i odrywanie jak w main.releaseFloating (bez etapów).
const hitNow = (b: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number }): { frag: number; hinged: number; dust: number } => {
  const cr = crumbleThin(f, b, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
  const around = cr ? { i0: Math.min(b.i0, cr.bounds.i0), j0: Math.min(b.j0, cr.bounds.j0), k0: Math.min(b.k0, cr.bounds.k0), i1: Math.max(b.i1, cr.bounds.i1), j1: Math.max(b.j1, cr.bounds.j1), k1: Math.max(b.k1, cr.bounds.k1) } : b;
  return spawn(detachFloating(f, around, mats));
};
const rpg = AMMO.find((a) => a.id === "rpg_he")!;
const jet = jetAmmo(wh)!;

shots.forEach(([dx, y], idx) => {
  // Pocisk RPG: pierwsze trafienie (bez głowicy: sama energia kinetyczna), potem strumień przez ten sam model penetracji.
  const tot = { frag: 0, hinged: 0, dust: 0 };
  let hits = 0;
  for (const [ammo, v] of [[rpg, rpg.muzzleVelocityMs], [jet, jet.muzzleVelocityMs]] as const) {
    const bl = createBullet(ammo, { x: euX + dx, y, z: 3.3 }, { x: 0, y: 0, z: 1 }, v);
    const tr = simulateShot(world, ammo, bl, { rng: createRng(7 + idx), materials: mats, maxTime: 0.05, maxEvents: 24 });
    for (const e of tr.events) {
      if (e.kind !== "impact") continue;
      const bnd = applyImpact(f, e, mats);
      if (bnd) { hits++; const n = hitNow(bnd); tot.frag += n.frag; tot.hinged += n.hinged; tot.dust += n.dust; }
    }
  }
  console.log(`  trafienia pocisku i strumienia: ${hits}; kawałki: ${tot.frag} swobodnych + ${tot.hinged} na zawiasie + ${tot.dust} pyłu`);
  const job = new BlastJob(f, mats, euX + dx, y, 3.5 - CELL, wh.blastEnergyJ);
  while (!job.done) job.step(Infinity);
  const res = job.result();
  const b = res.removedBounds;
  if (!b) return;
  let around = b;
  slices(b, (sb) => {
    const cr = crumbleThin(f, sb, 3, undefined, (mi) => { const fr = mats.get(materialIdFromIndex(mi))?.fracture; return fr === "crumble" || fr === "powder"; });
    if (cr) around = { i0: Math.min(around.i0, cr.bounds.i0), j0: Math.min(around.j0, cr.bounds.j0), k0: Math.min(around.k0, cr.bounds.k0), i1: Math.max(around.i1, cr.bounds.i1), j1: Math.max(around.j1, cr.bounds.j1), k1: Math.max(around.k1, cr.bounds.k1) };
  });
  blastAt = new THREE.Vector3(euX + dx, y, 3.5 - CELL);
  const n1 = { frag: 0, hinged: 0, dust: 0 };
  slices(around, (sb) => { const n = spawn(detachFloating(f, sb, mats)); n1.frag += n.frag; n1.hinged += n.hinged; n1.dust += n.dust; });
  // Przeciążenia: promień 24 komórek wokół trafienia, w obrębie granic uszkodzeń (jak queueOverload po wybuchu).
  const hi = Math.round((euX + dx) / CELL), hj = Math.round(y / CELL), hk = Math.round((3.5 - CELL) / CELL), R = 24;
  const all = res.bounds!;
  const win = { i0: Math.max(all.i0, hi - R), j0: Math.max(all.j0, hj - R), k0: Math.max(all.k0, hk - R), i1: Math.min(all.i1, hi + R), j1: Math.min(all.j1, hj + R), k1: Math.min(all.k1, hk + R) };
  const n2 = spawn(detachOverloaded(f, win, mats));
  console.log(`strzał ${idx + 1}: usunięto ${res.destroyed} węzłów; po odrywaniu ${n1.frag} swobodnych + ${n1.hinged} na zawiasie + ${n1.dust} pyłu; przeciążenia ${n2.frag} swobodnych + ${n2.hinged} na zawiasie + ${n2.dust} pyłu`);
  for (let k = 0; k < 60; k++) sys.update(1 / 60); // 1 s między strzałami
});
report("po ostatnim strzale +1 s");
timeBlast();
for (let k = 0; k < 9 * 60; k++) sys.update(1 / 60);
report("po 10 s");

{
  const box = { i0: Math.round((euX - 0.2) / CELL), j0: 0, k0: Math.round(3.0 / CELL), i1: Math.round((euX + 2.6) / CELL), j1: Math.round(3.5 / CELL), k1: Math.round(4.0 / CELL) };
  const h = hangingComponents(f, box, 0);
  console.log(`wiszące w polu (ściana EU): ${h.length} składowych, ${h.reduce((a, c) => a + c.points, 0)} węzłów; ≥40 węzłów: ${h.filter((c) => c.points >= 40).length}`);
}
console.log(extremes.size === 0 ? "ekstrema: brak" : "ekstrema:\n" + [...extremes].map(([k, v]) => `  ${k}: ${v.n}× (najgorsze ${v.worst}) ${JSON.stringify(v.detail)}`).join("\n"));
