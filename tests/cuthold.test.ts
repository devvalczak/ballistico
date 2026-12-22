import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { materialMap } from "../src/core";
import { ChunkManager } from "../src/render/chunks";
import { FragmentSystem } from "../src/render/fragments";
import { detachFloating, fragmentFromField } from "../src/world/detach";
import { DensityField } from "../src/world/field";
import { CELL } from "../src/world/scene";

// D4/D5 (docs/DEBRIS-ANALYSIS.md 2.1–2.2): materiał kawałka nigdy nie znika jednocześnie z siatki świata i z ciał.
const mats = materialMap();

describe("wycięcie atomowe (D4) i ciało zawsze z siatką (D5)", () => {
  it("chunk z oczekującym wycięciem zachowuje starą siatkę, dopóki blokada nie zostanie zdjęta", () => {
    const f = new DensityField(64, 64, 64, CELL);
    f.fillBox(0, 0, 0, 64, 4, 64, "concrete"); // grunt
    f.fillBox(20, 20, 20, 30, 30, 30, "brick"); // bryła w powietrzu
    const chunks = new ChunkManager(f, new THREE.MeshBasicMaterial());
    chunks.markAll();
    chunks.rebuildDirty();
    const before = chunks.triangles;
    const res = detachFloating(f, { i0: 0, j0: 0, k0: 0, i1: 63, j1: 63, k1: 63 }, mats);
    expect(res.length).toBe(1);
    const r = res[0]!;
    const tok = chunks.hold(r.bounds); // wycięte z pola, ciała jeszcze nie ma
    chunks.markBounds(r.bounds);
    chunks.rebuildDirty();
    expect(chunks.triangles).toBe(before); // stara siatka: bryła nadal widoczna
    chunks.release(tok);
    chunks.rebuildDirty();
    expect(chunks.triangles).toBeLessThan(before); // po utworzeniu ciała chunk pokazuje dziurę
  });

  it("ciało o dużym polu (siatka w plastrach) stoi w miejscu do odbioru siatki, potem spada; whenMeshed woła się po siatce", () => {
    const f = new DensityField(200, 120, 60, CELL);
    f.fillBox(1, 1, 1, 199, 10, 59, "concrete");
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(170, 104, 12, CELL); // > DEFER_MESH_CELLS (120 tys.)
    mini.fillBox(1, 1, 1, 169, 103, 11, "concrete");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 0.3, y: 1.0, z: 0.3 };
    sys.add(fr, new THREE.Vector3(0, 0, 2));
    const id = sys.lastAddedId!;
    let meshed = false;
    sys.whenMeshed(id, () => { meshed = true; });
    const y0 = sys.debugInfo()[0]!.com.y;
    sys.update(1 / 60);
    if (!meshed) expect(sys.debugInfo()[0]!.com.y).toBe(y0); // czeka na siatkę w miejscu materiału
    for (let i = 0; i < 600 && !meshed; i++) sys.update(1 / 60);
    expect(meshed).toBe(true);
    const yMeshed = sys.debugInfo()[0]!.com.y;
    for (let i = 0; i < 20; i++) sys.update(1 / 60);
    expect(sys.debugInfo()[0]!.com.y).toBeLessThan(yMeshed - 0.01); // po odbiorze siatki spada
  });

  it("ciało usunięte przed odbiorem siatki zdejmuje blokadę (whenMeshed woła się przy usunięciu)", () => {
    const f = new DensityField(40, 40, 40, CELL);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    const mini = new DensityField(170, 104, 12, CELL);
    mini.fillBox(1, 1, 1, 169, 103, 11, "concrete");
    const fr = fragmentFromField(mini, mats);
    fr.origin = { x: 0, y: 1, z: 0 };
    sys.add(fr);
    let called = 0;
    sys.whenMeshed(sys.lastAddedId!, () => called++);
    sys.clear();
    expect(called).toBe(1);
  });

  it("blokady wygasają każda osobno: świeża blokada trzyma chunk, choć starsza na tym samym chunku już wygasła", () => {
    const f = new DensityField(64, 64, 64, CELL);
    f.fillBox(0, 0, 0, 64, 4, 64, "concrete");
    f.fillBox(20, 20, 20, 30, 30, 30, "brick");
    const chunks = new ChunkManager(f, new THREE.MeshBasicMaterial());
    chunks.markAll();
    chunks.rebuildDirty();
    const before = chunks.triangles;
    const res = detachFloating(f, { i0: 0, j0: 0, k0: 0, i1: 63, j1: 63, k1: 63 }, mats);
    let now = 1000;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => now);
    let expired = 0;
    chunks.onHoldExpired = () => expired++;
    const keys = chunks.hold(res[0]!.bounds); // stara blokada (zgubione zadanie)
    now += 9000;
    chunks.hold(res[0]!.bounds); // świeże wycięcie w tym samym miejscu
    now += 2000; // stara ma 11 s, świeża 2 s
    chunks.markBounds(res[0]!.bounds);
    chunks.rebuildDirty();
    spy.mockRestore();
    expect(expired).toBe(keys.length); // wygasła tylko stara blokada (po jednej na każdy jej chunk)
    expect(chunks.held).toBeGreaterThan(0);
    expect(chunks.triangles).toBe(before); // świeża blokada nadal pokazuje starą siatkę
  });
});

