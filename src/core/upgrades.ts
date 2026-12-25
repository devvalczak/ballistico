// Ulepszenia gracza: co wybrał i jak to zmienia wartości. Czyste. Balans: data/upgrades.json. Nie dotyczą balistyki ani materiałów.
import cfgJson from "../../data/upgrades.json";

export type Stat = "maxHp" | "absorb" | "reload" | "recoil" | "steps" | "sight" | "medkit" | "carry";
export interface Upgrade { id: string; name: string; hint: string; stat: Stat; add?: number; mul?: number; max: number }
export const UPGRADES = cfgJson.list as readonly Upgrade[];
export const UPGRADE_CFG = { offer: cfgJson.offer, everyWaves: cfgJson.everyWaves };

export class Perks {
  private levels = new Map<string, number>();
  level(id: string): number { return this.levels.get(id) ?? 0; }
  get count(): number { let n = 0; for (const v of this.levels.values()) n += v; return n; }
  reset(): void { this.levels.clear(); }
  /** `base` po wszystkich ulepszeniach tej cechy. */
  value(stat: Stat, base: number): number {
    for (const u of UPGRADES) if (u.stat === stat) base = base * (u.mul ?? 1) ** this.level(u.id) + (u.add ?? 0) * this.level(u.id);
    return base;
  }
  take(id: string): boolean {
    const u = UPGRADES.find((q) => q.id === id);
    if (!u || this.level(id) >= u.max) return false;
    this.levels.set(id, this.level(id) + 1);
    return true;
  }
  /** Losowe, różne ulepszenia, których można jeszcze wziąć. */
  offer(rng: () => number, n = UPGRADE_CFG.offer): Upgrade[] {
    const free = UPGRADES.filter((u) => this.level(u.id) < u.max), out: Upgrade[] = [];
    while (out.length < n && free.length) out.push(free.splice(Math.floor(rng() * free.length), 1)[0]!);
    return out;
  }
}
