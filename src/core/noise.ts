/** Szum wartościowy 2D bez stanu (0..1): powtarzalny z położenia, do rozstawu drzew, nierówności lejów i barw terenu. */
export function hash2(i: number, k: number): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(k | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise2(x: number, z: number): number {
  const i = Math.floor(x), k = Math.floor(z), u = x - i, w = z - k, a = u * u * (3 - 2 * u), b = w * w * (3 - 2 * w);
  return (hash2(i, k) * (1 - a) + hash2(i + 1, k) * a) * (1 - b) + (hash2(i, k + 1) * (1 - a) + hash2(i + 1, k + 1) * a) * b;
}
