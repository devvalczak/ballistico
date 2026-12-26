import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { fieldStrengthPa } from "../src/core/section";
import { FragmentSystem } from "../src/render/fragments";
import { detachReport } from "../src/render/replay";
import { bakeFragment, detachFloating, detachOverloaded, detachOverloadedGen, findFloating, grainFactor, OVERLOAD_MAX_RESCANS, setDetachProbe, type StaleCheck } from "../src/world/detach";
import { analyzeDetach } from "../src/world/detachreport";
import { materialIdFromIndex, D_ONE, ISO_D } from "../src/world/field";
import { DensityField, ISO, type Bounds } from "../src/world/field";
import { CELL, buildRangeLab } from "../src/world/scene";

const mats = materialMap();
const all = (f: DensityField): Bounds => ({ i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 });
const mass = (f: DensityField) => (f.dens.reduce((s, v) => s + v, 0) / D_ONE);

/** Grunt + słup 6×6 komórek, 40 komórek wysokości (z belką na wierzchu). */
const OX = 40; // przesunięcie gry względem początku świata (komórki), żeby przewrócony kawałek miał gdzie upaść
const OZ = 20;
function gate() {
  const f = new DensityField(120, 70, 80, CELL);
  f.fillBox(1, 1, 1, 119, 10, 79, "soil");
  f.fillBox(OX + 15, 10, OZ + 15, OX + 21, 50, OZ + 21, "concrete");
  f.fillBox(OX + 5, 50, OZ + 15, OX + 31, 54, OZ + 21, "wood");
  return f;
}
/** Przecina słup poziomą szczeliną na wysokości y (komórki), z marginesem na rampę. */
function cut(f: DensityField, jFrom: number, jTo: number) {
  for (let k = OZ + 12; k < OZ + 25; k++) for (let j = jFrom; j < jTo; j++) for (let i = OX + 12; i < OX + 25; i++) f.dens[f.idx(i, j, k)] = 0;
  return { i0: OX + 12, j0: jFrom, k0: OZ + 12, i1: OX + 24, j1: jTo, k1: OZ + 24 };
}

