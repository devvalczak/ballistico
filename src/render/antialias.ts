import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { SMAABlendShader, SMAAEdgesShader } from "three/examples/jsm/shaders/SMAAShader.js";

/** Podmiana w shaderze z three.js; wyjątek, gdy nowa wersja biblioteki zmieni tekst (test `antialias`). */
function patch(src: string, from: RegExp, to: string, count: number): string {
  let n = 0;
  const out = src.replace(from, (...m) => { n++; return to.replace("$1", String(m[1])); });
  if (n !== count) throw new Error(`antialias: w shaderze three.js jest ${n} miejsc do zmiany zamiast ${count}`);
  return out;
}

// Bufory świata są sRGB, więc odczyt daje wartości liniowe. Krawędzi szukamy po pierwiastku (≈ gamma 2), jak widzi je oko: z progiem na
// wartościach liniowych ciemne lochy nie miałyby krawędzi. Kolory mieszamy liniowo, dlatego z SMAA znika przeliczanie gammy.
export const smaaEdgesFrag = (): string => patch(SMAAEdgesShader.fragmentShader, /texture2D\( colorTex, ([^)]+?) \)\.rgb/g, "sqrt( texture2D( colorTex, $1 ).rgb )", 7);
export const smaaBlendFrag = (): string => patch(SMAABlendShader.fragmentShader, /(\w+)\.xyz = pow\(.+?\)\);/g, "", 3);
export const fxaaFrag = (): string =>
  patch(patch(FXAAShader.fragmentShader, /return (dot\( Sample\( tex2D, uv \)\.rgb, vec3\( 0\.3, 0\.59, 0\.11 \) \));/g, "return sqrt( $1 );", 1), /(_SubpixelBlending) = 1\.0/g, "$1 = 0.75", 1);

interface SmaaInner { _materialEdges: THREE.ShaderMaterial; _materialBlend: THREE.ShaderMaterial; _edgesRT: THREE.WebGLRenderTarget; _weightsRT: THREE.WebGLRenderTarget }

/**
 * Wygładzanie krawędzi gotowego obrazu (po krzywej filmowej, przed powiększeniem FSR, w rozdzielczości świata): SMAA 1x (Jimenez i in.) albo
 * FXAA (Lottes), oba w portach z three.js. MSAA to próbki bufora świata (`FsrUpscaler`), nie przejście tutaj.
 */
export class PostAntialias {
  private smaa: SMAAPass | null = null;
  private fxaa: { quad: FullScreenQuad; mat: THREE.ShaderMaterial } | null = null;
  private size = new THREE.Vector2();
  private clear = new THREE.Color();

  render(r: THREE.WebGLRenderer, mode: "smaa" | "fxaa", src: THREE.WebGLRenderTarget, out: THREE.WebGLRenderTarget): void {
    if (mode === "fxaa") {
      if (!this.fxaa) {
        const mat = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(FXAAShader.uniforms), vertexShader: FXAAShader.vertexShader, fragmentShader: fxaaFrag(), depthTest: false, depthWrite: false, toneMapped: false });
        this.fxaa = { quad: new FullScreenQuad(mat), mat };
      }
      this.fxaa.mat.uniforms.tDiffuse!.value = src.texture;
      (this.fxaa.mat.uniforms.resolution!.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
      r.setRenderTarget(out);
      this.fxaa.quad.render(r);
      return;
    }
    if (!this.smaa) {
      this.smaa = new SMAAPass();
      this.smaa.renderToScreen = false;
      this.smaa.clear = false; // bufory czyści `autoClear`
      const q = this.smaa as unknown as SmaaInner;
      q._materialEdges.fragmentShader = smaaEdgesFrag();
      q._materialBlend.fragmentShader = smaaBlendFrag();
      q._edgesRT.texture.type = q._weightsRT.texture.type = THREE.UnsignedByteType; // krawędzie 0/1 i wagi 0–1: 8 bitów wystarcza, a jest o połowę lżejsze
      this.size.set(0, 0);
    }
    if (this.size.x !== src.width || this.size.y !== src.height) { this.size.set(src.width, src.height); this.smaa.setSize(src.width, src.height); }
    // Piksele bez krawędzi są w pierwszym przejściu pomijane, więc tło bufora musi być zerem.
    const a = r.getClearAlpha();
    r.getClearColor(this.clear);
    r.setClearColor(0x000000, 0);
    this.smaa.render(r, out, src, 0, false);
    r.setClearColor(this.clear, a);
  }

  dispose(): void { this.smaa?.dispose(); this.fxaa?.quad.dispose(); this.fxaa?.mat.dispose(); this.smaa = this.fxaa = null; }
}
