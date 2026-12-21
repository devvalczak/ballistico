import * as THREE from "three";
import { guard } from "./crashlog";
import { MATERIALS } from "../core/data";
import { DensityField, GRAIN, type Bounds } from "../world/field";
import {
  MapHistory, capturePrefab, decodePrefab, encodePrefab, newMapFile, opBox, parseMapFile, pastePrefab, placementBox, shiftOp, applyOp, transformPrefab, trimPrefab,
  type BaseId, type Box, type MapFile, type Op, type Prefab, type PrefabData, type Shape,
} from "../world/mapedit";
import { colorOf } from "../world/palette";
import { CATALOG, CATEGORIES } from "../world/catalog";
import { BASE_LIST } from "../world/maps";
import { clampLength, presetPrefab } from "../world/presetprefab";
import type { Preset } from "../world/presets";
import { GhostMesh } from "./ghostmesh";
import { FieldWorld } from "../world/raycast";

/**
 * Edytor mapy w grze (Tab): panel z narzędziami, podgląd pod kursorem (duch), zaznaczanie, prefaby (wbudowane presety i własne), cofanie,
 * zapis i wczytanie mapy. Rdzeń (operacje, historia, plik) jest w `world/mapedit.ts` i ma testy; tu jest tylko interfejs.
 * Sterowanie: kursor wolny, rozglądanie PPM, ruch WASD/Spacja/C jak w grze; LPM = akcja narzędzia.
 */

export interface EditorHost {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  getField(): DensityField;
  /** Pole zmieniło się w tym obszarze (włącznie): przebuduj siatkę. */
  changed(b: Bounds): void;
  /** Sprawdź podparcie w obszarze: niepodparte bryły odpadną. */
  checkSupport(b: Bounds): void;
  /** Wczytaj mapę (przebudowa pola); wywołuje potem `bind`. */
  loadMap(file: MapFile): void;
  note(s: string): void;
}

type Tool = "build" | "wall" | "brick" | "erase" | "paint" | "select" | "paste";
type ShapeKind = "box" | "sphere" | "cyl";

const TOOLS: Array<{ id: Tool; name: string; key: string; hint: string }> = [
  { id: "build", name: "Buduj", key: "1", hint: "stawia kształt (blok, kula, walec) wybranym materiałem" },
  { id: "wall", name: "Ściana", key: "2", hint: "dwa kliknięcia: początek i koniec; lita ściana z materiału" },
  { id: "brick", name: "Mur z cegieł", key: "3", hint: "dwa kliknięcia; mur z cegieł na zaprawie (opcja: tynk)" },
  { id: "erase", name: "Gumka", key: "4", hint: "usuwa materiał w kształcie (Shift+LPM robi to samo z każdego narzędzia)" },
  { id: "paint", name: "Maluj", key: "5", hint: "zmienia materiał istniejącej bryły bez zmiany kształtu" },
  { id: "select", name: "Zaznacz", key: "6", hint: "dwa kliknięcia; wysokość zaznaczenia = pole H; potem kopiuj, wytnij, wypełnij, zapisz prefab" },
  { id: "paste", name: "Wklej / prefab", key: "7", hint: "stawia wybrany preset albo prefab (R: obrót, F: odbicie)" },
];
const GRAINS = [["brak", GRAIN.none], ["wzdłuż x", GRAIN.x], ["pionowe (y)", GRAIN.y], ["wzdłuż z", GRAIN.z], ["sklejka", GRAIN.cross]] as const;
const SNAPS = [1, 2, 4, 8, 16];
const LS_MAPS = "bfps.maps";
const LS_PREFABS = "bfps.prefabs";
const LS_AUTOSAVE = "bfps.autosave";

