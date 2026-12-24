import * as THREE from "three";

/**
 * Niebo sceny otwartej: gradient od horyzontu (kolor mgły, więc teren znika płynnie) do zenitu, tarcza słońca z poświatą i chmury
 * (szum fraktalny na płaszczyźnie). Kula wokół kamery rysowana na końcu, na dalekiej płaszczyźnie: koszt tylko tam, gdzie widać niebo.
 */
export function createSky(sunDir: THREE.Vector3, horizon: THREE.Color): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: { uSun: { value: sunDir.clone().normalize() }, uHorizon: { value: horizon } },
    vertexShader: "varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }",
    fragmentShader: /* glsl */ `
varying vec3 vD; uniform vec3 uSun, uHorizon;
float h(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * n(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vD);
  float up = max(d.y, 0.0), s = max(dot(d, uSun), 0.0);
  vec3 c = mix(uHorizon, vec3(0.075, 0.20, 0.50), 1.0 - exp(-up * 3.2));
  c += vec3(1.0, 0.72, 0.42) * (0.10 * pow(s, 6.0) + 0.35 * pow(s, 90.0));
  vec2 q = d.xz / (up + 0.12) * 1.3;
  float dens = fbm(q), lit = clamp(0.5 + (dens - fbm(q + uSun.xz * 0.25)) * 3.0, 0.0, 1.0);
  float cov = smoothstep(0.50, 0.78, dens) * smoothstep(0.02, 0.22, d.y);
  c = mix(c, mix(vec3(0.42, 0.48, 0.58), vec3(1.12, 1.07, 1.0), lit), cov * 0.85);
  c += vec3(14.0, 12.0, 9.0) * smoothstep(0.99965, 0.9998, s) * (1.0 - cov);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = "niebo";
  mesh.matrixAutoUpdate = false;
  return mesh;
}
