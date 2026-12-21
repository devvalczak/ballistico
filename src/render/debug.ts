import * as THREE from "three";
import type { Material } from "../core";
import { materialIdFromIndex, type Bounds, type DensityField } from "../world/field";
import type { Neck } from "../world/detach";
import { scanSections } from "../world/structure";
import { clearImpact } from "./crashlog";

/**
 * Tryb debugowania (F3): odblokowany kursor, interaktywne menu, liczniki wydajności i symulacji, siatka, podgląd analizy
 * nośności (przekroje, normalne, naprężenie), obwiednie i zawiasy ciał, inspektor punktu pod kursorem, pauza/krok/skala czasu
 * i zrzut ekranu. Nie zmienia fizyki; wszystko, co rysuje, ma własną grupę w scenie i znika po wyłączeniu trybu.
 */
export interface DebugBody {
  id: number;
  mass: number;
  kind: "hinged" | "tethered" | "persistent" | "free";
  asleep: boolean;
  min: THREE.Vector3;
  max: THREE.Vector3;
  pivot: THREE.Vector3 | null;
  ratio: number;
  bend: number;
  com: THREE.Vector3;
  /** Siła reakcji zawiasu na ciało (N), jeśli jest na zawiasie. */
  force: THREE.Vector3 | null;
}
export interface ScanRecord {
  at: number;
  ms: number;
  bounds: Bounds;
  results: Array<{ kind: "zawias" | "odpada" | "pył"; mass: number; ratio: number; center: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number } | null; neck?: Neck }>;
}
export interface DebugDeps {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  terrainMaterial: THREE.MeshStandardMaterial;
  getField: () => DensityField;
  materials: Map<string, Material>;
  /** Linie statystyk (wydajność, symulacja) składane przez grę. */
  stats: () => string[];
  bodies: () => DebugBody[];
  /** Belki na podporach: punkt obciążenia, obciążenie (N) i naprężenie/wytrzymałość. */
  beams: () => Array<{ pos: THREE.Vector3; load: number; ratio: number; name: string; broken: boolean }>;
  /** Promień z kamery do świata (teren i ciała): punkt, materiał, id ciała. */
  raycast: (origin: THREE.Vector3, dir: THREE.Vector3) => { point: THREE.Vector3; materialId: string; thickness: number; body?: number } | null;
  fire: () => void;
  onToggle: (enabled: boolean) => void;
}

const COLORS: Record<string, number> = { hinged: 0xffa030, tethered: 0x40d0ff, persistent: 0xff60ff, free: 0x60ff60 };
const ratioColor = (r: number) => (r > 1 ? 0xff3030 : r >= 0.05 ? 0xffb030 : 0x40e070);

export class DebugOverlay {
  enabled = false;
  paused = false;
  timeScale = 1;
  private stepRequested = false;
  private root: HTMLDivElement;
  private tab: HTMLButtonElement;
  private top: HTMLDivElement;
  private cur: HTMLElement;
  private statsEl: HTMLPreElement;
  private inspectEl: HTMLPreElement;
  private scanEl: HTMLPreElement;
  private bodiesEl: HTMLPreElement;
  private group = new THREE.Group();
  private recordGroup = new THREE.Group();
  private bodyGroup = new THREE.Group();
  private previewGroup = new THREE.Group();
  /** Wektory sił i słupki przeciążeń: statyczne (po analizie, podgląd) i „na żywo” (zawiasy, belki), odbudowywane co 0,1 s. */
  private forceGroup = new THREE.Group();
  private liveGroup = new THREE.Group();
  private previewForces: THREE.Object3D[] = [];
  private showForces = true;
  private forceScale = 0.05; // m na kN
  private liveAcc = 1;
  private records: Array<{ rec: ScanRecord; objs: THREE.Object3D[]; forces: THREE.Object3D[]; born: number }> = [];
  private boxPool: THREE.Box3Helper[] = [];
  private pivotPool: THREE.Mesh[] = [];
  private inspectMarker: THREE.Mesh;
  private inspected: { point: THREE.Vector3; text: string } | null = null;
  private showBodies = true;
  private showScans = true;
  private noFog = false;
  private wire = false;
  private acc = 1;
  private fog: THREE.Fog | THREE.FogExp2 | null;
  private log: ScanRecord[] = [];

