// Raport oderwania dużej bryły z gry (logs/crash-*-detach.json): wycinek pola sprzed wycięcia, węzły bryły i powód (droga odrywania
// i wynik analizy). Drukuje, czym bryła jeszcze stykała się z resztą, czy przez resztę dało się dojść do gruntu, czy dzisiejsze
// `findFloating` i `detachOverloaded` na tym samym polu też ją odcinają, oraz ostatnie okruszki z gry. Raport z analizy przeciążeń (wersja 2)
// ma też kontekst analizy: okno, czas od startu, liczbę plastrów i zmiany pola w trakcie; narzędzie powtarza wtedy analizę w tym samym oknie.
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
  region: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number; margin: number; field: FieldDump }; piece: string;
  analysis?: Analysis };
type B = { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number };
type Edits = { count: number; lowCount: number; union: B | null; truncated: boolean; first: Array<{ agoMs: number; low: boolean; b: B }> };
type Analysis = { path: string; window: B; reachCells: number; area: B; startedAgoMs: number; slices: number; spentMs: number; rescans?: number; editsInArea: Edits; editsOnPiece: Edits };
const d = JSON.parse(readFileSync(file, "utf8")) as Report;
const mats = materialMap();
const c = d.cell;
const w = (i: number, j: number, k: number): string => `(${((i + d.region.i0) * c).toFixed(2)}, ${((j + d.region.j0) * c).toFixed(2)}, ${((k + d.region.k0) * c).toFixed(2)})`;

console.log(`raport ${d.at}, scena ${d.snapshot?.scena ?? "?"}, etap gry: ${d.stage}`);
console.log(`bryła ${d.massKg.toFixed(0)} kg, ${d.nodes} węzłów, świat od ${w(d.bounds.i0 - d.region.i0, d.bounds.j0 - d.region.j0, d.bounds.k0 - d.region.k0)} do ${w(d.bounds.i1 - d.region.i0, d.bounds.j1 - d.region.j0, d.bounds.k1 - d.region.k0)} m`);
console.log(`powód (droga odrywania): ${d.why}`);
console.log(`wycinek: ${d.region.i1 - d.region.i0} × ${d.region.j1 - d.region.j0} × ${d.region.k1 - d.region.k0} węzłów, margines ${d.region.margin}${d.region.j0 > 0 ? ` (UWAGA: dno wycinka ${(d.region.j0 * c).toFixed(2)} m nad dnem świata, traktowane jak grunt)` : " (od dna świata)"}`);
const wb = (b: B): string => `${w(b.i0 - d.region.i0, b.j0 - d.region.j0, b.k0 - d.region.k0)}–${w(b.i1 - d.region.i0, b.j1 - d.region.j0, b.k1 - d.region.k0)}`;
const an = d.analysis;
if (an) {
  console.log(`\nanaliza (${an.path}): okno ${wb(an.window)} m, zasięg zalewania ${an.reachCells} komórek; start ${(an.startedAgoMs / 1000).toFixed(2)} s przed wycięciem, ${an.slices} plastrów (klatek), ${an.spentMs} ms obliczeń${an.rescans ? `, przekroje liczone od nowa ${an.rescans}× (pole zmieniło się w trakcie)` : ""}`);
  const ed = (e: Edits, what: string): void => {
    console.log(`  zmiany pola ${what} od startu analizy: ${e.count} zmian materiału, ${e.lowCount} samego wyglądu/uszkodzeń${e.truncated ? " (dziennik niepełny: zmian było więcej niż jego pojemność)" : ""}${e.union ? `; obwiednia zmian ${wb(e.union)} m` : ""}`);
    for (const x of e.first) console.log(`    ${(x.agoMs / 1000).toFixed(2)} s przed wycięciem${x.low ? " (wygląd)" : ""}: ${wb(x.b)} m`);
  };
  ed(an.editsInArea, "w obszarze analizy (okno + zasięg)");
  ed(an.editsOnPiece, "na samej bryle");
}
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

