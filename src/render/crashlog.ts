// Łapanie błędów w pętli gry: wyjątek w jednym etapie nie zabija pętli (pomijamy tylko ten etap), a zapis trafia do pliku
// (`logs/crash-*.json`, przez endpoint dev serwera Vite). Zawieszenie w pętli nieskończonej wykrywa watchdog w workerze:
// worker działa, gdy główny wątek stoi, więc może zapisać, w którym etapie i po jakich zdarzeniach gra stanęła.
// Moduł dotyczy przeglądarki (DOM, fetch, Worker); nie należy do `src/core`.

import { setExtremeSink, type ExtremeEvent } from "../core/extremes";

export const CRASH_ENDPOINT = "/__crashlog";
/** Etap dłuższy niż to (ms) jest zapisywany jako „wolny” (zawieszenie, które w końcu się skończyło). 40 ms = ponad dwie klatki 60 Hz. */
export const SLOW_STAGE_MS = 40;
/** Etap tak długi (ms) jest zawsze zapisywany jako „bardzo wolny”, nawet gdy ten sam etap był już zgłoszony (kolejne zgłoszenie przy 2× gorszym). */
export const VERY_SLOW_STAGE_MS = 250;
/** Odstęp między początkami klatek dłuższy niż to (ms) = zacięcie widoczne dla gracza (3 klatki 60 Hz); zgłaszane z rozbiciem na etapy. */
export const SLOW_FRAME_MS = 50;
/** Zadanie głównego wątku dłuższe niż to (ms) (Long Tasks API: też GC, renderowanie i obsługa zdarzeń poza etapami `guard`). */
export const LONG_TASK_MS = 100;
/** Zmiana świata widoczna dłużej niż to (s) po trafieniu/wybuchu jest zgłaszana jako „późna”. */
export const LATE_UPDATE_S = 0.2;
/** Sterta JS powyżej tego (MB) albo przyrost większy niż `HEAP_JUMP_MB` w ~2 s = zgłoszenie. */
export const HEAP_MAX_MB = 1500;
export const HEAP_JUMP_MB = 250;
/** Główny wątek bez sygnału dłużej niż to (ms) = zawieszony. */
export const HANG_MS = 2500;
const MAX_REPORTS = 400;
const MAX_PER_KIND = 90;
const MAX_NOTES = 40;

export interface CrashReport {
  kind: "error" | "slow" | "hang" | "unhandled" | "extreme" | "frame" | "late" | "perf";
  stage: string;
  message: string;
  stack?: string;
  count: number;
  at: string;
  ms?: number;
  /** Dla `extreme`: wartość i dopuszczalny zakres, plus dane pomocnicze (masa, pozycja, ...). */
  detail?: unknown;
  snapshot?: unknown;
  notes: string[];
}

let snapshotFn: () => unknown = () => ({});
let sent = 0;
let frameNo = 0;
let failedThisFrame = 0;
const notes: string[] = [];
const seen = new Map<string, number>();
export const reports: CrashReport[] = [];
let worker: Worker | null = null;
let currentStage = "—";

/** Funkcja zwracająca migawkę stanu gry (liczniki, kolejki, kamera) dołączaną do każdego zgłoszenia. */
export function setSnapshot(fn: () => unknown): void {
  snapshotFn = fn;
}

/** Dane rysowania poprzedniej klatki do raportu `frame` (GPU, wywołania, liczby obiektów): rozbicie „reszty”. */
let frameExtraFn: (() => unknown) | null = null;
export function setFrameExtra(fn: () => unknown): void {
  frameExtraFn = fn;
}
/**
 * Podsumowanie wydajności co `PERF_WINDOW_MS` (raport `perf`): średni odstęp klatek, kl./s, średnie i najgorsze czasy etapów gry
 * na klatkę, średni czas GPU (`perfGpu`). Raport `frame` łapie tylko klatki > 50 ms; tu widać też stałe 20–50 ms (np. 40 kl./s
 * przy GPU 15 ms: hamuje kod gry). Zapis tylko, gdy średnia klatka > `PERF_SLOW_MS` (poniżej 50 kl./s), najwyżej `PERF_MAX` razy.
 */
