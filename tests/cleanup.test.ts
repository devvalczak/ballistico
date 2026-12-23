import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { dustCloud, materialMap, powderFraction, smokeCloud } from "../src/core";
import { FragmentSystem } from "../src/render/fragments";
import { DebrisSystem, debrisSpec } from "../src/render/debris";
import { DustSystem } from "../src/render/dust";
import { fragmentFromField } from "../src/world/detach";
import { DensityField, ISO } from "../src/world/field";
import { CELL } from "../src/world/scene";

const mats = materialMap();

describe("pył i dym (wzory)", () => {
  it("brak sproszkowanego materiału = brak chmury; większa objętość = większa chmura", () => {
    expect(dustCloud(0).puffs).toBe(0);
    const a = dustCloud(0.005), b = dustCloud(0.05), c = dustCloud(0.5);
    expect(b.radius).toBeGreaterThan(a.radius);
    expect(c.radius).toBeGreaterThan(b.radius);
    expect(c.puffs).toBeGreaterThanOrEqual(b.puffs);
    expect(c.puffs).toBeLessThanOrEqual(60);
  });
  it("promień chmury wynika z objętości materiału po spulchnieniu (V·60)", () => {
    const v = 0.05;
    expect((4 / 3) * Math.PI * dustCloud(v).radius ** 3).toBeCloseTo(v * 60, 6);
  });
  it("dym rośnie z energią ładunku (pierwiastek sześcienny)", () => {
    expect(smokeCloud(1.5e6).radius).toBeGreaterThan(smokeCloud(0.2e6).radius);
    expect(smokeCloud(8e6).radius / smokeCloud(1e6).radius).toBeCloseTo(2, 6);
  });
  it("pyłem staje się proszek, kruchy materiał w części, plastyczny wcale", () => {
    expect(powderFraction("powder")).toBe(1);
    expect(powderFraction("crumble")).toBeGreaterThan(0);
    expect(powderFraction("crumble")).toBeLessThan(1);
    expect(powderFraction("ductile")).toBe(0);
  });
});

describe("sprzątanie sceny po zniszczeniu", () => {
  const brick = (x: number, y: number) => {
    const mini = new DensityField(16, 16, 16, CELL);
    mini.fillBox(2, 2, 2, 12, 8, 10, "brick");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: x - fr.comLocal.x, y: y - fr.comLocal.y, z: 3 - fr.comLocal.z };
    return fr;
  };
  const solid = (f: DensityField) => { let n = 0; for (let i = 0; i < f.density.length; i++) if (f.density[i]! >= ISO) n++; return n; };

  it("kawałki w locie nie są wtapiane w powietrze, gdy jest ich więcej niż miękki limit", () => {
    const f = new DensityField(400, 300, 160, CELL);
    const baked: number[] = [];
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => baked.push(1));
    for (let i = 0; i < 18; i++) sys.add(brick(1 + i * 0.3, 6)); // 18 cegieł wysoko nad pustym polem: wszystkie w locie
    expect(baked.length).toBe(0); // żaden nie wtopiony w powietrzu
    expect(solid(f)).toBe(0);
    expect(sys.count).toBe(18); // kawałki w locie nie znikają
  });
  it("45 kawałków w locie: żaden nie rozsypuje się w pył ani nie zostaje w świecie (D2: ciało w ruchu nie znika)", () => {
    const f = new DensityField(400, 300, 160, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const dissolved: number[] = [];
    sys.onDissolve = (_at, mass) => dissolved.push(mass);
    for (let i = 0; i < 45; i++) sys.add(brick(0.5 + (i % 30) * 0.3, 6 + Math.floor(i / 30)));
    expect(dissolved.length).toBe(0);
    expect(sys.count).toBe(45);
    expect(solid(f)).toBe(0);
  });
  it("leżące kawałki zasypiają jako ciała i nie są wtapiane w pole (D1)", () => {
    const f = new DensityField(400, 300, 160, CELL);
    f.fillBox(0, 0, 0, 400, 20, 160, "soil");
    let baked = 0;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => baked++);
    for (let i = 0; i < 6; i++) sys.add(brick(1 + i * 0.6, 20 * CELL + 0.05));
    for (let i = 0; i < 12 * 60; i++) sys.update(1 / 60);
    expect(baked).toBe(0);
    expect(sys.count).toBe(6);
    expect(sys.activeCount).toBe(0);
  });
  it("odłamek leżący na materiale, który zniknął, znowu spada zamiast wisieć", () => {
    const f = new DensityField(200, 100, 200, CELL);
    f.fillBox(0, 0, 0, 200, 10, 200, "soil");
    let rnd = 0;
    const deb = new DebrisSystem(new THREE.Scene(), (p) => f.sample(p.x, p.y, p.z) >= ISO, () => (rnd = (rnd * 16807 + 1) % 2147483647) / 2147483647);
    const surface = 10 * CELL;
    deb.burst(new THREE.Vector3(2, surface + 0.01, 2), new THREE.Vector3(0, 1, 0), debrisSpec("crumble"), [0.5, 0.5, 0.5], 6000);
    for (let i = 0; i < 40; i++) deb.update(1 / 60); // odłamki lądują i leżą (życie 1,4–2,6 s)
    const lying = () => deb.positions().filter((p) => Math.abs(p.y - surface) < 0.04).length;
    expect(lying()).toBeGreaterThan(3);
    for (let k = 0; k < 200; k++) for (let j = 0; j < 10; j++) for (let i = 0; i < 200; i++) f.density[f.idx(i, j, k)] = 0; // grunt znika
    for (let i = 0; i < 24; i++) deb.update(1 / 60); // kontrola co 8 klatek + chwila spadania
    expect(lying()).toBe(0);
  });
});

