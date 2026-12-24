// Pochylenie i skręt tułowia względem kierunku ruchu w klipach zombie (stopnie): `npx tsx tools/zombie/lean.ts`.
import { readFileSync } from "node:fs";
import { createPose, createWorld, parseClips, rotQ, sampleClip, solveFk, type Rig } from "../../src/core/skeletal";
const dir = new URL("../../public/models/zombies/", import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const b = readFileSync(new URL("anims.bin", dir)), meta = json("bodies.json"), anims = json("anims.json");
const rig: Rig = { bones: meta.bones, parents: meta.parents }, J = Float32Array.from(anims.rest.flat());
const clips = parseClips(anims, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, rig), B = (n: string) => rig.bones.indexOf(n);
const deg = (r: number) => (r * 180) / Math.PI, st = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return `${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(0)} [${s[0]!.toFixed(0)}..${s[s.length - 1]!.toFixed(0)}]`; };
console.log("klip | przechył boczny tułowia | pochylenie w przód | skręt bioder | skręt klatki | skręt głowy | przechył głowy");
for (const c of clips.values()) {
  if (!c.loop) continue;
  const p = createPose(rig.bones.length), w = createWorld(rig.bones.length), r: number[][] = [[], [], [], [], [], []], v = [0, 0, 0];
  for (let f = 0; f < c.frames; f++) {
    sampleClip(c, f / c.fps, p); solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
    const h = B("hips") * 3, n = B("neck") * 3, d = [0, 1, 2].map((k) => w.p[n + k]! - w.p[h + k]!);
    r[0]!.push(deg(Math.atan2(d[0]!, d[1]!))); r[1]!.push(deg(Math.atan2(-d[2]!, d[1]!)));
    ["hips", "chest", "head"].forEach((k, i) => { rotQ(w.r, B(k) * 4, 0, 0, -1, v); r[2 + i]!.push(deg(Math.atan2(v[0]!, -v[2]!))); });
    rotQ(w.r, B("head") * 4, 0, 1, 0, v); r[5]!.push(deg(Math.atan2(v[0]!, v[1]!)));
  }
  console.log(c.name.padEnd(9), r.map(st).join(" | "));
}
