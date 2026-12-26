/**
 * Wczytywanie mapy: bramka stanu (`LoadGate`, czysta) i ekran (`LoadingScreen`).
 * Kolejność: `build` (budowa pola, blokuje wątek) → `mesh` (siatki wszystkich chunków i zasoby) → `warm` (kilka klatek rysowanych pod zasłoną:
 * kompilacja shaderów, cienie) → `hold` (mapa widoczna, symulacja stoi, aż gracz się ruszy) → `idle`. Czas gry płynie tylko w `idle`.
 */
export type LoadPhase = "idle" | "build" | "mesh" | "warm" | "hold";
const WARM_FRAMES = 4;
/** Zasoby, które się nie wczytały (błąd sieci), nie mogą zatrzymać gry na zawsze: tyle czekamy na nie po ukończeniu siatek (ms). */
const ASSETS_MAX_MS = 8000;
/** Bezpiecznik na siatki: chunk, który nigdy nie dojdzie. Liczony od ostatniego postępu (ms). */
const STALL_MAX_MS = 10000;

export class LoadGate {
  phase: LoadPhase = "idle";
  /** Testy e2e: bez zasłony i bez czekania na ruch. */
  disabled = false;
  total = 0;
  pending = 0;
  private wantHold = false;
  private warm = 0;
  private since = 0;
  private meshed = false;

  begin(hold: boolean): void { if (this.disabled) return; this.phase = "build"; this.wantHold = hold; this.detail = null; this.total = this.pending = 0; }
  /** Pole gotowe: czekamy na siatki. */
  built(now: number): void { if (this.phase !== "build") return; this.phase = "mesh"; this.since = now; this.meshed = false; }
  /** Nowa gra na tej samej mapie (zmiana trybu): bez zasłony, symulacja czeka na ruch. */
  hold(): void { if (!this.disabled && this.phase === "idle") this.phase = "hold"; }
  cancel(): void { this.phase = "idle"; }
  /** Etap pracy w tle (dolina buduje się 3–10 s poza siatkami chunków); null = brak. */
  detail: string | null = null;
  /** Praca w tle trwa: limit czekania na zasoby liczy się dopiero od jej końca. */
  busy(now: number, detail: string): void { if (this.phase !== "mesh") return; this.since = now; this.detail = detail; }

  /** Raz na klatkę; `moved` = gracz się ruszył albo strzela. */
  step(now: number, pending: number, assets: boolean, moved: boolean): void {
    if (this.phase === "mesh") {
      if (pending !== this.pending) this.since = now;
      this.pending = pending;
      this.total = Math.max(this.total, pending);
      if (pending === 0 && !this.meshed) { this.meshed = true; this.since = now; }
      if ((pending === 0 && assets) || now - this.since > (this.meshed ? ASSETS_MAX_MS : STALL_MAX_MS)) { this.phase = "warm"; this.warm = 0; }
    } else if (this.phase === "warm") {
      if (++this.warm > WARM_FRAMES) this.phase = this.wantHold ? "hold" : "idle";
    } else if (this.phase === "hold" && moved) this.phase = "idle";
  }
  /** Zasłona na ekranie. */
  get covered(): boolean { return this.phase === "build" || this.phase === "mesh" || this.phase === "warm"; }
  /** Świat jest rysowany (pod zasłoną tylko na rozgrzewkę: wcześniej czas idzie na siatki). */
  get rendering(): boolean { return this.phase !== "build" && this.phase !== "mesh"; }
  get building(): boolean { return this.phase === "build"; }
  get paused(): boolean { return this.phase !== "idle"; }
  /** Postęp 0–1: budowa 12%, siatki do 96%, rozgrzewka do końca. */
  get progress(): number {
    if (this.phase === "build") return 0.06;
    if (this.phase === "mesh") return 0.12 + 0.84 * (this.total > 0 ? 1 - this.pending / this.total : 0);
    return this.phase === "warm" ? 0.96 + (0.04 * this.warm) / WARM_FRAMES : 1;
  }
}

