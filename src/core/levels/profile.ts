/**
 * Profile przekroju poprzecznego elementu (czyste wzory geometrii): pole, moment bezwładności względem poziomej osi, wskaźnik zginania.
 * Poziomy testowe (docs/LEVELS.md) liczą z nich teorię niezależnie od symulacji w polu gęstości.
 */
export type ProfileKind = "rect" | "round" | "tube";
export interface Profile {
  kind: ProfileKind;
  /** Prostokąt: szerokość (m, w poprzek zginania) i wysokość (m, w płaszczyźnie zginania). Rura i walec: `w` = średnica zewnętrzna. */
  w: number;
  h: number;
  /** Rura: grubość ścianki (m). */
  t?: number;
}

export interface ProfileProps { area: number; inertia: number; section: number; depth: number }

export function profileProps(p: Profile): ProfileProps {
  if (p.kind === "rect") {
    const area = p.w * p.h, inertia = (p.w * p.h ** 3) / 12;
    return { area, inertia, section: inertia / (p.h / 2), depth: p.h };
  }
  const D = p.w;
  const di = p.kind === "tube" ? Math.max(0, D - 2 * (p.t ?? 0)) : 0;
  const area = (Math.PI / 4) * (D * D - di * di), inertia = (Math.PI / 64) * (D ** 4 - di ** 4);
  return { area, inertia, section: inertia / (D / 2), depth: D };
}

export const G = 9.81;
