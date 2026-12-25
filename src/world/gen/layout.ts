import { createRng } from "../../core/rng";

/**
 * Układ mapy z presetów (podejście proceduralne: reguły i ziarno, to samo ziarno = ta sama mapa). Ten plik nie wie, co budują presety: zna tylko
 * ich obrys w modułach i gniazda (miejsca przejść). Mapa rośnie od wejścia: do wolnego gniazda dokłada się losowy preset, który tam pasuje,
 * potem część stykających się gniazd zamyka się w pętle, a wyjście trafia w miejsce najdalsze od wejścia. Droga po drzewie jest zawsze
 * przejezdna; zablokowane bywają tylko pętle. Czyste, bez pola gęstości.
 */

/** Strona modułu: 0 = −z, 1 = +x, 2 = +z, 3 = −x (zgodnie z ruchem wskazówek zegara, patrząc z góry). */
export type Side = 0 | 1 | 2 | 3;
export const SIDE_DX = [0, 1, 0, -1] as const, SIDE_DZ = [-1, 0, 1, 0] as const;
export type Rot = 0 | 1 | 2 | 3;

/** Gniazdo: moduł presetu i jego strona. `kind`: „hall” = pełny przekrój korytarza (gdy druga strona też), „door” = zwykłe przejście. */
export interface Socket { x: number; z: number; side: Side; kind: "hall" | "door"; /** Wymuszone wypełnienie przejścia. */ style?: string }
/** `role`: `start` / `exit` stawia generator po jednym; `room` liczy się do `minRooms`. */
export interface PresetShape { id: string; w: number; d: number; sockets: readonly Socket[]; role?: "start" | "exit" | "room" }
export interface PresetRule { weight: number; min?: number; max?: number }

export interface Placement { index: number; preset: string; x: number; z: number; rot: Rot; /** Gniazda (kolejność jak w presecie) z przejściem. */ used: boolean[] }
/** Przejście na krawędzi modułu (x, z) po stronie `side`. */
export interface Link { a: number; b: number; x: number; z: number; side: Side; kind: "hall" | "door"; loop: boolean; style: string }
export interface Layout { seed: number; w: number; d: number; placements: Placement[]; links: Link[]; start: number; exit: number; /** Numer elementu w module albo −1. */ cells: Int16Array }

export interface LayoutRules {
  cells: [number, number];
  fill: number;
  loopChance: number;
  minExitSteps: number;
  minRooms: number;
  presets: Record<string, PresetRule>;
  links: Record<"hall" | "door" | "loop", Record<string, number>>;
}

/** Moduł presetu po obrocie (obrys w × d). */
export function rotateCell(x: number, z: number, w: number, d: number, r: Rot): { x: number; z: number } {
  return r === 0 ? { x, z } : r === 1 ? { x: d - 1 - z, z: x } : r === 2 ? { x: w - 1 - x, z: d - 1 - z } : { x: z, z: w - 1 - x };
}
export const rotateSide = (s: Side, r: Rot): Side => ((s + r) % 4) as Side;

export function pick<T>(items: ReadonlyArray<readonly [T, number]>, rng: () => number): T {
  let t = rng() * items.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of items) if ((t -= w) < 0) return v;
  return items[items.length - 1]![0];
}

const ATTEMPTS = 400;
/** Układ dla ziarna; próby, które nie spełniają reguł (za mało sal, wyjście za blisko), są odrzucane. */
export function generateLayout(presets: readonly PresetShape[], rules: LayoutRules, seed: number): Layout {
  for (let n = 0; n < ATTEMPTS; n++) {
    const l = attempt(presets, rules, seed, createRng((Math.imul(seed ^ 0x9e3779b9, 2654435761) + n * 40503) >>> 0));
    if (l) return l;
  }
  throw new Error(`generator map: brak układu dla ziarna ${seed} po ${ATTEMPTS} próbach (reguły niespełnialne?)`);
}

interface Open { p: Placement; s: number; x: number; z: number; side: Side; kind: "hall" | "door" }

