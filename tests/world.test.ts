import { buildBrickWall } from "../src/world/builders";
import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { applyImpact, applyTrace } from "../src/world/damage";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";
import { buildRangeLab } from "../src/world/scene";
import { CHUNK, meshChunk, type MeshData } from "../src/world/surfaceNets";

const CELL = 0.05;

function wallField(thickCells: number, mat = "concrete"): DensityField {
  const f = new DensityField(64, 48, 64, CELL);
  f.fillBox(4, 4, 30, 60, 44, 30 + thickCells, mat);
  return f;
}

function meshAll(f: DensityField): MeshData[] {
  const out: MeshData[] = [];
  for (let cz = 0; cz < Math.ceil(f.nz / CHUNK); cz++)
    for (let cy = 0; cy < Math.ceil(f.ny / CHUNK); cy++)
      for (let cx = 0; cx < Math.ceil(f.nx / CHUNK); cx++) {
        const m = meshChunk(f, cx, cy, cz);
        if (m) out.push(m);
      }
  return out;
}

/** Zlicza krawędzie trójkątów po pozycjach wierzchołków (łączy chunki). */
function edgeUse(meshes: MeshData[]): Map<string, number> {
  const key = (m: MeshData, i: number) =>
    [0, 1, 2].map((a) => Math.round(m.positions[i * 3 + a]! * 1e4)).join(",");
  const edges = new Map<string, number>();
  for (const m of meshes)
    for (let t = 0; t < m.indices.length; t += 3) {
      const v = [m.indices[t]!, m.indices[t + 1]!, m.indices[t + 2]!];
      for (let e = 0; e < 3; e++) {
        const a = key(m, v[e]!);
        const b = key(m, v[(e + 1) % 3]!);
        const k = a < b ? `${a}|${b}` : `${b}|${a}`;
        edges.set(k, (edges.get(k) ?? 0) + 1);
      }
    }
  return edges;
}

function sphereField(cx: number, cy: number, cz: number, rCells: number): DensityField {
  const f = new DensityField(CHUNK * 3, CHUNK * 3, CHUNK * 3, CELL);
  f.fillBox(1, 1, 1, 2, 2, 2, "concrete"); // żeby materiał istniał
  f.density.fill(0);
  f.material.fill(0);
  // Pole gęstości kuli (gładkie, jak po wygryzaniu) o promieniu rCells.
  for (let k = 0; k < f.nz; k++)
    for (let j = 0; j < f.ny; j++)
      for (let i = 0; i < f.nx; i++) {
        const d = Math.hypot(i - cx, j - cy, k - cz);
        const v = Math.min(1, Math.max(0, 0.5 - (d - rCells)));
        const n = f.idx(i, j, k);
        f.density[n] = v;
        if (v > 0) f.material[n] = 3;
      }
  return f;
}