let PERF_WINDOW_MS = 10_000;
/** Testy: krótsze okno podsumowania `perf`. */
export function setPerfWindow(ms: number): void {
  PERF_WINDOW_MS = ms;
}
const PERF_SLOW_MS = 20;
const PERF_MAX = 60;
let perfStart = 0, perfFrames = 0, perfGapSum = 0, perfGapMax = 0, perfStagesSum = 0, perfSent = 0;
let perfGpuSum = 0, perfGpuN = 0, perfGpuMax = 0;
const perfStages = new Map<string, { sum: number; max: number }>();
/** Dodatkowe dane do raportu `perf` (wołane raz na okno, np. bilans fizyki `FragmentSystem.takePhysStats`). */
let perfExtraFn: (() => unknown) | null = null;
export function setPerfExtra(fn: () => unknown): void {
  perfExtraFn = fn;
}
/** Pomiar GPU jednej klatki (ms) do podsumowania `perf`. */
export function perfGpu(ms: number): void {
  perfGpuSum += ms; perfGpuN++; perfGpuMax = Math.max(perfGpuMax, ms);
}
function perfFrame(nowMs: number, gap: number): void {
  if (perfStart === 0) perfStart = nowMs;
  perfFrames++; perfGapSum += gap; perfGapMax = Math.max(perfGapMax, gap); perfStagesSum += topStageMs;
  for (const [k, v] of stageMs) {
    const s = perfStages.get(k) ?? { sum: 0, max: 0 };
    s.sum += v; s.max = Math.max(s.max, v);
    perfStages.set(k, s);
  }
  if (nowMs - perfStart < PERF_WINDOW_MS) return;
  const avg = perfGapSum / Math.max(perfFrames, 1);
  let extra: unknown = null;
  try { extra = perfExtraFn?.() ?? null; } catch { extra = null; } // także poza zapisem: okno liczy się od nowa
  const phys = (extra as { physics?: { tempo?: number } } | null)?.physics;
  const slowSim = typeof phys?.tempo === "number" && phys.tempo < 0.9;
  if ((avg > PERF_SLOW_MS || slowSim) && perfSent < PERF_MAX) {
    perfSent++;
    const stages = [...perfStages].map(([k, s]) => [k, +(s.sum / perfFrames).toFixed(2), +s.max.toFixed(1)] as [string, number, number]).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const gpu = perfGpuN > 0 ? perfGpuSum / perfGpuN : null;
    const game = perfStagesSum / perfFrames;
    const why = gpu !== null && gpu > game && gpu > 0.6 * avg ? `GPU ${gpu.toFixed(1)} ms` : game > 0.6 * avg ? `kod gry ${game.toFixed(1)} ms` : "reszta (przeglądarka, GC, synchronizacja z ekranem)";
    const tempoTxt = typeof phys?.tempo === "number" ? `; tempo fizyki ${phys.tempo.toFixed(2)}` : "";
    report("perf", stages[0]?.[0] ?? "—", new Error(`średnia klatka ${avg.toFixed(1)} ms (${(1000 / avg).toFixed(0)} kl./s) przez ${((nowMs - perfStart) / 1000).toFixed(0)} s; etapy gry ${game.toFixed(1)} ms, GPU ${gpu === null ? "?" : gpu.toFixed(1)} ms → ${why}${tempoTxt}`), avg, {
      ...(extra as object | null ?? {}),
      frames: perfFrames, avgFrameMs: +avg.toFixed(2), worstFrameMs: +perfGapMax.toFixed(1), gameMs: +game.toFixed(2), gpuMs: gpu === null ? null : +gpu.toFixed(2), gpuMaxMs: +perfGpuMax.toFixed(1),
      stages: stages.map(([k, a, m]) => ({ etap: k, średnioMs: a, najgorzejMs: m })),
    }, `perf|${perfSent}`, true);
  }
  perfStart = nowMs; perfFrames = 0; perfGapSum = 0; perfGapMax = 0; perfStagesSum = 0; perfGpuSum = 0; perfGpuN = 0; perfGpuMax = 0;
  perfStages.clear();
}
/** Sterta JS na początku poprzedniej klatki (MB): jej spadek w przerwie między klatkami to sprzątanie pamięci (GC). */
let heapFramePrev = 0;