/** Warstwy przebijane przez pocisk: pasek postępu ekranu. */
const LAYERS: ReadonlyArray<[cls: string, name: string]> = [["plaster", "tynk"], ["brick", "cegła"], ["wood", "drewno"], ["concrete", "beton"], ["steel", "stal"]];
const TIPS = [
  "Granat (G) leci dalej z góry, a prawy przycisk rzuca go nisko, spod ręki.",
  "Q i E przytrzymane wychylają Cię zza rogu. Widać Cię wtedy mniej niż po wyjściu z osłony.",
  "Ściana to nie zawsze osłona: tynk i cienkie drewno przepuszczają pocisk karabinowy.",
  "Wybita dziura jest przejściem także dla przeciwników.",
  "Kucnij (C), żeby ciszej chodzić. Przytrzymaj C, żeby się położyć.",
  "Oderwane ściany i belki ważą tyle co prawdziwe. Nie stój pod nimi.",
  "Szyba nie zasłania widoku: przeciwnik zobaczy Cię przez okno.",
  "Kamień (X) robi hałas i odciąga uwagę.",
  "Podgląd toru granatu włączysz klawiszem H.",
];

export class LoadingScreen {
  readonly el = document.createElement("div");
  private q: Record<string, HTMLElement> = {};
  private layers: HTMLElement[] = [];
  private hint = document.createElement("div");
  private tip = Math.floor(Math.random() * TIPS.length);
  private shown = false;
  private last = "";

  constructor(hudRoot: HTMLElement) {
    const add = (cls: string, parent: HTMLElement, text = "", tag = "div"): HTMLElement => { const e = document.createElement(tag); e.className = cls; e.textContent = text; parent.appendChild(e); return e; };
    this.el.className = "ui-load";
    this.el.setAttribute("role", "status");
    add("grid", this.el);
    const box = add("box", this.el);
    add("brand", box, "BALLISTIC");
    this.q.title = add("title", box, "", "h1");
    this.q.sub = add("sub", box);
    const range = add("range", box), stack = add("stack", range);
    for (const [cls, name] of LAYERS) { const l = add(`layer ${cls}`, stack); add("hole", l); add("name", l, name); this.layers.push(l); }
    this.q.tunnel = add("tunnel", range);
    this.q.track = add("track", range);
    const b = add("bullet", this.q.track);
    for (let n = 0; n < 3; n++) add(`wake w${n}`, b);
    b.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 64 20" aria-hidden="true"><defs><linearGradient id="ld-cu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe0b0"/><stop offset=".45" stop-color="#d98a45"/><stop offset="1" stop-color="#6d3a17"/></linearGradient></defs><path d="M2 4 L8 2 H34 C48 2 57 7 63 10 C57 13 48 18 34 18 H8 L2 16 Z" fill="url(#ld-cu)"/><path d="M23 2 V18 M26 2 V18" stroke="#6d3a17" stroke-opacity=".55"/></svg>');
    const foot = add("foot", box);
    this.q.stage = add("stage", foot);
    this.q.pct = add("pct num", foot);
    this.q.tip = add("tip", box);
    document.body.appendChild(this.el);
    this.hint.className = "ui-hold";
    this.hint.innerHTML = '<b>MAPA GOTOWA</b><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> rusz się, aby zacząć</span>';
    hudRoot.appendChild(this.hint);
    document.getElementById("boot")?.remove();
  }

  show(title: string, sub: string): void {
    this.q.title!.textContent = title;
    this.q.sub!.textContent = sub;
    this.tip = (this.tip + 1) % TIPS.length;
    this.q.tip!.textContent = TIPS[this.tip]!;
    this.last = "";
    this.set(0, "Buduję świat");
    this.shown = true;
    this.el.classList.add("show");
  }
  /** Stan z bramki; DOM zmienia się tylko przy innej wartości. */
  update(g: LoadGate, menuOpen: boolean): void {
    this.hint.classList.toggle("show", g.phase === "hold" && !menuOpen);
    if (g.covered) {
      const done = g.total - g.pending;
      this.set(g.progress, g.phase === "build" ? "Buduję świat" : g.phase === "warm" ? "Światło i cienie" : g.pending > 0 ? `Modeluję powierzchnie  ${done} / ${g.total}` : g.detail ?? "Wczytuję postacie i materiały");
    } else if (this.shown) { this.set(1, "Gotowe"); this.shown = false; this.el.classList.remove("show"); }
  }
  private set(p: number, stage: string): void {
    const key = `${Math.round(p * 200)}|${stage}`;
    if (key === this.last) return;
    this.last = key;
    this.q.stage!.textContent = stage;
    this.q.pct!.textContent = `${Math.round(p * 100)}%`;
    // Sam `transform`: ruch liczy kompozytor, więc jest płynny także przy długich klatkach budowy.
    this.q.track!.style.transform = `translateX(${(p * 100).toFixed(1)}%)`;
    this.q.tunnel!.style.transform = `scaleX(${p.toFixed(3)})`;
    this.layers.forEach((l, n) => l.classList.toggle("hit", p >= (n + 0.5) / this.layers.length));
  }
}
