import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { materialMap } from "../src/core";
import { fieldCompStrengthPa, fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { detachOverloaded } from "../src/world/detach";
import { DensityField, materialIdFromIndex } from "../src/world/field";
import { fragmentFromField } from "../src/world/detach";
import { CELL } from "../src/world/scene";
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

/**
 * Blok betonu 1 × 0,3 × 1 m (ok. 600 kg) spada z 1 m na grunt: energia udaru (z prędkości zbliżania w chwili styku) i ruch w bok po upadku.
 * Bez ciągłego wykrywania styku (CCD) wnikanie przed pierwszym kontaktem rosło z v·dt (1,8 cm przy 240 Hz, 3,7 cm przy 120 Hz), a normalne
 * z gradientu we wnętrzu i wypychanie dawały przy 120 Hz ruch w bok 0,14 m/s, a energia udaru zależała od kroku.
 */
function blockDrop(hz: number, substeps = 1): { energy: number; side: number } {
  const mats = materialMap();
  const f = new DensityField(160, 80, 160, CELL);
  f.fillBox(1, 1, 1, 159, 10, 159, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  sys.materials = mats;
  sys.stepHz = hz;
  sys.substeps = substeps;
  const nx = Math.round(1 / CELL), ny = Math.round(0.3 / CELL), nz = Math.round(1 / CELL);
  const mini = new DensityField(nx + 2, ny + 2, nz + 2, CELL);
  mini.fillBox(1, 1, 1, nx + 1, ny + 1, nz + 1, "concrete");
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x: 3, y: 9.5 * CELL + 1 - CELL * 0.5, z: 3 };
  sys.addPersistent(fr);
  const b = (sys as unknown as { bodies: Array<{ v: THREE.Vector3 }> }).bodies[0]!;
  let side = 0;
  for (let t = 0; t < 1.5; t += 1 / 240) {
    sys.update(1 / 240);
    side = Math.max(side, Math.hypot(b.v.x, b.v.z));
  }
  return { energy: sys.impactLog[0]?.energy ?? 0, side };
}

describe("częstotliwość kroku fizyki (Z8): ten sam wynik przy 120, 240 i 480 Hz", () => {
  it("spadek bloku 600 kg z 1 m (CCD): energia udaru ta sama w ±1%, bez ruchu w bok", () => {
    const a = blockDrop(120), b = blockDrop(240);
    expect(b.energy).toBeGreaterThan(0);
    expect(Math.abs(a.energy - b.energy) / b.energy).toBeLessThan(0.01); // bez CCD 1,8% (7173 wobec 7043 J), z CCD 0%
    expect(a.side).toBeLessThan(0.15);
    expect(b.side).toBeLessThan(0.15);
  });
  it("przegub plastyczny L5: trwałe zgięcie w ±5% niezależnie od kroku", () => {
    const b120 = hingeBend(120), b240 = hingeBend(240), b480 = hingeBend(480);
    expect(Math.abs(b120 - b480) / b480).toBeLessThan(0.05);
    expect(Math.abs(b240 - b480) / b480).toBeLessThan(0.05);
  });
  it("podkroki solvera (120 Hz × 2): spadek bloku jak przy 240 Hz, energia udaru w ±1%, bez ruchu w bok", () => {
    const a = blockDrop(120, 2), b = blockDrop(240);
    expect(Math.abs(a.energy - b.energy) / b.energy).toBeLessThan(0.01);
    expect(a.side).toBeLessThan(0.15);
  });
});

describe("klucze styków warm startu", () => {
  it("styk z terenem (próbki 0..4095) i styk z innym ciałem (próbki 0..511) nigdy nie dzielą klucza", async () => {
    const { terrainContactKey, pairContactKey } = await import("../src/render/fragments");
    const { MAX_SAMPLES_BIG } = await import("../src/world/detach");
    expect(MAX_SAMPLES_BIG).toBeLessThanOrEqual(4096);
    const terrain = new Set<number>();
    for (const id of [0, 1, 2, 7]) for (let i = 0; i < MAX_SAMPLES_BIG; i++) terrain.add(terrainContactKey(id, i));
    for (const id of [0, 1, 2, 7]) for (const o of [0, 1, 2, 3, 7, 300]) for (let i = 0; i < 512; i++) {
      const k = pairContactKey(id, o, i);
      expect(terrain.has(k)).toBe(false);
      expect(Math.floor(k / 2 ** 30)).toBe(id); // klucz w obrębie swojego ciała (zrzut do odtworzenia filtruje po id)
    }
  });
});