/** Okruszek: krótki opis zdarzenia (strzał, wybuch, koniec wybuchu), dołączany do zgłoszeń i zawieszeń. */
/** Ostatnie okruszki (diagnostyka testów w grze). */
export const recentNotes = (count = 20): string[] => notes.slice(-count);
export function note(msg: string): void {
  const line = `${(performance.now() / 1000).toFixed(2)}s ${msg}`;
  notes.push(line);
  if (notes.length > MAX_NOTES) notes.shift();
  worker?.postMessage({ note: line });
}

const sentKind = new Map<string, number>();
/** Znaczniki wersji modułów z serwera dev (`vite.config.ts`, `codeCheck`): serwer sprawdza nimi, czy karta wykonuje bieżący kod. */
const codeStamp = (): unknown => (globalThis as { __codeStamp?: unknown }).__codeStamp;
/** Zgłoszenia przyjmuje tylko serwer dev (on wstawia `__codeStamp`); wersja opublikowana (GitHub Pages) ma je w konsoli i `window.__crashes`. */
const hasServer = (): boolean => codeStamp() !== undefined;
function post(r: CrashReport): void {
  const k = (sentKind.get(r.kind) ?? 0) + 1;
  if (sent >= MAX_REPORTS || k > MAX_PER_KIND) return; // limit na rodzaj: lawina `slow` nie zagłodzi błędów
  sentKind.set(r.kind, k);
  sent++;
  reports.push(r);
  console.error(`[crashlog] ${r.kind} @ ${r.stage}: ${r.message}`);
  if (!hasServer()) return;
  try {
    void fetch(CRASH_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...r, code: codeStamp() }), keepalive: true }).catch(() => {});
  } catch { /* brak serwera: zostaje konsola i window.__crashes */ }
}

function report(kind: CrashReport["kind"], stage: string, err: unknown, ms?: number, detail?: unknown, key0?: string, force = false): void {
  const e = err instanceof Error ? err : new Error(String(err));
  const key = key0 ?? `${kind}|${stage}|${e.message}`;
  const count = (seen.get(key) ?? 0) + 1;
  seen.set(key, count);
  // Ten sam błąd zapisujemy przy 1., 10. i 100. wystąpieniu (nie zalewamy dysku błędem w każdej klatce).
  if (!force && count !== 1 && count !== 10 && count !== 100) return;
  let snapshot: unknown;
  try { snapshot = snapshotFn(); } catch (se) { snapshot = { snapshotError: String(se) }; }
  post({ kind, stage, message: e.message, stack: e.stack?.split("\n").slice(0, 14).join("\n"), count, at: new Date().toISOString(), ms, detail, snapshot, notes: [...notes] });
}

const worst = new Map<string, number>();
const worstFrame = new Map<string, number>();
/** Ujście dla `extreme()` z core: wartość poza zakresem fizycznym. Zapis przy 1., 10., 100. wystąpieniu oraz gdy odchylenie urosło ≥ 2×. */
function onExtreme(ev: ExtremeEvent): void {
  const bound = ev.value > ev.hi ? ev.hi : ev.lo;
  const dev = Number.isFinite(ev.value) ? Math.abs(ev.value - bound) : Infinity;
  const prev = worst.get(ev.name) ?? 0;
  const grew = dev >= 2 * Math.max(prev, 1e-9) && prev > 0;
  if (dev > prev) worst.set(ev.name, dev);
  report("extreme", ev.name, new Error(`${ev.name} = ${ev.value} poza [${ev.lo}, ${ev.hi}]`), undefined, { value: Number.isFinite(ev.value) ? ev.value : String(ev.value), lo: ev.lo, hi: ev.hi, ...ev.detail }, `extreme|${ev.name}`, grew);
}

