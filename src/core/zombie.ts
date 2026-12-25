// Zombie w lochach: czysta logika (stan, ruch po polu kierunków, atak, obrażenia stref ciała, fale, zdrowie gracza). Bez DOM i Three.js,
// losowość tylko przez wstrzykiwany rng. Balans w data/zombies.json. Model i animacja: render/zombies.ts; tryb gry: render/dungeonmode.ts.
import cfgJson from "../../data/zombies.json";
import { WALK_CFG, type WalkCfg } from "./walker";
import { bluntLethality, type BluntRegion } from "./bodyimpact";
import { SENSES_CFG, createMind, inView, type Mind, type Point } from "./senses";

export interface ZombieCfg {
  heightM: number; radiusM: number; massKg: number;
  walkMs: [number, number]; runChance: number; runMs: number; crawlMs: number; turnRadS: number;
  reachM: number; attackDamage: number; attackCooldownS: number; attackWindupS: number;
  riseS: number; staggerS: number; staggerJ: number; knockdownS: number; crawlDownS: number; getupS: number; corpseS: number;
  regionJ: Record<ZombieRegion, number>;
  /** Najmniejszy odstęp środków dwóch stojących postaci (m) i największa prędkość rozsuwania (m/s). */
  spacingM: number; pushMs: number;
  /** Zawahanie po każdym trafieniu (s); bezwład ręki: krótki i wydłużany energią (s); ułamek progu strefy, od którego ręka zwisa na stałe, a noga utyka. */
  hitPauseS: number; armLimpS: [number, number]; crippleAt: number; limpSpeed: number;
  blastKnockPa: number; blastKillPa: number;
}
/** Zdrowie gracza (data/zombies.json) i jego wymiary ze wspólnego ruchu (data/player.json). */
export interface PlayerCfg extends WalkCfg { hp: number; regenDelayS: number; regenPerS: number }
export interface WaveCfg { first: number; perWave: number; maxAlive: number; spawnGapS: [number, number]; restS: number; firstDelayS: number }

export const ZOMBIE_CFG = cfgJson.zombie as unknown as ZombieCfg;
export const PLAYER_CFG = { ...WALK_CFG, ...cfgJson.player };
export const WAVE_CFG = cfgJson.waves as unknown as WaveCfg;

/** Typ zombie: zwykły, biegacz, opancerzony (blacha), krzykacz (alarmuje resztę) i cel polowania; `soldier` = uzbrojony człowiek (`core/shooter.ts`): to samo ciało, ale punkty życia zamiast progów stref. */
export type ZombieKind = "walker" | "runner" | "armored" | "screamer" | "target" | "soldier";
export interface KindCfg { from: number; chance: number; perSector: number; max: number; speedMs: [number, number]; tough: number; scale: number }
export const KIND_CFG = cfgJson.kinds as unknown as Record<"armored" | "screamer" | "target", KindCfg> & { armor: { chestMm: number; helmetMm: number }; scream: { lengthS: number; atS: number; radiusM: number } };
export const MELEE_CFG = cfgJson.melee;
/** Losuje typ wg głębokości; null = zwykły albo biegacz (rozstrzyga `runChance`). `alarm`: czy krzyk ma sens (w falach wszystkie i tak gonią). */
export function pickKind(sector: number, rng: () => number, alarm = true): "armored" | "screamer" | null {
  let r = rng();
  for (const k of ["armored", "screamer"] as const) {
    const c = KIND_CFG[k];
    if (sector < c.from || (k === "screamer" && !alarm)) continue;
    const p = Math.min(c.max, c.chance + c.perSector * (sector - c.from));
    if (r < p) return k;
    r -= p;
  }
  return null;
}

export type ZombieRegion = "head" | "torso" | "leg" | "arm";
export type ZombieMode = "rise" | "walk" | "attack" | "stagger" | "down" | "dead";

