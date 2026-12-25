import type { Collide } from "../core/ragdoll";
import type { DensityField } from "./field";
import { fieldCollide } from "./navgrid";

/** Styk małej kuli z polem jak `fieldCollide`, ale z normalną z gradientu gęstości: odbicie od skosu i krawędzi nie skacze między kierunkami próbek. */
export function grenadeCollide(f: DensityField): Collide {
  const base = fieldCollide(f);
  return (x, y, z, r) => {
    const h = base(x, y, z, r);
    if (!h) return null;
    const [gx, gy, gz] = f.gradient(x - h.nx * r, y - h.ny * r, z - h.nz * r), l = Math.hypot(gx, gy, gz);
    if (l < 1e-6) return h;
    const nx = -gx / l, ny = -gy / l, nz = -gz / l;
    return nx * h.nx + ny * h.ny + nz * h.nz > 0.6 ? { nx, ny, nz, depth: h.depth } : h;
  };
}
