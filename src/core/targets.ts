// Cele (manekiny): czysta logika stanu trafień. Geometria manekina jest w polu gęstości (world/scene.ts), tu tylko podział na
// strefy ciała i reguły powalenia, żeby grę dało się testować bez Three.js. Jednostki: metry (względem stóp), dżule.

export interface TargetRegion {
  id: "head" | "torso" | "legL" | "legR" | "armL" | "armR";
  name: string;
  /** Prostopadłościan strefy względem punktu między stopami na ziemi: [x, y, z] (m). */
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Energia (J) oddana tej strefie, która powala cel (0 = strefa nie powala sama). Wartości rzędu energii obrażeń dla człowieka. */
  downJ: number;
}

/** Wymiary manekina (m): wysokość 1,75 m. Zgodne z `buildMannequin` w scene.ts (komórka 2,5 cm). */
export const MANNEQUIN_REGIONS: readonly TargetRegion[] = [
  { id: "head", name: "głowa", min: [-0.1, 1.5, -0.1], max: [0.1, 1.7, 0.1], downJ: 120 },
  { id: "torso", name: "tułów", min: [-0.2, 0.85, -0.1], max: [0.2, 1.4, 0.1], downJ: 450 },
  { id: "legL", name: "lewa noga", min: [-0.2, 0, -0.06], max: [-0.025, 0.85, 0.06], downJ: 700 },
  { id: "legR", name: "prawa noga", min: [0.025, 0, -0.06], max: [0.2, 0.85, 0.06], downJ: 700 },
  { id: "armL", name: "lewa ręka", min: [-0.3, 0.85, -0.05], max: [-0.2, 1.4, 0.05], downJ: 0 },
  { id: "armR", name: "prawa ręka", min: [0.2, 0.85, -0.05], max: [0.3, 1.4, 0.05], downJ: 0 },
];

/** Strefa, w którą trafia punkt `p` (względem stóp), z zapasem `pad` (m) na rampę gęstości; null poza manekinem. */
export function regionAt(regions: readonly TargetRegion[], p: { x: number; y: number; z: number }, pad = 0.025): TargetRegion | null {
  let best: TargetRegion | null = null;
  let bestD = Infinity;
  for (const r of regions) {
    if (p.x < r.min[0] - pad || p.x > r.max[0] + pad || p.y < r.min[1] - pad || p.y > r.max[1] + pad || p.z < r.min[2] - pad || p.z > r.max[2] + pad) continue;
    const d = Math.hypot(p.x - (r.min[0] + r.max[0]) / 2, p.y - (r.min[1] + r.max[1]) / 2, p.z - (r.min[2] + r.max[2]) / 2);
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}

export interface TargetStatus {
  down: boolean;
  /** Dlaczego cel jest powalony ("głowa", "tułów", "lewa noga", ... albo "konstrukcja": strefa straciła materiał). */
  cause: string | null;
}

/**
 * Cel jest powalony, gdy któraś strefa dostała energię ≥ `downJ` (trafienia sumują się) albo straciła ponad `1 − minIntegrity` swojego
 * materiału (wybuch, odpadnięta noga): wtedy manekin przewraca się też konstrukcyjnie (pole gęstości), a nie tylko w liczniku.
 */
export class TargetState {
  readonly energy = new Map<string, number>();
  hits = 0;
  lastHit = "";
  constructor(readonly regions: readonly TargetRegion[] = MANNEQUIN_REGIONS, readonly minIntegrity = 0.5) {}

  /** Zapisuje trafienie w punkt (względem stóp) z energią oddaną celowi; zwraca strefę lub null, gdy poza manekinem. */
  hit(p: { x: number; y: number; z: number }, energyJ: number): TargetRegion | null {
    const r = regionAt(this.regions, p);
    if (!r) return null;
    this.energy.set(r.id, (this.energy.get(r.id) ?? 0) + Math.max(0, energyJ));
    this.hits++;
    this.lastHit = `${r.name} ${energyJ.toFixed(0)} J`;
    return r;
  }

  /** `integrity`: id strefy → ułamek jej materiału, który został (1 = cała). */
  status(integrity?: ReadonlyMap<string, number>): TargetStatus {
    for (const r of this.regions) {
      if (r.downJ > 0 && (this.energy.get(r.id) ?? 0) >= r.downJ) return { down: true, cause: r.name };
    }
    if (integrity) {
      for (const r of this.regions) {
        if (r.downJ > 0 && (integrity.get(r.id) ?? 1) < this.minIntegrity) return { down: true, cause: `konstrukcja (${r.name})` };
      }
    }
    return { down: false, cause: null };
  }
}
