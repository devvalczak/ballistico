import * as THREE from "three";
import { MATERIALS } from "../core/data";
import texJson from "../../data/textures.json";

/**
 * Faktury materiałów terenu: tablica tekstur (warstwa = jedna tekstura z `data/textures.json`) próbkowana trójplanarnie w shaderze
 * (`createTerrainMaterial` w `render/chunks.ts`). Wierzchołek niesie indeks materiału (`MeshData.mats`), stąd warstwa, skala i siła.
 * Zanim obrazy się wczytają (albo gdy ich brak), wszystkie materiały mają warstwę −1, czyli dotychczasowy szum proceduralny.
 */

export const MAX_MATERIALS = 32;
export const TEX_SIZE = 512;

interface TexCfg { sizeM: [number, number]; source: string; rotate?: boolean }
interface MatCfg { tex: string; detail: number; normalStrength: number; scale?: number; cavity?: number }
const CFG = texJson as unknown as { textures: Record<string, TexCfg>; materials: Record<string, MatCfg> };

export interface TextureTable {
  /** Nazwy tekstur w kolejności warstw. */
  layers: string[];
  /** Per indeks materiału (0 = puste, 1.. = `materials.json`): warstwa albo −1. */
  layerOf: Float32Array;
  /** Per indeks materiału: odwrotność rozmiaru kafla w metrach (u, v). */
  scale: Float32Array;
  detail: Float32Array;
  normalStrength: Float32Array;
  /** Per indeks materiału: 1 = losowy obrót kafla (materiał bez kierunku), 0 = tylko przesunięcie (słoje, splot, fale). */
  rotate: Float32Array;
  /** Per indeks materiału: siła zacienienia zagłębień z mapy wysokości (0 = brak). */
  cavity: Float32Array;
}

/** Tabela warstw i parametrów dla materiałów (czysta: test `textures`). */
export function textureTable(materialIds: readonly string[] = MATERIALS.map((m) => m.id)): TextureTable {
  const layers: string[] = [];
  const layerOf = new Float32Array(MAX_MATERIALS).fill(-1);
  const scale = new Float32Array(MAX_MATERIALS * 2).fill(1);
  const detail = new Float32Array(MAX_MATERIALS);
  const normalStrength = new Float32Array(MAX_MATERIALS);
  const rotate = new Float32Array(MAX_MATERIALS);
  const cavity = new Float32Array(MAX_MATERIALS);
  materialIds.forEach((id, i) => {
    const mi = i + 1;
    const m = CFG.materials[id];
    const t = m && CFG.textures[m.tex];
    if (!m || !t || mi >= MAX_MATERIALS) return;
    let layer = layers.indexOf(m.tex);
    if (layer < 0) { layer = layers.length; layers.push(m.tex); }
    layerOf[mi] = layer;
    const k = m.scale ?? 1;
    scale[mi * 2] = 1 / (t.sizeM[0] * k);
    scale[mi * 2 + 1] = 1 / (t.sizeM[1] * k);
    detail[mi] = m.detail;
    normalStrength[mi] = m.normalStrength;
    rotate[mi] = t.rotate ? 1 : 0;
    cavity[mi] = m.cavity ?? 0;
  });
  return { layers, layerOf, scale, detail, normalStrength, rotate, cavity };
}

const placeholder = (): THREE.DataArrayTexture => {
  const t = new THREE.DataArrayTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, 1);
  t.needsUpdate = true;
  return t;
};

const TABLE = textureTable();

