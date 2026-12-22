/**
 * Przegub plastyczny: rozwiązanie energetyczne sztywno-plastyczne (czyste wzory, niezależne od symulacji).
 * Układ obraca się wokół zawiasu o kąt θ (w dół). Praca ciężarów: Σ wᵢ·(dxᵢ·sinθ + dyᵢ·(1 − cosθ)), gdzie (dx, dy) to położenie masy względem zawiasu
 * (dx w poziomie od ściany, dy w pionie: dodatnie = powyżej zawiasu). Przegub rozprasza M_cap·θ. Obrót kończy się przy pierwszym θ, w którym
 * rozproszona energia dogania pracę ciężarów. Masa nad osią (dy > 0) ma ramię rosnące z obrotem: układ niestabilny, brak zatrzymania (załamanie).
 */
export interface PointWeight { weightN: number; dx: number; dy: number }

export function gravityWork(points: PointWeight[], theta: number): number {
  let w = 0;
  for (const p of points) w += p.weightN * (p.dx * Math.sin(theta) + p.dy * (1 - Math.cos(theta)));
  return w;
}

/**
 * Kąt zatrzymania obrotu (rad) albo Infinity, gdy do `limitRad` energia ciężarów wciąż przewyższa rozproszoną. 0, gdy moment nie przekracza nośności początkowej.
 * `mCap` to stała nośność (idealna plastyczność) albo funkcja kąta obrotu plastycznego (umocnienie): rozproszona energia to ∫ M_cap dθ.
 */
export function plasticStopAngle(points: PointWeight[], mCap: number | ((rotRad: number) => number), limitRad = Math.PI / 2): number {
  const cap = typeof mCap === "number" ? () => mCap : mCap;
  const m0 = points.reduce((s, p) => s + p.weightN * p.dx, 0);
  if (m0 <= cap(0)) return 0;
  const step = 1e-3;
  let dissipated = 0;
  for (let th = step; th <= limitRad; th += step) {
    dissipated += cap(th - step / 2) * step;
    if (gravityWork(points, th) <= dissipated) return th;
  }
  return Infinity;
}
