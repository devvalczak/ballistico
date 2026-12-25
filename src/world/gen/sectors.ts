import type { DensityField } from "../field";
import { newMapFile, type BaseId, type MapFile } from "../mapedit";
import { FieldMemory, type FieldPatch } from "./memory";

export interface SectorState { map: MapFile; patch: FieldPatch | null; seen: Uint8Array | null }

/**
 * Odwiedzone sektory mapy generowanej: plik mapy (ziarno, numer, operacje edytora), zmiany pola i odkryta minimapa. Sektor buduje się od
 * nowa z ziarna, a zmiany nakłada `restore`. Nowe ziarno zaczyna nową wyprawę i czyści pamięć.
 */
export class SectorStore {
  readonly memory = new FieldMemory();
  private states = new Map<number, SectorState>();
  private key = "";

  /** Zapamiętuje bieżący sektor i oddaje sektor o numerze `sector`. */
  travel(cur: MapFile, field: DensityField, seen: Uint8Array | null, sector: number): SectorState {
    const g = cur.gen!;
    this.bind(cur);
    this.states.set(g.sector, { map: cur, patch: this.memory.capture(field), seen });
    return this.states.get(sector) ?? { map: { ...newMapFile(cur.name, cur.base as BaseId), gen: { seed: g.seed, sector } }, patch: null, seen: null };
  }
  /** Mapa z innym ziarnem albo bazą = nowa wyprawa. */
  bind(m: MapFile): void {
    const k = m.gen ? `${m.base}:${m.gen.seed}` : "";
    if (k !== this.key) { this.key = k; this.states.clear(); }
  }
  /** Nowa gra: także z tym samym ziarnem sektory zaczynają od zera. */
  reset(): void { this.key = ""; this.states.clear(); }
  get bytes(): number { let n = 0; for (const s of this.states.values()) n += s.patch?.bytes ?? 0; return n; }
}