/** Nawigacja widziana przez zombie (implementacja: `world/navgrid.ts`). */
export interface ZombieNav {
  direction(x: number, z: number, y?: number): { x: number; z: number; dist: number } | null;
  /** `y` = wysokość stóp postaci: na mapie z piętrami wybiera poziom; `y1`: linia musi skończyć się na tym piętrze. */
  lineWalkable(x0: number, z0: number, x1: number, z1: number, y0?: number, y1?: number): boolean;
  /** Podłoga pod punktem dla postaci (m), NaN = nie da się tu stać. */
  floorAt(x: number, z: number, y?: number): number;
  /** Droga do dowolnego punktu (szukanie, spacer); null = brak drogi. */
  path?(x0: number, z0: number, x1: number, z1: number, y0?: number, y1?: number): Point[] | null;
}

export interface Zombie {
  id: number;
  x: number; y: number; z: number;
  heading: number;
  speed: number;
  mode: ZombieMode;
  /** Czas w bieżącym trybie (s). */
  t: number;
  crawl: boolean;
  /** Energia oddana strefom (J); lewa i prawa noga osobno ("leg0", "leg1"), ręce tak samo. */
  energy: Map<string, number>;
  attackCd: number;
  /** Faza chodu (rad), do animacji. */
  phase: number;
  /** Ostatnie trafienie: kierunek (do animacji wzdrygnięcia) i czas od niego. */
  hitDir: { x: number; z: number };
  hitT: number;
  cause: string;
  lostArms: number;
  /** Ręka lewa / prawa bezwładna po trafieniu: pozostały czas (s); Infinity = na stałe. */
  armLimp: [number, number];
  /** Utykanie na nogę: −1 = zdrowe nogi, 0 = lewa, 1 = prawa. */
  limpLeg: number;
  /** Świadomość (`core/senses.ts`): śpi, stoi, nasłuchuje, szuka, goni. */
  mind: Mind;
  kind: ZombieKind;
  /** Mnożnik progów stref ciała. */
  tough: number;
  /** Krzykacz: pozostały czas krzyku (s); `screamed` = już alarmował. */
  screamT: number; screamed: boolean;
  /** Tylko `soldier`: punkty życia i pancerz (pochłania część obrażeń jak u gracza). */
  hp: number; armor: number;
}

export function createZombie(id: number, x: number, y: number, z: number, rng: () => number, cfg: ZombieCfg = ZOMBIE_CFG, runChance = cfg.runChance, kind: "armored" | "screamer" | "target" | "soldier" | null = null): Zombie {
  const run = rng() < runChance && !kind, K = kind && kind !== "soldier" ? KIND_CFG[kind] : null, [v0, v1] = K ? K.speedMs : cfg.walkMs;
  return {
    id, x, y, z, heading: rng() * Math.PI * 2,
    speed: run ? cfg.runMs : v0 + rng() * (v1 - v0),
    mode: "rise", t: 0, crawl: false, energy: new Map(), attackCd: 0, phase: rng() * Math.PI * 2,
    hitDir: { x: 0, z: 0 }, hitT: 99, cause: "", lostArms: 0, armLimp: [0, 0], limpLeg: -1, mind: createMind(),
    kind: kind ?? (run ? "runner" : "walker"), tough: K ? K.tough : 1, screamT: 0, screamed: false, hp: 100, armor: 0,
  };
}

export interface ZombieEvent { kind: "attack" | "swing" | "died" | "groan" | "alert" | "scream" | "alarm"; zombie: Zombie; damage?: number }

export function alive(z: Zombie): boolean { return z.mode !== "dead"; }

/**
 * Trafienie pocisku w strefę: energia oddana tkance sumuje się w strefie. Głowa lub tułów ponad próg = śmierć; noga ponad próg = pełza;
 * ręka ponad próg = odpada (bez niej słabszy atak). Pojedyncze trafienie ≥ `staggerJ` zatrzymuje na chwilę.
 */
