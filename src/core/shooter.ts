// Uzbrojony przeciwnik: na kogo patrzy, gdzie idzie, kiedy celuje i strzela. Czyste: kogo widać, podaje tryb gry (`Foe.visible`), losowość z rng.
// Ciało (ruch po podłodze, śmierć, powalenie) to ta sama postać co zombie (`Zombie`, typ `soldier`). Balans: data/deathmatch.json.
import cfgJson from "../../data/deathmatch.json";
import { WEAPONS } from "./data";
import type { Difficulty } from "./inventory";
import type { Point } from "./senses";
import { clearDirection, faceToward, moveOnNav, ZOMBIE_CFG, type Zombie, type ZombieNav, type ZombieRegion } from "./zombie";

export interface SkillCfg { reactS: number; spreadDeg: number[]; settleS: number; headChance: number }
export interface BotWeaponCfg { ammo: string; weight: number; rpm: number; burst: number[]; restS: number[]; idealM: number; moveChance: number }
export interface DeathmatchCfg {
  match: { bots: number; killLimit: number; timeS: number; respawnS: number; protectS: number; supplyS: number; supply: number; maxItems: number; feed: number; dropChance: number };
  loadout: { weapons: string[]; ammo: Record<string, number>; grenades: number; medkits: number; armor: number };
  bot: { hp: number; armor: number; walkMs: number; runMs: number; turnRadS: number; sightM: number; halfFovDeg: number; nearM: number; loseS: number; seeEveryS: number };
  playerDamage: number;
  damage: Record<ZombieRegion, { perJ: number; max: number }>;
  skill: Record<Difficulty, SkillCfg>;
  weapons: Record<string, BotWeaponCfg>;
  names: string[];
}
export const DM_CFG: DeathmatchCfg = cfgJson;

/** Punkty życia zabrane przez pocisk, który oddał `energyJ` tkance w danej strefie: ta sama reguła dla gracza i przeciwników. */
export const bulletDamage = (region: ZombieRegion, energyJ: number, cfg: DeathmatchCfg = DM_CFG): number => Math.min(cfg.damage[region].max, cfg.damage[region].perJ * Math.max(0, energyJ));

/** Ktoś, do kogo można strzelać: gracz (id 0) albo inny przeciwnik. */
export interface Foe { id: number; x: number; y: number; z: number; /** Wysokość środka tułowia i głowy nad stopami (m): kucanie je obniża. */ chestM: number; headM: number; visible: boolean }

export interface Shooter {
  weapon: string;
  mag: number;
  reload: number;
  target: number;
  /** Czas celowania do widocznego celu (s) i od utraty go z oczu. */
  aimT: number; lost: number;
  shotCd: number; burst: number; rest: number;
  /** Celuje w głowę w tej serii. */
  head: boolean;
  /** Ostatnie znane miejsce celu; `heard` = tylko usłyszane. */
  last: Point | null;
  path: Point[]; pathCd: number; stuck: number;
  /** Zmienia miejsce w trakcie walki. */
  dash: boolean;
  /** Dokąd celuje (rad w górę) i czy trzyma broń przy ramieniu: do rysowania. */
  pitch: number; aiming: boolean;
}
const between = (r: readonly number[], rng: () => number): number => r[0]! + rng() * (r[1]! - r[0]!);
const count = (r: readonly number[], rng: () => number): number => r[0]! + Math.floor(rng() * (r[1]! - r[0]! + 1));
const magazine = (weapon: string): number => WEAPONS.find((w) => w.id === weapon)!.magazine;

export function createShooter(weapon: string, rng: () => number, cfg: DeathmatchCfg = DM_CFG): Shooter {
  return { weapon, mag: magazine(weapon), reload: 0, target: -1, aimT: 0, lost: 99, shotCd: 0, burst: count(cfg.weapons[weapon]!.burst, rng), rest: 0, head: false, last: null, path: [], pathCd: rng(), stuck: 0, dash: false, pitch: 0, aiming: false };
}
/** Losuje broń wg wag z danych. */
export function pickWeapon(rng: () => number, cfg: DeathmatchCfg = DM_CFG): string {
  const all = Object.entries(cfg.weapons);
  let r = rng() * all.reduce((s, [, w]) => s + w.weight, 0);
  for (const [id, w] of all) if ((r -= w.weight) < 0) return id;
  return all[0]![0];
}

