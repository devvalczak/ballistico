// Osiadanie gruzu bez wybuchu: N kawałków (kostki, płytki, belki, bryły z betonu, cegły i drewna, losowo z ziarnem) zrzuconych w kupę na grunt.
// Drukuje co 0,5 s liczbę ciał w ruchu i chwilę, w której wszystkie śpią. W rzeczywistości gruz uspokaja się po 1–2 s od upadku; dłużej = pełzanie solvera.
// Użycie: npx tsx tools/settle.ts [N=80] [ziarno=1] [sekundy=12]   (STEP_HZ=240: inna częstotliwość kroku)
import * as THREE from "three";
import { materialMap } from "../src/core";
import { createRng } from "../src/core/rng";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

const N = Number(process.argv[2] ?? 80), seed = Number(process.argv[3] ?? 1), T = Number(process.argv[4] ?? 12);
const mats = materialMap();
const rng = createRng(seed);
const n = (m: number) => Math.max(1, Math.round(m / CELL));
const f = new DensityField(n(6), n(4), n(6), CELL);
f.fillBox(1, 1, 1, f.nx - 1, n(0.5), f.nz - 1, "soil");
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
sys.materials = mats;
if (process.env.STEP_HZ) sys.stepHz = Number(process.env.STEP_HZ);
const kinds = ["brick", "concrete", "wood"] as const;
for (let i = 0; i < N; i++) {
  const big = rng() < 0.15;
  const w = big ? 0.3 + rng() * 0.5 : 0.075 + rng() * 0.2, h = big ? 0.1 + rng() * 0.3 : 0.05 + rng() * 0.15, d = big ? 0.2 + rng() * 0.4 : 0.075 + rng() * 0.2;
  const mini = new DensityField(n(w) + 4, n(h) + 4, n(d) + 4, CELL);
  mini.fillBox(2, 2, 2, n(w) + 2, n(h) + 2, n(d) + 2, kinds[Math.floor(rng() * 3)]!);
  // Nieregularność: wycięty narożnik w co drugim kawałku (gruz nie jest prostopadłościanem).
  if (rng() < 0.5) {
    const cw = Math.max(1, Math.floor(n(w) / 2)), ch = Math.max(1, Math.floor(n(h) / 2)), cd = Math.max(1, Math.floor(n(d) / 2));
    for (let k = 2; k < 2 + cd; k++) for (let j = 2; j < 2 + ch; j++) for (let i = 2; i < 2 + cw; i++) { const q = mini.idx(i, j, k); mini.density[q] = 0; mini.material[q] = 0; }
  }
  const fr = fragmentFromField(mini, mats);
  const x = 3 + (rng() - 0.5) * 1.2, z = 3 + (rng() - 0.5) * 1.2, y = 0.7 + i * 0.06 + rng() * 0.3;
  fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: z - fr.comLocal.z };
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6.3, rng() * 6.3, rng() * 6.3));
  sys.add(fr, new THREE.Vector3((rng() - 0.5) * 0.5, 0, (rng() - 0.5) * 0.5));
  const B = (sys as unknown as { bodies: Array<{ q: THREE.Quaternion }> }).bodies;
  B[B.length - 1]!.q.copy(q);
}
type Bd = { asleep: boolean; v: THREE.Vector3; pos: THREE.Vector3 };
const bodies = () => (sys as unknown as { bodies: Bd[] }).bodies;
const whyCnt = new Map<string, number>();
let allAsleep = -1, lastActive = 0, ms = 0, bodySteps = 0;
const line: string[] = [];
// TRACE=id,t0,t1: stan ciała co krok (prędkość, obrót, styki, uśpienie) w oknie czasu.
const tr = process.env.TRACE?.split(",").map(Number);
if (tr) {
  let prevQ: THREE.Quaternion | null = null, prevP: THREE.Vector3 | null = null, simT = 0;
  (sys as unknown as { onStepEnd: () => void }).onStepEnd = () => {
    simT += 1 / sys.stepHz;
    const S = sys as unknown as { bodies: any[]; contacts: any[]; nContacts: number };
    const b = S.bodies.find((x) => x.id === tr[0]);
    if (!b || simT < tr[1]! || simT > tr[2]!) return;
    let nt = 0, nb = 0, sumN = 0; const cs: string[] = [];
    for (let c = 0; c < S.nContacts; c++) { const ct = S.contacts[c]; if (ct.body !== b && ct.other !== b) continue; if (ct.other) nb++; else nt++; sumN += ct.accN; if (ct.accN > 0.01 || ct.depth > 0.005) cs.push(`${ct.other ? "#" + (ct.body === b ? ct.other.id : ct.body.id) + (ct.body === b ? "" : "*") : "T"} d${(ct.depth * 1000).toFixed(1)} n(${ct.n.x.toFixed(2)},${ct.n.y.toFixed(2)},${ct.n.z.toFixed(2)}) j${ct.accN.toFixed(3)}${process.env.TFULL ? ` vn${((sys as any).relVel(ct.body, ct.oLive, ct).dot(ct.n) * 100).toFixed(2)}cm/s` : ""}${process.env.TFULL ? ` t(${ct.accT1.toFixed(3)},${ct.accT2.toFixed(3)}) μ${ct.mu.toFixed(2)} r(${(ct.body === b ? ct.rA : ct.rB).toArray().map((x: number) => (x * 100).toFixed(1)).join(",")})cm` : ""}${ct.fixA ? " fA" : ""}${ct.fixB ? " fB" : ""}`); }
    const dq = prevQ ? (b.q.angleTo(prevQ) * 57.3).toFixed(3) : "-", dp = prevP ? (b.pos.distanceTo(prevP) * 1000).toFixed(3) : "-";
    prevQ = b.q.clone(); prevP = b.pos.clone();
    console.log(`  [${simT.toFixed(4)}] #${b.id} ${b.asleep ? "ŚPI" : ""} v ${(b.v.length() * 100).toFixed(2)}${process.env.TFULL ? `(${b.v.toArray().map((x: number) => (x * 100).toFixed(2)).join(",")}) w(${b.w.toArray().map((x: number) => x.toFixed(3)).join(",")}) m${b.frag.mass.toFixed(1)} y${(b.pos.y * 100).toFixed(2)}` : ""} ω ${b.w.length().toFixed(3)} Δp ${dp} mm Δq ${dq}° [v·dt ${(b.v.length() / sys.stepHz * 1000).toFixed(3)} mm] calm ${b.calm.toFixed(3)} it ${(sys as any).lastIters} styki T${nt} B${nb} ΣjN ${sumN.toFixed(3)} | ${cs.slice(0, 8).join("; ")}`);
  };
}
for (let k = 0; k < T * 60; k++) {
  const t0 = performance.now();
  sys.update(1 / 60);
  ms += performance.now() - t0;
  const act = bodies().filter((b) => !b.asleep).length;
  if (process.env.WHY && (k + 1) / 60 > 3) {
    // Ciało-kroki po 3 s wg przyczyny bieżącego okresu czuwania (pierwsze słowa `wokeBy`, „nie spało” = od upadku bez snu).
    for (const b of (sys as unknown as { bodies: any[] }).bodies) {
      if (b.asleep) continue;
      const why = b.wokeBy ? String(b.wokeBy).split(" ").slice(0, b.wokeBy.startsWith("podpora") ? 3 : 1).join(" ").replace(/#\d+/, "#") : "nie spało";
      whyCnt.set(why, (whyCnt.get(why) ?? 0) + sys.stepHz / 60);
    }
  }
  bodySteps += act * (sys.stepHz / 60);
  if (act > 0) lastActive = (k + 1) / 60;
  if (act === 0 && allAsleep < 0) allAsleep = (k + 1) / 60;
  if (act > 0 && allAsleep >= 0) allAsleep = -1;
  if (k % 30 === 29) {
    // Energia kinetyczna stosu (J) i energia „z korekty” (`corrJ`: podniesienie przez korektę wnikania) od ostatniego wpisu.
    let ke = 0, cj = 0;
    for (const b of (sys as unknown as { bodies: any[] }).bodies) {
      ke += 0.5 * b.frag.mass * b.v.lengthSq() + 0.5 * (b.w.x * b.w.x / b.invI.x + b.w.y * b.w.y / b.invI.y + b.w.z * b.w.z / b.invI.z);
      cj += b.corrJ ?? 0; b.corrJ = 0;
    }
    line.push(`${((k + 1) / 60).toFixed(1)}:${act}${process.env.KE ? `(${ke.toFixed(2)} J, korekta ${cj.toFixed(2)} J)` : ""}`);
  }
}
const minY = Math.min(...bodies().map((b) => b.pos.y));
const lowB = bodies().find((b) => b.pos.y === minY) as unknown as { id: number; frag: { mass: number }; radius: number } | undefined;
console.log(`N=${bodies().length} ziarno ${seed}: w ruchu co 0,5 s ${line.join(" ")}`);
console.log(`  wszystkie śpią od ${allAsleep >= 0 ? allAsleep.toFixed(2) + " s" : "— (ostatni ruch " + lastActive.toFixed(2) + " s)"}, ciało-kroków ${Math.round(bodySteps)}, czas ${(ms / 1000).toFixed(1)} s, najniższe y ${minY.toFixed(3)} (#${lowB?.id} ${lowB?.frag.mass.toFixed(1)} kg)`);
if (process.env.WHY) console.log(`  ciało-kroki po 3 s wg przyczyny: ${[...whyCnt].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}`);
// DIAG=1: ciała w ruchu na końcu: masa, prędkość, obrót, okno bezruchu, styki z terenem i ciałami, kto obudził, droga w ostatniej sekundzie.
if (process.env.DIAG) {
  const S = sys as unknown as { bodies: any[]; contacts: any[]; nContacts: number };
  const p0 = new Map<number, THREE.Vector3>(S.bodies.map((b) => [b.id, b.pos.clone()]));
  const q0 = new Map<number, THREE.Quaternion>(S.bodies.map((b) => [b.id, b.q.clone()]));
  const wakes = new Map<number, string[]>();
  for (let k = 0; k < 60; k++) {
    const before = new Map(S.bodies.map((b) => [b.id, b.asleep]));
    sys.update(1 / 60);
    for (const b of S.bodies) if (before.get(b.id) && !b.asleep) { const l = wakes.get(b.id) ?? []; l.push(String(b.wokeBy)); wakes.set(b.id, l); }
  }
  for (const b of S.bodies) {
    if (b.asleep) continue;
    let nt = 0, nb = 0, dmax = 0;
    for (let c = 0; c < S.nContacts; c++) { const ct = S.contacts[c]; if (ct.body !== b && ct.other !== b) continue; if (ct.other) nb++; else nt++; dmax = Math.max(dmax, ct.depth); }
    const dp = b.pos.distanceTo(p0.get(b.id)!) * 100, da = b.q.angleTo(q0.get(b.id)!);
    console.log(`  #${b.id} ${b.frag.mass.toFixed(1)} kg r ${b.radius.toFixed(2)}: 1 s Δ ${dp.toFixed(2)} cm, obrót ${(da * 57.3).toFixed(2)}°, v ${(b.v.length() * 100).toFixed(1)} cm/s ω ${b.w.length().toFixed(2)}, calm ${b.calm.toFixed(2)}, styki teren ${nt} ciała ${nb} głęb. ${(dmax * 1000).toFixed(1)} mm, budzone: ${(wakes.get(b.id) ?? []).join(" | ") || "-"}`);
  }
}