describe("kłęby pyłu i dymu a ściany", () => {
  const wallField = () => {
    const f = new DensityField(200, 100, 200, CELL);
    f.fillBox(80, 0, 0, 200, 100, 200, "concrete"); // ściana od x = 2,0 m
    f.fillBox(0, 60, 0, 80, 100, 200, "concrete"); // sufit od y = 1,5 m
    return f;
  };
  it("kłęby wyrzucone w ścianę i w sufit nie wchodzą w materiał", () => {
    const f = wallField();
    let rnd = 0;
    const dust = new DustSystem(new THREE.Scene(), (p) => f.sample(p.x, p.y, p.z) >= ISO, () => (rnd = (rnd * 16807 + 1) % 2147483647) / 2147483647);
    dust.smoke(new THREE.Vector3(1.9, 1.0, 2), new THREE.Vector3(1, 0, 0), 80, 0.9); // dym w ścianę, potem unosi się pod sufit
    dust.dust(new THREE.Vector3(1.9, 1.0, 2), new THREE.Vector3(1, 0.3, 0), 60, 0.6, [0.6, 0.6, 0.6]);
    let maxX = 0, maxY = 0;
    for (let i = 0; i < 100; i++) {
      dust.update(1 / 60);
      for (const p of dust.positions()) { maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    }
    expect(dust.count).toBeGreaterThan(0); // po 1,7 s kłęby jeszcze żyją
    expect(maxX).toBeLessThan(2.0 + 0.03); // ściana od 2,0 m
    expect(maxY).toBeLessThan(1.5 + 0.03); // sufit od 1,5 m
  });
  it("w otwartej przestrzeni dym unosi się, a pył opada wolniej niż odłamki", () => {
    const f = new DensityField(40, 40, 40, CELL);
    let rnd = 0;
    const dust = new DustSystem(new THREE.Scene(), (p) => f.sample(p.x, p.y, p.z) >= ISO, () => (rnd = (rnd * 16807 + 1) % 2147483647) / 2147483647);
    dust.smoke(new THREE.Vector3(0.5, 0.5, 0.5), new THREE.Vector3(0, 0, 1), 60, 0.9);
    const mean = () => dust.positions().reduce((a, p) => a + p.y, 0) / dust.positions().length;
    const y0 = mean();
    for (let i = 0; i < 90; i++) dust.update(1 / 60);
    expect(mean()).toBeGreaterThan(y0 + 0.3);
  });
});

describe("duże kawałki", () => {
  it("płyta oparta o ścianę (nie leży płasko) zostaje ciałem: nie znika i nie przykleja się do ściany", () => {
    const f = new DensityField(300, 200, 200, CELL);
    f.fillBox(0, 0, 0, 300, 20, 200, "soil");
    f.fillBox(100, 20, 0, 108, 100, 200, "concrete"); // ściana
    let baked = 0, dissolved = 0;
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => baked++);
    sys.onDissolve = () => dissolved++;
    // Płyta oparta o ścianę pod kątem: dolna krawędź na gruncie, górna na ścianie.
    const mini = new DensityField(16, 48, 48, CELL);
    mini.fillBox(2, 2, 2, 10, 42, 42, "concrete"); // 0,2 × 1 × 1 m, 480 kg
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 100 * CELL - 0.5 - fr.comLocal.x, y: 20 * CELL + 0.4 - fr.comLocal.y, z: 2 - fr.comLocal.z };
    sys.add(fr);
    const body = (sys as unknown as { bodies: Array<{ q: THREE.Quaternion; pos: THREE.Vector3 }> }).bodies[0]!;
    // Pochylona ok. 57° od pionu w stronę ściany: stabilna dzięki ścianie, ale środek masy poza podparciem od dołu.
    body.q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.0);
    body.pos.set(100 * CELL - 0.45, 20 * CELL + 0.36, 2);
    let asleepFrames = 0;
    for (let i = 0; i < 30 * 60; i++) {
      sys.update(1 / 60);
      if (i > 6 * 60 && sys.debugInfo()[0]?.asleep) asleepFrames++;
    }
    expect(asleepFrames).toBeGreaterThan(0.5 * 24 * 60); // leżąca płyta śpi (co 0,1 s tania kontrola podpory, bez kroku fizyki)
    expect(dissolved).toBe(0);
    expect(baked).toBe(0); // trzyma ją tarcie i ściana, nie spoiwo: wtopiona wisiałaby przyspawana do ściany
    expect((sys as unknown as { bodies: unknown[] }).bodies.length).toBe(1);
  });
});

