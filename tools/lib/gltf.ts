/** Geometria z pliku glTF (.gltf + .bin albo .glb): trójkąty w metrach, w układzie sceny, z nazwą węzła i materiału. Bez tekstur, animacji i kompresji. */
import { readFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";

export interface Part { node: string; material: string; pos: Float64Array; idx: Uint32Array }
interface Node { name?: string; mesh?: number; children?: number[]; matrix?: number[]; rotation?: number[]; scale?: number[]; translation?: number[] }
interface Gltf {
  extensionsRequired?: string[]; scene?: number; scenes: { nodes: number[] }[]; nodes: Node[]; materials?: { name?: string }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  buffers: { uri?: string }[]; bufferViews: { buffer: number; byteOffset?: number; byteStride?: number }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
}
const SIZE: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }, COMP: Record<string, number> = { SCALAR: 1, VEC3: 3 };
const UNPACKED = new Set(["KHR_texture_transform", "KHR_materials_variants", "KHR_materials_transmission"]);

const mul = (a: number[], b: number[]): number[] => { const o = new Array<number>(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!; return o; };
function local(n: Node): number[] {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = (n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number], [a, b, c] = (n.scale ?? [1, 1, 1]) as [number, number, number], [p, q, r] = (n.translation ?? [0, 0, 0]) as [number, number, number];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, p, q, r, 1];
}

export function readGltf(file: string): Part[] {
  let g: Gltf, glb: Buffer | null = null;
  const raw = readFileSync(file);
  if (raw.readUInt32LE(0) === 0x46546c67) {
    const l = raw.readUInt32LE(12);
    g = JSON.parse(raw.toString("utf8", 20, 20 + l)) as Gltf; glb = raw.subarray(28 + l);
  } else g = JSON.parse(raw.toString("utf8")) as Gltf;
  const need = (g.extensionsRequired ?? []).filter((e) => !UNPACKED.has(e));
  if (need.length) throw new Error(`glTF: nieobsługiwane rozszerzenia: ${need.join(", ")}`);
  const dir = dirname(file);
  const bufs = g.buffers.map((b) => {
    if (!b.uri) return glb!;
    const p = normalize(join(dir, decodeURIComponent(b.uri)));
    if (b.uri.includes(":") || !p.startsWith(normalize(dir) + sep)) throw new Error("glTF: bufor musi leżeć obok pliku");
    return readFileSync(p);
  });
  const read = (i: number): Float64Array => {
    const a = g.accessors[i]!, v = g.bufferViews[a.bufferView]!, n = COMP[a.type]!, s = SIZE[a.componentType]!, st = v.byteStride ?? n * s, o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), b = bufs[v.buffer]!, out = new Float64Array(a.count * n);
    for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) { const q = o + e * st + c * s; out[e * n + c] = a.componentType === 5126 ? b.readFloatLE(q) : s === 1 ? b.readUInt8(q) : s === 2 ? b.readUInt16LE(q) : b.readUInt32LE(q); }
    return out;
  };
  const out: Part[] = [];
  const walk = (i: number, m0: number[], path: string): void => {
    const n = g.nodes[i]!, m = mul(m0, local(n)), name = n.name ? `${path}/${n.name}` : path;
    if (n.mesh !== undefined) for (const p of g.meshes[n.mesh]!.primitives) {
      if ((p.mode ?? 4) !== 4) continue;
      const v = read(p.attributes.POSITION!), pos = new Float64Array(v.length);
      for (let e = 0; e < v.length; e += 3) for (let r = 0; r < 3; r++) pos[e + r] = m[r]! * v[e]! + m[4 + r]! * v[e + 1]! + m[8 + r]! * v[e + 2]! + m[12 + r]!;
      out.push({ node: name, material: p.material === undefined ? "" : g.materials?.[p.material]?.name ?? "", pos, idx: p.indices === undefined ? Uint32Array.from({ length: v.length / 3 }, (_, q) => q) : Uint32Array.from(read(p.indices)) });
    }
    for (const c of n.children ?? []) walk(c, m, name);
  };
  for (const r of g.scenes[g.scene ?? 0]!.nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "");
  return out;
}

/** Udział krawędzi z jednym trójkątem (po sklejeniu wierzchołków): 0 = powierzchnia zamknięta. */
export function openEdges(p: Part): number {
  const id = new Map<string, number>(), v = Array.from({ length: p.pos.length / 3 }, (_, e) => { const k = [0, 1, 2].map((c) => Math.round(p.pos[e * 3 + c]! * 2e4)).join(); let q = id.get(k); if (q === undefined) id.set(k, (q = id.size)); return q; });
  const e = new Map<number, number>(), N = id.size;
  for (let t = 0; t < p.idx.length; t += 3) for (let c = 0; c < 3; c++) { const a = v[p.idx[t + c]!]!, b = v[p.idx[t + ((c + 1) % 3)]!]!; if (a !== b) { const k = Math.min(a, b) * N + Math.max(a, b); e.set(k, (e.get(k) ?? 0) + 1); } }
  let o = 0; for (const c of e.values()) if (c === 1) o++;
  return o / Math.max(1, e.size);
}
