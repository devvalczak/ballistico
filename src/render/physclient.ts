/**
 * Klient fizyki brył w workerze (docs/PHYSICS-WORKER.md, F1): wysyła polecenia `FragmentSystem` w trybie lalki (`link`) i co klatkę zleca
 * krok. Naraz w drodze jest najwyżej jeden krok: gdy worker nie nadąża, czas klatek się sumuje (krok dostaje dłuższe dt, a budżet kroków
 * w workerze, `stepBudgetMs`, decyduje o tempie). Wynik stosuje się na początku następnej klatki: pozy są o jedną klatkę za symulacją.
 */
import type { FragmentSystem } from "./fragments";
import type { DensityField } from "../world/field";
import { snapshotField } from "../world/scanjob";
import type { PhysCmd, PhysStepResult } from "./physproto";

const SLOW_APPLY_MS = 20;

export class PhysicsClient {
  private worker: Worker;
  private inFlight = false;
  private pendingDt = 0;
  private ready: PhysStepResult | null = null;
  /** Czas kroku w workerze (ms, ostatni) i opóźnienie odpowiedzi (ms, od zlecenia do przyjścia). */
  stepMs = 0;
  latencyMs = 0;
  private sentAt = 0;
  /** Wynik kroku zleconego przed `init` (stary świat) jest odrzucany. */
  private drop = false;
  /** Błędy z workera (etap i komunikat): `main.ts` kieruje je do crashlogu. */
  onError: ((message: string, stack?: string) => void) | null = null;
  /** Wolne przyjęcie wyniku kroku (> `SLOW_APPLY_MS`): `main.ts` zapisuje okruszek z rozbiciem wg rodzaju zdarzenia. */
  onSlowApply: ((ms: number, timing: FragmentSystem["lastApplyTiming"]) => void) | null = null;

  private constructor() {
    this.worker = new Worker(new URL("./physworker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<{ result?: PhysStepResult; error?: string; stack?: string }>) => {
      if (e.data.error) this.onError?.(e.data.error, e.data.stack);
      if (e.data.result) {
        if (this.drop) { this.drop = false; this.inFlight = false; return; }
        this.ready = e.data.result;
        this.inFlight = false;
        this.stepMs = e.data.result.stepMs;
        this.latencyMs = performance.now() - this.sentAt;
      }
    };
  }

  static create(): PhysicsClient | null {
    if (typeof Worker === "undefined") return null;
    try { return new PhysicsClient(); } catch { return null; }
  }

  send(cmd: PhysCmd, transfer: ArrayBuffer[] = []): void {
    this.worker.postMessage(cmd, transfer);
  }

  /** Nowe pole świata (start, zmiana sceny): worker zaczyna od zera, wynik kroku w drodze jest nieaktualny. */
  init(field: DensityField, sys: FragmentSystem, stepBudgetMs: number): void {
    const snap = snapshotField(field);
    const tr = [snap.density.buffer, snap.material.buffer] as ArrayBuffer[];
    if (snap.grain) tr.push(snap.grain.buffer as ArrayBuffer);
    if (snap.damage) tr.push(snap.damage.buffer as ArrayBuffer);
    this.send({ t: "init", field: snap, stepHz: sys.stepHz, substeps: sys.substeps, stepBudgetMs }, tr);
    sys.linkResend();
    this.ready = null;
    this.pendingDt = 0;
    this.drop = this.inFlight;
  }

  /** Co klatkę: stosuje gotowy wynik kroku i zleca następny (albo odkłada czas, gdy poprzedni jeszcze trwa). */
  frame(sys: FragmentSystem, dt: number, viewer: { x: number; y: number; z: number } | null): void {
    const r = this.ready;
    this.ready = null;
    if (r) {
      const t0 = performance.now();
      sys.applyStep(r.events, r.poses, r.clock);
      sys.applyExtra(r);
      const ms = performance.now() - t0;
      if (ms > SLOW_APPLY_MS) this.onSlowApply?.(ms, sys.lastApplyTiming);
    }
    sys.smoothStep(dt);
    this.pendingDt += dt;
    if (this.inFlight || this.pendingDt <= 0) return;
    this.inFlight = true;
    this.sentAt = performance.now();
    this.send({ t: "step", dt: this.pendingDt, viewer: viewer ? [viewer.x, viewer.y, viewer.z] : null });
    this.pendingDt = 0;
  }

  dispose(): void { this.worker.terminate(); }
}