describe("diagnostyka wiszącego materiału", () => {
  it("hangingComponents znajduje bryłę bez połączenia z gruntem, a nie ruszy tej na gruncie", async () => {
    const { DensityField } = await import("../src/world/field");
    const { hangingComponents } = await import("../src/world/detach");
    const f = new DensityField(60, 60, 60, 0.05);
    f.fillBox(0, 0, 0, 59, 1, 59, "concrete"); // grunt
    f.fillBox(10, 2, 10, 20, 12, 20, "concrete"); // stoi na gruncie
    f.fillBox(30, 30, 30, 36, 34, 36, "brick"); // wisi w powietrzu
    const hang = hangingComponents(f, { i0: 0, j0: 0, k0: 0, i1: 59, j1: 59, k1: 59 }, 0);
    expect(hang.length).toBe(1);
    expect(hang[0]!.points).toBeGreaterThan(100);
    expect(hang[0]!.center.y).toBeGreaterThan(1.4);
    // Wycięcie tych węzłów tym samym mechanizmem co oderwany kawałek zostawia pole bez wiszącego materiału.
    const { detachPoints } = await import("../src/world/detach");
    const r = detachPoints(f, hang[0]!.nodes, new Map([...(await import("../src/core")).materialMap()]));
    expect(r.kind).toBe("fragment");
    expect(hangingComponents(f, { i0: 0, j0: 0, k0: 0, i1: 59, j1: 59, k1: 59 }, 0).length).toBe(0);
  });
  // Zgłoszenie 2026-12-23 (logs/ 08:51, „57593 węzłów bez połączenia z gruntem” po zerwaniu desek dachu): okno audytu po panelu dachu obejmowało tylko
  // górę domku (j od 102), a składowa dotykająca dolnej ściany okna nie była uznana za zakotwioną. Dach z górą ścian (stojących na gruncie poniżej
  // okna) był wycinany jako spadające ciało.
  it("bryła wychodząca poza dolną ścianę okna nie jest wisząca (ciągnie się do gruntu poza oknem)", async () => {
    const { DensityField } = await import("../src/world/field");
    const { hangingComponents } = await import("../src/world/detach");
    const f = new DensityField(60, 60, 60, 0.05);
    f.fillBox(0, 0, 0, 59, 1, 59, "concrete"); // grunt
    f.fillBox(10, 2, 10, 14, 40, 30, "brick"); // ściana do j = 39
    f.fillBox(10, 40, 10, 40, 42, 30, "wood"); // dach oparty na ścianie, wspornikiem w bok
    expect(hangingComponents(f, { i0: 5, j0: 36, k0: 5, i1: 45, j1: 45, k1: 35 }, 0)).toEqual([]);
  });
});

