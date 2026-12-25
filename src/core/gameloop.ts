// Tryby gry: ile zombie, kiedy i czy wolno zejść niżej; podsumowanie i rekordy. Czyste. Balans: data/gameloop.json, fale: data/zombies.json.
import { LOOP_CFG, type Difficulty, type GameMode, type LoopCfg } from "./inventory";

/** Liczba zombie w sektorze w trybie czyszczenia (sektor od 0). */
export const clearCount = (sector: number, difficulty: Difficulty = "normal", cfg: LoopCfg = LOOP_CFG): number =>
  Math.max(1, Math.round(Math.min(cfg.clear.max, cfg.clear.first + cfg.clear.perSector * sector) * cfg.difficulty[difficulty].count));
/** Ile nieświadomych zombie stoi w sektorze na starcie w danym trybie (bez celu polowania; w falach żadne). */
export function placedCount(mode: GameMode, sector: number, difficulty: Difficulty = "normal", cfg: LoopCfg = LOOP_CFG): number {
  if (mode === "clear") return clearCount(sector, difficulty, cfg);
  if (mode === "waves" || mode === "deathmatch") return 0;
  const c = cfg[mode];
  return Math.max(1, Math.round(Math.min(c.max, c.first + c.perSector * sector) * cfg.difficulty[difficulty].count));
}
/** Pościg w trybie ucieczki: po `headS` wypuszcza ścigających, coraz gęściej. Czysty. */
export class PursuitDirector {
  t = 0;
  private next = 0;
  constructor(private factor = 1, private cfg: LoopCfg["escape"] = LOOP_CFG.escape) {}
  /** Sekundy do początku pościgu (0 = trwa). */
  get headLeft(): number { return Math.max(0, this.cfg.headS - this.t); }
  reset(): void { this.t = 0; this.next = 0; }
  /** Zwraca true, gdy ma się pojawić kolejny ścigający. */
  step(dt: number, alive: number): boolean {
    this.t += dt;
    if (this.headLeft > 0 || (this.next -= dt) > 0 || alive >= this.cfg.maxAlive) return false;
    const k = Math.min(1, (this.t - this.cfg.headS) / this.cfg.rampS), [a, b] = this.cfg.gapS;
    this.next = (a! + (b! - a!) * k) / this.factor;
    return true;
  }
}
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
/** Lepszy wynik: w falach fala, w pozostałych głębokość; przy remisie zabite. */
export function better(a: RunResult, b: RunResult | undefined): boolean {
  if (!b) return true;
  if (a.mode === "deathmatch") return a.kills !== b.kills ? a.kills > b.kills : a.timeS < b.timeS; // więcej zabić, przy remisie szybciej
  const k = (r: RunResult) => (r.mode === "waves" ? r.wave : r.sector);
  return k(a) !== k(b) ? k(a) > k(b) : a.kills > b.kills;
}
export function parseRecords(raw: string | null): Records {
  try {
    const o = JSON.parse(raw ?? "{}") as Record<string, Record<string, unknown>> | null, out: Records = {};
    for (const [k, r] of Object.entries(o ?? {})) {
      const mode = k.split(":")[k.includes(":") ? 1 : 0];
      if (!mode || !Object.hasOwn(LOOP_CFG.modes, mode) || !r || !(["sector", "wave", "kills", "timeS"] as const).every((q) => Number.isFinite(r[q]))) continue;
      out[k] = { ...(r as unknown as RunResult), mode: mode as GameMode };
    }
    return out;
  } catch { return {}; }
}
