import creditsJson from "../../data/credits.json";
import { LOOP_CFG, type Difficulty, type GameMode } from "../core/inventory";
import { ANTIALIAS, DEFAULT_SETTINGS, SETTING_LIMITS, type Antialias, type Settings } from "./settings";

export interface MenuScene { id: string; name: string; hint?: string }
export interface MenuLevel { id: string; title: string; what: string; scenes: Array<{ id: string; title: string }> }

export interface MenuHooks {
  scenes: MenuScene[];
  levels: MenuLevel[];
  /** Bieżąca scena (baza mapy) i poziom testowy, żeby zaznaczyć je w menu. */
  current: () => { sceneId: string; levelId?: string; levelSceneId?: string };
  resume: () => void;
  selectScene: (id: string) => void;
  /** Mapa generowana: ziarno i sektor bieżącej mapy (null = zwykła mapa) i start z podanym ziarnem (null = losowe). */
  mapSeed: () => { seed: number; sector: number } | null;
  newMap: (seed: number | null) => void;
  selectLevel: (levelId: string, sceneId: string) => void;
  settings: () => Settings;
  changeSettings: (s: Settings) => void;
  /** Panel poziomu (formularz, wykresy) i devtools: istniejące narzędzia. */
  openLevelPanel: () => void;
}

type Tab = "start" | "level" | "settings" | "controls" | "credits";

const CONTROLS: Array<[string, string]> = [
  ["W A S D", "ruch"],
  ["Shift", "bieg"],
  ["Spacja", "skok (w locie: w górę, C: w dół)"],
  ["C", "kucnij / wstań (ciszej, wolniej, trudniej Cię zauważyć); przytrzymaj: połóż się"],
  ["Q / E", "przytrzymaj: wychyl się w lewo / w prawo zza osłony"],
  ["F", "chodzenie / lot bez kolizji"],
  ["LPM", "strzał (przytrzymaj: ogień ciągły)"],
  ["PPM", "celowanie przez przyrządy (przytrzymaj)"],
  ["1 – 4", "grupa broni; ponownie: następna amunicja w grupie"],
  ["Kółko myszy", "poprzednia / następna amunicja"],
  ["R", "przeładuj"],
  ["G", "granat: przytrzymaj, puść = rzut; PPM = spod ręki, LPM = puść łyżkę wcześniej"],
  ["V", "atak z bliska; zombie, które Cię nie widzi, ginie po cichu"],
  ["X", "rzuć kamieniem: hałas odciąga zombie"],
  ["H", "podgląd toru granatu: włącz / wyłącz (kontrolka TOR na HUD)"],
  ["M", "minimapa: pokaż / ukryj"],
  ["Q", "krótko, tryb gry: użyj apteczki"],
  ["E", "krótko: otwórz skrzynię; przejście dalej (drzwi na schodach, brama)"],
  ["Z", "tryb gry: włącz / wyłącz zombie"],
  ["T", "tryb gry: latarka"],
  ["B", "debug: bez przeładowania (ikona ∞ na HUD)"],
  ["Esc", "menu pauzy"],
  ["L", "panel poziomu testowego (Enter: start, Backspace: restart)"],
  ["Tab", "edytor mapy"],
  ["F3", "devtools: statystyki, stoiska, diagnostyka"],
  ["J", "zrzut stanu bryły pod celownikiem do logu"],
];

const CREDITS = creditsJson as { assets: Array<{ title: string; author: string; license: string; url: string; use: string }> };

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "", parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.appendChild(e);
  return e;
};

/** Menu pauzy: wznów, wybór sceny i poziomu testowego, ustawienia, sterowanie. Pierwsze otwarcie to ekran startowy. */
export class PauseMenu {
  readonly el: HTMLDivElement;
  private nav: HTMLElement;
  private content: HTMLDivElement;
  private resumeBtn: HTMLButtonElement;
  private tab: Tab = "start";
  private navBtns = new Map<Tab, HTMLButtonElement>();
  /** Gra już się zaczęła (pierwsze przejęcie kursora): menu jest odtąd menu pauzy. */
  started = false;
  open = false;

  constructor(private hooks: MenuHooks) {
    this.el = h("div", "ui-menu");
    const panel = h("div", "panel", "", this.el);
    this.nav = h("nav", "", "", panel);
    h("div", "title", "BALLISTIC", this.nav);
    h("div", "subtitle", "piaskownica balistyki i materiałów", this.nav);
    this.resumeBtn = h("button", "primary", "GRAJ", this.nav);
    this.resumeBtn.addEventListener("click", () => hooks.resume());
    const tabs: Array<[Tab, string]> = [["start", "Start"], ["level", "Poziom i mapa"], ["settings", "Ustawienia"], ["controls", "Sterowanie"], ["credits", "Autorzy"]];
    for (const [t, label] of tabs) {
      const b = h("button", "", label, this.nav);
      b.addEventListener("click", () => this.show(t));
      this.navBtns.set(t, b);
    }
    h("div", "spacer", "", this.nav);
    h("div", "hint", "Esc – menu · F3 – devtools · Tab – edytor", this.nav);
    this.content = h("div", "content", "", panel);
    this.el.addEventListener("keydown", (e) => { if (e.code !== "Escape") e.stopPropagation(); });
    document.body.appendChild(this.el);
  }

