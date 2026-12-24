import type * as THREE from "three";
import { WALK_CFG, Walker, type Feet, type WalkWorld } from "../core/walker";
import type { DensityField } from "../world/field";
import { fieldWalk } from "../world/walkworld";

export type MoveMode = "walk" | "fly";

/**
 * Ruch gracza, ten sam we wszystkich scenach: chodzenie z grawitacją (`core/walker.ts` na polu gęstości) albo lot bez kolizji. Kamera jest
 * źródłem prawdy: teleport (scena, stoisko, e2e) to zwykłe ustawienie `camera.position`, stopy liczą się z niej od nowa.
 */
export class PlayerMove {
  mode: MoveMode = "walk";
  readonly feet: Feet = { x: 0, y: 0, z: 0 };
  /** Obniżenie oczu (m), np. gracz leży po śmierci. */
  crouch = 0;
  private walker = new Walker();
  private world: WalkWorld | null = null;
  private field: DensityField | null = null;
  /** Wygładzenie skoku kamery na stopniu (m, gaśnie). */
  private bump = 0;
  private last = { x: NaN, y: NaN, z: NaN };

  constructor(private camera: THREE.PerspectiveCamera) {}

  toggle(): MoveMode { this.mode = this.mode === "walk" ? "fly" : "walk"; this.walker.reset(); return this.mode; }

  /** `yaw` = kierunek patrzenia; `fly` wymusza lot (edytor); `frozen` = bez sterowania (martwy), grawitacja działa. */
  update(field: DensityField, keys: ReadonlySet<string>, yaw: number, dt: number, o: { fly?: boolean; frozen?: boolean } = {}): void {
    const p = this.camera.position, C = WALK_CFG, fast = keys.has("ShiftLeft"), fly = this.mode === "fly" || o.fly === true;
    let mx = 0, mz = 0;
    if (!o.frozen) {
      const f = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0), r = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), l = Math.hypot(f, r) || 1;
      mx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) / l; mz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) / l;
    }
    if (field !== this.field) { this.field = field; this.world = fieldWalk(field); }
    const feet = this.feet;
    if (p.x !== this.last.x || p.y !== this.last.y || p.z !== this.last.z) { // teleport albo koniec lotu
      feet.x = p.x; feet.y = p.y - C.eyeM + this.crouch; feet.z = p.z;
      this.walker.reset(); this.bump = 0;
    }
    if (fly) {
      const s = (fast ? C.flyFastMs : C.flyMs) * dt;
      p.x += mx * s; p.z += mz * s;
      p.y += ((keys.has("Space") ? 1 : 0) - (keys.has("KeyC") ? 1 : 0)) * s;
      feet.x = p.x; feet.y = p.y - C.eyeM; feet.z = p.z;
      return;
    }
    const s = fast ? C.sprintMs : C.walkMs;
    this.bump += this.walker.step(feet, mx * s, mz * s, !o.frozen && keys.has("Space"), dt, this.world!);
    this.bump = Math.max(-C.stepM, Math.min(C.stepM, this.bump)) * Math.exp(-14 * dt);
    p.set(feet.x, feet.y + C.eyeM - this.bump - this.crouch, feet.z);
    this.last.x = p.x; this.last.y = p.y; this.last.z = p.z;
  }
}
