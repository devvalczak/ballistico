import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/**
 * Obróbka obrazu świata przed powiększeniem FSR (`upscale.ts`). Świat rysuje się do bufora HDR (liniowy, pół precyzji) z głębią, potem:
 *  1. połowa rozdzielczości: zasłonięcie otoczenia z głębi (AO, 8 próbek na spirali w promieniu 45 cm) i poświata świateł w powietrzu
 *     (całka rozproszenia światła punktowego o zaniku 1/r² wzdłuż promienia widzenia ma postać zamkniętą z arctg);
 *  2. rozmycie 4×4 zależne od głębi (usuwa ziarno próbkowania); w tym samym przejściu dodawany jest bloom (połowa rozdzielczości);
 *  3. bloom: jasne miejsca w połowie rozdzielczości, mniejsze poziomy to mipmapy, a przejście 2 sumuje 5 poziomów (dawny łańcuch 9 przejść
 *     po osobnych buforach kosztował na GPU Apple ok. 4 ms przy 1197×690: drogie jest samo przełączanie buforów);
 *  4. złożenie: AO, poświata, bloom, ekspozycja, krzywa filmowa (ACES, dopasowanie Narkowicza), barwa cieni i świateł, winieta, ziarno.
 * Wynik to obraz sRGB o rozdzielczości świata, bo FSR oczekuje obrazu po mapowaniu tonów. Wygląd ustawia `look` (poligon / lochy).
 */
export interface Look {
  exposure: number; bloom: number; ao: number; aoRadius: number;
  /** Ośrodek: siła poświaty świateł w powietrzu (kurz, dym). */
  haze: number;
  shadowTint: [number, number, number]; lightTint: [number, number, number];
  saturation: number; contrast: number; vignette: number; grain: number;
}
export const OUTDOOR_LOOK: Look = { exposure: 0.92, bloom: 0.05, ao: 0.85, aoRadius: 0.55, haze: 0, shadowTint: [0.97, 1.0, 1.05], lightTint: [1.02, 1.0, 0.97], saturation: 1.08, contrast: 1.04, vignette: 0.16, grain: 0.008 };
export const DUNGEON_LOOK: Look = { exposure: 1.0, bloom: 0.07, ao: 1.15, aoRadius: 0.5, haze: 0.0035, shadowTint: [0.86, 1.0, 1.16], lightTint: [1.0, 1.0, 0.97], saturation: 0.78, contrast: 0.98, vignette: 0.3, grain: 0.02 };
/** Zmierzch pod gołym niebem: chłodne cienie, mniej koloru niż w dzień. */
export const DUSK_LOOK: Look = { exposure: 1.05, bloom: 0.07, ao: 0.95, aoRadius: 0.55, haze: 0.002, shadowTint: [0.88, 0.98, 1.16], lightTint: [1.03, 1.0, 0.95], saturation: 0.86, contrast: 1.0, vignette: 0.24, grain: 0.015 };
export const LOOKS = { dungeon: DUNGEON_LOOK, dusk: DUSK_LOOK } as const;

const MAX_LIGHTS = 6;
const BLOOM_LEVELS = 5;

