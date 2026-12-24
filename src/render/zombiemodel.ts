import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Wygląd zombie modelowany w kodzie: każda część ciała to gładka bryła (elipsoida lub bryła obrotowa z profilu) z odkształceniem
 * szumem (nierówności, zapadnięte oczodoły, łuk brwiowy, garb), kolorem wierzchołków (skóra z siniakami, brud, podarte ubranie,
 * rany, zakrzepła krew) i szczegółami (zęby, uszy, dłonie z palcami w szponach, buty). Części są w układzie stawu, w którym wisi
 * pudełko trafień z `zombies.ts`, więc wygląd zgadza się z balistyką. Warianty (skóra, ubranie, budowa, włosy, rany) liczymy raz
 * i dzielimy geometrię między postacie.
 */

export type Rgb = [number, number, number];
export type ShirtKind = "tee" | "long" | "none" | "vest";

export interface ZombieVariant {
  skin: Rgb; shirt: Rgb; pants: Rgb;
  shirtKind: ShirtKind;
  tornPants: boolean;
  shoes: boolean;
  /** Pokrycie włosami czubka głowy (0 = łysy). */
  hair: number;
  /** Szerokość sylwetki (1 = przeciętna). */
  build: number;
  /** Ziarno szumu (rany, rozdarcia). */
  seed: number;
  /** Ilość ran i krwi (0–1). */
  gore: number;
}

/** Geometrie jednego wariantu w układach stawów (patrz `zombies.ts: build`). */
export interface ZombieGeoms {
  pelvis: THREE.BufferGeometry; torso: THREE.BufferGeometry; neck: THREE.BufferGeometry;
  head: THREE.BufferGeometry; jaw: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry; foreArm: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry;
}

const SKINS = ["#8d9878", "#a1987a", "#7e898d", "#8a7f69", "#99a08a", "#776e5e"];
const SHIRTS = ["#5b5f4c", "#78736a", "#3a4250", "#5a3e2b", "#7a2f26", "#4b4f3a", "#605a6e"];
const PANTS = ["#2d2f36", "#3e3a30", "#4a4a46", "#26303a", "#3b3326"];
const C = {
  blood: hex("#3d0705"), fresh: hex("#6e0b07"), wound: hex("#2a0303"), bruise: hex("#57495a"), hair: hex("#1d1915"),
  socket: hex("#120a08"), lip: hex("#3a2422"), tooth: hex("#b7a77e"), nail: hex("#2a241c"), mouth: hex("#2b0806"),
  belt: hex("#231c15"), shoe: hex("#1f1a16"), bone: hex("#d8cfb4"), grime: hex("#2c261d"),
};

function hex(h: string): Rgb {
  const c = new THREE.Color().setStyle(h, THREE.SRGBColorSpace);
  return [c.r, c.g, c.b];
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Szum wartości 3D (gładki, deterministyczny), wynik w [0, 1]. */
function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const h = (a: number, b: number, c: number) => {
    let n = (a * 374761393 + b * 668265263 + c * 1274126177 + seed * 1442695041) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}
const fbm = (x: number, y: number, z: number, seed: number) => 0.6 * noise3(x, y, z, seed) + 0.3 * noise3(x * 2.1, y * 2.1, z * 2.1, seed + 7) + 0.1 * noise3(x * 4.3, y * 4.3, z * 4.3, seed + 13);

/** Bez UV i normalnych, scalone wierzchołki (gładkie cieniowanie bez szwów po odkształceniu). */
function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  const m = mergeVertices(g, 1e-4);
  g.dispose();
  return m;
}

type Shape = (p: THREE.Vector3) => void;
type Paint = (p: THREE.Vector3, n: THREE.Vector3) => Rgb;