export function hitZombie(z: Zombie, region: ZombieRegion, side: number, energyJ: number, dir: { x: number; z: number }, cfg: ZombieCfg = ZOMBIE_CFG): ZombieEvent | null {
  if (z.mode === "dead") return null;
  const J = z.tough === 1 ? cfg.regionJ : { head: cfg.regionJ.head * z.tough, torso: cfg.regionJ.torso * z.tough, leg: cfg.regionJ.leg * z.tough, arm: cfg.regionJ.arm * z.tough };
  const key = region === "leg" || region === "arm" ? `${region}${side}` : region;
  const e = (z.energy.get(key) ?? 0) + Math.max(0, energyJ);
  z.energy.set(key, e);
  const l = Math.hypot(dir.x, dir.z) || 1;
  z.hitDir = { x: dir.x / l, z: dir.z / l };
  z.hitT = 0;
  if ((region === "head" || region === "torso") && e >= J[region]) return kill(z, region === "head" ? "głowa" : "tułów");
  if (region === "leg" && e >= J.leg && !z.crawl) { z.crawl = true; z.speed = cfg.crawlMs; setMode(z, "down"); return null; }
  if (region === "arm" && e >= J.arm && e - energyJ < J.arm) z.lostArms++;
  // Reakcja bez odcięcia: ręka opada bezwładnie (dłużej po mocnym trafieniu), ciężko ranna już się nie podnosi; ranna noga utyka.
  if (region === "arm") {
    const s = side === 0 ? 0 : 1, t = cfg.armLimpS[0] + cfg.armLimpS[1] * Math.min(1, energyJ / cfg.staggerJ);
    z.armLimp[s] = e >= cfg.crippleAt * J.arm ? Infinity : Math.max(z.armLimp[s], t);
  }
  if (region === "leg" && !z.crawl && e >= cfg.crippleAt * J.leg) z.limpLeg = side;
  if (energyJ >= cfg.staggerJ && (z.mode === "walk" || z.mode === "attack")) setMode(z, "stagger");
  return null;
}

/** Fala w powietrzu (nadciśnienie w Pa u zombie): powyżej progu śmiertelności niszczy, powyżej progu płuc powala. */
export function blastZombie(z: Zombie, pa: number, dir: { x: number; z: number }, cfg: ZombieCfg = ZOMBIE_CFG): ZombieEvent | null {
  if (z.mode === "dead") return null;
  const l = Math.hypot(dir.x, dir.z) || 1;
  z.hitDir = { x: dir.x / l, z: dir.z / l };
  z.hitT = 0;
  if (pa >= cfg.blastKillPa) return kill(z, "fala");
  if (pa >= cfg.blastKnockPa) setMode(z, "down");
  return null;
}

/**
 * Uderzenie bryłą (gruz, belka): śmierć z prawdopodobieństwem uderzenia tępego w strefę (`core/bodyimpact.ts`, `roll` 0–1 z rng), w nogę: złamanie, więc
 * pełza; `balance`: utrata równowagi z sumy popędów.
 */
export function strikeZombie(z: Zombie, region: BluntRegion, side: number, energyJ: number, roll: number, balance: "stand" | "stagger" | "fall", dir: { x: number; z: number }, cfg: ZombieCfg = ZOMBIE_CFG): ZombieEvent | null {
  if (z.mode === "dead") return null;
  const hurt = roll < bluntLethality(region, energyJ);
  if (balance !== "stand" || hurt) { const l = Math.hypot(dir.x, dir.z) || 1; z.hitDir = { x: dir.x / l, z: dir.z / l }; z.hitT = 0; }
  if (hurt && region !== "limbs") return kill(z, "gruz");
  if (hurt && !z.crawl && z.kind !== "soldier") { z.crawl = true; z.speed = cfg.crawlMs; z.limpLeg = side; setMode(z, "down"); }
  else if (balance === "fall" && z.mode !== "down") setMode(z, "down");
  else if (balance === "stagger" && (z.mode === "walk" || z.mode === "attack")) setMode(z, "stagger");
  return null;
}

