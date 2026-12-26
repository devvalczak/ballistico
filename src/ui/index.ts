import "./ui.css";
import type { Ammo, Weapon } from "../core/types";
import { ChoicePanel } from "./choice";
import { Hud, type WeaponState } from "./hud";
import { LoadGate, LoadingScreen } from "./loading";
import { Loadout } from "./loadout";
import { PauseMenu, type MenuHooks } from "./menu";
import { Minimap } from "./minimap";
import { FrameMeter } from "./perf";
import { loadSettings, saveSettings, type Settings } from "./settings";

export type { WeaponState } from "./hud";
export { BASE_SENSITIVITY_RAD_PER_PX } from "./settings";

export interface GameUiHooks extends Omit<MenuHooks, "settings" | "changeSettings"> {
  weapons: readonly Weapon[];
  ammo: readonly Ammo[];
  /** Zastosuj ustawienia w grze (FOV, rozdzielczość); wołane przy starcie i po każdej zmianie. */
  applySettings: (s: Settings) => void;
}

/**
 * Interfejs gracza (HUD, szybki wybór, menu pauzy, ustawienia). `main.ts` podaje stan gry przez `weapon()` i `frame()`;
 * moduł nie czyta zmiennych gry bezpośrednio, więc zmiany fizyki go nie dotykają.
 */
export class GameUi {
  readonly loadout: Loadout;
  readonly hud: Hud;
  readonly menu: PauseMenu;
  readonly minimap: Minimap;
  readonly choice: ChoicePanel;
  readonly loading: LoadingScreen;
  readonly meter = new FrameMeter();
  settings: Settings;
  private store = (() => { try { return window.localStorage; } catch { return null; } })();

  constructor(private hooks: GameUiHooks, readonly gate: LoadGate) {
    this.loadout = new Loadout(hooks.weapons, hooks.ammo);
    this.hud = new Hud(this.loadout);
    this.minimap = new Minimap(this.hud.root);
    this.choice = new ChoicePanel(this.hud.root);
    this.loading = new LoadingScreen(this.hud.root);
    this.settings = loadSettings(this.store);
    this.menu = new PauseMenu({
      ...hooks,
      settings: () => this.settings,
      changeSettings: (s) => this.setSettings(s),
    });
    this.applyHud();
    hooks.applySettings(this.settings);
  }

  setSettings(s: Settings): void {
    this.settings = s;
    saveSettings(this.store, s);
    this.applyHud();
    this.hooks.applySettings(s);
  }
  private applyHud(): void { this.hud.setPerfVisible(this.settings.showPerf); this.hud.setWeaponVisible(this.settings.showWeapon); }
  /** Przełącznik z klawiatury z komunikatem. */
  toggleSetting(key: "minimap" | "zombies", on: string, off: string): void {
    this.setSettings({ ...this.settings, [key]: !this.settings[key] });
    this.hud.toast(this.settings[key] ? on : off);
    if (this.menu.open) this.menu.refresh();
  }

  /** Symulacja stoi, gdy mapa się wczytuje albo czeka na ruch gracza (`gate`), gracz wybiera ulepszenie albo otworzył menu pauzy (sam ekran startowy nie zatrzymuje świata). */
  get paused(): boolean { return this.gate.paused || this.choice.open || (this.menu.open && this.menu.started); }

  /** Pokaż menu, gdy kursor nie jest przejęty, a żaden panel narzędzi (devtools, edytor, poziom) go nie używa. */
  syncMenu(locked: boolean, toolOpen: boolean): void {
    if (locked) this.menu.started = true;
    this.menu.setOpen(!locked && !toolOpen);
  }

  /** Klawisz grupy: nowy indeks amunicji albo `null`. */
  pressSlot(key: number, current: number): number | null {
    const next = this.loadout.press(key, current);
    if (next !== null) this.hud.showSelector(next);
    return next;
  }

  wheel(dir: 1 | -1, current: number): number {
    const next = this.loadout.step(dir, current);
    this.hud.showSelector(next);
    return next;
  }

  /** Raz na klatkę: pomiar czasu i stan broni. */
  frame(intervalMs: number, workMs: number, renderMs: number, weapon: WeaponState): void {
    if (this.meter.push(intervalMs, workMs, renderMs) && this.settings.showPerf) this.hud.updatePerf(this.meter.reading);
    this.hud.updateWeapon(weapon);
  }
}
