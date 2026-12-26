/** Siatki terenu doliny: kafle 32 m z poziomami szczegółu (0,25–4 m), woda, dalekie wzgórza i trawa wokół gracza. Barwy z pokrycia terenu. */
import * as THREE from "three";
import { flatCardNormals } from "./forest";
import { hash2, noise2 } from "../../core/noise";
import { materialIndex } from "../../world/field";
import { TILE } from "../../world/terrain";
import { VALLEY, type Valley } from "../../world/valley";

const srgb = (r: number, g: number, b: number): [number, number, number] => { const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };
const C = {
  meadow: srgb(0.41, 0.44, 0.25), dry: srgb(0.57, 0.53, 0.33), lush: srgb(0.31, 0.38, 0.2), forest: srgb(0.24, 0.2, 0.12), moss: srgb(0.21, 0.26, 0.11),
  gravel: srgb(0.52, 0.49, 0.43), bed: srgb(0.27, 0.27, 0.22), road: srgb(0.56, 0.49, 0.38), rut: srgb(0.42, 0.35, 0.26), soil: srgb(0.27, 0.19, 0.12), stubble: srgb(0.62, 0.53, 0.31),
};
const mix = (a: readonly number[], b: readonly number[], k: number): [number, number, number] => [a[0]! + (b[0]! - a[0]!) * k, a[1]! + (b[1]! - a[1]!) * k, a[2]! + (b[2]! - a[2]!) * k];

export function groundColor(v: Valley, x: number, z: number, bare: number): [number, number, number] {
  const n1 = noise2(x / 23, z / 23), n2 = noise2(x / 5.3 + 40, z / 5.3), n3 = noise2(x / 1.7, z / 1.7 + 9);
  let c = mix(C.meadow, C.dry, 0.55 * n1 + 0.25 * n3);
  c = mix(c, C.lush, Math.max(0, n2 - 0.55) * 1.3);
  // Pola na płaskowyżu: długie wąskie działki o różnej uprawie.
  if (x < 235) { const s = Math.floor((x * 0.62 + z * 0.78) / 26), q = hash2(s, 5); if (q > 0.62) c = mix(c, C.stubble, 0.7); else if (q < 0.25) c = mix(c, C.lush, 0.5); }
  const i = Math.min(VALLEY.w - 1, Math.max(0, Math.round(x))), k = Math.min(VALLEY.d - 1, Math.max(0, Math.round(z)));
  let can = 0; // ściółka pod koronami: średnia z okolicy z postrzępioną granicą
  for (const [a, b] of [[0, 0], [2.6, 1], [-1, 2.6], [-2.6, -1], [1, -2.6]] as const) can += v.canopyAt(x + a + 5 * (n2 - 0.5), z + b + 5 * (n3 - 0.5)) / 5;
  if (can > 3) c = mix(c, mix(C.forest, C.moss, n2), Math.min(1, (can - 3) / 5) * 0.85);
  const w = v.waterDepth(x, z);
  if (w > 0) c = mix(C.gravel, C.bed, Math.min(1, w * 1.5));
  else {
    let near = 0;
    for (const [a, b] of [[3, 0], [-3, 0], [0, 3], [0, -3]] as const) if (v.waterDepth(i + a, k + b) > 0) near++;
    if (near) c = mix(c, C.gravel, Math.min(1, 0.35 * near + 0.3 * n3));
  }
  const r = v.road[i + VALLEY.w * k]!;
  if (r > 0) c = mix(c, mix(C.road, C.rut, n3), Math.min(1, r * 1.1));
  if (bare > 0) c = mix(c, mix(C.soil, C.road, 0.22 * n3), Math.min(1, bare));
  return c;
}

