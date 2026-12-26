/**
 * Las doliny: blisko drzewa z kart liści i gałęzi (tekstury rysowane w kodzie), dalej obrazy tych samych drzew zwrócone do kamery (2 trójkąty na
 * drzewo), powalone jako osobne instancje obracane wokół podstawy pnia.
 */
import * as THREE from "three";
import { hash2 } from "../../core/noise";
import { fallAccel } from "../../core/tree";
import { VALLEY, type Tree, type Valley } from "../../world/valley";

/** Normalna z wierzchołka, bez odwracania na tylnej stronie karty: liście i trawa są oświetlone jak bryła korony, a nie jak osobne płytki. */
export function flatCardNormals(m: THREE.Material): void {
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize( vNormal ); vec3 nonPerturbedNormal = normal;")
    .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * 0.22;"); }; // światło rozproszone w koronie i prześwitujące przez liście
}

/** Atlas 2 × 1: lewa połowa gałązka z liśćmi, prawa gałąź świerka; pas pełnej bieli w rogu dla pnia. */
function foliageTexture(): THREE.CanvasTexture {
  const S = 512, c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = 2 * S; c.height = S;
  const px = (l: number): string => { const v = Math.round(255 * l); return `rgb(${v},${v},${Math.round(v * 0.93)})`; };
  let q = 0; const r = (): number => hash2(q++, 71);
  for (let i = 0; i < 420; i++) {
    // Liście gęstsze w środku, ciemniejsze w głębi.
    const a = r() * 6.283, d = Math.sqrt(r()) * 0.44 * S * (0.8 + 0.2 * Math.sin(3 * a + 1)), x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, L = 17 + 15 * r();
    g.save(); g.translate(x, y); g.rotate(r() * 6.283); g.fillStyle = px(0.45 + 0.5 * (i / 420) + 0.08 * r());
    g.beginPath(); g.moveTo(-L, 0); g.quadraticCurveTo(-L * 0.2, -L * 0.62, L, 0); g.quadraticCurveTo(-L * 0.2, L * 0.62, -L, 0); g.fill(); g.restore();
  }
  // Gałąź: oś od lewej do prawej, boczne pędy z igłami zwisającymi w dół.
  g.lineCap = "round";
  const needles = (x0: number, y0: number, x1: number, y1: number, len: number, n: number): void => {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1;
    for (let i = 0; i < n; i++) { const t = i / n, s = i % 2 ? 1 : -1, k = len * (1 - 0.45 * t) * (0.7 + 0.5 * r()); g.strokeStyle = px(0.4 + 0.55 * r()); g.lineWidth = 5; g.beginPath(); g.moveTo(x0 + dx * t, y0 + dy * t); g.lineTo(x0 + dx * t + (dx / l) * k * 0.7 - (dy / l) * k * s * 0.6, y0 + dy * t + (dy / l) * k * 0.7 + (dx / l) * k * s * 0.6 + k * 0.25); g.stroke(); }
  };
  const X = S + 14, W = S - 30, Y = S * 0.42;
  for (let i = 0; i < 17; i++) for (const s of [-1, 1]) {
    const t = 0.03 + 0.92 * (i / 17), L = W * 0.42 * (1 - t) ** 0.7 * (0.75 + 0.4 * r()) + 12, x = X + W * t, y = Y + 14 * Math.sin(2.2 * t);
    needles(x, y, x + L * 0.75, y + s * L * 0.62 + (s > 0 ? 14 : 4), 40, 46);
  }
  needles(X, Y, X + W, Y + 12, 44, 150);
  g.fillStyle = "#fff"; g.fillRect(0, 0, 12, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Drzewo o wysokości 1 m. */
function build(conifer: boolean, seed: number): THREE.BufferGeometry {
  const p: number[] = [], c: number[] = [], nr: number[] = [], uv: number[] = [], idx: number[] = [];
  const quad = (v: number[][], u: number[][], col: (v: number[]) => number[], nor: (v: number[]) => number[]): void => {
    const o = p.length / 3;
    v.forEach((q, i) => { p.push(...q); uv.push(u[i]![0]!, u[i]![1]!); c.push(...col(q)); const n = nor(q), l = Math.hypot(...n) || 1; nr.push(n[0]! / l, n[1]! / l, n[2]! / l); });
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const W: [number, number] = [0.004, 0.99], bark = conifer ? [0.12, 0.085, 0.065] : [0.19, 0.18, 0.16], top = conifer ? 0.97 : 0.72;
  const limb = (a: number[], b: number[], r0: number, r1: number, n: number): void => {
    for (let s = 0; s < n; s++) {
      const f = (s / n) * 6.2832, g = ((s + 1) / n) * 6.2832, at = (q: number[], r: number, w: number) => [q[0]! + Math.cos(w) * r, q[1]!, q[2]! + Math.sin(w) * r];
      quad([at(a, r0, f), at(b, r1, f), at(b, r1, g), at(a, r0, g)], [W, W, W, W], () => bark, (q) => [q[0]! - a[0]!, 0.002, q[2]! - a[2]!]);
    }
  };
  limb([0, -0.03, 0], [0, top, 0], 0.0125, 0.003, 7);
  if (conifer) {
    const tiers = 19;
    for (let t = 0; t < tiers; t++) {
      const u = t / (tiers - 1), y = 0.13 + 0.8 * u, L = (0.2 * (1 - u) ** 0.8 + 0.035), n = u > 0.8 ? 5 : 8;
      for (let s = 0; s < n; s++) {
        const a = ((s + 0.37 * t) / n) * 6.2832 + 0.5 * hash2(seed + t, s), l = L * (0.8 + 0.4 * hash2(seed + s, t)), w = l * 0.95 + 0.02, droop = 0.32 - 0.5 * u, ca = Math.cos(a), sa = Math.sin(a), tilt = 0.25 * (hash2(t, s + seed) - 0.5);
        const P = (r: number, side: number): number[] => [ca * r - sa * side, y - droop * r + tilt * side - 0.3 * Math.abs(side) * 0.4, sa * r + ca * side];
        quad([P(0, -w / 2), P(l, -w / 2), P(l, w / 2), P(0, w / 2)], [[0.505, 0.08], [0.995, 0.08], [0.995, 0.98], [0.505, 0.98]],
          (q) => { const k = 0.35 + 0.75 * Math.min(1, Math.hypot(q[0]!, q[2]!) / (L + 0.01)); return [0.1 * k, 0.155 * k, 0.075 * k]; }, (q) => [q[0]!, 0.55 * L + 0.02, q[2]!]);
      }
    }
  } else {
    const cards = 74, cen = [0, 0.6, 0];
    for (let b = 0; b < 5; b++) { const a = b * 2.4 + seed, y = 0.3 + 0.07 * b; limb([0, y, 0], [Math.cos(a) * 0.15, y + 0.17, Math.sin(a) * 0.15], 0.0055, 0.002, 4); }
    for (let i = 0; i < cards; i++) {
      // Powłoka korony: elipsoida z wybrzuszeniami, dolna część węższa.
      const v = (i + 0.5) / cards, th = i * 2.39996 + seed, y = 0.29 + 0.64 * v, bulge = 0.8 + 0.4 * hash2(Math.floor(th * 1.2), seed), R = 0.225 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.8 * v)) ** 0.75 * bulge * (0.55 + 0.45 * Math.sqrt(hash2(i, seed)));
      const at = [Math.cos(th) * R, y + 0.03 * (hash2(seed, i) - 0.5), Math.sin(th) * R], s = 0.095 + 0.045 * hash2(i, seed + 2), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(6.28 * hash2(i, 5), 6.28 * hash2(i, 6), 6.28 * hash2(i, 7)));
      const P = (a: number, b: number): number[] => { const w = new THREE.Vector3(a * s, b * s, 0).applyQuaternion(q); return [at[0]! + w.x, at[1]! + w.y * 0.8, at[2]! + w.z]; };
      quad([P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)], [[0.02, 0.02], [0.48, 0.02], [0.48, 0.98], [0.02, 0.98]],
        (w) => { const d = Math.min(1, Math.hypot(w[0]!, (w[1]! - cen[1]!) * 0.7, w[2]!) / 0.24), k = (0.35 + 0.75 * d) * (0.75 + 0.35 * v); return [0.15 * k, 0.2 * k, 0.062 * k]; }, (w) => [w[0]!, w[1]! - cen[1]! + 0.12, w[2]!]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nr, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

/** Zdjęcia modeli bliskich do atlasu obrazów (4 drzewa w rzędzie): z daleka las wygląda tak samo jak z bliska. */
function bakeImpostors(renderer: THREE.WebGLRenderer, geos: THREE.BufferGeometry[], mat: THREE.Material): THREE.WebGLRenderTarget {
  const w = 192, h = 320, rt = new THREE.WebGLRenderTarget(w * geos.length, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, type: THREE.HalfFloatType, anisotropy: 4 });
  const s = new THREE.Scene(), cam = new THREE.OrthographicCamera(-0.33, 0.33, 1.05, -0.05, 0.1, 10);
  cam.position.set(0, 0, 5);
  // Oświetlenie bez kierunku poziomego: obraz obraca się za kamerą.
  s.add(new THREE.HemisphereLight(0xffffff, 0x8a8a80, 1.75)); const d = new THREE.DirectionalLight(0xfff2dc, 1.5); d.position.set(-0.3, 1, 0.5); s.add(d);
  const old = renderer.getRenderTarget(), auto = renderer.autoClear, col = renderer.getClearColor(new THREE.Color()), al = renderer.getClearAlpha(), sh = renderer.shadowMap.needsUpdate;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x1c2610, 0); renderer.autoClear = false; renderer.clear();
  geos.forEach((g, i) => { const m = new THREE.Mesh(g, mat); s.add(m); rt.viewport.set(i * w, 0, w, h); renderer.setRenderTarget(rt); renderer.render(s, cam); s.remove(m); });
  rt.viewport.set(0, 0, w * geos.length, h);
  renderer.setRenderTarget(old); renderer.autoClear = auto; renderer.setClearColor(col, al); renderer.shadowMap.needsUpdate = sh;
  return rt;
}

const CELL_M = 48, NEAR_M = 62, FALL_MAX = 1200;
interface Cell { x: number; z: number; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] }
interface Fall { n: number; a: number; w: number; dir: number; rest: number; cut: number; slot: number; kind: number }
let shared: { geos: THREE.BufferGeometry[]; cards: THREE.BufferGeometry[]; near: THREE.MeshLambertMaterial; far: THREE.MeshBasicMaterial } | null = null;

