import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AIR_SOUND_SPEED, AMMO, BLAST_COUPLING, blastIncidentEnergy, WEAPONS, blastBodyVelocity, blastBodyImpulse, blastIncidentImpulse, shockParticleSpeedMs, TNT_J_PER_KG, SURFACE_BURST_FACTOR, blastFluence, blastReach, blastStepCost, getWarhead, jetAmmo, materialMap } from "../src/core";
import { FragmentSystem, type BodyBlastDone } from "../src/render/fragments";
import { BlastJob, blastDamageRange, blastField, blastTransmission } from "../src/world/blast";
import { fragmentFromField } from "../src/world/detach";
import { DensityField, ISO, materialIdFromIndex, ISO_D, D_ONE } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();
const E = 1.5e6; // ładunek próbny 1,5 MJ (ok. 0,36 kg TNT): testy mechanizmu krateru, nie głowicy PG-7 (jej energia w data/warheads.json, AF16; skala krateru AF17)

/** Pole z płytą z `material` (grubość `thick` m) w płaszczyźnie z = 1 m; wybuch 1 komórkę przed nią. */
function slab(material: string, thick: number, extra?: (f: DensityField) => void) {
  const f = new DensityField(160, 100, 160, CELL);
  f.fillBox(1, 1, 40, 159, 99, 40 + Math.round(thick / CELL), material);
  extra?.(f);
  return f;
}
const solid = (f: DensityField) => {
  let n = 0;
  for (let i = 0; i < f.dens.length; i++) if (f.dens[i]! >= ISO_D) n++;
  return n;
};
const lostCm3 = (f: DensityField, before: number) => (before - solid(f)) * CELL ** 3 * 1e6;

describe("wybuch: wzory", () => {
  it("fala słabnie z kwadratem odległości, a koszt kroku rośnie z kwadratem promienia", () => {
    expect(blastFluence(E, 2) / blastFluence(E, 1)).toBeCloseTo(0.25, 6);
    expect(blastStepCost(600, 0.2, 0.02) / blastStepCost(600, 0.1, 0.02)).toBeCloseTo(4, 6);
    expect(blastStepCost(30, 0.1, 0.02)).toBeLessThan(blastStepCost(600, 0.1, 0.02));
  });
  it("zasięg zniszczenia: miększy materiał (drewno) dalej niż twardy (beton)", () => {
    expect(blastReach(E, 200)).toBeGreaterThan(blastReach(E, 600));
  });
  it("lżejsze ciało i bliższe ciało dostają większą prędkość", () => {
    expect(blastBodyVelocity(E, 2, 0.5, 20)).toBeGreaterThan(blastBodyVelocity(E, 2, 0.5, 200));
    expect(blastBodyVelocity(E, 2, 0.5, 20)).toBeGreaterThan(blastBodyVelocity(E, 4, 0.5, 20));
  });
  it("ciężka płyta dostaje z fali pęd, a nie prędkość lekkiego odłamka (700 kg ≠ 700 g)", () => {
    const heavy = blastBodyVelocity(E, 0.5, 0.75, 720);
    expect(heavy).toBeLessThan(4);
    // AF15: pęd = impuls netto na przekroju, nie więcej niż pełny impuls odbity R·i_s·A.
    expect(heavy * 720).toBeLessThanOrEqual(reflectionFactor(airOverpressurePa(E, 0.5)) * blastIncidentImpulse(E, 0.5) * 0.75 + 1e-9);
    // Lekki odłamek nadal leci szybko (ogranicza go energia).
    expect(blastBodyVelocity(E, 0.5, 0.01, 0.05)).toBeGreaterThan(30);
  });
  it("ściana szersza niż odległość od ładunku nie dostaje energii F·A (tarcza zajmuje tylko ułamek kąta bryłowego)", () => {
    const area = Math.PI * 1.1 ** 2; // ściana ~2,2 m
    expect(blastIncidentEnergy(E, 0.3, area)).toBeLessThan(0.4 * blastFluence(E, 0.3) * area);
    expect(blastIncidentEnergy(E, 0.3, area)).toBeLessThan(0.5 * BLAST_COUPLING * E); // nie więcej niż pół sfery
    // Mała tarcza daleko: wzór zbiega do F·A.
    expect(blastIncidentEnergy(E, 5, 0.01) / (blastFluence(E, 5) * 0.01)).toBeCloseTo(1, 2);
    // Ściana 5 t tuż przy ładunku: poniżej 0,5 m/s (nie „rakieta”).
    expect(blastBodyVelocity(E, 0.3, area, 5000)).toBeLessThan(0.5);
  });
  it("RPG ma głowicę z danych i strumień jako amunicję", () => {
    const a = AMMO.find((x) => x.caliber === "rpg")!;
    expect(a.warhead).toBe("pg7");
    expect(WEAPONS.some((w) => w.caliber === "rpg")).toBe(true);
    const jet = jetAmmo(getWarhead("pg7"))!;
    expect(jet.muzzleVelocityMs).toBeGreaterThan(3000);
    expect(AMMO.some((x) => x.id === jet.id)).toBe(false); // strumień nie jest do wyboru z klawiatury
  });
});