describe("Surface Nets", () => {
  it("kula na styku ośmiu chunków jest szczelna (brak szwów i dziur)", () => {
    const f = sphereField(CHUNK, CHUNK, CHUNK, 9.3); // środek na granicy ośmiu chunków; promień bez remisów na progu ISO
    const meshes = meshAll(f);
    expect(meshes.length).toBeGreaterThanOrEqual(8);
    const edges = edgeUse(meshes);
    const bad = [...edges.values()].filter((n) => n !== 2).length;
    expect(bad).toBe(0);
  });

  it("wierzchołki leżą na powierzchni kuli, a normalne wskazują na zewnątrz", () => {
    const f = sphereField(CHUNK * 1.5, CHUNK * 1.5, CHUNK * 1.5, 10.3);
    const [m] = meshAll(f);
    const c = CHUNK * 1.5 * CELL;
    let maxErr = 0;
    let minDot = 1;
    const meshes = meshAll(f);
    for (const mm of meshes)
      for (let v = 0; v < mm.positions.length / 3; v++) {
        const x = mm.positions[v * 3]! - c;
        const y = mm.positions[v * 3 + 1]! - c;
        const z = mm.positions[v * 3 + 2]! - c;
        const r = Math.hypot(x, y, z);
        maxErr = Math.max(maxErr, Math.abs(r - 10.3 * CELL));
        const dot = (x * mm.normals[v * 3]! + y * mm.normals[v * 3 + 1]! + z * mm.normals[v * 3 + 2]!) / r;
        minDot = Math.min(minDot, dot);
      }
    expect(m).toBeDefined();
    expect(maxErr).toBeLessThan(CELL * 0.2);
    expect(minDot).toBeGreaterThan(0.9);
  });

  it("kolejność trójkątów zgadza się z normalnymi (zwrócone na zewnątrz)", () => {
    const f = sphereField(CHUNK * 1.5, CHUNK * 1.5, CHUNK * 1.5, 10.3);
    const c = CHUNK * 1.5 * CELL;
    let good = 0;
    let total = 0;
    for (const m of meshAll(f))
      for (let t = 0; t < m.indices.length; t += 3) {
        const p = [0, 1, 2].map((q) => {
          const i = m.indices[t + q]!;
          return [m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!];
        }) as number[][];
        const u = [p[1]![0]! - p[0]![0]!, p[1]![1]! - p[0]![1]!, p[1]![2]! - p[0]![2]!];
        const w = [p[2]![0]! - p[0]![0]!, p[2]![1]! - p[0]![1]!, p[2]![2]! - p[0]![2]!];
        const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
        const out = [p[0]![0]! - c, p[0]![1]! - c, p[0]![2]! - c];
        total++;
        if (n[0]! * out[0]! + n[1]! * out[1]! + n[2]! * out[2]! > 0) good++;
      }
    expect(good / total).toBe(1);
  });

  it("płaska ściana daje płaskie ściany siatki", () => {
    const f = wallField(6);
    const ys = new Set<number>();
    const zs: number[] = [];
    for (const m of meshAll(f))
      for (let v = 0; v < m.positions.length / 3; v++) {
        const x = m.positions[v * 3]!;
        const z = m.positions[v * 3 + 2]!;
        if (x > 0.5 && x < 2.5 && m.normals[v * 3 + 2]! < -0.99) zs.push(z);
        ys.add(z);
      }
    expect(zs.length).toBeGreaterThan(10);
    expect(Math.max(...zs) - Math.min(...zs)).toBeLessThan(1e-4);
  });

  it("pusty i w pełni pełny chunk nie generuje siatki", () => {
    const n = CHUNK * 4;
    const f = new DensityField(n, n, n, CELL);
    expect(meshChunk(f, 1, 1, 1)).toBeNull();
    f.fillBox(0, 0, 0, n, n, n, "concrete");
    expect(meshChunk(f, 1, 1, 1)).toBeNull();
  });
});

describe("raycast po polu gęstości", () => {
  it("mierzy grubość ściany z dokładnością poniżej komórki", () => {
    for (const cells of [1, 2, 4, 6]) {
      const w = new FieldWorld(wallField(cells));
      const hit = w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)!;
      expect(hit).not.toBeNull();
      expect(hit.thickness).toBeCloseTo(cells * CELL, 2);
      expect(hit.materialId).toBe("concrete");
      expect(hit.normal.z).toBeLessThan(-0.95);
      expect(hit.point.z).toBeCloseTo(30 * CELL - CELL / 2, 2);
    }
  });

  it("grubość rośnie przy ukośnym trafieniu", () => {
    const w = new FieldWorld(wallField(4));
    const dir = { x: Math.sin(Math.PI / 6), y: 0, z: Math.cos(Math.PI / 6) };
    const hit = w.raycast(v3(1.0, 1.2, 0.5), dir, 10)!;
    expect(hit.thickness).toBeCloseTo((4 * CELL) / Math.cos(Math.PI / 6), 1);
  });

  it("chybienie zwraca null, a promień krótszy niż dystans też", () => {
    const w = new FieldWorld(wallField(4));
    expect(w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, -1), 10)).toBeNull();
    expect(w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 0.5)).toBeNull();
  });

  it("wygryziony krater zmniejsza grubość i przesuwa punkt wejścia", () => {
    const f = wallField(6);
    const w = new FieldWorld(f);
    const before = w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)!;
    f.carveSphere(1.5, 1.2, before.point.z + 0.02, 0.1);
    const after = w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)!;
    expect(after.thickness).toBeLessThan(before.thickness - 0.05);
    expect(after.distance).toBeGreaterThan(before.distance + 0.05);
  });
});

