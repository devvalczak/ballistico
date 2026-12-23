import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Dev: zgłoszenia błędów z gry (src/render/crashlog.ts) zapisujemy jako logs/crash-*.json. */
function crashLog(): Plugin {
  let n = 0;
  let root = process.cwd();
  /**
   * Wersja kodu w karcie: każdy moduł z src/ zapisuje przy przekształceniu czas modyfikacji swojego pliku (`globalThis.__codeStamp`),
   * a zgłoszenie niesie te znaczniki (`code`). Serwer porównuje je z bieżącymi plikami: moduł starszy niż plik = karta na starym kodzie
   * (nieodświeżona albo z pamięci podręcznej), więc zgłoszenie nie dotyczy bieżącej wersji (`codeCheck`).
   */
  const codeCheck = (code: unknown): { modules: number; stale: string[] } | null => {
    if (!code || typeof code !== "object") return null;
    const stale: string[] = [];
    let modules = 0;
    for (const [rel, t] of Object.entries(code as Record<string, number>)) {
      modules++;
      try { if (statSync(join(root, rel)).mtimeMs > t + 1) stale.push(rel); } catch { stale.push(`${rel} (brak pliku)`); }
    }
    return { modules, stale };
  };
  return {
    name: "crashlog",
    apply: "serve",
    configResolved(c) { root = c.root; },
    transform(src, id) {
      const file = id.split("?")[0]!;
      if (!/\/src\/.*\.ts$/.test(file) || file.includes("/node_modules/")) return null;
      let t = 0;
      try { t = statSync(file).mtimeMs; } catch { return null; }
      return { code: `${src}\n;(globalThis.__codeStamp ??= {})[${JSON.stringify(relative(root, file))}] = ${t};\n`, map: null };
    },
    configureServer(server) {
      const dir = join(server.config.root, "logs");
      server.middlewares.use("/__crashlog", (req, res) => {
        if (req.method !== "POST") { res.statusCode = 405; res.end(); return; }
        let body = "";
        req.on("data", (c) => { body += c; if (body.length > 64_000_000) req.destroy(); }); // zrzut do odtworzenia (replay) bywa duży
        req.on("end", () => {
          try {
            mkdirSync(dir, { recursive: true });
            const r = JSON.parse(body) as { kind?: string; stage?: string; code?: unknown; codeCheck?: unknown };
            const cc = codeCheck(r.code);
            delete r.code;
            if (cc) r.codeCheck = cc;
            const kind = String(r.kind ?? "x").replace(/[^a-z]/g, "");
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const name = `crash-${stamp}-${String(n++).padStart(3, "0")}-${kind}.json`;
            writeFileSync(join(dir, name), kind === "replay" || kind === "detach" ? JSON.stringify(r) : JSON.stringify(r, null, 2)); // zrzuty z polem: bez formatowania
            server.config.logger.warn(`[crashlog] ${kind} @ ${r.stage} → logs/${name}${cc?.stale.length ? ` (KARTA NA STARYM KODZIE: ${cc.stale.slice(0, 3).join(", ")}${cc.stale.length > 3 ? ", …" : ""})` : ""}`);
            res.statusCode = 204;
          } catch {
            res.statusCode = 400;
          }
          res.end();
        });
      });
    },
  };
}

// BASE_PATH ustawia CI (GitHub Pages: /ballistico/); lokalnie "/".
export default defineConfig({ base: process.env.BASE_PATH ?? "/", plugins: [crashLog()] });