/** Czy zombie da się po cichu zabić z bliska: śpi albo nie goni i patrzy gdzie indziej. */
export function unawareOf(z: Zombie, player: Point): boolean {
  if (z.mode === "dead" || z.mind.state === "chase") return false;
  return z.mind.state === "sleep" || !inView(z, player, Math.hypot(z.x - player.x, z.z - player.z));
}
/** Cichy atak: natychmiastowa śmierć. */
export function takedown(z: Zombie, dir: { x: number; z: number }): ZombieEvent | null {
  if (z.mode === "dead") return null;
  const l = Math.hypot(dir.x, dir.z) || 1;
  z.hitDir = { x: dir.x / l, z: dir.z / l }; z.hitT = 0;
  return kill(z, "cichy atak");
}
/** Krzykacz właśnie wykrył gracza: staje i krzyczy (raz). */
export function startScream(z: Zombie): boolean {
  if (z.kind !== "screamer" || z.screamed || !alive(z)) return false;
  z.screamed = true; z.screamT = KIND_CFG.scream.lengthS;
  return true;
}

/** Bryła tej masy (kg) na leżącym nie pozwala mu wstać: ok. siły wyciskania z klatki piersiowej [P]. */
export const PIN_KG = 50;
export function pinZombie(z: Zombie, massKg: number, cfg: ZombieCfg = ZOMBIE_CFG): void {
  if (z.mode === "down" && massKg >= PIN_KG) z.t = Math.min(z.t, (z.crawl ? cfg.crawlDownS : cfg.knockdownS) - 0.6);
}

/** Trafienie człowieka: `damage` punktów życia (po strefie i energii, `bulletDamage`), pancerz pochłania część tak jak u gracza. */
export function woundSoldier(z: Zombie, damage: number, region: ZombieRegion, dir: { x: number; z: number }, absorb: number): ZombieEvent | null {
  if (z.mode === "dead") return null;
  const l = Math.hypot(dir.x, dir.z) || 1, k = region === "torso" ? Math.min(z.armor, damage * absorb) : 0;
  z.hitDir = { x: dir.x / l, z: dir.z / l }; z.hitT = 0;
  z.armor -= k; z.hp -= damage - k;
  return z.hp <= 0 ? kill(z, region === "head" ? "głowa" : "tułów") : null;
}

function kill(z: Zombie, cause: string): ZombieEvent {
  setMode(z, "dead");
  z.cause = cause;
  return { kind: "died", zombie: z };
}

function setMode(z: Zombie, m: ZombieMode): void {
  z.mode = m;
  z.t = 0;
}

export interface StepCtx {
  nav: ZombieNav;
  player: { x: number; y: number; z: number };
  others: readonly Zombie[];
  rng: () => number;
  dt: number;
  /** Gracz żywy (martwy: zombie przestają atakować i krążą). */
  playerAlive: boolean;
}

