import type { SurfaceHit, Vec3, World } from "../core";
import type { FieldWorld } from "./raycast";

/** Oderwany kawałek jako cel dla pocisków: jego pole, położenie środka masy i obrót (local → world). */
export interface BodyPose {
  id: number;
  world: FieldWorld;
  com: Vec3;
  /** Macierz obrotu ciała (16 elementów kolumnami, jak THREE.Matrix4). */
  e: ArrayLike<number>;
  /** Środek masy w układzie pola kawałka (m). */
  comLocal: Vec3;
  /** Promień kuli wokół `com` zawierającej cały materiał kawałka (m); promień, który jej nie przecina, pomijamy bez marszu w polu. */
  radius?: number;
}

/** Wektor z układu świata do układu ciała (obrót odwrotny = transpozycja). */
export function dirToLocal(b: BodyPose, v: Vec3): Vec3 {
  const e = b.e;
  return {
    x: e[0]! * v.x + e[1]! * v.y + e[2]! * v.z,
    y: e[4]! * v.x + e[5]! * v.y + e[6]! * v.z,
    z: e[8]! * v.x + e[9]! * v.y + e[10]! * v.z,
  };
}

export function dirToWorld(b: BodyPose, v: Vec3): Vec3 {
  const e = b.e;
  return {
    x: e[0]! * v.x + e[4]! * v.y + e[8]! * v.z,
    y: e[1]! * v.x + e[5]! * v.y + e[9]! * v.z,
    z: e[2]! * v.x + e[6]! * v.y + e[10]! * v.z,
  };
}

/** Punkt świata → współrzędne pola kawałka. */
export function pointToLocal(b: BodyPose, p: Vec3): Vec3 {
  const d = dirToLocal(b, { x: p.x - b.com.x, y: p.y - b.com.y, z: p.z - b.com.z });
  return { x: d.x + b.comLocal.x, y: d.y + b.comLocal.y, z: d.z + b.comLocal.z };
}

/** Współrzędne pola kawałka → punkt świata. */
export function pointToWorld(b: BodyPose, p: Vec3): Vec3 {
  const d = dirToWorld(b, { x: p.x - b.comLocal.x, y: p.y - b.comLocal.y, z: p.z - b.comLocal.z });
  return { x: d.x + b.com.x, y: d.y + b.com.y, z: d.z + b.com.z };
}

/**
 * Świat dla balistyki: teren (pole gęstości) plus ruchome, oderwane kawałki. Promień jest rzucany
 * w teren i w każdy kawałek (w jego układzie), a wygrywa najbliższe trafienie. Trafienie w kawałek
 * ma ustawione `body`, żeby zniszczenia trafiły do pola kawałka, a nie terenu.
 */
export class CompositeWorld implements World {
  constructor(
    private main: World,
    private bodies: () => Iterable<BodyPose>,
    /** Dodatkowe, analityczne cele (łańcuchy): zwraca trafienie albo null. */
    private extra: ((o: Vec3, d: Vec3, maxDist: number) => SurfaceHit | null) | null = null,
  ) {}

  raycast(origin: Vec3, dir: Vec3, maxDist: number): SurfaceHit | null {
    let best = this.main.raycast(origin, dir, maxDist);
    for (const b of this.bodies()) {
      if (b.radius !== undefined) {
        // Najbliższy punkt odcinka promienia do środka kuli (kierunek jednostkowy): bez przecięcia nie ma trafienia.
        const lim = best ? Math.min(maxDist, best.distance) : maxDist;
        const ox = b.com.x - origin.x, oy = b.com.y - origin.y, oz = b.com.z - origin.z;
        const dl = Math.hypot(dir.x, dir.y, dir.z) || 1, ux = dir.x / dl, uy = dir.y / dl, uz = dir.z / dl;
        const t = Math.max(0, Math.min(lim, ox * ux + oy * uy + oz * uz));
        const qx = ox - ux * t, qy = oy - uy * t, qz = oz - uz * t;
        if (qx * qx + qy * qy + qz * qz > b.radius * b.radius) continue;
      }
      const h = b.world.raycast(pointToLocal(b, origin), dirToLocal(b, dir), best ? Math.min(maxDist, best.distance) : maxDist);
      if (!h || (best && h.distance >= best.distance)) continue;
      best = {
        ...h,
        point: pointToWorld(b, h.point),
        normal: dirToWorld(b, h.normal),
        body: b.id,
        local: { point: h.point, normal: h.normal, dir: dirToLocal(b, dir) },
      };
    }
    if (this.extra) {
      const h = this.extra(origin, dir, best ? Math.min(maxDist, best.distance) : maxDist);
      if (h && (!best || h.distance < best.distance)) best = h;
    }
    return best;
  }
}