let replays = 0;
/**
 * Zrzut do odtworzenia klatki z ekstremum ciała (`FragmentSystem.onReplay`, `render/replay.ts`): plik `logs/crash-*-replay.json` z okruszkami
 * (ostatnie strzały i detonacje) i migawką stanu gry. Odtwarzanie: `npx tsx tools/replay.ts logs/<plik>`.
 */
export function postReplay(dump: Promise<object>): void {
  if (replays >= 30 || !hasServer()) return;
  replays++;
  const at = new Date().toISOString(), ns = [...notes];
  let snapshot: unknown;
  try { snapshot = snapshotFn(); } catch (se) { snapshot = { snapshotError: String(se) }; }
  void dump.then((d) => {
    note(`zrzut do odtworzenia: ${(d as { extreme?: { name?: string } }).extreme?.name ?? "?"}`);
    return fetch(CRASH_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "replay", stage: "replay", at, notes: ns, snapshot, code: codeStamp(), ...d }) });
  }).catch((e) => console.error("[crashlog] zrzut do odtworzenia nieudany", e));
}

/** Wynik pomiaru (np. GPU z devtools) do `logs/crash-*-bench.json`, z migawką stanu. */
export function postBench(stage: string, data: object): void {
  if (!hasServer()) return;
  let snapshot: unknown;
  try { snapshot = snapshotFn(); } catch (se) { snapshot = { snapshotError: String(se) }; }
  void fetch(CRASH_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "bench", stage, at: new Date().toISOString(), notes: [...notes], snapshot, code: codeStamp(), ...data }) })
    .catch((e) => console.error("[crashlog] pomiar nieudany", e));
}

let detachReports = 0;
/** Czy raport oderwania zostanie jeszcze zapisany (limit sesji, serwer dev); bez tego nie ma po co kopiować pola. */
export function wantsDetachReport(): boolean { return detachReports < 6 && hasServer(); }
/**
 * Raport oderwania dużej bryły (`logs/*-detach.json`, `tools/detach-report.ts`): wycinek pola sprzed wycięcia, węzły bryły i powód.
 * Do 6 na sesję; etap, okruszki i migawka z chwili zgłoszenia (pakowanie pola idzie w tle).
 */
export function postDetach(summary: string, dump: Promise<object>): void {
  if (!wantsDetachReport()) return;
  detachReports++;
  note(`raport oderwania: ${summary}`);
  const at = new Date().toISOString(), ns = [...notes], stage = currentStage;
  let snapshot: unknown;
  try { snapshot = snapshotFn(); } catch (se) { snapshot = { snapshotError: String(se) }; }
  void dump.then((d) => fetch(CRASH_ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "detach", stage, at, summary, notes: ns, snapshot, code: codeStamp(), ...d }) }))
    .catch((e) => console.error("[crashlog] raport oderwania nieudany", e));
}