describe("destrukcja od strzału", () => {
  const shoot = (f: DensityField, ammoId: string, seed = 1) => {
    const ammo = getAmmo(ammoId);
    const bullet = createBullet(ammo, v3(1.5, 1.2, 0.5), v3(0, 0, 1), ammo.muzzleVelocityMs);
    const materials = materialMap();
    const trace = simulateShot(new FieldWorld(f), ammo, bullet, { rng: createRng(seed), materials, maxTime: 0.2 });
    return { trace, materials };
  };

  it("5.56 FMJ przebija 10 cm drewna, nie przebija 30 cm betonu", () => {
    const wood = shoot(wallField(2, "wood"), "556_fmj");
    const concrete = shoot(wallField(6, "concrete"), "556_fmj");
    const w = wood.trace.events.find((e) => e.kind === "impact");
    const c = concrete.trace.events.find((e) => e.kind === "impact");
    expect(w?.kind === "impact" && w.result.outcome).toBe("penetrate");
    expect(c?.kind === "impact" && c.result.outcome).toBe("stop");
  });

  it("strzał zostawia dziurę: po przebiciu promień przechodzi na wylot", () => {
    const f = wallField(2, "wood");
    const { trace, materials } = shoot(f, "556_fmj");
    const dirty = applyTrace(f, trace.events, materials);
    expect(dirty).not.toBeNull();
    const w = new FieldWorld(f);
    expect(w.raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)).toBeNull();
  });

  it("zatrzymany pocisk robi krater, ale nie dziurę na wylot", () => {
    const f = wallField(6, "concrete");
    const before = new FieldWorld(f).raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)!;
    const { trace, materials } = shoot(f, "556_fmj");
    applyTrace(f, trace.events, materials);
    const after = new FieldWorld(f).raycast(v3(1.5, 1.2, 0.5), v3(0, 0, 1), 10)!;
    expect(after).not.toBeNull();
    expect(after.thickness).toBeLessThan(before.thickness);
    expect(after.thickness).toBeGreaterThan(0);
  });

  it("dirty bounds obejmują zmienione punkty i mieszczą się w siatce", () => {
    const f = wallField(2, "wood");
    const { trace, materials } = shoot(f, "556_fmj");
    const b = applyTrace(f, trace.events, materials)!;
    expect(b.i0).toBeGreaterThanOrEqual(0);
    expect(b.i1).toBeLessThan(f.nx);
    expect(b.k1).toBeGreaterThan(b.k0);
  });
});

