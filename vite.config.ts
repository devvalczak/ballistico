import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Dev: zgłoszenia błędów z gry (src/render/crashlog.ts) zapisujemy jako logs/crash-*.json. */
function crashLog(): Plugin {
  let n = 0;
  return {
    name: "crashlog",
    configureServer(server) {
      const dir = join(server.config.root, "logs");
      server.middlewares.use("/__crashlog", (req, res) => {
        if (req.method !== "POST") { res.statusCode = 405; res.end(); return; }
        let body = "";
        req.on("data", (c) => { body += c; if (body.length > 64_000_000) req.destroy(); }); // zrzut do odtworzenia (replay) bywa duży
        req.on("end", () => {
          try {
            mkdirSync(dir, { recursive: true });
            const r = JSON.parse(body) as { kind?: string; stage?: string };
            const kind = String(r.kind ?? "x").replace(/[^a-z]/g, "");
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const name = `crash-${stamp}-${String(n++).padStart(3, "0")}-${kind}.json`;
            writeFileSync(join(dir, name), kind === "replay" || kind === "detach" ? body : JSON.stringify(r, null, 2)); // zrzuty z polem: bez formatowania
            server.config.logger.warn(`[crashlog] ${kind} @ ${r.stage} → logs/${name}`);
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
