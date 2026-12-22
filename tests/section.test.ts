import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FragmentSystem } from "../src/render/fragments";
import { materialIdFromIndex } from "../src/world/field";
import { materialMap, sectionStrengthPa, sectionStress } from "../src/core";
import { FIELD_DAMAGE_COMP_LOSS, fieldCompStrengthPa, fieldStrengthPa, sectionCheck, sectionCompStrengthPa, sectionStresses } from "../src/core/section";
import { detachOverloaded } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();

describe("wspólny model przekroju (core/section)", () => {
  it("naprężenie zginania prostokąta to M/(b·h²/6), rozciąganie N/A", () => {
    const b = 0.3, h = 0.025, M = 100;
    expect(sectionStress(b * h, h, { axial: 0, shear: 0, moment: M })).toBeCloseTo((M * 6) / (b * h * h), 3);
    expect(sectionStress(0.01, 0.1, { axial: 5000, shear: 0, moment: 0 })).toBeCloseTo(5e5, 0);
    expect(sectionStress(0, 0.1, { axial: 1, shear: 0, moment: 0 })).toBe(Infinity);
  });

  it("wytrzymałość zależy od materiału i słojów względem normalnej przekroju", () => {
    const wood = mats.get("wood")!;
    const x = { x: 1, y: 0, z: 0 }, y = { x: 0, y: 1, z: 0 };
    expect(sectionStrengthPa(wood, 1, x)).toBeCloseTo(45e6, -3); // normalna wzdłuż słojów
    expect(sectionStrengthPa(wood, 1, y)).toBeCloseTo(2.5e6, -3); // w poprzek
    expect(sectionStrengthPa(wood, 0, y)).toBeCloseTo(45e6, -3); // bez słojów
    expect(sectionStrengthPa(mats.get("concrete")!, 0, x)).toBeCloseTo(3e6, -3);
    expect(sectionStrengthPa(mats.get("soil")!, 0, x)).toBeCloseTo(0.01e6, -3); // brak flexMPa: holdMPa
  });
});

describe("jedna analiza nośności dla wszystkiego, co jest w polu", () => {
  const n = (m: number) => Math.round(m / CELL);
  /** Ściana EU z wyciętym dołem; ocalały pasek muru o szerokości `strip` komórek trzyma górę. */
  function euWithStrip(strip: number) {
    const f = buildRangeLab();
    const x0 = n(0.6 + 5 * 2.5), zA = n(3.5), gy = n(0.25), J = gy + n(1.3);
    for (let k = zA - 2; k < zA + 16; k++) for (let j = gy + 1; j < J; j++) for (let i = x0 + strip; i < x0 + n(2.0); i++) f.density[f.idx(i, j, k)] = 0;
    const b = { i0: x0 - 2, j0: J - 10, k0: zA - 4, i1: x0 + strip + 10, j1: J + 10, k1: zA + 16 };
    return detachOverloaded(f, b, mats).filter((r) => r.kind === "fragment" && r.fragment.mass > 300);
  }

  it("ciężka ściana z pustaka: im węższy pasek, tym większe naprężenie; wąski odpada, szeroki ją trzyma (na zawiasie lub wcale)", () => {
    const ratio = (strip: number) => {
      const r = euWithStrip(strip)[0];
      if (!r || r.kind !== "fragment") return 0;
      return r.neck ? r.neck.ratio : Infinity; // bez zawiasu = odpadła od razu
    };
    const narrow = ratio(8), mid = ratio(20), wide = ratio(30);
    expect(narrow).toBe(Infinity); // pasek 20 cm: odpada
    expect(mid).toBeGreaterThan(wide);
    expect(wide).toBeGreaterThan(0);
    expect(wide).toBeLessThan(1); // trzyma (AF12: spoina wg EC6 f_xk1 = 0,5 MPa, stosunek ok. 0,57; wcześniej spoina 2 MPa dawała < 0,5)
    expect(ratio(60)).toBe(0); // pasek 1,5 m: to już zwykła ściana
  });

  it("wspornik: ta sama belka drewniana ze słojami w poprzek jest wielokrotnie słabsza niż wzdłuż", () => {
    const rat = (grain: 1 | 3) => {
      const f = new DensityField(160, 80, 80, CELL);
      f.fillBox(1, 1, 1, 159, 10, 79, "soil");
      f.fillBox(20, 10, 30, 40, 70, 50, "concrete"); // masyw
      f.fillBox(30, 40, 36, 120, 44, 44, "wood", grain); // wspornik 2,25 m (25 cm wbite w masyw, bez wbicia styk drewno–beton to tylko łączniki: 10 kPa) × 10 cm × 20 cm
      const res = detachOverloaded(f, { i0: 30, j0: 30, k0: 30, i1: 60, j1: 55, k1: 50 }, mats).filter((r) => r.kind === "fragment");
      const r = res[0];
      return r && r.kind === "fragment" && r.neck ? r.neck.ratio : r && r.kind === "fragment" ? Infinity : 0;
    };
    const along = rat(1), across = rat(3);
    expect(along).toBeLessThan(0.1); // 45 MPa wzdłuż włókien: naprężenie kilka % wytrzymałości (przekrój przy betonie jest złożony: E-ważona wytrzymałość)
    expect(across).toBeGreaterThan(along * 4);
    expect(across).toBeGreaterThan(0.2); // 2,5 MPa w poprzek: ten sam wspornik jest już wyraźnie obciążony
    expect(across).toBeLessThan(1); // ale się trzyma (wisi na zawiasie)
  });
});

