import type { Ammo, Weapon } from "../core/types";

/**
 * Szybki wybór broni i amunicji w grupach (bez DOM, testowalne).
 * Klawisz grupy (1–9) wybiera ostatnio używaną amunicję z tej grupy; ponowne naciśnięcie przechodzi do następnej
 * (kolejno: bronie w kolejności `weapons.json`, w każdej amunicja w kolejności `ammo.json`). Kółko myszy przewija całą listę.
 */
export const SLOT_NAMES: Record<number, string> = {
  1: "Broń krótka",
  2: "Broń długa",
  3: "Strzelby",
  4: "Wyrzutnie",
};
/** Broń bez `slot` w danych trafia do grupy „inne”. */
export const FALLBACK_SLOT = 9;

export interface SlotEntry {
  /** Indeks w tablicy amunicji. */
  ammoIdx: number;
  ammo: Ammo;
  weapon: Weapon;
}
export interface Slot {
  key: number;
  name: string;
  entries: SlotEntry[];
}

export function buildSlots(weapons: readonly Weapon[], ammo: readonly Ammo[]): Slot[] {
  const byKey = new Map<number, Slot>();
  for (const w of weapons) {
    const key = w.slot ?? FALLBACK_SLOT;
    let s = byKey.get(key);
    if (!s) {
      s = { key, name: SLOT_NAMES[key] ?? "Inne", entries: [] };
      byKey.set(key, s);
    }
    ammo.forEach((a, i) => {
      if (a.caliber === w.caliber) s!.entries.push({ ammoIdx: i, ammo: a, weapon: w });
    });
  }
  return [...byKey.values()].filter((s) => s.entries.length > 0).sort((a, b) => a.key - b.key);
}

export class Loadout {
  readonly slots: Slot[];
  /** Ostatnio wybrana amunicja w każdej grupie (klawisz grupy wraca do niej). */
  private last = new Map<number, number>();
  private order: number[];
  /** Która broń jest teraz dostępna (w trybie gry tylko znaleziona). */
  usable: (weaponId: string) => boolean = () => true;
  private ok(ammoIdx: number): boolean { return this.usable(this.slotOf(ammoIdx)!.entries.find((e) => e.ammoIdx === ammoIdx)!.weapon.id); }

  constructor(weapons: readonly Weapon[], ammo: readonly Ammo[]) {
    this.slots = buildSlots(weapons, ammo);
    this.order = this.slots.flatMap((s) => s.entries.map((e) => e.ammoIdx));
  }

  slotOf(ammoIdx: number): Slot | undefined {
    return this.slots.find((s) => s.entries.some((e) => e.ammoIdx === ammoIdx));
  }

  /** Zapamiętuje wybór (także zmieniony z zewnątrz, np. przez poziom testowy). */
  remember(ammoIdx: number): void {
    const s = this.slotOf(ammoIdx);
    if (s) this.last.set(s.key, ammoIdx);
  }

  /** Naciśnięcie klawisza grupy: nowy indeks amunicji albo `null`, gdy takiej grupy nie ma albo gracz nie ma z niej broni. */
  press(key: number, current: number): number | null {
    const have = this.slots.find((x) => x.key === key)?.entries.filter((e) => this.usable(e.weapon.id));
    if (!have?.length) return null;
    const pos = have.findIndex((e) => e.ammoIdx === current), last = this.last.get(key);
    const next = pos >= 0 ? have[(pos + 1) % have.length]!.ammoIdx : last !== undefined && this.ok(last) ? last : have[0]!.ammoIdx;
    this.last.set(key, next);
    return next;
  }

  /** Kółko myszy: następna (+1) albo poprzednia (−1) amunicja na całej liście grup. */
  step(dir: 1 | -1, current: number): number {
    const order = this.order.filter((i) => this.ok(i)), n = order.length;
    if (n === 0) return current;
    const pos = order.indexOf(current), next = order[pos < 0 ? 0 : (pos + dir + n) % n]!;
    this.remember(next);
    return next;
  }
}
