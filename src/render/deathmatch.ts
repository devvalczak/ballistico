import type { Vec3 } from "../core";
import { Match, botCount, pickSpawn, type Fighter } from "../core/deathmatch";
import type { Difficulty } from "../core/inventory";
import { createMind } from "../core/senses";
import { GRENADE_CFG, aimThrow } from "../core/grenade";
import { DM_CFG, alertShooter, createShooter, hurtShooter, pickWeapon, stepShooter, type Foe, type Shooter } from "../core/shooter";
import { alive, type Zombie, type ZombieNav } from "../core/zombie";
import type { Pose } from "../world/gen/sector";
import { TEAM_SUIT, type ZombieSystem } from "./zombies";

/** Strzał przeciwnika: `owner` = numer zawodnika, `from` = oko, `muzzle` = wylot lufy (błysk i dźwięk). */
export interface BotShot { from: Vec3; dir: Vec3; muzzle: Vec3; weapon: string; ammo: string; owner: number }
export interface DeathmatchHost {
  zombies: ZombieSystem;
  nav: ZombieNav;
  rng: () => number;
  spots: () => ReadonlyArray<{ x: number; y: number; z: number }>;
  /** Miejsce stania przy punkcie (środek przejezdnej komórki) albo null. */
  stand: (p: Vec3) => Vec3 | null;
  clearRay: (a: Vec3, b: Vec3) => boolean;
  gun: (weapon: string) => import("three").Object3D | null;
  fire: (s: BotShot) => void;
  respawnPlayer: (at: Vec3) => void;
  /** Widoczność: szyba nie zasłania (`clearRay`: droga wolna także dla granatu). */
  seeRay: (a: Vec3, b: Vec3) => boolean;
  /** Dobre stanowiska strzeleckie na mapie (okna, tarasy). */
  posts: () => readonly Pose[];
  /** Rzut przeciwnika i granaty leżące na mapie (wiek w s). */
  toss: (at: Vec3, vel: Vec3, owner: number) => void;
  grenades: () => ReadonlyArray<{ p: Vec3; ageS: number }>;
}
interface Bot { id: number; z: Zombie | null; s: Shooter; seeT: number; seen: Set<number> }
export interface PlayerState { eye: Vec3; feetY: number; alive: boolean }

/** Przeciwnicy w meczu: wzrok, sterowanie (`core/shooter.ts`), strzały, odrodzenia. Reguły meczu: `core/deathmatch.ts`; ciała: `ZombieSystem`. */
export class Deathmatch {
  readonly match: Match;
  private bots: Bot[];
  constructor(private h: DeathmatchHost, private level: Difficulty, teams = false) {
    this.match = new Match(teams ? DM_CFG.teams.perSide * 2 - 1 : botCount(level), h.rng, DM_CFG, teams);
    this.bots = this.match.fighters.slice(1).map((f) => ({ id: f.id, z: null, s: createShooter(pickWeapon(h.rng), h.rng), seeT: h.rng() * 0.1, seen: new Set() }));
  }
  /** Zawodnik, do którego należy ta postać. */
  fighterOf(z: Zombie): Fighter | null { const b = this.bots.find((q) => q.z === z); return b ? this.match.fighters[b.id]! : null; }
  bodyOf(id: number): Zombie | null { return this.bots.find((b) => b.id === id)?.z ?? null; }
  weaponOf(z: Zombie): string | null { return this.bots.find((b) => b.z === z)?.s.weapon ?? null; }
  /** Świeżo odrodzony: pociski go nie ranią. */
  isSafe(id: number): boolean { return this.match.over || this.match.fighters[id]!.safe > 0; }

  /** Usunięcie wszystkich przeciwników (wyłączenie, zmiana mapy); po włączeniu wracają. */
  sendBack(): void { for (const b of this.bots) { b.z = null; const f = this.match.fighters[b.id]!; f.alive = false; f.respawn = 0.01; } }

