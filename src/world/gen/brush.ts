import { roundCylinder, type RoundPut } from "../shapes";
import { buildBrickWall } from "../builders";
import { GRAIN, type DensityField, type Grain } from "../field";
import { CELL } from "../scene";
import { rotateSide, type Rot, type Side } from "./layout";

/** Oprawa światła na mapie: gaśnie, gdy w punkcie `mount` nie ma już materiału. */
export interface LightFixture { kind: "torch" | "lamp"; x: number; y: number; z: number; mount: { x: number; y: number; z: number } }
export interface XYZ { x: number; y: number; z: number }

/** Metry → węzły. */
export const nodes = (m: number): number => Math.round(m / CELL);

/**
 * Pędzel w układzie presetu (metry; x, z od narożnika obrysu, y od wierzchu posadzki), który pisze do pola z obrotem o wielokrotność 90° i
 * przesunięciem. Preset opisuje się raz, w jednym położeniu; słoje drewna i kierunek muru obracają się razem z nim. Obrót idzie po całych
 * węzłach, więc obrócony preset ma dokładnie ten sam materiał.
 */
export class Brush {
  private A: number; private B: number;
  /** `w`, `d`: obrys przed obrotem (m); `ox`, `oz`, `floor`: położenie obróconego obrysu i posadzki (m); `top`: wierzch konstrukcji od posadzki. */
  constructor(readonly f: DensityField, w: number, d: number, readonly rot: Rot, private ox: number, private oz: number, readonly floor: number, readonly top: number) {
    this.A = nodes(w); this.B = nodes(d);
  }

  /** Pudełko węzłów [i0, i1) × [k0, k1) po obrocie i przesunięciu. */
  private map(i0: number, k0: number, i1: number, k1: number): [number, number, number, number] {
    const { A, B } = this, x = nodes(this.ox), z = nodes(this.oz);
    const [a, c, b, d] = this.rot === 0 ? [i0, k0, i1, k1] : this.rot === 1 ? [B - k1, i0, B - k0, i1] : this.rot === 2 ? [A - i1, B - k1, A - i0, B - k0] : [k0, A - i1, k1, A - i0];
    return [a + x, c + z, b + x, d + z];
  }
  private grain(g: Grain): Grain { return this.rot % 2 && (g === GRAIN.x || g === GRAIN.z) ? (g === GRAIN.x ? GRAIN.z : GRAIN.x) : g; }
  private y(v: number): number { return nodes(this.floor + v); }

