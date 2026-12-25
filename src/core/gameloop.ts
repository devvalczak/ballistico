// Tryby gry: ile zombie, kiedy i czy wolno zejść niżej; podsumowanie i rekordy. Czyste. Balans: data/gameloop.json, fale: data/zombies.json.
import { LOOP_CFG, type Difficulty, type GameMode, type LoopCfg } from "./inventory";

/** Liczba zombie w sektorze w trybie czyszczenia (sektor od 0). */
export const clearCount = (sector: number, difficulty: Difficulty = "normal", cfg: LoopCfg = LOOP_CFG): number =>
  Math.max(1, Math.round(Math.min(cfg.clear.max, cfg.clear.first + cfg.clear.perSector * sector) * cfg.difficulty[difficulty].count));
/** Dodatkowa szansa na biegnące zombie z głębokością. */
export const depthRunChance = (base: number, sector: number, difficulty: Difficulty = "normal", cfg: LoopCfg = LOOP_CFG): number =>
  Math.max(0, Math.min(cfg.depth.runChanceMax, base + cfg.depth.runChance * sector) + cfg.difficulty[difficulty].run);
/** Etap gry, od którego zależy dostępna broń: głębokość, a w falach także liczba odpartych fal. */
export const gameTier = (sector: number, wavesDone: number, cfg: LoopCfg = LOOP_CFG): number => sector + Math.floor(wavesDone / cfg.wavesPerTier);

export interface RunResult { mode: GameMode; /** Mapa (baza) i trudność; bez nich: lochy, normalny (zapisy sprzed 2026-12-25). */ map?: string; difficulty?: Difficulty; /** Najgłębszy sektor (od 1), fala, zabite, czas gry (s). */ sector: number; wave: number; kills: number; timeS: number }
export type Records = Record<string, RunResult>;
/** Klucz rekordu: osobny dla trybu, mapy i trudności. */
export const recordKey = (r: Pick<RunResult, "mode" | "map" | "difficulty">): string =>
  (r.map ?? "dungeon") === "dungeon" && (r.difficulty ?? "normal") === "normal" ? r.mode : `${r.map ?? "dungeon"}:${r.mode}:${r.difficulty ?? "normal"}`;
/** Lepszy wynik: w falach fala, w czyszczeniu głębokość; przy remisie zabite. */
export function better(a: RunResult, b: RunResult | undefined): boolean {
  if (!b) return true;
  const k = (r: RunResult) => (r.mode === "waves" ? r.wave : r.sector);
  return k(a) !== k(b) ? k(a) > k(b) : a.kills > b.kills;
}
export function parseRecords(raw: string | null): Records {
  try {
    const o = JSON.parse(raw ?? "{}") as Record<string, Record<string, unknown>> | null, out: Records = {};
    for (const [k, r] of Object.entries(o ?? {})) {
      const mode = k.split(":")[k.includes(":") ? 1 : 0];
      if ((mode !== "clear" && mode !== "waves") || !r || !(["sector", "wave", "kills", "timeS"] as const).every((q) => Number.isFinite(r[q]))) continue;
      out[k] = { ...(r as unknown as RunResult), mode };
    }
    return out;
  } catch { return {}; }
}
