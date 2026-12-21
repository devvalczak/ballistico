import type { SurfaceHit, Vec3, World } from "../src/core";
import { v3 } from "../src/core";

/**
 * Prosty świat testowy: nieskończona płyta prostopadła do osi X,
 * zajmująca x ∈ [x0, x0 + thickness]. Normalna skierowana w -X (ku strzelcowi).
 * `tilt` pochyla płytę (obrót normalnej wokół Z) do testów kąta padania.
 */
export function slabWorld(materialId: string, x0: number, thickness: number, tiltDeg = 0): World {
  const t = (tiltDeg * Math.PI) / 180;
  const normal: Vec3 = v3(-Math.cos(t), Math.sin(t), 0);
  return {
    raycast(origin, dir, maxDist): SurfaceHit | null {
      if (dir.x <= 1e-9) return null;
      const d = (x0 - origin.x) / dir.x;
      if (d < 0 || d > maxDist) return null;
      const point = v3(origin.x + dir.x * d, origin.y + dir.y * d, origin.z + dir.z * d);
      // grubość wzdłuż toru przy pochylonej płycie
      const cos = Math.max(Math.abs(dir.x), 1e-3);
      return { point, normal, materialId, distance: d, thickness: thickness / cos };
    },
  };
}

export const emptyWorld: World = { raycast: () => null };
