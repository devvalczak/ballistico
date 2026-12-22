import { materialMap } from "../../core";
import type { Profile } from "../../core/levels/profile";
import type { Material } from "../../core/types";
import { DensityField, type Bounds, type Grain } from "../field";
import { scanSections, type Section } from "../structure";

/** Wspólne klocki poziomów testowych: pole z gruntem, profile elementów, klocki obciążające, analiza w oknie. */
export const C = 0.025;
export const n = (m: number): number => Math.round(m / C);
export const MATS = materialMap();
export const GROUND_M = 0.5;

export function matOf(id: string): Material {
  const m = MATS.get(id);
  if (!m) throw new Error(`Nieznany materiał: ${id}`);
  return m;
}

/** Pole o wymiarach w metrach z gruntem (gleba) do wysokości GROUND_M. */
export function newField(xm: number, ym: number, zm: number): DensityField {
  const f = new DensityField(n(xm), n(ym), n(zm), C);
  f.fillBox(1, 1, 1, f.nx - 1, n(GROUND_M), f.nz - 1, "soil");
  return f;
}

export const evenCells = (m: number, min = 2): number => Math.max(min, 2 * Math.round(m / C / 2));

export interface ProfileCells {
  /** Komórki przekroju (j = wysokość, k = szerokość) względem lewego dolnego rogu obwiedni. */
  cells: Array<[number, number]>;
  hCells: number;
  wCells: number;
  /** Właściwości przekroju policzone z komórek (to, co naprawdę jest w polu). */
  area: number;
  inertia: number;
  section: number;
  warnings: string[];
}

/** Przekrój zapisany w komórkach pola: prostokąt, walec lub rura (ścianka zaokrąglona w górę do komórki). */
export function profileCells(p: Profile): ProfileCells {
  const warnings: string[] = [];
  const cells: Array<[number, number]> = [];
  let hC: number, wC: number;
  if (p.kind === "rect") {
    hC = evenCells(p.h); wC = evenCells(p.w);
    for (let j = 0; j < hC; j++) for (let k = 0; k < wC; k++) cells.push([j, k]);
    if (Math.abs(hC * C - p.h) > 1e-6 || Math.abs(wC * C - p.w) > 1e-6) warnings.push(`przekrój zaokrąglony do siatki 5 cm: ${(wC * C * 100).toFixed(0)}×${(hC * C * 100).toFixed(0)} cm zamiast ${(p.w * 100).toFixed(1)}×${(p.h * 100).toFixed(1)} cm`);
  } else {
    const D = evenCells(p.w, 4);
    hC = wC = D;
    const R = D / 2;
    const tCells = p.kind === "tube" ? Math.max(1, Math.round((p.t ?? C) / C)) : R;
    if (p.kind === "tube" && (p.t ?? 0) < C - 1e-9) warnings.push(`ścianka ${(((p.t ?? 0) * 1000)).toFixed(1)} mm jest cieńsza niż komórka pola (25 mm): w polu ścianka ma 25 mm, więc masa i sztywność rury są zawyżone (przekrój zastępczy)`);
    if (D * C < 0.1) warnings.push("średnica poniżej 10 cm: element na granicy rozdzielczości analizy nośności (5 cm)");
    for (let j = 0; j < D; j++)
      for (let k = 0; k < D; k++) {
        const dy = j + 0.5 - R, dz = k + 0.5 - R, r = Math.hypot(dy, dz);
        if (r <= R && r >= R - tCells) cells.push([j, k]);
      }
  }
  const A = cells.length * C * C;
  const yc = cells.reduce((s, [j]) => s + (j + 0.5) * C, 0) / cells.length;
  let I = 0;
  for (const [j] of cells) I += C * C * ((j + 0.5) * C - yc) ** 2 + (C * C * C * C) / 12;
  const top = Math.max(...cells.map(([j]) => (j + 1) * C)) - yc, bot = yc - Math.min(...cells.map(([j]) => j * C));
  return { cells, hCells: hC, wCells: wC, area: A, inertia: I, section: I / Math.max(top, bot), warnings };
}

/** Wypełnia element o przekroju `pc` wzdłuż osi x od i0 do i1, dolna krawędź na j0, początek szerokości na k0. */
export function fillAlongX(f: DensityField, pc: ProfileCells, i0: number, i1: number, j0: number, k0: number, mat: string, grain: Grain): void {
  for (const [j, k] of pc.cells) f.fillBox(i0, j0 + j, k0 + k, i1, j0 + j + 1, k0 + k + 1, mat, grain);
}

/** Masa klocka (kg) o podstawie `side × side` komórek i wysokości `h` komórek z materiału `mat`. */
export const blockKg = (mat: string, side: number, h: number): number => matOf(mat).densityKgM3 * C ** 3 * side * side * h;
/** Wysokość klocka (komórki, parzysta, ≥ 2) dla masy docelowej. */
export const blockHeightFor = (mat: string, kg: number, side: number): number => Math.max(2, 2 * Math.round(kg / (matOf(mat).densityKgM3 * C ** 3 * side * side) / 2));

/** Najgorsze przekroje (malejąco wg stosunku naprężenia do wytrzymałości) w oknie nasiania. */
export function worstSections(f: DensityField, win: Bounds): Section[] {
  return scanSections(f, win, MATS, 1e-3, 1, 0).sort((a, b) => b.neck.ratio - a.neck.ratio);
}
