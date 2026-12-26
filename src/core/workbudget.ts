/**
 * Wspólny limit czasu na skutki zniszczeń w jednej klatce (krater, odrywanie, nowe kawałki, siatki, przeciążenia, przejezdność). Dawniej każdy
 * rodzaj pracy miał własny limit, a limity się sumowały: po serii wybuchów ok. 20 ms na klatkę (logs/ 2026-12-26 02:04). Etapy pytają o przydział
 * w kolejności ważności (najpierw to, co widać); etap, dla którego nic nie zostało, dostaje po `starve` pustych klatkach małą porcję, więc żadna
 * kolejka nie stoi bez końca. Czysta klasa: czas podaje wołający.
 */
const SCRAP_MS = 0.5;
export class FrameBudget {
  private used = 0;
  private waited = new Map<string, number>();
  constructor(public totalMs = 8) {}
  /** Początek klatki. */
  begin(): void { this.used = 0; }
  get left(): number { return Math.max(0, this.totalMs - this.used); }
  /** Czas zużyty przez etap. */
  spend(ms: number): void { this.used += ms; }
  /** Przydział etapu `name` (ms): najwyżej `want`; 0 = w tej klatce nic. `starve` = 0: etap zawsze dostaje co najmniej `min`. */
  grant(name: string, want: number, min = 1.5, starve = 4): number {
    const w = this.waited.get(name) ?? 0;
    if (this.left >= SCRAP_MS && this.left >= Math.min(min, want)) { this.waited.set(name, 0); return Math.min(want, this.left); }
    if (w >= starve) { this.waited.set(name, 0); return Math.min(want, min); }
    this.waited.set(name, w + 1);
    return 0;
  }
  /** Przydział, wykonanie i zapis czasu; false = w tej klatce bez pracy. */
  run(name: string, want: number, fn: (ms: number) => void, min = 1.5, starve = 4): boolean {
    const ms = this.grant(name, want, min, starve);
    if (ms <= 0) return false;
    const t0 = performance.now();
    try { fn(ms); } finally { this.spend(performance.now() - t0); }
    return true;
  }
}
