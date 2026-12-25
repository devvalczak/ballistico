import type { Ammo, Weapon } from "../core/types";
import type { Loadout } from "./loadout";
import { DetectRing, type DetectMark } from "./detect";
import type { PerfReading } from "./perf";

/** Stan broni do HUD (odczyt z gry co klatkę). */
export interface WeaponState {
  ammoIdx: number;
  ammo: Ammo;
  weapon: Weapon;
  rounds: number;
  /** Pozostały czas przeładowania (s); 0 = nie przeładowuje. */
  reloadLeft: number;
  /** Pełny czas przeładowania po ulepszeniach. */
  reloadS: number;
  /** Tryb debugowania bez przeładowania (B): ikona ∞ na HUD. */
  noReload?: boolean;
  /** Zapas amunicji bieżącego kalibru; brak = bez limitu. */
  reserve?: number;
  /** Granat: nazwa i stan w dłoni; `fuzeS` = czas do wybuchu, gdy łyżka już odskoczyła. */
  grenade?: { name: string; /** Liczba w zapasie; brak = bez limitu. */ count?: number; inHand: boolean; fuzeS: number | null; /** Podgląd toru rzutu włączony (H): kontrolka TOR. */ arc: boolean };
}

/** Stan gracza w trybie walki (lewy dolny róg) i wykrycie przez zombie. */
export interface VitalsState { hp: number; maxHp: number; armor: number; maxArmor: number; medkits: number; /** Postęp leczenia 0–1; null = nie leczy się. */ healing: number | null; crouched: boolean; prone: boolean; detect: readonly DetectMark[] | null }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
};

const TYPE_LABEL: Record<string, string> = { FMJ: "pełny płaszcz", HP: "grzybkujący", AP: "przeciwpancerny", SLUG: "breneka", HE: "głowica", BUCK: "śrut" };

/** HUD gracza: wydajność (lewy górny), broń i magazynek (prawy dolny), szybki wybór (góra), komunikaty. */
export class Hud {
  readonly root: HTMLDivElement;
  private perf: HTMLDivElement;
  private weaponEl: HTMLDivElement;
  private grenadeEl: HTMLSpanElement;
  private arcEl: HTMLSpanElement;
  private selector: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private loadingEl: HTMLDivElement;
  private vitalsEl: HTMLDivElement;
  private vitalsKey = "";
  private ring: DetectRing;
  private selectorTimer = 0;
  private toastTimer = 0;
  private lastKey = "";
  private pips: HTMLElement[] = [];
  private refs: { key: HTMLElement; wname: HTMLElement; ammo: HTMLElement; tags: HTMLElement; count: HTMLElement; pips: HTMLElement; bar: HTMLElement; status: HTMLElement };

  constructor(private loadout: Loadout) {
    this.root = el("div", "ui-root", document.body);
    this.perf = el("div", "ui-perf", this.root);
    this.weaponEl = el("div", "ui-weapon", this.root);
    const head = el("div", "head", this.weaponEl);
    const key = el("span", "key", head);
    const wname = el("span", "", head);
    const inf = el("span", "inf", head);
    inf.textContent = "∞ bez przeładowania";
    inf.title = "Tryb debugowania: magazynek się nie opróżnia (B)";
    const ammo = el("div", "ammo", this.weaponEl);
    const tags = el("div", "tags", this.weaponEl);
    const mag = el("div", "mag", this.weaponEl);
    const count = el("div", "count", mag);
    const pips = el("div", "pips", mag);
    const bar = el("i", "", el("div", "reload", this.weaponEl));
    const status = el("div", "status", this.weaponEl);
    const gr = el("div", "grenade", this.weaponEl);
    this.grenadeEl = el("span", "", gr);
    this.arcEl = el("span", "arc", gr);
    this.arcEl.textContent = "[H] TOR";
    this.arcEl.title = "Podgląd toru granatu (H)";
    this.refs = { key, wname, ammo, tags, count, pips, bar, status };
    this.vitalsEl = el("div", "ui-vitals", this.root);
    this.ring = new DetectRing(this.root);
    this.selector = el("div", "ui-selector", this.root);
    this.toastEl = el("div", "ui-toast", this.root);
    this.promptEl = el("div", "ui-prompt", this.root);
    this.loadingEl = el("div", "ui-loading", this.root);
  }