  /** Punkt świata dla punktu presetu. */
  point(x: number, y: number, z: number): XYZ {
    const { A, B } = this, a = A * CELL, b = B * CELL;
    const [px, pz] = this.rot === 0 ? [x, z] : this.rot === 1 ? [b - z, x] : this.rot === 2 ? [a - x, b - z] : [z, a - x];
    return { x: px + this.ox, y: y + this.floor, z: pz + this.oz };
  }
  /** Obrót kamery (yaw) patrzącej w stronę `side` presetu. */
  yaw(side: Side): number { return [0, -Math.PI / 2, Math.PI, Math.PI / 2][rotateSide(side, this.rot)]!; }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string, grain: Grain = 0): void {
    const [i0, k0, i1, k1] = this.map(nodes(x0), nodes(z0), nodes(x1), nodes(z1));
    this.f.fillBox(i0, this.y(y0), k0, i1, this.y(y1), k1, mat, this.grain(grain));
  }
  /** Jeden węzeł o gęstości `v` (kształty krzywe); współrzędne w węzłach od narożnika presetu, `null` = pusto. */
  node(i: number, j: number, k: number, v: number, mat: string | null, grain: Grain = 0): void {
    const [a, c] = this.map(i, k, i + 1, k + 1);
    this.f.setNode(a, j + this.y(0), c, v, mat, this.grain(grain));
  }
  /** Węzeł kształtu krzywego (`world/shapes.ts`) w układzie presetu. */
  readonly round: RoundPut = (i, j, k, v, mat, grain = 0) => {
    const [a, c] = this.map(i, k, i + 1, k + 1);
    this.f.roundNode(a, j + this.y(0), c, v, mat, this.grain(grain));
  };
  clear(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const [i0, k0, i1, k1] = this.map(nodes(x0), nodes(z0), nodes(x1), nodes(z1));
    this.f.clearBox(i0, this.y(y0), k0, i1, this.y(y1), k1);
  }
  pane(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string): void {
    const [i0, k0, i1, k1] = this.map(nodes(x0), nodes(z0), nodes(x1), nodes(z1));
    this.f.fillPane(i0, this.y(y0), k0, i1, this.y(y1), k1, mat);
  }
  /** Mur z cegieł i spoin (`buildBrickWall`) wzdłuż osi `along` presetu. */
  wall(x0: number, z0: number, x1: number, z1: number, along: "x" | "z", y0 = 0, y1 = this.top): void {
    const [i0, k0, i1, k1] = this.map(nodes(x0), nodes(z0), nodes(x1), nodes(z1)), z = (along === "z") !== (this.rot % 2 === 1), h = this.y(y1) - this.y(y0);
    if (i1 <= i0 || k1 <= k0 || h <= 0) return;
    if (z) buildBrickWall(this.f, i0, this.y(y0), k0, k1 - k0, h, i1 - i0, true);
    else buildBrickWall(this.f, i0, this.y(y0), k0, i1 - i0, h, k1 - k0, false);
  }
  /** Strop o dolnej powierzchni `under(x, z)` (m od posadzki) aż po wierzch konstrukcji; `null` = tu nic. */
  ceiling(x0: number, z0: number, x1: number, z1: number, under: (x: number, z: number) => number | null, mat: string): void {
    for (let k = nodes(z0); k < nodes(z1); k++) {
      let from = nodes(x0), cur = NaN;
      const flush = (to: number) => { if (cur === cur && to > from) { const [i0, k0, i1, k1] = this.map(from, k, to, k + 1); this.f.fillBox(i0, cur, k0, i1, this.y(this.top), k1, mat); } };
      for (let i = nodes(x0); i < nodes(x1); i++) {
        const u = under((i + 0.5) * CELL, (k + 0.5) * CELL), j = u === null ? NaN : this.y(u);
        if (j === cur || (j !== j && cur !== cur)) continue;
        flush(i); from = i; cur = j;
      }
      flush(nodes(x1));
    }
  }
  /** Otwór w murze w płaszczyźnie x: góra `head(u)` (m od posadzki), u = odległość od osi otworu (−w/2..w/2). */
  opening(xc: number, w: number, z0: number, z1: number, head: (u: number) => number): void {
    for (let i = nodes(xc - w / 2); i < nodes(xc + w / 2); i++) this.clear(i * CELL, 0, z0, (i + 1) * CELL, head((i + 0.5) * CELL - xc), z1);
  }
  /** Walec pionowy; `inner` > 0: pierścień. */
  cylinder(x: number, z: number, r: number, inner: number, y0: number, y1: number, mat: string | null, grain: Grain = 0): void {
    roundCylinder(this.round, x / CELL, z / CELL, r / CELL, inner / CELL, nodes(y0), nodes(y1), mat, grain);
  }
  /** Środek węzłów pudełka (m, świat): punkt, w którym pole na pewno ma ten materiał. */
  center(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): XYZ {
    const [i0, k0, i1, k1] = this.map(nodes(x0), nodes(z0), nodes(x1), nodes(z1)), c = CELL / 2;
    return { x: (i0 + i1 - 1) * c, y: (this.y(y0) + this.y(y1) - 1) * c, z: (k0 + k1 - 1) * c };
  }
}

/** Sklepienie kolebkowe: wysokość w odległości `u` od osi przy półrozpiętości `half`. */
export const barrel = (u: number, half: number, spring: number, rise: number): number => spring + rise * Math.sqrt(Math.max(0, 1 - (u / half) ** 2));
