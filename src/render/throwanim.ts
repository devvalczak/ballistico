/**
 * Rzut granatem w kadrze, bez Three.js (testowalne): sięgnięcie po granat, zawleczka, trzymanie, zamach i wyrzut lewą ręką, powrót ręki na broń.
 * Położenia w układzie kamery (m), kąty w rad. Fizyka zaczyna się w `onRelease`.
 */
export interface ThrowPose { x: number; y: number; z: number; pitch: number; yaw: number; roll: number }
/** `mix` 0–1: ręka na granacie zamiast na broni; `open` 0–1: palce otwarte po wyrzucie; `low` 0–1: opuszczenie broni; `held`: granat w dłoni; `pinned`: zawleczka na miejscu. */
export interface ThrowFrame { pose: ThrowPose; mix: number; open: number; low: number; held: boolean; pinned: boolean }

const FETCH_S = 0.16, READY_S = 0.42, PIN_S = 0.34, WIND_S = 0.13, RELEASE_S = 0.23, FOLLOW_S = 0.38, BACK_S = 0.62;
/** Najkrótszy czas od naciśnięcia do wyrzutu (s) i cały ruch po puszczeniu klawisza. */
export const THROW_MIN_S = READY_S + RELEASE_S, THROW_TAIL_S = BACK_S;

const POUCH: ThrowPose = { x: -0.16, y: -0.4, z: -0.2, pitch: 0.4, yaw: -0.6, roll: 0.3 };
const READY: ThrowPose = { x: -0.13, y: -0.085, z: -0.47, pitch: 0.15, yaw: -1.25, roll: 0.12 };
const WIND: ThrowPose = { x: -0.2, y: 0.03, z: -0.32, pitch: 0.35, yaw: -0.75, roll: -0.65 };
const RELEASE: ThrowPose = { x: -0.07, y: 0.075, z: -0.52, pitch: -0.3, yaw: -0.25, roll: -1.0 };
const FOLLOW: ThrowPose = { x: 0.02, y: -0.2, z: -0.5, pitch: -0.95, yaw: -0.3, roll: -0.9 };
// Rzut spod ręki: zamach dołem.
const WIND_LOW: ThrowPose = { x: -0.17, y: -0.25, z: -0.24, pitch: 0.2, yaw: -1.3, roll: 0.0 };
const RELEASE_LOW: ThrowPose = { x: -0.08, y: -0.1, z: -0.52, pitch: 0.9, yaw: -1.3, roll: 0.0 };
const FOLLOW_LOW: ThrowPose = { x: -0.05, y: 0.02, z: -0.56, pitch: 1.25, yaw: -1.2, roll: 0.0 };

const ease = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mixPose = (a: ThrowPose, b: ThrowPose, k: number): ThrowPose => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, pitch: a.pitch + (b.pitch - a.pitch) * k, yaw: a.yaw + (b.yaw - a.yaw) * k, roll: a.roll + (b.roll - a.roll) * k });

export class ThrowAnim {
  /** Czas przygotowania i (po puszczeniu klawisza) rzutu; null = ręka na broni. */
  private t: number | null = null;
  private go: number | null = null;
  private want = false;
  private low = false;
  /** Granat nie wyleciał z dłoni w ręce gracza (wybuchł): ręka wraca bez wyrzutu. */
  private lost = false;
  onPin: (() => void) | null = null;
  onRelease: ((underhand: boolean) => void) | null = null;

  get active(): boolean { return this.t !== null; }
  /** Granat gotowy w dłoni (zawleczka wyciągnięta, jeszcze nie rzucony). */
  get armed(): boolean { return this.t !== null && this.t >= PIN_S && (this.go === null || this.go < RELEASE_S) && !this.lost; }

  /** Rzut spod ręki wybrany przy puszczeniu klawisza; null = klawisz jeszcze trzymany. */
  get underhand(): boolean | null { return this.want || this.go !== null ? this.low : null; }

  /** Naciśnięcie klawisza; false, gdy ręka jest zajęta poprzednim rzutem. */
  begin(): boolean {
    if (this.t !== null) return false;
    this.t = 0; this.go = null; this.want = false; this.lost = false;
    return true;
  }
  /** Puszczenie klawisza: rzut nastąpi, gdy granat jest gotowy. `underhand`: spod ręki, blisko. */
  release(underhand: boolean): void { if (this.t !== null && this.go === null && !this.want) { this.want = true; this.low = underhand; } }
  /** Granatu nie ma już w dłoni (wybuch w ręce) albo rzut porzucony. */
  drop(): void { if (this.t !== null && (this.go === null || this.go < RELEASE_S)) { this.lost = true; this.go = RELEASE_S; } }
  cancel(): void { this.t = null; this.go = null; this.want = false; }

  update(dt: number): void {
    if (this.t === null) return;
    const a = this.t, b = (this.t += dt);
    if (a < PIN_S && b >= PIN_S && !this.lost) this.onPin?.();
    if (this.go === null) { if (this.want && b >= READY_S) this.go = 0; return; }
    const g0 = this.go, g1 = (this.go += dt);
    if (g0 < RELEASE_S && g1 >= RELEASE_S && !this.lost) this.onRelease?.(this.low);
    if (g1 >= BACK_S) this.cancel();
  }

  frame(): ThrowFrame | null {
    const t = this.t, g = this.go;
    if (t === null) return null;
    const low = ease(0, FETCH_S * 1.4, t) * (g === null ? 1 : 1 - ease(FOLLOW_S, BACK_S, g));
    const pinned = t < PIN_S;
    if (g === null) {
      // Ręka schodzi z broni do ładownicy (przejście `mix`), potem unosi granat; przy wyciąganiu zawleczki lekkie szarpnięcie.
      const p = mixPose(POUCH, READY, ease(FETCH_S, READY_S, t)), jerk = Math.max(0, 1 - Math.abs(t - PIN_S) / 0.06);
      p.x -= 0.012 * jerk; p.roll += 0.12 * jerk;
      return { pose: p, mix: ease(0, FETCH_S, t), open: 0, low, held: t >= FETCH_S, pinned };
    }
    const W = this.low ? WIND_LOW : WIND, R = this.low ? RELEASE_LOW : RELEASE, F = this.low ? FOLLOW_LOW : FOLLOW;
    const pose = g < WIND_S ? mixPose(READY, W, ease(0, WIND_S, g)) : g < RELEASE_S ? mixPose(W, R, ((g - WIND_S) / (RELEASE_S - WIND_S)) ** 1.6) : mixPose(R, F, ease(RELEASE_S, FOLLOW_S, g));
    return { pose, mix: 1 - ease(FOLLOW_S, BACK_S, g), open: ease(RELEASE_S - 0.02, RELEASE_S + 0.05, g), low, held: g < RELEASE_S && !this.lost, pinned };
  }
}
