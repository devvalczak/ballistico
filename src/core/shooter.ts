// Uzbrojony przeciwnik: na kogo patrzy, gdzie idzie, kiedy celuje i strzela. Czyste: kogo widać, podaje tryb gry (`Foe.visible`), losowość z rng.
// Ciało (ruch po podłodze, śmierć, powalenie) to ta sama postać co zombie (`Zombie`, typ `soldier`). Balans: data/deathmatch.json.
import cfgJson from "../../data/deathmatch.json";
import { WEAPONS } from "./data";
import type { Difficulty } from "./inventory";
import type { Point } from "./senses";
import { STANCE_EYE, findCover, type BotStance, type Cover } from "./cover";
import type { Vec3 } from "./types";
import { clearDirection, faceToward, moveOnNav, ZOMBIE_CFG, type Zombie, type ZombieNav, type ZombieRegion } from "./zombie";

export interface SkillCfg { reactS: number; spreadDeg: number[]; settleS: number; headChance: number }
export interface BotWeaponCfg { ammo: string; weight: number; rpm: number; burst: number[]; restS: number[]; idealM: number; moveChance: number }
export interface DeathmatchCfg {
  match: { bots: number; killLimit: number; timeS: number; respawnS: number; protectS: number; supplyS: number; supply: number; maxItems: number; feed: number; dropChance: number };
  loadout: { weapons: string[]; ammo: Record<string, number>; grenades: number; medkits: number; armor: number };
  /** Osłony, postawy, leczenie. */
  tactics: { coverChance: number; hitChance: number; hideS: number[]; peekS: number; rounds: number; lowHp: number; medkits: number; healS: number; heal: number; suppressS: number; suppressChance: number; crouchM: number; proneM: number; crouchAim: number; proneAim: number };
  grenade: { count: number; windS: number; minM: number; maxM: number; chance: number; waitS: number; mateM: number; fleeM: number; errDeg: number };
  teams: { perSide: number; killLimit: number };
  bot: { /** Szansa, że patrol idzie na stanowisko, i jak długo tam zostaje (s). */ postChance: number; postS: number[]; hp: number; armor: number; walkMs: number; runMs: number; turnRadS: number; sightM: number; halfFovDeg: number; nearM: number; loseS: number; seeEveryS: number };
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
  stance: BotStance;
  /** Obecna wysokość oczu nad stopami (m), dąży do postawy. */
  eyeM: number;
  /** Osłona: idzie do niej, kryje się, wychodzi do strzału, strzela. */
  cover: (Cover & { phase: "go" | "hide" | "out" | "peek"; t: number; rounds: number }) | null; coverCd: number;
  /** Ostrzeliwuje miejsce, w którym cel zniknął. */
  ghost: Foe | null;
  medkits: number; heal: number;
  grenades: number; nadeCd: number;
  /** Zamach (s do puszczenia) i dokąd; `thrown` = właśnie rzucił, odbiera tryb gry. */
  wind: number; nadeTo: Vec3 | null; thrown: Vec3 | null;
  /** Ucieka przed granatem (s). */
  flee: number;
  /** Stanowisko (okno, taras), do którego idzie albo na którym czeka jeszcze `t` s. */
  post: { x: number; z: number; yaw: number; t: number } | null;
}
const between = (r: readonly number[], rng: () => number): number => r[0]! + rng() * (r[1]! - r[0]!);
const count = (r: readonly number[], rng: () => number): number => r[0]! + Math.floor(rng() * (r[1]! - r[0]! + 1));
const magazine = (weapon: string): number => WEAPONS.find((w) => w.id === weapon)!.magazine;

