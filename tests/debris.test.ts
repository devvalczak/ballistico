import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { getAmmo } from "../src/core/data";
import { projectileImpulse } from "../src/core/collision";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField, type Fragment } from "../src/world/detach";
import { DensityField, materialIndex, ISO_D } from "../src/world/field";
import { CELL } from "../src/world/scene";

// D1–D3 (docs/DEBRIS-ANALYSIS.md): kawałki nie są wtapiane w pole, limit dotyczy tylko uśpionych, ślizg hamuje tarcie Coulomba (μ = 0,7).
const mats = materialMap();
const MU = 0.7;
const G = 9.81;
const GROUND = 9.5 * CELL;

type BodyView = { v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3; q: THREE.Quaternion; asleep: boolean };
const bodies = (sys: FragmentSystem) => (sys as unknown as { bodies: BodyView[] }).bodies;

function block(w: number, h: number, d: number, material: string, x: number, bottom: number, z: number): Fragment {
  const nx = Math.round(w / CELL), ny = Math.round(h / CELL), nz = Math.round(d / CELL);
  const mini = new DensityField(nx + 2, ny + 2, nz + 2, CELL);
  mini.fillBox(1, 1, 1, nx + 1, ny + 1, nz + 1, material);
  const fr = fragmentFromField(mini, mats);
  fr.origin = { x, y: bottom - CELL * 0.5, z };
  return fr;
}

function floor() {
  const f = new DensityField(200, 60, 120, CELL);
  f.fillBox(1, 1, 1, 199, 10, 119, "concrete");
  let baked = 0;
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => baked++);
  return { f, sys, baked: () => baked };
}

const run = (sys: FragmentSystem, s: number) => { for (let t = 0; t < s; t += 1 / 60) sys.update(1 / 60); };

