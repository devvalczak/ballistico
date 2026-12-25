import type { ChartSpec, LevelEval, Params } from "../core/levels/types";
import type { LevelDef } from "../world/levels/types";

/**
 * Panel poziomów testowych (L): wybór poziomu i sceny, formularz parametrów, start (Enter) i restart (Backspace), opis „co testujemy”,
 * porównanie teoria–pomiar i wykresy. Logika poziomów jest w `world/levels` (bez DOM); tu tylko widok.
 */
export interface LevelPanelHooks {
  levels: LevelDef[];
  defaults: (level: LevelDef, sceneId: string) => Params;
  /** Przebuduj scenę z bieżącymi ustawieniami (szybko). */
  apply: (levelId: string, sceneId: string, params: Params) => void;
  /** Obliczenia teorii i pomiaru (wolniejsze: wołane z opóźnieniem). */
  evaluate: (level: LevelDef, sceneId: string, params: Params) => LevelEval;
  start: () => void;
  restart: () => void;
  onOpenChange?: (open: boolean) => void;
}

const COLORS = { theory: "#4fd1ff", measured: "#ffb347", grid: "#445", text: "#cfd8e3", mark: "#ff6b6b" };

export class LevelPanel {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private level: LevelDef;
  private sceneId: string;
  private params: Params;
  private timer: number | undefined;
  private status = "";
  open = false;
  private first = true;

  constructor(private hooks: LevelPanelHooks) {
    this.level = hooks.levels[0]!;
    this.sceneId = this.level.scenes[0]!.id;
    this.params = hooks.defaults(this.level, this.sceneId);
    this.el = document.createElement("div");
    Object.assign(this.el.style, {
      position: "fixed", top: "8px", right: "8px", width: "400px", maxHeight: "calc(100vh - 16px)", overflowY: "auto", display: "none",
      background: "rgba(10,14,22,.92)", color: COLORS.text, font: "12px/1.45 ui-monospace, Menlo, monospace", padding: "10px 12px", borderRadius: "6px", zIndex: "20",
    } as CSSStyleDeclaration);
    this.body = document.createElement("div");
    this.el.appendChild(this.body);
    document.body.appendChild(this.el);
    this.el.addEventListener("keydown", (e) => e.stopPropagation()); // pola formularza nie uruchamiają skrótów gry
  }

  get state(): { levelId: string; sceneId: string; params: Params } {
    return { levelId: this.level.id, sceneId: this.sceneId, params: this.params };
  }

  toggle(): void { this.setOpen(!this.open); }
  setOpen(v: boolean): void {
    this.open = v;
    this.el.style.display = v ? "block" : "none";
    this.hooks.onOpenChange?.(v);
    if (v && this.first) { this.first = false; this.changed(true); } // pierwsze otwarcie: przełącz na scenę poziomu i policz teorię
    else if (v) this.render();
  }
  setStatus(s: string): void { this.status = s; const el = this.el.querySelector("#lvl-status"); if (el) el.textContent = s; }

  /** Ustawia poziom/scenę z zewnątrz (np. po wczytaniu) i przebudowuje scenę. */
  select(levelId: string, sceneId?: string): void {
    const l = this.hooks.levels.find((x) => x.id === levelId);
    if (!l) return;
    this.level = l;
    this.sceneId = sceneId && l.scenes.some((s) => s.id === sceneId) ? sceneId : l.scenes[0]!.id;
    this.params = this.hooks.defaults(l, this.sceneId);
    this.first = false; // wybrany z zewnątrz (menu): pierwsze otwarcie panelu nie przebudowuje sceny drugi raz
    this.changed(true);
  }

  private changed(immediate = false): void {
    this.hooks.apply(this.level.id, this.sceneId, this.params);
    this.render();
    window.clearTimeout(this.timer);
    this.setStatus("obliczanie teorii i pomiaru…");
    this.timer = window.setTimeout(() => this.compute(), immediate ? 30 : 350);
  }

  private result: LevelEval | null = null;
  private compute(): void {
    try {
      this.result = this.hooks.evaluate(this.level, this.sceneId, this.params);
      this.setStatus("");
    } catch (err) {
      this.result = null;
      this.setStatus(`błąd obliczeń: ${(err as Error).message}`);
    }
    this.render();
  }

