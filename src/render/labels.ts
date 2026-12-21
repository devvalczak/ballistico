import * as THREE from "three";
import type { Label } from "../world/scene";

/** Podpis jako sprite zawsze zwrócony do kamery: tytuł + opis w ciemnej kapsule. */
export function createLabelSprite(label: Label): THREE.Sprite {
  const [title, detail] = label.lines;
  const dpr = 2;
  const padX = 28 * dpr;
  const titleFont = `700 ${34 * dpr}px ui-sans-serif, system-ui, sans-serif`;
  const detailFont = `500 ${20 * dpr}px ui-sans-serif, system-ui, sans-serif`;

  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = titleFont;
  const tw = measure.measureText(title).width;
  measure.font = detailFont;
  const dw = measure.measureText(detail).width;

  const w = Math.ceil(Math.max(tw, dw) + padX * 2);
  const h = 96 * dpr;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(15, 18, 24, 0.78)";
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 18 * dpr);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.font = titleFont;
  ctx.fillText(title, w / 2, h * 0.36);
  ctx.fillStyle = "#c9d4e3";
  ctx.font = detailFont;
  ctx.fillText(detail, w / 2, h * 0.72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, fog: false }));
  const worldH = 0.32; // wysokość podpisu w metrach
  sprite.scale.set((w / h) * worldH, worldH, 1);
  sprite.position.set(label.x, label.y, label.z);
  sprite.renderOrder = 10;
  return sprite;
}

export function addLabels(scene: THREE.Scene, labels: Label[]): THREE.Group {
  const g = new THREE.Group();
  for (const l of labels) g.add(createLabelSprite(l));
  scene.add(g);
  return g;
}
