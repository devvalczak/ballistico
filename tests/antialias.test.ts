import { describe, expect, it } from "vitest";
import { fxaaFrag, smaaBlendFrag, smaaEdgesFrag } from "../src/render/antialias";

describe("wygładzanie krawędzi: poprawki shaderów three.js", () => {
  it("krawędzie z wartości odczuwanych (pierwiastek), mieszanie liniowe", () => {
    expect(smaaEdgesFrag().match(/sqrt\( texture2D\( colorTex, /g)?.length).toBe(7);
    expect(smaaBlendFrag()).not.toContain("pow(");
    expect(smaaBlendFrag()).toContain("vec4 mixed = mix(C, Cop, s);");
    expect(fxaaFrag()).toContain("return sqrt( dot( Sample( tex2D, uv ).rgb");
  });
});