export class PostFx {
  look: Look = OUTDOOR_LOOK;
  /** Światła punktowe do poświaty (pula lochów; natężenie 0 = pominięte). */
  lights: readonly THREE.PointLight[] = [];
  private quad = new FullScreenQuad();
  private aoRt = halfRt(); private aoBlur = halfRt();
  private bloomRt = mipRt();
  private size = new THREE.Vector2();
  private t = 0;
  private aoMat = pass(AO_FRAG, {
    tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uSize: { value: new THREE.Vector2() },
    uRadius: { value: 0.5 }, uAo: { value: 1 }, uHaze: { value: 0 }, uLightPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) }, uLightCol: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  });
  private blurMat = pass(BLUR_FRAG, { tSrc: { value: null }, tDepth: { value: null }, tBloom: { value: null }, uBloom: { value: 0 }, uNF: { value: new THREE.Vector2() } });
  private downMat = pass(DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  private outMat = pass(COMPOSITE_FRAG, {
    tSrc: { value: null }, tAo: { value: null }, uExposure: { value: 1 }, uShadow: { value: new THREE.Vector3() }, uLight: { value: new THREE.Vector3() },
    uGrade: { value: new THREE.Vector4() }, uTime: { value: 0 },
  });

  private setSize(w: number, h: number): void {
    if (this.size.x === w && this.size.y === h) return;
    this.size.set(w, h);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    this.aoRt.setSize(hw, hh); this.aoBlur.setSize(hw, hh);
    this.bloomRt.setSize(hw, hh);
  }

  private draw(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    r.setRenderTarget(to);
    this.quad.render(r);
  }

  /** `src`: świat HDR z teksturą głębi; `out`: bufor sRGB albo ekran (null). */
  render(r: THREE.WebGLRenderer, src: THREE.WebGLRenderTarget, camera: THREE.PerspectiveCamera, out: THREE.WebGLRenderTarget | null): void {
    this.setSize(src.width, src.height);
    this.t = (this.t + 1) % 997;
    const L = this.look, clear = r.autoClear;
    r.autoClear = false;
    const u = this.aoMat.uniforms;
    u.tDepth!.value = src.depthTexture;
    (u.uProj!.value as THREE.Matrix4).copy(camera.projectionMatrix);
    (u.uSize!.value as THREE.Vector2).copy(this.size);
    u.uRadius!.value = L.aoRadius; u.uAo!.value = L.ao; u.uHaze!.value = L.haze;
    const pos = u.uLightPos!.value as THREE.Vector4[], col = u.uLightCol!.value as THREE.Vector3[];
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = this.lights[i];
      if (!l || l.intensity <= 0 || L.haze <= 0) { pos[i]!.set(0, 0, 0, 0); continue; }
      V.copy(l.position).applyMatrix4(camera.matrixWorldInverse);
      pos[i]!.set(V.x, V.y, V.z, l.distance);
      col[i]!.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
    }
    this.draw(r, this.aoMat, this.aoRt);
    const d = this.downMat.uniforms;
    d.tSrc!.value = src.texture; (d.uTexel!.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
    this.draw(r, this.downMat, this.bloomRt);
    const b = this.blurMat.uniforms;
    b.tSrc!.value = this.aoRt.texture; b.tDepth!.value = src.depthTexture; b.tBloom!.value = this.bloomRt.texture; b.uBloom!.value = L.bloom; (b.uNF!.value as THREE.Vector2).set(camera.near, camera.far);
    this.draw(r, this.blurMat, this.aoBlur);
    const c = this.outMat.uniforms;
    c.tSrc!.value = src.texture; c.tAo!.value = this.aoBlur.texture;
    c.uExposure!.value = L.exposure; c.uTime!.value = this.t;
    (c.uShadow!.value as THREE.Vector3).fromArray(L.shadowTint); (c.uLight!.value as THREE.Vector3).fromArray(L.lightTint);
    (c.uGrade!.value as THREE.Vector4).set(L.saturation, L.contrast, L.vignette, L.grain);
    this.draw(r, this.outMat, out);
    r.autoClear = clear;
  }

  dispose(): void {
    for (const t of [this.aoRt, this.aoBlur, this.bloomRt]) t.dispose();
    for (const m of [this.aoMat, this.blurMat, this.downMat, this.outMat]) m.dispose();
    this.quad.dispose();
  }
}

const V = new THREE.Vector3();
function halfRt(): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });
  rt.texture.generateMipmaps = false;
  return rt;
}
/** Bufor bloomu z mipmapami (three liczy je po narysowaniu do bufora). */
function mipRt(): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true });
  return rt;
}
function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  });
}

