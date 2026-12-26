import type { Bounds } from "./field";

/** Jedna zmiana pola: obszar (komórki), chwila (ms, zegar wołającego), czy tylko wygląd/uszkodzenie (`low`) i numer kolejny. */
export interface FieldEdit { seq: number; t: number; b: Bounds; low: boolean }

/** Zmiany pola w obszarze od danego numeru: liczba, obwiednia i kilka pierwszych (do raportu oderwania). */
export interface EditsSince {
  /** Zmiany materiału (nie `low`) przecinające obszar. */
  count: number;
  /** Zmiany samego wyglądu lub uszkodzeń (`low`) przecinające obszar. */
  lowCount: number;
  /** Obwiednia zmian materiału przecinających obszar (null: brak). */
  union: Bounds | null;
  /** Pierwsze zmiany (materiał i `low`), najstarsze najpierw. */
  first: FieldEdit[];
  /** Dziennik nie sięga tak daleko wstecz (zmian było więcej niż jego pojemność): wynik niepełny. */
  truncated: boolean;
}

const intersects = (a: Bounds, b: Bounds): boolean =>
  a.i0 <= b.i1 && b.i0 <= a.i1 && a.j0 <= b.j1 && b.j0 <= a.j1 && a.k0 <= b.k1 && b.k0 <= a.k1;

/**
 * Dziennik zmian pola gęstości (pierścień o stałej pojemności). Każda widoczna zmiana pola przechodzi przez oznaczenie chunków do przebudowy
 * (`ChunkManager.markBounds`), więc tam ją zapisujemy. Analiza rozłożona na wiele klatek (`detachOverloadedGen`) zapamiętuje numer na starcie,
 * a przed wycięciem sprawdzamy, czy pole w jej obszarze zmieniło się w międzyczasie (LOG-T2: przekrój liczony na starszym stanie pola).
 */
export class FieldEditLog {
  private readonly ring: FieldEdit[] = [];
  private next = 0;
  constructor(private readonly capacity = 16_384) {}

  /** Numer, który dostanie następna zmiana (zapamiętaj go na starcie analizy). */
  get seq(): number { return this.next; }

  record(b: Bounds, t: number, low = false): void {
    const e: FieldEdit = { seq: this.next++, t, b: { i0: b.i0, j0: b.j0, k0: b.k0, i1: b.i1, j1: b.j1, k1: b.k1 }, low };
    if (this.ring.length < this.capacity) this.ring.push(e);
    else this.ring[e.seq % this.capacity] = e;
  }

  /** Zmiany o numerze ≥ `seq` przecinające obszar `area`. */
  since(seq: number, area: Bounds, maxList = 12): EditsSince {
    const out: EditsSince = { count: 0, lowCount: 0, union: null, first: [], truncated: false };
    const oldest = Math.max(0, this.next - this.ring.length);
    if (seq < oldest) out.truncated = true;
    for (let s = Math.max(seq, oldest); s < this.next; s++) {
      const e = this.ring.length < this.capacity ? this.ring[s]! : this.ring[s % this.capacity]!;
      if (!intersects(e.b, area)) continue;
      if (out.first.length < maxList) out.first.push(e);
      if (e.low) { out.lowCount++; continue; }
      out.count++;
      const u = out.union;
      out.union = u ? { i0: Math.min(u.i0, e.b.i0), j0: Math.min(u.j0, e.b.j0), k0: Math.min(u.k0, e.b.k0), i1: Math.max(u.i1, e.b.i1), j1: Math.max(u.j1, e.b.j1), k1: Math.max(u.k1, e.b.k1) } : { ...e.b };
    }
    return out;
  }
}