  private el$<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", css = ""): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (css) e.style.cssText = css;
    return e;
  }

  private render(): void {
    if (!this.open) return;
    const b = this.body;
    const scroll = this.el.scrollTop;
    b.replaceChildren();
    const h = this.el$("div", "POZIOMY TESTOWE  (L: panel, Enter: start, Backspace: restart)", "font-weight:bold;margin-bottom:6px");
    b.appendChild(h);
    b.appendChild(this.select$("poziom", this.hooks.levels.map((l) => [l.id, l.title] as [string, string]), this.level.id, (v) => this.select(v)));
    b.appendChild(this.select$("scena", this.level.scenes.map((s) => [s.id, s.title] as [string, string]), this.sceneId, (v) => {
      this.sceneId = v;
      this.params = this.hooks.defaults(this.level, v);
      this.changed(true);
    }));
    const hint = this.level.scenes.find((s) => s.id === this.sceneId)?.hint;
    if (hint) b.appendChild(this.el$("div", hint, "opacity:.7;margin:2px 0 6px"));
    const info = this.el$("div", "", "margin:6px 0;padding:6px;background:rgba(255,255,255,.07);border-radius:4px");
    info.appendChild(this.el$("div", "CO TESTUJEMY", "font-weight:bold"));
    info.appendChild(this.el$("div", this.level.what));
    info.appendChild(this.el$("div", this.level.formula, "opacity:.75;margin-top:3px"));
    b.appendChild(info);
    const form = this.el$("div", "", "margin:6px 0");
    for (const spec of this.level.params(this.sceneId)) {
      if (spec.kind === "select") form.appendChild(this.select$(spec.label, spec.options, String(this.params[spec.id]), (v) => { this.params[spec.id] = v; this.changed(); }));
      else form.appendChild(this.number$(spec.label, spec, Number(this.params[spec.id])));
    }
    b.appendChild(form);
    const row = this.el$("div", "", "display:flex;gap:6px;margin:8px 0");
    const bs = this.el$("button", "START (Enter)", "flex:1;padding:6px;cursor:pointer");
    bs.onclick = () => this.hooks.start();
    const br = this.el$("button", "RESTART (R)", "flex:1;padding:6px;cursor:pointer");
    br.onclick = () => this.hooks.restart();
    row.append(bs, br);
    b.appendChild(row);
    const st = this.el$("div", this.status, "min-height:1.4em;opacity:.8");
    st.id = "lvl-status";
    b.appendChild(st);
    if (this.result) this.renderResult(this.result);
    this.el.scrollTop = scroll;
  }

  private renderResult(r: LevelEval): void {
    const b = this.body;
    const exp = this.el$("div", "", "margin:6px 0;padding:6px;background:rgba(79,209,255,.1);border-radius:4px");
    exp.appendChild(this.el$("div", "OCZEKIWANY WYNIK (teoria)", "font-weight:bold"));
    for (const l of r.expected) exp.appendChild(this.el$("div", l));
    b.appendChild(exp);
    for (const w of r.warnings) b.appendChild(this.el$("div", `⚠ ${w}`, "color:#ffd166;margin:3px 0"));
    if (r.checks.length) {
      const t = this.el$("div", "", "margin:6px 0");
      t.appendChild(this.el$("div", "TEORIA vs POMIAR W POLU", "font-weight:bold"));
      for (const c of r.checks) {
        const mark = c.knownGap ? "⚠" : c.ok ? "✓" : "✗";
        const color = c.knownGap ? "#ffd166" : c.ok ? "#7bd88f" : "#ff6b6b";
        t.appendChild(this.el$("div", `${mark} ${c.name}: teoria ${fmt(c.theory)} ${c.unit}, pomiar ${fmt(c.measured)} ${c.unit}`, `color:${color}`));
      }
      b.appendChild(t);
    }
    for (const ch of r.charts) b.appendChild(drawChart(ch));
  }

  private select$(label: string, options: Array<[string, string]>, value: string, on: (v: string) => void): HTMLElement {
    const row = this.el$("label", "", "display:flex;justify-content:space-between;align-items:center;gap:8px;margin:2px 0");
    row.appendChild(this.el$("span", label));
    const s = document.createElement("select");
    s.style.cssText = "max-width:230px";
    for (const [v, t] of options) { const o = document.createElement("option"); o.value = v; o.textContent = t; if (v === value) o.selected = true; s.appendChild(o); }
    s.onchange = () => on(s.value);
    row.appendChild(s);
    return row;
  }
  private number$(label: string, spec: { min: number; max: number; step: number; unit: string; id: string }, value: number): HTMLElement {
    const row = this.el$("label", "", "display:flex;justify-content:space-between;align-items:center;gap:8px;margin:2px 0");
    const val = this.el$("span", `${value} ${spec.unit}`, "min-width:64px;text-align:right");
    row.appendChild(this.el$("span", label));
    const s = document.createElement("input");
    s.type = "range"; s.min = String(spec.min); s.max = String(spec.max); s.step = String(spec.step); s.value = String(value);
    s.style.cssText = "width:170px";
    s.oninput = () => { val.textContent = `${s.value} ${spec.unit}`; };
    s.onchange = () => { this.params[spec.id] = Number(s.value); this.changed(); };
    row.append(s, val);
    return row;
  }
}

