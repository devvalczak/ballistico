// Odtworzenie klatki z ekstremum ciała ze zrzutu `logs/crash-*-replay.json` (render/replay.ts) bez gry: ten sam FragmentSystem, wycinek terenu,
// ciała z grupy z ich stanem z początku klatki, impulsy styków (warm start) i oczekujące udary. Drukuje krok po kroku prędkość i energię ciał,
// a w kroku największego zysku energii ciała z ekstremum jego styki (drugie ciało, głębokość, impuls, impuls startowy, sprzężenie jednostronne).
//   npx tsx tools/replay.ts logs/<plik>-replay.json [--frames N] [--body ID] [--contacts K] [--order dump|asc|desc|N]
// --order: kolejność ciał w systemie (solver Gaussa–Seidela zależy od niej; zrzut ma ciało z ekstremum na początku, gra ma kolejność powstania;
// liczba N = losowa permutacja z ziarnem N).
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { setExtremeSink } from "../src/core/extremes";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { unpackField, type ReplayDump } from "../src/render/replay";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) { console.error("użycie: npx tsx tools/replay.ts <zrzut.json> [--frames N] [--body ID] [--contacts K]"); process.exit(1); }
const opt = (k: string, d: number): number => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const d = JSON.parse(readFileSync(file, "utf8")) as ReplayDump & { notes?: string[]; at?: string };
const rootId = opt("--body", d.extreme.bodyId), frames = opt("--frames", 1), topK = opt("--contacts", 12);

console.log(`zrzut ${d.at ?? ""}: ${d.extreme.name} = ${d.extreme.value} (ciało ${d.extreme.bodyId})`);
console.log(`klatka: dt ${d.frame.dt.toFixed(4)} s, kroków ${d.frame.steps} (${d.frame.simS.toFixed(4)} s symulacji), ciał w grze ${d.frame.bodiesTotal}, w zrzucie ${d.bodies.length}, połowa iteracji dla dalekich: ${d.frame.cheapFar}`);
if (d.notes?.length) console.log("ostatnie okruszki:\n  " + d.notes.slice(-8).join("\n  "));
if (d.events.length) console.log("ostatnie zmiany prędkości spoza solvera:\n  " + d.events.slice(-10).map((e) => `t=${e.clock.toFixed(3)} ciało ${e.id}: ${e.what}`).join("\n  "));

const terrain = await unpackField(d.terrain.field);
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => terrain, () => {});
sys.materials = materialMap();
const ext: string[] = [];
setExtremeSink((e) => ext.push(`${e.name} = ${typeof e.value === "number" ? +e.value.toPrecision(4) : e.value} ${JSON.stringify(e.detail ?? {}).slice(0, 240)}`));
const ordArg = (() => { const i = args.indexOf("--order"); return i >= 0 ? args[i + 1]! : "dump"; })();
if (ordArg === "asc") d.bodies.sort((x, y) => x.state.id - y.state.id);
else if (ordArg === "desc") d.bodies.sort((x, y) => y.state.id - x.state.id);
else if (ordArg !== "dump") {
  let seed = Number(ordArg) >>> 0;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let i = d.bodies.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [d.bodies[i], d.bodies[j]] = [d.bodies[j]!, d.bodies[i]!]; }
}
const warn = await sys.restoreReplay(d);
for (const w of warn) console.log("uwaga: " + w);

interface B { id: number; v: THREE.Vector3; w: THREE.Vector3; q: THREE.Quaternion; pos: THREE.Vector3; frag: { mass: number; inertia: { x: number; y: number; z: number } }; cStart?: number; cCount?: number; asleep: boolean }
interface C { other: B | null; depth: number; n: THREE.Vector3; p: THREE.Vector3; accN: number; accT1: number; accT2: number; warm0: number; closing: number; bounce: number; pbias: number; fixA: boolean; fixB: boolean; body: B | null }
const inner = sys as unknown as { bodies: B[]; contacts: C[]; clock: number };
const ke = (b: B): number => {
  const wl = b.w.clone().applyQuaternion(b.q.clone().invert()), I = b.frag.inertia;
  return 0.5 * b.frag.mass * b.v.lengthSq() + 0.5 * (I.x * wl.x * wl.x + I.y * wl.y * wl.y + I.z * wl.z * wl.z);
};
const energy = (b: B): number => ke(b) + b.frag.mass * 9.81 * b.pos.y;
const fmt = (v: THREE.Vector3): string => `[${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}]`;

