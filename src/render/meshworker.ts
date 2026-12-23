/** Web worker siatkowania chunków (patrz `world/meshjob.ts`): dostaje wycinek pola, odsyła siatkę (tablice przenoszone). */
import { meshSnapshot, type ChunkSnapshot } from "../world/meshjob";
import type { MeshData } from "../world/surfaceNets";

interface WorkerScope {
  onmessage: ((e: { data: ChunkSnapshot }) => void) | null;
  postMessage(msg: { key: number; data: MeshData | null; ms: number }, transfer: ArrayBuffer[]): void;
}
const ctx = self as unknown as WorkerScope;

ctx.onmessage = (e) => {
  const t0 = performance.now();
  const data = meshSnapshot(e.data);
  const transfer: ArrayBuffer[] = [];
  if (data) transfer.push(data.positions.buffer as ArrayBuffer, data.normals.buffer as ArrayBuffer, data.colors.buffer as ArrayBuffer, data.indices.buffer as ArrayBuffer, data.glassIndices.buffer as ArrayBuffer, data.crack.buffer as ArrayBuffer, data.mats.buffer as ArrayBuffer);
  ctx.postMessage({ key: e.data.key, data, ms: performance.now() - t0 }, transfer);
};