export class Forest {
  readonly group = new THREE.Group();
  private readonly cells: Cell[] = [];
  private readonly slot: Array<{ cell: number; kind: number; i: number }> = [];
  private readonly falls: Fall[] = [];
  private readonly down: THREE.InstancedMesh[];
  private readonly m = new THREE.Matrix4();
  /** Drzewo uderzyło o ziemię: miejsce czubka. */
  onFell: ((t: Tree, tip: THREE.Vector3) => void) | null = null;

  constructor(private v: Valley, renderer: THREE.WebGLRenderer) {
    this.group.name = "dolina: las";
    if (!shared) {
      const near = new THREE.MeshLambertMaterial({ vertexColors: true, map: foliageTexture(), alphaTest: 0.4, side: THREE.DoubleSide });
      flatCardNormals(near);
      const geos = [0, 1, 2, 3].map((k) => build(k > 1, 11 + (k % 2) * 5)), rt = bakeImpostors(renderer, geos, near);
      const far = new THREE.MeshBasicMaterial({ map: rt.texture, alphaTest: 0.35 });
      far.onBeforeCompile = (s) => {
        // Obraz stoi pionowo i obraca się wokół osi pnia za kamerą.
        s.vertexShader = s.vertexShader.replace("#include <project_vertex>", `vec3 base = instanceMatrix[3].xyz; float hs = length(instanceMatrix[1].xyz), ws = length(instanceMatrix[0].xyz);
vec2 to = normalize(cameraPosition.xz - base.xz + vec2(1e-4)); vec3 wp = base + vec3(to.y, 0.0, -to.x) * position.x * ws + vec3(0.0, position.y * hs, 0.0);
vec4 mvPosition = viewMatrix * vec4(wp, 1.0); gl_Position = projectionMatrix * mvPosition;`);
      };
      const cards = geos.map((_, i) => { const g = new THREE.PlaneGeometry(0.66, 1.1), u = g.getAttribute("uv") as THREE.BufferAttribute; g.translate(0, 0.5, 0); for (let k = 0; k < 4; k++) u.setX(k, (i + 0.01 + 0.98 * u.getX(k)) / geos.length); return g; });
      shared = { geos, cards, near, far };
    }
    const { geos, cards, near, far } = shared, nx = Math.ceil(VALLEY.w / CELL_M), nz = Math.ceil(VALLEY.d / CELL_M), lists: number[][][] = Array.from({ length: nx * nz }, () => geos.map(() => []));
    v.trees.forEach((t, n) => {
      const cell = Math.min(nx - 1, Math.floor(t.x / CELL_M)) + nx * Math.min(nz - 1, Math.floor(t.z / CELL_M)), kind = (t.conifer ? 2 : 0) + (t.seed > 0.5 ? 1 : 0), l = lists[cell]![kind]!;
      this.slot[n] = { cell, kind, i: l.length };
      l.push(n);
    });
    lists.forEach((l, c) => {
      const cell: Cell = { x: ((c % nx) + 0.5) * CELL_M, z: (Math.floor(c / nx) + 0.5) * CELL_M, near: [], far: [] };
      geos.forEach((_, q) => {
        for (const lod of ["near", "far"] as const) {
          const im = new THREE.InstancedMesh(lod === "near" ? geos[q]! : cards[q]!, lod === "near" ? near : far, Math.max(1, l[q]!.length));
          im.count = l[q]!.length; im.castShadow = lod === "near"; im.visible = false; im.matrixAutoUpdate = false;
          l[q]!.forEach((n, i) => { im.setMatrixAt(i, this.matrix(v.trees[n]!, 0, 0)); im.setColorAt(i, this.tint(n)); });
          if (im.count) { im.computeBoundingSphere(); im.boundingSphere!.radius += 12; this.group.add(im); }
          cell[lod].push(im);
        }
      });
      this.cells.push(cell);
    });
    this.down = geos.map((g) => { const im = new THREE.InstancedMesh(g, near, FALL_MAX); im.count = 0; im.castShadow = true; im.frustumCulled = false; im.setColorAt(0, new THREE.Color(1, 1, 1)); this.group.add(im); return im; });
  }
  private tint(n: number): THREE.Color { const t = this.v.trees[n]!, s = 0.75 + 0.5 * hash2(n, 3), y = t.conifer ? 0.04 : 0.28 * t.seed; return new THREE.Color(s * (1 + y), s, s * (1 - 0.6 * y)); }