// Ta sama analiza w tym samym oknie co w grze, na polu z chwili wycięcia (zalewanie poza wycinkiem obcięte).
let reproduced: boolean | null = null;
if (an) {
  const f3 = await unpackField(d.region.field);
  const R = d.region, cl = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
  const win = { i0: cl(an.window.i0 - R.i0, f3.nx), j0: cl(an.window.j0 - R.j0, f3.ny), k0: cl(an.window.k0 - R.k0, f3.nz), i1: cl(an.window.i1 - R.i0, f3.nx), j1: cl(an.window.j1 - R.j0, f3.ny), k1: cl(an.window.k1 - R.k0, f3.nz) };
  const clipped = an.area.i0 < R.i0 || an.area.k0 < R.k0 || an.area.i1 >= R.i1 || an.area.j1 >= R.j1 || an.area.k1 >= R.k1;
  const want = Number(/masa (\d+) kg/.exec(d.why)?.[1] ?? NaN);
  const t1 = performance.now();
  const again = detachOverloaded(f3, win, mats).filter((r) => r.kind === "fragment").sort((x, y) => (y.kind === "fragment" ? y.fragment.mass : 0) - (x.kind === "fragment" ? x.fragment.mass : 0));
  reproduced = Number.isFinite(want) ? again.some((r) => r.kind === "fragment" && Math.abs(r.fragment.mass - want) < 0.1 * want) : null;
  console.log(`analiza w oknie z gry na polu z chwili wycięcia (${(performance.now() - t1).toFixed(0)} ms${clipped ? "; zasięg zalewania wychodzi poza wycinek, obcięty" : ""}): ${again.slice(0, 6).map((r) => r.kind === "fragment" ? `${r.fragment.mass.toFixed(0)} kg ${r.neck ? `zawias ${r.neck.ratio.toFixed(2)}` : r.failed ? `pęka ${r.failed.ratio.toFixed(2)}` : "swobodny"}` : "").join("; ") || "nic"}`);
  if (reproduced !== null) console.log(`  przekrój z gry (masa ${want} kg): ${reproduced ? "ODTWORZONY" : "nie odtworzony"}`);
}

console.log("\nwniosek:");
if (an && reproduced === false && an.editsInArea.count > 0) console.log("  analiza w grze liczyła na innym stanie pola: w jej trakcie pole w obszarze analizy zmieniło się (lista wyżej), a ta sama analiza na polu z chwili wycięcia nie daje tego przekroju. Przyczyna: wycięcie z wyniku policzonego na starszym stanie (LOG-T2).");
else if (an && reproduced === false) console.log("  analiza w grze nie zmieniała pola w obszarze w trakcie, a przekrój się nie powtarza: różnica poza polem (zalewanie obcięte wycinkiem? inna kolejność cięć w tej samej analizie?).");
else if (an && reproduced) console.log(/\(pęka\)/.test(d.why)
  ? "  przekrój powtarza się na tym polu i pęka: oderwanie wynika z modelu; ocenić, czy przekrój (pole, uszkodzenie) i masa są fizycznie sensowne."
  : "  przekrój powtarza się na tym polu, a kawałek dostał zawias: sprawdzić, czy ta bryła naprawdę wisi na tym przekroju (podparcie, oparcie na płacie).");
else if (a.contact.pairs === 0) console.log("  bryła nie stykała się z niczym: była naprawdę oderwana. Przyczyny szukać w tym, co wcześniej wycięło jej połączenie (okruszki, poprzednie raporty).");
else if (/findFloating|audyt/.test(d.why) && a.groundReachable) console.log("  bryła stykała się z resztą, która sięga gruntu, a mimo to została uznana za bez połączenia: błąd w łączności (findFloating / audyt), do zbadania na tym wycinku.");
else if (/findFloating|audyt/.test(d.why)) console.log("  bryła stykała się tylko z materiałem, który sam nie sięga gruntu w wycinku (albo dno wycinka jest za płytko): sprawdzić, co dalej trzymało tę resztę.");
else if (/scanSections/.test(d.why)) console.log("  bryła odcięta analizą przekrojów: ocenić przekrój i obciążenie z powodu powyżej (czy przekrój i masa są fizycznie sensowne).");
else console.log("  bryła wycięta z góry ustalonym zbiorem (panel fali): ocenić, czy panel powinien obejmować tę bryłę.");