describe("wybuch w polu gęstości", () => {
  it("krater w betonie ma rząd 10 cm, w stali jest mały, w drewnie większy", () => {
    const run = (m: string) => {
      const f = slab(m, 0.5);
      const before = solid(f);
      blastField(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
      return lostCm3(f, before);
    };
    const concrete = run("concrete"), steel = run("steel"), wood = run("wood");
    const radius = (v: number) => Math.cbrt((3 * v) / (4 * Math.PI * 1e6)) * 100;
    expect(radius(concrete)).toBeGreaterThan(7);
    // Górna granica 25 cm (wcześniej 18): po przejściu etapu fali na ciśnienie odbite (2026-12-22) lico betonu kruszy się w promieniu ok. 20 cm;
    // kalibracja wielkości krateru do danych to otwarte AF17.
    expect(radius(concrete)).toBeLessThan(25);
    expect(steel).toBeLessThan(concrete / 4);
    // Dawniej: drewno > beton (kryterium energii pękania). Lico drewna (35 MPa na ściskanie, pęka wzdłuż słojów) fala w powietrzu nie kruszy, beton tak.
    expect(wood).toBeGreaterThan(steel);
  });
  it("bilans energii: zużyta energia nie przekracza energii oddanej otoczeniu", () => {
    const f = slab("concrete", 0.5);
    const before = solid(f);
    const job = new BlastJob(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    while (!job.done) job.step(Infinity);
    const strength = mats.get("concrete")!.strengthJPerCm3 * 1e6 / 6; // J/m³
    // Energia zużyta = promienie (kruszenie, pękanie, odprysk) + rozpad od fali powierzchniowej (ze wspólnej puli).
    const usedJ = job.rayUsedJ + (BLAST_COUPLING * E - job.rayUsedJ - Math.max(0, job.surfaceBudgetJ));
    expect(usedJ).toBeLessThanOrEqual(BLAST_COUPLING * E * 1.001);
    expect((before - solid(f)) * CELL ** 3 * strength).toBeGreaterThan(0.05 * BLAST_COUPLING * E);
  });
  it("osłanianie: ściana za pierwszą ścianą nie jest niszczona, gdy pierwsza ją osłania", () => {
    const f = slab("concrete", 0.3, (g) => g.fillBox(1, 1, 80, 159, 99, 82, "brick"));
    const back = () => { let n = 0; for (let k = 80; k < 82; k++) for (let j = 1; j < 99; j++) for (let i = 1; i < 159; i++) if (f.dens[f.idx(i, j, k)]! >= ISO_D) n++; return n; };
    const b0 = back();
    blastField(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    expect(back()).toBe(b0);
  });
  it("gładki krater: węzły brzegowe mają gęstość pośrednią (nie schodki)", () => {
    const f = slab("concrete", 0.5);
    blastField(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    let mid = 0;
    for (let i = 0; i < f.dens.length; i++) if (f.dAt(i) > 0.05 && f.dAt(i) < 0.95) mid++;
    expect(mid).toBeGreaterThan(50);
  });
  it("wybuch w pustce niczego nie niszczy", () => {
    const f = new DensityField(60, 60, 60, CELL);
    const r = blastField(f, mats, 0.75, 0.75, 0.75, E);
    expect(r.destroyed).toBe(0);
    expect(r.bounds).toBeNull();
  });
});

describe("wybuch przyrostowy (BlastJob)", () => {
  const densities = (f: DensityField) => Array.from(f.dens);
  it("wynik po wielu małych krokach jest identyczny z wybuchem jednorazowym", () => {
    const a = slab("concrete", 0.5), b = slab("concrete", 0.5);
    blastField(a, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    const job = new BlastJob(b, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    let steps = 0;
    while (!job.done) { job.step(0); steps++; }
    expect(densities(b)).toEqual(densities(a));
    expect(steps).toBeGreaterThan(5); // wiele klatek, a nie jedna
  });
  it("krater rośnie od środka: kolejne kroki zmieniają coraz dalsze węzły, a zmiany są zgłaszane z granicami", () => {
    const f = slab("concrete", 0.5);
    const job = new BlastJob(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    const reported: number[] = [];
    let total = 0;
    while (!job.done) {
      const b = job.step(0);
      if (b) { reported.push(b.k1); total++; }
    }
    expect(total).toBeGreaterThan(2);
    expect(Math.max(...reported)).toBeGreaterThan(reported[0]!); // głębiej w ścianę przy późniejszych krokach
  });
  it("zgłoszone granice obejmują wszystkie zmienione węzły", () => {
    const f = slab("brick", 0.4);
    const before = Array.from(f.dens, (v) => v / D_ONE);
    const job = new BlastJob(f, mats, 2.0, 2.0, 40 * CELL - CELL, E);
    let box: { i0: number; j0: number; k0: number; i1: number; j1: number; k1: number } | null = null;
    while (!job.done) {
      const b = job.step(0);
      if (b) box = box ? { i0: Math.min(box.i0, b.i0), j0: Math.min(box.j0, b.j0), k0: Math.min(box.k0, b.k0), i1: Math.max(box.i1, b.i1), j1: Math.max(box.j1, b.j1), k1: Math.max(box.k1, b.k1) } : b;
    }
    for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
      if (f.dAt(f.idx(i, j, k)) !== before[f.idx(i, j, k)]) {
        expect(box).not.toBeNull();
        expect(i >= box!.i0 && i <= box!.i1 && j >= box!.j0 && j <= box!.j1 && k >= box!.k0 && k <= box!.k1).toBe(true);
      }
    }
  });
});

describe("osłanianie falą", () => {
  it("beton blokuje, powietrze przepuszcza, cienka deska tylko osłabia", () => {
    const wall = slab("concrete", 0.2);
    expect(blastTransmission(wall, mats, { x: 2, y: 2, z: 40 * CELL - 0.5 }, { x: 2, y: 2, z: 40 * CELL + 1 }, E)).toBe(0);
    const air = new DensityField(160, 100, 160, CELL);
    expect(blastTransmission(air, mats, { x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 3 }, E)).toBe(1);
    const board = slab("wood", 0.025);
    const t = blastTransmission(board, mats, { x: 2, y: 2, z: 40 * CELL - 0.2 }, { x: 2, y: 2, z: 40 * CELL + 0.8 }, E);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(1);
  });
});

describe("wybuch: ciała", () => {
  function block(mass: number, x: number) {
    const side = Math.cbrt(mass / 2400);
    const n = Math.max(2, Math.round(side / CELL));
    const mini = new DensityField(n + 4, n + 4, n + 4, CELL);
    mini.fillBox(2, 2, 2, 2 + n, 2 + n, 2 + n, "concrete");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: x - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
    return fr;
  }
  it("fala odpycha ciała od środka, blisko mocniej niż daleko, lekkie mocniej niż ciężkie", () => {
    const f = new DensityField(160, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.add(block(40, 1.5)); // blisko
    sys.add(block(40, 4.0)); // daleko
    sys.add(block(400, 1.5)); // blisko, ciężki
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3 }> }).bodies;
    bodies.forEach((b) => { b.v.set(0, 0, 0); b.w.set(0, 0, 0); });
    sys.blast(new THREE.Vector3(0.5, 3, 3), E, mats);
    const [near, far, heavy] = bodies;
    expect(near!.v.x).toBeGreaterThan(0.3); // odrzucony od środka (dodatnie x)
    expect(near!.v.length()).toBeGreaterThan(far!.v.length());
    expect(near!.v.length()).toBeGreaterThan(heavy!.v.length());
  });
  it("skrzynia za betonową osłoną dostaje mniej niż taka sama w otwartym polu", () => {
    const f = new DensityField(160, 100, 160, CELL);
    f.fillBox(1, 1, 1, 159, 20, 159, "soil");
    f.fillBox(30, 20, 40, 54, 68, 48, "concrete"); // osłona 1,0 × 1,2 × 0,2 m
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const crate = (x: number, z: number) => {
      const mini = new DensityField(24, 24, 24, CELL);
      mini.fillBox(2, 2, 2, 18, 18, 18, "wood");
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: x - fr.comLocal.x, y: 20 * CELL + 0.25 - fr.comLocal.y, z: z - fr.comLocal.z };
      return fr;
    };
    sys.add(crate(1.0, 1.6)); // za osłoną (osłona w z ≈ 1,0–1,2), wybuch przed nią w z = 0,4
    sys.add(crate(2.6, 1.6)); // w tej samej odległości, ale w otwartym polu
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3 }> }).bodies;
    bodies.forEach((b) => { b.v.set(0, 0, 0); b.w.set(0, 0, 0); });
    sys.blast(new THREE.Vector3(1.0, 1.0, 0.4), E, mats, (a, b) => blastTransmission(f, mats, a, b, E));
    const [shielded, open] = bodies;
    expect(open!.v.length()).toBeGreaterThan(0.2);
    expect(shielded!.v.length()).toBeLessThan(open!.v.length() * 0.2);
  });
});

