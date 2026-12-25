// Szukanie osłony przed jednym zagrożeniem. Czyste: widoczność (`clear`) i chodzenie wstrzykuje gra, więc osłoną jest wszystko, co zasłania w polu
// gęstości (mur, skrzynia, samochód), i przestaje nią być, gdy zostanie zniszczone.
import type { Point } from "./senses";
import type { Vec3 } from "./types";
import type { ZombieNav } from "./zombie";

/** Postawa strzelca i wysokość oczu nad stopami (m). */
export type BotStance = "stand" | "crouch" | "prone";
export const STANCE_EYE: Record<BotStance, number> = { stand: 1.5, crouch: 1.0, prone: 0.3 };
/** Czubek głowy nad oczami (m). */
const TOP = 0.15;

export interface Cover {
  hide: Point; hideStance: BotStance;
  /** Skąd strzela: to samo miejsce w wyższej postawie albo krok w bok. */
  peek: Point; peekStance: BotStance;
}
export interface CoverCtx { nav: Pick<ZombieNav, "lineWalkable" | "floorAt">; clear: (a: Vec3, b: Vec3) => boolean; rng: () => number }

/** Połowa szerokości ciała z zapasem na niedokładne dojście (m). */
const HALF = 0.28;
/** Czy stojąc w `p` w tej postawie nie widać z `eye` głowy ani tułowia, na całej szerokości ciała. */
export function hidden(p: Vec3, stance: BotStance, eye: Vec3, clear: CoverCtx["clear"]): boolean {
  const e = STANCE_EYE[stance], l = Math.hypot(p.x - eye.x, p.z - eye.z) || 1, sx = (-(p.z - eye.z) / l) * HALF, sz = ((p.x - eye.x) / l) * HALF;
  for (const h of [e + TOP, e * 0.6]) for (const k of [0, 1, -1]) if (clear(eye, { x: p.x + sx * k, y: p.y + h, z: p.z + sz * k })) return false;
  return true;
}

/** Najbliższa osłona do `maxM` przed kimś, kto patrzy z `eye`; null = nie ma. Bez miejsca do wychylenia się nie nadaje. */
export function findCover(at: Vec3, eye: Vec3, c: CoverCtx, maxM = 7): Cover | null {
  const turn = c.rng() * Math.PI * 2, floor = (x: number, z: number) => c.nav.floorAt(x, z, at.y);
  for (const r of [0, 1.2, 2, 3, 4.2, 5.6, 7]) {
    if (r > maxM) break;
    const n = r === 0 ? 1 : 12;
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2, x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r, y = floor(x, z);
      // Nie w stronę wroga ani tuż przy nim.
      if (!(y === y) || Math.hypot(x - eye.x, z - eye.z) < 3 || (r > 0 && !c.nav.lineWalkable(at.x, at.z, x, z, at.y))) continue;
      const p = { x, y, z }, stance = (["stand", "crouch", "prone"] as const).find((s) => hidden(p, s, eye, c.clear));
      if (!stance) continue;
      const sees = (q: Vec3, s: BotStance) => c.clear({ x: q.x, y: q.y + STANCE_EYE[s], z: q.z }, { x: eye.x, y: eye.y - 0.15, z: eye.z });
      const hide = { x, z };
      if (stance === "prone" && sees(p, "crouch")) return { hide, hideStance: stance, peek: hide, peekStance: "crouch" };
      if (stance !== "stand" && sees(p, "stand")) return { hide, hideStance: stance, peek: hide, peekStance: "stand" };
      if (stance === "prone") continue; // niska osłona bez linii strzału znad niej
      for (const [s, d] of [[1, 0.8], [-1, 0.8], [1, 1.3], [-1, 1.3]] as const) {
        const l = Math.hypot(eye.x - x, eye.z - z) || 1, px = x - ((eye.z - z) / l) * s * d, pz = z + ((eye.x - x) / l) * s * d, py = floor(px, pz);
        if (py === py && c.nav.lineWalkable(x, z, px, pz, y) && sees({ x: px, y: py, z: pz }, "stand")) return { hide, hideStance: stance, peek: { x: px, z: pz }, peekStance: "stand" };
      }
    }
  }
  return null;
}
