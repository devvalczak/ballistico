import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField, type Fragment } from "../src/world/detach";
import { DensityField, ISO_D } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
/** Teren: gleba, powierzchnia pół komórki nad ostatnim pełnym punktem (j = 9). */
const GROUND = 9.5 * CELL;

function world() {
  const f = new DensityField(160, 80, 160, CELL);
  f.fillBox(1, 1, 1, 159, 10, 159, "soil");
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
  return { f, sys };
}

/** Blok o wymiarach (m) z jednego materiału; `bottom` = wysokość spodu nad poziomem 0 świata, (x, z) = róg w świecie. */
function block(w: number, h: number, d: number, material: string, x: number, bottom: number, z: number): Fragment {
  const nx = Math.round(w / CELL), ny = Math.round(h / CELL), nz = Math.round(d / CELL);
  const mini = new DensityField(nx + 2, ny + 2, nz + 2, CELL);
  mini.fillBox(1, 1, 1, nx + 1, ny + 1, nz + 1, material);
  const fr = fragmentFromField(mini, mats);
  // Dolna powierzchnia bryły leży 0,5·CELL nad pierwszym punktem pola, a pole zaczyna się w `origin` + 1 komórka.
  fr.origin = { x, y: bottom - CELL * 0.5, z };
  return fr;
}

function run(sys: FragmentSystem, seconds: number, each?: (t: number) => void) {
  for (let t = 0; t < seconds; t += 1 / 240) {
    sys.update(1 / 240);
    each?.(t);
  }
}

const bodyOf = (sys: FragmentSystem, i: number) => (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3 }> }).bodies[i]!;

describe("ciężkie bloki: ciało sztywne zachowuje się jak jego masa", () => {
  it("blok betonu 600 kg spada z 1 m: odbicie wynika ze współczynnika restytucji, nie ucieka w bok i szybko się uspokaja", () => {
    const { sys } = world();
    const fr = block(1, 0.3, 1, "concrete", 3, GROUND + 1, 3);
    expect(fr.mass).toBeGreaterThan(500);
    sys.addPersistent(fr);
    const b = bodyOf(sys, 0);
    let impact = 0, rebound = 0, hMax = 0;
    run(sys, 1.5, () => {
      if (b.v.y < impact) impact = b.v.y;
      if (impact < -3 && b.v.y > rebound) rebound = b.v.y;
      hMax = Math.max(hMax, Math.hypot(b.v.x, b.v.z));
    });
    expect(-impact).toBeGreaterThan(4); // √(2·g·1 m) ≈ 4,4 m/s
    expect(rebound).toBeLessThan(0.25 * -impact); // twardy, ciężki blok nie podskakuje
    expect(hMax).toBeLessThan(0.15); // płaski upadek nie daje ruchu poziomego
    expect(Math.hypot(b.v.x, b.v.y, b.v.z)).toBeLessThan(0.02); // po 1,5 s leży
    const bottom = b.pos.y - fr.comLocal.y; // spód bryły (z półkomórkowym przesunięciem pola)
    expect(Math.abs(bottom - GROUND)).toBeLessThan(0.03); // leży na terenie, nie wnika
  });

  it("blok spadający na leżący blok nie przenika przez niego i go nie wbija w ziemię", () => {
    const { sys } = world();
    const lower = block(1, 0.3, 1, "concrete", 3, GROUND, 3);
    const upper = block(0.6, 0.3, 0.6, "concrete", 3.2, GROUND + 1.2, 3.2);
    sys.addPersistent(lower);
    sys.addPersistent(upper);
    const lo = bodyOf(sys, 0), up = bodyOf(sys, 1);
    run(sys, 3);
    const loTop = lo.pos.y - lower.comLocal.y + 0.3;
    const upBottom = up.pos.y - upper.comLocal.y;
    expect(upBottom).toBeGreaterThan(loTop - 0.03); // górny leży na dolnym
    expect(upBottom).toBeLessThan(loTop + 0.05); // i nie wisi w powietrzu
    expect(lo.pos.y - lower.comLocal.y).toBeGreaterThan(GROUND - 0.03); // dolny nie zapadł się w grunt
    expect(Math.hypot(up.v.x, up.v.y, up.v.z)).toBeLessThan(0.05);
  });

  it("ciężki blok miażdży lekki nacisk: pęd rozkłada się wg mas (stalowa kostka vs deska)", () => {
    const { sys } = world();
    // Lekki, leżący pustak (drewno) i ciężki stalowy blok, który na niego spada: lekki ustępuje bardziej niż ciężki.
    const light = block(0.5, 0.2, 0.5, "wood", 3, GROUND, 3);
    const heavy = block(0.3, 0.3, 0.3, "steel", 3.1, GROUND + 0.8, 3.1);
    sys.addPersistent(light);
    sys.addPersistent(heavy);
    expect(heavy.mass).toBeGreaterThan(light.mass);
    const hv = bodyOf(sys, 1);
    let minGap = Infinity;
    run(sys, 2, () => {
      const lightTop = bodyOf(sys, 0).pos.y - light.comLocal.y + 0.2;
      minGap = Math.min(minGap, hv.pos.y - heavy.comLocal.y - lightTop);
    });
    expect(minGap).toBeGreaterThan(-0.08); // w trakcie uderzenia wnikanie ograniczone do kilku cm
    expect(Math.hypot(hv.v.x, hv.v.y, hv.v.z)).toBeLessThan(0.05);
  });

  it("zrzut nie zależy od tego, czy próbki wybrano z rogów: duży blok ma próbki w każdym narożniku", () => {
    const fr = block(1, 0.3, 1, "concrete", 3, GROUND + 1, 3);
    const s = fr.samples;
    const corners = new Set<string>();
    for (let i = 0; i < s.length; i += 3) {
      const sx = Math.sign(s[i]!) || 1, sy = Math.sign(s[i + 1]!) || 1, sz = Math.sign(s[i + 2]!) || 1;
      if (Math.abs(s[i]!) > 0.45 && Math.abs(s[i + 1]!) > 0.1 && Math.abs(s[i + 2]!) > 0.45) corners.add(`${sx}${sy}${sz}`);
    }
    expect(corners.size).toBe(8);
  });
});