describe("łączność i odrywanie", () => {
  it("nietknięty świat „range lab” nie zawiera niczego, co wisi w powietrzu", () => {
    const f = buildRangeLab();
    expect(findFloating(f, all(f))).toHaveLength(0);
  });

  it("nieuszkodzony słup z belką jest podparty", () => {
    const f = gate();
    expect(findFloating(f, all(f))).toHaveLength(0);
  });

  it("po przecięciu słupa górna część (słup + belka) jest wykrywana jako oderwana, dolna nie", () => {
    const f = gate();
    const b = cut(f, 25, 28);
    const floating = findFloating(f, b);
    expect(floating).toHaveLength(1);
    const expected = 6 * 6 * (50 - 28) + 26 * 6 * 4; // górna część słupa + belka
    expect(floating[0]!.length).toBe(expected);
    // dolna część słupa nadal stoi
    expect(f.get(OX + 18, 20, OZ + 18)).toBeGreaterThanOrEqual(ISO);
  });

  it("detach wycina kawałek ze świata i opisuje go: masa, środek masy powyżej cięcia, powierzchnia do kolizji", () => {
    const f = gate();
    const b = cut(f, 25, 28);
    const before = mass(f);
    const res = detachFloating(f, b, mats);
    expect(res).toHaveLength(1);
    const r = res[0]!;
    expect(r.kind).toBe("fragment");
    if (r.kind !== "fragment") return;
    const fr = r.fragment;
    expect(fr.points).toBeGreaterThan(1000);
    expect(fr.origin.y + fr.comLocal.y).toBeGreaterThan(28 * CELL); // środek masy nad cięciem
    expect(fr.mass).toBeGreaterThan(30); // kilkadziesiąt kg betonu i drewna
    expect(fr.samples.length / 3).toBeGreaterThan(20);
    expect(fr.samples.length / 3).toBeLessThanOrEqual(512); // limit próbek (MAX_SAMPLES, 2026-12-22: 128 → 512)
    // masa przeniosła się z świata do kawałka (z dokładnością do rampy)
    expect(mass(f)).toBeLessThan(before - fr.points * 0.95);
    // po wycięciu nic więcej nie wisi
    expect(findFloating(f, all(f))).toHaveLength(0);
  });

  it("drobny odprysk rozsypuje się w pył zamiast stawać się ciałem", () => {
    const f = gate();
    // narożnik betonu odcięty 2 komórkami wokół punktu (3 punkty)
    f.dens[f.idx(OX + 15, 49, OZ + 15)] = D_ONE; // nic nie zmienia – kawałek połączony
    // izolowana wysepka 3 punktów w powietrzu
    f.fillBox(30, 60, 30, 33, 61, 31, "concrete"); // węzły z materiałem (puste węzły bez materiału są pomijane przy wycinaniu)
    const res = detachFloating(f, { i0: 28, j0: 58, k0: 28, i1: 34, j1: 62, k1: 32 }, mats);
    expect(res).toHaveLength(1);
    expect(res[0]!.kind).toBe("dust");
    expect(f.get(31, 60, 30)).toBe(0);
  });

  it("duże podparte bryły nie są przeszukiwane w nieskończoność (szybko znajdują fundament)", () => {
    const f = buildRangeLab();
    const t = performance.now();
    findFloating(f, { i0: 40, j0: 20, k0: 140, i1: 80, j1: 110, k1: 150 });
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe("bryła sztywna oderwanego kawałka", () => {
  function setup() {
    const f = gate();
    const b = cut(f, 25, 28);
    const res = detachFloating(f, b, mats)[0]!;
    if (res.kind !== "fragment") throw new Error("oczekiwano kawałka");
    const scene = new THREE.Scene();
    const baked: Bounds[] = [];
    const sys = new FragmentSystem(scene, new THREE.MeshBasicMaterial(), () => f, (bb) => baked.push(bb));
    return { f, fr: res.fragment, scene, sys, baked };
  }

  it("kawałek spada pod wpływem grawitacji", () => {
    const { fr, sys } = setup();
    expect(sys.add(fr)).toBe(true);
    const y0 = sys.poses()[0]!.pos.y;
    for (let i = 0; i < 6; i++) sys.update(1 / 60);
    expect(sys.poses()[0]!.pos.y).toBeLessThan(y0);
  });

  it("opada na podłoże, uspokaja się i zasypia jako ciało (D1: bez wtapiania; pole świata bez zmian, kawałek nie wisi)", () => {
    const { f, fr, sys, baked } = setup();
    const before = mass(f);
    sys.add(fr);
    const y0 = sys.debugInfo()[0]!.min.y;
    for (let t = 0; t < 14; t += 1 / 60) sys.update(1 / 60);
    expect(sys.count).toBe(1);
    expect(baked).toHaveLength(0);
    expect(mass(f)).toBe(before); // materiał kawałka nie wraca do pola
    const info = sys.debugInfo()[0]!;
    expect(info.asleep).toBe(true);
    // spadł (niżej niż przed upadkiem) i leży na podporze (uśpiony = ma kontakty), nie pod gruntem
    expect(info.min.y).toBeLessThan(y0 - 0.1);
    expect(info.min.y).toBeGreaterThan(10 * CELL - 0.05);
  });

  it("kawałek nie przenika przez grunt (środek masy zostaje nad powierzchnią)", () => {
    const { fr, sys } = setup();
    sys.add(fr);
    let minY = Infinity;
    for (let t = 0; t < 4; t += 1 / 120) {
      sys.update(1 / 120);
      for (const p of sys.poses()) minY = Math.min(minY, p.pos.y);
    }
    expect(minY).toBeGreaterThan(10 * CELL - 0.05); // grunt kończy się na 10 komórkach (0,25 m)
  });

  it("bakeFragment bez obrotu odtwarza kształt kawałka w tym samym miejscu", () => {
    const f = gate();
    const b = cut(f, 25, 28);
    const original = Float32Array.from(f.dens, (v) => v / D_ONE);
    const res = detachFloating(f, b, mats)[0]!;
    if (res.kind !== "fragment") throw new Error("oczekiwano kawałka");
    const fr = res.fragment;
    const com = { x: fr.origin.x + fr.comLocal.x, y: fr.origin.y + fr.comLocal.y, z: fr.origin.z + fr.comLocal.z };
    const id = new THREE.Matrix4().identity().elements;
    expect(bakeFragment(f, fr, com, id)).not.toBeNull();
    let diff = 0;
    for (let n = 0; n < original.length; n++) diff += Math.abs(f.dAt(n) - original[n]!);
    expect(diff / fr.points).toBeLessThan(0.05); // praktycznie ten sam kształt
  });

  describe("przeciążenie wąskiego mostka", () => {
    // Ściana z blokiem 20 cm przytwierdzonym szyjką n×n komórek (długość 3 komórki).
    function neckScene(mat: string, n: number): DensityField {
      const f = new DensityField(100, 80, 80, CELL);
      f.fillBox(1, 1, 1, 99, 10, 79, "soil");
      f.fillBox(40, 10, 30, 60, 50, 42, mat);
      f.fillBox(60, 30, 34, 63, 30 + n, 34 + n, mat);
      f.fillBox(63, 28, 32, 71, 36, 40, mat);
      return f;
    }
    const around: Bounds = { i0: 55, j0: 20, k0: 28, i1: 75, j1: 45, k1: 45 };

    it("blok na cienkiej szyjce odpada pod własnym ciężarem, na grubej zostaje", () => {
      for (const mat of ["concrete", "brick"]) {
        const thin = detachOverloaded(neckScene(mat, 2), around, mats).filter((r) => r.kind === "fragment");
        expect(thin.length).toBe(1);
        // Gruba szyjka: kawałek nie odpada, ale wisi na zawiasie (ruchomy, z przekrojem).
        const thick = detachOverloaded(neckScene(mat, 4), around, mats);
        for (const r of thick) expect(r.kind === "fragment" && r.neck).toBeTruthy();
      }
    });

    it("lite ściany i ich okolice nie odpadają (brak fałszywych alarmów)", () => {
      const f = neckScene("concrete", 6);
      expect(detachOverloaded(f, { i0: 38, j0: 8, k0: 28, i1: 62, j1: 52, k1: 44 }, mats).length).toBe(0);
    });
  });

  describe("kawałki na zawiasie", () => {
    const solidAround = (f: DensityField, p: { x: number; y: number; z: number }) => {
      let n = 0;
      for (let k = -3; k <= 3; k++) for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (f.sample(p.x + i * CELL, p.y + j * CELL, p.z + k * CELL) >= ISO) n++;
      return n;
    };
    // Drewniany kawałek 40 cm (beton 20 cm): bez założonej strefy zniszczenia (AF2) szyjka 2,5 cm pod kostką 20 cm ma tylko 3% nośności,
    // poniżej progu zawiasu (`MIN_HINGE_RATIO`), więc kawałek jest dłuższy (13%).
    function hinged(mat: string, grain: 0 | 1 | 2 | 3, n = mat === "wood" ? 1 : 3, x1 = mat === "wood" ? 79 : 71) {
      const f = new DensityField(100, 80, 80, CELL);
      f.fillBox(1, 1, 1, 99, 10, 79, "soil");
      f.fillBox(40, 10, 30, 60, 50, 42, mat, grain);
      f.fillBox(60, 30, 34, 63, 30 + n, 34 + n, mat, grain);
      f.fillBox(63, 28, 32, x1, 36, 40, mat, grain);
      const res = detachOverloaded(f, { i0: 55, j0: 20, k0: 28, i1: 75, j1: 45, k1: 45 }, mats).filter((r) => r.kind === "fragment");
      expect(res.length).toBe(1);
      const r = res[0]!;
      if (r.kind !== "fragment" || !r.neck) throw new Error("oczekiwano kawałka na zawiasie");
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      const m = mats.get(materialIdFromIndex(r.neck.materialIdx))!;
      const j = m.joint!;
      let broke = 0;
      sys.onJointBreak = () => broke++;
      sys.addHinged(r.fragment, { neck: r.neck, mode: j.mode, omega: j.omega, damping: j.damping, youngPa: j.youngGPa! * 1e9, holdPa: fieldStrengthPa(m, r.neck.grain, r.neck.normal, r.neck.damage), yieldPa: 1e6, maxBend: 1, held: () => solidAround(f, r.neck!.center) >= 3 });
      return { sys, f, broke: () => broke, neck: r.neck };
    }
    /** Impuls uderzenia (kg·m/s): kawałek ma szyjkę 2,5–7,5 cm, więc to już mocne uderzenie (M = k·θ, E = ½kθ²). */
    const KICK = 3;
    const settle = (sys: FragmentSystem, t = 2) => {
      for (let x = 0; x < t; x += 1 / 60) sys.update(1 / 60);
    };

    it("zawias oddalony od ciała (po podziale) jest zwalniany, a mocne kopnięcie nie wyrzuca ciała z fizycznego zakresu", () => {
      const { sys } = hinged("wood", 1);
      const b = (sys as unknown as { bodies: Array<{ joint: { rl: THREE.Vector3 } | null; v: THREE.Vector3; w: THREE.Vector3; radius: number }> }).bodies[0]!;
      b.joint!.rl.set(b.radius + 0.6, 0, 0); // punkt zawieszenia daleko od kawałka
      b.v.set(34, 0, 0); // kopnięcie od fali
      let worstW = 0, worstV = 0;
      for (let i = 0; i < 120; i++) { sys.update(1 / 60); worstW = Math.max(worstW, b.w.length()); worstV = Math.max(worstV, b.v.length()); }
      expect(b.joint).toBeNull();
      expect(worstW).toBeLessThan(800);
      expect(worstV).toBeLessThan(100);
    });

    it("kawałek na wąskim przekroju wisi ruchomo: uginają go ciężar i uderzenia, ale się nie wtapia", () => {
      const { sys, broke } = hinged("wood", 1);
      const y0 = sys.poses()[0]!.pos.y;
      settle(sys, 4);
      expect(sys.count).toBe(1);
      expect(broke()).toBe(0);
      const p = sys.poses()[0]!;
      expect(Math.abs(y0 - p.pos.y)).toBeLessThan(0.05); // sprężyna startuje napięta (równowaga), więc nie osiada dodatkowo; trzyma się
      sys.kick(1, new THREE.Vector3(p.pos.x + 0.1, p.pos.y, p.pos.z), new THREE.Vector3(0, 0, 1), KICK);
      let zMax = 0;
      const z0 = sys.poses()[0]!.pos.z;
      for (let x = 0; x < 2; x += 1 / 60) {
        sys.update(1 / 60);
        zMax = Math.max(zMax, sys.poses()[0]!.pos.z - z0);
      }
      expect(zMax).toBeGreaterThan(0.002); // bujanie po uderzeniu
      expect(sys.count).toBe(1);
    });

    it("beton (kruchy) pęka od silnego uderzenia, a drewno wzdłuż włókien wytrzymuje uderzenie, które jest dla jego szyjki mocne (M = k·θ, E = ½kθ²)", () => {
      const c = hinged("concrete", 0);
      const w = hinged("wood", 1);
      settle(c.sys, 1);
      settle(w.sys, 1);
      for (const [h, kick] of [[c, 18], [w, KICK]] as const) {
        const p = h.sys.poses()[0]!;
        h.sys.kick(1, new THREE.Vector3(p.pos.x + 0.1, p.pos.y, p.pos.z), new THREE.Vector3(0, 0, 1), kick);
        settle(h.sys, 1);
      }
      expect(c.broke()).toBe(1);
      expect(w.broke()).toBe(0);
    });

    it("słoje: poprzek włókien jest znacznie słabszy (współczynnik): szyjka w poprzek włókien pęka sama pod ciężarem, wzdłuż włókien trzyma także po uderzeniu", () => {
      expect(grainFactor(1, { x: 1, y: 0, z: 0 }, 0.2)).toBeCloseTo(1, 6); // normalna wzdłuż włókien
      expect(grainFactor(1, { x: 0, y: 1, z: 0 }, 0.2)).toBeCloseTo(0.2, 6); // w poprzek
      expect(grainFactor(0, { x: 0, y: 1, z: 0 }, 0.2)).toBe(1); // bez słojów
      const along = hinged("wood", 1);
      // Ten sam kawałek w poprzek włókien (2,5 MPa wobec 45 MPa, ×18): stosunek > 1, więc odpada od razu jako swobodny (bez zawiasu).
      const f = new DensityField(100, 80, 80, CELL);
      f.fillBox(1, 1, 1, 99, 10, 79, "soil");
      f.fillBox(40, 10, 30, 60, 50, 42, "wood", 3);
      f.fillBox(60, 30, 34, 63, 31, 35, "wood", 3);
      f.fillBox(63, 28, 32, 79, 36, 40, "wood", 3);
      const across = detachOverloaded(f, { i0: 55, j0: 20, k0: 28, i1: 75, j1: 45, k1: 45 }, mats).filter((r) => r.kind === "fragment");
      expect(across.length).toBe(1);
      expect(across[0]!.kind === "fragment" && !across[0]!.neck).toBe(true);
      expect(18 * along.neck.ratio).toBeGreaterThan(1); // statyka: ten sam przekrój w poprzek włókien jest przeciążony
      settle(along.sys, 1);
      const p = along.sys.poses()[0]!;
      along.sys.kick(1, new THREE.Vector3(p.pos.x + 0.1, p.pos.y, p.pos.z), new THREE.Vector3(0, 0, 1), KICK);
      settle(along.sys, 1);
      expect(along.broke()).toBe(0);
    });

    it("zniszczenie przekroju zwalnia kawałek: spada jak zwykły", () => {
      const { sys, f, broke, neck } = hinged("brick", 0);
      settle(sys, 1);
      // Wycięcie przekroju (jak po trafieniu w szyjkę).
      const ci = Math.round(neck.center.x / CELL), cj = Math.round(neck.center.y / CELL), ck = Math.round(neck.center.z / CELL);
      for (let k = -4; k <= 4; k++) for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) if (ci + i < 63) f.dens[f.idx(ci + i, cj + j, ck + k)] = 0;
      const y0 = sys.poses()[0]!.pos.y;
      settle(sys, 0.8);
      expect(broke()).toBe(1);
      expect(sys.poses()[0]!.pos.y).toBeLessThan(y0 - 0.3);
    });
  });
});

describe("ciężka pusta ściana na wąskim pasku", () => {
  it("pustak EU wiszący na pasku 20 cm odpada (puste komory nie ukrywają szyjki)", () => {
    const f = buildRangeLab();
    const n = (m: number) => Math.round(m / CELL);
    const x0 = n(0.6 + 5 * 2.5), zA = n(3.5), gy = n(0.25), strip = 8;
    const J = gy + n(1.3);
    for (let k = zA - 2; k < zA + 16; k++) for (let j = gy + 1; j < J; j++) for (let i = x0 + strip; i < x0 + n(2.0); i++) f.dens[f.idx(i, j, k)] = 0;
    const b = { i0: x0 - 2, j0: J - 10, k0: zA - 4, i1: x0 + strip + 10, j1: J + 10, k1: zA + 16 };
    const res = detachOverloaded(f, b, materialMap());
    const big = res.filter((r) => r.kind === "fragment" && r.fragment.mass > 300);
    expect(big.length).toBe(1);
  });
});

// Raport oderwania dużej bryły (logs/*-detach.json, tools/detach-report.ts): sonda przed wycięciem dostaje niezmienione pole, węzły bryły i powód,
// a analiza na tym polu mówi, czym bryła jeszcze stykała się z resztą i czy dzisiejsze findFloating też ją odcina.
describe("analiza przeciążeń na zmieniającym się polu (LOG-T2)", () => {
  // Przeciążony wspornik z betonu: analiza go wycina. Gdy pole w obszarze zmieni się w trakcie analizy, przekroje liczymy od nowa na bieżącym polu.
  const cantilever = () => {
    const f = new DensityField(120, 70, 40, CELL);
    f.fillBox(1, 1, 1, 119, 10, 39, "soil");
    f.fillBox(10, 10, 10, 20, 60, 30, "brick");
    f.fillBox(20, 50, 18, 110, 54, 22, "brick");
    return f;
  };
  const win = { i0: 18, j0: 48, k0: 16, i1: 24, j1: 56, k1: 24 };
  const run = (f: DensityField, stale?: StaleCheck) => {
    const g = detachOverloadedGen(f, win, mats, undefined, "test", stale);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value.filter((x) => x.kind === "fragment");
  };

  it("bez zmian pola: wspornik odpada; zmiana pola zgłoszona w trakcie (wspornik zniknął inną drogą): przekroje od nowa, nic do wycięcia", () => {
    expect(run(cantilever()).length).toBeGreaterThan(0);
    const f = cantilever();
    let asked = 0;
    const stale: StaleCheck = { rescans: 0, gaveUp: false, restart: () => undefined, changed: () => {
      if (asked++ > 0) return false;
      for (let k = 18; k <= 22; k++) for (let j = 50; j <= 54; j++) for (let i = 20; i <= 110; i++) f.dens[f.idx(i, j, k)] = 0;
      return true;
    } };
    expect(run(f, stale)).toEqual([]);
    expect(stale.rescans).toBe(1);
    expect(stale.gaveUp).toBe(false);
  });

  it("pytanie dotyczy tylko kawałka z przekrojem (LOG-T2b): obwiednia obejmuje wspornik, nie dalszą część pola", () => {
    const f = cantilever();
    const asked: Bounds[] = [];
    const stale: StaleCheck = { rescans: 0, gaveUp: false, restart: () => undefined, changed: (b) => { asked.push(b); return false; } };
    expect(run(f, stale).length).toBeGreaterThan(0);
    expect(asked.length).toBeGreaterThan(0);
    const b = asked[0]!;
    expect(b.i1).toBeGreaterThanOrEqual(110 - 1); // koniec wspornika
    expect(b.j0).toBeGreaterThan(40); // nie schodzi do gruntu ani dołu słupa
    expect(stale.rescans).toBe(0);
  });

  it("pole zmienia się bez przerwy: po OVERLOAD_MAX_RESCANS powtórkach analiza rezygnuje bez wycięć (gaveUp, wołający ponawia później)", () => {
    const f = cantilever();
    const stale: StaleCheck = { rescans: 0, gaveUp: false, restart: () => undefined, changed: () => true };
    expect(run(f, stale)).toEqual([]);
    expect(stale.rescans).toBe(OVERLOAD_MAX_RESCANS);
    expect(stale.gaveUp).toBe(true);
  });
});

describe("raport oderwania (sonda przed wycięciem i analiza)", () => {
  it("przecięty słup: sonda widzi bryłę przed wycięciem z powodem drogi odrywania; analiza: brak styku, findFloating odcina 100%", () => {
    const f = gate();
    const b = cut(f, 25, 28);
    let seen: { piece: Uint8Array; why: string; field: DensityField } | null = null;
    setDetachProbe((pf, idxs, _bb, why) => {
      const copy = new DensityField(pf.nx, pf.ny, pf.nz, pf.cell);
      copy.dens.set(pf.dens); copy.material.set(pf.material);
      const piece = new Uint8Array(pf.nx * pf.ny * pf.nz);
      for (const n of idxs) piece[n] = 1;
      seen = { piece, why, field: copy };
    });
    try { detachFloating(f, b, mats, "test: odrywanie"); } finally { setDetachProbe(null); }
    expect(seen).not.toBeNull();
    const s0 = seen!;
    expect(s0.why).toContain("test: odrywanie");
    expect(s0.why).toContain("findFloating");
    const a = analyzeDetach(s0.field, s0.piece, mats);
    expect(a.pieceNodes).toBe(6 * 6 * (50 - 28) + 26 * 6 * 4);
    expect(a.contact.pairs).toBe(0);
    expect(a.floatingNow.pieceShare).toBe(1);
  });

  it("bryła trzymana przez resztę sięgającą gruntu: analiza pokazuje styk, dojście do gruntu i że findFloating jej nie odcina", () => {
    const f = gate();
    // „Bryła” = górna część słupa z belką, ale słup nieprzecięty: styk przez przekrój słupa (6 × 6 = 36 par) z resztą stojącą na gruncie.
    const piece = new Uint8Array(f.nx * f.ny * f.nz);
    for (let k = 0; k < f.nz; k++) for (let j = 28; j < f.ny; j++) for (let i = 0; i < f.nx; i++) { const n = f.idx(i, j, k); if (f.dens[n]! >= ISO_D) piece[n] = 1; }
    const a = analyzeDetach(f, piece, mats);
    expect(a.contact.pairs).toBe(36);
    expect(a.contact.byMaterial.concrete).toBe(36);
    expect(a.groundReachable).toBe(true);
    expect(a.floatingNow.pieceShare).toBe(0);
  });

  it("raport z kontekstem analizy (LOG-T2): wycinek obejmuje okno analizy, a kontekst (okno, zmiany pola) trafia do raportu", async () => {
    const f = gate();
    const idxs: number[] = [];
    for (let k = 0; k < f.nz; k++) for (let j = 28; j < f.ny; j++) for (let i = 0; i < 10; i++) { const n = f.idx(i, j, k); if (f.dens[n]! >= ISO_D) idxs.push(n); }
    const piece = { i0: 0, j0: 28, k0: 0, i1: 9, j1: f.ny - 1, k1: f.nz - 1 };
    const window = { i0: f.nx - 6, j0: 2, k0: 0, i1: f.nx - 1, j1: 10, k1: 5 }; // daleko od bryły
    const plain = await detachReport(f, Int32Array.from(idxs), piece, "test", 1)! as { version: number; region: Bounds; analysis?: unknown };
    expect(plain.version).toBe(2);
    expect(plain.analysis).toBeUndefined();
    const rep = await detachReport(f, Int32Array.from(idxs), piece, "test", 1, { analysis: { path: "detachOverloadedGen", editsInArea: { count: 3 } }, include: window })! as { bounds: Bounds; region: Bounds; analysis: { editsInArea: { count: number } } };
    expect(rep.bounds).toEqual(piece); // bryła bez zmian
    expect(rep.region.i1).toBeGreaterThanOrEqual(window.i1);
    expect(plain.region.i1).toBeLessThan(window.i0); // bez okna wycinek kończy się przy bryle (+ margines)
    expect(rep.analysis.editsInArea.count).toBe(3);
  });
});