  setVisible(v: boolean): void { this.root.style.display = v ? "" : "none"; }
  setWeaponVisible(v: boolean): void { this.weaponEl.style.display = v ? "" : "none"; }
  /** Podpowiedź przy obiekcie do użycia („[E] …”); null = ukryj. */
  prompt(text: string | null): void {
    if (this.promptEl.textContent !== (text ?? "")) this.promptEl.textContent = text ?? "";
    this.promptEl.style.display = text ? "block" : "none";
  }
  /** Zasłona na czas budowy mapy; null = zdejmij. */
  loading(text: string | null): void { this.loadingEl.textContent = text ?? ""; this.loadingEl.style.display = text ? "flex" : "none"; }
  /** Życie, pancerz i apteczki (null = ukryj) oraz łuki wykrycia. */
  updateVitals(s: VitalsState | null, show: boolean): void {
    this.ring.draw(s?.detect ?? []);
    const on = !!s && show, hp = s ? Math.ceil(s.hp) : 0, ar = s ? Math.ceil(s.armor) : 0;
    const key = !on ? "" : [hp, ar, s.medkits, s.healing?.toFixed(2), s.crouched, s.prone].join();
    if (key === this.vitalsKey) return;
    this.vitalsKey = key;
    this.vitalsEl.style.display = on ? "block" : "none";
    if (!on) return;
    const bar = (cls: string, icon: string, v: number, max: number) => `<div class="bar ${cls}"><span>${icon}</span><i><b style="width:${(100 * v) / max}%"></b></i><em class="num">${v}</em></div>`;
    this.vitalsEl.innerHTML = bar(hp > 50 ? "hp" : hp > 25 ? "hp warn" : "hp bad", "ŻYCIE", hp, s.maxHp) + bar("armor", "PANCERZ", ar, s.maxArmor)
      + `<div class="row"><span class="${s.medkits ? "" : "none"}">[Q] apteczki <b class="num">${s.medkits}</b></span>${s.crouched ? `<span class="crouch">${s.prone ? "LEŻYSZ" : "KUCASZ"}</span>` : ""}</div>`
      + (s.healing !== null ? `<div class="heal"><b style="width:${(100 * s.healing).toFixed(0)}%"></b></div>` : "");
  }
  setPerfVisible(v: boolean): void { this.perf.style.display = v ? "" : "none"; }

  /** Licznik wydajności: FPS, czas klatki, praca w głównym wątku i render, zapas lub opóźnienie względem odświeżania. */
  updatePerf(r: PerfReading): void {
    const head = r.headroomMs;
    const cls = head >= r.budgetMs * 0.25 ? "good" : head >= 0 ? "warn" : "bad";
    const fpsCls = r.fps >= r.refreshHz * 0.95 ? "good" : r.fps >= r.refreshHz * 0.6 ? "warn" : "bad";
    this.perf.innerHTML =
      `<div class="fps num ${fpsCls}">${r.fps.toFixed(0)}<small>FPS · ${r.refreshHz} Hz</small></div>` +
      `<div class="row"><span>klatka</span><b class="num">${r.frameMs.toFixed(1)} ms <span style="color:var(--ui-dim)">(maks. ${r.worstFrameMs.toFixed(1)})</span></b></div>` +
      `<div class="row"><span>praca CPU</span><b class="num">${r.workMs.toFixed(1)} ms <span style="color:var(--ui-dim)">(maks. ${r.worstWorkMs.toFixed(1)})</span></b></div>` +
      `<div class="row"><span>render</span><b class="num">${r.renderMs.toFixed(1)} ms</b></div>` +
      `<div class="row"><span>${head >= 0 ? "zapas" : "opóźnienie"}</span><b class="num ${cls}">${head >= 0 ? "+" : "−"}${Math.abs(head).toFixed(1)} ms / ${r.budgetMs.toFixed(1)}</b></div>` +
      (r.missed > 0 ? `<div class="row"><span>spóźnione klatki</span><b class="num bad">${r.missed}/s</b></div>` : "");
  }