function shape(g: THREE.BufferGeometry, fn: Shape): THREE.BufferGeometry {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    fn(p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  return g;
}

function paint(g: THREE.BufferGeometry, fn: Paint): THREE.BufferGeometry {
  g.computeVertexNormals();
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const nrm = g.getAttribute("normal") as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nrm, i);
    const c = fn(p, n);
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

/** Elipsoida o półosiach (a, b, c) ze środkiem w (x, y, z). */
function ellipsoid(a: number, b: number, c: number, x = 0, y = 0, z = 0, ws = 20, hs = 14): THREE.BufferGeometry {
  const g = prep(new THREE.SphereGeometry(1, ws, hs));
  return shape(g, (p) => p.set(p.x * a + x, p.y * b + y, p.z * c + z));
}

/** Bryła obrotowa wokół osi y od `top` do `bottom` (y), promień z profilu r(t), t = 0 u góry; zaokrąglone końce. */
function limb(top: number, bottom: number, r: (t: number) => number, segs = 14, rings = 12): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const L = top - bottom;
  const rb = r(1), rt = r(0);
  for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.sin(a) * rb, bottom - Math.cos(a) * rb * 0.8)); }
  for (let i = 1; i < rings; i++) { const t = 1 - i / rings; pts.push(new THREE.Vector2(r(t), top - t * L)); }
  for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * rt, top + Math.sin(a) * rt * 0.8)); }
  pts[0]!.x = 0; pts[pts.length - 1]!.x = 0;
  return prep(new THREE.LatheGeometry(pts, segs));
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

/** Wspólne efekty powierzchni: brud, rany (z zagłębieniem), plamy krwi; `cloth` = czy ten punkt jest ubraniem. */
function surface(v: ZombieVariant, base: Rgb, p: THREE.Vector3, cloth: boolean, salt: number): Rgb {
  const s = v.seed + salt;
  const grime = fbm(p.x * 14, p.y * 14, p.z * 14, s + 3);
  let c = mix(base, C.grime, clamp01((grime - 0.45) * 1.4) * (cloth ? 0.55 : 0.35));
  c = mul(c, 0.85 + 0.3 * noise3(p.x * 40, p.y * 40, p.z * 40, s + 5));
  if (!cloth) {
    const bruise = fbm(p.x * 9, p.y * 9, p.z * 9, s + 11);
    c = mix(c, C.bruise, smooth(0.58, 0.75, bruise) * 0.6);
  }
  // Krew: zacieki (szum rozciągnięty w pionie, więcej nisko na ubraniu) i świeże plamy.
  const drip = fbm(p.x * 22, p.y * 4, p.z * 22, s + 17);
  c = mix(c, C.blood, smooth(0.66 - v.gore * 0.12, 0.74 - v.gore * 0.1, drip) * 0.85);
  return c;
}

/** Głębokość rany (0–1) w punkcie: rany są tam, gdzie szum przekracza próg zależny od `gore`. */
function woundAt(v: ZombieVariant, p: THREE.Vector3, salt: number): number {
  const w = fbm(p.x * 16, p.y * 16, p.z * 16, v.seed + salt + 29);
  return smooth(0.74 - v.gore * 0.06, 0.82 - v.gore * 0.06, w);
}
function woundColor(c: Rgb, w: number): Rgb {
  return w <= 0 ? c : mix(mix(c, C.fresh, Math.min(1, w * 2)), C.wound, smooth(0.5, 1, w));
}

/** Odkształcenie wzdłuż promienia od osi y (nierówności, rany); `k` = siła. */
function lumpRadial(g: THREE.BufferGeometry, v: ZombieVariant, salt: number, k: number, wound = 0.008): THREE.BufferGeometry {
  return shape(g, (p) => {
    const r = Math.hypot(p.x, p.z) || 1;
    const d = (fbm(p.x * 18, p.y * 18, p.z * 18, v.seed + salt) - 0.5) * k - woundAt(v, p, salt) * wound;
    p.x += (p.x / r) * d; p.z += (p.z / r) * d;
  });
}

export function makeVariant(rng: () => number, i: number): ZombieVariant {
  const pick = <T>(a: readonly T[]) => a[Math.floor(rng() * a.length)]!;
  const kinds: ShirtKind[] = ["tee", "long", "none", "vest", "tee", "long"];
  return {
    skin: hex(pick(SKINS)), shirt: hex(pick(SHIRTS)), pants: hex(pick(PANTS)),
    shirtKind: kinds[i % kinds.length]!,
    tornPants: rng() < 0.6, shoes: rng() < 0.7,
    hair: rng() < 0.3 ? 0 : 0.4 + rng() * 0.6,
    build: 0.9 + rng() * 0.25,
    seed: Math.floor(rng() * 100000),
    gore: 0.3 + rng() * 0.7,
  };
}