/** Jeden krok zombie: tryb, ruch po polu kierunków z rozpychaniem, atak w zasięgu. */
export function stepZombie(z: Zombie, ctx: StepCtx, cfg: ZombieCfg = ZOMBIE_CFG, pr = PLAYER_CFG.radiusM): ZombieEvent[] {
  const ev: ZombieEvent[] = [];
  const { dt, player, nav } = ctx;
  z.t += dt;
  z.hitT += dt;
  z.attackCd = Math.max(0, z.attackCd - dt);
  for (const s of [0, 1] as const) z.armLimp[s] = Math.max(0, z.armLimp[s] - dt);
  const dx = player.x - z.x, dz = player.z - z.z, dist = Math.hypot(dx, dz);
  const dy = Math.abs(player.y - z.y);
  if (z.screamT > 0 && z.mode === "walk") {
    // Krzyk: stoi twarzą do gracza; w `atS` słyszy go reszta. Trafienie z zachwianiem, powalenie i śmierć go przerywają.
    const S = KIND_CFG.scream, a = S.lengthS - z.screamT;
    z.screamT -= dt;
    faceToward(z, dx, dz, cfg.turnRadS * 1.5, dt);
    if (a <= 0) ev.push({ kind: "scream", zombie: z });
    if (a < S.atS && a + dt >= S.atS) ev.push({ kind: "alarm", zombie: z });
    return ev;
  }
  if (z.mode !== "walk" && z.mode !== "rise") z.screamT = 0;
  if (z.kind === "soldier") { // ruch i strzelanie: `core/shooter.ts`; tu tylko dojście do siebie po zachwianiu i powaleniu
    if ((z.mode === "stagger" && z.t >= cfg.staggerS) || (z.mode === "down" && z.t >= cfg.knockdownS)) setMode(z, "walk");
    return ev;
  }
  switch (z.mode) {
    case "dead": return ev;
    case "rise": if (z.mind.state === "sleep") { z.t = 0; return ev; } // śpi: leży, dopóki się nie obudzi
      if (z.t >= cfg.riseS) { setMode(z, "walk"); ev.push({ kind: "groan", zombie: z }); } return ev;
    case "stagger": if (z.t >= cfg.staggerS) setMode(z, "walk"); return ev;
    case "down": if (z.t >= (z.crawl ? cfg.crawlDownS : cfg.knockdownS)) setMode(z, "walk"); return ev;
    case "attack": {
      faceToward(z, dx, dz, cfg.turnRadS * 2, dt);
      const windup = cfg.attackWindupS * (z.crawl ? 1.4 : 1);
      if (z.t >= windup && z.attackCd <= 0) {
        z.attackCd = cfg.attackCooldownS;
        ev.push({ kind: "swing", zombie: z });
        const reach = (z.crawl ? 0.6 : cfg.reachM) + pr;
        if (ctx.playerAlive && dist <= reach * 1.25 && dy < 1.3) {
          const dmg = cfg.attackDamage * (z.lostArms >= 2 ? 0.4 : z.lostArms === 1 ? 0.7 : 1) * (z.crawl ? 0.6 : 1);
          ev.push({ kind: "attack", zombie: z, damage: dmg });
        }
      }
      if (z.t >= windup + 0.35) setMode(z, "walk");
      return ev;
    }
    case "walk": break;
  }
  // Ruch: wprost do gracza, gdy linia jest przejezdna i blisko; inaczej po polu kierunków; martwy gracz = błądzenie.
  let wx = 0, wz = 0;
  const hunt = z.mind.state === "chase";
  if (!hunt) {
    const w = unaware(z, ctx, dt);
    if (!w) return ev;
    wx = w.x; wz = w.z;
  } else if (ctx.playerAlive && dist < 7 && nav.lineWalkable(z.x, z.z, player.x, player.z, z.y, player.y)) { wx = dx / (dist || 1); wz = dz / (dist || 1); }
  else if (ctx.playerAlive) { const d = nav.direction(z.x, z.z, z.y); if (d) { wx = d.x; wz = d.z; } }
  if (hunt && (!ctx.playerAlive || (wx === 0 && wz === 0))) {
    if (ctx.rng() < dt * 0.5) z.heading += (ctx.rng() - 0.5) * 2;
    wx = -Math.sin(z.heading) * 0.4; wz = -Math.cos(z.heading) * 0.4;
  }
  const r = cfg.radiusM;
  const reach = (z.crawl ? 0.6 : cfg.reachM) + pr;
  if (hunt && ctx.playerAlive && dist <= reach && dy < 1.3) {
    if (z.attackCd <= 0) setMode(z, "attack");
    faceToward(z, dx, dz, cfg.turnRadS, dt);
    return ev;
  }
  const wl = Math.hypot(wx, wz);
  if (wl > 1e-4) {
    const pace = Math.min(1, wl);
    wx /= wl; wz /= wl;
    // Inni na drodze: kto jest bliżej gracza, ma pierwszeństwo; idący za nim zwalnia i obchodzi go bokiem. Zwłoki omija, gdy jest miejsce.
    let room = 1, side = 0;
    for (const o of ctx.others) {
      if (o === z) continue;
      const ox = o.x - z.x, oz = o.z - z.z, ahead = ox * wx + oz * wz, off = ox * -wz + oz * wx; // off > 0: przeszkoda po prawej
      const lying = o.mode === "dead" || o.mode === "down", wide = lying ? 0.55 : cfg.spacingM;
      if (ahead <= 0 || ahead > 1.6 || Math.abs(off) > wide) continue;
      side += (off > 0 || (off === 0 && z.id > o.id) ? -1 : 1) * (1 - Math.abs(off) / wide) * (1 - ahead / 1.6) * (lying ? 1.2 : 1.8);
      if (!lying && Math.hypot(player.x - o.x, player.z - o.z) < dist) room = Math.min(room, Math.max(0, (Math.hypot(ox, oz) - cfg.spacingM) / 0.45));
    }
    side = Math.max(-1, Math.min(1, side));
    const c = clearDirection(z, wx - wz * side, wz + wx * side, nav, r) ?? clearDirection(z, wx, wz, nav, r) ?? { x: wx, z: wz };
    faceToward(z, c.x, c.z, cfg.turnRadS, dt);
    // Idzie wyłącznie przodem: najpierw obraca się w stronę drogi, dopiero potem rusza pełnym krokiem.
    const fx = -Math.sin(z.heading), fz = -Math.cos(z.heading);
    const along = Math.max(0.1, c.x * fx + c.z * fz);
    const hurt = (z.hitT < cfg.hitPauseS ? 0.25 : 1) * (z.limpLeg >= 0 && !z.crawl ? cfg.limpSpeed : 1);
    const step = z.speed * along * dt * pace * Math.max(0.05, room) * hurt;
    moveOnNav(z, fx * step, fz * step, nav, r);
    z.phase += step / (z.crawl ? 0.35 : 0.55) * Math.PI;
  }
  return ev;
}