  updateWeapon(s: WeaponState): void {
    const R = this.refs;
    const key = `${s.ammoIdx}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      R.key.textContent = String(s.weapon.slot ?? "–");
      R.wname.textContent = s.weapon.name;
      R.ammo.textContent = s.ammo.name;
      R.tags.replaceChildren();
      const tag = (t: string, cls = "") => { const e = el("span", cls, R.tags); e.textContent = t; };
      tag(TYPE_LABEL[s.ammo.type] ?? s.ammo.type, s.ammo.warhead ? "warhead" : "");
      tag(`${Math.round(s.ammo.muzzleVelocityMs * s.weapon.velocityFactor)} m/s`);
      tag(s.ammo.massKg >= 0.1 ? `${s.ammo.massKg.toFixed(1)} kg` : `${(s.ammo.massKg * 1000).toFixed(1)} g`);
      if (s.ammo.pellets) tag(`${s.ammo.pellets} kulek`);
      const cap = s.weapon.magazine;
      R.pips.className = "pips" + (cap <= 1 ? " huge" : cap <= 8 ? " big" : "");
      R.pips.replaceChildren();
      this.pips = Array.from({ length: cap }, () => el("i", "pip", R.pips));
    }
    const g = s.grenade;
    this.grenadeEl.textContent = !g ? "" : !g.inHand ? `[G] granat ${g.name}${g.count === undefined ? "" : ` × ${g.count}`}` : g.fuzeS !== null ? `${g.name}: zapalnik ${Math.max(0, g.fuzeS).toFixed(1)} s` : `${g.name}: puść G = rzut · PPM = spod ręki · LPM = zwolnij łyżkę`;
    this.arcEl.classList.toggle("on", !!g?.arc);
    this.grenadeEl.classList.toggle("live", !!g?.inHand && g.fuzeS !== null);
    const cap = s.weapon.magazine;
    R.count.innerHTML = s.noReload ? `∞<small>/${cap}</small>` : `${s.rounds}<small>/${s.reserve ?? cap}</small>`;
    for (let i = 0; i < this.pips.length; i++) this.pips[i]!.classList.toggle("spent", i >= s.rounds);
    this.weaponEl.classList.toggle("noreload", !!s.noReload);
    const reloading = s.reloadLeft > 0;
    this.weaponEl.classList.toggle("reloading", reloading);
    this.weaponEl.classList.toggle("empty", !reloading && s.rounds === 0);
    this.weaponEl.classList.toggle("low", !reloading && s.rounds > 0 && s.rounds <= Math.max(1, Math.floor(cap * 0.25)) && cap > 1);
    R.bar.style.width = reloading ? `${(100 * (1 - s.reloadLeft / s.reloadS)).toFixed(1)}%` : "0";
    R.status.textContent = reloading ? `przeładowanie ${s.reloadLeft.toFixed(1)} s` : s.rounds === 0 && s.reserve === 0 ? "brak amunicji: szukaj zapasów albo zmień broń" : s.rounds === 0 ? "pusty magazynek  [R] przeładuj" : s.rounds < cap && s.reserve !== 0 ? "[R] przeładuj" : "";
  }

  /** Pokazuje grupy broni z zaznaczoną bieżącą amunicją przez chwilę po zmianie. */
  showSelector(current: number, seconds = 1.6): void {
    const active = this.loadout.slotOf(current)?.key;
    this.selector.replaceChildren();
    for (const s of this.loadout.slots) {
      const have = s.entries.filter((e) => this.loadout.usable(e.weapon.id));
      if (!have.length) continue; // tylko broń, którą gracz ma
      const col = el("div", "slot" + (s.key === active ? " active" : ""), this.selector);
      const h = el("h4", "", col);
      el("span", "key", h).textContent = String(s.key);
      el("span", "", h).textContent = s.name;
      let w = "";
      for (const e of have) {
        if (e.weapon.id !== w) { w = e.weapon.id; el("div", "wpn", col).textContent = e.weapon.name; }
        el("div", "entry" + (e.ammoIdx === current ? " current" : ""), col).textContent = e.ammo.name;
      }
    }
    this.selector.classList.add("show");
    window.clearTimeout(this.selectorTimer);
    this.selectorTimer = window.setTimeout(() => this.selector.classList.remove("show"), seconds * 1000);
  }

  toast(text: string, seconds = 2.5): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add("show");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), seconds * 1000);
  }
}
