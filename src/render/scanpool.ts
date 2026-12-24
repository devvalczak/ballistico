/**
 * Worker analizy przekrojów po udarze (`render/scanworker.ts`) dla `FragmentSystem.scanRemote`: jedno zlecenie naraz w kolejności (wyniki stosują się
 * po kolei), bez workera (brak `Worker`) zwraca null i analiza idzie w plastrach w głównym wątku.
 */
import { requestTransfer, type ScanRequest } from "../world/scanjob";
import type { Section } from "../world/structure";

export class ScanWorker {
  private worker: Worker;
  private pending = new Map<number, { resolve: (s: Section[]) => void; reject: (e: Error) => void }>();
  /** Czas analiz w workerze (ms) i liczba zleceń od ostatniego odczytu (`take`). */
  ms = 0;
  jobs = 0;

  private constructor() {
    this.worker = new Worker(new URL("./scanworker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<{ key: number; sections: Section[] | null; ms: number; error?: string }>) => {
      const p = this.pending.get(e.data.key);
      this.pending.delete(e.data.key);
      this.ms += e.data.ms;
      this.jobs++;
      if (!p) return;
      if (e.data.sections) p.resolve(e.data.sections);
      else p.reject(new Error(e.data.error ?? "analiza w workerze nie powiodła się"));
    };
    this.worker.onerror = () => {
      for (const p of this.pending.values()) p.reject(new Error("worker analizy przekrojów"));
      this.pending.clear();
    };
  }

  static create(): ScanWorker | null {
    if (typeof Worker === "undefined") return null;
    try { return new ScanWorker(); } catch { return null; }
  }

  scan(req: ScanRequest): Promise<Section[]> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.key, { resolve, reject });
      this.worker.postMessage(req, requestTransfer(req));
    });
  }

  /** Liczba zleceń w drodze (diagnostyka). */
  get inFlight(): number { return this.pending.size; }
}
