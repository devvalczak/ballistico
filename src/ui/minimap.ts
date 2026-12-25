import { RASTER, type MapRaster } from "../world/mapraster";
import type { Settings } from "./settings";

export interface MapMarker { x: number; z: number; kind: "next" | "prev" | "foe" | "mate" }
const COLORS: Record<number, [number, number, number, number]> = { [RASTER.none]: [0, 0, 0, 0], [RASTER.floor]: [92, 104, 118, 150], [RASTER.wall]: [226, 214, 190, 255], [RASTER.thin]: [208, 140, 70, 235] };

/** Minimapa (M): odkryta część rastra mapy wokół gracza. Działa na każdej scenie; wygląd z ustawień HUD. */
export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private image = document.createElement("canvas");
  private raster: MapRaster | null = null;
  private version = -1;

  constructor(parent: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "ui-minimap";
    this.canvas = document.createElement("canvas");
    this.el.appendChild(this.canvas);
    const key = document.createElement("span");
    key.textContent = "[M]";
    this.el.appendChild(key);
    parent.appendChild(this.el);
  }

  draw(r: MapRaster | null, s: Settings, p: { x: number; z: number; yaw: number }, markers: readonly MapMarker[]): void {
    this.el.style.display = s.minimap && r ? "" : "none";
    if (!s.minimap || !r) return;
    if (r !== this.raster || r.version !== this.version) this.repaint(r);
    const dpr = Math.min(2, devicePixelRatio), n = Math.round(s.minimapSize * dpr);
    if (this.canvas.width !== n) { this.canvas.width = this.canvas.height = n; this.canvas.style.width = this.canvas.style.height = `${s.minimapSize}px`; }
    this.el.style.opacity = String(s.minimapOpacity);
    const g = this.canvas.getContext("2d")!, k = n / s.minimapRangeM / 2; // piksele na metr
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    g.translate(n / 2, n / 2);
    if (s.minimapRotate) g.rotate(p.yaw);
    g.scale(k, k);
    g.translate(-p.x, -p.z);
    g.imageSmoothingEnabled = false;
    g.drawImage(this.image, 0, 0, r.w * r.res, r.h * r.res);
    for (const m of markers) {
      if (m.kind !== "foe" && m.kind !== "mate" && !r.isSeen(m.x, m.z)) continue;
      g.fillStyle = m.kind === "foe" ? "#ff4a3a" : m.kind === "mate" ? "#5d9cff" : m.kind === "next" ? "#6ee7a8" : "#4fd1ff";
      g.beginPath(); g.arc(m.x, m.z, 0.55, 0, 7); g.fill();
    }
    // Gracz: strzałka w stronę patrzenia.
    g.setTransform(1, 0, 0, 1, n / 2, n / 2);
    if (!s.minimapRotate) g.rotate(-p.yaw);
    g.scale(dpr, dpr);
    g.fillStyle = "#ffb347"; g.strokeStyle = "#1b1206"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(0, 3); g.lineTo(-5.5, 6); g.closePath(); g.fill(); g.stroke();
  }

  private repaint(r: MapRaster): void {
    this.raster = r; this.version = r.version;
    if (this.image.width !== r.w || this.image.height !== r.h) { this.image.width = r.w; this.image.height = r.h; }
    const g = this.image.getContext("2d")!, d = g.createImageData(r.w, r.h);
    for (let q = 0; q < r.cells.length; q++) if (r.seen[q]) d.data.set(COLORS[r.cells[q]!]!, q * 4);
    g.putImageData(d, 0, 0);
  }
}