export function createShooter(weapon: string, rng: () => number, cfg: DeathmatchCfg = DM_CFG): Shooter {
  return { weapon, mag: magazine(weapon), reload: 0, target: -1, aimT: 0, lost: 99, shotCd: 0, burst: count(cfg.weapons[weapon]!.burst, rng), rest: 0, head: false, last: null, path: [], pathCd: rng(), stuck: 0, dash: false, pitch: 0, aiming: false,
    stance: "stand", eyeM: STANCE_EYE.stand, cover: null, coverCd: 0, ghost: null, medkits: cfg.tactics.medkits, heal: 0, grenades: cfg.grenade.count, nadeCd: 2 + 3 * rng(), wind: 0, nadeTo: null, thrown: null, flee: 0, post: null };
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
  if (s.cover || s.ghost || s.wind > 0 || s.flee > 0) { s.last = { x: p.x, y: p.y, z: p.z }; return; }
  s.last = { x: p.x, y: p.y, z: p.z }; s.lost = 0; s.path = []; s.pathCd = 0; s.dash = false;
}

export interface ShooterCtx {
  dt: number; rng: () => number; nav: ZombieNav;
  foes: readonly Foe[];
  skill: SkillCfg;
  /** Losowy punkt mapy do patrolu. */
  /** Następny cel patrolu; z `yaw` to stanowisko: zostaje na nim chwilę i patrzy w tę stronę. */
  roam: () => (Point & { yaw?: number }) | null;
  /** Czy odcinek jest wolny od materiału; bez tego przeciwnik nie szuka osłon. */
  clear?: (a: Vec3, b: Vec3) => boolean;
  /** Swoi (drużyna): nie strzela przez nich i nie rzuca granatem obok. */
  mates?: readonly Point[];
  /** Uzbrojone granaty, o których wie. */
  danger?: readonly Vec3[];
  /** Czy da się dorzucić granat w to miejsce. */
  canThrow?: (to: Vec3) => boolean;
}
/** Trafiony: zapamiętuje, skąd, i zwykle od razu chce się schować. */
export function hurtShooter(s: Shooter, from: Point, rng: () => number, cfg: DeathmatchCfg = DM_CFG): void {
  alertShooter(s, from);
  if (!s.cover && rng() < cfg.tactics.hitChance) s.coverCd = -1;
}
/** Strzał: kierunek na cel z błędem (odchylenie w poziomie i pionie, rad) dolicza strzelający. */
export interface ShotOrder { target: Foe; aimY: number; yawErr: number; pitchErr: number }

/** Błąd celowania (odchylenie standardowe, rad) po `aimT` sekundach patrzenia na cel. */
export function aimSigma(aimT: number, skill: SkillCfg): number {
  const k = Math.min(1, Math.max(0, (aimT - skill.reactS) / skill.settleS));
  return ((skill.spreadDeg[0]! + (skill.spreadDeg[1]! - skill.spreadDeg[0]!) * k) * Math.PI) / 180;
}
const gauss = (rng: () => number): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