// AO (Alchemy / SAO): normalna z głębi (bliższy z sąsiadów, żeby krawędzie nie dawały fałszywych normalnych), próbki na spirali
// obracanej szumem gradientowym (Jimenez), wkład max(0, v·n − próg)/(v² + ε). Poświata: ∫ dt/(c² + (t+b)²) = (atan((D+b)/c) − atan(b/c))/c.
const AO_FRAG = /* glsl */ `
#define LIGHTS ${MAX_LIGHTS}
uniform sampler2D tDepth; uniform mat4 uProj; uniform vec2 uSize; uniform float uRadius, uAo, uHaze;
uniform vec4 uLightPos[LIGHTS]; uniform vec3 uLightCol[LIGHTS];
varying vec2 vUv;
vec3 at(ivec2 p) {
  p = clamp(p, ivec2(0), ivec2(uSize) - 1);
  float d = texelFetch(tDepth, p, 0).r;
  // Odwrócenie rzutu perspektywicznego wprost (13 próbek na piksel): z = −P₃₂/(z_ndc + P₂₂), x = −z·(x_ndc + P₂₀)/P₀₀.
  float z = -uProj[3][2] / (d * 2.0 - 1.0 + uProj[2][2]);
  vec2 n = (vec2(p) + 0.5) / uSize * 2.0 - 1.0;
  return vec3(-z * (n + vec2(uProj[2][0], uProj[2][1])) / vec2(uProj[0][0], uProj[1][1]), z);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) * 2;
  vec3 p = at(c);
  vec3 l = p - at(c - ivec2(1, 0)), r = at(c + ivec2(1, 0)) - p, b = p - at(c - ivec2(0, 1)), t = at(c + ivec2(0, 1)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float ao = 1.0, z = -p.z;
  // Blisko oka (broń, ręce) promień maleje: przedmiot ma centymetry, a stały promień dawał kratkę z 8 rzadkich próbek.
  float q = clamp(z / 2.2, 0.15, 1.0), R = uRadius * q * q, k2 = q * q * q * q;
  if (z < 40.0) {
    float phi = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float px = clamp(R * uProj[1][1] * 0.5 * uSize.y / z, 4.0, 160.0), sum = 0.0;
    for (int i = 0; i < 8; i++) {
      float k = (float(i) + 0.5) / 8.0, a = phi + k * 6.2831853 * 3.0;
      vec3 v = at(c + ivec2(vec2(cos(a), sin(a)) * px * k)) - p;
      float vv = dot(v, v);
      sum += max(0.0, dot(v, n) - 0.01 * q * q - 0.002 * z) / (vv + 0.012 * k2) * smoothstep(R * R * 1.6, 0.0, vv);
    }
    ao = clamp(1.0 - uAo * sum * 0.25 * R, 0.0, 1.0);
    ao = mix(ao, 1.0, smoothstep(28.0, 40.0, z));
  }
  vec3 haze = vec3(0.0);
  if (uHaze > 0.0) {
    float D = length(p); vec3 dir = p / D;
    for (int i = 0; i < LIGHTS; i++) {
      vec4 L = uLightPos[i];
      if (L.w <= 0.0) continue;
      float s = dot(L.xyz, dir), cc = sqrt(max(dot(L.xyz, L.xyz) - s * s, 0.0025));
      // Światło za murem (dalej niż widziana powierzchnia) nie świeci w powietrzu przed murem.
      float vis = smoothstep(-0.6, 0.1, D - s) * smoothstep(L.w * 1.6, L.w * 0.5, cc);
      haze += uLightCol[i] * vis * (atan((D - s) / cc) - atan(-s / cc)) / cc * exp(-0.06 * max(s, 0.0));
    }
    haze *= uHaze;
  }
  gl_FragColor = vec4(min(haze, vec3(4.0)), ao);
}`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc, tDepth, tBloom; uniform vec2 uNF; uniform float uBloom; varying vec2 vUv;
// Suma poziomów mipmap; każdy rozmyty namiotem 3×3 (8 próbek dwuliniowych), żeby duże teksele nie były widoczne.
vec3 bloom() {
  vec3 s = vec3(0.0); vec2 px = 1.0 / vec2(textureSize(tBloom, 0));
  for (int i = 0; i < ${BLOOM_LEVELS}; i++) {
    float l = float(i); vec2 o = px * exp2(l);
    s += 0.0833 * (textureLod(tBloom, vUv + vec2(-o.x, 0.0), l).rgb + textureLod(tBloom, vUv + vec2(o.x, 0.0), l).rgb + textureLod(tBloom, vUv + vec2(0.0, -o.y), l).rgb + textureLod(tBloom, vUv + vec2(0.0, o.y), l).rgb)
       + 0.1667 * (textureLod(tBloom, vUv + o * 0.5, l).rgb + textureLod(tBloom, vUv - o * 0.5, l).rgb + textureLod(tBloom, vUv + vec2(o.x, -o.y) * 0.5, l).rgb + textureLod(tBloom, vUv + vec2(-o.x, o.y) * 0.5, l).rgb);
  }
  return s;
}
float lin(ivec2 p) { float d = texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).r; return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), hi = textureSize(tSrc, 0) - 1;
  float z = lin(c * 2), w = 0.0; vec4 s = vec4(0.0);
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    ivec2 q = clamp(c + ivec2(x, y), ivec2(0), hi);
    float k = max(0.001, 1.0 - abs(lin(q * 2) - z) * 12.0 / z);
    s += texelFetch(tSrc, q, 0) * k; w += k;
  }
  s /= w;
  gl_FragColor = vec4(s.rgb + bloom() * uBloom, s.a);
}`;

// Jasne miejsca: 5 próbek dwuliniowych, waga 1/(1 + jasność) (pojedyncze iskry nie migoczą) i miękki próg.
const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
vec3 S(vec2 o) {
  vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb;
  c = c.r + c.g + c.b < 1e5 ? min(c, vec3(40.0)) : vec3(0.0); // NaN i nieskończoność z jednego piksela nie rozlewają się
  float m = max(c.r, max(c.g, c.b));
  return c * smoothstep(0.35, 1.4, m) / (1.0 + m * 0.12);
}
void main() { gl_FragColor = vec4(S(vec2(0.0)) * 0.36 + 0.16 * (S(vec2(-1.2, -1.2)) + S(vec2(1.2, -1.2)) + S(vec2(-1.2, 1.2)) + S(vec2(1.2, 1.2))), 1.0); }`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tSrc, tAo; uniform float uExposure, uTime; uniform vec3 uShadow, uLight; uniform vec4 uGrade; varying vec2 vUv;
vec3 film(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec3 c = texelFetch(tSrc, ivec2(gl_FragCoord.xy), 0).rgb;
  vec4 a = texture2D(tAo, vUv);
  // Świecące miejsca (płomień, niebo) nie ciemnieją od AO.
  c *= mix(a.a, 1.0, smoothstep(0.7, 2.0, max(c.r, max(c.g, c.b))));
  c += a.rgb; // poświata świateł i bloom
  c = film(c * uExposure * 0.8);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uGrade.x) * mix(uShadow, uLight, smoothstep(0.0, 0.45, l));
  c = max(vec3(0.0), mix(vec3(0.18), c, uGrade.y));
  vec2 v = vUv - 0.5;
  c *= 1.0 - uGrade.z * smoothstep(0.12, 0.62, dot(v, v) * 1.6);
  vec3 q = fract(vec3(gl_FragCoord.xyx + uTime * 17.0) * 0.1031); q += dot(q, q.yzx + 33.33); float g = fract((q.x + q.y) * q.z) - 0.5;
  c += g * uGrade.w * (0.25 + sqrt(l));
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
  #include <colorspace_fragment>
}`;
