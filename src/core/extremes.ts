// Wykrywanie wartości fizycznych spoza rozsądnego zakresu (NaN, nagłe skoki, zawyżone lub zaniżone liczby). Moduł jest czysty:
// sam nic nie zapisuje, tylko oddaje zdarzenie do ujścia (`setExtremeSink`), które w grze zapisuje je do logu (render/crashlog.ts).
// Progi dobieramy z fizyki (np. nie ma ciała lecącego 100 m/s po wybuchu 1,5 MJ), a po analizie logów poprawiamy model, nie progi.

export interface ExtremeEvent {
  name: string;
  value: number;
  lo: number;
  hi: number;
  detail?: Record<string, unknown>;
}

let sink: ((e: ExtremeEvent) => void) | null = null;

/** Podpina odbiorcę zdarzeń (null = wyłączone, testy i skrypty). */
export function setExtremeSink(fn: ((e: ExtremeEvent) => void) | null): void {
  sink = fn;
}

/**
 * Sprawdza, czy `value` mieści się w [lo, hi] i jest liczbą skończoną. Poza zakresem zgłasza zdarzenie (`detail` liczone leniwie,
 * tylko wtedy) i zwraca true, żeby wołający mógł zabezpieczyć dalsze obliczenia (np. usunąć ciało z NaN).
 */
export function extreme(name: string, value: number, lo: number, hi: number, detail?: () => Record<string, unknown>): boolean {
  if (Number.isFinite(value) && value >= lo && value <= hi) return false;
  sink?.({ name, value, lo, hi, detail: detail ? detail() : undefined });
  return true;
}