/** Krok przeciwnika: ucieczka przed granatem, rzut, osłona, obrót, ruch (zawsze przodem), celowanie, serie, przeładowanie. Zwraca strzał do oddania albo null. */
export function stepShooter(z: Zombie, s: Shooter, c: ShooterCtx, cfg: DeathmatchCfg = DM_CFG): ShotOrder | null {
  const { dt, rng } = c, W = cfg.weapons[s.weapon]!, B = cfg.bot, T = cfg.tactics;
  s.shotCd = Math.max(0, s.shotCd - dt); s.rest = Math.max(0, s.rest - dt); s.pathCd -= dt; s.nadeCd -= dt;
  if (s.coverCd > 0) s.coverCd = Math.max(0, s.coverCd - dt);
  if (s.reload > 0 && (s.reload -= dt) <= 0) { s.reload = 0; s.mag = magazine(s.weapon); }
  const eye = STANCE_EYE[s.stance];
  s.eyeM += Math.max(-2.2 * dt, Math.min(2.2 * dt, eye - s.eyeM));
  if (z.mode !== "walk") { s.aimT = 0; s.aiming = false; s.wind = 0; s.stance = "stand"; return null; }
  if (runAway(z, s, c, cfg)) return null;
  if (s.wind > 0) {
    s.aiming = false; s.stance = "stand";
    faceToward(z, s.nadeTo!.x - z.x, s.nadeTo!.z - z.z, B.turnRadS, dt);
    if ((s.wind -= dt) <= 0) { s.wind = 0; s.thrown = s.nadeTo; s.nadeTo = null; s.grenades--; s.nadeCd = cfg.grenade.waitS; }
    return null;
  }

  // Cel: trzyma się widocznego, inaczej najbliższy widoczny.
  let t = c.foes.find((f) => f.id === s.target && f.visible), d = t ? Math.hypot(t.x - z.x, t.z - z.z) : Infinity;
  for (const f of c.foes) {
    if (!f.visible) continue;
    const q = Math.hypot(f.x - z.x, f.z - z.z);
    if (q < (t ? 0.5 * d : d)) { t = f; d = q; }
  }
  if (t) { s.ghost = null; s.lost = 0; s.last = { x: t.x, y: t.y, z: t.z }; }
  else {
    if (s.target >= 0 && s.aiming && s.mag > 0 && rng() < T.suppressChance) s.ghost = seen.get(s) ?? null; // cel właśnie zniknął: resztę serii w to miejsce
    s.target = -1; s.lost += dt;
    if (s.lost > T.suppressS || s.mag <= 0) s.ghost = null;
  }
  if (s.cover && inCover(z, s, c, t, cfg)) { if (!t) s.aimT = 0; return null; }
  if (!t && lob(z, s, c, cfg)) return null;
  if (!t && s.ghost) { t = s.ghost; d = Math.hypot(t.x - z.x, t.z - z.z); s.target = -1; }
  if (!t) {
    s.aimT = 0; s.aiming = false; s.dash = false; s.stance = "stand";
    if (s.mag < 0.4 * magazine(s.weapon) && s.reload <= 0) s.reload = reloadS(s.weapon);
    // Najpierw ostatnie znane miejsce, potem patrol.
    if (s.last) s.post = null;
    if (s.post && !s.path.length) {
      if (Math.hypot(s.post.x - z.x, s.post.z - z.z) < 0.7 && (s.post.t -= dt) > 0) { faceToward(z, -Math.sin(s.post.yaw), -Math.cos(s.post.yaw), B.turnRadS, dt); s.pitch *= Math.max(0, 1 - 4 * dt); return null; }
      s.post = null;
    }
    if (!s.path.length && s.pathCd <= 0) {
      s.pathCd = 0.7;
      const at: (Point & { yaw?: number }) | null = s.last ? null : c.roam(), goal = s.last ?? at;
      if (at?.yaw !== undefined) s.post = { x: at.x, z: at.z, yaw: at.yaw, t: between(B.postS, rng) };
      s.last = null;
      if (goal) s.path = c.nav.path?.(z.x, z.z, goal.x, goal.z, z.y, goal.y) ?? [];
    }
    s.pitch *= Math.max(0, 1 - 4 * dt);
    walk(z, s, c, s.lost < B.loseS ? B.runMs : B.walkMs, B.turnRadS);
    return null;
  }
  const ghost = t === s.ghost;
  if (!ghost) seen.set(s, t);
  if (!ghost && t.id !== s.target) { s.target = t.id; s.aimT = 0; s.head = rng() < c.skill.headChance; s.stance = s.cover?.phase === "peek" ? s.cover.peekStance : pickStance(z, c, t, d, cfg); if (!s.dash) s.path = []; }
  const far = d > W.idealM;
  if (s.dash && s.path.length) { // biegnie na nowe miejsce: nie strzela w bok ani do tyłu
    s.aiming = false; s.stance = "stand"; s.aimT = Math.min(s.aimT, c.skill.reactS);
    walk(z, s, c, B.runMs, B.turnRadS);
    return null;
  }
  s.dash = false;
  // Ranny albo właśnie trafiony chowa się od razu.
  if (!ghost && !s.cover && (s.coverCd < 0 || (z.hp < T.lowHp && s.coverCd === 0)) && takeCover(z, s, c, t, cfg)) return null;
  faceToward(z, t.x - z.x, t.z - z.z, B.turnRadS, dt);
  const a = Math.atan2(-(t.x - z.x), -(t.z - z.z)) - z.heading, err = Math.atan2(Math.sin(a), Math.cos(a));
  const aimY = t.y + (s.head ? t.headM : t.chestM), want = Math.atan2(aimY - (z.y + s.eyeM), Math.max(0.3, d));
  s.pitch += (want - s.pitch) * Math.min(1, dt * 8);
  s.aiming = s.reload <= 0;
  if (Math.abs(err) < 0.6) s.aimT += dt;
  if (s.mag <= 0) {
    if (s.reload <= 0) { s.reload = reloadS(s.weapon); if (!retreat(s) && !takeCover(z, s, c, t, cfg)) relocate(z, s, c); }
    return null;
  }
  if (s.reload > 0) return null;
  // Za daleko dla tej broni: między seriami podchodzi kawałek.
  if (!ghost && !s.cover && far && s.rest > 0 && s.pathCd <= 0) { s.pathCd = 1.5; approach(z, s, c, t); return null; }
  if (s.aimT < c.skill.reactS || s.shotCd > 0 || s.rest > 0 || Math.abs(err) > 0.12 || Math.abs(s.eyeM - STANCE_EYE[s.stance]) > 0.08) return null;
  if (c.mates?.some((m) => inLine(z, t, d, m))) { s.rest = 0.3; relocate(z, s, c); return null; }
  s.mag--; s.burst--;
  s.shotCd = 60 / W.rpm;
  const sg = aimSigma(s.aimT, c.skill) * (s.stance === "prone" ? T.proneAim : s.stance === "crouch" ? T.crouchAim : 1) * (ghost ? 1.3 : 1);
  const shot = { target: t, aimY, yawErr: gauss(rng) * sg, pitchErr: gauss(rng) * sg * 0.6 };
  if (s.burst <= 0) {
    s.burst = count(W.burst, rng); s.rest = between(W.restS, rng); s.head = rng() < c.skill.headChance; s.ghost = null;
    if (!retreat(s)) {
      if (rng() < T.coverChance && takeCover(z, s, c, t, cfg)) return shot;
      if (rng() < W.moveChance) relocate(z, s, c); else s.stance = pickStance(z, c, t, d, cfg);
    }
  }
  return shot;
}
const reloadS = (weapon: string): number => WEAPONS.find((w) => w.id === weapon)!.reloadS;
/** Ostatni widziany cel strzelca (do ostrzału miejsca, w którym zniknął). */
const seen = new WeakMap<Shooter, Foe>();