  constructor(private d: DebugDeps) {
    this.fog = d.scene.fog;
    this.group.visible = false;
    this.group.add(this.recordGroup, this.bodyGroup, this.previewGroup, this.forceGroup, this.liveGroup);
    this.inspectMarker = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.inspectMarker.renderOrder = 10;
    this.inspectMarker.visible = false;
    this.group.add(this.inspectMarker);
    d.scene.add(this.group);

    const root = document.createElement("div");
    root.id = "debug";
    root.style.cssText =
      "position:fixed;top:8px;left:8px;bottom:8px;width:360px;overflow:auto;background:rgba(10,14,22,.9);color:#d8e6f0;font:11px/1.45 ui-monospace,Menlo,monospace;padding:8px 10px;border-radius:6px;display:none;z-index:20;border:1px solid #2c3a4a";
    root.addEventListener("mousedown", (e) => e.stopPropagation());
    root.addEventListener("wheel", (e) => e.stopPropagation());
    document.body.appendChild(root);
    this.root = root;
    const tab = document.createElement("button");
    tab.textContent = "DEV (F3)";
    tab.style.cssText = "position:fixed;top:6px;left:6px;z-index:19;padding:3px 8px;background:rgba(10,14,22,.8);color:#9fc4e8;border:1px solid #2c3a4a;border-radius:4px;font:11px ui-monospace,Menlo,monospace;cursor:pointer;opacity:.6";
    tab.addEventListener("mousedown", (e) => e.stopPropagation());
    tab.addEventListener("click", (e) => { e.stopPropagation(); tab.blur(); this.toggle(); });
    document.body.appendChild(tab);
    this.tab = tab;
    const h = document.createElement("div");
    h.textContent = "DEVTOOLS  [F3 zamyka]";
    h.style.cssText = "font-weight:bold;color:#ffd070;margin-bottom:6px";
    root.appendChild(h);
    // Grupy dodawane przez grę (scena, stoiska, akcje) trafiają na górę, pod nagłówek.
    this.top = document.createElement("div");
    root.appendChild(this.top);
    this.cur = root;
    this.statsEl = this.section("Wydajność i symulacja", true);
    this.fold("Widok");
    this.button("Zrzut ekranu", () => this.screenshot());
    this.button("Strzał w środek ekranu", () => d.fire());
    this.check("Siatka (wireframe)", false, (v) => this.setWire(v));
    this.check("Bez mgły", false, (v) => this.setNoFog(v));
    this.slider("FOV", 40, 110, 1, d.camera.fov, (v) => {
      d.camera.fov = v;
      d.camera.updateProjectionMatrix();
    });
    this.fold("Symulacja");
    this.check("Pauza", false, (v) => (this.paused = v));
    this.button("Krok 1/60 s (w pauzie)", () => (this.stepRequested = true));
    this.slider("Skala czasu", 0.05, 2, 0.05, 1, (v) => (this.timeScale = v));
    this.fold("Nakładki");
    this.check("Obwiednie i zawiasy ciał", true, (v) => (this.showBodies = v));
    this.check("Wyniki analizy nośności (po strzałach)", true, (v) => {
      this.showScans = v;
      this.recordGroup.visible = v;
    });
    this.check("Wektory sił i słupki przeciążeń", true, (v) => {
      this.showForces = v;
      this.forceGroup.visible = v;
      this.liveGroup.visible = v;
    });
    this.slider("Skala wektorów (cm na kN)", 1, 20, 1, 5, (v) => (this.forceScale = v / 100));
    this.button("Wyczyść nakładki analizy", () => this.clearOverlays());
    this.bodiesEl = this.section("Ciała (zawiasy, łańcuchy)");
    this.scanEl = this.section("Ostatnie analizy nośności");
    this.inspectEl = this.section("Inspektor (kliknij punkt w scenie)");
    this.button("Podgląd analizy nośności tego miejsca", () => this.previewScan());
    this.button("Wyczyść podgląd", () => this.clearPreview());
    this.inspectEl.textContent = "kliknij w scenę, aby sprawdzić materiał i komórkę";

    d.renderer.domElement.addEventListener("mousedown", (e) => {
      if (!this.enabled || e.button !== 0 || document.pointerLockElement) return;
      this.inspect(e.clientX, e.clientY);
    });
  }

