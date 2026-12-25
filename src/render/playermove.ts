import type * as THREE from "three";
import { WALK_CFG, Walker, type Feet, type WalkWorld } from "../core/walker";
import type { DensityField } from "../world/field";
import { fieldWalk } from "../world/walkworld";
import { FOOT_MU, type BodySolids } from "../world/bodysolids";

export type MoveMode = "walk" | "fly";

/**
 * Ruch gracza, ten sam we wszystkich scenach: chodzenie z grawitacją (`core/walker.ts` na polu gęstości) albo lot bez kolizji. Kamera jest
 * źródłem prawdy: teleport (scena, stoisko, e2e) to zwykłe ustawienie `camera.position`, stopy liczą się z niej od nowa.
 */
export class PlayerMove {
  mode: MoveMode = "walk";
  readonly feet: Feet = { x: 0, y: 0, z: 0 };
  /** Obniżenie oczu (m), np. gracz leży po śmierci. */
  lie = 0;
  /** Kuca (C). */
  crouched = false;
  /** O ile oczy są niżej niż na stojąco (m). */
  get lowered(): number { return this.lie + WALK_CFG.eyeM - this.walker.eye; }
  get grounded(): boolean { return this.walker.grounded; }
  private walker = new Walker();
  private world: WalkWorld | null = null;
  /** Bryły (gruz, belki) jako podłoże i przeszkody, te same co dla zombie (`world/bodysolids.ts`). */
  solids: BodySolids | null = null;
  /** Prędkość nadana uderzeniem bryły (m/s), gaśnie tarciem stóp. */
  private shove = { x: 0, z: 0 };
  /** Prędkość gracza w ostatnim kroku (m/s): do zderzeń z bryłami. */
  readonly vel = { x: 0, y: 0, z: 0 };
  private field: DensityField | null = null;
  /** Wygładzenie skoku kamery na stopniu (m, gaśnie). */
  private bump = 0;
  private last = { x: NaN, y: NaN, z: NaN };

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** Popęd bryły rozłożony na masę gracza (m/s). */
  push(x: number, z: number): void { this.shove.x += x; this.shove.z += z; }

  toggle(): MoveMode { this.mode = this.mode === "walk" ? "fly" : "walk"; this.walker.reset(); this.stand(); return this.mode; }
  toggleCrouch(): boolean { return (this.crouched = this.mode === "walk" && !this.crouched); }
  /** Od razu na stojąco (lot, nowa mapa). */
  stand(): void { this.crouched = false; this.walker.eye = WALK_CFG.eyeM; }

  /** `yaw` = kierunek patrzenia; `fly` wymusza lot (edytor); `frozen` = bez sterowania (martwy), grawitacja działa. */
  update(field: DensityField, keys: ReadonlySet<string>, yaw: number, dt: number, o: { fly?: boolean; frozen?: boolean } = {}): void {
    const p = this.camera.position, C = WALK_CFG, fast = keys.has("ShiftLeft"), fly = this.mode === "fly" || o.fly === true;
    let mx = 0, mz = 0;
    if (!o.frozen) {
      const f = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0), r = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), l = Math.hypot(f, r) || 1;
      mx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) / l; mz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) / l;
    }
    if (field !== this.field) { this.field = field; this.world = this.solids ? this.solids.walk(fieldWalk(field)) : fieldWalk(field); }
    const feet = this.feet;
    if (p.x !== this.last.x || p.y !== this.last.y || p.z !== this.last.z) { // teleport albo koniec lotu
      feet.x = p.x; feet.y = p.y - C.eyeM + this.lowered; feet.z = p.z;
      this.walker.reset(); this.bump = 0;
      this.shove.x = this.shove.z = 0;
    }
    if (fly) {
      if (this.lowered !== this.lie) this.stand();
      const s = (fast ? C.flyFastMs : C.flyMs) * dt;
      p.x += mx * s; p.z += mz * s;
      p.y += ((keys.has("Space") ? 1 : 0) - (keys.has("KeyC") ? 1 : 0)) * s;
      feet.x = p.x; feet.y = p.y - C.eyeM; feet.z = p.z;
      this.vel.x = this.vel.y = this.vel.z = 0;
      return;
    }
    if (this.crouched && !o.frozen && ((fast && (mx !== 0 || mz !== 0)) || keys.has("Space"))) this.crouched = false; // bieg i skok prostują
    this.walker.stance(feet, this.crouched, dt, this.world!);
    const s = this.walker.eye < (C.eyeM + C.crouchEyeM) / 2 ? C.crouchMs : fast ? C.sprintMs : C.walkMs, sh = this.shove, x0 = feet.x, y0 = feet.y, z0 = feet.z;
    const shl = Math.hypot(sh.x, sh.z), left = shl > 0 ? Math.max(0, shl - FOOT_MU * C.gravity * dt) / shl : 0;
    this.bump += this.walker.step(feet, mx * s + sh.x, mz * s + sh.z, !o.frozen && keys.has("Space") && this.lowered - this.lie < 0.1, dt, this.world!);
    this.bump = Math.max(-C.stepM, Math.min(C.stepM, this.bump)) * Math.exp(-14 * dt);
    sh.x *= left; sh.z *= left;
    if (dt > 0) { this.vel.x = (feet.x - x0) / dt; this.vel.y = (feet.y - y0) / dt; this.vel.z = (feet.z - z0) / dt; }
    p.set(feet.x, feet.y + C.eyeM - this.bump - this.lowered, feet.z);
    this.last.x = p.x; this.last.y = p.y; this.last.z = p.z;
  }
}
