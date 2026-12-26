// Udar: długi element (słup betonowy / pręt stalowy / drewniany) spada z wysokości poprzecznie na płot. Pomiar skutków.
import * as THREE from "three";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { DensityField, ISO_D } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const material = process.argv[2] ?? "concrete";
const sideM = Number(process.argv[3] ?? 0.2);
const lengthM = Number(process.argv[4] ?? 3);
const dropM = Number(process.argv[5] ?? 2);
const target = process.argv[6] ?? "concrete"; // materiał płotu (albo "soil": spada na grunt)

const f = new DensityField(180, 120, 180, CELL);
f.fillBox(1, 1, 1, 179, 10, 179, "soil");
const fenceTop = 10 * CELL;
let top = fenceTop;
if (target !== "soil") {
  f.fillBox(50, 10, 78, 90, 50, 84, target); // płot 1 m × 1 m × 15 cm wzdłuż x
  top = 50 * CELL;
}
const solid = () => { let n = 0; for (let i = 0; i < f.dens.length; i++) if (f.dens[i]! >= ISO_D) n++; return n; };
const before = solid();
const bakedBounds: unknown[] = [];
const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, (b) => bakedBounds.push(b));
sys.materials = mats;
let breakAt: THREE.Vector3[] = [];
sys.onJointBreak = (at) => breakAt.push(at.clone());

const s = Math.round(sideM / CELL), L = Math.round(lengthM / CELL);
const mini = new DensityField(s + 4, s + 4, L + 4, CELL);
mini.fillBox(2, 2, 2, 2 + s, 2 + s, 2 + L, material);
const frag = fragmentFromField(mini, mats);
frag.origin = { x: 70 * CELL - (s * CELL) / 2, y: top + dropM, z: 81 * CELL - (L * CELL) / 2 };
sys.add(frag, new THREE.Vector3());
const bodies = () => (sys as any).bodies as Array<{ pos: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; frag: { mass: number; field: DensityField; points: number } }>;
if (!process.env.RANDSPIN) (bodies()[0] as any).w.set(0, 0, 0);
console.log(`${material} ${sideM * 100}×${sideM * 100} cm × ${lengthM} m, masa ${frag.mass.toFixed(0)} kg, spadek ${dropM} m na ${target === "soil" ? "grunt" : "płot " + target}`);
let t = 0, first = -1, maxBodies = 1;
for (let k = 0; k < 240 * 4; k++) {
  sys.update(1 / 240);
  t += 1 / 240;
  if (first < 0 && breakAt.length > 0) first = t;
  maxBodies = Math.max(maxBodies, bodies().length);
  if (process.env.TRACE && t > 1.3 && t < 1.7 && k % 6 === 0) { const a = sys as any; const cs = a.contacts.slice(0, a.nContacts); console.log('   kontakty', a.nContacts, cs.slice(0, 6).map((c: any) => `n=(${c.n.x.toFixed(2)},${c.n.y.toFixed(2)},${c.n.z.toFixed(2)}) d=${c.depth.toFixed(3)} p.y=${c.p.y.toFixed(2)} ${c.other ? 'body' : 'ter'}`).join(' | ')); }
  if (process.env.TRACE && k % 24 === 0 && bodies()[0]) { const b = bodies()[0]!; console.log(`  t=${t.toFixed(2)} y=${b.pos.y.toFixed(3)} vy=${b.v.y.toFixed(2)} v=${b.v.length().toFixed(2)} ciał=${bodies().length}`); }
}
const removed = before - solid();
console.log(`po 4 s: ciał ${bodies().length} (maks. ${maxBodies}), złamań ${breakAt.length > 0 ? "tak, t=" + first.toFixed(2) + " s" : "nie"}, ubytek w terenie/płocie ${removed} punktów (~${(removed * CELL ** 3 * 1e6).toFixed(0)} cm³)`);
for (const b of bodies()) {
  // kąt zgięcia: różnica kierunków końców względem osi (z bryły: punkty pola o skrajnych z)
  const fl = b.frag.field;
  let zmin = Infinity, zmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (let k = 0; k < fl.nz; k++) for (let j = 0; j < fl.ny; j++) for (let i = 0; i < fl.nx; i++) if (fl.dens[fl.idx(i, j, k)]! >= ISO_D) { zmin = Math.min(zmin, k); zmax = Math.max(zmax, k); ymin = Math.min(ymin, j); ymax = Math.max(ymax, j); }
  console.log(`  ciało: masa ${b.frag.mass.toFixed(0)} kg, punktów ${b.frag.points}, rozpiętość z ${((zmax - zmin) * CELL).toFixed(2)} m, y ${((ymax - ymin) * CELL).toFixed(2)} m, v ${b.v.length().toFixed(2)} m/s, pozycja y ${b.pos.y.toFixed(2)}`);
}
for (const r of sys.impactLog) console.log(`  udar t=${r.clock.toFixed(2)}: ciało ${r.bodyId}${r.otherId ? "/" + r.otherId : ""}, v ${r.closing.toFixed(2)} m/s, E ${r.energy.toFixed(0)} J, sekcje: ` + (r.sections.filter((s) => s.ratio > 0.5).slice(0, 8).map((s) => `${(s.ratio * 100).toFixed(0)}% ${s.mode} ${s.mass.toFixed(0)}kg→${s.effect}${s.bendDeg ? " " + s.bendDeg.toFixed(1) + "°" : ""}`).join("; ") || "brak"));
