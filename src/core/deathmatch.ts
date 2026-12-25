// Przebieg meczu deathmatch: punkty, odrodzenia, limit zabić i czasu. Czyste; postaci i strzelanie: render/deathmatch.ts. Balans: data/deathmatch.json.
import { DM_CFG, type DeathmatchCfg } from "./shooter";
import type { Difficulty } from "./inventory";
import { LOOP_CFG } from "./inventory";

/** Zawodnik; id 0 = gracz. `respawn` > 0: nie żyje, wraca za tyle sekund; `safe`: ochrona po odrodzeniu (s). */
export interface Fighter { id: number; /** Drużyna (0 = gracza); bez drużyn każdy ma własną. */ team: number; name: string; kills: number; deaths: number; alive: boolean; respawn: number; safe: number }
export interface FeedLine { killer: string | null; victim: string; how: string; t: number }

/** Ilu przeciwników przy danej trudności. */
export const botCount = (d: Difficulty, cfg: DeathmatchCfg = DM_CFG): number => Math.max(1, Math.round(cfg.match.bots * LOOP_CFG.difficulty[d].count));

export class Match {
  readonly fighters: Fighter[];
  timeLeft: number;
  feed: FeedLine[] = [];
  /** `teams`: pierwsi `perSide − 1` przeciwników gra z graczem. */
  constructor(bots: number, rng: () => number, private cfg: DeathmatchCfg = DM_CFG, readonly teams = false) {
    const names = [...cfg.names];
    this.fighters = [{ id: 0, team: 0, name: "Ty", kills: 0, deaths: 0, alive: true, respawn: 0, safe: cfg.match.protectS }];
    for (let i = 1; i <= bots; i++) {
      const name = names.length ? names.splice(Math.floor(rng() * names.length), 1)[0]! : `Bot ${i}`;
      this.fighters.push({ id: i, team: !teams ? i : i < cfg.teams.perSide ? 0 : 1, name, kills: 0, deaths: 0, alive: false, respawn: 0.01, safe: 0 });
    }
    this.timeLeft = cfg.match.timeS;
  }
  get over(): boolean { return this.timeLeft <= 0 || (this.teams ? Math.max(this.score(0), this.score(1)) >= this.limit : this.fighters.some((f) => f.kills >= this.limit)); }
  get limit(): number { return this.teams ? this.cfg.teams.killLimit : this.cfg.match.killLimit; }
  score(team: number): number { return this.fighters.reduce((s, f) => s + (f.team === team ? f.kills : 0), 0); }
  /** Swój (nie on sam): pociski i granaty go nie ranią. */
  friendly(a: number, b: number): boolean { return a !== b && this.fighters[a]?.team === this.fighters[b]?.team; }
  /** Kolejność: zabicia, potem mniej śmierci; przy pełnym remisie gracz wyżej. */
  ranking(): Fighter[] { return [...this.fighters].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id); }
  /** Miejsce gracza; w drużynach 1 = wygrana albo remis, 2 = przegrana. */
  get place(): number { return this.teams ? (this.score(0) >= this.score(1) ? 1 : 2) : this.ranking().findIndex((f) => f.id === 0) + 1; }
  /** Śmierć zawodnika. Zabójca dostaje punkt, chyba że zabił sam siebie albo zginął bez sprawcy (null). */
  kill(victim: number, killer: number | null, how: string): void {
    const v = this.fighters[victim]!, k = killer === null || killer === victim ? null : this.fighters[killer] ?? null;
    if (!v.alive || this.over) return;
    v.alive = false; v.deaths++; v.respawn = this.cfg.match.respawnS;
    if (k) k.kills++;
    this.feed.unshift({ killer: k?.name ?? null, victim: v.name, how, t: 6 });
    this.feed.length = Math.min(this.feed.length, this.cfg.match.feed);
  }
  /** Zwraca zawodników, którzy mają się teraz odrodzić (`revive` po ustawieniu ich na mapie). */
  step(dt: number): Fighter[] {
    if (this.over) return [];
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    for (const l of this.feed) l.t -= dt;
    this.feed = this.feed.filter((l) => l.t > 0);
    const out: Fighter[] = [];
    for (const f of this.fighters) {
      if (f.alive) f.safe = Math.max(0, f.safe - dt);
      else if ((f.respawn = Math.max(0, f.respawn - dt)) === 0) out.push(f);
    }
    return out;
  }
  revive(id: number): void { const f = this.fighters[id]!; f.alive = true; f.respawn = 0; f.safe = this.cfg.match.protectS; }
}

/** Miejsce odrodzenia: najdalej od najbliższego żywego przeciwnika; punkty na widoku (`exposed`) tylko z braku innych. */
export function pickSpawn<P extends { x: number; z: number }>(spots: readonly P[], foes: ReadonlyArray<{ x: number; z: number }>, exposed: (p: P) => boolean, rng: () => number): P | null {
  let best: P | null = null, bk = -Infinity;
  for (const p of spots) {
    const near = foes.reduce((m, f) => Math.min(m, Math.hypot(f.x - p.x, f.z - p.z)), 30), k = near + 3 * rng() - (exposed(p) ? 20 : 0);
    if (k > bk) { bk = k; best = p; }
  }
  return best;
}