describe("gruz jako ciała (D1–D3)", () => {
  it("cegła na podłodze po 10 s jest uśpionym ciałem, a nie częścią pola", () => {
    const { f, sys } = floor();
    const solidBefore = f.dens.reduce((a, d) => a + (d >= ISO_D ? 1 : 0), 0);
    sys.add(block(0.25, 0.075, 0.125, "brick", 1, GROUND + 0.05, 1));
    run(sys, 10);
    expect(sys.count).toBe(1);
    expect(bodies(sys)[0]!.asleep).toBe(true);
    expect(f.dens.reduce((a, d) => a + (d >= ISO_D ? 1 : 0), 0)).toBe(solidBefore);
  });

  it("uśpiona cegła trafiona pociskiem 5.56 budzi się i przesuwa o s = v²/(2μg)", () => {
    const { sys } = floor();
    const fr = block(0.25, 0.075, 0.125, "brick", 1, GROUND, 1);
    sys.add(fr);
    run(sys, 3);
    const b = bodies(sys)[0]!;
    expect(b.asleep).toBe(true);
    const ammo = getAmmo("556_fmj");
    // Pocisk zatrzymany w cegle oddaje cały pęd (m·v), kierunek poziomy, przyłożony na wysokości środka masy.
    const ip = projectileImpulse(ammo.massKg, 0.5 * ammo.massKg * ammo.muzzleVelocityMs ** 2, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    const j = Math.hypot(ip.x, ip.y, ip.z);
    const v0 = j / fr.mass;
    const x0 = b.pos.x;
    sys.kick(sys.bodyPoses()[0]!.id, b.pos.clone(), new THREE.Vector3(1, 0, 0), j);
    run(sys, 3);
    const s = b.pos.x - x0;
    const theory = (v0 * v0) / (2 * MU * G);
    expect(theory).toBeGreaterThan(0.05);
    // Tolerancja 35%: tarcie działa na próbkach styku (rozkład nacisku), a cegła może się lekko obrócić.
    expect(Math.abs(s - theory) / theory).toBeLessThan(0.35);
  });

  it("klocek na równi stromszej niż arctan μ zsuwa się do końca, łagodniejszej stoi", () => {
    const slide = (deg: number) => {
      const f = new DensityField(240, 160, 60, CELL);
      const t = Math.tan((deg * Math.PI) / 180);
      const top = 140 * CELL;
      const mi = materialIndex("concrete");
      // Równia: powierzchnia y = top − t·x (gęstość z odległości pionowej, gładki gradient).
      for (let k = 0; k < f.nz; k++)
        for (let j = 0; j < f.ny; j++)
          for (let i = 0; i < f.nx; i++) {
            const h = Math.max(5 * CELL, top - t * i * CELL);
            const d = Math.max(0, Math.min(1, 0.5 + (h - j * CELL) / CELL));
            const n = f.idx(i, j, k);
            f.setD(n, d);
            if (d > 0) f.material[n] = mi;
          }
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      const x = 0.6;
      const fr = block(0.2, 0.1, 0.2, "concrete", x, top - t * (x + 0.1) + 0.06, 0.6);
      sys.add(fr);
      const b = bodies(sys)[0]!;
      // Klocek obrócony zgodnie z równią, żeby leżał płasko.
      b.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.atan(t));
      run(sys, 1); // lądowanie na równi
      const x0 = b.pos.x;
      run(sys, 3);
      return b.pos.x - x0;
    };
    // arctan 0,7 = 35°: przy 45° zsuwa się (przyspieszenie g(sin − μcos) ≈ 2,1 m/s², po 3 s ok. 9 m, czyli do końca równi),
    // przy 25° tarcie statyczne go trzyma.
    expect(slide(45)).toBeGreaterThan(1.5);
    expect(slide(25)).toBeLessThan(0.05);
  });

  it("30 ciał w locie: żadne nie znika i żadne nie zostaje wtopione", () => {
    const { sys, baked } = floor();
    const gone: number[] = [];
    sys.onDissolve = (_a, m) => gone.push(m);
    for (let i = 0; i < 30; i++) sys.add(block(0.15, 0.1, 0.1, "brick", 0.5 + (i % 10) * 0.4, GROUND + 1 + Math.floor(i / 10) * 0.4, 1 + Math.floor(i / 10) * 0.4));
    for (let t = 0; t < 6; t += 1 / 60) {
      sys.update(1 / 60);
      expect(sys.count).toBe(30);
    }
    expect(gone.length).toBe(0);
    expect(baked()).toBe(0);
  });

  it("po przekroczeniu limitu wszystkich ciał w pył idą uśpione kawałki daleko od gracza, a nie te w ruchu", () => {
    const { sys } = floor();
    const gone: Array<{ x: number }> = [];
    sys.onDissolve = (a) => gone.push(a);
    sys.viewer = { x: 0, y: 1, z: 1 };
    for (let i = 0; i < 300; i++) sys.add(block(0.05, 0.05, 0.05, "brick", 0.1 + (i % 30) * 0.15, GROUND, 0.2 + Math.floor(i / 30) * 0.25));
    run(sys, 3);
    expect(sys.activeCount).toBe(0);
    sys.add(block(0.1, 0.1, 0.1, "brick", 2, GROUND + 1.5, 1)); // w locie
    expect(sys.count).toBe(300);
    expect(gone.length).toBe(1);
    expect(gone[0]!.x).toBeGreaterThan(3); // najdalszy od gracza w x = 0
    expect(sys.activeCount).toBe(1);
  });

  it("uśpiony kawałek budzi się i spada, gdy materiał pod nim zniknie", () => {
    const { f, sys } = floor();
    sys.add(block(0.2, 0.1, 0.2, "brick", 1, GROUND, 1));
    run(sys, 3);
    const b = bodies(sys)[0]!;
    expect(b.asleep).toBe(true);
    const y0 = b.pos.y;
    f.carveSphere(1.1, GROUND, 1.1, 0.5);
    run(sys, 1);
    expect(b.pos.y).toBeLessThan(y0 - 0.1);
  });
});

describe("AF21: tarcie pary materiałów w kontaktach ciał", () => {
  // Ten sam klocek z tą samą prędkością początkową: droga ślizgu s = v²/(2μg), μ = √(μ₁·μ₂) z `friction` materiałów.
  const slideOn = (floorMat: string, blockMat: string) => {
    const f = new DensityField(200, 60, 120, CELL);
    f.fillBox(1, 1, 1, 199, 10, 119, floorMat);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    sys.add(block(0.25, 0.075, 0.125, blockMat, 1, GROUND, 1));
    run(sys, 2);
    const b = bodies(sys)[0]!;
    const x0 = b.pos.x, v0 = 2;
    b.v.set(v0, 0, 0);
    b.asleep = false;
    run(sys, 3);
    return { s: b.pos.x - x0, theory: (v0 * v0) / (2 * Math.sqrt(mats.get(floorMat)!.friction! * mats.get(blockMat)!.friction!) * G) };
  };
  it("stal po stali (μ 0,4) ślizga się dalej niż cegła po betonie (μ ≈ 0,62), obie zgodnie z v²/(2μg) ±35%", () => {
    const st = slideOn("steel", "steel"), br = slideOn("concrete", "brick");
    expect(st.s).toBeGreaterThan(br.s * 1.3);
    for (const r of [st, br]) expect(Math.abs(r.s - r.theory) / r.theory).toBeLessThan(0.35);
  });
});
