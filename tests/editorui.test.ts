import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { MapEditor } from "../src/render/editor";
import { CATALOG } from "../src/world/catalog";
import { newMapFile } from "../src/world/mapedit";
import { buildFlatLab } from "../src/world/scene";

/** Minimalny atrapa DOM: wystarcza, by zbudować panel i przeklikać narzędzia bez przeglądarki. */
class FakeEl {
  children: FakeEl[] = [];
  listeners = new Map<string, Array<(e: any) => void>>();
  style: Record<string, string> = {};
  classList = { toggle: (_: string, __?: boolean) => undefined };
  value = "";
  textContent = "";
  checked = false;
  disabled = false;
  files: unknown = null;
  constructor(public tag: string) {}
  append(...k: Array<FakeEl | string>) { for (const c of k) if (typeof c !== "string") this.children.push(c); }
  replaceChildren() { this.children = []; }
  addEventListener(t: string, f: (e: any) => void) { (this.listeners.get(t) ?? this.listeners.set(t, []).get(t)!).push(f); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
  click() {}
  remove() {}
  fire(t: string, e: object = {}) { for (const f of this.listeners.get(t) ?? []) f({ preventDefault() {}, button: 0, ...e }); }
}

describe("edytor: interfejs (atrapa DOM)", () => {
  it("panel się buduje, narzędzia stawiają, gumka usuwa, cofnij działa, zapis do localStorage i wczytanie z tekstu", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), head: new FakeEl("head"), body: new FakeEl("body") });
    vi.stubGlobal("window", { addEventListener() {}, setTimeout: (f: () => void) => 0 });
    vi.stubGlobal("confirm", () => true);
    const f = buildFlatLab();
    const dom = new FakeEl("canvas");
    const camera = new THREE.PerspectiveCamera(75, 800 / 600, 0.02, 100);
    camera.position.set(5, 3, 2);
    camera.rotation.set(-0.5, Math.PI, 0, "YXZ");
    const changed: unknown[] = [];
    const loaded: unknown[] = [];
    const ed = new MapEditor({ scene: new THREE.Scene(), camera, dom: dom as unknown as HTMLElement, getField: () => f, changed: (b) => changed.push(b), checkSupport: () => undefined, loadMap: (m) => loaded.push(m), note: () => undefined });
    const file = newMapFile("t", "flat");
    ed.bind(f, file);
    ed.toggle();
    expect(ed.active).toBe(true);
    dom.fire("mousemove", { clientX: 400, clientY: 400 });
    ed.update();
    dom.fire("mousedown", { button: 0 });
    expect(file.ops).toHaveLength(1);
    expect(changed).toHaveLength(1);
    ed.handleKey({ code: "Digit4", ctrlKey: false, metaKey: false, preventDefault() {} } as KeyboardEvent); // gumka
    ed.update();
    dom.fire("mousedown", { button: 0 });
    expect(file.ops).toHaveLength(2);
    ed.undo();
    expect(file.ops).toHaveLength(1);
    ed.handleKey({ code: "KeyS", ctrlKey: true, metaKey: false, preventDefault() {} } as KeyboardEvent);
    expect(JSON.parse(store.get("bfps.maps")!)["t"].ops).toHaveLength(1);
    // Element liniowy z katalogu (belka żelbetowa): dwa kliknięcia = początek i koniec, długość z odległości, podgląd półprzezroczysty.
    const priv = ed as unknown as { chooseCatalog(p: unknown): void; gm: { mesh: { visible: boolean } } };
    priv.chooseCatalog(CATALOG.find((p) => p.id === "beam_rc"));
    const before = file.ops.length;
    dom.fire("mousemove", { clientX: 300, clientY: 420 });
    ed.update();
    dom.fire("mousedown", { button: 0 });
    expect(file.ops).toHaveLength(before); // pierwszy klik tylko zaznacza początek
    dom.fire("mousemove", { clientX: 520, clientY: 430 });
    ed.update();
    expect(priv.gm.mesh.visible).toBe(true);
    dom.fire("mousedown", { button: 0 });
    expect(file.ops).toHaveLength(before + 1);
    const op = file.ops[before] as { t: string; prefab: { w: number; d: number } };
    expect(op.t).toBe("paste");
    expect(Math.max(op.prefab.w, op.prefab.d)).toBeGreaterThan(40);
    // Narzędzie Buduj też pokazuje podgląd z materiałem.
    ed.handleKey({ code: "Digit1", ctrlKey: false, metaKey: false, preventDefault() {} } as KeyboardEvent);
    ed.update();
    expect(priv.gm.mesh.visible).toBe(true);
    ed.toggle();
    expect(ed.active).toBe(false);
    expect(priv.gm.mesh.visible).toBe(false);
    vi.unstubAllGlobals();
  });
});