describe("deformacja bez przebicia", () => {
  const shootInto = (f: DensityField, ammoId: string) => {
    const ammo = getAmmo(ammoId);
    const bullet = createBullet(ammo, v3(1.5, 1.2, 0.5), v3(0, 0, 1), ammo.muzzleVelocityMs);
    const materials = materialMap();
    const trace = simulateShot(new FieldWorld(f), ammo, bullet, { rng: createRng(1), materials, maxTime: 0.2 });
    const dirty = applyTrace(f, trace.events, materials);
    const first = trace.events.find((e) => e.kind === "impact");
    return { dirty, outcome: first?.kind === "impact" ? first.result.outcome : null };
  };
  const fromBehind = (f: DensityField, x = 1.5, y = 1.2) => new FieldWorld(f).raycast(v3(x, y, 3.0), v3(0, 0, -1), 10);
  const fromFront = (f: DensityField, x = 1.5, y = 1.2) => new FieldWorld(f).raycast(v3(x, y, 0.5), v3(0, 0, 1), 10);

  it("stal: zatrzymany pocisk wybrzusza tylną powierzchnię (materiał plastyczny)", () => {
    const f = wallField(1, "steel"); // 5 cm
    const backZ = 31 * CELL - CELL / 2;
    const before = fromBehind(f)!;
    expect(before.point.z).toBeCloseTo(backZ, 2);
    const { outcome } = shootInto(f, "762_ap");
    expect(outcome).toBe("stop");
    const after = fromBehind(f)!;
    expect(after.point.z).toBeGreaterThan(backZ + 0.005); // powierzchnia wyrosła ku tyłowi
    expect(fromFront(f)).not.toBeNull();
  });

  it("beton: zatrzymany pocisk odpryskuje tył, ale nie przebija ściany", () => {
    const f = wallField(3, "concrete"); // 7,5 cm: 5.56 wchodzi na ~6–7 cm (Poncelet), więc ściana jest tuż nad głębokością zatrzymania i tył odpryskuje (grubsza: bez odprysku)
    const backZ = 33 * CELL - CELL / 2;
    const { outcome } = shootInto(f, "762_fmj");
    expect(outcome).toBe("stop");
    const back = fromBehind(f)!;
    expect(back.point.z).toBeLessThan(backZ - 0.001); // krater od tyłu (ograniczony resztką ściany 0,8·(T − głębokość))
    const front = fromFront(f)!;
    expect(front.thickness).toBeGreaterThan(0.02); // nadal jest lita bryła – brak przebicia
    expect(back.point.z).toBeGreaterThan(front.point.z); // krater tylny nie zszedł przed krater przedni
  });

  it("gruba ściana: brak efektu na tylnej stronie", () => {
    const f = wallField(20, "concrete"); // 1 m
    const backZ = 50 * CELL - CELL / 2;
    shootInto(f, "556_fmj");
    expect(fromBehind(f)!.point.z).toBeCloseTo(backZ, 3);
  });

  it("wgłębienie od przodu jest okrągłe (głębokość zależy od promienia, nie od kierunku)", () => {
    const f = wallField(4, "steel"); // 20 cm stali
    shootInto(f, "762_ap");
    const r = 0.05;
    const d = (dx: number, dy: number) => fromFront(f, 1.5 + dx, 1.2 + dy)!.distance;
    const axis = [d(r, 0), d(-r, 0), d(0, r), d(0, -r)];
    const diag = [d(r / Math.SQRT2, r / Math.SQRT2), d(-r / Math.SQRT2, r / Math.SQRT2), d(r / Math.SQRT2, -r / Math.SQRT2)];
    const all = [...axis, ...diag];
    expect(Math.max(...all) - Math.min(...all)).toBeLessThan(CELL * 0.5);
    expect(d(0, 0)).toBeGreaterThan(d(0.4, 0) + 0.003); // środek głębszy niż daleki brzeg
  });
});

describe("wygięcie plastyczne (warp)", () => {
  it("strzały w stalową ścianę poligonu nie zostawiają punktów pełnych bez materiału (indeks 0 łamał kruszenie i zabijał grę)", () => {
    const field = buildRangeLab();
    const w = new FieldWorld(field);
    const rng = createRng(11);
    const x0 = 0.6 + 3 * 2.5; // stalowa płyta 5 cm: slot 3 poligonu (jak w scene.ts)
    for (const id of ["9x19_fmj", "556_fmj", "762_fmj", "12ga_slug"]) {
      const ammo = getAmmo(id);
      for (let s = 0; s < 12; s++) {
        const x = x0 + 0.1 + rng() * 1.8, y = 0.5 + rng() * 2.2;
        const t = simulateShot(w, ammo, createBullet(ammo, v3(x, y, 0.5), v3(0, 0, 1), ammo.muzzleVelocityMs), { rng: createRng(s + 1), materials: materialMap(), maxTime: 0.5, maxEvents: 8 });
        for (const e of t.events) if (e.kind === "impact") applyImpact(field, e, materialMap());
      }
    }
    let bare = 0;
    for (let n = 0; n < field.density.length; n++) if (field.density[n]! >= 0.5 && field.material[n] === 0) bare++;
    expect(bare).toBe(0);
  });
});