  setOpen(v: boolean): void {
    if (v === this.open) return;
    this.open = v;
    this.el.classList.toggle("open", v);
    if (v) {
      this.resumeBtn.textContent = this.started ? "WZNÓW" : "GRAJ";
      this.show(this.tab);
    }
  }

  refresh(): void { this.show(this.tab); }

  show(t: Tab): void {
    this.tab = t;
    for (const [k, b] of this.navBtns) b.classList.toggle("sel", k === t);
    const c = this.content;
    c.replaceChildren();
    if (t === "start") this.renderStart(c);
    else if (t === "level") this.renderLevel(c);
    else if (t === "settings") this.renderSettings(c);
    else if (t === "credits") this.renderCredits(c);
    else this.renderControls(c);
  }

  private renderStart(c: HTMLElement): void {
    const cur = this.hooks.current();
    const scene = this.hooks.scenes.find((s) => s.id === cur.sceneId);
    h("h2", "", this.started ? "Pauza" : "Witaj na poligonie", c);
    const p = h("div", "", "", c);
    p.style.cssText = "font-size:13px;line-height:1.6;color:var(--ui-dim)";
    p.textContent = `Scena: ${scene?.name ?? cur.sceneId}.` + (cur.levelId ? ` Poziom testowy: ${this.hooks.levels.find((l) => l.id === cur.levelId)?.title ?? cur.levelId}.` : "");
    h("h3", "", "Sterowanie w skrócie", c);
    this.keys(c, CONTROLS.slice(0, 10));
  }

  private renderLevel(c: HTMLElement): void {
    const cur = this.hooks.current();
    h("h2", "", "Poziom i mapa", c);
    h("h3", "", "Mapy", c);
    const cards = h("div", "cards", "", c);
    for (const s of this.hooks.scenes) {
      const b = h("button", "card" + (s.id === cur.sceneId ? " current" : ""), s.name, cards);
      if (s.hint) h("small", "", s.hint, b);
      b.addEventListener("click", () => { this.hooks.selectScene(s.id); this.show("level"); });
    }
    const gen = this.hooks.mapSeed();
    if (gen) {
      h("h3", "", "Tryb gry (zmiana zaczyna grę od nowa)", c);
      const modes = h("div", "cards", "", c), now = this.hooks.settings();
      for (const [id, m] of Object.entries(LOOP_CFG.modes) as Array<[GameMode, { name: string; hint: string }]>) {
        const b = h("button", "card" + (now.gameMode === id ? " current" : ""), m.name, modes);
        h("small", "", m.hint, b);
        // Wybór trybu włącza przeciwników (Z): inaczej gra rusza pusta.
        b.addEventListener("click", () => { this.hooks.changeSettings({ ...this.hooks.settings(), gameMode: id, zombies: true }); this.show("level"); });
      }
      h("h3", "", "Trudność (zmiana zaczyna grę od nowa)", c);
      const diffs = h("div", "cards", "", c);
      for (const [id, d] of Object.entries(LOOP_CFG.difficulty) as Array<[Difficulty, { name: string; hint: string }]>) {
        const b = h("button", "card" + (now.difficulty === id ? " current" : ""), d.name, diffs);
        h("small", "", d.hint, b);
        b.addEventListener("click", () => { this.hooks.changeSettings({ ...this.hooks.settings(), difficulty: id }); this.show("level"); });
      }
      h("h3", "", "Mapa generowana", c);
      h("p", "", `Ziarno ${gen.seed}, poziom ${gen.sector + 1}. To samo ziarno daje zawsze tę samą mapę.`, c);
      const row = h("div", "seed", "", c), inp = h("input", "", "", row);
      Object.assign(inp, { type: "number", min: "0", max: "999999999", step: "1", value: String(gen.seed) });
      const go = h("button", "btn", "Zacznij z tym ziarnem", row), rnd = h("button", "btn", "Losowa mapa", row);
      go.addEventListener("click", () => { const v = Math.floor(Number(inp.value)); if (inp.value !== "" && v >= 0 && v <= 999999999) this.hooks.newMap(v); });
      rnd.addEventListener("click", () => this.hooks.newMap(null));
    }
    h("h3", "", "Poziomy testowe (jeden poziom = jeden test fizyczny)", c);
    const list = h("div", "levels", "", c);
    for (const l of this.hooks.levels) {
      const isCur = cur.sceneId === "levels" && cur.levelId === l.id;
      const row = h("div", "level" + (isCur ? " current" : ""), "", list);
      const info = h("div", "", "", row);
      h("div", "", l.title, info);
      h("small", "", l.what, info);
      const sel = h("select", "", "", row);
      for (const s of l.scenes) {
        const o = h("option", "", s.title, sel);
        o.value = s.id;
      }
      if (isCur && cur.levelSceneId) sel.value = cur.levelSceneId;
      sel.style.display = l.scenes.length > 1 ? "" : "none";
      const go = h("button", "btn", isCur ? "Wczytaj ponownie" : "Wczytaj", row);
      go.addEventListener("click", () => this.hooks.selectLevel(l.id, sel.value));
    }
    const more = h("button", "btn", "Panel poziomu: parametry, teoria i wykresy (L)", c);
    more.style.marginTop = "14px";
    more.addEventListener("click", () => this.hooks.openLevelPanel());
  }

