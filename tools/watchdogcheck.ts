// Sprawdza źródło watchdoga z src/render/crashlog.ts w izolowanym kontekście (bez przeglądarki): sygnał życia, potem cisza → zgłoszenie.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../src/render/crashlog.ts", import.meta.url), "utf8");
const m = /const WORKER_SRC = `([\s\S]*?)`;\n/.exec(src)!;
const code = m[1]!.replace(/\$\{MAX_NOTES\}/g, "40").replace(/\$\{HANG_MS\}/g, "2500").replace("__ENDPOINT__", JSON.stringify("http://x/__crashlog"));
const sent: Array<Record<string, unknown>> = [];
const ctx: Record<string, unknown> = {
  performance, setInterval, JSON, Math, Date,
  fetch: (_u: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return Promise.resolve(); },
};
vm.createContext(ctx);
vm.runInContext(code, ctx);
const on = (d: unknown) => (ctx.onmessage as (e: { data: unknown }) => void)({ data: d });
on({ note: "strzał RPG" });
on({ beat: true, frame: 7, snap: JSON.stringify({ shots: 2 }), stage: "frame" });
on({ stage: "front wybuchu" });
setTimeout(() => {
  console.log("po 3,4 s ciszy zgłoszeń:", sent.length, JSON.stringify(sent[0]));
  on({ beat: true, frame: 8, snap: "{}", stage: "frame" });
  console.log("po powrocie:", sent.length, String(sent[1]?.message));
  on({ pause: true });
  setTimeout(() => { console.log("pauza (karta w tle): zgłoszeń nadal", sent.length); process.exit(0); }, 3200);
}, 3400);
