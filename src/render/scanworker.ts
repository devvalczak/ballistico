/** Web worker analizy przekrojów po udarze (`world/scanjob.ts`): dostaje migawkę pola ciała, odsyła przekroje (punkty kawałków przenoszone). */
import { materialMap } from "../core";
import { runScan, type ScanRequest } from "../world/scanjob";
import type { Section } from "../world/structure";

interface WorkerScope {
  onmessage: ((e: { data: ScanRequest }) => void) | null;
  postMessage(msg: { key: number; sections: Section[] | null; ms: number; error?: string }, transfer: ArrayBuffer[]): void;
}
const ctx = self as unknown as WorkerScope;
const mats = materialMap();

ctx.onmessage = (e) => {
  const t0 = performance.now();
  try {
    const sections = runScan(e.data, mats);
    ctx.postMessage({ key: e.data.key, sections, ms: performance.now() - t0 }, sections.map((s) => s.points.buffer as ArrayBuffer));
  } catch (err) {
    ctx.postMessage({ key: e.data.key, sections: null, ms: performance.now() - t0, error: String(err) }, []);
  }
};