describe("cienkie pionowe deski (stoisko DESKI PIONOWE)", () => {
  const n = (m: number) => Math.round(m / CELL);
  it("trafiona deska staje się ruchomym wspornikiem na korzeniu (obie odmiany słoi), a nie sztywną częścią świata", () => {
    for (const [off, name] of [[0.45, "pionowe"], [1.3, "poziome"]] as const) {
      const f = buildRangeLab();
      const x0 = n(0.6 + 9 * 2.5) + n(off), iy = n(0.25), iz = n(3.5) + 20;
      const hy = iy + n(0.8);
      for (let k = iz; k < iz + 1; k++) for (let j = hy - 1; j <= hy + 1; j++) for (let i = x0 + 3; i < x0 + 5; i++) f.density[f.idx(i, j, k)] = 0; // otwór po pocisku
      const res = detachOverloaded(f, { i0: x0 - 10, j0: hy - 10, k0: iz - 10, i1: x0 + 20, j1: hy + 10, k1: iz + 12 }, mats).filter((r) => r.kind === "fragment" && r.fragment.mass > 3);
      expect(res.length, name).toBe(1);
      const r = res[0]!;
      if (r.kind !== "fragment") throw new Error("kawałek");
      expect(r.neck, name).toBeTruthy();
      expect(r.neck!.normal.y, name).toBeLessThan(-0.9); // zakotwiczony od dołu
      expect(r.neck!.center.y, name).toBeLessThan(0.55); // korzeń tuż nad ziemią (ziemia kończy się na 0,25 m)
    }
  });

  it("po trafieniu deska buja się widocznie, a naprężenie u korzenia jest wielokrotnie większe ze słojami w poprzek niż wzdłuż", () => {
    const run = (off: number) => {
      const f = buildRangeLab();
      const x0 = n(0.6 + 9 * 2.5) + n(off), iy = n(0.25), iz = n(3.5) + 20, hy = iy + n(0.8);
      for (let j = hy - 1; j <= hy + 1; j++) for (let i = x0 + 3; i < x0 + 5; i++) f.density[f.idx(i, j, iz)] = 0;
      const r = detachOverloaded(f, { i0: x0 - 10, j0: hy - 10, k0: iz - 10, i1: x0 + 20, j1: hy + 10, k1: iz + 12 }, mats).filter((q) => q.kind === "fragment" && q.fragment.mass > 3)[0]!;
      if (r.kind !== "fragment" || !r.neck) throw new Error("oczekiwano deski na zawiasie");
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      const m = mats.get(materialIdFromIndex(r.neck.materialIdx))!, j = m.joint!;
      sys.addHinged(r.fragment, { neck: r.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: fieldStrengthPa(m, r.neck.grain, r.neck.normal, r.neck.damage), yieldPa: 1e6, maxBend: 1, held: () => true });
      for (let t = 0; t < 1; t += 1 / 60) sys.update(1 / 60);
      const p0 = sys.poses()[0]!;
      sys.kick(1, new THREE.Vector3(p0.pos.x, p0.pos.y + 0.3, p0.pos.z - 0.03), new THREE.Vector3(0, 0, 1), 7.8); // pocisk karabinowy
      let sway = 0, ratio = 0, released = false;
      const z0 = p0.pos.z;
      for (let t = 0; t < 3; t += 1 / 120) {
        sys.update(1 / 120);
        sway = Math.max(sway, Math.abs(sys.poses()[0]!.pos.z - z0));
        const ji = sys.jointInfo(1);
        if (!ji) released = true;
        ratio = Math.max(ratio, ji?.ratio ?? 0);
      }
      return { sway, ratio: released ? Math.max(ratio, 1) : ratio }; // zerwany zawias ma ratio ≥ 1 (próbkowanie mogło ominąć pik)
    };
    const along = run(0.45), across = run(1.3);
    expect(along.sway).toBeGreaterThan(0.05); // > 5 cm środka masy: widoczne bujanie
    expect(across.sway).toBeGreaterThan(0.05);
    expect(across.ratio / along.ratio).toBeGreaterThan(3); // 45 MPa wzdłuż włókien, 2,5 w poprzek (po uderzeniu w poprzek pęka)
  });
});