/** Usłyszany strzał albo trafienie: gdy nikogo nie widzi, sprawdza to miejsce. */
export function alertShooter(s: Shooter, p: Point): void {
  if (s.target >= 0) return;
  s.last = { x: p.x, z: p.z }; s.lost = 0; s.path = []; s.pathCd = 0; s.dash = false;
}

export interface ShooterCtx {
  dt: number; rng: () => number; nav: ZombieNav;
  foes: readonly Foe[];
  skill: SkillCfg;
  /** Losowy punkt mapy do patrolu. */
  roam: () => Point | null;
}
/** Strzał: kierunek na cel z błędem (odchylenie w poziomie i pionie, rad) dolicza strzelający. */
export interface ShotOrder { target: Foe; aimY: number; yawErr: number; pitchErr: number }

/** Błąd celowania (odchylenie standardowe, rad) po `aimT` sekundach patrzenia na cel. */
export function aimSigma(aimT: number, skill: SkillCfg): number {
  const k = Math.min(1, Math.max(0, (aimT - skill.reactS) / skill.settleS));
  return ((skill.spreadDeg[0]! + (skill.spreadDeg[1]! - skill.spreadDeg[0]!) * k) * Math.PI) / 180;
}
const gauss = (rng: () => number): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** Krok przeciwnika: obrót, ruch (zawsze przodem), celowanie, serie, przeładowanie. Zwraca strzał do oddania albo null. */
export function stepShooter(z: Zombie, s: Shooter, c: ShooterCtx, cfg: DeathmatchCfg = DM_CFG): ShotOrder | null {
  const { dt, rng } = c, W = cfg.weapons[s.weapon]!, B = cfg.bot;
  s.shotCd = Math.max(0, s.shotCd - dt); s.rest = Math.max(0, s.rest - dt); s.pathCd -= dt;
  if (s.reload > 0 && (s.reload -= dt) <= 0) { s.reload = 0; s.mag = magazine(s.weapon); }
  if (z.mode !== "walk") { s.aimT = 0; s.aiming = false; return null; }

  // Cel: trzyma się widocznego, inaczej najbliższy widoczny.
  let t = c.foes.find((f) => f.id === s.target && f.visible), d = t ? Math.hypot(t.x - z.x, t.z - z.z) : Infinity;
  for (const f of c.foes) {
    if (!f.visible) continue;
    const q = Math.hypot(f.x - z.x, f.z - z.z);
    if (q < (t ? 0.5 * d : d)) { t = f; d = q; }
  }
  if (!t) {
    s.target = -1; s.aimT = 0; s.aiming = false; s.lost += dt; s.dash = false;
    if (s.mag < 0.4 * magazine(s.weapon) && s.reload <= 0) s.reload = WEAPONS.find((w) => w.id === s.weapon)!.reloadS;
    // Najpierw ostatnie znane miejsce, potem patrol.
    if (!s.path.length && s.pathCd <= 0) {
      s.pathCd = 0.7;
      const goal = s.last ?? c.roam();
      s.last = null;
      if (goal) s.path = c.nav.path?.(z.x, z.z, goal.x, goal.z) ?? [];
    }
    s.pitch *= Math.max(0, 1 - 4 * dt);
    walk(z, s, c, s.lost < B.loseS ? B.runMs : B.walkMs, B.turnRadS);
    return null;
  }
  if (t.id !== s.target) { s.target = t.id; s.aimT = 0; s.head = rng() < c.skill.headChance; if (!s.dash) s.path = []; }
  s.lost = 0; s.last = { x: t.x, z: t.z };
  const far = d > W.idealM;
  if (s.dash && s.path.length) { // biegnie na nowe miejsce: nie strzela w bok ani do tyłu
    s.aiming = false; s.aimT = Math.min(s.aimT, c.skill.reactS);
    walk(z, s, c, B.runMs, B.turnRadS);
    return null;
  }
  s.dash = false;
  faceToward(z, t.x - z.x, t.z - z.z, B.turnRadS, dt);
  const err = Math.atan2(Math.sin(Math.atan2(-(t.x - z.x), -(t.z - z.z)) - z.heading), Math.cos(Math.atan2(-(t.x - z.x), -(t.z - z.z)) - z.heading));
  const aimY = t.y + (s.head ? t.headM : t.chestM), want = Math.atan2(aimY - (z.y + EYE_M), Math.max(0.3, d));
  s.pitch += (want - s.pitch) * Math.min(1, dt * 8);
  s.aiming = s.reload <= 0;
  if (Math.abs(err) < 0.6) s.aimT += dt;
  if (s.mag <= 0) {
    if (s.reload <= 0) { s.reload = WEAPONS.find((w) => w.id === s.weapon)!.reloadS; relocate(z, s, c); }
    return null;
  }
  if (s.reload > 0) return null;
  // Za daleko dla tej broni: między seriami podchodzi kawałek.
  if (far && s.rest > 0 && s.pathCd <= 0) { s.pathCd = 1.5; approach(z, s, c, t); return null; }
  if (s.aimT < c.skill.reactS || s.shotCd > 0 || s.rest > 0 || Math.abs(err) > 0.12) return null;
  s.mag--; s.burst--;
  s.shotCd = 60 / W.rpm;
  const sg = aimSigma(s.aimT, c.skill), shot = { target: t, aimY, yawErr: gauss(rng) * sg, pitchErr: gauss(rng) * sg * 0.6 };
  if (s.burst <= 0) {
    s.burst = count(W.burst, rng); s.rest = between(W.restS, rng); s.head = rng() < c.skill.headChance;
    if (rng() < W.moveChance) relocate(z, s, c);
  }
  return shot;
}
/** Wysokość oczu i broni przy ramieniu nad stopami (m). */
export const EYE_M = 1.5;

