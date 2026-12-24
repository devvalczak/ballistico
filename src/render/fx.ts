import * as THREE from "three";

/**
 * Efekty strzału i trafienia (tylko wygląd, bez wpływu na fizykę): błysk wylotowy ze światłem, smuga za pociskiem, ślady po trafieniach
 * na ścianach (znikają razem z materiałem), łuski wyrzucane z broni, iskry przy rykoszecie i trafieniu w metal, wstrząs kamery od fali.
 * Wszystko w buforach o stałym rozmiarze (InstancedMesh, LineSegments): bez alokacji obiektów sceny w trakcie gry, bez nowych shaderów.
 */

const MAX_TRACERS = 192;
const MAX_DECALS = 700;
const MAX_CASINGS = 120;
const MAX_SPARKS = 400;
const GRAVITY = 9.81;
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export interface TracerHead { pos: THREE.Vector3; dir: THREE.Vector3; travelled: number; speed: number; diameterM: number }

/** Ślad: otwór po pocisku albo krew (osobna siatka i tekstura). */
type DecalKind = "hole" | "blood";
interface Decal { pos: THREE.Vector3; probe: THREE.Vector3 }
interface Casing { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; life: number; bounced: boolean; plastic: boolean; rest: boolean }
interface Spark { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number }

export class FxSystem {
  private flashLight = new THREE.PointLight(0xffc070, 0, 6, 2);
  private flashSprite: THREE.Sprite;
  private flashLeft = 0;
  private tracers: THREE.InstancedMesh;
  private decalMesh: Record<DecalKind, THREE.InstancedMesh>;
  private decals: Record<DecalKind, (Decal | undefined)[]> = { hole: [], blood: [] };
  private decalNext: Record<DecalKind, number> = { hole: 0, blood: 0 };
  private decalCheck = 0;
  private casingMesh: THREE.InstancedMesh;
  private shellMesh: THREE.InstancedMesh;
  private casings: Casing[] = [];
  private sparkList: Spark[] = [];
  private sparkGeo = new THREE.BufferGeometry();
  private sparkLines: THREE.LineSegments;
  private shakeAmp = 0;
  private shakeT = 0;
  private pendingShakes: { at: number; amp: number }[] = [];
  private clock = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private v = new THREE.Vector3();
  /** Łuska uderza w podłoże pierwszy raz (dźwięk). */
  onCasingBounce: ((at: THREE.Vector3, speed: number, plastic: boolean) => void) | null = null;

