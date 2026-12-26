/** Panel poligonu broni ciężkiej (dolina): broń i klawisze, zapalnik, liczba strzałów, odległość celu, raport zniszczeń. Sam widok. */
export interface ValleyPanelState {
  weapons: Array<{ key: string; name: string }>;
  fuze: string; shots: number; range: number | null; zoom: number; crew: { elevDeg: number; reloadS: number } | null;
  history: string[]; damage: Array<{ name: string; removedM3: number; bodyT: number; panels: number }>; inFlight: number;
}
export class ValleyPanel {
  private readonly root = document.createElement("div");
  private readonly glass = document.createElement("div");
  private last = "";
  constructor() { this.root.className = "ui-valley"; this.glass.className = "ui-binoculars"; document.body.append(this.glass, this.root); }
  update(s: ValleyPanelState | null): void {
    const key = s ? JSON.stringify(s) : "";
    if (key === this.last) return;
    this.last = key;
    this.root.style.display = s ? "block" : "none";
    this.glass.style.display = s && s.zoom > 1 ? "block" : "none";
    if (!s) return;
    const row = (k: string, t: string, v = ""): HTMLElement => { const d = document.createElement("div"), a = document.createElement("b"), b = document.createElement("span"), c = document.createElement("em"); a.textContent = k; b.textContent = t; c.textContent = v; d.append(a, b, c); return d; };
    const head = (t: string): HTMLElement => { const h = document.createElement("h4"); h.textContent = t; return h; };
    const out: HTMLElement[] = [head("Broń ciężka"), ...s.weapons.map((w) => row(w.key, w.name)), row("8", "Zapalnik", s.fuze), row("9", "Liczba strzałów", String(s.shots)), row("0", "Powtórz ostatni ogień"), row("N", "Lornetka", s.range === null ? "–" : `${s.range.toFixed(0)} m`)];
    if (s.crew) out.push(row("", "Podniesienie lufy", `${s.crew.elevDeg.toFixed(1)}°`), row("", "Ładowanie", s.crew.reloadS > 0 ? `${s.crew.reloadS.toFixed(1)} s` : "gotowe"));
    if (s.inFlight) out.push(row("", "W locie", String(s.inFlight)));
    if (s.history.length) out.push(head("Wybuchy"), ...s.history.slice(0, 3).map((h) => row("", h)));
    if (s.damage.length) out.push(head("Zniszczenia (rozkruszone / odpadło)"), ...s.damage.slice(0, 6).map((d) => row("", d.name, `${d.removedM3.toFixed(1)} m³ / ${d.bodyT.toFixed(1)} t`)));
    this.root.replaceChildren(...out);
  }
}