/** Ruch zombie, które nie goni: idzie drogą do celu (hałas, ostatnie miejsce gracza, spacer), rozgląda się albo stoi (null). */
function unaware(z: Zombie, ctx: StepCtx, dt: number): { x: number; z: number } | null {
  const m = z.mind, M = SENSES_CFG.mind;
  if (m.state === "suspicious") { if (m.target) faceToward(z, m.target.x - z.x, m.target.z - z.z, ZOMBIE_CFG.turnRadS * 0.6, dt); return null; }
  m.pathCd -= dt;
  if (m.state === "idle" && !m.target && m.roam <= 0 && ctx.nav.path) {
    const a = ctx.rng() * Math.PI * 2, r = M.roamM * (0.4 + 0.6 * ctx.rng());
    m.target = { x: z.x + Math.cos(a) * r, y: z.y, z: z.z + Math.sin(a) * r }; m.stale = true;
    m.roam = M.roamS[0]! + ctx.rng() * (M.roamS[1]! - M.roamS[0]!);
  }
  if (m.target && m.stale && m.pathCd <= 0) {
    m.stale = false; m.pathCd = 0.6; m.t = 0;
    m.path = ctx.nav.path?.(z.x, z.z, m.target.x, m.target.z, z.y, m.target.y) ?? [];
    if (m.state === "idle") { let l = 0, p: Point = z; for (const q of m.path) { l += Math.hypot(q.x - p.x, q.z - p.z); p = q; } if (l > 2.5 * M.roamM) m.path = []; } // spacer blisko, nie dookoła mapy
  }
  while (m.path.length && Math.hypot(m.path[0]!.x - z.x, m.path[0]!.z - z.z) < 0.4) { m.path.shift(); m.t = 0; }
  if (m.path.length && m.t > 8) m.path = []; // nie dochodzi do następnego punktu (tłok, gruz)
  const q = m.path[0];
  if (!q) {
    if (m.state === "idle") { if (!m.stale) m.target = null; }
    else z.heading += Math.sin(m.t * 1.3 + z.id) * 1.1 * dt; // szuka: rozgląda się na miejscu
    return null;
  }
  const l = Math.hypot(q.x - z.x, q.z - z.z) || 1, k = m.state === "idle" ? M.idlePace : M.searchPace;
  return { x: ((q.x - z.x) / l) * k, z: ((q.z - z.z) / l) * k };
}

