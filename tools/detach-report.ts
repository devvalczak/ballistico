// Raport oderwania dużej bryły z gry (logs/crash-*-detach.json): wycinek pola sprzed wycięcia, węzły bryły i powód (droga odrywania
// i wynik analizy). Drukuje, czym bryła jeszcze stykała się z resztą, czy przez resztę dało się dojść do gruntu, czy dzisiejsze
// `findFloating` i `detachOverloaded` na tym samym polu też ją odcinają, oraz ostatnie okruszki z gry.
//   npx tsx tools/detach-report.ts logs/<plik>-detach.json [--notes N]
import { readFileSync } from "node:fs";
import { materialMap } from "../src/core";
import { detachOverloaded } from "../src/world/detach";
import { analyzeDetach } from "../src/world/detachreport";
import { unpackBytes, unpackField, type FieldDump } from "../src/render/replay";

const args = process.argv.slice(2);
const file = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));
if (!file) { console.error("użycie: npx tsx tools/detach-report.ts <raport-detach.json> [--notes N]"); process.exit(1); }
const nNotes = (() => { const i = args.indexOf("--notes"); return i >= 0 ? Number(args[i + 1]) : 15; })();
type Report = { at: string; stage: string; summary: string; why: string; massKg: number; cell: number; nodes: number; notes?: string[]; snapshot?: { scena?: string };
  bounds: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number };
  region: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number; margin: number; field: FieldDump }; piece: string };
const d = JSON.parse(readFileSync(file, "utf8")) as Report;
const mats = materialMap();
const c = d.cell;
const w = (i: number, j: number, k: number): string => `(${((i + d.region.i0) * c).toFixed(2)}, ${((j + d.region.j0) * c).toFixed(2)}, ${((k + d.region.k0) * c).toFixed(2)})`;

console.log(`raport ${d.at}, scena ${d.snapshot?.scena ?? "?"}, etap gry: ${d.stage}`);
console.log(`bryła ${d.massKg.toFixed(0)} kg, ${d.nodes} węzłów, świat od ${w(d.bounds.i0 - d.region.i0, d.bounds.j0 - d.region.j0, d.bounds.k0 - d.region.k0)} do ${w(d.bounds.i1 - d.region.i0, d.bounds.j1 - d.region.j0, d.bounds.k1 - d.region.k0)} m`);
console.log(`powód (droga odrywania): ${d.why}`);
console.log(`wycinek: ${d.region.i1 - d.region.i0} × ${d.region.j1 - d.region.j0} × ${d.region.k1 - d.region.k0} węzłów, margines ${d.region.margin}${d.region.j0 > 0 ? ` (UWAGA: dno wycinka ${(d.region.j0 * c).toFixed(2)} m nad dnem świata, traktowane jak grunt)` : " (od dna świata)"}`);
if (d.notes?.length) console.log(`\nostatnie okruszki:\n  ${d.notes.slice(-nNotes).join("\n  ")}`);

const f = await unpackField(d.region.field);
const local = new Int32Array((await unpackBytes(d.piece)).buffer);
const piece = new Uint8Array(f.nx * f.ny * f.nz);
for (const n of local) piece[n] = 1;
const a = analyzeDetach(f, piece, mats);
const fmt = (o: Record<string, number>): string => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(", ");

console.log(`\nbryła: ${a.pieceNodes} węzłów, ${a.pieceMassKg.toFixed(0)} kg; materiały: ${fmt(a.pieceMaterials)}`);
console.log(`styk z resztą (pary sąsiednich węzłów): ${a.contact.pairs}${a.contact.pairs ? `; wg materiału reszty: ${fmt(a.contact.byMaterial)}; w punktach wytrzymałych: ${a.contact.strongPairs}; średnie uszkodzenie ${a.contact.meanDamage.toFixed(2)}; najniższy styk na wysokości ${((a.contact.lowestJ! + d.region.j0) * c).toFixed(2)} m` : ""}`);
console.log(`przez resztę materiału od styku do gruntu: ${a.groundReachable ? "TAK" : "nie"}`);
console.log(`dzisiejsze findFloating na tym polu: ${a.floatingNow.comps} składowych oderwanych (${a.floatingNow.floatingNodes} węzłów), w nich ${(a.floatingNow.pieceShare * 100).toFixed(0)}% bryły`);

const f2 = await unpackField(d.region.field);
const M = 4, ob = { i0: Math.max(0, a.bounds.i0 - M), j0: Math.max(0, a.bounds.j0 - M), k0: Math.max(0, a.bounds.k0 - M), i1: Math.min(f2.nx - 1, a.bounds.i1 + M), j1: Math.min(f2.ny - 1, a.bounds.j1 + M), k1: Math.min(f2.nz - 1, a.bounds.k1 + M) };
const t0 = performance.now();
const over = detachOverloaded(f2, ob, mats).filter((r) => r.kind === "fragment");
console.log(`dzisiejsze detachOverloaded w oknie bryły (${(performance.now() - t0).toFixed(0)} ms): ${over.length ? over.map((r) => r.kind === "fragment" ? `${r.fragment.mass.toFixed(0)} kg ${r.neck ? `zawias, stosunek ${r.neck.ratio.toFixed(2)}` : r.failed ? `pęka, stosunek ${r.failed.ratio.toFixed(2)}, tryb ${r.failed.load?.mode ?? "?"}` : "swobodny"}` : "").join("; ") : "nic"}`);

console.log("\nwniosek:");
if (a.contact.pairs === 0) console.log("  bryła nie stykała się z niczym: była naprawdę oderwana. Przyczyny szukać w tym, co wcześniej wycięło jej połączenie (okruszki, poprzednie raporty).");
else if (/findFloating|audyt/.test(d.why) && a.groundReachable) console.log("  bryła stykała się z resztą, która sięga gruntu, a mimo to została uznana za bez połączenia: błąd w łączności (findFloating / audyt), do zbadania na tym wycinku.");
else if (/findFloating|audyt/.test(d.why)) console.log("  bryła stykała się tylko z materiałem, który sam nie sięga gruntu w wycinku (albo dno wycinka jest za płytko): sprawdzić, co dalej trzymało tę resztę.");
else if (/scanSections/.test(d.why)) console.log("  bryła odcięta analizą przekrojów: ocenić przekrój i obciążenie z powodu powyżej (czy przekrój i masa są fizycznie sensowne).");
else console.log("  bryła wycięta z góry ustalonym zbiorem (panel fali): ocenić, czy panel powinien obejmować tę bryłę.");
