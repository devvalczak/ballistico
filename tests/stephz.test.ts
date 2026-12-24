import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { fieldCompStrengthPa, fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { detachOverloaded } from "../src/world/detach";
import { materialIdFromIndex } from "../src/world/field";
import { levelById, sceneParams } from "../src/world/levels";
import { buildGeometry, parse } from "../src/world/levels/l1";

/**
 * Wynik fizyki ciał nie zależy od częstotliwości kroku (Z8): przegub plastyczny L5 (stal 1,5 t pod wspornikiem) zgina się o ten sam kąt
 * przy 120, 240 i 480 Hz. Wcześniej sprężyna zawiasu w płynięciu działała sztywnością niejawną k·dt² zamiast stałym momentem M_cap:
 * 0,27 / 0,18 / 0,16 rad.
 */
function hingeBend(hz: number): number {
  const prm = sceneParams(levelById("l5")!, "hinge");
  const p = parse({ tMm: 25, grain: "along", ...prm, kind: "rect", mat: "steel", wall: "concrete" });
  const g = buildGeometry(p, p.mass, { below: true, side: 24, clearance: true });
  const mats = materialMap();
  const res = detachOverloaded(g.built.field, g.built.windows[0]!, mats).filter((r) => r.kind === "fragment");
  const root = res.find((r) => r.kind === "fragment" && (r.neck ?? r.failed)?.load?.mode === "tension");
  if (!root || root.kind !== "fragment" || !root.neck) throw new Error("brak przegubu");
  const mat = mats.get(materialIdFromIndex(root.neck.materialIdx))!;
  const j = mat.joint!;
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => g.built.field, () => {});
  sys.stepHz = hz;
  sys.addHinged(root.fragment, { neck: root.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: fieldStrengthPa(mat, root.neck.grain, root.neck.normal, root.neck.damage), compPa: fieldCompStrengthPa(mat, root.neck.grain, root.neck.normal, root.neck.damage), friction: mat.friction, yieldPa: j.yieldMPa! * 1e6, ultimatePa: j.ultimateMPa! * 1e6, maxBend: j.maxBendRad!, held: () => true });
  let bend = 0;
  for (let t = 0; t < 1.5; t += 1 / 120) {
    sys.update(1 / 120);
    const info = sys.jointInfo(1);
    if (!info) throw new Error("przegub zerwany");
    bend = info.bend;
  }
  return bend;
}

describe("częstotliwość kroku fizyki (Z8): ten sam wynik przy 120, 240 i 480 Hz", () => {
  it("przegub plastyczny L5: trwałe zgięcie w ±5% niezależnie od kroku", () => {
    const b120 = hingeBend(120), b240 = hingeBend(240), b480 = hingeBend(480);
    expect(Math.abs(b120 - b480) / b480).toBeLessThan(0.05);
    expect(Math.abs(b240 - b480) / b480).toBeLessThan(0.05);
  });
});
