import type { Upgrade } from "../core/upgrades";

export interface ChoiceOffer { title: string; list: ReadonlyArray<Upgrade & { level: number }>; done: (id: string) => void }

/** Wybór ulepszenia: karty z klawiszami 1–3 (kursor zostaje przejęty, więc bez myszy). Póki jest otwarty, gra stoi (`GameUi.paused`). */
export class ChoicePanel {
  private el = document.createElement("div");
  private offer: ChoiceOffer | null = null;
  constructor(parent: HTMLElement) {
    this.el.className = "ui-choice";
    parent.appendChild(this.el);
    // Przed skrótami gry: cyfra wybiera kartę zamiast broni, a reszta klawiszy (przeładowanie, granat) czeka.
    addEventListener("keydown", (e) => {
      if (!this.offer || (e.target as HTMLElement | null)?.closest?.("input, select, textarea")) return;
      if (e.code === "Escape" || e.code === "F3" || e.code === "Tab") return;
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code), u = m && this.offer.list[Number(m[1]) - 1];
      e.stopImmediatePropagation();
      if (u && !e.repeat) this.pick(u.id);
    }, { capture: true });
  }
  get open(): boolean { return this.offer !== null; }
  pick(id: string): void { const o = this.offer; this.show(null); o?.done(id); }
  show(o: ChoiceOffer | null): void {
    this.offer = o;
    this.el.style.display = o ? "flex" : "none";
    this.el.replaceChildren();
    if (!o) return;
    const add = (tag: string, cls: string, text: string, to: HTMLElement): HTMLElement => { const e = document.createElement(tag); e.className = cls; e.textContent = text; to.appendChild(e); return e; };
    add("h2", "", o.title, this.el);
    const row = add("div", "cards", "", this.el);
    o.list.forEach((u, i) => {
      const c = add("div", "card", "", row);
      add("kbd", "", String(i + 1), c); add("b", "", u.name, c); add("p", "", u.hint, c);
      add("small", "", `stopień ${u.level + 1} z ${u.max}`, c);
    });
    add("p", "hint", "Naciśnij 1, 2 lub 3. Gra czeka.", this.el);
  }
}
