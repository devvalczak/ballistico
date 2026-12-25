import type { Vec3 } from "../core";
import { Match, botCount, pickSpawn, type Fighter } from "../core/deathmatch";
import type { Difficulty } from "../core/inventory";
import { createMind } from "../core/senses";
import { DM_CFG, EYE_M, alertShooter, createShooter, pickWeapon, stepShooter, type Foe, type Shooter } from "../core/shooter";
import { alive, type Zombie, type ZombieNav } from "../core/zombie";
import type { ZombieSystem } from "./zombies";

/** Strzał przeciwnika: `owner` = numer zawodnika, `from` = oko, `muzzle` = wylot lufy (błysk i dźwięk). */
export interface BotShot { from: Vec3; dir: Vec3; muzzle: Vec3; weapon: string; ammo: string; owner: number }
export interface DeathmatchHost {
  zombies: ZombieSystem;
  nav: ZombieNav;
  rng: () => number;
  spots: () => ReadonlyArray<{ x: number; y: number; z: number }>;
  /** Miejsce stania przy punkcie (środek przejezdnej komórki) albo null. */
  stand: (p: { x: number; z: number }) => Vec3 | null;
  clearRay: (a: Vec3, b: Vec3) => boolean;
  gun: (weapon: string) => import("three").Object3D | null;
  fire: (s: BotShot) => void;
  respawnPlayer: (at: Vec3) => void;
}
interface Bot { id: number; z: Zombie | null; s: Shooter; seeT: number; seen: Set<number> }
export interface PlayerState { eye: Vec3; feetY: number; alive: boolean }

/** Przeciwnicy w meczu: wzrok, sterowanie (`core/shooter.ts`), strzały, odrodzenia. Reguły meczu: `core/deathmatch.ts`; ciała: `ZombieSystem`. */
export class Deathmatch {
  readonly match: Match;
  private bots: Bot[];
  constructor(private h: DeathmatchHost, private level: Difficulty) {
    this.match = new Match(botCount(level), h.rng);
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

  /** Hałas: przeciwnicy w pobliżu, którzy nikogo nie widzą, sprawdzają miejsce. */
  hear(at: { x: number; z: number }, radiusM: number, from: number): void {
    for (const b of this.bots) if (b.id !== from && b.z && alive(b.z) && Math.hypot(b.z.x - at.x, b.z.z - at.z) < radiusM && this.h.rng() < 0.4) alertShooter(b.s, at);
  }
  /** Trafiony wie, skąd oberwał. */
  hit(z: Zombie, by: number, player: PlayerState): void {
    const b = this.bots.find((q) => q.z === z), a = by === 0 ? player.eye : this.bodyOf(by);
    if (b && a) alertShooter(b.s, a);
  }

  step(dt: number, player: PlayerState): void {
    const { match: m, h } = this;
    if (m.over) { for (const b of this.bots) if (b.z) h.zombies.setAim(b.z.id, 0, false); return; }
    for (const f of m.step(dt)) this.spawn(f, player);
    const foes = this.foes(player);
    for (const b of this.bots) {
      const z = b.z;
      if (!z || !alive(z)) continue;
      if ((b.seeT -= dt) <= 0) { b.seeT = DM_CFG.bot.seeEveryS; this.look(b, z, foes); }
      const o = stepShooter(z, b.s, {
        dt, rng: h.rng, nav: h.nav, skill: DM_CFG.skill[this.level],
        foes: foes.flatMap((f) => (f.id === b.id ? [] : [{ ...f, visible: b.seen.has(f.id) }])),
        roam: () => { const s = h.spots(); return s[Math.floor(h.rng() * s.length)] ?? null; },
      });
      h.zombies.setAim(z.id, b.s.pitch, b.s.aiming);
      if (!o) continue;
      const from = { x: z.x, y: z.y + EYE_M, z: z.z }, dx = o.target.x - from.x, dz = o.target.z - from.z;
      const yaw = Math.atan2(-dx, -dz) + o.yawErr, pitch = Math.atan2(o.aimY - from.y, Math.hypot(dx, dz)) + o.pitchErr;
      const dir = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
      h.fire({ from, dir, muzzle: h.zombies.muzzle(z.id) ?? from, weapon: b.s.weapon, ammo: DM_CFG.weapons[b.s.weapon]!.ammo, owner: b.id });
      h.zombies.recoil(z.id);
    }
  }
  private foes(player: PlayerState): Foe[] {
    const F = this.match.fighters, out: Foe[] = [];
    if (player.alive && F[0]!.safe <= 0) { const e = player.eye.y - player.feetY; out.push({ id: 0, x: player.eye.x, y: player.feetY, z: player.eye.z, chestM: Math.max(0.35, e - 0.4), headM: e, visible: false }); }
    for (const b of this.bots) if (b.z && alive(b.z) && F[b.id]!.safe <= 0) out.push({ id: b.id, x: b.z.x, y: b.z.y, z: b.z.z, chestM: 1.25, headM: 1.62, visible: false });
    return out;
  }
  private look(b: Bot, z: Zombie, foes: readonly Foe[]): void {
    const B = DM_CFG.bot, eye = { x: z.x, y: z.y + EYE_M, z: z.z }, was = b.seen;
    b.seen = new Set();
    for (const f of foes) {
      const dx = f.x - z.x, dz = f.z - z.z, d = Math.hypot(dx, dz);
      if (f.id === b.id || d > B.sightM) continue;
      const cos = d > 0.01 ? (-Math.sin(z.heading) * dx - Math.cos(z.heading) * dz) / d : 1;
      if (d > B.nearM && !was.has(f.id) && cos < Math.cos((B.halfFovDeg * Math.PI) / 180)) continue;
      if (this.h.clearRay(eye, { x: f.x, y: f.y + f.chestM, z: f.z }) || this.h.clearRay(eye, { x: f.x, y: f.y + f.headM, z: f.z })) b.seen.add(f.id);
    }
  }
  private spawn(f: Fighter, player: PlayerState): void {
    const h = this.h, all = this.foes(player).filter((q) => q.id !== f.id);
    if (f.id > 0 && !h.zombies.ready) return;
    const p = pickSpawn(h.spots(), all, (s) => all.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 25 && h.clearRay({ x: s.x, y: s.y + 1.5, z: s.z }, { x: q.x, y: q.y + q.headM, z: q.z })), h.rng);
    const at = p && h.stand(p);
    if (!at) return; // spróbuje w następnej klatce
    if (f.id === 0) { this.match.revive(0); h.respawnPlayer(at); return; }
    const b = this.bots.find((q) => q.id === f.id)!, weapon = pickWeapon(h.rng);
    const z = h.zombies.spawn(at.x, at.y, at.z, { kind: "soldier", mind: createMind("idle"), gun: h.gun(weapon), weapon });
    if (!z) return;
    z.hp = DM_CFG.bot.hp; z.armor = DM_CFG.bot.armor;
    b.z = z; b.s = createShooter(weapon, h.rng); b.seen.clear();
    this.match.revive(f.id);
  }
}
