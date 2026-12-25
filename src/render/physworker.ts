/** Web worker fizyki brył (docs/PHYSICS-WORKER.md, F1): `PhysicsHost` na lustrze pola świata; polecenia z `physclient.ts`, wynik kroku z powrotem. */
import { materialMap } from "../core";
import { PhysicsHost } from "./physhost";
import type { PhysCmd, PhysStepResult } from "./physproto";

interface WorkerScope {
  onmessage: ((e: { data: PhysCmd }) => void) | null;
  postMessage(msg: { result?: PhysStepResult; error?: string; stack?: string }, transfer: ArrayBuffer[]): void;
}
const ctx = self as unknown as WorkerScope;
const host = new PhysicsHost(materialMap(), true);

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
};