describe("inspectSolid", () => {
  it("odróżnia cegłę na grubym połączeniu od trzymanej strzępem: erozja odcina tylko tę drugą", async () => {
    const { DensityField } = await import("../src/world/field");
    const { inspectSolid } = await import("../src/world/detach");
    const f = new DensityField(100, 60, 60, 0.025);
    f.fillBox(0, 0, 0, 99, 1, 59, "concrete");
    f.fillBox(10, 2, 10, 30, 40, 14, "concrete"); // ściana
    f.fillBox(31, 20, 10, 40, 25, 14, "brick"); // cegła przylegająca całą ścianą 6×5 węzłów
    f.fillBox(60, 2, 10, 80, 40, 14, "concrete"); // druga ściana
    f.fillBox(81, 20, 12, 90, 25, 13, "brick"); // cegła o grubości jednego rzędu węzłów, dotyka ściany krawędzią
    const thick = inspectSolid(f, { x: 36 * 0.025, y: 22 * 0.025, z: 12 * 0.025 }, 25)!;
    const thin = inspectSolid(f, { x: 86 * 0.025, y: 22 * 0.025, z: 12 * 0.025 }, 25)!;
    expect(thick.eroded[0]!.survivors).toBeGreaterThan(0);
    expect(thin.eroded[0]!.survivors).toBe(0); // mostek 1 węzła znika po pierwszej erozji
  });

  it("hangingComponentsGen oddaje sterowanie w plastrach i daje ten sam wynik co wersja jednorazowa", async () => {
    const { DensityField } = await import("../src/world/field");
    const { hangingComponents, hangingComponentsGen } = await import("../src/world/detach");
    const f = new DensityField(120, 80, 120, 0.05);
    f.fillBox(0, 0, 0, 119, 1, 119, "concrete");
    f.fillBox(10, 2, 10, 90, 40, 90, "concrete"); // duża bryła na gruncie: zalewka dłuższa niż jeden plaster
    f.fillBox(30, 50, 30, 36, 54, 36, "brick");
    const b = { i0: 0, j0: 0, k0: 0, i1: 119, j1: 79, k1: 119 };
    const g = hangingComponentsGen(f, b, 0);
    let yields = 0, r = g.next();
    while (!r.done) { yields++; r = g.next(); }
    expect(yields).toBeGreaterThan(3);
    expect(r.value.length).toBe(1);
    expect(r.value[0]!.points).toBe(hangingComponents(f, b, 0)[0]!.points);
  });

  it("wycięcie z listy węzłów, które zdążyły zniknąć, nie zwraca materiału 0 ani nie podwaja masy", async () => {
    const { DensityField } = await import("../src/world/field");
    const { hangingComponents, detachPoints } = await import("../src/world/detach");
    const { materialMap } = await import("../src/core");
    const mats = materialMap();
    const f = new DensityField(60, 60, 60, 0.05);
    f.fillBox(0, 0, 0, 59, 1, 59, "concrete");
    f.fillBox(30, 30, 30, 38, 36, 38, "brick"); // wisi w powietrzu
    const b = { i0: 0, j0: 0, k0: 0, i1: 59, j1: 59, k1: 59 };
    const nodes = hangingComponents(f, b, 0)[0]!.nodes;
    const first = detachPoints(f, nodes, mats);
    expect(first.kind).toBe("fragment");
    // Ta sama lista po wycięciu (np. drugie wycinanie w toku): nic już nie ma, więc nic nie powstaje.
    const again = detachPoints(f, nodes, mats);
    expect(again.kind).toBe("dust");
    if (again.kind === "dust") { expect(again.points).toBe(0); expect(again.materialIdx).toBe(0); }
    // Lista, z której połowę usunięto w międzyczasie: wycinamy tylko to, co zostało.
    f.fillBox(30, 30, 30, 38, 36, 38, "brick");
    const half = nodes.slice(0, nodes.length >> 1);
    for (const n of nodes.slice(nodes.length >> 1)) { f.density[n] = 0; f.material[n] = 0; }
    const part = detachPoints(f, nodes, mats);
    if (part.kind === "fragment" && first.kind === "fragment") expect(part.fragment.mass).toBeLessThan(first.fragment.mass);
    expect(half.length).toBeGreaterThan(0);
  });
});