  /** Czy symulacja ma iść w tej klatce i z jakim krokiem czasu (pauza, krok, skala). */
  simDt(dt: number): number {
    if (!this.enabled) return dt;
    if (this.paused) {
      if (this.stepRequested) {
        this.stepRequested = false;
        return 1 / 60;
      }
      return 0;
    }
    return dt * this.timeScale;
  }

  toggle(): void {
    this.enabled = !this.enabled;
    this.root.style.display = this.enabled ? "block" : "none";
    this.tab.style.display = this.enabled ? "none" : "block";
    this.group.visible = this.enabled;
    this.d.terrainMaterial.wireframe = this.enabled && this.wire;
    this.d.scene.fog = this.enabled && this.noFog ? null : this.fog;
    if (!this.enabled) {
      this.paused = false;
      for (const o of [...this.liveGroup.children]) this.disposeObj(o, this.liveGroup);
    }
    this.d.onToggle(this.enabled);
  }

  /** Dopisuje wynik analizy nośności (po `processOverload`): trafia do listy i na scenę. */
  record(rec: ScanRecord): void {
    this.log.unshift(rec);
    if (this.log.length > 8) this.log.pop();
    const c = this.d.getField().cell;
    const objs: THREE.Object3D[] = [];
    const box = new THREE.Box3(new THREE.Vector3(rec.bounds.i0 * c, rec.bounds.j0 * c, rec.bounds.k0 * c), new THREE.Vector3((rec.bounds.i1 + 1) * c, (rec.bounds.j1 + 1) * c, (rec.bounds.k1 + 1) * c));
    objs.push(new THREE.Box3Helper(box, new THREE.Color(0x8899aa)));
    for (const r of rec.results) {
      const color = r.kind === "odpada" ? 0xff3030 : r.kind === "zawias" ? ratioColor(r.ratio) : 0x999999;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
      m.position.set(r.center.x, r.center.y, r.center.z);
      m.renderOrder = 10;
      objs.push(m);
      if (r.normal) {
        const a = new THREE.ArrowHelper(new THREE.Vector3(r.normal.x, r.normal.y, r.normal.z), m.position, 0.3, color, 0.08, 0.05);
        (a.line.material as THREE.Material).depthTest = false;
        (a.cone.material as THREE.Material).depthTest = false;
        a.renderOrder = 10;
        objs.push(a);
      }
    }
    for (const o of objs) this.recordGroup.add(o);
    const forces: THREE.Object3D[] = [];
    for (const r of rec.results) if (r.neck) forces.push(...this.loadObjects(r.neck));
    for (const o of forces) this.forceGroup.add(o);
    this.records.push({ rec, objs, forces, born: performance.now() });
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.acc += dt;
    // Nakładki: stare wyniki analizy blakną po 15 s.
    const now = performance.now();
    for (let i = this.records.length - 1; i >= 0; i--) {
      if (now - this.records[i]!.born > 15000) {
        for (const o of this.records[i]!.objs) this.recordGroup.remove(o);
        for (const o of this.records[i]!.forces) this.disposeObj(o, this.forceGroup);
        this.records.splice(i, 1);
      }
    }
    const bodies = this.d.bodies();
    this.updateBodyBoxes(bodies);
    this.liveAcc += dt;
    if (this.liveAcc >= 0.1 && this.showForces) {
      this.liveAcc = 0;
      this.updateLive(bodies);
    }
    if (this.acc < 0.25) return;
    this.acc = 0;
    this.statsEl.textContent = this.d.stats().join("\n");
    const hinged = bodies.filter((b) => b.kind === "hinged");
    this.bodiesEl.textContent =
      `razem ${bodies.length}: zawias ${hinged.length}, łańcuch ${bodies.filter((b) => b.kind === "tethered").length}, trwałe ${bodies.filter((b) => b.kind === "persistent").length}, swobodne ${bodies.filter((b) => b.kind === "free").length}\n` +
      hinged.map((b) => `#${b.id} ${b.mass.toFixed(0)} kg  naprężenie/wytrz. ${b.ratio.toFixed(2)}  zgięcie ${b.bend.toFixed(2)} rad${b.asleep ? "  (śpi)" : ""}`).join("\n");
    this.scanEl.textContent = this.log.length === 0 ? "brak" : this.log.map(this.formatScan).join("\n");
    if (this.inspected) this.inspectEl.textContent = this.inspected.text;
  }