describe("scalanie płaskich czworokątów (mergeFlat)", () => {
  function stats(m: MeshData) {
    let area = 0, wrong = 0;
    const p = m.positions, n = m.normals;
    for (let t = 0; t < m.indices.length; t += 3) {
      const a = m.indices[t]!, b = m.indices[t + 1]!, c = m.indices[t + 2]!;
      const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
      const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      area += 0.5 * Math.hypot(cx, cy, cz);
      if (cx * n[a * 3]! + cy * n[a * 3 + 1]! + cz * n[a * 3 + 2]! < 0) wrong++;
    }
    return { area, wrong, tris: m.indices.length / 3 };
  }
  it("pole powierzchni i zwrot trójkątów są zachowane, a liczba trójkątów na płaskim terenie spada wielokrotnie", () => {
    const f = new DensityField(96, 48, 96, CELL);
    f.fillBox(0, 0, 0, 96, 8, 96, "soil"); // płaski teren
    f.fillBox(20, 8, 20, 60, 40, 28, "concrete"); // ściana
    f.carveSphere(40 * CELL, 8 * CELL, 60 * CELL, 0.3); // krater (nieregularna powierzchnia zostaje bez zmian)
    let plain = { area: 0, wrong: 0, tris: 0 }, merged = { area: 0, wrong: 0, tris: 0 };
    for (let cz = 0; cz < 3; cz++) for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 3; cx++) {
      const a = meshChunk(f, cx, cy, cz), b = meshChunk(f, cx, cy, cz, { mergeFlat: true });
      if (a) { const s = stats(a); plain = { area: plain.area + s.area, wrong: plain.wrong + s.wrong, tris: plain.tris + s.tris }; }
      if (b) { const s = stats(b); merged = { area: merged.area + s.area, wrong: merged.wrong + s.wrong, tris: merged.tris + s.tris }; }
    }
    expect(merged.area).toBeCloseTo(plain.area, 3);
    expect(merged.wrong).toBe(plain.wrong);
    expect(merged.tris).toBeLessThan(plain.tris / 4);
  });
  it("mur z cegieł: rowki spoin scalone w pasy bez zmiany kształtu (to samo pole i zwrot), bez nieużywanych wierzchołków; pęknięcia zostają w pełnej siatce", () => {
    const f = new DensityField(96, 64, 32, CELL);
    buildBrickWall(f, 4, 0, 10, 88, 60, 10);
    const sum = () => {
      const plain = { area: 0, wrong: 0, tris: 0 }, merged = { area: 0, wrong: 0, tris: 0 };
      for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 3; cx++) for (const [o, opt] of [[plain, {}], [merged, { mergeFlat: true }]] as const) {
        const m = meshChunk(f, cx, cy, 0, opt);
        if (!m) continue;
        const s = stats(m);
        o.area += s.area; o.wrong += s.wrong; o.tris += s.tris;
        if (o === merged) expect(new Set(m.indices).size).toBe(m.mats.length);
      }
      return { plain, merged };
    };
    const a = sum();
    expect(a.merged.area).toBeCloseTo(a.plain.area, 4);
    expect(a.merged.wrong).toBe(a.plain.wrong);
    expect(a.merged.tris).toBeLessThan(a.plain.tris * 0.55); // dwa licowe boki; krawędzie i styki spoin zostają
    f.carveSphere(48 * CELL, 30 * CELL, 10 * CELL, 0.2);
    const b = sum();
    expect(b.merged.area).toBeCloseTo(b.plain.area, 4);
    expect(b.merged.wrong).toBe(b.plain.wrong);
  });
});

describe("siatka: pęknięte szkło obok niskiej gęstości (regresja NaN)", () => {
  it("wierzchołki mają skończone pozycje, gdy węzeł szklany i sąsiedni niszklany mają tę samą gęstość 0,45", () => {
    const f = new DensityField(40, 40, 40, CELL);
    f.fillBox(10, 10, 10, 20, 20, 20, "concrete");
    f.fillBox(20, 10, 10, 30, 20, 20, "glass");
    for (let k = 10; k < 20; k++) for (let j = 10; j < 20; j++) { f.density[f.idx(19, j, k)] = 0.45; f.density[f.idx(20, j, k)] = 0.45; f.density[f.idx(18, j, k)] = 0.45; }
    const m = meshChunk(f, 0, 0, 0);
    expect(m).not.toBeNull();
    for (const a of [m!.positions, m!.normals]) for (const v of a) expect(Number.isFinite(v)).toBe(true);
  });
});