const CSS = `
#editor { position: fixed; top: 0; right: 0; bottom: 0; width: 330px; overflow-y: auto; background: rgba(14,17,22,.94); color: #dfe6ee; font: 12px/1.45 ui-monospace, Menlo, monospace; padding: 8px 10px 40px; box-sizing: border-box; z-index: 20; display: none; }
#editor h3 { margin: 4px 0 6px; font-size: 14px; color: #fff; }
#editor h4 { margin: 12px 0 5px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8fb4ff; border-top: 1px solid #2a3340; padding-top: 8px; }
#editor button, #editor select, #editor input { font: inherit; color: #dfe6ee; background: #232b36; border: 1px solid #3a4658; border-radius: 3px; padding: 3px 6px; }
#editor button { cursor: pointer; }
#editor button:hover { background: #2f3a49; }
#editor button.on { background: #2d5fb3; border-color: #5b8de0; color: #fff; }
#editor button:disabled { opacity: .4; cursor: default; }
#editor .row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 3px 0; }
#editor .row label { color: #9fb0c4; }
#editor input[type=number] { width: 52px; }
#editor input[type=text] { flex: 1; min-width: 80px; }
#editor .hint { color: #8795a8; font-size: 11px; }
#editor .item { display: flex; gap: 4px; align-items: center; margin: 2px 0; }
#editor .item span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#editor #ed-status { position: sticky; bottom: -40px; background: #0e1116; border-top: 1px solid #2a3340; padding: 5px 0; margin-top: 10px; color: #ffd479; white-space: pre-wrap; }
#editor .sw { width: 14px; height: 14px; border: 1px solid #000; display: inline-block; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: Array<Node | string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  for (const k of kids) e.append(k);
  return e;
}

function ls<T>(key: string, fallback: T): T {
  try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : fallback; } catch { return fallback; }
}
function lsSet(key: string, v: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}

/** Czy zdarzenie klawiatury pochodzi z pola formularza (wtedy gra i edytor go nie obsługują). */
export function isTyping(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
}

export class MapEditor {
  active = false;
  private field!: DensityField;
  private fw!: FieldWorld;
  private history!: MapHistory;
  private file: MapFile = newMapFile("Poligon", "range");
  private readonly panel: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly ghost = new THREE.Group();
  private readonly ghostLines: THREE.LineSegments;
  private readonly ghostFill: THREE.Mesh;
  private readonly selLines: THREE.LineSegments;
  private readonly startMark: THREE.LineSegments;
  private readonly ray = new THREE.Raycaster();
  private mouse: { x: number; y: number } | null = null;

  // stan narzędzi
  private tool: Tool = "build";
  private shape: ShapeKind = "box";
  private mat = "concrete";
  private grain: number = GRAIN.none;
  private w = 16;
  private h = 16;
  private d = 16;
  private snap = 4;
  private lift = 0;
  private rot = 0;
  private flip = false;
  private overwrite = false;
  private plaster = true;
  private checkOnExit = true;
  private prefab: Prefab | null = null;
  private prefabName = "";
  private sel: Box | null = null;
  private clip: Prefab | null = null;
  private first: { i: number; j: number; k: number } | null = null;
  private dirty: Bounds | null = null;
  private current: Box | null = null; // pudełko pod kursorem (to, co zostanie wykonane)
  private autoTimer = 0;
  private readonly gm = new GhostMesh();
  /** Preset liniowy (belka, płot, ściana), stawiany dwoma kliknięciami; null = zwykły prefab. */
  private linear: Preset | null = null;
  private linCache = new Map<string, Prefab>();
  private prefabSerial = 0;
  /** Co zostanie wklejone przy kliknięciu (liczone co klatkę w `update`). */
  private pasteAt: { p: Prefab; i: number; j: number; k: number } | null = null;
  private statusMsg = "";
  private readonly els: Record<string, HTMLElement> = {};

  constructor(private readonly host: EditorHost) {
    document.head.append(el("style", { textContent: CSS }));
    this.panel = el("div", { id: "editor" });
    document.body.append(this.panel);
    this.status = el("div", { id: "ed-status" });

    const mk = (color: number, opacity: number): [THREE.LineSegments, THREE.Mesh] => {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      const fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      lines.renderOrder = 999;
      fill.renderOrder = 998;
      return [lines, fill];
    };
    [this.ghostLines, this.ghostFill] = mk(0x55ff88, 0.18);
    this.ghost.add(this.ghostLines, this.ghostFill);
    const [sl] = mk(0xffd400, 0);
    this.selLines = sl;
    const [st] = mk(0xff66ff, 0);
    this.startMark = st;
    for (const o of [this.ghost, this.selLines, this.startMark, this.gm.mesh]) { o.visible = false; host.scene.add(o); }

    this.buildPanel();
    const dom = host.dom;
    dom.addEventListener("mousemove", (e) => { this.mouse = { x: e.clientX, y: e.clientY }; });
    dom.addEventListener("mouseleave", () => { this.mouse = null; });
    dom.addEventListener("mousedown", (e) => { guard("edytor: mysz", () => this.onMouseDown(e)); });
    dom.addEventListener("wheel", (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.lift += (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? this.snap : 1);
      this.say(`przesunięcie w pionie: ${this.lift} komórek`);
    }, { passive: false });
    window.addEventListener("beforeunload", () => this.autosaveNow());
  }

  /** Podpina edytor do (nowego) pola i pliku mapy; historia zaczyna od zera, lista operacji pochodzi z pliku. */
  bind(field: DensityField, file: MapFile): void {
    this.field = field;
    this.fw = new FieldWorld(field);
    this.file = file;
    this.history = new MapHistory(field, file.ops);
    this.sel = null;
    this.first = null;
    this.dirty = null;
    this.refresh();
  }

  toggle(): boolean {
    this.active = !this.active;
    this.panel.style.display = this.active ? "block" : "none";
    this.ghost.visible = this.active;
    if (!this.active) this.gm.hide();
    this.selLines.visible = this.active && !!this.sel;
    if (!this.active) {
      this.startMark.visible = false;
      this.first = null;
      if (this.checkOnExit && this.dirty) { this.host.checkSupport(this.dirty); this.dirty = null; }
    } else this.say("Edytor mapy. Tab wychodzi z edytora.");
    return this.active;
  }

  // ---------------- wejście ----------------

  /** Obsługa klawisza w trybie edytora; zwraca true, gdy zdarzenie zostało zużyte (poza ruchem kamery). */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.active) return false;
    const c = e.code;
    const ctrl = e.ctrlKey || e.metaKey;
    if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "KeyC", "ShiftLeft", "ShiftRight", "F2", "F3"].includes(c) && !ctrl) return false;
    const tool = TOOLS.find((t) => c === `Digit${t.key}`);
    if (tool) { this.setTool(tool.id); return true; }
    if (ctrl && c === "KeyZ") { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return true; }
    if (ctrl && c === "KeyY") { e.preventDefault(); this.redo(); return true; }
    if (ctrl && c === "KeyC") { e.preventDefault(); this.copySel(false); return true; }
    if (ctrl && c === "KeyX") { e.preventDefault(); this.copySel(true); return true; }
    if (ctrl && c === "KeyV") { e.preventDefault(); if (this.clip) { this.linear = null; this.prefabSerial++; this.prefab = this.clip; this.prefabName = "schowek"; this.setTool("paste"); } return true; }
    if (ctrl && c === "KeyS") { e.preventDefault(); this.saveLocal(); return true; }
    if (c === "KeyR") { this.rot = (this.rot + 1) % 4; this.say(`obrót ${this.rot * 90}°`); return true; }
    if (c === "KeyF") { this.flip = !this.flip; this.say(`odbicie ${this.flip ? "włączone" : "wyłączone"}`); return true; }
    if (c === "Delete" || c === "Backspace") { this.deleteSel(); return true; }
    if (c === "Escape") { this.first = null; this.startMark.visible = false; this.sel = null; this.selLines.visible = false; this.say("anulowano"); return true; }
    if (c === "BracketLeft" || c === "BracketRight") {
      const i = SNAPS.indexOf(this.snap);
      this.snap = SNAPS[Math.max(0, Math.min(SNAPS.length - 1, i + (c === "BracketRight" ? 1 : -1)))]!;
      this.refresh();
      this.say(`siatka ${this.snap} komórek (${(this.snap * this.field.cell * 100).toFixed(1)} cm)`);
      return true;
    }
    if (c === "Digit0") { this.lift = 0; this.say("przesunięcie w pionie wyzerowane"); return true; }
    return true; // w edytorze klawisze gry (R, V, N, ...) są wyłączone
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.active) return;
    if (e.button === 1 || (e.button === 0 && e.altKey)) { e.preventDefault(); this.eyedrop(); return; }
    if (e.button !== 0) return;
    const box = this.current;
    if (!box) return;
    const erase = e.shiftKey && this.tool !== "erase";
    const tool: Tool = erase ? "erase" : this.tool;
    switch (tool) {
      case "build": this.run(this.fillOp(box, "fill")); break;
      case "paint": this.run(this.fillOp(box, "paint")); break;
      case "erase": this.run({ t: "erase", shape: this.shapeOf(box) }); break;
      case "wall":
      case "brick": {
        if (!this.first) { this.first = { i: box.i0, j: box.j0, k: box.k0 }; this.say("kliknij drugi koniec ściany (Esc anuluje)"); break; }
        const op = this.wallOp(this.first, box, tool);
        this.first = null;
        if (op) this.run(op);
        break;
      }
      case "select": {
        if (!this.first) { this.first = { i: box.i0, j: box.j0, k: box.k0 }; this.say("kliknij drugi róg zaznaczenia"); break; }
        this.sel = this.selectionBox(this.first, box);
        this.first = null;
        this.say(`zaznaczono ${this.sel.i1 - this.sel.i0}×${this.sel.j1 - this.sel.j0}×${this.sel.k1 - this.sel.k0} komórek`);
        break;
      }
      case "paste": {
        if (!this.pasteAt) { this.say("najpierw wybierz preset albo prefab"); break; }
        if (this.linear && !this.first) { this.first = { i: box.i0, j: box.j0, k: box.k0 }; this.say("kliknij drugi koniec elementu (Esc anuluje)"); break; }
        const pa = this.pasteAt;
        this.first = null;
        this.run({ t: "paste", i: pa.i, j: pa.j, k: pa.k, prefab: encodePrefab(pa.p), overwrite: this.overwrite });
        break;
      }
    }
    this.refresh();
  }

  // ---------------- operacje ----------------

  private shapeOf(b: Box): Shape {
    if (this.shape === "box" || this.tool === "wall") return { k: "box", ...b };
    const cx = (b.i0 + b.i1 - 1) / 2, cz = (b.k0 + b.k1 - 1) / 2;
    if (this.shape === "sphere") return { k: "sphere", cx, cy: (b.j0 + b.j1 - 1) / 2, cz, r: this.w / 2 };
    return { k: "cyl", cx, cz, j0: b.j0, j1: b.j1, r: this.w / 2 };
  }
  private fillOp(b: Box, t: "fill" | "paint"): Op {
    return { t, shape: this.shapeOf(b), mat: this.mat, grain: this.grain };
  }
  private wallOp(a: { i: number; j: number; k: number }, b: Box, tool: Tool): Op | null {
    const dx = b.i0 - a.i, dz = b.k0 - a.k;
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const T = Math.max(1, this.d), H = Math.max(1, this.h);
    if (alongX) {
      const i0 = Math.min(a.i, b.i0), L = Math.abs(dx) + 1, k0 = a.k - Math.floor(T / 2);
      return tool === "brick" ? { t: "brick", i: i0, j: a.j, k: k0, L, H, T, alongZ: false, plaster: this.plaster } : { t: "fill", shape: { k: "box", i0, j0: a.j, k0, i1: i0 + L, j1: a.j + H, k1: k0 + T }, mat: this.mat, grain: this.grain };
    }
    const k0 = Math.min(a.k, b.k0), L = Math.abs(dz) + 1, i0 = a.i - Math.floor(T / 2);
    return tool === "brick" ? { t: "brick", i: i0, j: a.j, k: k0, L, H, T, alongZ: true, plaster: this.plaster } : { t: "fill", shape: { k: "box", i0, j0: a.j, k0, i1: i0 + T, j1: a.j + H, k1: k0 + L }, mat: this.mat, grain: this.grain };
  }
  private selectionBox(a: { i: number; j: number; k: number }, b: Box): Box {
    return { i0: Math.min(a.i, b.i0), j0: Math.min(a.j, b.j0), k0: Math.min(a.k, b.k0), i1: Math.max(a.i, b.i0) + 1, j1: Math.max(a.j, b.j0) + Math.max(1, this.h), k1: Math.max(a.k, b.k0) + 1 };
  }

  private run(op: Op): void {
    const b = this.history.do(op);
    if (!b) { this.say("nic się nie zmieniło (poza polem?)"); return; }
    this.host.changed(b);
    this.dirty = this.dirty ? { i0: Math.min(this.dirty.i0, b.i0), j0: Math.min(this.dirty.j0, b.j0), k0: Math.min(this.dirty.k0, b.k0), i1: Math.max(this.dirty.i1, b.i1), j1: Math.max(this.dirty.j1, b.j1), k1: Math.max(this.dirty.k1, b.k1) } : b;
    this.say(`operacji: ${this.history.count}`);
    this.scheduleAutosave();
    this.refresh();
  }
  undo(): void {
    const b = this.history.undo();
    if (b) { this.host.changed(b); this.say("cofnięto"); this.scheduleAutosave(); } else this.say("nie ma czego cofać");
    this.refresh();
  }
  redo(): void {
    const b = this.history.redo();
    if (b) { this.host.changed(b); this.say("ponowiono"); this.scheduleAutosave(); } else this.say("nie ma czego ponowić");
    this.refresh();
  }

  private eyedrop(): void {
    const hit = this.pick();
    if (!hit) return;
    this.mat = hit.materialId;
    this.say(`pobrano materiał: ${this.mat}`);
    this.refresh();
  }

  private copySel(cut: boolean): void {
    if (!this.sel) { this.say("nic nie zaznaczono (narzędzie 6)"); return; }
    this.clip = trimPrefab(capturePrefab(this.field, this.sel));
    this.say(`skopiowano ${this.clip.w}×${this.clip.h}×${this.clip.d} komórek (Ctrl+V: wklej)`);
    if (cut) this.run({ t: "erase", shape: { k: "box", ...this.sel } });
  }
  private deleteSel(): void {
    if (!this.sel) return;
    this.run({ t: "erase", shape: { k: "box", ...this.sel } });
  }
  private fillSel(): void {
    if (!this.sel) { this.say("nic nie zaznaczono"); return; }
    this.run({ t: "fill", shape: { k: "box", ...this.sel }, mat: this.mat, grain: this.grain });
  }
  private paintSel(): void {
    if (!this.sel) { this.say("nic nie zaznaczono"); return; }
    this.run({ t: "paint", shape: { k: "box", ...this.sel }, mat: this.mat, grain: this.grain });
  }

  // ---------------- prefaby ----------------

  private transformed(): Prefab | null {
    return this.prefab ? transformPrefab(this.prefab, this.rot, this.flip) : null;
  }
  private linPrefab(pr: Preset, L: number): Prefab {
    const key = `${pr.id}:${L}`;
    let p = this.linCache.get(key);
    if (!p) {
      if (this.linCache.size > 40) this.linCache.clear();
      p = presetPrefab(pr, this.field.cell, L);
      this.linCache.set(key, p);
    }
    return p;
  }
  /** Zwykły preset (stała wielkość) albo domyślna długość presetu liniowego. */
  private catalogPrefab(pr: Preset): Prefab {
    return pr.linear ? this.linPrefab(pr, clampLength(pr)!) : this.linPrefab(pr, 0);
  }
  private chooseCatalog(pr: Preset): void {
    this.linear = pr.linear ? pr : null;
    this.choosePrefab(this.catalogPrefab(pr), pr.title, pr.linear ? " – dwa kliknięcia: początek i koniec (R: odwróć stronę)" : "");
  }
  private choosePrefab(p: Prefab, name: string, extra = ""): void {
    if (!extra) this.linear = null;
    this.prefabSerial++;
    this.first = null;
    this.prefab = p;
    this.prefabName = name;
    this.rot = 0;
    this.flip = false;
    this.setTool("paste");
    this.say(`prefab „${name}”: ${p.w}×${p.h}×${p.d} komórek (${(p.w * this.field.cell).toFixed(2)} × ${(p.h * this.field.cell).toFixed(2)} × ${(p.d * this.field.cell).toFixed(2)} m)${extra}`);
  }
  private savePrefab(name: string): void {
    const src = this.sel ? trimPrefab(capturePrefab(this.field, this.sel)) : this.clip;
    if (!src) { this.say("zaznacz fragment (narzędzie 6) albo skopiuj, potem zapisz prefab"); return; }
    if (!name.trim()) { this.say("podaj nazwę prefabu"); return; }
    const all = ls<Record<string, PrefabData>>(LS_PREFABS, {});
    all[name.trim()] = encodePrefab(src);
    if (!lsSet(LS_PREFABS, all)) { this.say("nie udało się zapisać (pełna pamięć przeglądarki?)"); return; }
    this.say(`zapisano prefab „${name.trim()}”`);
    this.refresh();
  }

  // ---------------- mapy ----------------

  private saveLocal(): void {
    this.file.name = (this.els.mapName as HTMLInputElement).value.trim() || "mapa";
    const all = ls<Record<string, MapFile>>(LS_MAPS, {});
    all[this.file.name] = { ...this.file, saved: new Date().toISOString() };
    if (!lsSet(LS_MAPS, all)) { this.say("nie udało się zapisać w przeglądarce (pełna pamięć); użyj „Pobierz plik”"); return; }
    this.say(`zapisano mapę „${this.file.name}” w przeglądarce (${this.file.ops.length} operacji)`);
    this.refresh();
  }
  private download(): void {
    this.file.name = (this.els.mapName as HTMLInputElement).value.trim() || "mapa";
    const blob = new Blob([JSON.stringify({ ...this.file, saved: new Date().toISOString() })], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `${this.file.name.replace(/[^\w\-]+/g, "_")}.map.json` });
    document.body.append(a);
    a.click();
    a.remove();
    this.say("pobrano plik mapy");
  }
  private loadFromText(text: string): void {
    const m = parseMapFile(text);
    if (typeof m === "string") { this.say(`nie można wczytać: ${m}`); return; }
    this.say(`wczytuję mapę „${m.name}” (${m.ops.length} operacji)…`);
    this.host.loadMap(m);
  }
  private scheduleAutosave(): void {
    clearTimeout(this.autoTimer);
    this.autoTimer = window.setTimeout(() => this.autosaveNow(), 1500);
  }
  private autosaveNow(): void {
    if (!this.history) return;
    lsSet(LS_AUTOSAVE, { ...this.file, saved: new Date().toISOString() });
  }

  // ---------------- podgląd (duch) ----------------

  private pick(): { point: THREE.Vector3; normal: THREE.Vector3; materialId: string } | null {
    if (!this.mouse) return null;
    const r = this.host.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((this.mouse.x - r.left) / r.width) * 2 - 1, -((this.mouse.y - r.top) / r.height) * 2 + 1);
    this.host.camera.updateMatrixWorld();
    this.ray.setFromCamera(ndc, this.host.camera);
    const h = this.fw.raycast({ x: this.ray.ray.origin.x, y: this.ray.ray.origin.y, z: this.ray.ray.origin.z }, { x: this.ray.ray.direction.x, y: this.ray.ray.direction.y, z: this.ray.ray.direction.z }, 150);
    return h ? { point: new THREE.Vector3(h.point.x, h.point.y, h.point.z), normal: new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z), materialId: h.materialId } : null;
  }

  private size(): [number, number, number] {
    if (this.tool === "paste") { const p = this.linear ? null : this.transformed(); return p ? [p.w, p.h, p.d] : [1, 1, 1]; }
    if (this.tool === "wall" || this.tool === "brick" || this.tool === "select") return [1, 1, 1];
    if (this.shape === "sphere") return [this.w, this.w, this.w];
    return this.shape === "cyl" ? [this.w, this.h, this.w] : [this.w, this.h, this.d];
  }

  private place(b: Box, color: number, op: number): void {
    const c = this.field.cell;
    this.ghost.position.set(((b.i0 + b.i1 - 1) / 2) * c, ((b.j0 + b.j1 - 1) / 2) * c, ((b.k0 + b.k1 - 1) / 2) * c);
    this.ghost.scale.set((b.i1 - b.i0) * c, (b.j1 - b.j0) * c, (b.k1 - b.k0) * c);
    (this.ghostLines.material as THREE.LineBasicMaterial).color.setHex(color);
    (this.ghostFill.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.ghostFill.material as THREE.MeshBasicMaterial).opacity = op;
  }
  private boxTo(o: THREE.Object3D, b: Box): void {
    const c = this.field.cell;
    o.position.set(((b.i0 + b.i1 - 1) / 2) * c, ((b.j0 + b.j1 - 1) / 2) * c, ((b.k0 + b.k1 - 1) / 2) * c);
    o.scale.set((b.i1 - b.i0) * c, (b.j1 - b.j0) * c, (b.k1 - b.k0) * c);
  }

  /** Podgląd operacji jako półprzezroczysta siatka z prawdziwymi materiałami (pole tymczasowe, przeliczane przy zmianie operacji). */
  private showOpMesh(op: Op, ob: Box): boolean {
    const di = 1 - ob.i0, dj = 1 - ob.j0, dk = 1 - ob.k0;
    const shifted = shiftOp(op, di, dj, dk);
    return this.gm.show(`op|${JSON.stringify(shifted)}`, [ob.i1 - ob.i0, ob.j1 - ob.j0, ob.k1 - ob.k0], [ob.i0, ob.j0, ob.k0], this.field.cell, (tmp) => { applyOp(tmp, shifted); });
  }
  private showPasteMesh(pa: { p: Prefab; i: number; j: number; k: number }): boolean {
    const key = `paste|${this.prefabSerial}|${this.linear ? `${this.linear.id}:${pa.p.w}x${pa.p.d}` : ""}|${this.rot}|${this.flip}`;
    return this.gm.show(key, [pa.p.w, pa.p.h, pa.p.d], [pa.i, pa.j, pa.k], this.field.cell, (tmp) => { pastePrefab(tmp, pa.p, 1, 1, 1, false); });
  }
  /** Prefab do wklejenia pod kursorem: zwykły (obrót, odbicie) albo liniowy (długość i kierunek z dwóch kliknięć, jak ściana). */
  private computePaste(b: Box): { p: Prefab; i: number; j: number; k: number } | null {
    if (!this.prefab) return null;
    const pr = this.linear;
    if (!pr) {
      const p = this.transformed();
      return p ? { p, i: b.i0, j: b.j0, k: b.k0 } : null;
    }
    let L = clampLength(pr)!, alongZ = false;
    const a = this.first;
    if (a) {
      const dx = b.i0 - a.i, dz = b.k0 - a.k;
      alongZ = Math.abs(dz) > Math.abs(dx);
      L = clampLength(pr, (alongZ ? Math.abs(dz) : Math.abs(dx)) + 1)!;
    }
    const p = transformPrefab(this.linPrefab(pr, L), (alongZ ? 1 : 0) + (this.rot % 2 ? 2 : 0), this.flip);
    if (!a) return { p, i: b.i0, j: b.j0, k: b.k0 - Math.floor(p.d / 2) };
    return alongZ ? { p, i: a.i - Math.floor(p.w / 2), j: a.j, k: Math.min(a.k, b.k0) } : { p, i: Math.min(a.i, b.i0), j: a.j, k: a.k - Math.floor(p.d / 2) };
  }

  /** Co klatkę: pudełko pod kursorem, kolory ducha, zaznaczenie i linia statusu. */
  update(): void {
    if (!this.active || !this.field) return;
    const hit = this.pick();
    this.current = null;
    if (hit) {
      const size = this.size();
      const b = placementBox({ point: hit.point, normal: hit.normal }, size, this.field.cell, this.snap, this.lift);
      this.current = b;
      const erase = this.tool === "erase";
      const color = erase ? 0xff4444 : this.tool === "paint" ? 0x44aaff : this.tool === "select" ? 0xffd400 : 0x55ff88;
      let show = b;
      let mesh = false;
      this.pasteAt = null;
      if (this.tool === "wall" || this.tool === "brick" || this.tool === "build") {
        const op = this.tool === "build" ? this.fillOp(b, "fill") : this.wallOp(this.first ?? { i: b.i0, j: b.j0, k: b.k0 }, b, this.tool);
        const ob = op ? opBox(this.field, op) : null;
        if (op && ob) {
          show = ob;
          mesh = this.showOpMesh(op, ob);
        }
      } else if (this.tool === "paste") {
        const pa = this.computePaste(b);
        if (pa) {
          this.pasteAt = pa;
          show = { i0: pa.i, j0: pa.j, k0: pa.k, i1: pa.i + pa.p.w, j1: pa.j + pa.p.h, k1: pa.k + pa.p.d };
          mesh = this.showPasteMesh(pa);
        }
      } else if (this.first && this.tool === "select") show = this.selectionBox(this.first, b);
      if (!mesh) this.gm.hide();
      this.place(show, color, mesh ? 0 : erase ? 0.25 : 0.18);
      this.ghost.visible = true;
      const c = this.field.cell * 100;
      this.statusMsg = `${this.toolName()} | komórka (${show.i0}, ${show.j0}, ${show.k0}) | ${((show.i1 - show.i0) * c).toFixed(0)}×${((show.j1 - show.j0) * c).toFixed(0)}×${((show.k1 - show.k0) * c).toFixed(0)} cm | pod kursorem: ${hit.materialId}${this.lift ? ` | pion ${this.lift >= 0 ? "+" : ""}${this.lift}` : ""}`;
    } else { this.ghost.visible = false; this.gm.hide(); this.pasteAt = null; }
    if (this.first) {
      const f1: Box = { i0: this.first.i, j0: this.first.j, k0: this.first.k, i1: this.first.i + 1, j1: this.first.j + 1, k1: this.first.k + 1 };
      this.boxTo(this.startMark, f1);
      this.startMark.visible = true;
    } else this.startMark.visible = false;
    if (this.sel) { this.boxTo(this.selLines, this.sel); this.selLines.visible = true; } else this.selLines.visible = false;
    this.status.textContent = `${this.statusMsg}\n${this.msg}`;
  }
  private msg = "";
  private say(s: string): void {
    this.msg = s;
    this.host.note(`edytor: ${s}`);
  }
  private toolName(): string {
    const t = TOOLS.find((x) => x.id === this.tool)!;
    return t.id === "paste" ? `${t.name}${this.prefabName ? ` „${this.prefabName}”` : ""}${this.rot || this.flip ? ` (${this.rot * 90}°${this.flip ? ", odbicie" : ""})` : ""}` : t.name;
  }

  // ---------------- panel ----------------

  private setTool(t: Tool): void {
    this.tool = t;
    this.first = null;
    this.say(TOOLS.find((x) => x.id === t)!.hint);
    this.refresh();
  }

  /** Katalog: kategoria (rozwijana) → rodzina → warianty. Elementy „długie” (belki, płoty, ściany) stawia się dwoma kliknięciami jak ścianę. */
  private buildCatalogPanel(): HTMLElement {
    const root = el("div");
    const filter = el("input", { type: "text", placeholder: "szukaj (np. drzwi, płot, okno)…" });
    root.append(filter);
    const cats: Array<{ d: HTMLDetailsElement; fams: Array<{ row: HTMLElement; text: string }> }> = [];
    for (const [ci, cat] of CATEGORIES.entries()) {
      const d = el("details");
      d.open = ci === 0;
      const sm = el("summary", { textContent: `${cat} (${CATALOG.filter((x) => x.category === cat).length})` });
      sm.style.cssText = "cursor:pointer;margin:5px 0;color:#cfe0ff";
      d.append(sm);
      const fams: Array<{ row: HTMLElement; text: string }> = [];
      const names = [...new Set(CATALOG.filter((x) => x.category === cat).map((x) => x.family!))];
      for (const fam of names) {
        const famLabel = el("span", { class: "hint", textContent: fam });
        famLabel.style.minWidth = "120px";
        const row = el("div", { class: "row" }, famLabel);
        const items = CATALOG.filter((x) => x.category === cat && x.family === fam);
        for (const pr of items) {
          const b = el("button", { textContent: pr.variant ?? pr.title, title: `${pr.title}: ${pr.detail}${pr.linear ? " [element długi: dwa kliknięcia]" : ""}` });
          b.addEventListener("click", () => this.chooseCatalog(pr));
          row.append(b);
        }
        d.append(row);
        fams.push({ row, text: `${cat} ${fam} ${items.map((x) => `${x.title} ${x.variant}`).join(" ")}`.toLowerCase() });
      }
      cats.push({ d, fams });
      root.append(d);
    }
    filter.addEventListener("input", () => {
      const q = filter.value.trim().toLowerCase();
      for (const c of cats) {
        let any = false;
        for (const f of c.fams) { const ok = !q || f.text.includes(q); f.row.style.display = ok ? "" : "none"; any ||= ok; }
        c.d.style.display = any ? "" : "none";
        if (q && any) c.d.open = true;
      }
    });
    return root;
  }

  private buildPanel(): void {
    const p = this.panel;
    const num = (key: "w" | "h" | "d", label: string): HTMLElement => {
      const inp = el("input", { type: "number", min: "1", max: "400", value: String(this[key]) });
      inp.addEventListener("change", () => { this[key] = Math.max(1, Math.min(400, Math.round(Number(inp.value)) || 1)); this.refresh(); });
      this.els[`num_${key}`] = inp;
      return el("span", {}, el("label", { textContent: label + " " }), inp);
    };
    p.append(el("h3", { textContent: "EDYTOR MAPY  (Tab: wyjdź)" }));

    p.append(el("h4", { textContent: "Narzędzie" }));
    const tools = el("div", { class: "row" });
    for (const t of TOOLS) {
      const b = el("button", { textContent: `${t.key} ${t.name}`, title: t.hint });
      b.addEventListener("click", () => this.setTool(t.id));
      this.els[`tool_${t.id}`] = b;
      tools.append(b);
    }
    p.append(tools, (this.els.hint = el("div", { class: "hint" })));

    p.append(el("h4", { textContent: "Kształt i wymiary (komórka = 2,5 cm)" }));
    const shapeSel = el("select");
    for (const [v, n] of [["box", "blok"], ["sphere", "kula"], ["cyl", "walec"]] as const) shapeSel.append(el("option", { value: v, textContent: n }));
    shapeSel.addEventListener("change", () => { this.shape = shapeSel.value as ShapeKind; this.refresh(); });
    this.els.shape = shapeSel;
    p.append(el("div", { class: "row" }, el("label", { textContent: "kształt " }), shapeSel));
    p.append(el("div", { class: "row" }, num("w", "szer./średnica"), num("h", "wys."), num("d", "głęb./grub.")));
    p.append((this.els.dimcm = el("div", { class: "hint" })));
    const snapSel = el("select");
    for (const s of SNAPS) snapSel.append(el("option", { value: String(s), textContent: `${s} (${(s * 2.5).toFixed(1)} cm)` }));
    snapSel.addEventListener("change", () => { this.snap = Number(snapSel.value); });
    this.els.snap = snapSel;
    p.append(el("div", { class: "row" }, el("label", { textContent: "siatka [ ] " }), snapSel, el("span", { class: "hint", textContent: "kółko: pion, 0: reset" })));
    const rot = el("button", { textContent: "Obróć 90° (R)" });
    rot.addEventListener("click", () => { this.rot = (this.rot + 1) % 4; this.refresh(); });
    const flip = el("button", { textContent: "Odbij (F)" });
    flip.addEventListener("click", () => { this.flip = !this.flip; this.refresh(); });
    this.els.flip = flip;
    p.append(el("div", { class: "row" }, rot, flip, (this.els.rotinfo = el("span", { class: "hint" }))));

    p.append(el("h4", { textContent: "Materiał" }));
    const matSel = el("select");
    for (const m of MATERIALS) matSel.append(el("option", { value: m.id, textContent: `${m.id} – ${m.name}` }));
    matSel.addEventListener("change", () => { this.mat = matSel.value; this.refresh(); });
    this.els.mat = matSel;
    const sw = el("span", { class: "sw" });
    this.els.sw = sw;
    p.append(el("div", { class: "row" }, sw, matSel));
    const grSel = el("select");
    for (const [n, v] of GRAINS) grSel.append(el("option", { value: String(v), textContent: `słoje: ${n}` }));
    grSel.addEventListener("change", () => { this.grain = Number(grSel.value); });
    this.els.grain = grSel;
    p.append(el("div", { class: "row" }, grSel, el("span", { class: "hint", textContent: "MMB / Alt+LPM: pobierz materiał" })));
    const plaster = el("input", { type: "checkbox", checked: true });
    plaster.addEventListener("change", () => { this.plaster = plaster.checked; });
    p.append(el("div", { class: "row" }, plaster, el("label", { textContent: "mur z tynkiem (narzędzie Mur)" })));

    p.append(el("h4", { textContent: "Katalog elementów (wklej: 7)" }));
    p.append(this.buildCatalogPanel());
    const ow = el("input", { type: "checkbox" });
    ow.addEventListener("change", () => { this.overwrite = ow.checked; });
    p.append(el("div", { class: "row" }, ow, el("label", { textContent: "wklej też puste komórki (wycina otwory)" })));

    p.append(el("h4", { textContent: "Moje prefaby" }));
    p.append((this.els.prefabs = el("div")));
    const pname = el("input", { type: "text", placeholder: "nazwa prefabu", maxLength: 40 });
    const psave = el("button", { textContent: "Zapisz zaznaczenie" });
    psave.addEventListener("click", () => this.savePrefab(pname.value));
    p.append(el("div", { class: "row" }, pname, psave));

    p.append(el("h4", { textContent: "Zaznaczenie (6)" }));
    p.append((this.els.selinfo = el("div", { class: "hint", textContent: "brak" })));
    const selBtns = el("div", { class: "row" });
    for (const [n, f, title] of [
      ["Kopiuj (^C)", () => this.copySel(false), "kopiuje do schowka"],
      ["Wytnij (^X)", () => this.copySel(true), ""],
      ["Wypełnij", () => this.fillSel(), "wypełnia zaznaczenie bieżącym materiałem"],
      ["Maluj", () => this.paintSel(), "zmienia materiał bryły w zaznaczeniu"],
      ["Usuń (Del)", () => this.deleteSel(), ""],
    ] as Array<[string, () => void, string]>) {
      const b = el("button", { textContent: n, title });
      b.addEventListener("click", f);
      selBtns.append(b);
    }
    p.append(selBtns);

    p.append(el("h4", { textContent: "Historia i fizyka" }));
    const un = el("button", { textContent: "Cofnij (^Z)" });
    un.addEventListener("click", () => this.undo());
    const re = el("button", { textContent: "Ponów (^Y)" });
    re.addEventListener("click", () => this.redo());
    this.els.undo = un;
    this.els.redo = re;
    const sup = el("button", { textContent: "Sprawdź podparcie teraz", title: "bryły bez połączenia z gruntem odpadną" });
    sup.addEventListener("click", () => { if (this.dirty) { this.host.checkSupport(this.dirty); this.dirty = null; this.say("sprawdzam podparcie: niepodparte bryły odpadną za chwilę"); } else this.say("nic nie zmieniono od ostatniego sprawdzenia"); });
    p.append(el("div", { class: "row" }, un, re, (this.els.histinfo = el("span", { class: "hint" }))), el("div", { class: "row" }, sup));
    const chk = el("input", { type: "checkbox", checked: true });
    chk.addEventListener("change", () => { this.checkOnExit = chk.checked; });
    p.append(el("div", { class: "row" }, chk, el("label", { textContent: "po wyjściu z edytora: niepodparte bryły odpadają" })));

    p.append(el("h4", { textContent: "Mapa" }));
    const name = el("input", { type: "text", value: this.file.name, maxLength: 40 });
    this.els.mapName = name;
    const save = el("button", { textContent: "Zapisz (^S)" });
    save.addEventListener("click", () => this.saveLocal());
    const dl = el("button", { textContent: "Pobierz plik" });
    dl.addEventListener("click", () => this.download());
    const fileIn = el("input", { type: "file", accept: ".json,application/json" });
    fileIn.style.display = "none";
    fileIn.addEventListener("change", async () => { const f = fileIn.files?.[0]; if (f) this.loadFromText(await f.text()); fileIn.value = ""; });
    const up = el("button", { textContent: "Wczytaj plik…" });
    up.addEventListener("click", () => fileIn.click());
    p.append(el("div", { class: "row" }, el("label", { textContent: "nazwa " }), name), el("div", { class: "row" }, save, dl, up, fileIn));
    const base = el("select");
    for (const b of BASE_LIST) base.append(el("option", { value: b.id, textContent: b.name }));
    const fresh = el("button", { textContent: "Nowa mapa" });
    fresh.addEventListener("click", () => { if (confirm("Zacząć nową mapę? Niezapisane zmiany przepadną.")) this.host.loadMap(newMapFile(name.value.trim() || "mapa", base.value as BaseId)); });
    p.append(el("div", { class: "row" }, base, fresh));
    const auto = el("button", { textContent: "Przywróć autozapis" });
    auto.addEventListener("click", () => { const a = ls<MapFile | null>(LS_AUTOSAVE, null); if (!a) { this.say("brak autozapisu"); return; } this.loadFromText(JSON.stringify(a)); });
    const reload = el("button", { textContent: "Przeładuj mapę", title: "odtwarza mapę z bazy i operacji (cofa zniszczenia z gry)" });
    reload.addEventListener("click", () => this.host.loadMap(this.file));
    p.append(el("div", { class: "row" }, auto, reload), el("div", { class: "hint", textContent: "autozapis działa sam po każdej zmianie" }));
    p.append((this.els.maps = el("div")));

    p.append(el("h4", { textContent: "Sterowanie" }));
    p.append(el("div", { class: "hint", textContent: "PPM + mysz: rozglądanie; WASD, Shift, Spacja/C: lot. LPM: akcja narzędzia; Shift+LPM: usuń kształtem; kółko: pion (Shift: skok o siatkę); 1–7 narzędzia; R obrót; F odbicie; [ ] siatka; Esc anuluj; Ctrl+Z/Y cofnij/ponów; Ctrl+S zapisz. Mapa to baza + lista operacji, więc plik jest mały; zniszczenia z gry nie są zapisywane (R w grze wraca do mapy)." }));
    p.append(this.status);
  }

  /** Odświeża stany przycisków i listy (zapisane mapy, prefaby). */
  refresh(): void {
    if (!this.history) return;
    for (const t of TOOLS) this.els[`tool_${t.id}`]!.classList.toggle("on", t.id === this.tool);
    this.els.hint!.textContent = TOOLS.find((t) => t.id === this.tool)!.hint;
    (this.els.shape as HTMLSelectElement).value = this.shape;
    (this.els.mat as HTMLSelectElement).value = this.mat;
    (this.els.snap as HTMLSelectElement).value = String(this.snap);
    (this.els.grain as HTMLSelectElement).value = String(this.grain);
    (this.els.num_w as HTMLInputElement).value = String(this.w);
    (this.els.num_h as HTMLInputElement).value = String(this.h);
    (this.els.num_d as HTMLInputElement).value = String(this.d);
    const c = this.field.cell * 100;
    this.els.dimcm!.textContent = `= ${(this.w * c).toFixed(1)} × ${(this.h * c).toFixed(1)} × ${(this.d * c).toFixed(1)} cm (ściana: H = wysokość, głęb. = grubość)`;
    this.els.flip!.classList.toggle("on", this.flip);
    this.els.rotinfo!.textContent = `obrót ${this.rot * 90}°${this.flip ? ", odbicie" : ""}`;
    const col = colorOf(MATERIALS.findIndex((m) => m.id === this.mat) + 1);
    this.els.sw!.style.background = `rgb(${col.map((v) => Math.round(v * 255)).join(",")})`;
    (this.els.mapName as HTMLInputElement).value = this.file.name;
    (this.els.undo as HTMLButtonElement).disabled = !this.history.canUndo;
    (this.els.redo as HTMLButtonElement).disabled = !this.history.canRedo;
    this.els.histinfo!.textContent = `operacji w mapie: ${this.history.count}`;
    this.els.selinfo!.textContent = this.sel ? `${this.sel.i1 - this.sel.i0}×${this.sel.j1 - this.sel.j0}×${this.sel.k1 - this.sel.k0} komórek` : "brak (narzędzie 6, dwa kliknięcia)";

    const maps = ls<Record<string, MapFile>>(LS_MAPS, {});
    const mdiv = this.els.maps!;
    mdiv.replaceChildren();
    for (const [n, m] of Object.entries(maps)) {
      const load = el("button", { textContent: "Wczytaj" });
      load.addEventListener("click", () => this.loadFromText(JSON.stringify(m)));
      const del = el("button", { textContent: "×", title: "usuń" });
      del.addEventListener("click", () => { const a = ls<Record<string, MapFile>>(LS_MAPS, {}); delete a[n]; lsSet(LS_MAPS, a); this.refresh(); });
      mdiv.append(el("div", { class: "item" }, el("span", { textContent: `${n} (${m.base}, ${m.ops.length} op.)`, title: m.saved ?? "" }), load, del));
    }
    const prefabs = ls<Record<string, PrefabData>>(LS_PREFABS, {});
    const pdiv = this.els.prefabs!;
    pdiv.replaceChildren();
    const names = Object.keys(prefabs);
    if (this.clip) {
      const use = el("button", { textContent: "Użyj" });
      use.addEventListener("click", () => this.choosePrefab(this.clip!, "schowek"));
      pdiv.append(el("div", { class: "item" }, el("span", { textContent: `schowek ${this.clip.w}×${this.clip.h}×${this.clip.d}` }), use));
    }
    for (const n of names) {
      const use = el("button", { textContent: "Użyj" });
      use.addEventListener("click", () => this.choosePrefab(decodePrefab(prefabs[n]!), n));
      const del = el("button", { textContent: "×", title: "usuń" });
      del.addEventListener("click", () => { const a = ls<Record<string, PrefabData>>(LS_PREFABS, {}); delete a[n]; lsSet(LS_PREFABS, a); this.refresh(); });
      pdiv.append(el("div", { class: "item" }, el("span", { textContent: n }), use, del));
    }
    if (!this.clip && names.length === 0) pdiv.append(el("div", { class: "hint", textContent: "brak: zaznacz fragment i zapisz go jako prefab" }));
  }
}
