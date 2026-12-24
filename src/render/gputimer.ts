/**
 * Czas pracy GPU nad klatką (diagnostyka „reszty” w raporcie `frame`: GPU kontra GC kontra przeglądarka). Zapytanie czasowe WebGL2
 * (`EXT_disjoint_timer_query_webgl2`) obejmuje przebiegi rysowania jednej klatki; wynik przychodzi z opóźnieniem kilku klatek, więc
 * naraz trwa najwyżej jedno zapytanie (klatki pomiędzy nie są mierzone). Bez rozszerzenia (Safari, część kart) `ms` zostaje null.
 */
interface TimerExt { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }

export class GpuTimer {
  private ext: TimerExt | null;
  private query: WebGLQuery | null = null;
  private open = false;
  /** Ostatni zmierzony czas GPU (ms) i ile klatek temu go zmierzono. */
  ms: number | null = null;
  age = 0;
  /** Liczba odebranych pomiarów (nowy wynik = wzrost licznika). */
  samples = 0;

  constructor(private readonly gl: WebGL2RenderingContext | WebGLRenderingContext) {
    this.ext = "createQuery" in gl ? (gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExt | null) : null;
  }

  get available(): boolean {
    return this.ext !== null;
  }

  /** Przed pierwszym przebiegiem rysowania klatki. Błąd sterownika wyłącza pomiar, a nie rysowanie (wołane w etapie `render`). */
  begin(): void {
    try { this.beginRaw(); } catch { this.broken(); }
  }
  /** Po ostatnim przebiegu rysowania klatki; odbiera wynik wcześniejszego zapytania, gdy jest gotowy. */
  end(): void {
    try { this.endRaw(); } catch { this.broken(); }
  }
  private broken(): void {
    this.ext = null;
    this.query = null;
    this.open = false;
  }

  private beginRaw(): void {
    this.age++;
    const gl = this.gl as WebGL2RenderingContext;
    if (!this.ext || this.query || this.open) return;
    this.query = gl.createQuery();
    if (!this.query) return;
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.query);
    this.open = true;
  }

  private endRaw(): void {
    const gl = this.gl as WebGL2RenderingContext;
    if (!this.ext) return;
    if (this.open) {
      gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.open = false;
      return; // wynik najwcześniej w kolejnej klatce
    }
    const q = this.query;
    if (!q || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    if (!disjoint) {
      this.ms = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
      this.age = 0;
      this.samples++;
    }
    gl.deleteQuery(q);
    this.query = null;
  }
}
