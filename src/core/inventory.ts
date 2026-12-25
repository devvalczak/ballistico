// Zapasy gracza (amunicja według kalibru, granaty, apteczki, pancerz) i przedmioty do podniesienia. Czyste; balans: data/gameloop.json.
import cfgJson from "../../data/gameloop.json";
import { WEAPONS } from "./data";
import { Perks } from "./upgrades";

export type ItemKind = "ammo" | "medkit" | "grenade" | "armor" | "weapon" | "key";
type SupplyKind = Exclude<ItemKind, "weapon" | "key">;
export type Difficulty = "easy" | "normal" | "hard";
export interface DifficultyCfg { name: string; hint: string; count: number; damage: number; detect: number; loot: number; run: number }
/** `caliber`: amunicja albo kaliber leżącej broni; `weapon`: jej id z `weapons.json`. */
export interface Item { id: number; kind: ItemKind; caliber?: string; weapon?: string; /** Obrót (rad); brak = dowolny. */ yaw?: number; amount: number; x: number; y: number; z: number }
export interface AmmoItemCfg { pickup: number; max: number; weight: number }
export interface LoopCfg {
  modes: Record<GameMode, { name: string; hint: string }>;
  clear: { first: number; perSector: number; max: number; asleep: number; awayM: number };
  escape: { first: number; perSector: number; max: number; headS: number; gapS: number[]; rampS: number; maxAlive: number; run: number };
  hunt: { first: number; perSector: number; max: number; guards: number; drops: number; nearM: number; hintS: number };
  depth: { runChance: number; runChanceMax: number; wavePerSector: number };
  difficulty: Record<Difficulty, DifficultyCfg>;
  weaponFrom: Record<string, number>;
  wavesPerTier: number;
  chest: { items: number[]; openM: number; noiseM: number };
  start: { weapons: string[]; ammo: Record<string, number>; grenades: number; medkits: number; armor: number };
  ammo: Record<string, AmmoItemCfg>;
  medkit: { hp: number; max: number; useS: number };
  grenade: { pickup: number; max: number };
  armor: { plate: number; max: number; absorb: number };
  loot: { weights: Record<SupplyKind, number>; chance: number; richChance: number; scarcity: number; minScarcity: number; dropChance: number; perWave: number; pickupM: number };
}
export type GameMode = "clear" | "waves" | "escape" | "hunt" | "deathmatch" | "teams";
/** Tryby z uzbrojonymi przeciwnikami i odradzaniem (`core/deathmatch.ts`). */
export const matchMode = (m: GameMode): m is "deathmatch" | "teams" => m === "deathmatch" || m === "teams";
/** Wyposażenie na start (albo po odrodzeniu). */
export type Loadout = LoopCfg["start"];
export const LOOP_CFG: LoopCfg = cfgJson;

export class Inventory {
  private ammo = new Map<string, number>();
  grenades = 0; medkits = 0; armor = 0;
  /** Pozostały czas użycia apteczki (s); 0 = nie leczy się. */
  healLeft = 0;
  /** Posiadana broń (id) i ulepszenia. */
  readonly weapons = new Set<string>();
  readonly perks = new Perks();
  constructor(private cfg: LoopCfg = LOOP_CFG) { this.reset(); }