  private renderSettings(c: HTMLElement): void {
    h("h2", "", "Ustawienia", c);
    const s = this.hooks.settings();
    const set = (patch: Partial<Settings>) => this.hooks.changeSettings({ ...this.hooks.settings(), ...patch });
    const slider = (label: string, key: keyof typeof SETTING_LIMITS, fmt: (v: number) => string) => {
      const row = h("label", "setting", "", c);
      h("span", "", label, row);
      const inp = h("input", "", "", row);
      const lim = SETTING_LIMITS[key];
      Object.assign(inp, { type: "range", min: String(lim.min), max: String(lim.max), step: String(lim.step), value: String(s[key]) });
      const val = h("span", "val", fmt(s[key]), row);
      inp.addEventListener("input", () => { const v = Number(inp.value); val.textContent = fmt(v); set({ [key]: v }); });
    };
    const check = (label: string, key: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]) => {
      const row = h("label", "setting", "", c);
      h("span", "", label, row);
      const inp = h("input", "", "", row);
      inp.type = "checkbox";
      inp.checked = s[key];
      h("span", "", "", row);
      inp.addEventListener("change", () => set({ [key]: inp.checked }));
    };
    slider("Czułość myszy", "sensitivity", (v) => `${v.toFixed(2)}×`);
    check("Odwróć oś Y", "invertY");
    slider("Pole widzenia (pion)", "fov", (v) => `${v.toFixed(0)}°`);
    slider("Rozdzielczość renderu", "resolutionScale", (v) => `${Math.round(v * 100)}%`);
    const aaRow = h("label", "setting", "", c);
    h("span", "", "Wygładzanie krawędzi", aaRow);
    const aa = h("select", "", "", aaRow);
    for (const [id, name] of ANTIALIAS) h("option", "", name, aa).value = id;
    aa.value = s.antialias;
    h("span", "", "", aaRow);
    aa.addEventListener("change", () => set({ antialias: aa.value as Antialias }));
    check("Efekty obrazu (AO, bloom, poświata)", "effects");
    slider("Głośność", "volume", (v) => `${Math.round(v * 100)}%`);
    h("h3", "", "HUD", c);
    check("Minimapa (M)", "minimap");
    slider("Minimapa: rozmiar", "minimapSize", (v) => `${v} px`);
    slider("Minimapa: krycie", "minimapOpacity", (v) => `${Math.round(v * 100)}%`);
    slider("Minimapa: zasięg", "minimapRangeM", (v) => `${v} m`);
    check("Minimapa: obracaj z graczem", "minimapRotate");
    check("Broń i magazynek", "showWeapon");
    check("Celownik", "showCross");
    check("Życie, pancerz i stan gry", "showStatus");
    check("Wskaźnik wykrycia przez zombie", "showDetect");
    check("Licznik wydajności", "showPerf");
    check("Podgląd toru granatu (H)", "grenadeArc");
    h("h3", "", "Tryb gry", c);
    check("Zombie (Z)", "zombies");
    check("Skończone zapasy, broń do znalezienia", "limitedAmmo");
    const reset = h("button", "btn", "Przywróć domyślne", c);
    reset.style.marginTop = "14px";
    reset.addEventListener("click", () => { this.hooks.changeSettings({ ...DEFAULT_SETTINGS }); this.show("settings"); });
  }

  private renderControls(c: HTMLElement): void {
    h("h2", "", "Sterowanie", c);
    this.keys(c, CONTROLS);
  }

  private renderCredits(c: HTMLElement): void {
    h("h2", "", "Autorzy", c);
    h("p", "", "Modele, tekstury, ruch postaci i nagrania z licencjami. Pozostałe dźwięki są syntezowane w grze.", c);
    for (const a of CREDITS.assets) {
      const row = h("p", "", "", c);
      const link = h("a", "", a.title, row);
      Object.assign(link, { href: a.url, target: "_blank", rel: "noopener" });
      h("span", "", ` — ${a.author}, ${a.license} (${a.use})`, row);
    }
  }

  private keys(c: HTMLElement, list: Array<[string, string]>): void {
    const g = h("div", "keys", "", c);
    for (const [k, d] of list) {
      const kc = h("div", "", "", g);
      for (const part of k.split(" / ")) h("kbd", "", part, kc);
      h("span", "", d, g);
    }
  }
}
