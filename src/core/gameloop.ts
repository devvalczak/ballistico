// Tryby gry: ile zombie, kiedy i czy wolno zejść niżej; podsumowanie i rekordy. Czyste. Balans: data/gameloop.json, fale: data/zombies.json.
import { LOOP_CFG, type GameMode, type LoopCfg } from "./inventory";

/** Liczba zombie w sektorze w trybie czyszczenia (sektor od 0). */
export const clearCount = (sector: number, cfg: LoopCfg = LOOP_CFG): number => Math.min(cfg.clear.max, cfg.clear.first + cfg.clear.perSector * sector);
/** Dodatkowa szansa na biegnące zombie z głębokością. */
export const depthRunChance = (base: number, sector: number, cfg: LoopCfg = LOOP_CFG): number => Math.min(cfg.depth.runChanceMax, base + cfg.depth.runChance * sector);

export interface RunResult { mode: GameMode; /** Najgłębszy sektor (od 1), fala, zabite, czas gry (s). */ sector: number; wave: number; kills: number; timeS: number }
export type Records = Partial<Record<GameMode, RunResult>>;
/** Lepszy wynik: w falach fala, w czyszczeniu głębokość; przy remisie zabite. */
export function better(a: RunResult, b: RunResult | undefined): boolean {
  if (!b) return true;
  const k = (r: RunResult) => (r.mode === "waves" ? r.wave : r.sector);
  return k(a) !== k(b) ? k(a) > k(b) : a.kills > b.kills;
}
export function parseRecords(raw: string | null): Records {
  try {
    const o = JSON.parse(raw ?? "{}") as Record<string, unknown>, out: Records = {};
    for (const mode of ["clear", "waves"] as const) {
      const r = o?.[mode] as Record<string, unknown> | undefined;
      if (r && (["sector", "wave", "kills", "timeS"] as const).every((k) => Number.isFinite(r[k]))) out[mode] = { mode, sector: r.sector as number, wave: r.wave as number, kills: r.kills as number, timeS: r.timeS as number };
    }
    return out;
  } catch { return {}; }
}