describe("stabilność oparcia: ściskanie, mimośród (przewracanie), poślizg", () => {
  const m = materialMap();
  const concrete = m.get("concrete")!;

  it("zgniatanie: słup betonowy zawodzi, gdy N/A przekroczy wytrzymałość betonu na ściskanie (bez uszkodzeń pola: pełne 30 MPa, AF2)", () => {
    const A = 0.01; // 10 × 10 cm
    const fc = fieldCompStrengthPa(concrete, 0, { x: 0, y: 1, z: 0 });
    expect(fc).toBeCloseTo(30e6, -3);
    expect(fieldCompStrengthPa(concrete, 0, { x: 0, y: 1, z: 0 }, 0.5)).toBeCloseTo(30e6 * (1 - FIELD_DAMAGE_COMP_LOSS * 0.5), -3); // pęknięcia z pola
    for (const k of [0.5, 0.99, 1.01, 2]) {
      const chk = sectionCheck(concrete, 0, { x: 0, y: -1, z: 0 }, A, 0.1, { axial: -k * fc * A, shear: 0, moment: 0 });
      expect(chk.ratio).toBeCloseTo(k, 6);
      expect(chk.mode).toBe("crush");
    }
    // To samo ściskanie nie rozciąga niczego: czyste ściskanie nie daje rozciągania (poprzednio model je ignorował).
    expect(sectionStresses(A, 0.1, { axial: -1e5, shear: 0, moment: 0 }).tension).toBe(0);
  });

  it("mimośród: przekrój prostokątny ściskany z mimośrodem e nie jest rozciągany do e = h/6 (rdzeń przekroju), potem σ_t = N/A·(6e/h − 1)", () => {
    const b = 0.3, h = 0.2, A = b * h, N = 50_000;
    const tension = (e: number) => sectionStresses(A, h, { axial: -N, shear: 0, moment: N * e }).tension;
    expect(tension(h / 12)).toBe(0);
    expect(tension(h / 6)).toBeCloseTo(0, 6);
    expect(tension(h / 3)).toBeCloseTo((N / A) * (6 * (h / 3) / h - 1), 3); // = N/A
    expect(tension(h / 2)).toBeCloseTo((N / A) * 2, 3); // ciężar nad krawędzią: σ_t = 2N/A
    // Skrajne ściskane włókno: N/A·(1 + 6e/h).
    expect(sectionStresses(A, h, { axial: -N, shear: 0, moment: N * (h / 6) }).compression).toBeCloseTo((N / A) * 2, 3);
  });

  it("poślizg: kawałek na przekroju nachylonym o θ zsuwa się dopiero, gdy tg θ > μ (ścinanie netto = (W/A)(sin θ − μ cos θ))", () => {
    const A = 0.02, W = 20_000, mu = 0.6; // tg 30° = 0,577 < 0,6 < tg 40° = 0,839
    const shear = (deg: number) => {
      const t = (deg * Math.PI) / 180;
      return sectionStresses(A, 0.1, { axial: -W * Math.cos(t), shear: W * Math.sin(t), moment: 0 }, mu).shear;
    };
    expect(shear(30)).toBe(0);
    expect(shear(40)).toBeCloseTo((W / A) * (Math.sin((40 * Math.PI) / 180) - mu * Math.cos((40 * Math.PI) / 180)), 3);
    expect(shear(60)).toBeGreaterThan(shear(40));
    // Bez docisku (kawałek wisi) tarcie nie pomaga: ścinanie pełne.
    expect(sectionStresses(A, 0.1, { axial: W * 0.5, shear: W, moment: 0 }, mu).shear).toBeCloseTo(W / A, 3);
  });

  it("wytrzymałość na ściskanie drewna zależy od słojów: w poprzek włókien ok. 7 razy mniej", () => {
    const wood = m.get("wood")!;
    const along = sectionCompStrengthPa(wood, 2, { x: 0, y: 1, z: 0 }); // słoje w osi y, normalna wzdłuż włókien
    const across = sectionCompStrengthPa(wood, 1, { x: 0, y: 1, z: 0 }); // słoje w osi x, normalna w poprzek
    expect(along / across).toBeCloseTo(35 / 5, 6);
  });
});

describe("pulsacja zawiasu (wspornik, pierwszy mod): wzór Rayleigha", () => {
  it("jednorodny pręt: ω zgodne z dokładnym 3,516·√(E·I/(m·L³)) w 2%; bez poprawki wyszłoby ok. 15% mniej", async () => {
    const { hingeOmega, RAYLEIGH_INERTIA } = await import("../src/core/section");
    const E = 10e9, b = 0.1, h = 0.025, L = 2, rho = 600;
    const I = (b * h ** 3) / 12, m = rho * b * h * L;
    const exact = 3.516 * Math.sqrt((E * I) / (m * L ** 3));
    const w = hingeOmega(E, I, L, (m * L * L) / 3);
    expect(Math.abs(w / exact - 1)).toBeLessThan(0.02);
    const naive = Math.sqrt((3 * E * I) / (L * ((m * L * L) / 3)));
    expect(naive / exact).toBeLessThan(0.87);
    expect(RAYLEIGH_INERTIA).toBeCloseTo(0.7071, 3);
  });
});