/** Uruchamia etap; wyjątek jest zapisywany, a etap pomijany (reszta klatki działa). Zwraca true, gdy etap się udał. */
export function guard(stage: string, fn: () => void): boolean {
  const outer = currentStage;
  currentStage = stage;
  worker?.postMessage({ stage });
  const t0 = performance.now();
  let ok = true;
  guardDepth++;
  try {
    fn();
  } catch (err) {
    ok = false;
    failedThisFrame++;
    report("error", stage, err);
  } finally {
    guardDepth--;
  }
  const ms = performance.now() - t0;
  stageMs.set(stage, (stageMs.get(stage) ?? 0) + ms);
  // Etap zagnieżdżony (np. „trafienie pocisku” wewnątrz „pociski”) jest w rozbiciu, ale do czasu etapów klatki liczy się tylko zewnętrzny:
  // wcześniej oba, więc „etapy gry” przekraczały odstęp między klatkami, a „reszta” wychodziła ujemna (do −460 ms, LOG-T5c).
  if (guardDepth === 0) topStageMs += ms;
  if (guardDepth > 0) { currentStage = outer; worker?.postMessage({ stage: outer }); }
  if (ms > SLOW_STAGE_MS) {
    // Treść błędu bez liczby: ten sam etap zgłasza się przy 1., 10., 100. razie, a gorsze zacięcie (≥ 2×) od razu.
    const prev = worstStage.get(stage) ?? 0;
    const grew = prev > 0 && ms >= 2 * prev;
    if (ms > prev) worstStage.set(stage, ms);
    report("slow", stage, new Error(`etap trwał ${ms.toFixed(0)} ms (próg ${SLOW_STAGE_MS} ms${ms > VERY_SLOW_STAGE_MS ? ", bardzo wolny" : ""})`), ms, { worstSoFarMs: Math.round(Math.max(prev, ms)), lastFrameStages: topStages(prevStages), thisFrameStages: topStages(stageMs, 14) }, `slow|${stage}`, grew || ms > VERY_SLOW_STAGE_MS * 2);
  }
  return ok;
}

const stageMs = new Map<string, number>();
/** Czas etapów najwyższego poziomu w tej klatce (bez zagnieżdżonych), do bilansu klatki. */
let topStageMs = 0;
let guardDepth = 0;
let prevStages = new Map<string, number>();
const worstStage = new Map<string, number>();
const topStages = (m: Map<string, number>, n = 6): Array<[string, number]> => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, +v.toFixed(1)]);

// --- zmiany świata długo po trafieniu/wybuchu ---
// Gracz widzi, że coś pęka, odpada albo znika dopiero po chwili. Każdy etap następstw woła `visibleChange`; gdy mija więcej niż
// `LATE_UPDATE_S` od ostatniego trafienia lub końca wybuchu, zgłaszamy to wraz z osią czasu poprzednich zmian.
let impactAt = 0;
let impactLabel = "";
let timeline: Array<{ t: number; stage: string; what: string }> = [];
const lateWorst = new Map<string, number>();
/** Trafienie albo koniec wybuchu: od tej chwili liczymy opóźnienie widocznych zmian. */
export function impactStarted(label: string): void {
  impactAt = performance.now();
  impactLabel = label;
  timeline = [];
}
/** Nowa scena: poprzednie trafienia nie liczą się już jako punkt odniesienia. */
export function clearImpact(): void { impactAt = 0; timeline = []; }
/** Świat zmienił się w sposób widoczny (kawałek odpadł, kruszenie, nowa siatka, usunięta wisząca bryła). */
export function visibleChange(stage: string, what: string, detail?: unknown): void {
  if (impactAt === 0) return;
  const dt = (performance.now() - impactAt) / 1000;
  if (dt > 60) return;
  timeline.push({ t: +dt.toFixed(2), stage, what });
  if (timeline.length > 40) timeline.shift();
  if (dt <= LATE_UPDATE_S) return;
  const prev = lateWorst.get(stage) ?? 0;
  const grew = prev > 0 && dt >= 2 * prev;
  if (dt > prev) lateWorst.set(stage, dt);
  report("late", stage, new Error(`${what}: ${dt.toFixed(2)} s po ${impactLabel}`), dt * 1000, { delayS: +dt.toFixed(2), after: impactLabel, what, timeline: timeline.slice(-14), ...(detail as object | undefined) }, `late|${stage}`, grew);
}

// --- pamięć ---
let heapAt = 0;
let heapPrev = 0;
function watchHeap(nowMs: number): void {
  if (nowMs - heapAt < 1000) return;
  heapAt = nowMs;
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  if (!mem) return;
  const mb = mem.usedJSHeapSize / 1048576;
  if (mb > HEAP_MAX_MB) onExtreme({ name: "pamięć: sterta JS [MB]", value: mb, lo: 0, hi: HEAP_MAX_MB, detail: { stages: topStages(prevStages) } });
  if (heapPrev > 0 && mb - heapPrev > HEAP_JUMP_MB) onExtreme({ name: "pamięć: przyrost sterty JS w ~1 s [MB]", value: mb - heapPrev, lo: 0, hi: HEAP_JUMP_MB, detail: { heapMB: Math.round(mb), lastFrameStages: topStages(prevStages) } });
  heapPrev = mb;
}