const fmt = (v: number): string => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));

/** Wykres teoria (linia) i pomiar (punkty) na canvasie 2D. */
export function drawChart(ch: ChartSpec): HTMLElement {
  const wrap = document.createElement("div");
  wrap.style.margin = "8px 0";
  const title = document.createElement("div");
  title.textContent = ch.title;
  title.style.fontWeight = "bold";
  wrap.appendChild(title);
  const cv = document.createElement("canvas");
  const W = 376, H = 200;
  cv.width = W * 2; cv.height = H * 2; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
  wrap.appendChild(cv);
  const ctx = cv.getContext("2d")!;
  ctx.scale(2, 2);
  const pts = ch.curves.flatMap((c) => c.points);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const xmin = Math.min(...xs, ...(ch.vMarks ?? []).map((m) => m.x)), xmax = Math.max(...xs, ...(ch.vMarks ?? []).map((m) => m.x));
  let ymin = Math.min(0, ...ys), ymax = Math.max(...ys, ...(ch.hMarks ?? []).map((m) => m.y));
  if (ymax <= ymin) ymax = ymin + 1;
  ymax += (ymax - ymin) * 0.08;
  const L = 44, R = 8, T = 6, B = 30;
  const px = (x: number) => L + ((x - xmin) / (xmax - xmin || 1)) * (W - L - R);
  const py = (y: number) => H - B - ((y - ymin) / (ymax - ymin || 1)) * (H - B - T);
  ctx.fillStyle = "rgba(255,255,255,.04)"; ctx.fillRect(0, 0, W, H);
  ctx.font = "10px ui-monospace, Menlo, monospace"; ctx.fillStyle = COLORS.text; ctx.strokeStyle = COLORS.grid; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = ymin + ((ymax - ymin) * i) / 4, x = xmin + ((xmax - xmin) * i) / 4;
    ctx.beginPath(); ctx.moveTo(L, py(y)); ctx.lineTo(W - R, py(y)); ctx.stroke();
    ctx.fillText(fmt(y), 2, py(y) + 3);
    ctx.fillText(fmt(x), px(x) - 10, H - B + 12);
  }
  ctx.fillText(ch.xLabel, L, H - 4);
  ctx.save(); ctx.translate(10, H - B - 4); ctx.rotate(-Math.PI / 2); ctx.fillText(ch.yLabel, 0, 0); ctx.restore();
  ctx.setLineDash([4, 3]); ctx.strokeStyle = COLORS.mark; ctx.fillStyle = COLORS.mark;
  for (const m of ch.hMarks ?? []) { ctx.beginPath(); ctx.moveTo(L, py(m.y)); ctx.lineTo(W - R, py(m.y)); ctx.stroke(); ctx.fillText(m.label, W - R - 6 * m.label.length, py(m.y) - 3); }
  for (const m of ch.vMarks ?? []) { ctx.beginPath(); ctx.moveTo(px(m.x), T); ctx.lineTo(px(m.x), H - B); ctx.stroke(); ctx.fillText(m.label, Math.min(px(m.x) + 3, W - R - 6 * m.label.length), T + 10); }
  ctx.setLineDash([]);
  let ly = 0, theories = 0;
  for (const c of ch.curves) {
    const col = c.kind === "theory" ? COLORS.theory : COLORS.measured;
    // Druga i kolejna krzywa teorii (np. teoria nominalna obok siatkowej, AF19): ten sam kolor, linia przerywana.
    const dashed = c.kind === "theory" && theories++ > 0;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = c.kind === "theory" ? 1.5 : 2.5;
    ctx.setLineDash(dashed ? [6, 4] : []);
    ctx.beginPath();
    c.points.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y))));
    ctx.stroke();
    ctx.setLineDash([]);
    if (c.kind === "measured") for (const [x, y] of c.points) { ctx.beginPath(); ctx.arc(px(x), py(y), 3, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillText(`${c.kind === "theory" ? (dashed ? "--" : "—") : "●"} ${c.label}`, L + 6, T + 10 + ly); ly += 12;
  }
  return wrap;
}
