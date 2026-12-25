import * as THREE from "three";
import type { Antialias } from "../ui/settings";
import { PostAntialias } from "./antialias";
import { PostFx } from "./postfx";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

const MSAA_SAMPLES = 4;

/**
 * Rysowanie świata w niższej rozdzielczości i powiększanie FSR 1 (AMD FidelityFX Super Resolution 1.0, licencja MIT; własne przepisanie
 * algorytmu na GLSL, podpis w data/credits.json). Koszt GPU w lochach to niemal wyłącznie cieniowanie pikseli ścian (docs/DUNGEON.md),
 * więc liczba pikseli świata decyduje o klatkach; FSR zamiast rozciągnięcia płótna przez przeglądarkę zachowuje krawędzie.
 *
 * Kolejność: świat → bufor HDR z głębią w skali `scale` (suwak „Rozdzielczość renderu”) → obróbka obrazu `postfx.ts` (AO, poświata,
 * bloom, krzywa filmowa; wynik sRGB) → wygładzanie krawędzi (`antialias.ts`) → EASU (skalowanie kierunkowe, 12 próbek,
 * jądro Lanczos-2 rozciągnięte wzdłuż krawędzi, ograniczenie do min/max 4 najbliższych przeciw obwódkom) → bufor w pełnej rozdzielczości
 * → RCAS (wyostrzenie adaptacyjne, 5 próbek) → ekran. Broń w kadrze rysuje się potem na ekranie w pełnej rozdzielczości.
 * Obliczenia w przestrzeni liniowej (bufory sRGB dekodowane sprzętowo przy odczycie). Przy `scale` ≥ 0,99 nie ma EASU, a przy wyłączonych efektach i MSAA świat idzie wtedy prosto na ekran (MSAA płótna).
 */
export class FsrUpscaler {
  /** Skala liniowa rozdzielczości świata względem płótna (0,5–1). */
  scale = 0.75;
  /** Wyostrzenie RCAS w stopniach (0 = najmocniejsze, 2 = słabe); AMD zaleca ok. 0,2. */
  sharpness = 0.25;
  enabled = true;
  /** Drugie przejście RCAS (wyostrzenie); bez niego EASU pisze prosto na ekran (jedno przejście mniej na pełnej rozdzielczości). */
  rcasOn = true;
  /**
   * Wygładzanie krawędzi: SMAA / FXAA to przejście po obróbce obrazu, przed EASU; MSAA to 4 próbki bufora świata (na M2 w lochach ok. 6 kl./s
   * mniej: scalanie próbek pełnym przejściem); "off" = tylko częściowe wygładzanie przez FSR.
   */
  aa: Antialias = "smaa";
  /** Ostatnia rozdzielczość świata (px), diagnostyka. */
  readonly worldSize = new THREE.Vector2();
  /** Obróbka obrazu (AO, bloom, krzywa filmowa); wyłączona = świat prosto do FSR, jak dawniej. */
  readonly post = new PostFx();
  postOn = true;
  private rtHdr: THREE.WebGLRenderTarget | null = null;
  private rtWorld: THREE.WebGLRenderTarget | null = null;
  private rtAa: THREE.WebGLRenderTarget | null = null;
  private rtEasu: THREE.WebGLRenderTarget | null = null;
  private postAa = new PostAntialias();
  private easu: THREE.ShaderMaterial;
  private rcas: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private full = new THREE.Vector2();

