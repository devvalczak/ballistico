// Zapasy gracza (amunicja według kalibru, granaty, apteczki, pancerz) i przedmioty do podniesienia. Czyste; balans: data/gameloop.json.
import cfgJson from "../../data/gameloop.json";

export type ItemKind = "ammo" | "medkit" | "grenade" | "armor";
export interface Item { id: number; kind: ItemKind; caliber?: string; amount: number; x: number; y: number; z: number }
export interface AmmoItemCfg { pickup: number; max: number; weight: number }
export interface LoopCfg {
  modes: Record<GameMode, { name: string; hint: string }>;
  clear: { first: number; perSector: number; max: number; asleep: number; awayM: number };
  depth: { runChance: number; runChanceMax: number; wavePerSector: number };
  start: { ammo: Record<string, number>; grenades: number; medkits: number; armor: number };
  ammo: Record<string, AmmoItemCfg>;
  medkit: { hp: number; max: number; useS: number };
  grenade: { pickup: number; max: number };
  armor: { plate: number; max: number; absorb: number };
  loot: { weights: Record<ItemKind, number>; chance: number; richChance: number; scarcity: number; minScarcity: number; dropChance: number; perWave: number; pickupM: number };
}
export type GameMode = "clear" | "waves";
export const LOOP_CFG: LoopCfg = cfgJson;

export class Inventory {
  private ammo = new Map<string, number>();
  grenades = 0; medkits = 0; armor = 0;
  /** Pozostały czas użycia apteczki (s); 0 = nie leczy się. */
  healLeft = 0;
  constructor(private cfg: LoopCfg = LOOP_CFG) { this.reset(); }

  reset(): void {
    const s = this.cfg.start;
    this.ammo = new Map(Object.entries(s.ammo));
    this.grenades = s.grenades; this.medkits = s.medkits; this.armor = s.armor; this.healLeft = 0;
  }
  reserve(caliber: string): number { return this.ammo.get(caliber) ?? 0; }
  /** Bierze z zapasu do magazynka najwyżej `n` sztuk; zwraca, ile było. */
  take(caliber: string, n: number): number {
    const have = this.reserve(caliber), k = Math.max(0, Math.min(have, n));
    this.ammo.set(caliber, have - k);
    return k;
  }
  /** Podnosi, ile się zmieści; zwraca liczbę zabranych sztuk (0 = pełno, przedmiot zostaje). Reszta zostaje w `it.amount`. */
  pick(it: Item): number {
    const c = this.cfg, fit = (have: number, max: number): number => Math.max(0, Math.min(it.amount, max - have));
    let n = 0;
    if (it.kind === "ammo") { n = fit(this.reserve(it.caliber!), c.ammo[it.caliber!]?.max ?? 0); this.ammo.set(it.caliber!, this.reserve(it.caliber!) + n); }
    else if (it.kind === "medkit") this.medkits += n = fit(this.medkits, c.medkit.max);
    else if (it.kind === "grenade") this.grenades += n = fit(this.grenades, c.grenade.max);
    else this.armor += n = fit(this.armor, c.armor.max);
    it.amount -= n;
    return n;
  }
  /** Obrażenia po pancerzu: pochłania część i tyle samo się zużywa; reszta przechodzi. */
  absorb(damage: number): number {
    const k = Math.min(this.armor, damage * this.cfg.armor.absorb);
    this.armor -= k;
    return damage - k;
  }
  /** Zaczyna leczenie apteczką. */
  startHeal(hp: number, maxHp: number): boolean {
    if (this.healLeft > 0 || this.medkits <= 0 || hp <= 0 || hp >= maxHp) return false;
    this.healLeft = this.cfg.medkit.useS;
    return true;
  }
  /** Zwraca punkty życia oddane w tym kroku (raz, na końcu użycia). */
  stepHeal(dt: number): number {
    if (this.healLeft <= 0 || (this.healLeft -= dt) > 0) return 0;
    this.healLeft = 0; this.medkits--;
    return this.cfg.medkit.hp;
  }
}

/** Punkt, w którym może leżeć przedmiot (na podłożu); `rich` = lepsze miejsce. */
export interface LootPoint { x: number; y: number; z: number; rich: boolean }

function weighted<K extends string>(w: ReadonlyArray<readonly [K, number]>, rng: () => number): K {
  let r = rng() * w.reduce((a, [, v]) => a + v, 0);
  for (const [k, v] of w) if ((r -= v) < 0) return k;
  return w[w.length - 1]![0];
}
export function rollItem(id: number, at: { x: number; y: number; z: number }, rng: () => number, cfg: LoopCfg = LOOP_CFG): Item {
  const kind = weighted(Object.entries(cfg.loot.weights) as Array<[ItemKind, number]>, rng), p = { id, kind, x: at.x, y: at.y, z: at.z };
  if (kind !== "ammo") return { ...p, amount: kind === "armor" ? cfg.armor.plate : kind === "grenade" ? cfg.grenade.pickup : 1 };
  const caliber = weighted(Object.entries(cfg.ammo).map(([k, v]) => [k, v.weight] as const), rng);
  return { ...p, caliber, amount: cfg.ammo[caliber]!.pickup };
}
/** Jak skąpe są zapasy w tym sektorze (1 = pełne szanse). */
export const scarcity = (sector: number, cfg: LoopCfg = LOOP_CFG): number => Math.max(cfg.loot.minScarcity, cfg.loot.scarcity ** sector);
/** Przedmioty sektora: ten sam rng (z ziarna sektora) daje te same łupy. */
export function rollLoot(points: readonly LootPoint[], sector: number, rng: () => number, nextId: () => number, cfg: LoopCfg = LOOP_CFG): Item[] {
  const s = scarcity(sector, cfg), out: Item[] = [];
  for (const p of points) {
    const hit = rng() < (p.rich ? cfg.loot.richChance : cfg.loot.chance) * s, it = rollItem(0, p, rng, cfg);
    if (hit) out.push({ ...it, id: nextId() });
  }
  return out;
}