/** Początek klatki: sygnał życia dla watchdoga (z migawką stanu na wypadek zawieszenia). */
let lastFrameAt = 0;
let longTaskMs = 0;
let longTaskMax = 0;
export function frameStart(): void {
  frameNo++;
  failedThisFrame = 0;
  // Przerwa między klatkami bez długiego zadania na głównym wątku to nie zawieszenie gry: przeglądarka wstrzymała rAF (okno przysłonięte,
  // zrzut ekranu, oszczędzanie). Zapisujemy to osobno, żeby nie mylić z pętlą w kodzie (tam jest długie zadanie albo etap `slow`).
  const nowMs = performance.now();
  if (lastFrameAt > 0 && nowMs - lastFrameAt > 2000) {
    const busy = longTaskMax > 1000;
    note(`przerwa między klatkami ${(nowMs - lastFrameAt).toFixed(0)} ms; długie zadanie ${longTaskMax.toFixed(0)} ms (${busy ? "to był kod gry" : "przeglądarka wstrzymała klatki"}); widoczność ${document.visibilityState}, fokus ${document.hasFocus()}`);
  }
  if (lastFrameAt > 0 && nowMs - lastFrameAt <= 2000) {
    const gap = nowMs - lastFrameAt;
    perfFrame(nowMs, gap);
    // Rozbicie poprzedniej klatki: etapy gry (CPU) kontra reszta (GPU, vsync, GC, kod poza etapami).
    const sum = topStageMs;
    if (gap > SLOW_FRAME_MS) {
      const top = topStages(stageMs, 1)[0];
      const key = `frame|${top?.[0] ?? "—"}|${sum / gap > 0.6 ? "cpu" : "reszta"}`;
      const prev = worstFrame.get(key) ?? 0;
      const grew = prev > 0 && gap >= 2 * prev;
      if (gap > prev) worstFrame.set(key, gap);
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const heapNow = mem ? mem.usedJSHeapSize / 1048576 : 0;
      // Spadek sterty od początku poprzedniej klatki: GC w tej klatce (zwolniona ilość jest dolnym ograniczeniem, bo klatka też alokuje).
      const gcMB = mem && heapFramePrev > 0 && heapNow < heapFramePrev - 1 ? +(heapFramePrev - heapNow).toFixed(0) : 0;
      let extra: unknown = null;
      try { extra = frameExtraFn?.() ?? null; } catch { extra = null; }
      const gpuMs = (extra as { gpuMs?: number | null } | null)?.gpuMs;
      const why = sum / gap > 0.6 ? "winny kod gry" : gcMB > 0 ? `GC: sterta −${gcMB} MB` : typeof gpuMs === "number" && gpuMs > 0.6 * (gap - sum) ? `GPU ${gpuMs.toFixed(0)} ms` : "GPU / GC / przeglądarka";
      report("frame", top?.[0] ?? "—", new Error(`klatka ${gap.toFixed(0)} ms; etapy gry ${sum.toFixed(0)} ms, reszta ${(gap - sum).toFixed(0)} ms (${why})`), gap, {
        gapMs: +gap.toFixed(1), stagesMs: +sum.toFixed(1), otherMs: +(gap - sum).toFixed(1), topStages: topStages(stageMs), longTaskMaxMs: +longTaskMax.toFixed(0), heapMB: mem ? Math.round(heapNow) : null,
        gcMB, draw: extra,
      }, key, grew);
    }
  }
  {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    if (mem) heapFramePrev = mem.usedJSHeapSize / 1048576;
  }
  prevStages = new Map(stageMs);
  stageMs.clear();
  topStageMs = 0;
  watchHeap(nowMs);
  lastFrameAt = nowMs;
  longTaskMs = 0;
  longTaskMax = 0;
  let snap = "";
  try { snap = JSON.stringify(snapshotFn()); } catch { /* pomijamy */ }
  worker?.postMessage({ beat: true, frame: frameNo, snap, stage: "frame" });
}
/** Ile etapów tej klatki zgłosiło błąd. */
export const framesFailed = (): number => failedThisFrame;