describe("duże ciało na cienkiej ścianie (LOG-T1: dach przenikający przez ścianę)", () => {
  // Teren sprawdzamy tylko w próbkach ciała. Płyta 5 × 4 m miała 512 próbek (odstęp ok. 29 cm), więc ściana 12,5 cm mieściła się między nimi
  // i przechodziła przez całe 20 cm płyty (ok. 57 l ściany wewnątrz płyty). Teraz liczba próbek z pola powierzchni (odstęp ≤ 10 cm).
  it("płyta 5 × 4 m spada płasko na ścianę 12,5 cm: żadna komórka ściany nie zostaje wewnątrz płyty", () => {
    const nx = Math.round(10 / CELL), nz = Math.round(9 / CELL);
    const f = new DensityField(nx, 120, nz, CELL);
    f.fillBox(1, 1, 1, nx - 1, 10, nz - 1, "soil");
    const wx = Math.round(5 / CELL), tw = 5;
    f.fillBox(wx, 10, 10, wx + tw, 70, nz - 10, "brick");
    const top = 70.5 * CELL;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const sx = Math.round(5 / CELL), sy = Math.round(0.2 / CELL), sz = Math.round(4 / CELL);
    const mini = new DensityField(sx + 2, sy + 2, sz + 2, CELL);
    mini.fillBox(1, 1, 1, sx + 1, sy + 1, sz + 1, "wood");
    const fr = fragmentFromField(mini, mats);
    expect(fr.samples.length / 3).toBeGreaterThan(2000);
    fr.origin = { x: (wx + tw / 2) * CELL - 2.5 + 0.07, y: top + 0.5 - CELL * 0.5, z: 4.5 - 2 };
    sys.addPersistent(fr);
    const b = bodyOf(sys, 0) as unknown as { pos: THREE.Vector3; q: THREE.Quaternion };
    run(sys, 3);
    const inv = b.q.clone().invert(), v = new THREE.Vector3();
    let inside = 0;
    for (let k = 10; k < nz - 10; k++) for (let j = 10; j <= 70; j++) for (let i = wx; i <= wx + tw; i++) {
      if (f.dens[f.idx(i, j, k)]! < ISO_D) continue;
      v.set(i * CELL, j * CELL, k * CELL).sub(b.pos).applyQuaternion(inv);
      if (fr.field.sample(v.x + fr.comLocal.x, v.y + fr.comLocal.y, v.z + fr.comLocal.z) >= 0.5) inside++;
    }
    expect(inside).toBe(0);
  });
});
