import * as THREE from "three";
import type { Bounds, DensityField } from "../world/field";
import { snapshotChunk } from "../world/meshjob";
import { CHUNK, meshChunk, type MeshData, chunkIsUniform } from "../world/surfaceNets";
import { MAX_MATERIALS, NOISE_SIZE, TERRAIN_TEX_GLSL, TERRAIN_TEX_UNIFORMS } from "./textures";

export interface RebuildStats {
  chunks: number;
  ms: number;
}

/**
 * Pętla świateł three.js z pominięciem świateł bez wkładu: zgaszone, poza zasięgiem albo za płaszczyzną ściany (N·L ≤ 0) i tak są mnożone
 * przez zero, a model odbicia GGX był dla nich liczony w całości (lochy: 7 świateł punktowych i latarka na piksel). Obraz bez zmian.
 */
export function culledLightLoop(): string {
  return THREE.ShaderChunk.lights_fragment_begin.replaceAll(
    "RE_Direct( directLight,",
    "if (uGpuTest2.x > 0.5 || (directLight.visible && dot(geometryNormal, directLight.direction) > 0.0)) RE_Direct( directLight,",
  );
}

/** Materiał terenu: kolory z wierzchołków + proceduralny szum 3D (bez tekstur, brak rozciągnięć). */
export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, TERRAIN_TEX_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nattribute float matId;\nflat varying float vMat;\nvarying vec3 vObjN;\nattribute float dmg;\nvarying float vDmg;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = position;\nvMat = matId;\nvObjN = normal;\nvDmg = dmg;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWPos;
${TERRAIN_TEX_GLSL}
float h31(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
// Skrót 3 → 3 (Hoskins, „Hash without Sine”): jedno wywołanie na komórkę zamiast trzech h31.
vec3 h33(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
// Krawędź komórek Voronoi 3D: x = F2 − F1 (0 na granicy komórek), y = los komórki najbliższej (0..1).
// Odległości w kwadracie (pierwiastek tylko dla dwóch najbliższych), los komórki raz po pętli: rysy były połową czasu GPU klatki
// przy uszkodzonym terenie w widoku (test 2026-12-24: 16 → 30 kl./s bez rys).
vec2 voronoiEdge(vec3 p){
  vec3 i = floor(p); vec3 f = fract(p);
  float d1 = 64.0, d2 = 64.0; vec3 best = vec3(0.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 r = g + h33(i + g) - f;
    float dd = dot(r, r);
    if (dd < d1) { d2 = d1; d1 = dd; best = g; } else if (dd < d2) d2 = dd;
  }
  return vec2(sqrt(d2) - sqrt(d1), h31(i + best + 13.1));
}
float vnoiseHash(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x),
                 mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),
                 mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);
}
// Ten sam szum wartościowy (losy w węzłach, wygładzone f²(3−2f)), ale losy z tekstury 3D: interpolację robi filtr karty.
float vnoise(vec3 x){
  if (uGpuTest2.z > 0.5) return vnoiseHash(x);
  vec3 i = floor(x); vec3 f = x - i; f = f*f*(3.0-2.0*f);
  return textureLod(uNoise, (i + f + 0.5) / ${NOISE_SIZE.toFixed(1)}, 0.0).r;
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
// Faktura materiału (render/textures.ts): trójplanarnie, każdy rzut kafelkowany heksagonalnie (bez widocznego powtarzania);
// kolor z palety (wierzchołek) × jasność tekstury względem jej średniej; do tego zmienność jasności w skali metrów.
int tMi = int(vMat + 0.5);
float tLayer = tMi < ${MAX_MATERIALS} ? uLayer[tMi] : -1.0;
bool tPlain = uGpuTest2.y > 0.5; // test GPU: bez tekstur i szumu
if (tPlain) tLayer = -1.0;
vec3 tN = normalize(vObjN);
vec3 tW = triW(tN);
tW = max(tW - 0.12, 0.0); tW /= tW.x + tW.y + tW.z; // rzuty o małej wadze odpadają (ciągle): płaska ściana ma zawsze jeden
if (uGpuTest.y > 0.5) { float tMx = max(tW.x, max(tW.y, tW.z)); tW = step(tMx - 1e-4, tW); tW /= max(tW.x + tW.y + tW.z, 1.0); }
vec3 tPdx = dFdx(vWPos), tPdy = dFdy(vWPos); // pochodne poza gałęziami (wymóg GLSL)
float tDist = length(vViewPosition);
// Mapy normalnych tylko w zasięgu uNormRange (przejście w ostatnich 30%); dalej bez odczytu.
float tNF = uGpuTest.z > 0.5 ? 0.0 : 1.0 - smoothstep(0.7 * uNormRange, uNormRange, tDist);
float tRough = 0.0;
vec3 tObjN = tN;
if (tLayer >= 0.0) {
  vec2 tS = uTexScale[tMi];
  float tRot = uRot[tMi];
  vec2 tHs = uHStat[int(tLayer)];
  float tH = 0.0;
  vec3 tc = vec3(0.0);
  vec3 nx = vec3(0.0, 0.0, 1.0), ny = nx, nz = nx;
  vec2 rh; vec3 pc;
  bool tWantN = tNF > 0.0;
  if (tW.x > 0.0) { hexProj(vWPos.zy * tS, tPdx.zy * tS, tPdy.zy * tS, tLayer, tRot, tHs, tWantN, rh, pc, nx); tRough += tW.x * rh.x; tH += tW.x * rh.y; tc += tW.x * pc; }
  if (tW.y > 0.0) { hexProj(vWPos.xz * tS, tPdx.xz * tS, tPdy.xz * tS, tLayer, tRot, tHs, tWantN, rh, pc, ny); tRough += tW.y * rh.x; tH += tW.y * rh.y; tc += tW.y * pc; }
  if (tW.z > 0.0) { hexProj(vWPos.xy * tS, tPdx.xy * tS, tPdy.xy * tS, tLayer, tRot, tHs, tWantN, rh, pc, nz); tRough += tW.z * rh.x; tH += tW.z * rh.y; tc += tW.z * pc; }
  // Kontrast faktury: potęga < 1 ściska odchylenia od średniej (kształt wzoru zostaje, znikają skrajne plamy), a z odległością
  // faktura i relief słabną: drobny szczegół nie migocze i nie „żyje” przy ruchu kamery.
  float tFar = 1.0 - 0.6 * smoothstep(6.0, 30.0, length(vViewPosition));
  vec3 det = pow(clamp(tc / max(uAvg[int(tLayer)], vec3(0.02)), 0.05, 3.0), vec3(uDetail[tMi] * tFar));
  float macro = uGpuTest.w > 0.5 ? 0.5 : 0.6 * vnoise(vWPos * 0.31) + 0.4 * vnoise(vWPos * 1.13 + 7.0); // plamy 1–3 m: łamią jednolitość na dużych płaszczyznach
  diffuseColor.rgb *= det * mix(1.0, 0.9 + 0.2 * macro, uDetail[tMi]);
  // Zacienienie zagłębień: miejsca niżej niż średnia mapy wysokości (spoiny, szczeliny, dołki między kamykami) ciemniejsze.
  diffuseColor.rgb *= mix(1.0, clamp(1.0 + 0.14 * tH, 0.62, 1.08), uCavity[tMi] * tFar);
  // Mapy normalnych trójplanarnie (mieszanie „whiteout”) w układzie obiektu.
  nx = vec3(nx.xy + tN.zy, abs(nx.z) * tN.x);
  ny = vec3(ny.xy + tN.xz, abs(ny.z) * tN.y);
  nz = vec3(nz.xy + tN.xy, abs(nz.z) * tN.z);
  tObjN = normalize(nx.zyx * tW.x + ny.xzy * tW.y + nz.xyz * tW.z);
  tObjN = normalize(mix(tN, tObjN, uNormStr[tMi] * tFar * tNF));
} else if (!tPlain) {
  float n = 0.5*vnoise(vWPos*18.0) + 0.3*vnoise(vWPos*55.0) + 0.2*vnoise(vWPos*160.0);
  diffuseColor.rgb *= 0.65 + 0.7*n;
}
// Strefa spękań (DensityField.damage): sieć rys rośnie z uszkodzeniem, skruszona powierzchnia jaśnieje od pyłu,
// najmocniej uszkodzone miejsca (blisko ładunku) są okopcone. Rysy są wklęsłe: ciemne i matowe.
float tCrackLine = 0.0;
if (vDmg > 0.02 && uGpuTest.x < 0.5) {
  float d = clamp(vDmg, 0.0, 1.0);
  float nWob = vnoise(vWPos * 9.0);
  // Komórka pęka (ma rysę na brzegu), gdy jej los < uszkodzenie: więcej uszkodzeń = gęstsza sieć; szerokość też rośnie.
  float w1 = mix(0.015, 0.06, d), w2 = mix(0.01, 0.04, d);
  float p1 = min(d * 1.4, 1.0), p2 = min(d * d * 1.2, 1.0);
  // Rozmiar piksela w komórkach wzoru: gdy piksel obejmuje pół komórki, rysy i tak migoczą (podpróbkowanie); wtedy zamiast
  // wzoru średnie zaciemnienie (udział rys w powierzchni ≈ 2·w na pękniętą komórkę) i bez liczenia Voronoi.
  float tPx = max(length(tPdx), length(tPdy));
  // Do tego zasięg od kamery (uCrackRange): pełny wzór blisko, przejście w ostatnich 30% zasięgu (drobne rysy: połowa zasięgu).
  float f1 = (1.0 - smoothstep(0.25, 0.5, tPx * 11.0)) * (1.0 - smoothstep(0.7 * uCrackRange, uCrackRange, tDist));
  float f2 = (1.0 - smoothstep(0.25, 0.5, tPx * 31.0)) * (1.0 - smoothstep(0.35 * uCrackRange, 0.5 * uCrackRange, tDist));
  float l1 = 2.0 * w1 * p1, l2 = 2.0 * w2 * p2;
  if (f1 > 0.0) {
    vec2 c1 = voronoiEdge(vWPos * 11.0 + nWob * 0.6);   // duże płyty ~9 cm
    l1 = mix(l1, (1.0 - smoothstep(w1 * 0.5, w1, c1.x)) * step(c1.y, p1), f1);
  }
  if (f2 > 0.0 && p2 > 0.01) {
    vec2 c2 = voronoiEdge(vWPos * 31.0 + nWob * 1.3);   // drobne rysy ~3 cm
    l2 = mix(l2, (1.0 - smoothstep(w2 * 0.5, w2, c2.x)) * step(c2.y, p2), f2);
  }
  tCrackLine = max(l1, 0.7 * l2);
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float speck = vnoise(vWPos * 70.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum * 1.15 + 0.04), 0.35 * d * (0.6 + 0.4 * speck)); // pył ze skruszonego materiału
  float soot = smoothstep(0.55, 1.0, d) * (0.5 + 0.5 * vnoise(vWPos * 2.3 + 3.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.055, 0.05), 0.55 * soot);              // okopcenie
  diffuseColor.rgb *= 1.0 - 0.75 * tCrackLine;
}`,
      )
      .replace("#include <lights_fragment_begin>", culledLightLoop())
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
if (tLayer >= 0.0) roughnessFactor = mix(roughnessFactor, tRough, 0.85);
roughnessFactor = mix(roughnessFactor, 1.0, max(tCrackLine, 0.5 * clamp(vDmg, 0.0, 1.0)));`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
if (tLayer >= 0.0 && uNormStr[tMi] > 0.0) normal = normalize(normalMatrix * tObjN) * faceDirection;`,
      );
  };
  mat.customProgramCacheKey = () => "terrain-tex-v14";
  return mat;
}

const GLASS_CLEAR_ALPHA = 0.22;
const GLASS_CRACK_ALPHA = 0.85;

/** Szkło: półprzezroczyste, bez rzucania cienia i bez zapisu głębi (nie zasłania tego, co za szybą). */
export function createGlassMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.0, transparent: true, depthWrite: false });
}

/** Siatka z danych chunku: część nieprzezroczysta i (osobno) szklana. `place` przekształca geometrię (np. przesunięcie pivotu). */
export function addChunkMeshes(group: THREE.Group, data: MeshData, solid: THREE.Material, glass: THREE.Material | null, place?: (g: THREE.BufferGeometry) => void): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const make = (indices: Uint32Array, mat: THREE.Material, isGlass: boolean): void => {
    if (indices.length === 0) return;
    const g = chunkGeometry(data, indices, isGlass);
    place?.(g);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = !isGlass && !place;
    mesh.receiveShadow = true;
    if (isGlass) mesh.renderOrder = 2;
    group.add(mesh);
    out.push(mesh);
  };
  make(data.indices, solid, false);
  if (glass) make(data.glassIndices, glass, true);
  else if (data.glassIndices.length > 0) make(data.glassIndices, solid, false);
  return out;
}

/** Geometria z danych siatki dla podanych trójkątów: szyba (kolor z kryciem) albo materiał terenu (kolor, materiał, uszkodzenie). */
function chunkGeometry(data: MeshData, indices: Uint32Array, isGlass: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
    if (isGlass) {
      // Szyba: kolor + krycie z wierzchołka. Pęknięcie jest białe i prawie nieprzezroczyste, nieuszkodzone szkło prawie niewidoczne.
      const n = data.crack.length;
      const rgba = new Float32Array(n * 4);
      for (let v = 0; v < n; v++) {
        const k = data.crack[v]!;
        for (let q = 0; q < 3; q++) rgba[v * 4 + q] = data.colors[v * 3 + q]! * (1 - 0.85 * k) + 0.95 * 0.85 * k;
        rgba[v * 4 + 3] = GLASS_CLEAR_ALPHA + (GLASS_CRACK_ALPHA - GLASS_CLEAR_ALPHA) * k;
      }
      g.setAttribute("color", new THREE.BufferAttribute(rgba, 4));
    } else {
      g.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
      // Faktura materiału w shaderze terenu; zawsze obecna, bo wszystkie geometrie w `BatchedMesh` muszą mieć te same atrybuty.
      g.setAttribute("matId", new THREE.BufferAttribute(data.mats ?? new Uint8Array(data.positions.length / 3), 1));
      g.setAttribute("dmg", new THREE.BufferAttribute(data.crack, 1)); // uszkodzenie: rysy, kurz, okopcenie
    }
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    return g;
}

/**
 * Część chunka do ukrywania (culler w lochach, `render/occlusioncull.ts`): pudełko w świecie i przełącznik widoczności. Nieprzezroczysta część
 * chunka to instancja we wspólnym `BatchedMesh` (cień rzuca cała paczka, więc `shadow` dotyczy tylko osobnych siatek: szyb).
 */
export interface ChunkPart {
  lo: [number, number, number];
  hi: [number, number, number];
  /** Ostatnia chwila (s, zegar cullera), w której część była widoczna z kamery. */
  seen: number;
  /** Komórka siatki chunków w cullerze (stała dla części; liczy ją culler). */
  cullCell?: number;
  /** Rzuca cień, gdy widoczna (szyba: nie). */
  cast: boolean;
  /** Indeks na liście `ChunkManager.parts` (usuwanie przez zamianę z ostatnim). */
  slot: number;
  apply(visible: boolean, shadow: boolean): void;
}

/** Część wspólnego bufora chunków: własny `BatchedMesh` dla kawałka mapy (`REGION` × `REGION` chunków w rzucie). */
interface Page { mesh: THREE.BatchedMesh; capV: number; capI: number; region: number; free: Array<{ geo: number; resV: number; resI: number }> }
interface SolidSlot { page: Page; geo: number; inst: number; resV: number; resI: number; part: ChunkPart; tris: number }

/** Workery siatek używane w trakcie gry (przy wczytywaniu mapy pracują wszystkie). */
const PLAY_WORKERS = 3;
/**
 * Rozmiar jednej części bufora chunków (wierzchołki, indeksy, instancje) i bok kwadratu mapy, który ma własne części (chunki, 6,4 m).
 * Zmiana wycinka bufora, z którego karta właśnie rysuje, kopiuje w sterowniku (ANGLE/Metal) CAŁY bufor: przy jednym na miasto 8 chunków na klatkę
 * kosztowało 26 ms, przy ok. 30 częściach 7,6 ms (próba osobną stroną 2026-12-26, M2). Setki części podnoszą za to stały koszt rysowania.
 */
const PAGE_VERTS = 40_000;
const PAGE_INDICES = 120_000;
const PAGE_INSTANCES = 128;
const REGION = 8;
/** Zapas miejsca na chunk: przebudowa po trafieniu zwykle zmienia liczbę wierzchołków o kilka procent i mieści się w miejscu. */
const RESERVE = 1.25;

export class ChunkManager {
  readonly group = new THREE.Group();
  /** Osobne siatki chunków: szyby (przezroczyste, po nieprzezroczystych). */
  private meshes = new Map<number, THREE.Mesh[]>();
  /**
   * Nieprzezroczyste siatki chunków w kilkudziesięciu `BatchedMesh`: jedno wywołanie rysowania (multi-draw) na część zamiast jednego na chunk
   * (lochy: 1300–3600 wywołań i 10–15 ms procesora na przygotowanie renderu). Chunk = geometria z zapasem miejsca i jedna instancja.
   * Pełna część nie rośnie (powiększenie przesyłało cały bufor, ok. 100 ms), tylko dochodzi następna.
   */
  readonly pages: Page[] = [];
  private solids = new Map<number, SolidSlot>();
  /** Części chunków do ukrywania (culler lochów). */
  readonly parts: ChunkPart[] = [];
  /** Punkty próbne na szkle w każdym chunku (do fali w powietrzu): pozycje w świecie, kilka na chunk. */
  private glassSites = new Map<number, Array<{ x: number; y: number; z: number }>>();
  private dirty = new Set<number>();
  readonly ncx: number;
  readonly ncy: number;
  readonly ncz: number;
  triangles = 0;
  /** Rośnie po każdej przebudowie; render używa go do odświeżania mapy cieni. */
  version = 0;

  constructor(
    private field: DensityField,
    private material: THREE.Material,
    private glassMaterial: THREE.Material | null = null,
  ) {
    this.ncx = Math.ceil(field.nx / CHUNK);
    this.ncy = Math.ceil(field.ny / CHUNK);
    this.ncz = Math.ceil(field.nz / CHUNK);
  }

  /** Podmienia materiał siatek terenu (bez szkła), także dla przebudowanych później chunków: diagnostyka kosztu GPU (devtools). */
  useMaterial(m: THREE.Material): void {
    const old = this.material;
    this.material = m;
    for (const p of this.pages) p.mesh.material = m;
    this.group.traverse((o) => { if (o instanceof THREE.Mesh && o.material === old) o.material = m; });
  }

  private key(cx: number, cy: number, cz: number): number {
    return cx + this.ncx * (cy + this.ncy * cz);
  }

  /** Punkty na szkle w promieniu `radius` od `center` (do fali w powietrzu). */
  glassNear(center: { x: number; y: number; z: number }, radius: number): Array<{ x: number; y: number; z: number }> {
    const out: Array<{ x: number; y: number; z: number }> = [];
    const r2 = radius * radius;
    for (const sites of this.glassSites.values())
      for (const s of sites) if ((s.x - center.x) ** 2 + (s.y - center.y) ** 2 + (s.z - center.z) ** 2 <= r2) out.push(s);
    return out;
  }

  /** Od tego miejsca (m) zaczyna się przebudowa: wczytana mapa pojawia się najpierw wokół gracza. */
  focusAt(x: number, y: number, z: number): void { const c = this.field.cell; this.focus.set(x / c, y / c, z / c); }

  /** Czy jakiś chunk bliżej niż `r` (m) od punktu czeka jeszcze na siatkę. */
  pendingNear(x: number, y: number, z: number, r: number): boolean {
    const s = CHUNK * this.field.cell;
    for (const pool of [this.dirty, this.inFlight]) for (const key of pool) {
      const [cx, cy, cz] = [key % this.ncx, Math.floor(key / this.ncx) % this.ncy, Math.floor(key / (this.ncx * this.ncy))];
      if (Math.hypot((cx + 0.5) * s - x, (cy + 0.5) * s - y, (cz + 0.5) * s - z) < r) return true;
    }
    return false;
  }

  markAll(): void {
    for (let cz = 0; cz < this.ncz; cz++)
      for (let cy = 0; cy < this.ncy; cy++)
        for (let cx = 0; cx < this.ncx; cx++) this.dirty.add(this.key(cx, cy, cz));
  }

  /**
   * Chunk (start s) zależy od punktów [s-1, s+CHUNK], więc zmieniony punkt p
   * dotyka chunków o indeksie od ceil((p-CHUNK)/CHUNK) do floor((p+1)/CHUNK).
   */
  /** Każde oznaczenie zmiany pola (dziennik zmian `FieldEditLog` w `main.ts`: czy pole zmieniło się w trakcie analizy rozłożonej na klatki). */
  onMark?: (b: Bounds, low: boolean) => void;
  markBounds(b: Bounds, low = false): void {
    this.onMark?.(b, low);
    // Przebudowę zaczynamy od chunków najbliższych ostatniej zmianie (krater widać od środka, a nie w kolejności dodania).
    // `low`: zmiana tylko wyglądu (np. przyciemnienie od uszkodzeń): przebudowa po wszystkich chunkach z usuniętym materiałem
    // i bez wpływu na kolejność (inaczej szeroka, ledwo widoczna strefa spękań opóźniałaby krater).
    if (!low) this.focusOn(b);
    const range = (p0: number, p1: number, n: number): [number, number] => [
      Math.max(0, Math.ceil((p0 - CHUNK) / CHUNK)),
      Math.min(n - 1, Math.floor((p1 + 1) / CHUNK)),
    ];
    const [x0, x1] = range(b.i0, b.i1, this.ncx);
    const [y0, y1] = range(b.j0, b.j1, this.ncy);
    const [z0, z1] = range(b.k0, b.k1, this.ncz);
    for (let cz = z0; cz <= z1; cz++)
      for (let cy = y0; cy <= y1; cy++)
        for (let cx = x0; cx <= x1; cx++) {
          const k = this.key(cx, cy, cz);
          if (low) {
            if (!this.dirty.has(k)) this.dirtyLow.add(k);
          } else {
            this.dirty.add(k);
            this.dirtyLow.delete(k);
          }
        }
  }

  /** Środek ostatniej zmiany: od niego zaczyna się przebudowa. */
  focusOn(b: Bounds): void { this.focus.set((b.i0 + b.i1) / 2, (b.j0 + b.j1) / 2, (b.k0 + b.k1) / 2); }

  /** Chunki czekające na przebudowę tylko ze względu na wygląd (niski priorytet). */
  private dirtyLow = new Set<number>();

  /**
   * Blokady przebudowy (D4): chunk z oczekującym wycięciem kawałka zachowuje starą siatkę, dopóki ciało kawałka nie powstanie z własną
   * siatką, więc materiał nigdy nie znika jednocześnie z siatki świata i z ciał. Klucz chunku → liczba blokad i czas najstarszej (ms).
   * Blokada starsza niż HOLD_MAX_MS wygasa (zabezpieczenie przed zgubionym zadaniem; zgłaszane przez `onHoldExpired`).
   */
  private holds = new Map<number, number[]>();
  static readonly HOLD_MAX_MS = 10_000;
  onHoldExpired: ((ageMs: number) => void) | null = null;

  /** Chunki zależne od węzłów `b` (te same co w `markBounds`). */
  private keysOf(b: Bounds): number[] {
    const range = (p0: number, p1: number, n: number): [number, number] => [Math.max(0, Math.ceil((p0 - CHUNK) / CHUNK)), Math.min(n - 1, Math.floor((p1 + 1) / CHUNK))];
    const [x0, x1] = range(b.i0, b.i1, this.ncx);
    const [y0, y1] = range(b.j0, b.j1, this.ncy);
    const [z0, z1] = range(b.k0, b.k1, this.ncz);
    const out: number[] = [];
    for (let cz = z0; cz <= z1; cz++) for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) out.push(this.key(cx, cy, cz));
    return out;
  }

  /** Wstrzymuje przebudowę chunków obejmujących węzły `b`; zwraca znacznik do `release`. */
  hold(b: Bounds): number[] {
    const keys = this.keysOf(b);
    const now = performance.now();
    // Każda blokada ma własny czas: wygasa tylko ta, która czeka dłużej niż HOLD_MAX_MS (wcześniej czas najstarszej zdejmował wszystkie naraz).
    for (const k of keys) {
      const h = this.holds.get(k);
      if (h) h.push(now);
      else this.holds.set(k, [now]);
    }
    return keys;
  }

  /** Zdejmuje blokadę (`hold`) i zabrudza jej chunki, żeby przebudowały się z bieżącym polem. */
  release(keys: number[]): void {
    for (const k of keys) {
      const h = this.holds.get(k);
      if (!h) continue;
      h.shift(); // zdejmujemy najstarszą (kolejność zdejmowania nie ma znaczenia dla liczby, a wiek liczymy z pozostałych)
      if (h.length === 0) this.holds.delete(k);
      this.dirty.add(k);
      this.dirtyLow.delete(k);
    }
  }

  /** Zdejmuje wszystkie blokady (nowa scena: zadania tworzenia ciał przepadły). */
  clearHolds(): void {
    for (const k of this.holds.keys()) this.dirty.add(k);
    this.holds.clear();
  }

  /** Liczba zablokowanych chunków (diagnostyka). */
  get held(): number {
    return this.holds.size;
  }

  private isHeld(key: number): boolean {
    const h = this.holds.get(key);
    if (!h) return false;
    const now = performance.now();
    while (h.length > 0 && now - h[0]! > ChunkManager.HOLD_MAX_MS) this.onHoldExpired?.(now - h.shift()!);
    if (h.length > 0) return true;
    this.holds.delete(key);
    return false;
  }

  /** Środek ostatniej zmiany (węzły pola); kolejność przebudowy chunków. */
  private focus = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; } };

  /** Chunki czekające na przebudowę ze zmianą geometrii (wysoki priorytet). */
  get pendingHigh(): number {
    return this.dirty.size;
  }

  /** Liczba chunków czekających na przebudowę. */
  get pending(): number {
    return this.dirty.size + this.dirtyLow.size + this.inFlight.size;
  }

  // --- Siatkowanie w web workerach (opcjonalne): wątek główny kopiuje wycinek pola, worker liczy siatkę, wynik podmienia stary chunk. ---
  private workers: Worker[] = [];
  private nextWorker = 0;
  /** Chunki wysłane do workera i jeszcze nie podmienione (zmiana pola w tym czasie zabrudza chunk ponownie: wynik się podmienia, a chunk idzie jeszcze raz). */
  private inFlight = new Set<number>();
  private ready: Array<{ key: number; data: MeshData | null }> = [];
  /** Łączny czas siatkowania w workerach (ms) i liczba gotowych siatek: diagnostyka. */
  workerMs = 0;
  workerJobs = 0;

  /** Włącza workery (zwraca false, gdy środowisko ich nie ma: wtedy przebudowa zostaje synchroniczna). */
  enableWorkers(count = Math.max(1, Math.min(6, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4) - 2))): boolean {
    if (typeof Worker === "undefined" || this.workers.length > 0) return this.workers.length > 0;
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL("./meshworker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<{ key: number; data: MeshData | null; ms: number }>) => {
        this.workerMs += e.data.ms;
        this.workerJobs++;
        if (e.data.key < 0) {
          // Siatka ciała (`meshRemote`): odpowiedź do obietnicy, poza kolejką chunków świata.
          const res = this.remote.get(e.data.key);
          this.remote.delete(e.data.key);
          res?.(e.data.data);
          return;
        }
        this.ready.push({ key: e.data.key, data: e.data.data });
      };
      this.workers.push(w);
    }
    this.active = Math.min(PLAY_WORKERS, count);
    return true;
  }

  private remote = new Map<number, (d: MeshData | null) => void>();
  private remoteSeq = 0;
  private active = 1;
  /**
   * Siatka chunku dowolnego pola (ciała: B7) w workerach chunków świata; null, gdy workerów nie ma (wtedy siatkowanie synchroniczne).
   * Klucze ujemne odróżniają te zadania od chunków świata.
   */
  meshRemote(f: DensityField, cx: number, cy: number, cz: number): Promise<MeshData | null> | null {
    if (this.workers.length === 0) return null;
    const key = -(++this.remoteSeq);
    const snap = snapshotChunk(f, key, cx, cy, cz);
    const transfer: ArrayBuffer[] = [snap.dens.buffer as ArrayBuffer, snap.material.buffer as ArrayBuffer];
    if (snap.damage) transfer.push(snap.damage.buffer as ArrayBuffer);
    return new Promise((resolve) => {
      this.remote.set(key, resolve);
      this.workers[this.nextWorker++ % this.active]!.postMessage(snap, transfer);
    });
  }

  /** Kończy workery i zwalnia geometrie chunków (zmiana sceny: nowy `ChunkManager`). Wyniki w drodze są odrzucane. */
  dispose(): void {
    for (const res of this.remote.values()) res(null);
    this.remote.clear();
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.inFlight.clear();
    this.ready = [];
    // Bez tego każdy reset sceny zostawiał na GPU całą siatkę starego świata (500–700 geometrii na reset).
    for (const list of this.meshes.values()) for (const m of list) { m.geometry.dispose(); this.group.remove(m); }
    this.meshes.clear();
    for (const p of this.pages) { this.group.remove(p.mesh); p.mesh.dispose(); }
    this.pages.length = 0;
    this.solids.clear();
    this.parts.length = 0;
    this.triangles = 0;
  }

  get usesWorkers(): boolean {
    return this.workers.length > 0;
  }

  private rebuildDirtyAsync(budgetMs: number): RebuildStats {
    const t0 = performance.now();
    let n = 0;
    // 1. Podmiana gotowych siatek (każda to kilka mikrosekund–ułamek ms: bufory trafiły do GPU bez kopiowania po stronie workera).
    while (this.ready.length > 0) {
      const r = this.ready.shift()!;
      this.inFlight.delete(r.key);
      this.applyMesh(r.key, r.data);
      n++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    // 2. Wysłanie kolejnych chunków (najbliższych ostatniej zmianie), do limitu zadań w locie.
    // Wszystkie workery tylko przy wczytywaniu; w grze najwyżej `PLAY_WORKERS`, żeby nie zabierać rdzeni fizyce i rysowaniu.
    const loading = this.dirty.size > 200;
    this.active = loading ? this.workers.length : Math.min(PLAY_WORKERS, this.workers.length);
    const maxInFlight = this.active * (loading ? 16 : 4); // wczytywanie sceny: długa klatka nie może zostawić workerów bez pracy // kilka zadań na worker: odpowiedź wraca dopiero w kolejnej klatce, więc kolejka nie może być płytka
    while (this.inFlight.size < maxInFlight && (this.dirty.size > 0 || this.dirtyLow.size > 0)) {
      const pool = this.dirty.size > 0 ? this.dirty : this.dirtyLow;
      let best = -1, bestD = Infinity;
      for (const key of pool) {
        if (this.inFlight.has(key)) continue; // poprzednia wersja jeszcze w drodze: nowa pójdzie po jej podmianie (kolejność)
        if (this.isHeld(key)) continue; // czeka na ciało wyciętego kawałka (D4)
        const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
        const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
        if (d < bestD) { bestD = d; best = key; }
      }
      if (best < 0) {
        // Cała pula to chunki w locie: sprawdzamy drugą pulę, inaczej czekamy na wyniki.
        const other = pool === this.dirty ? this.dirtyLow : this.dirty;
        if (other.size === 0 || [...other].every((k) => this.inFlight.has(k) || this.isHeld(k))) break;
        let b2 = -1, d2 = Infinity;
        for (const key of other) {
          if (this.inFlight.has(key) || this.isHeld(key)) continue;
          const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
          const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
          if (d < d2) { d2 = d; b2 = key; }
        }
        if (b2 < 0) break;
        other.delete(b2);
        if (this.dispatch(b2)) n++;
        if (performance.now() - t0 >= budgetMs) break;
        continue;
      }
      pool.delete(best);
      if (this.dispatch(best)) n++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    if (n > 0) this.version++;
    return { chunks: n, ms: performance.now() - t0 };
  }

  /** Wysyła chunk do workera; chunk bez powierzchni załatwia od razu (true), bez kopiowania pola i czekania klatkę na odpowiedź. */
  private dispatch(key: number): boolean {
    const cx = key % this.ncx, cy = Math.floor(key / this.ncx) % this.ncy, cz = Math.floor(key / (this.ncx * this.ncy));
    if (chunkIsUniform(this.field, cx * CHUNK, cy * CHUNK, cz * CHUNK)) { this.applyMesh(key, null); return true; }
    const snap = snapshotChunk(this.field, key, cx, cy, cz);
    const transfer: ArrayBuffer[] = [snap.dens.buffer as ArrayBuffer, snap.material.buffer as ArrayBuffer];
    if (snap.damage) transfer.push(snap.damage.buffer as ArrayBuffer);
    this.workers[this.nextWorker++ % this.active]!.postMessage(snap, transfer);
    this.inFlight.add(key);
    return false;
  }

  /**
   * Przebudowuje zabrudzone chunki. Z `budgetMs` przerywa po przekroczeniu budżetu (reszta czeka
   * na kolejne klatki), żeby strzał przez ścianę nie powodował jednej długiej klatki. Chunk
   * przebudowywany zastępuje stary dopiero po zbudowaniu, więc w międzyczasie widać poprzedni stan.
   */
  rebuildDirty(budgetMs = Infinity): RebuildStats {
    if (this.workers.length > 0) return this.rebuildDirtyAsync(budgetMs);
    const t0 = performance.now();
    let n = 0;
    while (this.dirty.size > 0 || this.dirtyLow.size > 0) {
      // Najpierw chunki ze zmianą geometrii, potem tylko wyglądu; w obrębie grupy najbliższy ostatniej zmianie.
      let pool = this.dirty;
      let best = -1, bestD = Infinity;
      for (const p of [this.dirty, this.dirtyLow]) {
        for (const key of p) {
          if (this.isHeld(key)) continue; // czeka na ciało wyciętego kawałka (D4)
          const kx = key % this.ncx, ky = Math.floor(key / this.ncx) % this.ncy, kz = Math.floor(key / (this.ncx * this.ncy));
          const d = ((kx + 0.5) * CHUNK - this.focus.x) ** 2 + ((ky + 0.5) * CHUNK - this.focus.y) ** 2 + ((kz + 0.5) * CHUNK - this.focus.z) ** 2;
          if (d < bestD) { bestD = d; best = key; pool = p; }
        }
        if (best >= 0) break; // najpierw chunki ze zmianą geometrii
      }
      if (best < 0) break; // wszystkie czekające są zablokowane
      const key = best;
      const cx = key % this.ncx;
      const cy = Math.floor(key / this.ncx) % this.ncy;
      const cz = Math.floor(key / (this.ncx * this.ncy));
      this.rebuild(key, cx, cy, cz);
      pool.delete(key);
      n++;
      if (performance.now() - t0 >= budgetMs) break;
    }
    this.version++;
    return { chunks: n, ms: performance.now() - t0 };
  }

  private rebuild(key: number, cx: number, cy: number, cz: number): void {
    this.applyMesh(key, meshChunk(this.field, cx, cy, cz, { mergeFlat: true }));
  }

  /** Podmienia siatki chunku na `data` (null = chunk pusty). */
  /** Po podmianie siatki chunka (klucz; diagnostyka i testy kolejności przebudowy). */
  onApply?: (key: number) => void;
  /** Środek chunka o kluczu `key` w komórkach pola. */
  chunkCenter(key: number): [number, number, number] {
    const cx = key % this.ncx, cy = Math.floor(key / this.ncx) % this.ncy, cz = Math.floor(key / (this.ncx * this.ncy));
    return [(cx + 0.5) * CHUNK, (cy + 0.5) * CHUNK, (cz + 0.5) * CHUNK];
  }
  private applyMesh(key: number, data: MeshData | null): void {
    this.onApply?.(key);
    const old = this.meshes.get(key);
    if (old) {
      for (const m of old) {
        this.triangles -= (m.geometry.index?.count ?? 0) / 3;
        m.geometry.dispose();
        this.group.remove(m);
        this.dropPart(m.userData.part as ChunkPart);
      }
      this.meshes.delete(key);
    }
    this.glassSites.delete(key);
    if (!data) { this.dropSolid(key); return; }
    if (data.glassIndices.length > 0) {
      const sites: Array<{ x: number; y: number; z: number }> = [];
      const tris = data.glassIndices.length / 3, step = Math.max(1, Math.floor(tris / 6));
      for (let t = 0; t < tris; t += step) {
        const v = data.glassIndices[t * 3]!;
        sites.push({ x: data.positions[v * 3]!, y: data.positions[v * 3 + 1]!, z: data.positions[v * 3 + 2]! });
      }
      this.glassSites.set(key, sites);
    }
    // Szkło bez osobnego materiału rysujemy jak resztę, w tej samej geometrii.
    let solid = data.indices;
    if (!this.glassMaterial && data.glassIndices.length > 0) {
      solid = new Uint32Array(data.indices.length + data.glassIndices.length);
      solid.set(data.indices);
      solid.set(data.glassIndices, data.indices.length);
    }
    if (solid.length > 0) this.putSolid(key, chunkGeometry(data, solid, false)).tris = solid.length / 3;
    else this.dropSolid(key);
    this.triangles += solid.length / 3;
    if (this.glassMaterial && data.glassIndices.length > 0) {
      const tmp = new THREE.Group();
      const list = addChunkMeshes(tmp, { ...data, indices: new Uint32Array(0) }, this.material, this.glassMaterial);
      for (const m of list) {
        this.group.add(m);
        const bb = m.geometry.boundingBox!;
        const part: ChunkPart = { lo: [bb.min.x, bb.min.y, bb.min.z], hi: [bb.max.x, bb.max.y, bb.max.z], seen: performance.now() / 1000, cast: m.castShadow, slot: -1,
          apply: (v, sh) => { m.visible = v; m.castShadow = sh; } };
        m.userData.part = part;
        this.addPart(part);
        this.triangles += (m.geometry.index?.count ?? 0) / 3;
      }
      this.meshes.set(key, list);
    }
  }

  private addPart(p: ChunkPart): void {
    p.slot = this.parts.length;
    this.parts.push(p);
  }
  private dropPart(p: ChunkPart | undefined): void {
    if (!p || p.slot < 0) return;
    const last = this.parts.pop()!;
    if (last !== p) { this.parts[p.slot] = last; last.slot = p.slot; }
    p.slot = -1;
  }

  /** Nieprzezroczysta geometria chunka do wspólnego `BatchedMesh`: w miejscu, gdy mieści się w zarezerwowanym, inaczej na nowo (z zapasem). */
  private putSolid(key: number, g: THREE.BufferGeometry): SolidSlot {
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const nv = g.attributes.position!.count, ni = g.index!.count;
    const bb = g.boundingBox!;
    const old = this.solids.get(key);
    if (old && nv <= old.resV && ni <= old.resI) {
      old.page.mesh.setGeometryAt(old.geo, g);
      this.triangles -= old.tris;
      old.tris = 0; // `applyMesh` dolicza nowe trójkąty
      old.part.lo = [bb.min.x, bb.min.y, bb.min.z];
      old.part.hi = [bb.max.x, bb.max.y, bb.max.z];
      return old;
    }
    this.dropSolid(key);
    // Najmniejsze wolne miejsce w częściach tego kwadratu mapy (po chunkach, które urosły ponad zapas albo zniknęły), a bez niego koniec bufora.
    const region = this.regionOf(key);
    let page: Page | null = null, best = -1;
    for (const p of this.pages) {
      if (p.region !== region) continue;
      for (let n = 0; n < p.free.length; n++) {
        const f = p.free[n]!;
        if (f.resV >= nv && f.resI >= ni && (!page || f.resV < page.free[best]!.resV)) { page = p; best = n; }
      }
    }
    let geo: number, resV: number, resI: number;
    if (page) {
      ({ geo, resV, resI } = page.free[best]!);
      page.free[best] = page.free[page.free.length - 1]!;
      page.free.pop();
      page.mesh.setGeometryAt(geo, g);
    } else {
      resV = Math.ceil(nv * RESERVE) + 64;
      resI = Math.ceil(ni * RESERVE) + 192;
      page = this.reserve(region, resV, resI);
      geo = page.mesh.addGeometry(g, resV, resI);
    }
    const batch = page.mesh;
    if (batch.instanceCount >= batch.maxInstanceCount) batch.setInstanceCount(Math.ceil(batch.maxInstanceCount * 1.5));
    const inst = batch.addInstance(geo);
    const part: ChunkPart = { lo: [bb.min.x, bb.min.y, bb.min.z], hi: [bb.max.x, bb.max.y, bb.max.z], seen: performance.now() / 1000, cast: true, slot: -1,
      apply: (v) => { batch.setVisibleAt(inst, v); } };
    this.addPart(part);
    const slot = { page, geo, inst, resV, resI, part, tris: 0 };
    this.solids.set(key, slot);
    return slot;
  }

  private dropSolid(key: number): void {
    const s = this.solids.get(key);
    if (!s) return;
    s.page.mesh.deleteInstance(s.inst); // geometria zostaje jako wolne miejsce
    s.page.free.push({ geo: s.geo, resV: s.resV, resI: s.resI });
    this.triangles -= s.tris;
    this.dropPart(s.part);
    this.solids.delete(key);
  }

  /** Kwadrat mapy, do którego należy chunk (numer w siatce kwadratów). */
  private regionOf(key: number): number {
    const cx = key % this.ncx, cz = Math.floor(key / (this.ncx * this.ncy));
    return Math.floor(cx / REGION) + Math.ceil(this.ncx / REGION) * Math.floor(cz / REGION);
  }

  /** Część bufora kwadratu `region` z miejscem na `v` wierzchołków i `i` indeksów na końcu; pełne zostają, dochodzi nowa. */
  private reserve(region: number, v: number, i: number): Page {
    for (const p of this.pages) if (p.region === region && p.mesh.unusedVertexCount >= v && p.mesh.unusedIndexCount >= i) return p;
    const capV = Math.max(PAGE_VERTS, v), capI = Math.max(PAGE_INDICES, i);
    const mesh = new THREE.BatchedMesh(PAGE_INSTANCES, capV, capI, this.material);
    mesh.frustumCulled = false; // obwiednia całej części nie nadąża za przebudową; instancje są odrzucane po kolei (`perObjectFrustumCulled`)
    mesh.sortObjects = false; // nieprzezroczyste; GPU kafelkowe i tak usuwa niewidoczne piksele
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    const p: Page = { mesh, capV, capI, region, free: [] };
    this.pages.push(p);
    return p;
  }

  /** Bufory chunków (wierzchołki): pojemność, zajęte do końca, wolne miejsca w środku i ich liczba, liczba części. */
  /** Bajty buforów siatek terenu trzymane w JS. */
  get bufferBytes(): number {
    let b = 0;
    for (const p of this.pages) {
      const g = p.mesh.geometry;
      for (const k in g.attributes) b += (g.attributes[k] as THREE.BufferAttribute).array.byteLength;
      b += g.index?.array.byteLength ?? 0;
    }
    return b;
  }
  get bufferStats(): { capV: number; usedV: number; freeV: number; free: number; parts: number; pages: number } {
    let capV = 0, usedV = 0, freeV = 0, free = 0;
    for (const p of this.pages) {
      capV += p.capV; usedV += p.capV - p.mesh.unusedVertexCount; free += p.free.length;
      for (const f of p.free) freeV += f.resV;
    }
    return { capV, usedV, freeV, free, parts: this.parts.length, pages: this.pages.length };
  }

  /** Trójkąty i części nieprzezroczystych chunków w polu widzenia (diagnostyka `draw`; szyby liczy zwykły przegląd siatek). */
  solidsInView(frustum: THREE.Frustum): { tris: number; parts: number } {
    const box = new THREE.Box3();
    let tris = 0, parts = 0;
    for (const s of this.solids.values()) {
      if (!s.page.mesh.getVisibleAt(s.inst)) continue;
      box.min.set(...s.part.lo); box.max.set(...s.part.hi);
      if (!frustum.intersectsBox(box)) continue;
      tris += s.tris;
      parts++;
    }
    return { tris, parts };
  }
}
