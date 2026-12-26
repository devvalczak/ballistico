import * as THREE from "three";
import { MATERIALS } from "../core/data";
import { createRng } from "../core/rng";
import texJson from "../../data/textures.json";

/**
 * Faktury materiałów terenu: tablica tekstur (warstwa = jedna tekstura z `data/textures.json`) próbkowana trójplanarnie w shaderze
 * (`createTerrainMaterial` w `render/chunks.ts`). Wierzchołek niesie indeks materiału (`MeshData.mats`), stąd warstwa, skala i siła.
 * Zanim obrazy się wczytają (albo gdy ich brak), wszystkie materiały mają warstwę −1, czyli dotychczasowy szum proceduralny.
 */

export const MAX_MATERIALS = 48;
export const TEX_SIZE = 512;

interface TexCfg { sizeM: [number, number]; source: string; rotate?: boolean }
interface MatCfg { tex: string; detail: number; normalStrength: number; scale?: number; cavity?: number; hex?: boolean }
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
  /** Per indeks materiału: 1 = losowy obrót kafla (materiał bez kierunku), 0 = tylko przesunięcie (słoje, splot, fale), −1 = zwykłe kafelkowanie bez heksagonów (`hex: false`: cienkie spoiny, powtórzeń nie widać). */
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
    rotate[mi] = m.hex === false ? -1 : t.rotate ? 1 : 0;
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

/** Bok kostki szumu (komórki); wzór powtarza się co tyle komórek (przy plamach 0,31 komórki/m: co ok. 100 m). */
export const NOISE_SIZE = 32;
/** Losy węzłów szumu 3D (0..255), stałe ziarno: obraz jest ten sam przy każdym uruchomieniu (czysta: test `textures`). */
export function noiseCube(n = NOISE_SIZE): Uint8Array {
  const rng = createRng(20261226), out = new Uint8Array(n * n * n);
  for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256);
  return out;
}
const noiseTexture = (): THREE.Data3DTexture => {
  const t = new THREE.Data3DTexture(noiseCube(), NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  t.format = THREE.RedFormat;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
};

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
  uNormRange: { value: 8 },
  /** Losy szumu wartościowego 3D: jeden odczyt filtrowany sprzętowo zamiast 8 haszy na wywołanie `vnoise`. */
  uNoise: { value: noiseTexture() },
  /** Test kosztu GPU, część 2: x = pełne liczenie także świateł bez wkładu, y = bez tekstur i szumu (sam kolor wierzchołka), z = szum z haszy (jak przed 2026-12-26), w = bez kafelkowania heksagonalnego. */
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
uniform highp sampler3D uNoise;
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
// heksagonalnej; każdy węzeł próbkuje teksturę z losowym przesunięciem (i obrotem dla materiałów bez kierunku), próbki mieszane
// wagą barycentryczną, a na styku komórek decyduje mapa wysokości (kamień nad ziemią, cegła nad spoiną), bez rozmycia. Usuwa widoczne powtarzanie kafla.
const float HEX_RATE = 1.6; // komórki na kafel tekstury
// Skrót 2 → 2 bez sinusa (Hoskins, „Hash without Sine”): 9 wywołań na rzut, sinus był wyraźnym kosztem na piksel.
vec2 hexHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
// Jeden rzut (2026-12-24): jedna pętla po węzłach siatki heksagonalnej. Waga geometryczna w^8 z odciętym ogonem, więc we wnętrzu komórki
// liczy się i czyta tylko jeden węzeł (hasz, obrót, trzy odczyty), a dwa lub trzy tylko w wąskim pasie na styku; tam nadal rozstrzyga wysokość.
void hexProj(vec2 uv, vec2 dx, vec2 dy, float l, float rotAmt, vec2 hs, bool wantN, out vec2 rh, out vec3 col, out vec3 nrm) {
  if (rotAmt < 0.0 || uGpuTest2.w > 0.5) {
    vec3 q = vec3(uv, l);
    vec2 a = textureGrad(uRoughArr, q, dx, dy).rg;
    rh = vec2(a.x, clamp((a.y - hs.x) / hs.y, -3.0, 3.0));
    col = textureGrad(uColorArr, q, dx, dy).rgb;
    nrm = wantN ? normalize(textureGrad(uNormArr, q, dx, dy).xyz * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
    return;
  }
  vec2 st = uv * HEX_RATE;
  vec2 sk = vec2(st.x, -0.57735027 * st.x + 1.15470054 * st.y);
  vec2 base = floor(sk);
  vec2 f = fract(sk);
  float tz = 1.0 - f.x - f.y;
  float s = step(0.0, -tz), s2 = 2.0 * s - 1.0;
  vec3 w = vec3(-tz * s2, s - f.y * s2, s - f.x * s2);
  w *= w; w *= w; w *= w;
  w /= w.x + w.y + w.z;
  w = max(w - 0.04, 0.0);
  float sum = 0.0;
  rh = vec2(0.0); col = vec3(0.0); nrm = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float wi = w[i];
    if (wi <= 0.0) continue;
    vec2 v = base + (i == 0 ? vec2(s) : i == 1 ? vec2(s, 1.0 - s) : vec2(1.0 - s, s));
    vec2 hv = hexHash(v);
    float c = 1.0, sn = 0.0;
    vec2 fl = vec2(1.0);
    if (rotAmt > 0.5) { float a = (hv.x * 2.0 - 1.0) * 3.14159265; c = cos(a); sn = sin(a); }
    else fl = sign(fract(hv * 7.13) - 0.5);
    mat2 R = mat2(c * fl.x, sn * fl.y, -sn * fl.x, c * fl.y);
    vec2 cen = vec2(v.x, 0.5 * v.x + 0.8660254 * v.y) / HEX_RATE;
    vec3 q = vec3(R * (uv - cen) + cen + fract(hv.yx * 13.7), l);
    vec2 gx = R * dx, gy = R * dy;
    vec2 a = textureGrad(uRoughArr, q, gx, gy).rg;
    float z = clamp((a.y - hs.x) / hs.y, -3.0, 3.0);
    wi *= exp2(1.5 * z);
    rh += wi * vec2(a.x, z);
    col += wi * textureGrad(uColorArr, q, gx, gy).rgb;
    if (wantN) { vec3 t = textureGrad(uNormArr, q, gx, gy).xyz * 2.0 - 1.0; t.xy = t.xy * R; nrm += wi * t; }
    sum += wi;
  }
  rh /= sum; col /= sum;
  nrm = wantN ? normalize(nrm) : vec3(0.0, 0.0, 1.0);
}
`;