  constructor() {
    const vert = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    this.easu = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uSrcSize: { value: new THREE.Vector2(1, 1) } },
      vertexShader: vert,
      fragmentShader: EASU_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.rcas = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uSharp: { value: 1 } },
      vertexShader: vert,
      fragmentShader: RCAS_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.easu);
  }

  /** Rysuje scenę (`overlay`: warstwa na świecie w tym samym buforze HDR, przed obróbką obrazu: broń w kadrze) (z powiększeniem, gdy skala < 1). Zwraca liczniki rysowania samej sceny (bez przejść FSR). */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, overlay?: () => void): { calls: number; triangles: number } {
    renderer.getDrawingBufferSize(this.full);
    const native = !this.enabled || this.scale >= 0.99, msaa = this.aa === "msaa";
    if (native && !this.postOn && msaa) { // płótno ma własny MSAA: bez buforów pośrednich
      this.worldSize.copy(this.full);
      renderer.render(scene, camera);
      return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    }
    const k = native ? 1 : this.scale, w = Math.max(1, Math.round(this.full.x * k)), h = Math.max(1, Math.round(this.full.y * k));
    this.worldSize.set(w, h);
    this.ensure(w, h, native);
    const prev = renderer.getRenderTarget();
    // Rozmiar punktów (PointsMaterial) three.js liczy z wysokości płótna, nie bufora: w buforze w skali s punkty wyszłyby 1/s razy większe.
    const pts: THREE.PointsMaterial[] = [];
    scene.traverseVisible((o) => {
      const m = (o as THREE.Points).material;
      if ((o as THREE.Points).isPoints && m && (m as THREE.PointsMaterial).isPointsMaterial && !pts.includes(m as THREE.PointsMaterial)) pts.push(m as THREE.PointsMaterial);
    });
    for (const m of pts) m.size *= k;
    renderer.setRenderTarget(this.postOn ? this.rtHdr : this.rtWorld);
    renderer.render(scene, camera);
    for (const m of pts) m.size /= k;
    const stats = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (this.postOn) { overlay?.(); renderer.setRenderTarget(null); }
    if (this.postOn) this.post.render(renderer, this.rtHdr!, camera, this.rtWorld);
    let img = this.rtWorld!;
    if (this.aa === "smaa" || this.aa === "fxaa") { this.postAa.render(renderer, this.aa, img, this.rtAa!); img = this.rtAa!; }
    if (native) { this.sharpen(renderer, img, prev); return stats; }
    // EASU: niska rozdzielczość → pełna (bufor pośredni sRGB).
    this.easu.uniforms.tSrc!.value = img.texture;
    (this.easu.uniforms.uSrcSize!.value as THREE.Vector2).set(w, h);
    this.quad.material = this.easu;
    if (!this.rcasOn) {
      renderer.setRenderTarget(prev);
      this.quad.render(renderer);
      return stats;
    }
    renderer.setRenderTarget(this.rtEasu);
    this.quad.render(renderer);
    this.sharpen(renderer, this.rtEasu!, prev);
    return stats;
  }

  /** RCAS: wyostrzenie na ekran. */
  private sharpen(renderer: THREE.WebGLRenderer, src: THREE.WebGLRenderTarget, prev: THREE.WebGLRenderTarget | null): void {
    this.rcas.uniforms.tSrc!.value = src.texture;
    this.rcas.uniforms.uSharp!.value = Math.pow(2, -this.sharpness);
    this.quad.material = this.rcas;
    renderer.setRenderTarget(prev);
    this.quad.render(renderer);
  }

  private ensure(w: number, h: number, native: boolean): void {
    const mk = (old: THREE.WebGLRenderTarget | null, W: number, H: number, samples: number, depth: boolean): THREE.WebGLRenderTarget => {
      if (old && old.width === W && old.height === H && old.samples === samples && old.depthBuffer === depth) return old;
      old?.dispose();
      const rt = new THREE.WebGLRenderTarget(W, H, { samples, depthBuffer: depth, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace });
      rt.texture.minFilter = THREE.LinearFilter;
      rt.texture.magFilter = THREE.LinearFilter;
      rt.texture.generateMipmaps = false;
      return rt;
    };
    const samples = this.aa === "msaa" ? MSAA_SAMPLES : 0;
    // Z efektami świat (głębia, próbki MSAA) jest w `rtHdr`, a `rtWorld` to tylko wynik obróbki.
    this.rtWorld = mk(this.rtWorld, w, h, this.postOn ? 0 : samples, !this.postOn);
    if (this.postOn && (!this.rtHdr || this.rtHdr.width !== w || this.rtHdr.height !== h || this.rtHdr.samples !== samples)) {
      this.rtHdr?.depthTexture?.dispose();
      this.rtHdr?.dispose();
      this.rtHdr = new THREE.WebGLRenderTarget(w, h, { samples, type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
      this.rtHdr.texture.generateMipmaps = false;
    }
    if (this.aa === "smaa" || this.aa === "fxaa") this.rtAa = mk(this.rtAa, w, h, 0, false);
    if (!native) this.rtEasu = mk(this.rtEasu, this.full.x, this.full.y, 0, false);
  }

  dispose(): void {
    this.post.dispose();
    this.rtHdr?.depthTexture?.dispose();
    this.rtHdr?.dispose();
    this.rtWorld?.dispose();
    this.rtAa?.dispose();
    this.postAa.dispose();
    this.rtEasu?.dispose();
    this.easu.dispose();
    this.rcas.dispose();
    this.quad.dispose();
  }
}

// EASU (FSR 1.0, FsrEasuF): siatka 12 próbek wokół punktu, kierunek i siła krawędzi z luminancji w 4 kwadratach (wagi dwuliniowe),
// jądro Lanczos-2 (przybliżenie wielomianowe) obrócone wzdłuż krawędzi i rozciągnięte, wynik ograniczony do min/max 4 najbliższych.
//     b c
//   e f g h
//   i j k l
//     n o
const EASU_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uSrcSize;
varying vec2 vUv;
float lum(vec3 c) { return c.g + 0.5 * (c.r + c.b); }
vec3 T(vec2 fp, int x, int y) {
  ivec2 p = clamp(ivec2(fp) + ivec2(x, y), ivec2(0), ivec2(uSrcSize) - 1);
  return texelFetch(tSrc, p, 0).rgb;
}
void easuSet(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
  float dc = lD - lC, cb = lC - lB;
  float lenX = max(abs(dc), abs(cb));
  lenX = lenX > 0.0 ? 1.0 / lenX : 0.0;
  float dirX = lD - lB;
  dir.x += dirX * w;
  lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
  len += lenX * lenX * w;
  float ec = lE - lC, ca = lC - lA;
  float lenY = max(abs(ec), abs(ca));
  lenY = lenY > 0.0 ? 1.0 / lenY : 0.0;
  float dirY = lE - lA;
  dir.y += dirY * w;
  lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
  len += lenY * lenY * w;
}
void easuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clp);
  float wB = 0.4 * d2 - 1.0;
  float wA = lob * d2 - 1.0;
  wB *= wB; wA *= wA;
  wB = 1.5625 * wB - 0.5625;
  float w = wB * wA;
  aC += c * w; aW += w;
}
void main() {
  vec2 pp = vUv * uSrcSize - 0.5;
  vec2 fp = floor(pp);
  pp -= fp;
  vec3 b = T(fp, 0, -1), c = T(fp, 1, -1);
  vec3 e = T(fp, -1, 0), f = T(fp, 0, 0), g = T(fp, 1, 0), h = T(fp, 2, 0);
  vec3 i = T(fp, -1, 1), j = T(fp, 0, 1), k = T(fp, 1, 1), l = T(fp, 2, 1);
  vec3 n = T(fp, 0, 2), o = T(fp, 1, 2);
  float bL = lum(b), cL = lum(c), eL = lum(e), fL = lum(f), gL = lum(g), hL = lum(h);
  float iL = lum(i), jL = lum(j), kL = lum(k), lL = lum(l), nL = lum(n), oL = lum(o);
  vec2 dir = vec2(0.0);
  float len = 0.0;
  easuSet(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
  easuSet(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
  easuSet(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
  easuSet(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);
  vec2 dir2 = dir * dir;
  float dirR = dir2.x + dir2.y;
  bool zro = dirR < 1.0 / 32768.0;
  dirR = zro ? 1.0 : inversesqrt(dirR);
  dir.x = zro ? 1.0 : dir.x;
  dir *= dirR;
  len = len * 0.5;
  len *= len;
  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + (0.21 - 0.5) * len;
  float clp = 1.0 / lob;
  vec3 mn = min(min(f, g), min(j, k)), mx = max(max(f, g), max(j, k));
  vec3 aC = vec3(0.0);
  float aW = 0.0;
  easuTap(aC, aW, vec2(0.0, -1.0) - pp, dir, len2, lob, clp, b);
  easuTap(aC, aW, vec2(1.0, -1.0) - pp, dir, len2, lob, clp, c);
  easuTap(aC, aW, vec2(-1.0, 1.0) - pp, dir, len2, lob, clp, i);
  easuTap(aC, aW, vec2(0.0, 1.0) - pp, dir, len2, lob, clp, j);
  easuTap(aC, aW, vec2(0.0, 0.0) - pp, dir, len2, lob, clp, f);
  easuTap(aC, aW, vec2(-1.0, 0.0) - pp, dir, len2, lob, clp, e);
  easuTap(aC, aW, vec2(1.0, 1.0) - pp, dir, len2, lob, clp, k);
  easuTap(aC, aW, vec2(2.0, 1.0) - pp, dir, len2, lob, clp, l);
  easuTap(aC, aW, vec2(2.0, 0.0) - pp, dir, len2, lob, clp, h);
  easuTap(aC, aW, vec2(1.0, 0.0) - pp, dir, len2, lob, clp, g);
  easuTap(aC, aW, vec2(1.0, 2.0) - pp, dir, len2, lob, clp, o);
  easuTap(aC, aW, vec2(0.0, 2.0) - pp, dir, len2, lob, clp, n);
  gl_FragColor = vec4(min(mx, max(mn, aC / aW)), 1.0);
  #include <colorspace_fragment>
}`;

// RCAS (FSR 1.0, FsrRcasF): wyostrzenie krzyżem 5 próbek z wagą ujemną ograniczoną tak, żeby wynik nie wyszedł poza min/max sąsiadów.
const RCAS_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform float uSharp;
vec3 S(ivec2 p) { return texelFetch(tSrc, clamp(p, ivec2(0), textureSize(tSrc, 0) - 1), 0).rgb; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 b = S(p + ivec2(0, 1)), d = S(p + ivec2(-1, 0)), e = S(p), f = S(p + ivec2(1, 0)), h = S(p + ivec2(0, -1));
  vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-5));
  vec3 hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, vec3(-1e-5));
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * uSharp;
  gl_FragColor = vec4((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 1.0);
  #include <colorspace_fragment>
}`;
