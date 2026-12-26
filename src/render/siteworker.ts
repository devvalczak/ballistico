/** Web worker stanowisk doliny: `SiteHost` (docs/VALLEY.md). */
import { materialMap } from "../core";
import { SiteHost, type SiteCmd, type SiteResult } from "./sitehost";

interface Scope { onmessage: ((e: { data: SiteCmd }) => void) | null; postMessage(m: { result?: SiteResult; error?: string }, transfer: ArrayBuffer[]): void }
const ctx = self as unknown as Scope, host = new SiteHost(materialMap());
ctx.onmessage = (e) => {
  try {
    const transfer: ArrayBuffer[] = [], result = host.handle(e.data, transfer);
    if (result) ctx.postMessage({ result }, transfer);
  } catch (err) {
    ctx.postMessage({ error: `${e.data.t}: ${(err as Error)?.stack ?? String(err)}` }, []);
    if (e.data.t === "step") ctx.postMessage({ result: { sites: [], stepMs: 0 } }, []);
  }
};