  /** Hałas: przeciwnicy w pobliżu, którzy nikogo nie widzą, sprawdzają miejsce; idący na stanowisko (okno, taras) nie dają się odciągnąć. */
  hear(at: { x: number; y: number; z: number }, radiusM: number, from: number): void {
    for (const b of this.bots) if (b.id !== from && !b.s.post && b.z && alive(b.z) && Math.hypot(b.z.x - at.x, b.z.z - at.z) < radiusM && this.h.rng() < 0.4) alertShooter(b.s, at);
  }
  /** Trafiony wie, skąd oberwał. */
  hit(z: Zombie, by: number, player: PlayerState): void {
    const b = this.bots.find((q) => q.z === z), a = by === 0 ? player.eye : this.bodyOf(by);
    if (b && a) hurtShooter(b.s, a, this.h.rng);
  }
  /** Żywi z drużyny gracza (minimapa). */
  mates(): Zombie[] { return this.match.teams ? this.bots.filter((b) => b.z && alive(b.z) && this.match.friendly(0, b.id)).map((b) => b.z!) : []; }

  step(dt: number, player: PlayerState): void {
    const { match: m, h } = this;
    if (m.over) { for (const b of this.bots) if (b.z) h.zombies.setAim(b.z.id, 0, false, b.s.eyeM); return; }
    for (const f of m.step(dt)) this.spawn(f, player);
    const foes = this.foes(player), skill = DM_CFG.skill[this.level], danger = h.grenades().filter((g) => g.ageS > skill.reactS).map((g) => g.p);
    for (const b of this.bots) {
      const z = b.z;
      if (!z || !alive(z)) continue;
      if ((b.seeT -= dt) <= 0) { b.seeT = DM_CFG.bot.seeEveryS; this.look(b, z, foes); if (m.teams && b.seen.size) this.callOut(b, z, foes); }
      const o = stepShooter(z, b.s, {
        dt, rng: h.rng, nav: h.nav, skill, clear: h.seeRay, danger,
        mates: m.teams ? foes.filter((f) => m.friendly(b.id, f.id)) : [],
        canThrow: (to) => this.throwAt(z, to) !== null,
        foes: foes.flatMap((f) => (f.id === b.id || m.friendly(b.id, f.id) ? [] : [{ ...f, visible: b.seen.has(f.id) }])),
        roam: () => { const p = h.posts(); if (p.length && h.rng() < DM_CFG.bot.postChance) return p[Math.floor(h.rng() * p.length)]!; const s = h.spots(); return s[Math.floor(h.rng() * s.length)] ?? null; },
      });
      h.zombies.setAim(z.id, b.s.pitch, b.s.aiming, b.s.eyeM, b.s.wind > 0 ? 1 - b.s.wind / DM_CFG.grenade.windS : 0);
      if (b.s.thrown) {
        const v = this.throwAt(z, b.s.thrown), e = (DM_CFG.grenade.errDeg * Math.PI) / 180, r = () => 1 + (h.rng() - 0.5) * 2 * e;
        b.s.thrown = null;
        if (v) h.toss(this.hand(z), { x: v.x * r() + (h.rng() - 0.5) * e * v.z, y: v.y * r(), z: v.z * r() - (h.rng() - 0.5) * e * v.x }, b.id);
      }
      if (!o) continue;
      const from = { x: z.x, y: z.y + b.s.eyeM, z: z.z }, dx = o.target.x - from.x, dz = o.target.z - from.z;
      const yaw = Math.atan2(-dx, -dz) + o.yawErr, pitch = Math.atan2(o.aimY - from.y, Math.hypot(dx, dz)) + o.pitchErr;
      const dir = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
      h.fire({ from, dir, muzzle: h.zombies.muzzle(z.id) ?? from, weapon: b.s.weapon, ammo: DM_CFG.weapons[b.s.weapon]!.ammo, owner: b.id });
      h.zombies.recoil(z.id);
    }
  }
  private foes(player: PlayerState): Foe[] {
    const F = this.match.fighters, out: Foe[] = [];
    if (player.alive && F[0]!.safe <= 0) { const e = player.eye.y - player.feetY; out.push({ id: 0, x: player.eye.x, y: player.feetY, z: player.eye.z, chestM: e < 0.6 ? 0.18 : Math.max(0.35, e - 0.4), headM: e, visible: false }); }
    for (const b of this.bots) if (b.z && alive(b.z) && F[b.id]!.safe <= 0) out.push({ id: b.id, x: b.z.x, y: b.z.y, z: b.z.z, chestM: Math.max(0.15, b.s.eyeM - 0.27), headM: b.s.eyeM + 0.1, visible: false });
    return out;
  }
  private look(b: Bot, z: Zombie, foes: readonly Foe[]): void {
    const B = DM_CFG.bot, eye = { x: z.x, y: z.y + b.s.eyeM, z: z.z }, was = b.seen;
    b.seen = new Set();
    for (const f of foes) {
      const dx = f.x - z.x, dz = f.z - z.z, d = Math.hypot(dx, dz);
      if (f.id === b.id || d > B.sightM || this.match.friendly(b.id, f.id)) continue;
      const cos = d > 0.01 ? (-Math.sin(z.heading) * dx - Math.cos(z.heading) * dz) / d : 1;
      if (d > B.nearM && !was.has(f.id) && cos < Math.cos((B.halfFovDeg * Math.PI) / 180)) continue;
      if (this.h.seeRay(eye, { x: f.x, y: f.y + f.chestM, z: f.z }) || this.h.seeRay(eye, { x: f.x, y: f.y + f.headM, z: f.z })) b.seen.add(f.id);
    }
  }
  /** Okrzyk do swoich w pobliżu: skąd widać przeciwnika. */
  private callOut(b: Bot, z: Zombie, foes: readonly Foe[]): void {
    const f = foes.find((q) => b.seen.has(q.id))!;
    for (const o of this.bots) if (o !== b && o.z && alive(o.z) && !o.seen.size && this.match.friendly(b.id, o.id) && Math.hypot(o.z.x - z.x, o.z.z - z.z) < 18 && this.h.rng() < 0.05) alertShooter(o.s, f);
  }
  private hand(z: Zombie): Vec3 { return { x: z.x - Math.sin(z.heading) * 0.35, y: z.y + 1.75, z: z.z - Math.cos(z.heading) * 0.35 }; }
  /** Prędkość rzutu z miejsca postaci w punkt na podłodze albo null; ręka celuje zawsze w stronę rzutu. */
  private throwAt(z: Zombie, to: Vec3): Vec3 | null {
    const a = Math.atan2(-(to.x - z.x), -(to.z - z.z));
    return aimThrow(this.hand({ ...z, heading: a }), { x: to.x, y: to.y + 0.05, z: to.z }, GRENADE_CFG.throwMs, this.h.clearRay);
  }
  private spawn(f: Fighter, player: PlayerState): void {
    const h = this.h, all = this.foes(player).filter((q) => q.id !== f.id && !this.match.friendly(f.id, q.id));
    if (f.id > 0 && !h.zombies.ready) return;
    const p = pickSpawn(h.spots(), all, (s) => all.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 25 && h.seeRay({ x: s.x, y: s.y + 1.5, z: s.z }, { x: q.x, y: q.y + q.headM, z: q.z })), h.rng);
    const at = p && h.stand(p);
    if (!at) return; // spróbuje w następnej klatce
    if (f.id === 0) { this.match.revive(0); h.respawnPlayer(at); return; }
    const b = this.bots.find((q) => q.id === f.id)!, weapon = pickWeapon(h.rng);
    const z = h.zombies.spawn(at.x, at.y, at.z, { kind: "soldier", mind: createMind("idle"), gun: h.gun(weapon), weapon, ...(this.match.teams ? { suit: TEAM_SUIT[f.team === 0 ? 0 : 1], mate: f.team === 0 } : {}) });
    if (!z) return;
    z.hp = DM_CFG.bot.hp; z.armor = DM_CFG.bot.armor;
    b.z = z; b.s = createShooter(weapon, h.rng); b.seen.clear();
    this.match.revive(f.id);
  }
}
