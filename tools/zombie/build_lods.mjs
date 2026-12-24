// Poziomy szczegółu modeli zombie: upraszcza listy trójkątów z build_models.py (meshoptimizer), osobno w każdym segmencie ciała
// (krawędzie między segmentami zablokowane, żeby odcięcie kończyny pasowało na każdym poziomie), i usuwa nieużywane wierzchołki.
// Użycie: node build_lods.mjs <katalog z *.bin i bodies.json> <katalog wyjściowy>
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { MeshoptSimplifier as M } from "../../node_modules/three/examples/jsm/libs/meshopt_simplifier.module.js";
const [src, out] = process.argv.slice(2);
await M.ready;
const LODS = [16000, 6500, 2200]; // docelowa liczba trójkątów
const meta = JSON.parse(readFileSync(`${src}/bodies.json`, "utf8"));
for (const b of meta.bodies) {
  if (b.lods) continue;
  const buf = readFileSync(`${src}/${b.id}.bin`), n = b.vertices;
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const q = new Uint16Array(ab, 0, n * 4), nr = new Int8Array(ab, n * 8, n * 4), uv = new Uint16Array(ab, n * 12, n * 2);
  const idx = new Uint32Array(new Uint16Array(ab, n * 24, b.indices));
  const pos = new Float32Array(n * 3), attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = b.lo[k] + (q[i * 4 + k] / 65535) * (b.hi[k] - b.lo[k]); attr[i * 5 + k] = nr[i * 4 + k] / 127; }
    attr[i * 5 + 3] = uv[i * 2] / 65535; attr[i * 5 + 4] = uv[i * 2 + 1] / 65535;
  }
  const lists = LODS.map((target) => {
    const ratio = target / (b.indices / 3), parts = [], ranges = [];
    let at = 0;
    b.segments.forEach(([s, c], si) => {
      const seg = idx.slice(s, s + c);
      const r = Math.min(1, ratio * (si === 1 ? (ratio > 0.3 ? 1.1 : 1.3) : 1)); // głowa: więcej szczegółu
      const [res] = M.simplifyWithAttributes(seg, pos, 3, attr, 5, [0.35, 0.35, 0.35, 0.6, 0.6], null, Math.floor((c * r) / 3) * 3, 0.08, ["LockBorder"]);
      parts.push(res); ranges.push([at, res.length]); at += res.length;
    });
    const all = new Uint32Array(at); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    return { all, ranges };
  });
  const remap = new Int32Array(n).fill(-1); let m = 0;
  for (const l of lists) for (const i of l.all) if (remap[i] < 0) remap[i] = m++;
  const take = (offset, stride) => { const o = Buffer.alloc(m * stride); for (let i = 0; i < n; i++) if (remap[i] >= 0) buf.copy(o, remap[i] * stride, offset + i * stride, offset + (i + 1) * stride); return o; };
  const chunks = [take(0, 8), take(n * 8, 4), take(n * 12, 4), take(n * 16, 4), take(n * 20, 4)];
  b.lods = []; let at = 0;
  for (const l of lists) { chunks.push(Buffer.from(Uint16Array.from(l.all, (i) => remap[i]).buffer)); b.lods.push({ start: at, count: l.all.length, segments: l.ranges }); at += l.all.length; }
  b.vertices = m; b.indices = at; delete b.segments;
  writeFileSync(`${out}/${b.id}.bin`, Buffer.concat(chunks));
  if (src !== out) for (const f of ["color", "nr"]) copyFileSync(`${src}/${b.id}_${f}.webp`, `${out}/${b.id}_${f}.webp`);
  console.log(b.id, "wierzchołki", m, "trójkąty LOD", b.lods.map((l) => l.count / 3).join(" / "));
}
writeFileSync(`${out}/bodies.json`, JSON.stringify(meta));