  constructor(private scene: THREE.Scene, private solidAt: (p: THREE.Vector3) => boolean) {
    // Błysk: światło punktowe stale w scenie (zmiana liczby świateł kompilowałaby wszystkie shadery), zapalane na 1–2 klatki.
    this.flashLight.castShadow = false;
    scene.add(this.flashLight);
    this.flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), color: 0xffd090, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flashSprite.visible = false;
    this.flashSprite.renderOrder = 10;
    scene.add(this.flashSprite);

    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.85, depthWrite: false });
    this.tracers = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, true), tracerMat, MAX_TRACERS);
    this.tracers.count = 0;
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);

    const decals = (mat: THREE.Material): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, MAX_DECALS);
      m.count = 0;
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DECALS * 3).fill(1), 3);
      scene.add(m);
      return m;
    };
    const flat = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    this.decalMesh = {
      hole: decals(new THREE.MeshLambertMaterial({ map: holeTexture(), ...flat })),
      blood: decals(new THREE.MeshStandardMaterial({ map: bloodTexture(), roughness: 0.22, metalness: 0, ...flat })),
    };

    const brass = new THREE.MeshStandardMaterial({ color: 0xc9a043, metalness: 0.85, roughness: 0.35 });
    this.casingMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.045, 8), brass, MAX_CASINGS);
    this.casingMesh.count = 0;
    this.casingMesh.frustumCulled = false;
    this.casingMesh.castShadow = false;
    scene.add(this.casingMesh);
    const hull = new THREE.MeshStandardMaterial({ color: 0xa3241e, metalness: 0.1, roughness: 0.6 });
    this.shellMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.07, 10), hull, 24);
    this.shellMesh.count = 0;
    this.shellMesh.frustumCulled = false;
    scene.add(this.shellMesh);

    this.sparkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 6), 3));
    this.sparkGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 6), 3));
    this.sparkGeo.setDrawRange(0, 0);
    this.sparkLines = new THREE.LineSegments(this.sparkGeo, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    this.sparkLines.frustumCulled = false;
    scene.add(this.sparkLines);
  }

  /** Błysk wylotowy w punkcie lufy; `scale` z energii (śrut i 7.62 większy, granatnik największy). */
  muzzleFlash(at: THREE.Vector3, dir: THREE.Vector3, scale: number): void {
    this.flashLight.position.copy(at).addScaledVector(dir, 0.1);
    this.flashLight.intensity = 6 * scale;
    this.flashLight.distance = 4 + 4 * scale;
    this.flashSprite.position.copy(at).addScaledVector(dir, 0.05 + 0.06 * scale);
    this.flashSprite.scale.setScalar(0.14 * scale);
    this.flashSprite.material.rotation = Math.random() * Math.PI;
    this.flashSprite.visible = true;
    this.flashLeft = 0.045;
  }

  /** Łuska wyrzucona w prawo i w górę z okna wyrzutowego. */
  ejectCasing(at: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, fwd: THREE.Vector3, plastic: boolean): void {
    const vel = new THREE.Vector3().addScaledVector(right, 2.2 + Math.random() * 1.2).addScaledVector(up, 1.4 + Math.random() * 0.8).addScaledVector(fwd, -0.3 + Math.random() * 0.4);
    const c: Casing = { pos: at.clone(), vel, rot: new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.PI / 2), spin: new THREE.Vector3((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30), life: 8, bounced: false, plastic, rest: false };
    const list = this.casings;
    if (list.length >= MAX_CASINGS) list.shift();
    if (plastic && list.filter((x) => x.plastic).length >= 24) list.splice(list.findIndex((x) => x.plastic), 1);
    list.push(c);
  }

  /** Iskry z punktu: `count` odcinków w stożku wokół `dir`. */
  sparks(at: THREE.Vector3, dir: THREE.Vector3, count: number, speed: number, spread = 0.6): void {
    for (let i = 0; i < count; i++) {
      if (this.sparkList.length >= MAX_SPARKS) this.sparkList.shift();
      const d = new THREE.Vector3(dir.x + (Math.random() - 0.5) * 2 * spread, dir.y + (Math.random() - 0.5) * 2 * spread, dir.z + (Math.random() - 0.5) * 2 * spread).normalize();
      const life = 0.12 + Math.random() * 0.3;
      this.sparkList.push({ pos: at.clone(), vel: d.multiplyScalar(speed * (0.4 + Math.random() * 0.8)), life, max: life });
    }
  }

  /**
   * Ślad po trafieniu na powierzchni (ciemny otwór z obwódką w kolorze materiału). `probe`: punkt, który musi zostać w materiale,
   * żeby ślad trwał (zniszczenie ściany go usuwa). `radius` w metrach.
   */
  decal(at: THREE.Vector3, normal: THREE.Vector3, radius: number, color: [number, number, number], kind: DecalKind = "hole"): void {
    const mesh = this.decalMesh[kind], n = normal.clone().normalize();
    const pos = at.clone().addScaledVector(n, 0.004);
    // Punkt kontrolny: pierwszy materiał pod śladem (trafienie mogło już wybić płytki krater), 2 cm w głąb. Brak materiału = brak śladu.
    const probe = at.clone();
    let found = false;
    for (let k = 0; k < 30 && !found; k++) {
      probe.addScaledVector(n, -0.01);
      found = this.solidAt(probe);
    }
    if (!found) return;
    probe.addScaledVector(n, -0.02);
    const i = this.decalNext[kind];
    this.decalNext[kind] = (i + 1) % MAX_DECALS;
    this.decals[kind][i] = { pos, probe };
    this.q.setFromUnitVectors(Z, n);
    this.q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.random() * Math.PI * 2));
    this.s.setScalar(radius * 2);
    this.m.compose(pos, this.q, this.s);
    mesh.setMatrixAt(i, this.m);
    mesh.setColorAt(i, new THREE.Color(color[0], color[1], color[2]));
    mesh.count = Math.max(mesh.count, i + 1);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }

  /** Wstrząs kamery od fali (0–1), po czasie dojścia `delayS`. */
  shake(amount: number, delayS = 0): void {
    if (amount > 0.01) this.pendingShakes.push({ at: this.clock + delayS, amp: amount });
  }

  /** Dodaje wstrząs do obrotu kamery (po ustawieniu yaw/pitch, przed renderem). */
  applyShake(camera: THREE.Camera): void {
    if (this.shakeAmp < 1e-4) return;
    const t = this.shakeT;
    const a = this.shakeAmp * 0.035;
    camera.rotation.x += a * Math.sin(t * 47) * 0.8;
    camera.rotation.y += a * Math.sin(t * 39 + 1.3);
    camera.rotation.z += a * Math.sin(t * 31 + 2.1) * 0.6;
  }

  get decalCount(): number { return this.decals.hole.filter(Boolean).length + this.decals.blood.filter(Boolean).length; }
  get casingCount(): number { return this.casings.length; }

  /** `heads`: pociski w locie (smugi rysujemy za nimi). `dt` = czas symulacji (pauza zatrzymuje łuski i iskry). */
  update(dt: number, realDt: number, heads: Iterable<TracerHead>): void {
    this.clock += realDt;
    // Błysk
    if (this.flashLeft > 0) {
      this.flashLeft -= realDt;
      if (this.flashLeft <= 0) { this.flashLight.intensity = 0; this.flashSprite.visible = false; }
      else this.flashLight.intensity *= 0.5;
    }
    // Smugi: odcinek za pociskiem o długości drogi w ok. 1/30 s (w slow-mo krótka, przy pełnej prędkości długa), nie dłuższy niż przebyty tor.
    let n = 0;
    for (const h of heads) {
      if (n >= MAX_TRACERS) break;
      const len = Math.min(h.travelled, Math.max(0.25, Math.min(14, h.speed / 30)));
      if (len < 0.05) continue;
      this.v.copy(h.pos).addScaledVector(h.dir, -len / 2);
      this.q.setFromUnitVectors(Y, h.dir);
      const w = Math.max(0.006, h.diameterM * 1.6);
      this.s.set(w, len, w);
      this.m.compose(this.v, this.q, this.s);
      this.tracers.setMatrixAt(n++, this.m);
    }
    this.tracers.count = n;
    if (n > 0) this.tracers.instanceMatrix.needsUpdate = true;
    // Wstrząs
    for (let i = this.pendingShakes.length - 1; i >= 0; i--) {
      const p = this.pendingShakes[i]!;
      if (p.at > this.clock) continue;
      this.shakeAmp = Math.min(1.5, this.shakeAmp + p.amp);
      this.pendingShakes.splice(i, 1);
    }
    this.shakeT += realDt;
    this.shakeAmp *= Math.exp(-realDt / 0.18);
    // Ślady: co 0,25 s sprawdzamy, czy pod śladem nadal jest materiał.
    this.decalCheck -= realDt;
    if (this.decalCheck <= 0) {
      this.decalCheck = 0.25;
      for (const kind of ["hole", "blood"] as const) {
        const list = this.decals[kind], mesh = this.decalMesh[kind];
        let changed = false;
        for (let i = 0; i < list.length; i++) {
          const d = list[i];
          if (!d || this.solidAt(d.probe)) continue;
          list[i] = undefined;
          this.m.makeScale(0, 0, 0);
          mesh.setMatrixAt(i, this.m);
          changed = true;
        }
        if (changed) mesh.instanceMatrix.needsUpdate = true;
      }
    }
    if (dt > 0) { this.stepCasings(dt); this.stepSparks(dt); }
    this.drawCasings();
    this.drawSparks();
  }

  private stepCasings(dt: number): void {
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i]!;
      c.life -= dt;
      if (c.life <= 0) { this.casings.splice(i, 1); continue; }
      if (c.rest) { if (!this.solidAt(this.v.copy(c.pos).setY(c.pos.y - 0.02))) c.rest = false; else continue; }
      c.vel.y -= GRAVITY * dt;
      this.v.copy(c.pos).addScaledVector(c.vel, dt);
      if (this.solidAt(this.v)) {
        const speed = c.vel.length();
        if (!c.bounced || speed > 1.2) this.onCasingBounce?.(c.pos, speed, c.plastic);
        c.bounced = true;
        // Odbicie bez znajomości normalnej: zakładamy podłoże (odwrócenie pionu), tarcie w poziomie, spowolnienie obrotu.
        c.vel.set(c.vel.x * 0.45, Math.abs(c.vel.y) * 0.3, c.vel.z * 0.45);
        c.spin.multiplyScalar(0.5);
        if (c.vel.lengthSq() < 0.09) { c.rest = true; c.rot.x = Math.PI / 2; c.rot.z = 0; c.vel.set(0, 0, 0); }
        continue;
      }
      c.pos.copy(this.v);
      c.rot.x += c.spin.x * dt; c.rot.y += c.spin.y * dt; c.rot.z += c.spin.z * dt;
    }
  }

  private drawCasings(): void {
    let b = 0, p = 0;
    for (const c of this.casings) {
      this.q.setFromEuler(c.rot);
      this.v.copy(c.pos);
      if (c.rest) this.v.y += c.plastic ? 0.0105 : 0.0048;
      this.m.compose(this.v, this.q, this.s.set(1, 1, 1));
      if (c.plastic) this.shellMesh.setMatrixAt(p++, this.m);
      else this.casingMesh.setMatrixAt(b++, this.m);
    }
    this.casingMesh.count = b;
    this.shellMesh.count = p;
    if (b) this.casingMesh.instanceMatrix.needsUpdate = true;
    if (p) this.shellMesh.instanceMatrix.needsUpdate = true;
  }

  private stepSparks(dt: number): void {
    for (let i = this.sparkList.length - 1; i >= 0; i--) {
      const s = this.sparkList[i]!;
      s.life -= dt;
      if (s.life <= 0) { this.sparkList.splice(i, 1); continue; }
      s.vel.y -= GRAVITY * dt;
      s.vel.multiplyScalar(Math.exp(-dt * 2));
      s.pos.addScaledVector(s.vel, dt);
    }
  }

  private drawSparks(): void {
    const pos = this.sparkGeo.attributes.position as THREE.BufferAttribute;
    const col = this.sparkGeo.attributes.color as THREE.BufferAttribute;
    const P = pos.array as Float32Array, C = col.array as Float32Array;
    let k = 0;
    for (const s of this.sparkList) {
      const f = s.life / s.max;
      const tail = 0.012; // długość smugi iskry ~ droga w 12 ms
      P[k * 6] = s.pos.x; P[k * 6 + 1] = s.pos.y; P[k * 6 + 2] = s.pos.z;
      P[k * 6 + 3] = s.pos.x - s.vel.x * tail; P[k * 6 + 4] = s.pos.y - s.vel.y * tail; P[k * 6 + 5] = s.pos.z - s.vel.z * tail;
      // Kolor stygnącego metalu: biało-żółty → pomarańczowy → ciemnoczerwony.
      const r = 1, g = 0.35 + 0.6 * f, bl = 0.1 + 0.5 * f * f;
      C[k * 6] = r * f + 0.2; C[k * 6 + 1] = g * f; C[k * 6 + 2] = bl * f;
      C[k * 6 + 3] = r * f * 0.5; C[k * 6 + 4] = g * f * 0.3; C[k * 6 + 5] = 0;
      k++;
    }
    this.sparkGeo.setDrawRange(0, k * 2);
    if (k) { pos.needsUpdate = true; col.needsUpdate = true; }
  }

  /** Rozgrzewka shaderów (wszystkie rodzaje efektów widoczne w jednej klatce przy starcie). */
  warm(at: THREE.Vector3): void {
    const d = new THREE.Vector3(0, 0, -1);
    this.muzzleFlash(at.clone().add(new THREE.Vector3(0, 0, -1)), d, 1);
    this.ejectCasing(at.clone().add(new THREE.Vector3(0, 0, -1)), new THREE.Vector3(1, 0, 0), Y, d, false);
    this.ejectCasing(at.clone().add(new THREE.Vector3(0, 0, -1)), new THREE.Vector3(1, 0, 0), Y, d, true);
    this.sparks(at.clone().add(new THREE.Vector3(0, 0, -1)), d, 3, 2);
    this.decal(at.clone().add(new THREE.Vector3(0, 0, -1)), new THREE.Vector3(0, 0, 1), 0.02, [0.5, 0.5, 0.5]);
    this.update(0.001, 0.001, [{ pos: at.clone().add(new THREE.Vector3(0, 0, -2)), dir: d, travelled: 1, speed: 100, diameterM: 0.006 }]);
  }

  clear(): void {
    this.decals = { hole: [], blood: [] };
    this.decalNext = { hole: 0, blood: 0 };
    this.decalMesh.hole.count = this.decalMesh.blood.count = 0;
    this.casings = [];
    this.sparkList = [];
    this.tracers.count = 0;
    this.drawCasings();
    this.drawSparks();
    this.flashLight.intensity = 0;
    this.flashSprite.visible = false;
    this.pendingShakes = [];
    this.shakeAmp = 0;
  }
}