/** Uniformy wspólne dla wszystkich materiałów terenu (siatki chunków i ciał). Wartości podmieniane po wczytaniu obrazów. */
export const TERRAIN_TEX_UNIFORMS = {
  /** Test kosztu GPU (devtools, LOG-T4): x = bez rys uszkodzeń, y = jeden rzut zamiast trzech, z = bez map normalnych, w = bez plam szumu. */
  uGpuTest: { value: new THREE.Vector4(0, 0, 0, 0) },
  /**
   * Zasięg pełnego wzoru rys uszkodzeń od kamery (m): duże płyty do tej odległości, drobne rysy do połowy; dalej średnie zaciemnienie
   * (rysy były połową czasu GPU przy zniszczeniach w widoku, 2026-12-24). Devtools: „Rysy: zasięg szczegółu”. 2 m dobrane w grze
   * przez użytkownika (GPU ok. 20 ms zamiast 30 ms przy 8 m, wygląd z bliska bez zmian).
   */
  uCrackRange: { value: 2 },
  /**
   * Zasięg map normalnych terenu od kamery (m): dalej bez odczytu (relief i tak słabnie z odległością do 40%); przejście w ostatnich 30%.
   * Mapy normalnych to ok. 3 ms GPU przy gruzie w widoku (pomiar 2026-12-24, render 75%). Devtools: „Mapy normalnych terenu: zasięg”.
   */
  uNormRange: { value: 10 },
  /** Test kosztu GPU, część 2: x = jedna próbka kafelka heksagonalnego zamiast trzech, y = bez tekstur i szumu (sam kolor wierzchołka). */
  uGpuTest2: { value: new THREE.Vector4(0, 0, 0, 0) },
  uColorArr: { value: placeholder() as THREE.DataArrayTexture },
  uNormArr: { value: placeholder() as THREE.DataArrayTexture },
  /** R = chropowatość, G = wysokość (displacement). */
  uRoughArr: { value: placeholder() as THREE.DataArrayTexture },
  /** Warstwa per materiał; dopóki obrazy się nie wczytały: wszędzie −1. */
  uLayer: { value: new Float32Array(MAX_MATERIALS).fill(-1) },
  uTexScale: { value: Array.from({ length: MAX_MATERIALS }, (_, i) => new THREE.Vector2(TABLE.scale[i * 2], TABLE.scale[i * 2 + 1])) },
  uDetail: { value: TABLE.detail },
  uNormStr: { value: TABLE.normalStrength },
  uRot: { value: TABLE.rotate },
  uCavity: { value: TABLE.cavity },
  /** Średnia i odchylenie standardowe wysokości warstwy (0..1): wysokość w shaderze jest w odchyleniach od średniej. */
  uHStat: { value: Array.from({ length: 16 }, () => new THREE.Vector2(0.5, 0.2)) },
  /** Średni kolor warstwy (liniowo): tekstura daje fakturę względem średniej, kolor materiału zostaje z palety. */
  uAvg: { value: Array.from({ length: 16 }, () => new THREE.Vector3(0.5, 0.5, 0.5)) },
};

let started = false;