  private matrix(t: Tree, a: number, dir: number, cut = 0): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.cos(dir), 0, -Math.sin(dir)), a).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.seed * 6.28));
    const wide = t.conifer ? 0.95 : 1.1 + 0.3 * t.seed;
    return this.m.compose(new THREE.Vector3(t.x, t.y + cut, t.z), q, new THREE.Vector3(t.h * wide, t.h, t.h * wide));
  }

  /** Pień pękł: drzewo pada w kierunku (dx, dz) z prędkością kątową `w0`. */
  fell(n: number, dx: number, dz: number, w0: number, cut = 0): void {
    const t = this.v.trees[n]!, s = this.slot[n]!, im = this.down[s.kind]!;
    if (t.state) return;
    t.state = 1;
    for (const lod of ["near", "far"] as const) { const o = this.cells[s.cell]![lod][s.kind]!; o.setMatrixAt(s.i, new THREE.Matrix4().makeScale(0, 0, 0)); o.instanceMatrix.needsUpdate = true; }
    if (im.count >= FALL_MAX) return;
    const dir = Math.atan2(dx, dz), slot = im.count++;
    im.setColorAt(slot, this.tint(n)); im.instanceColor!.needsUpdate = true;
    // Kąt spoczynku: korona oparta o grunt (stok w górę: wcześniej, w dół: później niż 90°).
    let rest = Math.PI / 2;
    for (let a = 0.5; a < 2.2; a += 0.03) { const q = Math.sin(a) * t.h * 0.8, y = t.y + cut + Math.cos(a) * t.h * 0.8; if (y < this.v.terrain.height(t.x + Math.sin(dir) * q, t.z + Math.cos(dir) * q) + 0.06 * t.h) { rest = a; break; } }
    this.falls.push({ n, a: 0.03, w: Math.min(3, w0), dir, rest, cut, slot, kind: s.kind });
    im.setMatrixAt(slot, this.matrix(t, 0.03, dir, cut)); im.instanceMatrix.needsUpdate = true;
  }

  update(cam: THREE.Vector3, dt: number): boolean {
    for (const c of this.cells) {
      const near = Math.hypot(cam.x - c.x, cam.z - c.z) < NEAR_M;
      for (let q = 0; q < c.near.length; q++) { c.near[q]!.visible = near; c.far[q]!.visible = !near; }
    }
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const f = this.falls[i]!, t = this.v.trees[f.n]!, im = this.down[f.kind]!;
      f.w += fallAccel(t.h, f.a) * dt * (1 - 0.35 * Math.sin(Math.min(1.5, f.a))); // opór korony w powietrzu [P]
      f.a = Math.min(f.rest, f.a + f.w * dt);
      im.setMatrixAt(f.slot, this.matrix(t, f.a, f.dir, f.cut)); im.instanceMatrix.needsUpdate = true;
      if (f.a >= f.rest) { this.falls.splice(i, 1); this.onFell?.(t, new THREE.Vector3(t.x + Math.sin(f.dir) * Math.sin(f.a) * t.h * 0.7, t.y + 1, t.z + Math.cos(f.dir) * Math.sin(f.a) * t.h * 0.7)); }
    }
    return this.falls.length > 0;
  }
  get falling(): number { return this.falls.length; }
}
