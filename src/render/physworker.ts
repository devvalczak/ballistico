/** Web worker fizyki brył (docs/PHYSICS-WORKER.md, F1): `PhysicsHost` na lustrze pola świata; polecenia z `physclient.ts`, wynik kroku z powrotem. */
import { materialMap } from "../core";
import { PhysicsHost } from "./physhost";
import type { PanelMsg, PhysCmd, PhysStepResult } from "./physproto";

interface WorkerScope {
  onmessage: ((e: { data: PhysCmd }) => void) | null;
  postMessage(msg: { result?: PhysStepResult; panels?: PanelMsg; error?: string; stack?: string }, transfer: ArrayBuffer[]): void;
}
const ctx = self as unknown as WorkerScope;
const host = new PhysicsHost(materialMap(), true);

/** Analiza paneli w przerwach między poleceniami: plaster, potem kolej na wiadomości (krok fizyki czeka najwyżej jeden plaster). */
const PANEL_SLICE_MS = 4;
const idle = new MessageChannel();
let queued = false;
const pump = (): void => { if (!queued && host.panelsPending) { queued = true; idle.port2.postMessage(0); } };
idle.port1.onmessage = () => {
  queued = false;
  const transfer: ArrayBuffer[] = [], panels = host.panelSlice(PANEL_SLICE_MS, transfer);
  if (panels) ctx.postMessage({ panels }, transfer);
  pump();
};

ctx.onmessage = (e) => {
  try {
    const transfer: ArrayBuffer[] = [];
    const result = host.handle(e.data, transfer);
    if (result) ctx.postMessage({ result }, transfer);
  } catch (err) {
    const x = err as Error;
    ctx.postMessage({ error: `${e.data.t}: ${x?.message ?? String(err)}`, stack: x?.stack }, []);
    // Krok, który rzucił, i tak musi oddać wynik, inaczej klient czeka bez końca.
    if (e.data.t === "step") ctx.postMessage({ result: { events: [], poses: new Float64Array(0), stepMs: 0, stats: null } }, []);
  }
  pump();
};