describe("wybuch: odporność na materiał 0 i odroczone zniszczenia ciał", () => {
  it("węzeł bez przypisanego materiału nie trafia do byMaterial (main.ts woła materialIdFromIndex dla każdego wpisu)", () => {
    const f = new DensityField(160, 100, 80, CELL);
    f.fillBox(0, 0, 40, 160, 100, 46, "concrete");
    // Węzły z gęstością, ale bez materiału (jak po wygładzaniu na styku): przed poprawką dawały „Unknown material index: 0”.
    for (let i = 30; i < 50; i++) for (let j = 45; j < 55; j++) f.material[f.idx(i, j, 40)] = 0;
    const job = new BlastJob(f, mats, 40 * CELL, 50 * CELL, 40 * CELL - CELL, E);
    while (!job.done) job.step(Infinity);
    const res = job.result();
    expect(res.destroyed).toBeGreaterThan(0);
    expect(res.byMaterial.has(0)).toBe(false);
    for (const mi of res.byMaterial.keys()) expect(() => materialIdFromIndex(mi)).not.toThrow();
  });
  it("blast z defer: zniszczenia i pęd dopiero po uruchomieniu zadań (pęd po zniszczeniu, LOG-T3), takie same jak bez defer", () => {
    const build = () => {
      const f = new DensityField(160, 100, 160, CELL);
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      const mini = new DensityField(40, 40, 40, CELL);
      mini.fillBox(2, 2, 2, 30, 30, 30, "brick");
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: 1.2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
      sys.add(fr);
      const body = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; frag: { field: DensityField } }> }).bodies[0]!;
      body.v.set(0, 0, 0); body.w.set(0, 0, 0);
      return { sys, body };
    };
    const solid = (fl: DensityField) => { let n = 0; for (let q = 0; q < fl.dens.length; q++) if (fl.dens[q]! >= ISO_D) n++; return n; };
    const c = new THREE.Vector3(0.75, 3, 3); // tuż przy ścianie bloku (x ≈ 0,85–1,55)
    const a = build();
    const before = solid(a.body.frag.field);
    const jobs = a.sys.blast(c, E, mats, undefined, true);
    expect(jobs.length).toBe(1);
    expect(a.body.v.length()).toBe(0); // pęd dopiero po zniszczeniu
    expect(solid(a.body.frag.field)).toBe(before); // zniszczeń jeszcze nie ma
    jobs.forEach((j) => { while (j() === false) { /* zadanie w plastrach: do końca */ } });
    const parts = (a.sys as unknown as { bodies: Array<{ v: THREE.Vector3 }> }).bodies;
    expect(Math.max(...parts.map((x) => x.v.length()))).toBeGreaterThan(0.1);
    const b = build();
    b.sys.blast(c, E, mats);
    const total = (s: FragmentSystem) => (s as unknown as { bodies: Array<{ frag: { field: DensityField } }> }).bodies.reduce((m, x) => m + solid(x.frag.field), 0);
    expect(total(a.sys)).toBeLessThan(before);
    expect(total(a.sys)).toBe(total(b.sys));
  });
  it("ładunek przy środku belki z cegły: dwie części po rozpadzie lecą w przeciwne strony (pęd po zniszczeniu, każda część osobno; LOG-T3)", () => {
    const f = new DensityField(200, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(100, 12, 12, CELL);
    mini.fillBox(2, 2, 2, 98, 9, 9, "brick"); // belka 2,4 × 0,18 × 0,18 m wzdłuż x
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
    sys.add(fr);
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; pos: THREE.Vector3 }> }).bodies;
    bodies[0]!.v.set(0, 0, 0); bodies[0]!.w.set(0, 0, 0);
    const done: BodyBlastDone[] = [];
    sys.blast(new THREE.Vector3(2, 3, 3 - 0.15), E, mats, undefined, false, { onDone: (d) => done.push(d) }); // tuż przy boku belki, w połowie
    expect(done.length).toBe(1);
    expect(done[0]!.result.destroyed).toBeGreaterThan(0);
    expect(done[0]!.parts).toBeGreaterThanOrEqual(2);
    const left = bodies.filter((b) => b.pos.x < 1.8), right = bodies.filter((b) => b.pos.x > 2.2);
    expect(left.length).toBeGreaterThan(0);
    expect(right.length).toBeGreaterThan(0);
    // Każda część dostaje pęd od środka wybuchu: lewa w −x, prawa w +x (dawniej wspólny pęd całej bryły sprzed rozpadu, bez składowej x).
    expect(Math.min(...left.map((b) => b.v.x))).toBeLessThan(-0.1);
    expect(Math.max(...right.map((b) => b.v.x))).toBeGreaterThan(0.1);
  });

  it("zniszczenia liczone tylko dla ciał w zasięgu zniszczeń (`blastDamageRange`); dalsze dostają sam pęd od razu", () => {
    const f = new DensityField(240, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const brick = (x: number) => {
      const mini = new DensityField(16, 16, 16, CELL);
      mini.fillBox(2, 2, 2, 12, 12, 12, "brick"); // kostka 0,5 m
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: x - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
      return fr;
    };
    const c = new THREE.Vector3(1, 3, 3);
    expect(brick(5).materials?.map((mi) => materialIdFromIndex(mi))).toEqual(["brick"]); // lista materiałów z tworzenia kawałka (bez przeglądu pola przy wybuchu)
    const range = blastDamageRange(E, [mats.get("brick")!], CELL);
    expect(range).toBeGreaterThan(0.2);
    expect(range).toBeLessThan(2);
    sys.add(brick(1 + 0.25 + 0.1)); // lico 0,1 m od ładunku
    sys.add(brick(1 + 0.25 + range + 0.6)); // lico dalej niż zasięg zniszczeń, w zasięgu fali
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3 }> }).bodies;
    bodies.forEach((b) => { b.v.set(0, 0, 0); b.w.set(0, 0, 0); });
    const far = bodies[1]!;
    let damaged = 0;
    const jobs = sys.blast(c, E, mats, undefined, true, { onDone: () => damaged++ });
    expect(jobs.length).toBe(2); // pęd ciał poza zasięgiem (pierwsze) i zniszczenia bliskiej kostki
    expect(jobs[0]!()).not.toBe(false); // daleka: sam pęd, w pierwszym zadaniu
    expect(far.v.x).toBeGreaterThan(0.05);
    for (const j of jobs.slice(1)) while (j() === false) { /* do końca */ }
    expect(damaged).toBe(1);
    // Ta sama daleka kostka w pełnym zadaniu wybuchu (BlastJob w jej polu) nie traci materiału: bramka niczego nie gubi.
    const g = new DensityField(16, 16, 16, CELL);
    g.fillBox(2, 2, 2, 12, 12, 12, "brick");
    const before = g.dens.reduce((n, v) => n + (v >= ISO_D ? 1 : 0), 0);
    const res = blastField(g, mats, 2 * CELL - (range + 0.6), 7 * CELL, 7 * CELL, E);
    expect(res.destroyed).toBe(0);
    expect(res.damaged).toBe(0);
    expect(g.dens.reduce((n, v) => n + (v >= ISO_D ? 1 : 0), 0)).toBe(before);
  });

  it("ładunek poza polem: marsz od granicy pola daje ten sam wynik co od środka wybuchu", () => {
    const run = (fromZero: boolean) => {
      const g = new DensityField(30, 30, 30, CELL);
      g.fillBox(2, 2, 2, 26, 26, 26, "brick");
      const job = new BlastJob(g, mats, -0.15, 14 * CELL, 14 * CELL, E); // 0,15 m przed polem
      if (fromZero) (job as unknown as { s: number }).s = 1;
      while (!job.done) job.step(Infinity);
      return { r: job.result(), d: Array.from(g.dens), m: Array.from(g.dens, (_, n) => g.getDamage(n)) };
    };
    const a = run(false), b = run(true);
    expect(a.r.destroyed).toBeGreaterThan(0);
    expect(a.r.destroyed).toBe(b.r.destroyed);
    expect(a.r.damaged).toBe(b.r.damaged);
    expect(a.d).toEqual(b.d);
    expect(a.m).toEqual(b.m);
  });

  it("zadanie dla ciała, które zniknęło w międzyczasie, nic nie psuje", () => {
    const f = new DensityField(160, 100, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(24, 24, 24, CELL);
    mini.fillBox(2, 2, 2, 18, 18, 18, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 1.2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
    sys.add(fr);
    const jobs = sys.blast(new THREE.Vector3(0.4, 3, 3), E, mats, undefined, true);
    (sys as unknown as { bodies: unknown[] }).bodies.length = 0; // ciało zniknęło (osiadło, wypadło ze świata)
    expect(() => jobs.forEach((j) => j())).not.toThrow();
  });

  it("ta sama deska od czoła dostaje od fali mniej niż z boku (przekrój to rzut ciała na kierunek fali)", () => {
    const run = (center: THREE.Vector3) => {
      const f = new DensityField(160, 100, 160, CELL);
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      const mini = new DensityField(120, 40, 40, CELL);
      mini.fillBox(2, 2, 2, 82, 6, 6, "wood"); // deska 2,0 × 0,1 × 0,1 m wzdłuż x
      const fr = fragmentFromField(mini, mats);
      fr.origin = { x: 2 - fr.comLocal.x, y: 3 - fr.comLocal.y, z: 3 - fr.comLocal.z };
      sys.add(fr);
      const b = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3 }> }).bodies[0]!;
      b.v.set(0, 0, 0); b.w.set(0, 0, 0);
      sys.blast(center, E, mats);
      return b.v.length();
    };
    const endOn = run(new THREE.Vector3(2 - 1.5, 3, 3)); // ładunek 1,5 m od środka, na osi deski (od czoła)
    const broadside = run(new THREE.Vector3(2, 3, 3 - 1.5)); // 1,5 m od środka, z boku
    expect(endOn).toBeGreaterThan(0);
    expect(endOn).toBeLessThan(0.5 * broadside);
  });
});

