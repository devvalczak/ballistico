import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { parseClips, type AnimMeta, type Clip, type Rig } from "../core/skeletal";

/**
 * Zasoby zombie: pięć skórowanych ciał (MakeHuman, CC0; wypalane przez tools/zombie/build_models.py), trzy poziomy szczegółu
 * (tools/zombie/build_lods.mjs), klipy z mocapu (tools/zombie/build_anims.py). Trójkąty są posortowane według segmentów ciała,
 * więc odcięcie kończyny to inna lista indeksów na tych samych wierzchołkach (`geometry(body, lod, mask)`).
 * Materiał: jeden program shadera; mapa normalnych niesie chropowatość w kanale B, a rany po trafieniach (`uWound`) są malowane
 * w układzie pozy spoczynkowej, więc trzymają się skóry w ruchu.
 */

/** Segmenty ciała w kolejności z bodies.json. */
export const SEGMENTS = ["torso", "head", "armUL", "armLL", "armUR", "armLR", "legUL", "legLL", "legUR", "legLR"] as const;
export type SegmentId = typeof SEGMENTS[number];
export const ALL_SEGMENTS = (1 << SEGMENTS.length) - 1;
/** Rany malowane na jednym ciele (starsze nadpisywane). */
export const MAX_WOUNDS = 10;

export interface HitBox { bone: number; /** Osie pudełka w układzie kości (wiersze). */ basis: number[]; center: number[]; size: number[] }
interface BodyMeta {
  id: string; vertices: number; indices: number; lo: number[]; hi: number[];
  lods: { start: number; count: number; segments: [number, number][] }[];
  boxes: Record<string, { bone: string; basis: number[]; center: number[]; size: number[] }>;
  joints: Record<string, [number, number, number]>;
}
interface BodiesMeta { bones: string[]; parents: number[]; bodies: BodyMeta[] }

export interface ZombieBody {
  id: string;
  joints: Float32Array;
  rest: Record<string, { x: number; y: number; z: number }>;
  boxes: Record<string, HitBox>;
  attrs: Record<string, THREE.BufferAttribute>;
  index: Uint16Array;
  lods: BodyMeta["lods"];
  color: THREE.Texture; nr: THREE.Texture;
  cache: Map<number, THREE.BufferGeometry>;
}

export class ZombieAssets {
  private constructor(readonly rig: Rig, readonly bodies: ZombieBody[], readonly clips: Map<string, Clip>) {}

  static async load(base: string, anisotropy = 4): Promise<ZombieAssets> {
    const get = async (f: string): Promise<Response> => { const r = await fetch(`${base}${f}`); if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r; };
    const [meta, am, ab] = await Promise.all([
      get("bodies.json").then((r) => r.json() as Promise<BodiesMeta>), get("anims.json").then((r) => r.json() as Promise<AnimMeta>), get("anims.bin").then((r) => r.arrayBuffer()),
    ]);
    const rig: Rig = { bones: meta.bones, parents: meta.parents };
    const loader = new THREE.TextureLoader();
    const tex = async (f: string, srgb: boolean): Promise<THREE.Texture> => {
      const t = await loader.loadAsync(`${base}${f}`);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.flipY = false;
      t.anisotropy = anisotropy;
      return t;
    };
    const bodies = await Promise.all(meta.bodies.map(async (b): Promise<ZombieBody> => {
      const [bin, color, nr] = await Promise.all([get(`${b.id}.bin`).then((r) => r.arrayBuffer()), tex(`${b.id}_color.webp`, true), tex(`${b.id}_nr.webp`, false)]);
      return decodeBody(b, meta.bones, bin, color, nr);
    }));
    return new ZombieAssets(rig, bodies, parseClips(am, ab, rig));
  }

  /** Geometria ciała na danym poziomie szczegółu, tylko z segmentami z maski (wspólne atrybuty, własna lista trójkątów). */
  geometry(b: ZombieBody, lod: number, mask: number): THREE.BufferGeometry {
    const key = mask * 4 + lod;
    let g = b.cache.get(key);
    if (g) return g;
    const L = b.lods[lod]!;
    let n = 0;
    L.segments.forEach(([, c], i) => { if (mask & (1 << i)) n += c; });
    const idx = new Uint16Array(n);
    let o = 0;
    L.segments.forEach(([s, c], i) => { if (mask & (1 << i)) { idx.set(b.index.subarray(L.start + s, L.start + s + c), o); o += c; } });
    g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(b.attrs)) g.setAttribute(k, a);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.3);
    b.cache.set(key, g);
    return g;
  }
}