const WORKER_SRC = `
let last = performance.now(), stage = "start", frame = 0, snap = "", paused = false, armed = false, reported = false, hangStart = 0, reportedStage = "";
const notes = [];
const url = __ENDPOINT__;
function send(body) { if (url) fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {}); }
onmessage = (e) => {
  const d = e.data;
  if (d.note) { notes.push(d.note); if (notes.length > ${MAX_NOTES}) notes.shift(); return; }
  if (d.pause !== undefined) { paused = d.pause; last = performance.now(); return; }
  if (d.stage) stage = d.stage;
  if (d.beat) {
    if (reported) send({ kind: "hang", stage: reportedStage, message: "gra wróciła po " + Math.round(performance.now() - hangStart) + " ms; zawieszenie było w etapie: " + reportedStage, count: 1, at: new Date().toISOString(), ms: performance.now() - hangStart, notes: notes.slice(-4) });
    armed = true; // ładowanie sceny przed pierwszą klatką trwa kilka sekund i nie jest zawieszeniem
    reported = false; frame = d.frame; snap = d.snap;
  }
  last = performance.now();
};
setInterval(() => {
  if (paused || reported || !armed) return;
  const idle = performance.now() - last;
  if (idle > ${HANG_MS}) {
    reported = true; reportedStage = stage; hangStart = last;
    let snapshot = null; try { snapshot = JSON.parse(snap); } catch (_) {}
    send({ kind: "hang", stage, message: "główny wątek stoi od " + Math.round(idle) + " ms w etapie: " + stage + " (klatka " + frame + ")", count: 1, at: new Date().toISOString(), ms: idle, snapshot, notes: notes.slice() });
  }
}, 500);
`;

/** Podłącza globalne handlery błędów i watchdog zawieszeń. Wołać raz, przed pierwszą klatką. */
/** Podłącza `extreme()` z core do logu (osobno, żeby dało się to sprawdzić bez DOM). */
export function connectExtremeLog(): void {
  setExtremeSink(onExtreme);
}

export function installCrashLog(): void {
  connectExtremeLog();
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longTaskMs += e.duration;
        longTaskMax = Math.max(longTaskMax, e.duration);
        // Długie zadanie poza etapami `guard` (GC, rysowanie po stronie przeglądarki, zdarzenia) też ma być widoczne w logu.
        if (e.duration > LONG_TASK_MS) report("slow", "długie zadanie", new Error(`zadanie głównego wątku ${e.duration.toFixed(0)} ms (próg ${LONG_TASK_MS} ms)`), e.duration, { lastStage: currentStage, lastFrameStages: topStages(prevStages) }, `longtask|${currentStage}`, e.duration > 500);
      }
    }).observe({ entryTypes: ["longtask"] });
  } catch { /* przeglądarka bez Long Tasks API */ }
  addEventListener("error", (e) => report("unhandled", currentStage, e.error ?? new Error(e.message)));
  addEventListener("unhandledrejection", (e) => report("unhandled", currentStage, e.reason));
  (window as unknown as Record<string, unknown>).__crashes = reports;
  try {
    const src = WORKER_SRC.replace("__ENDPOINT__", JSON.stringify(hasServer() ? new URL(CRASH_ENDPOINT, location.href).href : ""));
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    // Karta w tle nie rysuje klatek (rAF stoi), więc to nie jest zawieszenie.
    document.addEventListener("visibilitychange", () => worker?.postMessage({ pause: document.hidden }));
  } catch { worker = null; }
}