/** Wczytuje obrazy z `public/textures/` i składa tablice tekstur; po sukcesie włącza warstwy (bez przebudowy shaderów). */
export function loadTerrainTextures(renderer: THREE.WebGLRenderer, onNote?: (m: string) => void): void {
  if (started || typeof document === "undefined") return;
  started = true;
  const n = TABLE.layers.length;
  if (n === 0) return;
  const loadImg = (url: string) => new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error(url));
    img.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TEX_SIZE;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const pack = async (suffix: string): Promise<{ data: Uint8Array; avg: THREE.Vector3[] }> => {
    const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4 * n);
    const avg: THREE.Vector3[] = [];
    for (let l = 0; l < n; l++) {
      const img = await loadImg(`textures/${TABLE.layers[l]}_${suffix}.jpg`);
      g.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      g.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE); // tekstury 2:1 są ściśnięte do kwadratu; proporcje oddaje `sizeM`
      const px = g.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
      data.set(px, l * TEX_SIZE * TEX_SIZE * 4);
      let r = 0, gg = 0, b = 0;
      for (let i = 0; i < px.length; i += 16) { r += (px[i]! / 255) ** 2.2; gg += (px[i + 1]! / 255) ** 2.2; b += (px[i + 2]! / 255) ** 2.2; }
      const c = px.length / 16;
      avg.push(new THREE.Vector3(r / c, gg / c, b / c));
    }
    return { data, avg };
  };
  const make = (data: Uint8Array, srgb: boolean): THREE.DataArrayTexture => {
    const t = new THREE.DataArrayTexture(data, TEX_SIZE, TEX_SIZE, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  void (async () => {
    try {
      const [col, nor, rough, height] = await Promise.all([pack("color"), pack("normal"), pack("rough"), pack("height")]);
      // Chropowatość i wysokość w jednej tablicy (R, G): jedna próbka daje obie.
      const hstat: THREE.Vector2[] = [];
      const L = TEX_SIZE * TEX_SIZE * 4;
      for (let l = 0; l < n; l++) {
        let sum = 0, sum2 = 0, cnt = 0;
        for (let i = l * L; i < (l + 1) * L; i += 4) {
          rough.data[i] = rough.data[i + 1]!;
          const h = height.data[i]!;
          rough.data[i + 1] = h;
          if ((i & 63) === 0) { sum += h / 255; sum2 += (h / 255) ** 2; cnt++; }
        }
        const mean = sum / cnt;
        hstat.push(new THREE.Vector2(mean, Math.max(0.02, Math.sqrt(Math.max(0, sum2 / cnt - mean * mean)))));
      }
      const U = TERRAIN_TEX_UNIFORMS;
      U.uColorArr.value = make(col.data, true);
      U.uNormArr.value = make(nor.data, false);
      U.uRoughArr.value = make(rough.data, false);
      col.avg.forEach((a, i) => U.uAvg.value[i]!.copy(a));
      hstat.forEach((h, i) => U.uHStat.value[i]!.copy(h));
      U.uLayer.value.set(TABLE.layerOf);
      onNote?.(`tekstury terenu: ${n} warstw (${TABLE.layers.join(", ")})`);
    } catch (e) {
      onNote?.(`tekstury terenu: brak pliku ${(e as Error).message}, zostaje szum proceduralny`);
    }
  })();
}

/** Kod GLSL: deklaracje do fragment shadera terenu. */
export const TERRAIN_TEX_GLSL = /* glsl */ `
uniform vec4 uGpuTest;
uniform float uCrackRange;
uniform float uNormRange;
uniform vec4 uGpuTest2;
uniform sampler2DArray uColorArr;
uniform sampler2DArray uNormArr;
uniform sampler2DArray uRoughArr;
uniform float uLayer[${MAX_MATERIALS}];
uniform vec2 uTexScale[${MAX_MATERIALS}];
uniform float uDetail[${MAX_MATERIALS}];
uniform float uNormStr[${MAX_MATERIALS}];
uniform float uRot[${MAX_MATERIALS}];
uniform float uCavity[${MAX_MATERIALS}];
uniform vec2 uHStat[16];
uniform vec3 uAvg[16];
uniform mat3 normalMatrix;
flat varying float vMat;
varying vec3 vObjN;
varying float vDmg;
vec3 triW(vec3 n) { vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }

// Kafelkowanie heksagonalne (Mikkelsen 2022, „Practical Real-Time Hex-Tiling”, JCGT 11(2)): płaszczyzna dzielona na trójkąty siatki
// heksagonalnej; każdy węzeł próbkuje teksturę z losowym przesunięciem (i obrotem dla materiałów bez kierunku), trzy próbki mieszane
// wagą barycentryczną, a na styku komórek decyduje mapa wysokości (hexWeights), bez rozmycia. Usuwa widoczne powtarzanie kafla.
const float HEX_RATE = 1.6; // komórki na kafel tekstury
// Próbki kafelka o wadze < HEX_SKIP pomijamy (wkład niewidoczny, a każda to odczyt tekstury na piksel); po mieszaniu wysokością
// (hexWeights) zwykle zostaje jedna albo dwie.
const float HEX_SKIP = 0.004;
// Skrót 2 → 2 bez sinusa (Hoskins, „Hash without Sine”): 9 wywołań na rzut, sinus był wyraźnym kosztem na piksel.
vec2 hexHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
struct Hex { vec2 uv[3]; vec2 dx[3]; vec2 dy[3]; mat2 R[3]; vec3 w; };
Hex hexTile(vec2 uv, vec2 dUVdx, vec2 dUVdy, float rotAmt) {
  Hex h;
  vec2 st = uv * HEX_RATE;
  vec2 sk = vec2(st.x, -0.57735027 * st.x + 1.15470054 * st.y);
  vec2 base = floor(sk);
  vec3 t = vec3(fract(sk), 0.0);
  t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z);
  float s2 = 2.0 * s - 1.0;
  h.w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  if (uGpuTest2.x > 0.5) { float mx = max(h.w.x, max(h.w.y, h.w.z)); h.w = step(mx - 1e-5, h.w); h.w /= h.w.x + h.w.y + h.w.z; } // test: jedna próbka
  vec2 v[3];
  v[0] = base + vec2(s, s);
  v[1] = base + vec2(s, 1.0 - s);
  v[2] = base + vec2(1.0 - s, s);
  for (int i = 0; i < 3; i++) {
    float c = 1.0, sn = 0.0;
    if (rotAmt > 0.0) { float a = (hexHash(v[i]).x * 2.0 - 1.0) * 3.14159265 * rotAmt; c = cos(a); sn = sin(a); } // obrót tylko dla materiałów bez kierunku
    // Bez obrotu (słoje, splot): losowe odbicia lustrzane wzdłuż i w poprzek, kierunek wzoru zostaje, a wariantów jest 4×.
    vec2 fl = rotAmt > 0.5 ? vec2(1.0) : sign(hexHash(v[i] + 5.7) - 0.5);
    mat2 R = mat2(c * fl.x, sn * fl.y, -sn * fl.x, c * fl.y);
    vec2 cen = vec2(v[i].x, 0.5 * v[i].x + 0.8660254 * v[i].y) / HEX_RATE;
    h.uv[i] = R * (uv - cen) + cen + hexHash(v[i] + 17.31);
    h.dx[i] = R * dUVdx;
    h.dy[i] = R * dUVdy;
    h.R[i] = R;
  }
  return h;
}
// Wagi z wysokości: na styku komórek wygrywa wyższe miejsce mapy wysokości (kamień nad ziemią, cegła nad spoiną) zamiast
// przenikania obu obrazów. s = 3·w + 0,5·z (z: wysokość w odchyleniach standardowych), waga = max(s − (max s − 0,3), 0)·w;
// mnożnik w zeruje wagę na brzegu komórki (ciągłość). Zwraca chropowatość (R) i wysokość z (do zacienienia zagłębień).
vec2 hexWeights(sampler2DArray tx, inout Hex h, float l, vec2 hs) {
  // Próbka o znikomej wadze geometrycznej nie wygra mieszania (waga końcowa = … · w): bez odczytu, wysokość najniższa.
  vec2 lowest = vec2(0.0, hs.x - 3.0 * hs.y);
  vec2 a0 = h.w.x > HEX_SKIP ? textureGrad(tx, vec3(h.uv[0], l), h.dx[0], h.dy[0]).rg : lowest;
  vec2 a1 = h.w.y > HEX_SKIP ? textureGrad(tx, vec3(h.uv[1], l), h.dx[1], h.dy[1]).rg : lowest;
  vec2 a2 = h.w.z > HEX_SKIP ? textureGrad(tx, vec3(h.uv[2], l), h.dx[2], h.dy[2]).rg : lowest;
  vec3 z = (vec3(a0.y, a1.y, a2.y) - hs.x) / hs.y;
  vec3 sc = 3.0 * h.w + 0.5 * clamp(z, -3.0, 3.0);
  float m = max(sc.x, max(sc.y, sc.z)) - 0.3;
  vec3 W = max(sc - m, vec3(0.0)) * h.w + 1e-4 * pow(h.w, vec3(7.0));
  W /= (W.x + W.y + W.z);
  h.w = W;
  return vec2(dot(W, vec3(a0.x, a1.x, a2.x)), dot(W, z));
}
vec3 hexColor(sampler2DArray tx, Hex h, float l) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 3; i++) if (h.w[i] > HEX_SKIP) c += h.w[i] * textureGrad(tx, vec3(h.uv[i], l), h.dx[i], h.dy[i]).rgb;
  return c / max(dot(h.w, step(HEX_SKIP, h.w)), 1e-4);
}
// Normalna styczna w układzie rzutu (obrót kafla cofnięty: xy obracamy o R^T).
vec3 hexNormal(sampler2DArray tx, Hex h, float l) {
  vec3 n = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    if (h.w[i] <= HEX_SKIP) continue;
    vec3 t = textureGrad(tx, vec3(h.uv[i], l), h.dx[i], h.dy[i]).xyz * 2.0 - 1.0;
    t.xy = transpose(h.R[i]) * t.xy;
    n += h.w[i] * t;
  }
  return normalize(n);
}
`;