/** Gwiazdka błysku: jasny środek i kilka promieni. */
function flashTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,240,1)");
  grd.addColorStop(0.2, "rgba(255,210,120,0.9)");
  grd.addColorStop(0.5, "rgba(255,140,40,0.35)");
  grd.addColorStop(1, "rgba(255,100,20,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  g.globalCompositeOperation = "lighter";
  g.strokeStyle = "rgba(255,220,150,0.7)";
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Otwór: ciemny środek, szorstka obwódka (kolor instancji = kolor materiału), przezroczyste brzegi. */
function holeTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(10,8,6,1)");
  grd.addColorStop(0.28, "rgba(20,16,12,0.95)");
  grd.addColorStop(0.42, "rgba(90,84,78,0.8)");
  grd.addColorStop(0.7, "rgba(150,145,140,0.35)");
  grd.addColorStop(1, "rgba(160,160,160,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  // Drobne pęknięcia promieniste wokół otworu.
  g.strokeStyle = "rgba(30,26,22,0.6)";
  g.lineWidth = 1;
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * Math.PI * 2, r = 12 + Math.random() * 16;
    g.beginPath(); g.moveTo(32 + Math.cos(a) * 8, 32 + Math.sin(a) * 8); g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Plama krwi: nieregularna kałuża z języczkami i kroplami wokół; biała (kolor z instancji), krawędź ostra, środek ciemniejszy. */
function bloodTexture(): THREE.Texture {
  const N = 128, c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  const lobes = Array.from({ length: 6 }, () => [Math.random() * Math.PI * 2, 0.15 + Math.random() ** 2 * 0.6]);
  g.fillStyle = "#fff";
  g.beginPath();
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    let r = 30 + 4 * Math.sin(a * 2 + 0.7) + 2.5 * Math.sin(a * 5 + 1) + 1 * Math.sin(a * 11 + 2);
    for (const [b, k] of lobes) r += 22 * k! * Math.exp(-(((Math.atan2(Math.sin(a - b!), Math.cos(a - b!))) / 0.24) ** 2));
    g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  g.fill();
  for (let i = 0; i < 22; i++) { const a = Math.random() * Math.PI * 2, r = 38 + Math.random() * 23; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 0.7 + Math.random() ** 2 * 3, 0, 7); g.fill(); }
  const img = g.getImageData(0, 0, N, N);
  for (let i = 0; i < N * N; i++) { const r = Math.hypot((i % N) - 64, Math.floor(i / N) - 64), v = 255 * (0.55 + 0.45 * Math.min(1, r / 40)); img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = img.data[i * 4 + 3]! * 0.93; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