/** Bez osłony: z daleka klęka, z bardzo daleka się kładzie, o ile stamtąd nadal widzi cel. */
function pickStance(z: Zombie, c: ShooterCtx, t: Foe, d: number, cfg: DeathmatchCfg): BotStance {
  const sees = (s: BotStance) => c.clear?.({ x: z.x, y: z.y + STANCE_EYE[s], z: z.z }, { x: t.x, y: t.y + t.chestM, z: t.z }) ?? false;
  if (d > cfg.tactics.proneM && c.rng() < 0.6 && sees("prone")) return "prone";
  return d > cfg.tactics.crouchM && c.rng() < 0.6 && sees("crouch") ? "crouch" : "stand";
}
/** Swój na linii strzału (bliżej niż cel). */
function inLine(z: Point, t: Point, d: number, m: Point): boolean {
  const ux = (t.x - z.x) / (d || 1), uz = (t.z - z.z) / (d || 1), a = (m.x - z.x) * ux + (m.z - z.z) * uz;
  return a > 0.2 && a < d && Math.abs((m.x - z.x) * uz - (m.z - z.z) * ux) < 0.45;
}

function takeCover(z: Zombie, s: Shooter, c: ShooterCtx, t: Foe, cfg: DeathmatchCfg): boolean {
  if (!c.clear || s.coverCd > 0) return false;
  s.coverCd = 2.5;
  const q = findCover(z, { x: t.x, y: t.y + t.headM, z: t.z }, { nav: c.nav, clear: c.clear, rng: c.rng });
  if (!q) return false;
  s.cover = { ...q, phase: "go", t: between(cfg.tactics.hideS, c.rng), rounds: 0 };
  s.path = [q.hide]; s.dash = false; s.stuck = 0; s.stance = "stand";
  return true;
}
/** Po serii z wychylenia wraca za osłonę. */
function retreat(s: Shooter): boolean {
  if (s.cover?.phase !== "peek") return false;
  s.cover.phase = "go"; s.path = [s.cover.hide]; s.stuck = 0; s.stance = "stand";
  return true;
}
/** Dalej od wybranego miejsca (m) wystawałby zza osłony. */
const AT_COVER_M = 0.12;
/** Prowadzi osłonę; true = ta klatka obsłużona, false = można walczyć (wychylony albo osłona przestała działać). */
function inCover(z: Zombie, s: Shooter, c: ShooterCtx, t: Foe | undefined, cfg: DeathmatchCfg): boolean {
  const v = s.cover!, T = cfg.tactics, leave = () => { s.cover = null; s.stance = "stand"; s.path = []; s.heal = 0; return false; };
  const face = () => { if (s.last) faceToward(z, s.last.x - z.x, s.last.z - z.z, cfg.bot.turnRadS, c.dt); };
  if (v.phase === "go" || v.phase === "out") {
    s.aiming = false;
    // Ta sama kryjówka w wyższej postawie: nie rusza się z miejsca.
    const to = v.phase === "go" ? v.hide : v.peek;
    if (Math.hypot(to.x - z.x, to.z - z.z) > AT_COVER_M) {
      if (!s.path.length) return leave();
      s.stance = "stand";
      walk(z, s, c, v.phase === "go" ? cfg.bot.runMs : cfg.bot.walkMs, cfg.bot.turnRadS, AT_COVER_M);
      if (!s.path.length && Math.hypot(to.x - z.x, to.z - z.z) > AT_COVER_M) return leave(); // zagrodzone
      return true;
    }
    s.path = [];
    if (v.phase === "go") { v.phase = "hide"; v.t = between(T.hideS, c.rng); s.stance = v.hideStance; s.aimT = 0; }
    else { v.phase = "peek"; v.t = T.peekS; s.stance = v.peekStance; }
    return true;
  }
  if (v.phase === "hide") {
    s.aiming = false; s.stance = v.hideStance;
    face();
    if (t && Math.abs(s.eyeM - STANCE_EYE[s.stance]) < 0.05) return leave(); // widzi go ktoś, przed kim to nie zasłania, albo osłona zniknęła
    if (s.reload <= 0 && s.mag < 0.6 * magazine(s.weapon)) s.reload = reloadS(s.weapon);
    if (s.heal > 0) { if ((s.heal -= c.dt) <= 0) { s.heal = 0; s.medkits--; z.hp = Math.min(cfg.bot.hp, z.hp + T.heal); } }
    else if (z.hp < T.lowHp + 10 && s.medkits > 0) s.heal = T.healS;
    if (s.reload > 0 || s.heal > 0) return true;
    if (lob(z, s, c, cfg)) { v.t = 0.6; return true; }
    if ((v.t -= c.dt) > 0) return true;
    if (++v.rounds > T.rounds) return leave();
    v.phase = "out"; s.path = [v.peek]; s.stuck = 0;
    return true;
  }
  if (t) return false; // wychylony i widzi cel: walka
  face();
  s.stance = v.peekStance;
  s.aiming = s.reload <= 0;
  if ((v.t -= c.dt) <= 0) return leave();
  return true;
}