  reset(s: Loadout = this.cfg.start): void {
    this.perks.reset();
    this.weapons.clear();
    for (const w of s.weapons) this.weapons.add(w);
    this.ammo = new Map(Object.entries(s.ammo));
    this.grenades = s.grenades; this.medkits = s.medkits; this.armor = s.armor; this.healLeft = 0;
  }
  reserve(caliber: string): number { return this.ammo.get(caliber) ?? 0; }
  /** Limity zapasu i apteczka po ulepszeniach. */
  maxAmmo(caliber: string): number { return Math.round((this.cfg.ammo[caliber]?.max ?? 0) * (1 + 0.3 * this.perks.value("carry", 0))); }
  get maxMedkits(): number { return this.cfg.medkit.max + this.perks.value("carry", 0); }
  get maxGrenades(): number { return this.cfg.grenade.max + 2 * this.perks.value("carry", 0); }
  get healHp(): number { return this.cfg.medkit.hp + 20 * this.perks.value("medkit", 0); }
  get healS(): number { return this.cfg.medkit.useS * 0.75 ** this.perks.value("medkit", 0); }
  /** Bierze z zapasu do magazynka najwyżej `n` sztuk; zwraca, ile było. */
  take(caliber: string, n: number): number {
    const have = this.reserve(caliber), k = Math.max(0, Math.min(have, n));
    this.ammo.set(caliber, have - k);
    return k;
  }
  /** Podnosi, ile się zmieści; zwraca liczbę zabranych sztuk (0 = pełno, przedmiot zostaje). Reszta zostaje w `it.amount`. */
  pick(it: Item): number {
    if (it.kind === "weapon" && !this.weapons.has(it.weapon!)) { this.weapons.add(it.weapon!); it.amount = 0; return 1; }
    if (it.kind === "key") { it.amount = 0; return 1; }
    const c = this.cfg, fit = (have: number, max: number): number => Math.max(0, Math.min(it.amount, max - have));
    let n = 0;
    // Druga taka sama broń to tylko naboje z jej magazynka (`amount`).
    if (it.kind === "ammo" || it.kind === "weapon") { n = fit(this.reserve(it.caliber!), this.maxAmmo(it.caliber!)); this.ammo.set(it.caliber!, this.reserve(it.caliber!) + n); }
    else if (it.kind === "medkit") this.medkits += n = fit(this.medkits, this.maxMedkits);
    else if (it.kind === "grenade") this.grenades += n = fit(this.grenades, this.maxGrenades);
    else this.armor += n = fit(this.armor, c.armor.max);
    it.amount -= n;
    return n;
  }
  /** Obrażenia po pancerzu: pochłania część i tyle samo się zużywa; reszta przechodzi. */
  absorb(damage: number): number {
    const k = Math.min(this.armor, damage * Math.min(0.95, this.perks.value("absorb", this.cfg.armor.absorb)));
    this.armor -= k;
    return damage - k;
  }
  /** Zaczyna leczenie apteczką. */
  startHeal(hp: number, maxHp: number): boolean {
    if (this.healLeft > 0 || this.medkits <= 0 || hp <= 0 || hp >= maxHp) return false;
    this.healLeft = this.healS;
    return true;
  }
  /** Zwraca punkty życia oddane w tym kroku (raz, na końcu użycia). */
  stepHeal(dt: number): number {
    if (this.healLeft <= 0 || (this.healLeft -= dt) > 0) return 0;
    this.healLeft = 0; this.medkits--;
    return this.healHp;
  }
}

/** Punkt, w którym może leżeć przedmiot (na podłożu); `rich` = lepsze miejsce. */
export interface LootPoint { x: number; y: number; z: number; rich: boolean }