// Historia z gry (ostatnie kroki przed ekstremum) dla porównania z odtworzeniem.
const hist = d.history[rootId] ?? [];
if (hist.length) {
  console.log(`\nhistoria ciała ${rootId} w grze (ostatnie ${hist.length} kroków): zegar | v | ω | styki | głęb. max | impuls max | Ek`);
  for (const r of hist) console.log(`  ${r[0]!.toFixed(4)} | [${r.slice(1, 4).map((x) => x.toFixed(2)).join(", ")}] | [${r.slice(4, 7).map((x) => x.toFixed(1)).join(", ")}] | ${r[7]} | ${(r[8]! * 100).toFixed(1)} cm | ${r[9]!.toFixed(2)} N·s | ${r[10]!.toFixed(1)} J`);
}

let prev = new Map<number, number>();
for (const b of inner.bodies) prev.set(b.id, energy(b));
let step = 0, worst = { gain: -Infinity, step: -1, dump: "" };
sys.onStepEnd = () => {
  step++;
  const root = inner.bodies.find((b) => b.id === rootId);
  let sum = 0;
  const gains: Array<[number, number]> = [];
  for (const b of inner.bodies) { const e = energy(b), g = e - (prev.get(b.id) ?? e); sum += g; gains.push([b.id, g]); prev.set(b.id, e); }
  gains.sort((a, b) => b[1] - a[1]);
  if (!root) { console.log(`krok ${step}: ciała ${rootId} już nie ma`); return; }
  const g = gains.find((x) => x[0] === rootId)?.[1] ?? 0;
  console.log(`krok ${step} t=${inner.clock.toFixed(4)}: ciało ${rootId} v ${fmt(root.v)} |ω| ${root.w.length().toFixed(1)} Ek ${ke(root).toFixed(1)} J, zysk ${g.toFixed(1)} J, styki ${root.cCount ?? 0}${root.asleep ? " (uśpione)" : ""}; scena ${sum >= 0 ? "+" : ""}${sum.toFixed(1)} J; najwięcej: ${gains.slice(0, 3).map(([id, x]) => `${id}: ${x.toFixed(0)}`).join(", ")}`);
  if (g > worst.gain && root.cCount) {
    const cs: C[] = [];
    for (let c = 0; c < root.cCount; c++) cs.push(inner.contacts[(root.cStart ?? 0) + c]!);
    // Styki, w których to ciało jest drugą stroną (próbki innego ciała w nim), też działają na nie.
    for (const ct of inner.contacts) if (ct.other === root && ct.body && ct.body !== root && ct.accN > 0 && cs.length < 2000) cs.push(ct);
    cs.sort((a, b) => b.accN - a.accN);
    worst = {
      gain: g, step,
      dump: cs.slice(0, topK).map((c) => `  ${c.body === root ? "własny" : `od ${c.body?.id}`} z ${c.other ? (c.other === root ? `ciałem ${c.body?.id}` : `ciałem ${c.other.id} (${c.other.frag.mass.toFixed(1)} kg)`) : "terenem"}: głęb. ${(c.depth * 100).toFixed(1)} cm, n ${fmt(c.n)}, accN ${c.accN.toFixed(2)} (start ${c.warm0.toFixed(2)}), zbliżanie ${c.closing.toFixed(2)} m/s, odbicie ${c.bounce.toFixed(2)}, pbias ${c.pbias.toFixed(2)}${c.fixA ? ", fixA" : ""}${c.fixB ? ", fixB" : ""}`).join("\n"),
    };
  }
};
for (let f = 0; f < frames; f++) {
  sys.update(d.frame.dt);
  sys.stepLimit = Infinity;
  if (f === 0) console.log(`--- koniec klatki z ekstremum (${step} kroków) ---`);
}
if (worst.step > 0) console.log(`\nnajwiększy zysk energii ciała ${rootId}: ${worst.gain.toFixed(1)} J w kroku ${worst.step}; styki tego kroku (wg impulsu):\n${worst.dump}`);
console.log(ext.length ? `\nekstrema w odtworzeniu (${ext.length}):\n  ${ext.slice(0, 20).join("\n  ")}` : "\nbrak ekstremów w odtworzeniu");