/** Kierunek najbliższy zadanemu, w którym 35 cm dalej jest podłoga (co 25° na obie strony do 100°); null = nigdzie. */
export function clearDirection(z: Zombie, x: number, zz: number, nav: ZombieNav, r: number): { x: number; z: number } | null {
  const l = Math.hypot(x, zz) || 1, probe = r * 0.8 + 0.12;
  x /= l; zz /= l;
  for (let i = 0; i < 9; i++) {
    const a = Math.ceil(i / 2) * 0.436 * (i % 2 ? 1 : -1), c = Math.cos(a), s = Math.sin(a), dx = x * c - zz * s, dz = x * s + zz * c;
    const h = nav.floorAt(z.x + dx * probe, z.z + dz * probe, z.y);
    if (h === h && h - z.y <= PLAYER_CFG.stepM) return { x: dx, z: dz };
  }
  return null;
}

/**
 * Odstęp między postaciami (wołać raz na krok, po `stepZombie` wszystkich): pary bliższe niż `spacingM` rozsuwają się po podłodze, najwyżej
 * `pushMs`. Atakujący ustępuje mniej, leżący i zombie bez miejsca wcale (cały ruch bierze drugi). Gracz odpycha zombie, zombie gracza nie.
 */
export function separateZombies(list: readonly Zombie[], nav: ZombieNav, player: Point | null, dt: number, cfg: ZombieCfg = ZOMBIE_CFG, pr = PLAYER_CFG.radiusM): void {
  const shift = (z: Zombie, x: number, zz: number): boolean => {
    const h = nav.floorAt(z.x + x, z.z + zz, z.y);
    if (!(h === h) || Math.abs(h - z.y) > PLAYER_CFG.stepM) return false;
    z.x += x; z.z += zz; z.y = h;
    return true;
  };
  const give = (z: Zombie) => (z.mode === "down" ? 0 : z.mode === "attack" ? 0.3 : 1), max = cfg.pushMs * dt;
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    if (a.mode === "dead") continue;
    for (let j = 0; j < i; j++) {
      const b = list[j]!;
      if (b.mode === "dead" || Math.abs(a.y - b.y) > 1) continue;
      let dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz);
      if (d >= cfg.spacingM) continue;
      if (d < 1e-3) { dx = Math.cos(a.id * 2.4); dz = Math.sin(a.id * 2.4); d = 1; } // to samo miejsce: rozchodzą się w stałym kierunku
      const real = Math.hypot(a.x - b.x, a.z - b.z), m = Math.min(cfg.spacingM - real, 2 * max), wa = give(a), wb = give(b), w = wa + wb;
      if (w === 0) continue;
      const ux = dx / d, uz = dz / d, ma = (m * wa) / w, mb = (m * wb) / w;
      const oa = ma > 0 && shift(a, ux * ma, uz * ma), ob = mb > 0 && shift(b, -ux * mb, -uz * mb);
      if (!oa && ob && ma > 0) shift(b, -ux * ma, -uz * ma);
      else if (!ob && oa && mb > 0) shift(a, ux * mb, uz * mb);
    }
    if (!player || a.mode === "down" || (player.y !== undefined && Math.abs(player.y - a.y) > 1.6)) continue;
    const px = a.x - player.x, pz = a.z - player.z, pd = Math.hypot(px, pz), need = pr + cfg.radiusM;
    if (pd < need && pd > 1e-3) { const m = Math.min(need - pd, 3 * dt); shift(a, (px / pd) * m, (pz / pd) * m); }
  }
}

export function faceToward(z: Zombie, x: number, zz: number, rate: number, dt: number): void {
  if (Math.abs(x) + Math.abs(zz) < 1e-6) return;
  const target = Math.atan2(-x, -zz);
  let d = target - z.heading;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  z.heading += Math.max(-rate * dt, Math.min(rate * dt, d));
}

/** Podłoga zniknęła (wybuch, zawalony strop): spada na niższy poziom zamiast wisieć w powietrzu. Wołać raz na krok. */
export function dropToFloor(z: Zombie, nav: ZombieNav, dt: number): void {
  const h = nav.floorAt(z.x, z.z, z.y);
  if (h < z.y - 0.05) z.y = Math.max(h, z.y - 6 * dt);
}