function weighted<K extends string>(w: ReadonlyArray<readonly [K, number]>, rng: () => number): K {
  let r = rng() * w.reduce((a, [, v]) => a + v, 0);
  for (const [k, v] of w) if ((r -= v) < 0) return k;
  return w[w.length - 1]![0];
}
/** Czy broń (i jej amunicja) pojawia się już na tym etapie (`tier`: sektor od 0 albo odpowiednik z fal). */
export const weaponOpen = (id: string, tier: number, cfg: LoopCfg = LOOP_CFG): boolean => tier >= (cfg.weaponFrom[id] ?? Infinity);
/** Następna broń do znalezienia: pierwsza dostępna, której gracz nie ma; null = ma wszystkie dostępne. */
export function nextWeapon(owned: ReadonlySet<string>, tier: number, cfg: LoopCfg = LOOP_CFG): string | null {
  return Object.entries(cfg.weaponFrom).sort((a, b) => a[1] - b[1]).map(([id]) => id).find((id) => weaponOpen(id, tier, cfg) && !owned.has(id)) ?? null;
}
export function weaponItem(id: number, weapon: string, at: { x: number; y: number; z: number; yaw?: number }): Item {
  const w = WEAPONS.find((q) => q.id === weapon)!;
  return { id, kind: "weapon", weapon, caliber: w.caliber, amount: w.magazine, yaw: at.yaw, x: at.x, y: at.y, z: at.z };
}
/** Losowy przedmiot; amunicja tylko do broni dostępnej na etapie `tier`. */
export function rollItem(id: number, at: { x: number; y: number; z: number }, rng: () => number, tier = Infinity, cfg: LoopCfg = LOOP_CFG): Item {
  const kind = weighted(Object.entries(cfg.loot.weights) as Array<[SupplyKind, number]>, rng), p = { id, kind, x: at.x, y: at.y, z: at.z };
  if (kind !== "ammo") return { ...p, amount: kind === "armor" ? cfg.armor.plate : kind === "grenade" ? cfg.grenade.pickup : 1 };
  const open = Object.entries(cfg.ammo).filter(([k]) => WEAPONS.some((w) => w.caliber === k && weaponOpen(w.id, tier, cfg)));
  const caliber = weighted(open.map(([k, v]) => [k, v.weight] as const), rng);
  return { ...p, caliber, amount: cfg.ammo[caliber]!.pickup };
}
/** Jak skąpe są zapasy w tym sektorze (1 = pełne szanse). */
export const scarcity = (sector: number, cfg: LoopCfg = LOOP_CFG): number => Math.max(cfg.loot.minScarcity, cfg.loot.scarcity ** sector);

/** Miejsca na przedmioty: luźne i w skrzyniach (`slots` na dnie skrzyni). */
export interface LootSites { loot: readonly LootPoint[]; chests: ReadonlyArray<{ /** Trzeba się do niej przebić: nie dostaje broni. */ shut?: boolean; slots: ReadonlyArray<{ x: number; y: number; z: number; yaw?: number }> }> }
/**
 * Przedmioty sektora: ten sam rng (z ziarna sektora) daje te same łupy. Skrzynia nigdy nie jest pusta; `weapon` (broń do znalezienia) leży w losowej
 * dostępnej skrzyni, a bez skrzyń w najlepszym wolnym miejscu.
 */
export function rollLoot(sites: LootSites, sector: number, rng: () => number, nextId: () => number, o: { weapon?: string | null; factor?: number } = {}, cfg: LoopCfg = LOOP_CFG): Item[] {
  const s = scarcity(sector, cfg) * (o.factor ?? 1), out: Item[] = [];
  for (const p of sites.loot) {
    const hit = rng() < (p.rich ? cfg.loot.richChance : cfg.loot.chance) * s, it = rollItem(0, p, rng, sector, cfg);
    if (hit) out.push({ ...it, id: nextId() });
  }
  const [lo, hi] = cfg.chest.items as [number, number], open = sites.chests.flatMap((c, i) => (c.shut ? [] : [i])), pick = open[Math.floor(rng() * open.length)] ?? -1;
  sites.chests.forEach((c, i) => {
    const n = Math.min(c.slots.length, lo + Math.floor(rng() * (hi - lo + 1)));
    for (let k = 0; k < n; k++) { const it = rollItem(0, c.slots[k]!, rng, sector, cfg); if (k || !o.weapon || i !== pick) out.push({ ...it, id: nextId() }); }
    if (o.weapon && i === pick) out.push(weaponItem(nextId(), o.weapon, c.slots[0]!)); // zamiast pierwszej rzeczy
  });
  if (o.weapon && pick < 0) {
    const at = sites.loot.find((p) => p.rich) ?? sites.loot[0];
    if (at) out.push(weaponItem(nextId(), o.weapon, at));
  }
  return out;
}
