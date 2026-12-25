import { readFileSync, writeFileSync } from "node:fs";
/** Zrzut trójkątów broni w układzie gry (po normalize z render/viewmodel.ts) do <katalog>/<broń>.f32: wejście dla grip.py. */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
(globalThis as any).self = globalThis; (globalThis as any).ProgressEvent = class {};
const { normalize, VIEWS } = await import("../../src/render/viewmodel");
const out = process.argv[2];
for (const [id, v] of Object.entries(VIEWS) as any) {
  const b = readFileSync(new URL("../../public/" + v.file, import.meta.url));
  const gltf: any = await new Promise((r, j) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), "", r, j));
  const m = normalize(gltf.scene, v); const T: number[] = []; const p = new THREE.Vector3(); const info: any[] = [];
  m.group.updateMatrixWorld(true);
  m.group.traverse((o: any) => { if (!o.isMesh) return; const g = o.geometry, idx = g.index, pos = g.attributes.position, box = new THREE.Box3();
    if (o.isSkinnedMesh) o.skeleton.update();
    const n = idx ? idx.count : pos.count; for (let i = 0; i < n; i++) { const k = idx ? idx.getX(i) : i; if (o.isSkinnedMesh) o.getVertexPosition(k, p); else p.fromBufferAttribute(pos, k); p.applyMatrix4(o.matrixWorld); T.push(p.x, p.y, p.z); box.expandByPoint(p); }
    info.push([o.name, n / 3, box.min.toArray().map((x: number) => +x.toFixed(3)).join(","), box.max.toArray().map((x: number) => +x.toFixed(3)).join(",")]); });
  writeFileSync(`${out}/${id}.f32`, Buffer.from(new Float32Array(T).buffer)); console.log("==", id, T.length / 9); if (info.length < 40) for (const i of info) console.log(i.join(" | "));
  for (const q of m.parts) { const w = q.bone.getWorldPosition(new THREE.Vector3()); console.log("kość", q.role, q.bone.name, w.toArray().map((x: number) => x.toFixed(3)).join(",")); }
}
{ // granat: bryła z render/grenademesh.ts (granat w dłoni, bez zawleczki)
  const { grenadeMesh } = await import("../../src/render/grenademesh");
  const g = grenadeMesh().group, T: number[] = [], p = new THREE.Vector3();
  g.updateMatrixWorld(true);
  g.traverse((o: any) => { if (!o.isMesh || o.name === "ring") return; const q = o.geometry.index, pos = o.geometry.attributes.position; for (let i = 0; i < (q ? q.count : pos.count); i++) { p.fromBufferAttribute(pos, q ? q.getX(i) : i).applyMatrix4(o.matrixWorld); T.push(p.x, p.y, p.z); } });
  writeFileSync(`${out}/grenade.f32`, Buffer.from(new Float32Array(T).buffer)); console.log("== grenade", T.length / 9);
}
