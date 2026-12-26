import { expect, it } from "vitest";
import { createRng } from "../src/core";
import { DensityField, D_ONE } from "../src/world/field";

it("pęknięcie szyby przegląda tylko rzędy przy osi, a uszkadza dokładnie te same węzły co pełny przegląd obwiedni", () => {
  const rng = createRng(5), c = 0.025, N = 48, r = 0.72 * c, L = N * c;
  for (let n = 0; n < 60; n++) {
    const f = new DensityField(N, N, N, c);
    f.fillBox(1, 1, 1, N - 1, N - 1, N - 1, "glass");
    const p = () => -0.2 + rng() * (L + 0.4), a = [p(), p(), p()], b = [p(), p(), p()];
    if (n % 4 === 0) b[n % 3] = a[n % 3]!; // także równolegle do ścian siatki
    if (n % 12 === 0) b[(n + 1) % 3] = a[(n + 1) % 3]!;
    const before = Float32Array.from(f.dens, (v) => v / D_ONE), box = f.fractureTube(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, r);
    const d = b.map((v, i) => v - a[i]!), l2 = d.reduce((s, v) => s + v * v, 0) || 1;
    let hits = 0, wrong = 0;
    for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const q = [i * c, j * c, k * c], t = Math.min(1, Math.max(0, q.reduce((s, v, m) => s + (v - a[m]!) * d[m]!, 0) / l2)), m = f.idx(i, j, k);
      const inside = before[m]! >= 0.4599 && Math.hypot(...q.map((v, h) => v - (a[h]! + d[h]! * t))) <= r;
      if (inside) hits++;
      if (inside !== (f.dAt(m) !== before[m])) wrong++;
    }
    expect(wrong).toBe(0);
    expect(box !== null).toBe(hits > 0);
  }
});