function tileGeometry(v: Valley, t: number, step: number): THREE.BufferGeometry {
  const T = v.terrain, n = Math.round(TILE / step) + 1, x0 = (t % T.tx) * TILE, z0 = Math.floor(t / T.tx) * TILE, N = n * n + 4 * n;
  const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), col = new Float32Array(N * 3), mat = new Uint8Array(N).fill(materialIndex("soil")), dmg = new Float32Array(N), idx: number[] = [];
  const e = T.fine.has(t) ? Math.max(0.25, step) : Math.max(1, step);
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const o = i + n * k, x = x0 + i * step, z = z0 + k * step, q = T.normal(x, z, e), c = groundColor(v, x, z, T.bareAt(Math.min(x, VALLEY.w - 0.01), Math.min(z, VALLEY.d - 0.01)));
    pos[3 * o] = x; pos[3 * o + 1] = T.height(x, z); pos[3 * o + 2] = z;
    nor[3 * o] = q.x; nor[3 * o + 1] = q.y; nor[3 * o + 2] = q.z;
    col.set(c, 3 * o);
  }
  for (let k = 0; k + 1 < n; k++) for (let i = 0; i + 1 < n; i++) { const a = i + n * k; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  // Fartuch: brzeg opuszczony o 1,5 m zasłania szczelinę między kaflami o różnym szczególe.
  for (let s = 0; s < 4; s++) for (let i = 0; i < n; i++) {
    const src = s === 0 ? i : s === 1 ? i + n * (n - 1) : s === 2 ? n * i : n - 1 + n * i, o = n * n + s * n + i;
    for (let q = 0; q < 3; q++) { pos[3 * o + q] = pos[3 * src + q]!; nor[3 * o + q] = nor[3 * src + q]!; col[3 * o + q] = col[3 * src + q]!; }
    pos[3 * o + 1]! -= 1.5;
    if (i + 1 < n) { const src2 = s === 0 ? i + 1 : s === 1 ? i + 1 + n * (n - 1) : s === 2 ? n * (i + 1) : n - 1 + n * (i + 1); if (s === 0 || s === 3) idx.push(src, src2, o, src2, o + 1, o); else idx.push(src, o, src2, src2, o, o + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("matId", new THREE.BufferAttribute(mat, 1)); g.setAttribute("dmg", new THREE.BufferAttribute(dmg, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  private readonly tiles: Array<{ mesh: THREE.Mesh | null; step: number; stale: boolean }> = [];
  constructor(private v: Valley, private material: THREE.Material) {
    this.group.name = "dolina: teren";
    for (let t = 0; t < v.terrain.tx * v.terrain.tz; t++) this.tiles.push({ mesh: null, step: 0, stale: true });
  }
  mark(tiles: number[]): void { for (const t of tiles) this.tiles[t]!.stale = true; }
  /** Kafle do zbudowania; `ms` = budżet (0 przy wczytywaniu = bez limitu). Zwraca, ile jeszcze czeka. */
  update(cam: THREE.Vector3, ms: number): number {
    const T = this.v.terrain, jobs: Array<{ t: number; step: number; d: number }> = [];
    for (let t = 0; t < this.tiles.length; t++) {
      const q = this.tiles[t]!, x = (t % T.tx) * TILE + TILE / 2, z = Math.floor(t / T.tx) * TILE + TILE / 2, d = Math.max(0, Math.hypot(cam.x - x, cam.z - z) - TILE * 0.7), fine = T.fine.has(t);
      let step = d < 60 ? (fine ? 0.25 : 1) : d < 180 ? (fine ? 0.5 : 1) : d < 420 ? (fine ? 1 : 2) : fine ? 1 : 4;
      // Zwłoka przy oddalaniu: kafel nie przebudowuje się co krok na granicy.
      if (q.step && !q.stale && step > q.step && d < (q.step <= 0.25 ? 75 : q.step <= 1 ? 215 : 480)) step = q.step;
      if (q.stale || step !== q.step) jobs.push({ t, step, d: q.stale && q.mesh ? -1 : d });
    }
    jobs.sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    let n = 0;
    for (const j of jobs) {
      if (ms > 0 && n > 0 && performance.now() - t0 > ms) break;
      n++;
      const q = this.tiles[j.t]!, g = tileGeometry(this.v, j.t, j.step);
      if (q.mesh) { q.mesh.geometry.dispose(); q.mesh.geometry = g; }
      else { q.mesh = new THREE.Mesh(g, this.material); q.mesh.receiveShadow = true; q.mesh.castShadow = false; q.mesh.matrixAutoUpdate = false; this.group.add(q.mesh); }
      q.step = j.step; q.stale = false;
    }
    return jobs.length - n;
  }
  dispose(): void { for (const q of this.tiles) q.mesh?.geometry.dispose(); }
}

/** Dalekie wzgórza (5 × 5 km, co 20 m) z koronami lasu wliczonymi w wysokość; otwór na okno mapy. */
export function farMesh(v: Valley): THREE.Mesh {
  const S = 2, n = VALLEY.far / S, F = VALLEY.farStep, ox = VALLEY.w / 2 - (VALLEY.far * F) / 2, oz = VALLEY.d / 2 - (VALLEY.far * F) / 2;
  const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), idx: number[] = [];
  const at = (i: number, k: number) => ({ x: ox + (i * S + 0.5) * F, z: oz + (k * S + 0.5) * F });
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
    const o = i + n * k, s = i * S + VALLEY.far * k * S, { x, z } = at(i, k), can = v.data.farC[s]! / 10, u = hash2(i, k);
    const edge = Math.max(-x, -z, x - VALLEY.w, z - VALLEY.d), lift = can > 4 ? can * (0.75 + 0.35 * u) * Math.min(1, Math.max(0, edge - 10) / 30) : 0;
    pos[3 * o] = x; pos[3 * o + 1] = v.data.farH[s]! / 10 + lift - (edge < 20 ? 1.2 : 0); pos[3 * o + 2] = z;
    const con = noise2(x / 160, z / 160) > 0.55;
    col.set(can > 4 ? mix(con ? srgb(0.12, 0.2, 0.11) : srgb(0.2, 0.28, 0.11), srgb(0.27, 0.32, 0.14), 0.6 * u) : mix(C.meadow, C.dry, 0.7 * noise2(x / 90, z / 90)), 3 * o);
  }
  for (let k = 0; k + 1 < n; k++) for (let i = 0; i + 1 < n; i++) {
    const a = at(i, k), b = at(i + 1, k + 1);
    if (a.x > 0 && a.z > 0 && b.x < VALLEY.w && b.z < VALLEY.d) continue;
    const o = i + n * k;
    idx.push(o, o + n, o + 1, o + 1, o + n, o + n + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  m.name = "dolina: wzgórza"; m.matrixAutoUpdate = false;
  return m;
}

/** Lustro rzeki: powierzchnia z pomiaru, falowanie i odbicie nieba w shaderze. Bez symulacji przepływu. */
export function waterMesh(v: Valley, sky: THREE.Color): { mesh: THREE.Mesh; time: { value: number } } {
  const pos: number[] = [], dep: number[] = [], idx: number[] = [], id = new Map<number, number>(), { w, d } = VALLEY, S = 2;
  const vert = (i: number, k: number): number => {
    const key = i + w * k; let n = id.get(key);
    if (n === undefined) {
      n = pos.length / 3; id.set(key, n);
      let y = 0, c = 0; // poziom z sąsiedztwa: koryto wygładzone wzdłuż nurtu
      for (let b = -8; b <= 8; b += 2) for (let a = -8; a <= 8; a += 2) { const x = i + a, z = k + b; if (x < 0 || z < 0 || x >= w || z >= d) continue; const q = v.data.water[x + w * z]!; if (q > 20) { y += v.data.ground[x + w * z]! / 100 + q / 100; c++; } }
      pos.push(i, c ? y / c : v.data.ground[Math.min(w - 1, i) + w * Math.min(d - 1, k)]! / 100, k); dep.push(v.waterDepth(i, k));
    }
    return n;
  };
  for (let k = 0; k + S < d; k += S) for (let i = 0; i + S < w; i += S) {
    if (!(v.waterDepth(i, k) || v.waterDepth(i + S, k) || v.waterDepth(i, k + S) || v.waterDepth(i + S, k + S))) continue;
    const a = vert(i, k), b = vert(i + S, k), c = vert(i, k + S), e = vert(i + S, k + S);
    idx.push(a, c, b, b, c, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("depth", new THREE.Float32BufferAttribute(dep, 1)); g.setIndex(idx); g.computeBoundingSphere();
  const time = { value: 0 };
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uSky: { value: sky }, uSun: { value: new THREE.Vector3(-0.38, 0.76, -0.53).normalize() } }]),
    vertexShader: `attribute float depth; varying vec3 vW; varying float vD;
#include <fog_pars_vertex>
void main(){ vW = position; vD = depth; vec4 mvPosition = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `varying vec3 vW; varying float vD; uniform vec3 uSky, uSun; uniform float uTime;
#include <common>
#include <fog_pars_fragment>
float h(vec2 p){ p = fract(p*vec2(0.1031,0.1030)); p += dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
float wv(vec2 p){ return n(p*0.9+vec2(uTime*0.5,uTime*0.2))*0.6+n(p*2.7-vec2(uTime*0.7,uTime*0.3))*0.3+n(p*7.0+uTime*1.1)*0.1; }
void main(){
  vec3 V = normalize(cameraPosition - vW); float dist = length(cameraPosition - vW), e = 0.12, k = 0.55 / (1.0 + dist*0.05);
  float a = wv(vW.xz), b = wv(vW.xz+vec2(e,0.0)), c = wv(vW.xz+vec2(0.0,e));
  vec3 N = normalize(vec3(-(b-a)/e*k*0.4, 1.0, -(c-a)/e*k*0.4));
  float F = 0.03 + 0.97*pow(1.0-max(dot(N,V),0.0),5.0);
  vec3 R = reflect(-V,N); vec3 sky = mix(uSky, vec3(0.12,0.24,0.46), clamp(R.y*1.6,0.0,1.0));
  // Las na brzegach odbija się przy płaskim spojrzeniu.
  sky = mix(vec3(0.05,0.085,0.04), sky, smoothstep(0.05,0.28,R.y));
  vec3 deep = mix(vec3(0.10,0.12,0.07), vec3(0.025,0.055,0.05), clamp(vD*0.9,0.0,1.0));
  vec3 col = mix(deep, sky, F) + vec3(1.0,0.9,0.7)*pow(max(dot(R,uSun),0.0),260.0)*2.5;
  gl_FragColor = vec4(col, mix(0.35, 0.94, clamp(vD*1.6 + F, 0.0, 1.0)));
#include <fog_fragment>
}`,
  });
  m.uniforms.uTime = time;
  const mesh = new THREE.Mesh(g, m);
  mesh.name = "dolina: rzeka"; mesh.renderOrder = 1; mesh.matrixAutoUpdate = false;
  return { mesh, time };
}

/** Kępy trawy wokół kamery: stałe miejsca z siatki 0,45 m, przestawiane, gdy gracz się przesunie. */
export class Grass {
  readonly mesh: THREE.InstancedMesh;
  private at = new THREE.Vector3(1e9, 0, 0);
  constructor(private v: Valley, private radius = 26, max = 9000) {
    const p: number[] = [], c: number[] = [], nr: number[] = [];
    for (let b = 0; b < 7; b++) {
      const a = b * 2.4, r = 0.1 * hash2(b, 3), x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.16 + 0.2 * hash2(b, 7), lean = 0.12 * hash2(b, 9), w = 0.011;
      p.push(x - Math.sin(a) * w, 0, z + Math.cos(a) * w, x + Math.sin(a) * w, 0, z - Math.cos(a) * w, x + Math.cos(a) * lean, h, z + Math.sin(a) * lean);
      c.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1.35, 1.35, 1.2); for (let q = 0; q < 3; q++) nr.push(0, 1, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nr, 3));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    flatCardNormals(mat);
    this.mesh = new THREE.InstancedMesh(g, mat, max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.name = "dolina: trawa";
  }
  invalidate(): void { this.at.x = 1e9; }
  update(cam: THREE.Vector3): void {
    if (Math.hypot(cam.x - this.at.x, cam.z - this.at.z) < 5) return;
    this.at.copy(cam);
    const v = this.v, T = v.terrain, S = 0.45, R = this.radius, m = this.mesh, a = m.instanceMatrix.array as Float32Array, col = m.instanceColor!.array as Float32Array;
    let n = 0;
    for (let k = Math.floor((cam.z - R) / S); k <= (cam.z + R) / S; k++) for (let i = Math.floor((cam.x - R) / S); i <= (cam.x + R) / S && n < m.count; i++) {
      const u = hash2(i, k), w = hash2(k, i + 991), x = (i + u) * S, z = (k + w) * S, d = Math.hypot(x - cam.x, z - cam.z);
      if (d > R || (d > 12 && u > 0.55) || !T.inside(x, z) || v.waterDepth(x, z) > 0 || v.road[Math.round(x) + VALLEY.w * Math.min(VALLEY.d - 1, Math.round(z))]! > 0.3 || (v.canopyAt(x, z) > 6 && w > 0.25) || T.bareAt(x, z) > 0.3) continue;
      const s = (0.6 + 0.9 * hash2(i + 5, k + 5)) * (1 - 0.6 * Math.max(0, d / R - 0.6) / 0.4), t = u * 6.28, cs = Math.cos(t) * s, sn = Math.sin(t) * s, o = 16 * n;
      a[o] = cs; a[o + 1] = 0; a[o + 2] = -sn; a[o + 3] = 0; a[o + 4] = 0; a[o + 5] = s; a[o + 6] = 0; a[o + 7] = 0; a[o + 8] = sn; a[o + 9] = 0; a[o + 10] = cs; a[o + 11] = 0; a[o + 12] = x; a[o + 13] = T.height(x, z) - 0.02; a[o + 14] = z; a[o + 15] = 1;
      col.set(groundColor(v, x, z, 0), 3 * n);
      n++;
    }
    for (let o = 16 * n; o < a.length; o += 16) a[o] = a[o + 5] = a[o + 10] = 0;
    m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true;
  }
}
