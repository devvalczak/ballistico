import * as THREE from "three";
import { createRng } from "../core/rng";

/** Zarys zabudowy za granicą mapy: proste bryły z zapalonymi oknami, jedna siatka i jedno wywołanie rysowania. Tylko tło: bez kolizji i zniszczeń. */
export function createSkyline(size: { x: number; z: number }, seed: number, floorY: number): THREE.Mesh {
  const rng = createRng(seed), pos: number[] = [], uv: number[] = [], shade: number[] = [], idx: number[] = [];
  const quad = (p: number[][], u: number, v: number, k: number): void => {
    const n = pos.length / 3, du = Math.floor(rng() * 8) / 8, dv = Math.floor(rng() * 8) / 8;
    for (const q of p) pos.push(q[0]!, q[1]!, q[2]!);
    uv.push(du, dv, du + u, dv, du + u, dv + v, du, dv + v);
    for (let i = 0; i < 4; i++) shade.push(k, k, k);
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const house = (cx: number, cz: number, w: number, d: number, h: number): void => {
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y0 = floorY - 0.5, y1 = floorY + h, k = 0.7 + rng() * 0.6;
    // Tekstura obejmuje 8 × 8 okien po 2 × 2,8 m.
    const U = (l: number) => Math.max(1, Math.round(l / 2)) / 8, V = Math.max(1, Math.round((h + 0.5) / 2.8)) / 8;
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], U(w), V, k); quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], U(w), V, k);
    quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], U(d), V, k); quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], U(d), V, k);
  };
  for (const [ring, lo, hi] of [[5, 5, 9], [15, 8, 17]] as const) for (let side = 0; side < 4; side++) {
    const L = (side % 2 ? size.z : size.x) + 2 * ring;
    for (let u = -ring; u < L - ring; ) {
      const w = 5 + rng() * 6, d = 5 + rng() * 3, h = lo + rng() * (hi - lo), off = ring + d / 2 + rng() * 2;
      if (rng() < 0.85) {
        if (side === 0) house(u + w / 2, -off, w, d, h); else if (side === 2) house(u + w / 2, size.z + off, w, d, h);
        else if (side === 1) house(size.x + off, u + w / 2, d, w, h); else house(-off, u + w / 2, d, w, h);
      }
      u += w + 0.5 + rng() * 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: windowTexture(rng), vertexColors: true, fog: true }));
  m.name = "zabudowa w tle"; m.frustumCulled = false; m.matrixAutoUpdate = false;
  return m;
}
/** 8 × 8 okien: ok. jedna trzecia świeci, każde w trochę innym odcieniu. */
function windowTexture(rng: () => number): THREE.Texture {
  const c = document.createElement("canvas"), S = 32;
  c.width = c.height = S * 8;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1d222c"; g.fillRect(0, 0, c.width, c.height);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const on = rng() < 0.3;
    g.fillStyle = on ? `hsl(${32 + rng() * 14} ${60 + rng() * 25}% ${42 + rng() * 22}%)` : "#11151d";
    g.fillRect(x * S + 9, y * S + 8, 14, 16);
    g.fillStyle = "#1d222c"; g.fillRect(x * S + 15, y * S + 8, 2, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