/** Rzuca granat za osłonę, za którą schował się cel. */
function lob(z: Zombie, s: Shooter, c: ShooterCtx, cfg: DeathmatchCfg): boolean {
  const G = cfg.grenade, q = seen.get(s);
  if (!c.canThrow || !q || s.grenades <= 0 || s.nadeCd > 0 || s.lost < 0.6 || s.lost > 6) return false;
  s.nadeCd = 1;
  const d = Math.hypot(q.x - z.x, q.z - z.z), to = { x: q.x, y: q.y, z: q.z };
  if (d < G.minM || d > G.maxM || c.rng() > G.chance || c.mates?.some((m) => Math.hypot(m.x - q.x, m.z - q.z) < G.mateM) || !c.canThrow(to)) return false;
  s.wind = G.windS; s.nadeTo = to; s.path = []; s.dash = false;
  return true;
}
/** Granat w pobliżu: biegnie w miejsce najdalej od niego, najlepiej za przeszkodę. */
function runAway(z: Zombie, s: Shooter, c: ShooterCtx, cfg: DeathmatchCfg): boolean {
  const g = c.danger?.find((q) => Math.hypot(q.x - z.x, q.z - z.z) < cfg.grenade.fleeM && Math.abs(q.y - z.y) < 2.5);
  if (s.flee > 0) s.flee -= c.dt;
  else if (g) {
    let best: Point | null = null, bk = Math.hypot(g.x - z.x, g.z - z.z) + 0.5;
    for (let i = 0; i < 24; i++) {
      const a = (i / 12) * Math.PI * 2, r = i < 12 ? 3 : 5.5, x = z.x + Math.cos(a) * r, w = z.z + Math.sin(a) * r;
      if (!c.nav.lineWalkable(z.x, z.z, x, w, z.y)) continue;
      const k = Math.hypot(x - g.x, w - g.z) + (c.clear && !c.clear({ x: g.x, y: g.y + 0.1, z: g.z }, { x, y: z.y + 1, z: w }) ? 5 : 0);
      if (k > bk) { bk = k; best = { x, z: w }; }
    }
    if (!best) return false;
    s.cover = null; s.ghost = null; s.wind = 0; s.heal = 0; s.dash = false; s.path = [best]; s.stuck = 0; s.flee = 1.8;
  }
  if (s.flee <= 0) return false;
  s.aiming = false; s.stance = "stand";
  walk(z, s, c, cfg.bot.runMs, cfg.bot.turnRadS * 1.3);
  if (!s.path.length && !g) s.flee = 0;
  return true;
}
/** Wysokość oczu i broni przy ramieniu nad stopami (m). */
export const EYE_M = STANCE_EYE.stand;