function attempt(presets: readonly PresetShape[], rules: LayoutRules, seed: number, rng: () => number): Layout | null {
  const [W, D] = rules.cells, cells = new Int16Array(W * D).fill(-1), placements: Placement[] = [], links: Link[] = [], count = new Map<string, number>();
  const byId = new Map(presets.map((p) => [p.id, p])), depth: number[] = [];
  const free = (x: number, z: number) => x >= 0 && z >= 0 && x < W && z < D && cells[x + W * z]! < 0;
  let filled = 0;
  const open: Open[] = [];
  const socketAt = (p: Placement, s: number): Open => {
    const q = byId.get(p.preset)!, k = q.sockets[s]!, c = rotateCell(k.x, k.z, q.w, q.d, p.rot);
    return { p, s, x: p.x + c.x, z: p.z + c.z, side: rotateSide(k.side, p.rot), kind: k.kind };
  };
  const fits = (q: PresetShape, x: number, z: number, rot: Rot): boolean => {
    const w = rot % 2 ? q.d : q.w, d = rot % 2 ? q.w : q.d;
    for (let c = z; c < z + d; c++) for (let a = x; a < x + w; a++) if (!free(a, c)) return false;
    return true;
  };
  const place = (q: PresetShape, x: number, z: number, rot: Rot, dep: number): Placement => {
    const p: Placement = { index: placements.length, preset: q.id, x, z, rot, used: q.sockets.map(() => false) };
    const w = rot % 2 ? q.d : q.w, d = rot % 2 ? q.w : q.d;
    for (let c = z; c < z + d; c++) for (let a = x; a < x + w; a++) cells[a + W * c] = p.index;
    filled += w * d;
    placements.push(p); depth.push(dep); count.set(q.id, (count.get(q.id) ?? 0) + 1);
    q.sockets.forEach((_, s) => open.push(socketAt(p, s)));
    return p;
  };
  const link = (a: Open, b: Open, loop: boolean): void => {
    a.p.used[a.s] = b.p.used[b.s] = true;
    const forced = byId.get(a.p.preset)!.sockets[a.s]!.style ?? byId.get(b.p.preset)!.sockets[b.s]!.style;
    const kind = a.kind === "hall" && b.kind === "hall" ? "hall" : "door";
    links.push({ a: a.p.index, b: b.p.index, x: a.x, z: a.z, side: a.side, kind: loop ? "door" : kind, loop, style: forced ?? pick(Object.entries(rules.links[loop ? "loop" : kind]), rng) });
  };
  /** Położenia presetu, w których któreś jego gniazdo styka się z `o`. */
  const spots = (q: PresetShape, o: Open): Array<{ x: number; z: number; rot: Rot; s: number }> => {
    const nx = o.x + SIDE_DX[o.side], nz = o.z + SIDE_DZ[o.side], out: Array<{ x: number; z: number; rot: Rot; s: number }> = [];
    for (let r = 0; r < 4; r++) q.sockets.forEach((k, s) => {
      const rot = r as Rot;
      if (rotateSide(k.side, rot) !== (o.side + 2) % 4) return;
      const c = rotateCell(k.x, k.z, q.w, q.d, rot);
      if (fits(q, nx - c.x, nz - c.z, rot)) out.push({ x: nx - c.x, z: nz - c.z, rot, s });
    });
    return out;
  };
  const attach = (q: PresetShape, o: Open, at: { x: number; z: number; rot: Rot; s: number }): Placement => {
    const p = place(q, at.x, at.z, at.rot, depth[o.p.index]! + 1);
    link(o, open.find((t) => t.p === p && t.s === at.s)!, false);
    return p;
  };

  const start = presets.find((p) => p.role === "start"), exit = presets.find((p) => p.role === "exit");
  if (!start || !exit) throw new Error("generator map: motyw nie ma presetu wejścia albo wyjścia");
  const sr = Math.floor(rng() * 4) as Rot, sx = Math.floor(rng() * W), sz = Math.floor(rng() * D);
  if (!fits(start, sx, sz, sr)) return null;
  place(start, sx, sz, sr, 0);
  const target = rules.fill * W * D - 1;
  while (filled < target) {
    const live = open.filter((o) => !o.p.used[o.s] && free(o.x + SIDE_DX[o.side], o.z + SIDE_DZ[o.side]));
    if (live.length === 0) break;
    // Częściej ostatnie gniazda: powstaje długa główna droga z odnogami, a nie gwiazda.
    const o = live[rng() < 0.6 ? live.length - 1 - Math.floor(rng() * Math.min(3, live.length)) : Math.floor(rng() * live.length)]!;
    const cand = presets.filter((q) => q.role !== "start" && q.role !== "exit" && rules.presets[q.id] && (count.get(q.id) ?? 0) < (rules.presets[q.id]!.max ?? Infinity))
      .map((q) => [q, spots(q, o)] as const).filter(([, s]) => s.length > 0);
    if (cand.length === 0) { open.splice(open.indexOf(o), 1); continue; } // nic tu nie pasuje
    const q = pick(cand.map(([p]) => [p, rules.presets[p.id]!.weight] as const), rng), s = spots(q, o);
    attach(q, o, s[Math.floor(rng() * s.length)]!);
  }
  // Wyjście: najdalej od wejścia.
  let best: { o: Open; at: ReturnType<typeof spots>[number]; d: number } | null = null;
  for (const p of placements) byId.get(p.preset)!.sockets.forEach((_, s) => {
    const o = socketAt(p, s);
    if (p.used[s] || p.index === 0) return;
    const at = spots(exit, o)[0], d = depth[p.index]! + 1;
    if (at && (!best || d > best.d)) best = { o, at, d };
  });
  const b = best as { o: Open; at: ReturnType<typeof spots>[number]; d: number } | null;
  if (!b || b.d < rules.minExitSteps) return null;
  const ex = attach(exit, b.o, b.at);
  // Pętle: stykające się wolne gniazda (bez wejścia i wyjścia).
  const all = placements.flatMap((p) => p.used.map((_, s) => socketAt(p, s)));
  for (const o of all) {
    if (o.side !== 1 && o.side !== 2) continue; // każda krawędź raz
    const m = all.find((t) => t.x === o.x + SIDE_DX[o.side] && t.z === o.z + SIDE_DZ[o.side] && t.side === (o.side + 2) % 4);
    if (!m || o.p.used[o.s] || m.p.used[m.s] || o.p === m.p || [o.p.index, m.p.index].some((i) => i === 0 || i === ex.index) || rng() > rules.loopChance) continue;
    link(o, m, true);
  }
  if (placements.filter((p) => byId.get(p.preset)!.role === "room").length < rules.minRooms) return null;
  for (const [id, r] of Object.entries(rules.presets)) if ((count.get(id) ?? 0) < (r.min ?? 0)) return null;
  return { seed, w: W, d: D, placements, links, start: 0, exit: ex.index, cells };
}