/** Rozpakowanie ciała z pliku (układ bufora: tools/zombie/build_lods.mjs). */
export function decodeBody(b: BodyMeta, bones: readonly string[], bin: ArrayBuffer, color: THREE.Texture, nr: THREE.Texture): ZombieBody {
  const n = b.vertices, q = new Uint16Array(bin, 0, n * 4), nrm = new Int8Array(bin, n * 8, n * 4);
  const pos = new Float32Array(n * 3), nor = new Int8Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { pos[i * 3 + k] = b.lo[k]! + (q[i * 4 + k]! / 65535) * (b.hi[k]! - b.lo[k]!); nor[i * 4 + k] = nrm[i * 4 + k]!; }
  const joints = new Float32Array(bones.length * 3);
  bones.forEach((k, i) => joints.set(b.joints[k]!, i * 3));
  return {
    id: b.id, joints, rest: Object.fromEntries(Object.entries(b.joints).map(([k, [x, y, z]]) => [k, { x, y, z }])),
    boxes: Object.fromEntries(Object.entries(b.boxes).map(([k, v]) => [k, { bone: bones.indexOf(v.bone), basis: v.basis, center: v.center, size: v.size }])),
    attrs: {
      position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 4, true),
      uv: new THREE.BufferAttribute(new Uint16Array(bin, n * 12, n * 2), 2, true),
      skinIndex: new THREE.BufferAttribute(new Uint8Array(bin, n * 16, n * 4), 4), skinWeight: new THREE.BufferAttribute(new Uint8Array(bin, n * 20, n * 4), 4, true),
    },
    index: new Uint16Array(bin, n * 24, b.indices), lods: b.lods, color, nr, cache: new Map(),
  };
}

export interface ZombieMaterial extends THREE.MeshStandardMaterial { wounds: THREE.Vector4[]; woundInfo: { value: THREE.Vector2 }; /** Mundur: kolor (liniowy) i włącznik w `w`; 0 = zombie. */ suit: { value: THREE.Vector4 } }

