// Zmysły i świadomość zombie: wzrok (zasięg, kąt, światło, kucanie), słuch, stany od snu do pościgu. Czyste: co widać i słychać, podaje
// `Percept` (promienie i drogę dźwięku liczy tryb gry). Balans: data/senses.json. Ruch wg stanu: core/zombie.ts.
import cfgJson from "../../data/senses.json";

export type MindState = "sleep" | "idle" | "suspicious" | "search" | "chase";
/** Miejsce w rzucie; `y` (wysokość stóp albo oczu) wybiera piętro. */
export interface Point { x: number; y?: number | undefined; z: number }
export interface SensesCfg {
  sight: { rangeM: number; halfAngleDeg: number; nearM: number; nearHalfAngleDeg: number; dark: number; crouch: number; prone: number; still: number; flashlight: number; nearS: number; farS: number };
  hearing: { wallFactor: number; asleep: number; stepGainPerS: number; burstGain: number; cap: number };
  noiseM: { stone: number; crouch: number; walk: number; sprint: number; land: number; shot: Record<string, number>; reload: number; explosion: number; grenadeBounce: number; rubblePerSqrtJ: number; rubbleMinJ: number; heal: number };
  mind: { suspicious: number; search: number; wake: number; holdS: number; decayPerS: number; loseS: number; searchS: number; touchM: number; idlePace: number; searchPace: number; roamS: number[]; roamM: number };
}
export const SENSES_CFG: SensesCfg = cfgJson;

export interface Mind {
  state: MindState;
  /** Wykrycie 0–1 (łuk na HUD); 1 = pościg. */
  detect: number;
  /** Dokąd idzie albo w co się wpatruje; w pościgu ostatnie miejsce, w którym czuł gracza. */
  target: Point | null;
  /** Punkty drogi do `target` (bez punktu startu); `stale` = cel się zmienił, droga do policzenia nie częściej niż co `pathCd` s. */
  path: Point[]; stale: boolean; pathCd: number;
  /** Czas w stanie, od ostatniego bodźca, od utraty gracza w pościgu i do następnego spaceru (s). */
  t: number; calm: number; lost: number; roam: number;
  /** Zawsze wie, gdzie jest gracz (tryb fal). */
  hunter: boolean;
}

export function createMind(state: MindState = "chase", hunter = state === "chase"): Mind {
  return { state, detect: state === "chase" ? 1 : 0, target: null, path: [], stale: false, pathCd: 0, t: 0, calm: 9, lost: 0, roam: 3, hunter };
}

/** Jak widać gracza: światło w jego miejscu 0–1, latarka, kucanie i ruch. */
export interface Visibility { light: number; flashlight: boolean; crouched: boolean; prone?: boolean; moving: boolean }

/** Zasięg, z którego zombie dostrzeże gracza patrząc wprost na niego (m). */
export function sightRange(v: Visibility, cfg: SensesCfg = SENSES_CFG): number {
  const s = cfg.sight, light = Math.max(Math.min(1, Math.max(0, v.light)), v.flashlight ? s.flashlight : 0);
  return s.rangeM * (s.dark + (1 - s.dark) * light) * (v.prone ? s.prone : v.crouched ? s.crouch : 1) * (v.moving ? 1 : s.still);
}

/** Czy kierunek na gracza mieści się w polu widzenia (z bliska szerszym). `heading` jak w `Zombie`: przód = (−sin, −cos). */
export function inView(z: { x: number; z: number; heading: number }, p: Point, dist: number, cfg: SensesCfg = SENSES_CFG): boolean {
  if (dist < 1e-3) return true;
  const c = ((p.x - z.x) * -Math.sin(z.heading) + (p.z - z.z) * -Math.cos(z.heading)) / dist;
  return c >= Math.cos(((dist < cfg.sight.nearM ? cfg.sight.nearHalfAngleDeg : cfg.sight.halfAngleDeg) * Math.PI) / 180);
}

/** Przyrost wykrycia od wzroku (na sekundę); `exposed` = odsłonięta część ciała 0–1. */
export function sightGain(dist: number, range: number, exposed: number, cfg: SensesCfg = SENSES_CFG): number {
  if (exposed <= 0 || dist >= range) return 0;
  const k = Math.min(1, dist / range);
  return exposed / (cfg.sight.nearS + (cfg.sight.farS - cfg.sight.nearS) * k * k);
}

/** Siła dźwięku u zombie 0–1: droga po korytarzach albo prosto przez mury, co krótsze. */
export function noiseStrength(radiusM: number, pathM: number, straightM: number, cfg: SensesCfg = SENSES_CFG): number {
  return radiusM <= 0 ? 0 : Math.max(0, 1 - Math.min(pathM, straightM * cfg.hearing.wallFactor) / radiusM);
}