/** Krótki bieg na losowe miejsce 2–5 m stąd. */
function relocate(z: Zombie, s: Shooter, c: ShooterCtx): void {
  for (let i = 0; i < 4; i++) {
    const a = c.rng() * Math.PI * 2, r = 2 + 3 * c.rng(), x = z.x + Math.cos(a) * r, y = z.z + Math.sin(a) * r;
    if (!c.nav.lineWalkable(z.x, z.z, x, y, z.y)) continue;
    s.path = [{ x, z: y }]; s.dash = true; s.stuck = 0;
    return;
  }
}
/** Podejście o 2–4 m w stronę celu po drodze przejezdnej. */
function approach(z: Zombie, s: Shooter, c: ShooterCtx, t: Point): void {
  const p = c.nav.path?.(z.x, z.z, t.x, t.z, z.y, t.y) ?? [], q = p[0];
  if (!q) return;
  const l = Math.hypot(q.x - z.x, q.z - z.z) || 1, k = Math.min(1, (2 + 2 * c.rng()) / l);
  s.path = [{ x: z.x + (q.x - z.x) * k, z: z.z + (q.z - z.z) * k }]; s.dash = true; s.stuck = 0;
}

function walk(z: Zombie, s: Shooter, c: ShooterCtx, speed: number, turn: number, reach = 0.35): void {
  while (s.path.length && Math.hypot(s.path[0]!.x - z.x, s.path[0]!.z - z.z) < reach) { s.path.shift(); s.stuck = 0; }
  const q = s.path[0];
  if (!q) return;
  if ((s.stuck += c.dt) > 6) { s.path = []; s.stuck = 0; return; } // tłok, gruz: nowa droga
  const l = Math.hypot(q.x - z.x, q.z - z.z) || 1, r = ZOMBIE_CFG.radiusM;
  const g = clearDirection(z, (q.x - z.x) / l, (q.z - z.z) / l, c.nav, r) ?? { x: (q.x - z.x) / l, z: (q.z - z.z) / l };
  faceToward(z, g.x, g.z, turn, c.dt);
  // Tylko przodem: na zakręcie zwalnia, aż się obróci.
  const fx = -Math.sin(z.heading), fz = -Math.cos(z.heading), along = Math.max(0, g.x * fx + g.z * fz), step = Math.min(l, speed * along * along * c.dt);
  z.speed = speed;
  if (step > 0) moveOnNav(z, fx * step, fz * step, c.nav, r);
}