/** Przesuwa po podłodze: najpierw cały krok, potem osobno x i z (ślizg po ścianie); stopień do 0,42 m w górę, spadek dowolny. */
export function moveOnNav(z: Zombie, mx: number, mz: number, nav: ZombieNav, r: number): void {
  // Postać w komórce nieprzejezdnej (zepchnięta przy murze, stary punkt pojawienia się): idzie, dokąd prowadzi pole, aż wyjdzie.
  const here = nav.floorAt(z.x, z.z, z.y);
  if (!(here === here)) { z.x += mx; z.z += mz; return; }
  const ok = (x: number, zz: number): number => {
    const h = nav.floorAt(x, zz, z.y);
    if (!(h === h) || h - z.y > PLAYER_CFG.stepM) return NaN;
    // Ciało ma promień: sprawdzamy też punkty na obwodzie w kierunku ruchu.
    const l = Math.hypot(x - z.x, zz - z.z) || 1;
    const ex = x + (x - z.x) / l * r * 0.8, ez = zz + (zz - z.z) / l * r * 0.8;
    const he = nav.floorAt(ex, ez, z.y);
    if (!(he === he) || he - z.y > PLAYER_CFG.stepM) return NaN;
    return h;
  };
  let h = ok(z.x + mx, z.z + mz);
  if (h === h) { z.x += mx; z.z += mz; }
  else if ((h = ok(z.x + mx, z.z)) === h) z.x += mx;
  else if ((h = ok(z.x, z.z + mz)) === h) z.z += mz;
  else return;
  z.y = h > z.y ? Math.min(h, z.y + 2.5 * Math.hypot(mx, mz) + 0.02) : h;
}

/** Fale: ile zombie i kiedy wypuścić (czysta, z rng). */
export class WaveDirector {
  wave = 0;
  toSpawn = 0;
  spawned = 0;
  private cd: number;
  resting = true;
  /** Dodatkowe zombie w każdej fali (głębokość). */
  extra = 0;
  /** Mnożnik wielkości fali (trudność). */
  factor = 1;
  constructor(private rng: () => number, private cfg: WaveCfg = WAVE_CFG) {
    this.cd = cfg.firstDelayS;
  }
  /** Zwraca liczbę zombie do wypuszczenia w tej klatce. */
  step(dt: number, aliveCount: number): number {
    this.cd -= dt;
    if (this.resting) {
      if (this.cd > 0) return 0;
      this.wave++;
      this.toSpawn = Math.max(1, Math.round((this.cfg.first + this.cfg.perWave * (this.wave - 1) + this.extra) * this.factor));
      this.spawned = 0;
      this.resting = false;
      this.cd = 0;
    }
    if (this.toSpawn > 0) {
      if (this.cd > 0 || aliveCount >= this.cfg.maxAlive) return 0;
      this.toSpawn--;
      this.spawned++;
      const [a, b] = this.cfg.spawnGapS;
      this.cd = a + this.rng() * (b - a);
      return 1;
    }
    if (aliveCount === 0) { this.resting = true; this.cd = this.cfg.restS; }
    return 0;
  }
  /** Zombie tej fali, które jeszcze nie wyszły albo żyją. */
  remaining(aliveCount: number): number { return this.toSpawn + aliveCount; }
}

/** Zdrowie gracza; odnawia się po przerwie, gdy `regenPerS` > 0 (w grze 0: leczą apteczki). */
export class PlayerHealth {
  hp: number;
  sinceHit = 99;
  /** Największe życie (ulepszenia podnoszą je ponad wartość z danych). */
  max: number;
  constructor(private cfg: PlayerCfg = PLAYER_CFG) { this.hp = this.max = cfg.hp; }
  get alive(): boolean { return this.hp > 0; }
  damage(d: number): void {
    if (this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - d);
    this.sinceHit = 0;
  }
  step(dt: number): void {
    this.sinceHit += dt;
    if (this.hp > 0 && this.sinceHit >= this.cfg.regenDelayS) this.hp = Math.min(this.max, this.hp + this.cfg.regenPerS * dt);
  }
  heal(d: number): void { if (this.hp > 0) this.hp = Math.min(this.max, this.hp + d); }
  reset(): void { this.hp = this.max = this.cfg.hp; this.sinceHit = 99; }
}
