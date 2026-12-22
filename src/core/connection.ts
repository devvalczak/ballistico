import connectionsJson from "../../data/connections.json";
import type { Material } from "./types";

/**
 * Połączenia elementów: styk dwóch różnych materiałów (poszycie dachu na krokwiach i murłacie, mur na płycie, tynk na cegle, szyba w ramie)
 * trzyma się łącznikami (gwoździe, kotwy, zaprawa, spoina), a nie wytrzymałością samych materiałów. Nośność jest smugłowana na pole styku
 * (MPa na m² styku), więc ten sam kod liczy dach (odrywanie od podpory), ścianę (ścinanie na krawędziach) i każdy inny styk.
 */
export interface ConnectionSpec {
  tensionPa: number;
  shearPa: number;
  /** Przemieszczenie (m), po którym łącznik puszcza. */
  slipM: number;
  kind: string;
  /**
   * Przyczepność na bocznej powierzchni elementu osadzonego w drugim materiale (Pa, AF6): pręt w betonie trzyma się na obwodzie × długość
   * zakotwienia (EC2 8.4.2: f_bd = 2,25·η₁·η₂·f_ctd), a nie na polu czoła. 0 = brak (para bez danych).
   */
  bondPa: number;
}

interface Pair { a: string; b: string; kind: string; tensionMPa: number; shearMPa: number; slipM: number; bondMPa?: number }
const PAIRS = (connectionsJson as { pairs: Pair[] }).pairs;
const TABLE = new Map<string, Pair>();
for (const p of PAIRS) TABLE.set(p.a < p.b ? `${p.a}|${p.b}` : `${p.b}|${p.a}`, p);

const DEFAULT_SHEAR_FACTOR = 1.5;
const DEFAULT_SLIP_M = 0.002;

/** Połączenie dwóch materiałów (kolejność bez znaczenia). Brak wpisu: słabsze `holdMPa` z obu, ścinanie 1,5×. */
export function connectionSpec(a: Pick<Material, "id" | "holdMPa"> | undefined, b: Pick<Material, "id" | "holdMPa"> | undefined): ConnectionSpec {
  const ia = a?.id ?? "?", ib = b?.id ?? "?";
  const p = TABLE.get(ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`);
  if (p) return { tensionPa: p.tensionMPa * 1e6, shearPa: p.shearMPa * 1e6, slipM: p.slipM, kind: p.kind, bondPa: (p.bondMPa ?? 0) * 1e6 };
  const hold = Math.min(a?.holdMPa ?? 0.3, b?.holdMPa ?? 0.3) * 1e6;
  return { tensionPa: hold, shearPa: hold * DEFAULT_SHEAR_FACTOR, slipM: DEFAULT_SLIP_M, kind: "przyczepność (domyślnie)", bondPa: 0 };
}

/**
 * Czy element przytrzymywany `capN` (N) zostanie oderwany przez siłę `force(t)` (N, dodatnia w kierunku ruchu) działającą do `endS`?
 * Masa `massKg` porusza się, gdy siła przekracza nośność powiększoną o siłę stałą `holdN` (ciężar przy odrywaniu w górę); łącznik puszcza
 * po przemieszczeniu `slipM`. Zwraca chwilę i prędkość oderwania. Impuls krótszy niż potrzeba, żeby przesunąć masę o `slipM`, nie oderwie.
 */
export function releaseUnderLoad(massKg: number, force: (t: number) => number, capN: number, holdN: number, slipM: number, endS: number): { released: boolean; t: number; v: number } {
  const steps = 4000;
  const h = endS / steps;
  let x = 0, v = 0;
  for (let i = 0; i < steps; i++) {
    const t = i * h;
    const net = force(t) - capN - holdN;
    if (net > 0 || v > 0) {
      v += (net / massKg) * h;
      if (v < 0) v = 0; // łącznik i ciężar nie cofają elementu wstecz
      x += v * h;
      if (x >= slipM) return { released: true, t, v };
    }
  }
  return { released: false, t: endS, v };
}