/** Materiał jednej postaci (własne rany, wspólny program i tekstury). `woundInfo` = (liczba ran, ziarno szumu). */
export function zombieMaterial(b: ZombieBody, seed: number, tint: number): ZombieMaterial {
  const m = new THREE.MeshStandardMaterial({ map: b.color, normalMap: b.nr, roughness: 1, metalness: 0, alphaTest: 0.45 }) as ZombieMaterial;
  m.color.setScalar(tint);
  m.normalScale.set(1.1, 1.1);
  m.wounds = Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4(0, -9, 0, 0));
  m.woundInfo = { value: new THREE.Vector2(0, seed) };
  const J = b.rest;
  m.suit = { value: new THREE.Vector4(0, 0, 0, 0) };
  const levels = { value: new THREE.Vector4(J.neck!.y, J.head!.y, Math.abs(J.handR!.x), J.handR!.y) }, belt = { value: J.hips!.y };
  m.onBeforeCompile = (s) => {
    s.uniforms.uWound = { value: m.wounds };
    s.uniforms.uWoundInfo = m.woundInfo;
    s.uniforms.uSuit = m.suit; s.uniforms.uSuitAt = levels; s.uniforms.uSuitBelt = belt;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vRest;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vRest;
uniform vec4 uWound[${MAX_WOUNDS}];
uniform vec2 uWoundInfo;
uniform vec4 uSuit; // mundur: kolor i włącznik (w)
uniform vec4 uSuitAt; // wysokość szyi i głowy, odległość i wysokość nadgarstka (poza spoczynkowa, m; przód = −z)
uniform float uSuitBelt;
float zh(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float zn(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(zh(i), zh(i + vec3(1,0,0)), f.x), mix(zh(i + vec3(0,1,0)), zh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(zh(i + vec3(0,0,1)), zh(i + vec3(1,0,1)), f.x), mix(zh(i + vec3(0,1,1)), zh(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float zWet;`)
      .replace("#include <map_fragment>", `#include <map_fragment>
zWet = 0.0;
if (uSuit.w > 0.5) {
  // Uzbrojony człowiek: kamuflaż, kamizelka z pasami, rękawice, kominiarka i gogle zamiast skóry zombie. Z tekstury zostaje tylko fałda i cień.
  float lum = clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) * 4.5, 0.45, 1.25);
  vec3 q = vRest + uWoundInfo.y * 0.37;
  vec3 c = mix(uSuit.rgb, uSuit.rgb * 0.42, smoothstep(0.47, 0.53, zn(q * vec3(9.0, 12.0, 9.0))));
  c = mix(c, uSuit.rgb * 1.5 + 0.015, smoothstep(0.60, 0.65, zn(q * vec3(17.0, 24.0, 17.0) + 5.0)));
  float ax = abs(vRest.x), y = vRest.y, up = y - uSuitAt.x;
  if (y > uSuitBelt + 0.08 && up < -0.09 && ax < 0.185) c = uSuit.rgb * 0.3 * (0.75 + 0.35 * step(0.35, fract(y * 17.0))); // kamizelka
  if (abs(y - uSuitBelt - 0.05) < 0.028 && ax < 0.25) c = vec3(0.03);
  if (y < 0.15) c = vec3(0.045, 0.036, 0.028); // buty
  if (ax > uSuitAt.z - 0.035 && y < uSuitAt.w + 0.05) c = vec3(0.04);
  if (up > -0.03 && ax < 0.16) {
    c = vec3(0.045, 0.047, 0.05);
    float e = y - uSuitAt.y - 0.038;
    if (abs(e) < 0.030 && vRest.z < -0.07) { c = vec3(0.004, 0.005, 0.006); lum = 1.0; zWet = 0.9; } // gogle
  }
  diffuseColor.rgb = c * lum;
}
if (uWoundInfo.x > 0.5) {
  float jag = zn(vRest * 90.0 + uWoundInfo.y) - 0.5, thin = zn(vRest * vec3(150.0, 9.0, 150.0) + uWoundInfo.y);
  float hole = 0.0, flesh = 0.0, stain = 0.0;
  for (int i = 0; i < ${MAX_WOUNDS}; i++) {
    vec4 w = uWound[i];
    if (w.w <= 0.0) continue;
    vec3 d = vRest - w.xyz;
    float r = length(d) / w.w + jag * 0.9;
    hole = max(hole, 1.0 - smoothstep(0.30, 0.48, r));
    flesh = max(flesh, 1.0 - smoothstep(0.75, 1.05, r));
    // Plama wsiąkająca wokół rany i strużki w dół (w pozie spoczynkowej dół = -y).
    stain = max(stain, 1.0 - smoothstep(1.2, 2.8, r + thin * 0.8));
    float down = -d.y / w.w;
    if (down > 0.0) stain = max(stain, (1.0 - smoothstep(0.55, 1.05, length(d.xz) / w.w + (thin - 0.5) * 1.3)) * (1.0 - smoothstep(3.0, 11.0, down + thin * 6.0)));
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.030, 0.0022, 0.0015) * (0.6 + thin * 0.8), stain * 0.92);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.010, 0.007) * (0.5 + zn(vRest * 320.0)), flesh);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.0008, 0.0006), hole);
  zWet = max(stain * 0.8, flesh);
}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness * texture2D(normalMap, vNormalMapUv).b, 0.24, zWet);")
      .replace("#include <normal_fragment_maps>", `vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
mapN.xy *= normalScale;
mapN.z = sqrt(max(0.05, 1.0 - dot(mapN.xy, mapN.xy)));
normal = normalize(tbn * mapN);`);
  };
  m.customProgramCacheKey = () => "zombie-skin-3";
  return m;
}

// ------------------------------------------------------------------ kikuty i ochłapy (geometria w kodzie)

function hash(a: number, b: number, c: number, seed: number): number {
  let n = (a * 374761393 + b * 668265263 + c * 1274126177 + seed * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), s = (t: number) => t * t * (3 - 2 * t), u = s(x - xi), v = s(y - yi), w = s(z - zi);
  const l = (a: number, b: number, t: number) => a + (b - a) * t, h = (a: number, b: number, c: number) => hash(xi + a, yi + b, zi + c, seed);
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
}
type Paint = (p: THREE.Vector3) => [number, number, number];
function finish(g: THREE.BufferGeometry, paint: Paint): THREE.BufferGeometry {
  g.computeVertexNormals();
  const pos = g.getAttribute("position"), col = new Float32Array(pos.count * 3), p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) col.set(paint(p.fromBufferAttribute(pos, i)), i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}