import { airArrivalS, plateBeta, reflectedPressurePa, reflectionFactor, airOverpressurePa, plateFailurePa } from "../src/core";

describe("fala w powietrzu", () => {
  const rpg = 1.5e6;
  it("nadciśnienie maleje z odległością, rośnie z ładunkiem i ma rząd wielkości z tablic (1–20 kPa w 5–20 m od 0,36 kg TNT)", () => {
    const p5 = airOverpressurePa(rpg, 5), p10 = airOverpressurePa(rpg, 10), p20 = airOverpressurePa(rpg, 20);
    expect(p5).toBeGreaterThan(p10);
    expect(p10).toBeGreaterThan(p20);
    expect(p5).toBeGreaterThan(10e3);
    expect(p5).toBeLessThan(40e3);
    expect(p20).toBeGreaterThan(1e3);
    expect(p20).toBeLessThan(10e3);
    expect(airOverpressurePa(10 * rpg, 10)).toBeGreaterThan(p10);
  });
  it("szyba 6 mm (0,7 m) pęka przy kilku kPa, grubsza i mniejsza dużo wyżej; odbicie podwaja ciśnienie", () => {
    const fail = plateFailurePa(40e6, 0.006, 0.7);
    expect(fail).toBeGreaterThan(2e3);
    expect(fail).toBeLessThan(15e3);
    expect(plateFailurePa(40e6, 0.012, 0.7)).toBeCloseTo(4 * fail, 6); // t²
    expect(plateFailurePa(40e6, 0.006, 0.35)).toBeCloseTo(4 * fail, 6); // 1/b²
    expect(airArrivalS(343)).toBeCloseTo(1, 6);
  });
  it("AF13: odbicie z Rankine’a–Hugoniota: słaba fala 2×, 20 kPa 2,16×, 100 kPa 2,75×, granica 8×; fala ślizgowa bez odbicia", () => {
    expect(reflectionFactor(1)).toBeCloseTo(2, 3);
    expect(reflectionFactor(20e3)).toBeCloseTo(2.165, 3);
    expect(reflectionFactor(101325)).toBeCloseTo(2.75, 2);
    expect(reflectionFactor(1e9)).toBeGreaterThan(7.9);
    expect(reflectionFactor(1e9)).toBeLessThanOrEqual(8);
    expect(reflectedPressurePa(50e3, 0)).toBe(50e3);
  });
  it("AF14: β(a/b) płyty swobodnie podpartej wg Roarka: kwadrat 0,287, a/b = 2 0,610, pas 0,75; kwadrat pęka przy 1,74× wyższym ciśnieniu niż przy β = 0,5", () => {
    expect(plateBeta(1, 1)).toBeCloseTo(0.2874, 4);
    expect(plateBeta(2, 1)).toBeCloseTo(0.6102, 4);
    expect(plateBeta(1, 2)).toBeCloseTo(0.6102, 4);
    expect(plateBeta(100, 1)).toBeGreaterThan(0.745);
    expect(plateFailurePa(40e6, 0.006, 0.7, plateBeta(0.7, 0.7)) / plateFailurePa(40e6, 0.006, 0.7)).toBeCloseTo(0.5 / 0.2874, 3);
  });
  it("AF15: impuls padający i_s = P_s·t_d/e, ok. 190 kPa·ms przy Z = 1 m/kg^(1/3) (1 kg TNT naziemnie); ciało nie szybsze niż gaz za frontem", () => {
    const e1 = TNT_J_PER_KG / SURFACE_BURST_FACTOR; // W_naziemny = 1 kg
    expect(blastIncidentImpulse(e1, 1)).toBeGreaterThan(150); // Pa·s = kPa·ms
    expect(blastIncidentImpulse(e1, 1)).toBeLessThan(250);
    // Odłamek 50 g blisko ładunku: ograniczony prędkością gazu u za frontem.
    expect(blastBodyVelocity(E, 0.5, 0.01, 0.05)).toBeLessThanOrEqual(shockParticleSpeedMs(airOverpressurePa(E, 0.5)) + 1e-9);
    // Pęd rośnie z impulsem: dwa razy dalej mniej niż połowa (i_s maleje szybciej niż 1/r w polu bliskim).
    expect(blastBodyImpulse(E, 4, 0.05)).toBeLessThan(0.5 * blastBodyImpulse(E, 2, 0.05));
  });
});

it("kostki zmian z krateru (`takeTiles`) obejmują każdy zmieniony węzeł i mówią, gdzie ubyło materiału", () => {
  const f = slab("brick", 0.25), dens = f.dens.slice();
  const job = new BlastJob(f, mats, 2, 1.25, 0.95, E);
  const seen = new Uint8Array(f.dens.length);
  let steps = 0;
  for (; !job.done && steps < 20_000; steps++) {
    job.step(1);
    for (const { b, removed } of job.takeTiles())
      for (let k = b.k0; k <= b.k1; k++) for (let j = b.j0; j <= b.j1; j++) for (let i = b.i0; i <= b.i1; i++) seen[f.idx(i, j, k)]! |= removed ? 3 : 1;
  }
  let missedD = 0, missedDamage = 0, changed = 0;
  for (let n = 0; n < dens.length; n++) {
    if (f.dens[n] !== dens[n]) { changed++; if (!(seen[n]! & 2)) missedD++; }
    if (f.getDamage(n) > 0 && !seen[n]) missedDamage++;
  }
  expect(changed).toBeGreaterThan(500);
  expect([missedD, missedDamage]).toEqual([0, 0]);
  expect(job.takeTiles()).toEqual([]);
});
