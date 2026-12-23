/**
 * Licznik wydajności do HUD (bez DOM, testowalne).
 * - `intervalMs`: odstęp między klatkami (requestAnimationFrame), z niego FPS;
 * - `workMs`: czas pracy klatki w głównym wątku (od początku `frame` do końca `renderer.render`);
 * - `renderMs`: sam `renderer.render` (CPU: przygotowanie i wysłanie poleceń do GPU).
 * Budżet klatki = okres odświeżania ekranu, szacowany z najkrótszych odstępów (10. percentyl w oknie 1 s,
 * minimum po oknach, zaokrąglone do typowej częstotliwości). Zapas = budżet − najdłuższa praca w oknie;
 * ujemny zapas to opóźnienie: klatka nie zdążyła na odświeżenie ekranu.
 */
export const COMMON_HZ = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 170, 180, 200, 240, 360];

export function snapRefreshHz(periodMs: number): number {
  const hz = 1000 / periodMs;
  let best = COMMON_HZ[0]!;
  for (const h of COMMON_HZ) if (Math.abs(h - hz) < Math.abs(best - hz)) best = h;
  return best;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]!;
}

export interface PerfReading {
  fps: number;
  /** Średni odstęp między klatkami w oknie (ms). */
  frameMs: number;
  /** Najdłuższy odstęp w oknie (ms). */
  worstFrameMs: number;
  /** Średnia i najdłuższa praca klatki w głównym wątku (ms). */
  workMs: number;
  worstWorkMs: number;
  renderMs: number;
  refreshHz: number;
  budgetMs: number;
  /** Budżet − najdłuższa praca w oknie (ms); < 0 = opóźnienie. */
  headroomMs: number;
  /** Klatki w oknie, które przegapiły odświeżenie (odstęp > 1,5 okresu). */
  missed: number;
}

export class FrameMeter {
  private intervals: number[] = [];
  private work: number[] = [];
  private render: number[] = [];
  private acc = 0;
  private periodMs = Infinity;
  reading: PerfReading = { fps: 0, frameMs: 0, worstFrameMs: 0, workMs: 0, worstWorkMs: 0, renderMs: 0, refreshHz: 60, budgetMs: 1000 / 60, headroomMs: 0, missed: 0 };

  constructor(private windowMs = 1000) {}

  /** Jedna klatka; zwraca `true`, gdy właśnie zamknięto okno i `reading` jest nowy. */
  push(intervalMs: number, workMs: number, renderMs: number): boolean {
    if (!(intervalMs > 0) || !Number.isFinite(intervalMs)) return false;
    this.intervals.push(intervalMs);
    this.work.push(workMs);
    this.render.push(renderMs);
    this.acc += intervalMs;
    if (this.acc < this.windowMs) return false;
    const n = this.intervals.length;
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const p10 = percentile(this.intervals, 0.1);
    if (n >= 10) this.periodMs = Math.min(this.periodMs, p10);
    const hz = Number.isFinite(this.periodMs) ? snapRefreshHz(this.periodMs) : 60;
    const budget = 1000 / hz;
    const worstWork = Math.max(...this.work);
    this.reading = {
      fps: (n * 1000) / this.acc,
      frameMs: this.acc / n,
      worstFrameMs: Math.max(...this.intervals),
      workMs: sum(this.work) / n,
      worstWorkMs: worstWork,
      renderMs: sum(this.render) / n,
      refreshHz: hz,
      budgetMs: budget,
      headroomMs: budget - worstWork,
      missed: this.intervals.filter((x) => x > budget * 1.5).length,
    };
    this.intervals = [];
    this.work = [];
    this.render = [];
    this.acc = 0;
    return true;
  }

  /** Np. po przeniesieniu okna na inny monitor: szacuj odświeżanie od nowa. */
  resetRefresh(): void { this.periodMs = Infinity; }
}