export function buildGeoms(v: ZombieVariant): ZombieGeoms {
  const tmp = new THREE.Vector3();
  const W = v.build;

  // --- Miednica (staw bioder): spodnie i pasek.
  const pelvis = paint(lumpRadial(shape(ellipsoid(0.15 * W, 0.12, 0.1, 0, 0.01, 0.005, 20, 14), (p) => { if (p.y > 0.03) { const k = 1 - 0.1 * smooth(0.03, 0.13, p.y); p.x *= k; } }), v, 1, 0.008, 0), (p) => {
    const belt = p.y > 0.055 && p.y < 0.085;
    return belt ? C.belt : surface(v, v.pants, p, true, 1);
  });

  // --- Tułów (staw kręgosłupa, 0..0,54 m): klatka, talia, garb, zapadnięty brzuch; koszula z rozdarciami albo naga skóra z żebrami.
  const torso = paint(shape(prep(new THREE.SphereGeometry(1, 32, 24)), (p) => {
    // Superelipsoida (wykładnik 0,55: zaokrąglony prostopadłościan), profil: wąska talia, szeroka klatka, barki u góry,
    // płaskie dno (styk z miednicą) i spadek mięśnia czworobocznego od szyi do barków.
    const sp = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
    const yy = sp(p.y, 0.8);
    const xs = sp(p.x, 0.55), zs = sp(p.z, 0.7);
    const w = (0.135 + 0.035 * smooth(-0.7, 0.2, yy) + 0.04 * smooth(0.25, 0.8, yy)) * W;
    let d = 0.085 + 0.03 * smooth(-0.5, 0.4, yy);
    if (p.z < 0) d *= 0.95 - 0.08 * smooth(-0.7, -0.2, yy) * smooth(0.35, -0.1, yy); // zapadnięty brzuch
    let x = xs * w, z = zs * d;
    let y = 0.27 + yy * 0.275;
    y -= 0.07 * Math.max(0, Math.abs(xs) - 0.25) ** 1.5 * smooth(0.5, 1, yy); // spadek barków
    // Garb: górna część pleców wypchnięta, barki opadają do przodu.
    z += 0.04 * smooth(0.2, 0.85, yy) * Math.max(0, zs) + 0.015 * smooth(0.5, 1, yy);
    if (Math.abs(xs) > 0.6 && yy > 0.5) z -= 0.02 * smooth(0.5, 0.9, yy);
    // Żebra pod skórą (bez koszuli): pasy z przodu i po bokach klatki.
    if (v.shirtKind === "none" && yy > 0.05 && yy < 0.75 && p.z < 0.3) z -= 0.007 * Math.max(0, Math.sin(yy * 30)) * smooth(0.3, -0.4, p.z);
    tmp.set(x, y, z);
    const n = (fbm(x * 18, y * 18, z * 18, v.seed + 2) - 0.5) * 0.01 - woundAt(v, tmp, 2) * 0.012;
    const r = Math.hypot(x, z) || 1;
    p.set(x + (x / r) * n, y, z + (z / r) * n);
  }), (p) => {
    const yy = (p.y - 0.27) / 0.275;
    let cloth = v.shirtKind !== "none";
    if (v.shirtKind === "vest" && Math.abs(p.x) > 0.11 * W && yy > 0.2) cloth = false; // bez rękawów: barki odkryte
    const tear = fbm(p.x * 9, p.y * 9, p.z * 9, v.seed + 41);
    if (cloth && tear > 0.62) cloth = false;
    // Dół koszuli postrzępiony.
    if (cloth && yy < -0.82 + (noise3(p.x * 30, 0, p.z * 30, v.seed) - 0.5) * 0.25) cloth = false;
    let c = surface(v, cloth ? v.shirt : v.skin, p, cloth, 2);
    if (!cloth && v.shirtKind !== "none" && tear < 0.68 && tear > 0.62) c = mix(c, C.blood, 0.7); // brzeg rozdarcia
    if (v.shirtKind === "none" && yy > 0.05 && yy < 0.75 && p.z < -0.02) c = mul(c, 0.75 + 0.25 * Math.max(0, Math.sin(yy * 30)));
    return woundColor(c, woundAt(v, p, 2));
  });

  // --- Szyja (staw szyi): krótki walec z wystającymi ścięgnami.
  const neck = paint(limb(0.07, -0.05, (t) => 0.045 + 0.012 * t, 12, 4), (p) => surface(v, v.skin, p, false, 3));

  // --- Głowa (staw szyi, środek 0,12 m): czaszka, oczodoły, łuk brwiowy, kości policzkowe, nos, uszy, górne zęby.
  const sockets: [number, number, number][] = [[-0.034, 0.135, -0.093], [0.034, 0.135, -0.093]];
  const skull = shape(prep(new THREE.SphereGeometry(1, 28, 22)), (p) => {
    let x = p.x * 0.087, y = p.y * 0.118, z = p.z * 0.103;
    if (p.z > 0) { z *= 1.1; y += 0.012 * p.z * Math.max(0, p.y + 0.3); } // tył czaszki
    if (p.y < -0.15) { const k = 1 - 0.28 * smooth(-0.15, -1, p.y); x *= k; } // zwężenie ku żuchwie
    if (p.z < -0.55) z = Math.max(z, -0.097 - 0.006 * (1 - Math.abs(p.x))); // spłaszczona twarz
    if (p.z < -0.6 && p.y > 0.12 && p.y < 0.32) z -= 0.009 * (1 - Math.abs(p.x) * 1.4); // łuk brwiowy
    if (p.z < -0.3 && Math.abs(p.x) > 0.45 && p.y > -0.25 && p.y < 0.05) x *= 1.06; // kości policzkowe
    y += 0.12;
    for (const s of sockets) {
      const d = Math.hypot(x - s[0], (y - s[1]) * 1.25, (z - s[2]) * 0.8);
      if (d < 0.028) z += (1 - d / 0.028) ** 1.5 * 0.022;
    }
    // Nos (wychudzony, czasem odgniły: zagłębienie zamiast grzbietu).
    const dn = Math.hypot(x / 0.016, (y - 0.1) / 0.028);
    if (dn < 1 && z < -0.07) z -= (1 - dn) * (v.seed % 3 === 0 ? -0.008 : 0.016);
    tmp.set(x, y, z);
    const n = (fbm(x * 30, y * 30, z * 30, v.seed + 4) - 0.5) * 0.007;
    p.set(x * (1 + n * 8), y, z * (1 + n * 8));
  });
  const ears = [-1, 1].map((sx) => ellipsoid(0.011, 0.026, 0.017, sx * 0.087, 0.125, 0.005, 10, 8));
  const upperTeeth: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = ((i - 3.5) / 3.5) * 0.9;
    const b = prep(new THREE.BoxGeometry(0.009, 0.013 + (i * 7 % 3) * 0.002, 0.007));
    upperTeeth.push(shape(b, (p) => { p.applyAxisAngle(tmp.set(0, 1, 0), -a); p.x += Math.sin(a) * 0.038; p.z += -Math.cos(a) * 0.038 - 0.052; p.y += 0.06 + (i % 2) * 0.002; }));
  }
  const headPaint: Paint = (p, n) => {
    const toothY = p.y > 0.04 && p.y < 0.08 && p.z < -0.06;
    if (toothY && Math.abs(p.x) < 0.045 && n.z < 0.9 && Math.hypot(p.x, p.z + 0.052) > 0.03 && Math.hypot(p.x, p.z + 0.052) < 0.048 && p.y < 0.075) return mul(C.tooth, 0.7 + 0.3 * noise3(p.x * 200, 0, 0, v.seed));
    let c = surface(v, v.skin, p, false, 4);
    for (const s of sockets) { const d = Math.hypot(p.x - s[0], (p.y - s[1]) * 1.25, (p.z - s[2]) * 0.8); if (d < 0.03) c = mix(c, C.socket, smooth(0.03, 0.012, d)); }
    // Usta i krew spływająca po brodzie.
    if (p.z < -0.06 && p.y > 0.05 && p.y < 0.085 && Math.abs(p.x) < 0.04) c = mix(c, C.lip, 0.8);
    if (p.z < -0.04 && p.y < 0.07 && Math.abs(p.x) < 0.03 + 0.02 * noise3(p.y * 60, 0, 0, v.seed)) c = mix(c, C.blood, 0.75);
    // Włosy: rzadkie kępki na czubku i z tyłu.
    if (v.hair > 0 && p.y > 0.16 && p.z > -0.07) {
      const h = fbm(p.x * 40, p.y * 40, p.z * 40, v.seed + 51);
      if (h < v.hair * 0.75) c = mix(c, C.hair, 0.9);
    }
    return woundColor(c, woundAt(v, p, 4) * 0.8);
  };
  const head = paint(merge([skull, ...ears, ...upperTeeth]), headPaint);

  // --- Żuchwa (osobny staw, obraca się przy jęku i ugryzieniu): półelipsoida z dolnymi zębami i ciemnym wnętrzem ust.
  const jawShell = shape(prep(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55)), (p) => {
    p.set(p.x * 0.064, p.y * 0.04 - 0.0, p.z * 0.07 - 0.03);
  });
  const lowerTeeth: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = ((i - 3.5) / 3.5) * 0.9;
    const b = prep(new THREE.BoxGeometry(0.008, 0.012, 0.007));
    lowerTeeth.push(shape(b, (p) => { p.applyAxisAngle(tmp.set(0, 1, 0), -a); p.x += Math.sin(a) * 0.04; p.z += -Math.cos(a) * 0.04 - 0.045; p.y += 0.004; }));
  }
  const jaw = paint(merge([jawShell, ...lowerTeeth]), (p, n) => {
    if (p.y > -0.002 && n.y > 0.3 && Math.hypot(p.x, p.z + 0.045) < 0.034) return C.mouth;
    if (p.y > -0.004 && Math.hypot(p.x, p.z + 0.045) > 0.033) return mul(C.tooth, 0.75);
    let c = surface(v, v.skin, p, false, 5);
    if (p.z < -0.05) c = mix(c, C.blood, 0.5 * smooth(-0.05, -0.09, p.z));
    return c;
  });

  // --- Ramię (staw barku): mięsień naramienny i biceps; rękaw krótki / długi / brak.
  const sleeveEnd = v.shirtKind === "long" ? -1 : v.shirtKind === "tee" ? -0.13 : 1;
  const deltoid = ellipsoid(0.052 * Math.sqrt(W), 0.07, 0.055, 0, -0.03, 0, 14, 10);
  const upperArm = paint(merge([lumpRadial(limb(0.03, -0.3, (t) => (0.04 - 0.01 * t + 0.006 * Math.sin(Math.PI * t * 0.8)) * Math.sqrt(W)), v, 6, 0.012), deltoid]), (p) => {
    const hem = sleeveEnd + (noise3(p.x * 40, 0, p.z * 40, v.seed + 6) - 0.5) * 0.05;
    const cloth = p.y > hem && fbm(p.x * 10, p.y * 10, p.z * 10, v.seed + 43) < 0.66;
    return woundColor(surface(v, cloth ? v.shirt : v.skin, p, cloth, 6), cloth ? 0 : woundAt(v, p, 6));
  });

  // --- Przedramię z dłonią (staw łokcia): dłoń wychudzona, palce zakrzywione w szpony, brudne paznokcie.
  const fore = lumpRadial(limb(0.02, -0.27, (t) => (0.033 - 0.01 * t + 0.004 * Math.sin(Math.PI * t)) * Math.sqrt(W)), v, 7, 0.01);
  const palm = ellipsoid(0.026, 0.038, 0.013, 0, -0.315, -0.004, 12, 10);
  const fingers: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const fx = -0.018 + i * 0.012, len = [0.05, 0.058, 0.055, 0.045][i]!;
    const f = limb(0, -len, (t) => 0.0058 - 0.0015 * t, 6, 3);
    fingers.push(shape(f, (p) => {
      // Zgięcie w dwóch stawach: palce kierują się do przodu (−z) jak szpony.
      // Stała krzywizna κ: punkt w odległości r od nasady leży na łuku (y = −sin(κr)/κ, z = −(1 − cos(κr))/κ).
      const k = 1.25 / len, r = Math.max(0, -p.y), a = k * r;
      p.set(p.x + fx, -0.345 - Math.sin(a) / k + (p.y + r), p.z - (1 - Math.cos(a)) / k);
    }));
  }
  const thumb = shape(limb(0, -0.04, (t) => 0.0062 - 0.0015 * t, 6, 3), (p) => { p.applyAxisAngle(tmp.set(0, 0, 1), 0.5); p.applyAxisAngle(tmp.set(1, 0, 0), 0.6); p.x += 0.024; p.y += -0.3; p.z -= 0.012; });
  const foreArm = paint(merge([fore, palm, ...fingers, thumb]), (p) => {
    if (p.y < -0.29) {
      const tip = p.y < -0.39 || (p.z < -0.03 && p.y < -0.37);
      return tip ? C.nail : mul(surface(v, v.skin, p, false, 7), 0.92);
    }
    const cloth = v.shirtKind === "long" && p.y > -0.2 + (noise3(p.x * 40, 0, p.z * 40, v.seed + 8) - 0.5) * 0.06;
    return woundColor(surface(v, cloth ? v.shirt : v.skin, p, cloth, 7), cloth ? 0 : woundAt(v, p, 7));
  });

  // --- Udo (staw biodra).
  const thigh = paint(lumpRadial(limb(0.04, -0.43, (t) => (0.07 - 0.02 * t + 0.007 * Math.sin(Math.PI * t)) * Math.sqrt(W)), v, 8, 0.01), (p) => {
    const tear = fbm(p.x * 9, p.y * 9, p.z * 9, v.seed + 45) > 0.67;
    return woundColor(surface(v, tear ? v.skin : v.pants, p, !tear, 8), tear ? woundAt(v, p, 8) : 0);
  });

  // --- Podudzie ze stopą (staw kolana): łydka z tyłu, nogawka postrzępiona, but albo bosa stopa.
  const shinG = shape(limb(0.03, -0.4, (t) => (0.056 - 0.018 * t) * Math.sqrt(W)), (p) => { if (p.z > 0 && p.y > -0.25) p.z *= 1 + 0.25 * Math.sin(Math.PI * smooth(0, -0.25, p.y)); });
  const foot = shape(ellipsoid(0.048, 0.034, 0.115, 0, -0.43, -0.045, 14, 10), (p) => { if (p.y < -0.445) p.y = -0.445 - (p.y + 0.445) * 0.3; });
  const shin = paint(merge([lumpRadial(shinG, v, 9, 0.008), foot]), (p) => {
    if (p.y < -0.4) return v.shoes ? mul(surface(v, C.shoe, p, true, 9), 1.1) : (p.z < -0.13 ? C.nail : surface(v, v.skin, p, false, 9));
    const hem = v.tornPants ? -0.26 + (noise3(p.x * 40, 0, p.z * 40, v.seed + 10) - 0.5) * 0.12 : -0.38;
    const cloth = p.y > hem;
    return woundColor(surface(v, cloth ? v.pants : v.skin, p, cloth, 9), cloth ? 0 : woundAt(v, p, 9));
  });

  return { pelvis, torso, neck, head, jaw, upperArm, foreArm, thigh, shin };
}

/** Kikut po odcięciu: ochłap mięsa z wystającą kością (r = promień przekroju kończyny). */
export function stumpGeometry(r: number): THREE.BufferGeometry {
  const meat = shape(ellipsoid(r, r * 0.45, r, 0, 0, 0, 12, 8), (p) => { p.y += (noise3(p.x * 80, p.z * 80, 0, 3) - 0.5) * r * 0.5; });
  const bone = limb(r * 0.15 + 0.025, -0.01, () => r * 0.28, 8, 2);
  return paint(merge([meat, bone]), (p) => (Math.hypot(p.x, p.z) < r * 0.3 && p.y > r * 0.2 ? C.bone : mix(C.fresh, C.wound, noise3(p.x * 90, p.y * 90, p.z * 90, 1))));
}

/** Odłamek czaszki lub ochłap (po rozbiciu głowy). */
export function gibGeometry(): THREE.BufferGeometry {
  const g = shape(ellipsoid(0.018, 0.01, 0.014, 0, 0, 0, 8, 6), (p) => { p.multiplyScalar(0.7 + noise3(p.x * 200, p.y * 200, p.z * 200, 9) * 0.6); });
  return paint(g, (p) => (p.y > 0.004 ? C.bone : C.fresh));
}