/** Zasięg słyszalności kroków gracza (m). */
export function stepNoise(speedMs: number, crouched: boolean, grounded: boolean, cfg: SensesCfg = SENSES_CFG): number {
  if (!grounded || speedMs < 0.3) return 0;
  return crouched ? cfg.noiseM.crouch : speedMs > 4 ? cfg.noiseM.sprint : cfg.noiseM.walk;
}

export interface Percept {
  /** Przyrost wykrycia od wzroku na sekundę; 0 = nie widzi. */
  sight: number;
  /** Kroki gracza u zombie 0–1. */
  steps: number;
  /** Nagły dźwięk (strzał, wybuch, gruz) od ostatniego kroku. */
  burst: { x: number; y?: number; z: number; strength: number } | null;
  player: Point;
  playerAlive: boolean;
  /** Odległość do gracza (m) na tym samym poziomie; Infinity = inny poziom. */
  dist: number;
}

function go(m: Mind, s: MindState): void { if (m.state !== s) { m.state = s; m.t = 0; } }
const aim = (m: Mind, p: Point): void => {
  if (m.target && Math.hypot(m.target.x - p.x, m.target.z - p.z) < 0.6) return;
  m.target = { x: p.x, y: p.y, z: p.z }; m.stale = true;
};
const forget = (m: Mind): void => { m.target = null; m.path = []; m.stale = false; };

/** Krok świadomości. Zwraca true, gdy zombie właśnie wykryło gracza (warknięcie, sygnał na HUD). */
export function stepMind(m: Mind, p: Percept, dt: number, cfg: SensesCfg = SENSES_CFG): boolean {
  const M = cfg.mind, H = cfg.hearing;
  m.t += dt;
  if (m.hunter && p.playerAlive) { const was = m.state; go(m, "chase"); m.detect = 1; m.lost = 0; m.target = { x: p.player.x, y: p.player.y, z: p.player.z }; return was !== "chase"; }
  if (!p.playerAlive) { if (m.state !== "sleep") { go(m, "idle"); m.detect = 0; } return false; }
  const asleep = m.state === "sleep", ear = asleep ? H.asleep : 1, touch = !asleep && p.dist < M.touchM;
  const seen = asleep ? 0 : p.sight + (touch ? 2 : 0), heard = p.steps * ear, burst = p.burst && p.burst.strength > 0 ? p.burst : null;

  if (m.state === "chase") {
    if (seen > 0 || heard > 0.05) { m.lost = 0; m.target = { x: p.player.x, y: p.player.y, z: p.player.z }; } else m.lost += dt;
    if (m.lost > M.loseS) { go(m, "search"); m.detect = H.cap; m.calm = 0; m.path = []; m.stale = true; }
    return false;
  }
  // Bodźce: wzrok doprowadza do pościgu, sam słuch najwyżej do szukania.
  const before = m.detect;
  if (heard > 0) m.detect = Math.max(m.detect, Math.min(H.cap, m.detect + heard * H.stepGainPerS * dt));
  if (burst) m.detect = Math.max(m.detect, Math.min(H.cap, m.detect + burst.strength * ear * H.burstGain));
  m.detect = Math.min(1, m.detect + seen * dt);
  if (m.detect > before || seen > 0) {
    m.calm = 0;
    if (seen > 0 || heard > 0) aim(m, p.player); else if (burst) aim(m, burst);
  } else m.calm += dt;
  // Szukający idzie do celu bez uspokajania; reszta zapomina po chwili ciszy.
  if (m.calm > M.holdS && m.state !== "search") m.detect = Math.max(0, m.detect - M.decayPerS * dt);

  if (m.detect >= 1) { go(m, "chase"); m.lost = 0; m.target = { x: p.player.x, y: p.player.y, z: p.player.z }; return true; }
  if (asleep) { if (m.detect >= M.wake) { go(m, m.detect >= M.search ? "search" : "suspicious"); } return false; }
  if (m.state === "search") {
    if (m.calm === 0) m.t = 0;
    if (m.t > M.searchS && !m.path.length && !m.stale) { go(m, "idle"); m.detect = 0; forget(m); m.roam = 2; } // `t` liczy się od nowa w każdym punkcie drogi
  } else if (m.detect >= M.search) go(m, "search");
  else if (m.detect >= M.suspicious) go(m, "suspicious");
  else if (m.state === "suspicious" && m.detect < M.suspicious * 0.4) { go(m, "idle"); forget(m); }
  else if (m.state === "idle") m.roam -= dt;
  return false;
}

/** Zombie trafione albo popchnięte wie, skąd oberwało: od razu goni. */
export function provoke(m: Mind, from: Point): void {
  go(m, "chase"); m.detect = 1; m.lost = 0; m.calm = 0; m.target = { x: from.x, y: from.y, z: from.z }; m.path = [];
}