function bare(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute("uv"); g.deleteAttribute("normal");
  const m = mergeVertices(g, 1e-5);
  g.dispose();
  return m;
}
function warp(g: THREE.BufferGeometry, fn: (p: THREE.Vector3) => void): THREE.BufferGeometry {
  const a = g.getAttribute("position") as THREE.BufferAttribute, p = new THREE.Vector3();
  for (let i = 0; i < a.count; i++) { fn(p.fromBufferAttribute(a, i)); a.setXYZ(i, p.x, p.y, p.z); }
  return g;
}
const mixC = (a: number[], b: number[], t: number): [number, number, number] => [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
const FLESH = [0.13, 0.010, 0.007], DARK = [0.022, 0.0025, 0.002], BONE = [0.42, 0.33, 0.20], FAT = [0.30, 0.17, 0.06];

/** Kikut (promień przekroju r, oś +y na zewnątrz): poszarpane mięso, warstwa tłuszczu przy skórze, kość ze szpikiem i strzępy. */
export function stumpGeometry(r: number, seed = 3): THREE.BufferGeometry {
  const meat = warp(bare(new THREE.SphereGeometry(1, 22, 12)), (p) => {
    const a = noise3(p.x * 3.2 + 5, p.y * 3, p.z * 3.2, seed), b = noise3(p.x * 9, p.y * 9, p.z * 9, seed + 1), k = 0.94 + 0.14 * a;
    p.set(p.x * r * k, p.y * r * 0.4 + (p.y > 0 ? (a - 0.45) * 0.5 + (b - 0.5) * 0.3 : -0.25) * r, p.z * r * k);
  });
  const bone = warp(bare(new THREE.CylinderGeometry(r * 0.24, r * 0.27, r * 0.9, 9, 2)), (p) => { p.y += r * 0.35 + (p.y > 0 ? (noise3(p.x * 160, 0, p.z * 160, seed + 5) - 0.4) * r * 0.45 : 0); });
  const strips: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + hash(i, 1, 2, seed), l = r * (0.25 + 0.4 * hash(i, 2, 3, seed));
    strips.push(warp(bare(new THREE.ConeGeometry(r * 0.2, l, 5, 3)), (p) => { const t = (p.y + l / 2) / l; p.y = p.y + l / 2; p.x += t * t * l * 0.5; const c = Math.cos(a), s = Math.sin(a), x = p.x + r * 0.72; p.set(x * c - p.z * s, p.y, x * s + p.z * c); }));
  }
  const g = mergeGeometries([meat, bone, ...strips], false)!;
  return finish(g, (p) => {
    const d = Math.hypot(p.x, p.z) / r, n = noise3(p.x * 300, p.y * 90, p.z * 300, seed + 9);
    if (d < 0.29 && p.y > r * 0.22) return p.y > r * 0.6 && d < 0.12 ? mixC(FLESH, DARK, 0.5) : mixC(BONE, FLESH, n * 0.6);
    return d > 0.86 && p.y > -r * 0.1 ? mixC(FAT, FLESH, n) : mixC(FLESH, DARK, n);
  });
}

/** Ochłap lub odłamek czaszki (po rozbiciu głowy). */
export function gibGeometry(seed: number): THREE.BufferGeometry {
  const g = warp(bare(new THREE.SphereGeometry(1, 12, 9)), (p) => { const k = 0.55 + 0.75 * noise3(p.x * 2 + 3, p.y * 2, p.z * 2, seed); p.set(p.x * 0.026 * k, p.y * 0.012 * k, p.z * 0.02 * k); });
  return finish(g, (p) => (seed % 3 === 0 && p.y > 0.003 ? mixC(BONE, FLESH, noise3(p.x * 300, 0, p.z * 300, 4) * 0.7) : mixC(FLESH, DARK, noise3(p.x * 200, p.y * 200, p.z * 200, seed))));
}