/** Krótki bieg na losowe miejsce 2–5 m stąd. */
function relocate(z: Zombie, s: Shooter, c: ShooterCtx): void {
  for (let i = 0; i < 4; i++) {
    const a = c.rng() * Math.PI * 2, r = 2 + 3 * c.rng(), x = z.x + Math.cos(a) * r, y = z.z + Math.sin(a) * r;
    if (!c.nav.lineWalkable(z.x, z.z, x, y)) continue;
    s.path = [{ x, z: y }]; s.dash = true; s.stuck = 0;
    return;
  }
}
/** Podejście o 2–4 m w stronę celu po drodze przejezdnej. */
function approach(z: Zombie, s: Shooter, c: ShooterCtx, t: Point): void {
  const p = c.nav.path?.(z.x, z.z, t.x, t.z) ?? [], q = p[0];
  if (!q) return;
  const l = Math.hypot(q.x - z.x, q.z - z.z) || 1, k = Math.min(1, (2 + 2 * c.rng()) / l);
  s.path = [{ x: z.x + (q.x - z.x) * k, z: z.z + (q.z - z.z) * k }]; s.dash = true; s.stuck = 0;
}

function walk(z: Zombie, s: Shooter, c: ShooterCtx, speed: number, turn: number): void {
  while (s.path.length && Math.hypot(s.path[0]!.x - z.x, s.path[0]!.z - z.z) < 0.35) { s.path.shift(); s.stuck = 0; }
  const q = s.path[0];
  if (!q) return;
  if ((s.stuck += c.dt) > 6) { s.path = []; s.stuck = 0; return; } // tłok, gruz: nowa droga
  const l = Math.hypot(q.x - z.x, q.z - z.z) || 1, r = ZOMBIE_CFG.radiusM;
  const g = clearDirection(z, (q.x - z.x) / l, (q.z - z.z) / l, c.nav, r) ?? { x: (q.x - z.x) / l, z: (q.z - z.z) / l };
  faceToward(z, g.x, g.z, turn, c.dt);
  // Tylko przodem: na zakręcie zwalnia, aż się obróci.
  const fx = -Math.sin(z.heading), fz = -Math.cos(z.heading), along = Math.max(0, g.x * fx + g.z * fz), step = speed * along * along * c.dt;
  z.speed = speed;
  if (step > 0) moveOnNav(z, fx * step, fz * step, c.nav, r);
}
