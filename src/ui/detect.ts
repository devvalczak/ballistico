/** Jeden zombie, który coś zauważył: kierunek względem patrzenia (rad, 0 = przed graczem, + = w prawo), wykrycie 0–1 i czy już goni. */
export interface DetectMark { bearing: number; fill: number; chase: boolean; /** Krycie 0–1 (gaśnie po wykryciu). */ alpha: number }

/** Wskaźnik wykrycia: łuk wokół celownika w stronę każdego zombie, które coś zauważa; wypełnia się i zmienia barwę od białej do czerwonej. */
export class DetectRing {
  private canvas = document.createElement("canvas");
  private empty = true;
  constructor(parent: HTMLElement) { this.canvas.className = "ui-detect"; parent.appendChild(this.canvas); }

  draw(marks: readonly DetectMark[]): void {
    if (!marks.length && this.empty) return;
    const dpr = Math.min(2, devicePixelRatio), S = 300, n = Math.round(S * dpr), g = this.canvas.getContext("2d")!;
    if (this.canvas.width !== n) { this.canvas.width = this.canvas.height = n; this.canvas.style.width = this.canvas.style.height = `${S}px`; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    this.empty = !marks.length;
    g.setTransform(dpr, 0, 0, dpr, n / 2, n / 2);
    const R = 118, half = 0.24;
    for (const m of marks) {
      const a = m.bearing - Math.PI / 2, f = m.chase ? 1 : Math.min(1, m.fill), col = m.chase || f > 0.8 ? "#ff4a3a" : f > 0.5 ? "#ffb347" : "#f4f0e6";
      g.globalAlpha = m.alpha;
      g.lineCap = "round";
      g.beginPath(); g.arc(0, 0, R, a - half, a + half); g.lineWidth = 9; g.strokeStyle = "rgba(0,0,0,.45)"; g.stroke();
      g.beginPath(); g.arc(0, 0, R, a - half * f, a + half * f); g.lineWidth = 6; g.strokeStyle = col; g.stroke();
      // Grot na zewnątrz: skąd patrzy.
      g.save(); g.rotate(m.bearing); g.beginPath(); g.moveTo(0, -R - 15); g.lineTo(6, -R - 7); g.lineTo(-6, -R - 7); g.closePath(); g.fillStyle = col; g.fill(); g.restore();
    }
    g.globalAlpha = 1;
  }
}