  private formatScan = (r: ScanRecord): string => {
    const list = r.results.length === 0 ? "nic (konstrukcja trzyma)" : r.results.map((x) => `${x.kind} ${x.mass.toFixed(0)} kg ratio ${x.ratio.toFixed(2)}`).join("; ");
    return `${((performance.now() - r.at) / 1000).toFixed(0)} s temu, ${r.ms.toFixed(1)} ms: ${list}`;
  };

  private updateBodyBoxes(bodies: DebugBody[]): void {
    const show = this.showBodies;
    this.bodyGroup.visible = show;
    if (!show) return;
    while (this.boxPool.length < bodies.length) {
      const b = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xffffff));
      b.renderOrder = 9;
      (b.material as THREE.Material).depthTest = false;
      this.boxPool.push(b);
      this.bodyGroup.add(b);
    }
    for (let i = 0; i < this.boxPool.length; i++) {
      const h = this.boxPool[i]!;
      const b = bodies[i];
      h.visible = !!b;
      if (!b) continue;
      h.box.set(b.min, b.max);
      (h.material as THREE.LineBasicMaterial).color.setHex(COLORS[b.kind]!);
    }
    const hinged = bodies.filter((b) => b.pivot);
    while (this.pivotPool.length < hinged.length) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3030, depthTest: false }));
      m.renderOrder = 10;
      this.pivotPool.push(m);
      this.bodyGroup.add(m);
    }
    for (let i = 0; i < this.pivotPool.length; i++) {
      const m = this.pivotPool[i]!;
      const b = hinged[i];
      m.visible = !!b;
      if (b?.pivot) {
        m.position.copy(b.pivot);
        (m.material as THREE.MeshBasicMaterial).color.setHex(ratioColor(b.ratio));
      }
    }
  }

  private inspect(cx: number, cy: number): void {
    const rect = this.d.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.d.camera);
    const hit = this.d.raycast(ray.ray.origin, ray.ray.direction);
    if (!hit) {
      this.inspected = { point: new THREE.Vector3(), text: "brak trafienia (niebo)" };
      this.inspectMarker.visible = false;
      this.inspectEl.textContent = this.inspected.text;
      return;
    }
    const f = this.d.getField();
    const c = f.cell;
    const inside = hit.point.clone().addScaledVector(ray.ray.direction, c * 0.6);
    const i = Math.round(inside.x / c), j = Math.round(inside.y / c), k = Math.round(inside.z / c);
    const n = f.inRange(i, j, k) ? f.idx(i, j, k) : -1;
    const mat = n >= 0 && f.material[n]! > 0 ? materialIdFromIndex(f.material[n]!) : "—";
    const GR = ["brak", "x", "y", "z", "krzyżowe"];
    const text =
      `punkt  ${hit.point.x.toFixed(3)}, ${hit.point.y.toFixed(3)}, ${hit.point.z.toFixed(3)} m\n` +
      `komórka ${i}, ${j}, ${k}   odl. ${hit.point.distanceTo(this.d.camera.position).toFixed(2)} m\n` +
      `materiał (promień) ${hit.materialId}${hit.body !== undefined ? `   ciało #${hit.body}` : "   świat"}   grubość ${(hit.thickness * 100).toFixed(1)} cm\n` +
      (n >= 0 ? `pole: ${mat}, gęstość ${f.density[n]!.toFixed(2)}, słoje ${GR[f.grain.get(n)] ?? f.grain.get(n)}\n` : "") +
      `masa 5×5×5 komórek wokół: ${this.solidAround(f, i, j, k)}/125 punktów bryły`;
    this.inspected = { point: hit.point.clone(), text };
    this.inspectMarker.position.copy(hit.point);
    this.inspectMarker.visible = true;
    this.inspectEl.textContent = text;
  }

  private solidAround(f: DensityField, i: number, j: number, k: number): number {
    let c = 0;
    for (let dk = -2; dk <= 2; dk++) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) if (f.get(i + di, j + dj, k + dk) >= 0.5) c++;
    return c;
  }

  /** Sucha analiza nośności okolicy klikniętego punktu: wszystkie kawałki z naprężeniem > 0 (nic nie jest zmieniane). */
  private previewScan(): void {
    if (!this.inspected || !this.inspectMarker.visible) {
      this.inspectEl.textContent = "najpierw kliknij punkt w scenie";
      return;
    }
    this.clearPreview();
    const f = this.d.getField();
    const c = f.cell;
    const p = this.inspected.point;
    const i = Math.round(p.x / c), j = Math.round(p.y / c), k = Math.round(p.z / c);
    const R = 12;
    const t0 = performance.now();
    const secs = scanSections(f, { i0: i - R, j0: j - R, k0: k - R, i1: i + R, j1: j + R, k1: k + R }, this.d.materials, 1e-6, 1);
    const ms = performance.now() - t0;
    const lines: string[] = [`podgląd (${ms.toFixed(1)} ms, bez zmian w świecie):`];
    secs.forEach((s, q) => {
      const col = new THREE.Color(ratioColor(s.neck.ratio));
      const step = Math.max(1, Math.floor(s.points.length / 4000));
      const pos: number[] = [];
      for (let m = 0; m < s.points.length; m += step) {
        const n = s.points[m]!;
        const kk = Math.floor(n / (f.nx * f.ny)), rem = n - kk * f.nx * f.ny, jj = Math.floor(rem / f.nx), ii = rem - jj * f.nx;
        pos.push(ii * c, jj * c, kk * c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: col, size: 0.018, transparent: true, opacity: 0.55, depthTest: false }));
      pts.renderOrder = 8;
      this.previewGroup.add(pts);
      const sph = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), new THREE.MeshBasicMaterial({ color: col, depthTest: false }));
      sph.position.set(s.neck.center.x, s.neck.center.y, s.neck.center.z);
      sph.renderOrder = 10;
      this.previewGroup.add(sph);
      const a = new THREE.ArrowHelper(new THREE.Vector3(s.neck.normal.x, s.neck.normal.y, s.neck.normal.z), sph.position, 0.35, col.getHex(), 0.09, 0.06);
      (a.line.material as THREE.Material).depthTest = false;
      (a.cone.material as THREE.Material).depthTest = false;
      this.previewGroup.add(a);
      const mat = this.d.materials.get(materialIdFromIndex(s.neck.materialIdx || 1));
      for (const o of this.loadObjects(s.neck)) {
        this.forceGroup.add(o);
        this.previewForces.push(o);
      }
      lines.push(`#${q + 1} ${mat?.name ?? "?"}  ${s.mass.toFixed(0)} kg  ratio ${s.neck.ratio.toFixed(3)}  przekrój ${(s.neck.area * 1e4).toFixed(0)} cm² (${(s.neck.width * 100).toFixed(0)}×${(s.neck.thickness * 100).toFixed(0)} cm)`);
    });
    if (secs.length === 0) lines.push("brak wiszących kawałków w tym oknie");
    this.scanEl.textContent = lines.join("\n");
    this.acc = -2; // nie nadpisuj listy przez chwilę
  }

  private clearPreview(): void {
    for (const o of this.previewForces) this.disposeObj(o, this.forceGroup);
    this.previewForces = [];
    for (const o of [...this.previewGroup.children]) {
      this.previewGroup.remove(o);
      if (o instanceof THREE.Points || o instanceof THREE.Mesh) o.geometry.dispose();
    }
  }

  private clearOverlays(): void {
    for (const r of this.records) {
      for (const o of r.objs) this.recordGroup.remove(o);
      for (const o of r.forces) this.disposeObj(o, this.forceGroup);
    }
    this.records = [];
    this.clearPreview();
    this.inspectMarker.visible = false;
  }

  // --- wektory sił i przeciążenia ---
  private vlen(forceN: number): number {
    return Math.min(1.2, Math.max(0.08, (Math.abs(forceN) / 1000) * this.forceScale)); // forceScale w m na kN
  }
  private arrow(origin: THREE.Vector3, dir: THREE.Vector3, len: number, color: number): THREE.ArrowHelper | null {
    if (dir.lengthSq() < 1e-12) return null;
    const a = new THREE.ArrowHelper(dir.clone().normalize(), origin, len, color, Math.min(0.08, len * 0.4), Math.min(0.05, len * 0.25));
    (a.line.material as THREE.Material).depthTest = false;
    (a.cone.material as THREE.Material).depthTest = false;
    a.renderOrder = 11;
    return a;
  }
  private line(a: THREE.Vector3, b: THREE.Vector3, color: number): THREE.Line {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color, depthTest: false }));
    l.renderOrder = 11;
    return l;
  }
  /** Słupek przeciążenia: długość ∝ naprężenie/wytrzymałość (do 3), biała kreska = granica (1,0), kolor wg stanu. */
  private bar(pos: THREE.Vector3, ratio: number): THREE.Object3D[] {
    const unit = 0.2;
    const top = pos.clone().add(new THREE.Vector3(0, Math.min(ratio, 3) * unit, 0));
    const objs: THREE.Object3D[] = [this.line(pos, top, ratioColor(ratio))];
    const t = pos.clone().add(new THREE.Vector3(0, unit, 0));
    objs.push(this.line(t.clone().add(new THREE.Vector3(-0.04, 0, 0)), t.clone().add(new THREE.Vector3(0.04, 0, 0)), 0xffffff));
    return objs;
  }
  private label(text: string, pos: THREE.Vector3): THREE.Sprite {
    const lines = text.split("\n");
    const cv = document.createElement("canvas");
    cv.width = 320;
    cv.height = 20 + lines.length * 22;
    const g = cv.getContext("2d")!;
    g.fillStyle = "rgba(8,12,18,.78)";
    g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = "#e8f4ff";
    g.font = "16px monospace";
    lines.forEach((ln, i) => g.fillText(ln, 8, 24 + i * 22));
    const tex = new THREE.CanvasTexture(cv);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    sp.scale.set(cv.width / 640, cv.height / 640, 1);
    sp.position.copy(pos);
    sp.renderOrder = 12;
    return sp;
  }
  private disposeObj(o: THREE.Object3D, from: THREE.Object3D): void {
    from.remove(o);
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.SpriteMaterial | undefined;
      if (mat && "map" in mat && mat.map) mat.map.dispose();
      mat?.dispose?.();
    });
  }

  /** Wektory sił dla przekroju: ciężar w środku masy, składowe reakcji (osiowa, ścinanie), ramię, słupek i opis. */
  private loadObjects(neck: Neck): THREE.Object3D[] {
    const L = neck.load;
    if (!L) return [];
    const out: THREE.Object3D[] = [];
    const com = new THREE.Vector3(L.com.x, L.com.y, L.com.z);
    const cen = new THREE.Vector3(neck.center.x, neck.center.y, neck.center.z);
    const n = new THREE.Vector3(neck.normal.x, neck.normal.y, neck.normal.z);
    const W = L.mass * 9.81;
    const push = (o: THREE.Object3D | null) => o && out.push(o);
    push(this.arrow(com, new THREE.Vector3(0, -1, 0), this.vlen(W), 0xffffff)); // ciężar
    push(this.arrow(cen, n, this.vlen(L.axial), 0x40d0ff)); // składowa osiowa reakcji (rozciągająca, gdy ku reszcie)
    const react = new THREE.Vector3(0, W, 0);
    const shearVec = react.clone().addScaledVector(n, -react.dot(n));
    push(this.arrow(cen, shearVec, this.vlen(L.shear), 0xffe040)); // ścinanie
    out.push(this.line(cen, com, 0xc080ff)); // ramię momentu
    out.push(...this.bar(cen, neck.ratio));
    const up = cen.clone().add(new THREE.Vector3(0, Math.min(neck.ratio, 3) * 0.2 + 0.12, 0));
    out.push(this.label(`ratio ${neck.ratio.toFixed(2)} [${L.mode === "crush" ? "zgniatanie" : L.mode === "slide" ? "poślizg" : "rozciąganie"}]  σ ${(L.sigma / 1e6).toFixed(2)} / ${(L.strength / 1e6).toFixed(2)} MPa\n${L.mass.toFixed(0)} kg  W ${(W / 1000).toFixed(2)} kN  przekrój ${(neck.area * 1e4).toFixed(0)} cm²\nN ${(L.axial / 1000).toFixed(2)}  V ${(L.shear / 1000).toFixed(2)} kN  M ${(L.moment / 1000).toFixed(2)} kNm`, up));
    return out;
  }

  /** Obciążenia „na żywo”: zawiasy (ciężar, siła reakcji, ramię, słupek) i belki na podporach (obciążenie, słupek). */
  private updateLive(bodies: DebugBody[]): void {
    for (const o of [...this.liveGroup.children]) this.disposeObj(o, this.liveGroup);
    for (const b of bodies) {
      if (!b.pivot) continue;
      const W = b.mass * 9.81;
      const o: Array<THREE.Object3D | null> = [
        this.arrow(b.com, new THREE.Vector3(0, -1, 0), this.vlen(W), 0xffffff),
        b.force ? this.arrow(b.pivot, b.force, this.vlen(b.force.length()), 0x40d0ff) : null,
        this.line(b.pivot, b.com, 0xc080ff),
        ...this.bar(b.pivot, b.ratio),
        this.label(`zawias #${b.id}  naprężenie/wytrzymałość ${b.ratio.toFixed(2)}${b.force ? `\nreakcja ${(b.force.length() / 1000).toFixed(2)} kN  zgięcie ${b.bend.toFixed(2)} rad` : ""}`, b.pivot.clone().add(new THREE.Vector3(0, Math.min(b.ratio, 3) * 0.2 + 0.12, 0))),
      ];
      for (const x of o) if (x) this.liveGroup.add(x);
    }
    for (const bm of this.d.beams()) {
      const a = this.arrow(bm.pos.clone().add(new THREE.Vector3(0, this.vlen(bm.load), 0)), new THREE.Vector3(0, -1, 0), this.vlen(bm.load), 0x40d0ff);
      if (a) this.liveGroup.add(a);
      for (const x of this.bar(bm.pos.clone().add(new THREE.Vector3(0.18, 0, 0)), bm.ratio)) this.liveGroup.add(x);
      this.liveGroup.add(this.label(`${bm.name}${bm.broken ? " PĘKŁA" : ""}\nobciążenie ${(bm.load / 1000).toFixed(2)} kN  ratio ${bm.ratio.toFixed(2)}`, bm.pos.clone().add(new THREE.Vector3(0.18, Math.min(bm.ratio, 3) * 0.2 + 0.12, 0))));
    }
  }

  screenshot(): void {
    const { renderer, scene, camera } = this.d;
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      const d = new Date();
      const pad = (x: number) => String(x).padStart(2, "0");
      a.download = `ballistic-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, "image/png");
  }

  private setWire(v: boolean): void {
    this.wire = v;
    this.d.terrainMaterial.wireframe = this.enabled && v;
  }
  private setNoFog(v: boolean): void {
    this.noFog = v;
    this.d.scene.fog = this.enabled && v ? null : this.fog;
  }

  // --- elementy interfejsu ---
  /** Rozwijana grupa (akordeon); kolejne przyciski, pola i przełączniki trafiają do niej. Stan otwarcia pamiętany w przeglądarce. */
  fold(text: string, open = false, atTop = false): HTMLElement {
    const KEY = "bfps.dbg.open";
    let saved: Record<string, boolean> = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { /* brak pamięci */ }
    const d = document.createElement("details");
    d.open = saved[text] ?? open;
    d.style.cssText = "margin:3px 0;border-top:1px solid #243244";
    const sm = document.createElement("summary");
    sm.textContent = text;
    sm.style.cssText = "cursor:pointer;color:#8fc4ff;font-weight:bold;padding:3px 0;user-select:none";
    const body = document.createElement("div");
    body.style.cssText = "padding:2px 0 4px 6px";
    d.append(sm, body);
    d.addEventListener("toggle", () => {
      try {
        const o = JSON.parse(localStorage.getItem(KEY) ?? "{}");
        o[text] = d.open;
        localStorage.setItem(KEY, JSON.stringify(o));
      } catch { /* brak pamięci */ }
    });
    (atTop ? this.top : this.root).appendChild(d);
    this.cur = body;
    return body;
  }
  section(text: string, open = false): HTMLPreElement {
    this.fold(text, open);
    const p = document.createElement("pre");
    p.style.cssText = "margin:0 0 4px;white-space:pre-wrap;word-break:break-word;font:inherit;color:#cfe3f2";
    this.cur.appendChild(p);
    return p;
  }
  button(label: string, cb: () => void, hint?: string): void {
    const b = document.createElement("button");
    b.textContent = label;
    if (hint) b.title = hint;
    b.style.cssText = "display:block;width:100%;margin:3px 0;padding:4px;background:#22364a;color:#e8f4ff;border:1px solid #3a5670;border-radius:3px;font:inherit;cursor:pointer;text-align:left";
    // Akcja z devtools nie jest następstwem starego trafienia: bez tego `late` liczy opóźnienie od ostatniego wybuchu (np. 30 s).
    b.addEventListener("click", () => { clearImpact(); cb(); b.blur(); });
    this.cur.appendChild(b);
  }
  check(label: string, init: boolean, cb: (v: boolean) => void): void {
    const l = document.createElement("label");
    l.style.cssText = "display:block;cursor:pointer;margin:2px 0";
    const i = document.createElement("input");
    i.type = "checkbox";
    i.checked = init;
    i.addEventListener("change", () => { cb(i.checked); i.blur(); });
    l.append(i, " " + label);
    this.cur.appendChild(l);
  }
  select(label: string, options: Array<[string, string]>, init: string, cb: (v: string) => void): HTMLSelectElement {
    const l = document.createElement("label");
    l.style.cssText = "display:block;margin:3px 0";
    const sel = document.createElement("select");
    sel.style.cssText = "width:100%;margin-top:2px;background:#16212e;color:#e8f4ff;border:1px solid #3a5670;font:inherit;padding:3px";
    for (const [v, t] of options) { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o); }
    sel.value = init;
    sel.addEventListener("change", () => { cb(sel.value); sel.blur(); });
    l.append(label, document.createElement("br"), sel);
    this.cur.appendChild(l);
    return sel;
  }
  slider(label: string, min: number, max: number, step: number, init: number, cb: (v: number) => void): void {
    const l = document.createElement("label");
    l.style.cssText = "display:block;margin:2px 0";
    const val = document.createElement("span");
    val.textContent = String(init);
    const i = document.createElement("input");
    i.type = "range";
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.value = String(init);
    i.style.cssText = "width:150px;vertical-align:middle";
    i.addEventListener("input", () => {
      val.textContent = i.value;
      cb(Number(i.value));
    });
    l.append(label + " ", i, " ", val);
    this.cur.appendChild(l);
  }
}
