import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { addWorldRotation, blendPose, clipLag, copyPose, createPose, createWorld, localFromWorld, mirrorMap, mirrorPose, parseClips, reachIk, sampleClip, solveFk, type Rig } from "../src/core/skeletal";
import { SEGMENTS, decodeBody } from "../src/render/zombiemodel";

const dir = new URL("../public/models/zombies/", import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const bin = (f: string): ArrayBuffer => { const b = readFileSync(new URL(f, dir)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const meta = json("bodies.json");
const rig: Rig = { bones: meta.bones, parents: meta.parents };
const clips = parseClips(json("anims.json"), bin("anims.bin"), rig);
const bodies = meta.bodies.map((b: { id: string }) => decodeBody(b as never, meta.bones, bin(`${b.id}.bin`), new THREE.Texture(), new THREE.Texture()));
const J: Float32Array = bodies[0].joints, B = (n: string) => rig.bones.indexOf(n);

describe("animacja szkieletowa zombie", () => {
  it("poza spoczynkowa odtwarza stawy, obrót i skala działają na całe ciało", () => {
    const p = createPose(rig.bones.length), w = createWorld(rig.bones.length);
    p.hips.set(J.subarray(0, 3));
    solveFk(rig, J, p, 1, 2, 3, 0, 1, w);
    for (let i = 0; i < J.length; i++) expect(w.p[i]).toBeCloseTo(J[i]! + [1, 2, 3][i % 3]!, 4);
    solveFk(rig, J, p, 0, 0, 0, Math.PI / 2, 2, w); // przód −z po obrocie o 90° patrzy w −x
    expect(w.p[B("toeL") * 3]).toBeLessThan(-0.2);
    expect(w.p[B("head") * 3 + 1]).toBeCloseTo(J[B("head") * 3 + 1]! * 2, 4);
  });

  it("poza zdjęta ze świata wraca do tej samej postaci", () => {
    const n = rig.bones.length, p = createPose(n), q = createPose(n), w = createWorld(n), u = createWorld(n);
    sampleClip(clips.get("shamble")!, 1.23, p);
    solveFk(rig, J, p, 0, 0, 0, 0.7, 1, w);
    localFromWorld(rig, w, 0.7, q);
    q.hips.set(p.hips);
    solveFk(rig, J, q, 0, 0, 0, 0.7, 1, u);
    for (let i = 0; i < w.p.length; i++) expect(u.p[i]).toBeCloseTo(w.p[i]!, 3);
    copyPose(p, q); blendPose(q, p, 0.5);
    for (let i = 0; i < p.q.length; i++) expect(q.q[i]).toBeCloseTo(p.q[i]!, 4);
  });

  it("klipy: pętle bez skoku, stopa stojąca nie ślizga się, wstawanie zaczyna się leżąc i kończy stojąc", () => {
    const n = rig.bones.length, p = createPose(n), w = createWorld(n), prev = createWorld(n);
    for (const c of clips.values()) {
      if (!c.loop) {
        sampleClip(c, 0, p); solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
        expect(w.p[B("head") * 3 + 1], c.name).toBeLessThan(0.45);
        sampleClip(c, c.duration, p); solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
        expect(w.p[B("head") * 3 + 1], c.name).toBeGreaterThan(1.2);
        continue;
      }
      let jump = 0, slide = 0, planted = 0;
      const dt = 1 / 60, N = Math.round(c.duration / dt) + 2;
      for (let f = 0; f <= N; f++) {
        const t = f * dt, z = -(c.speed * t + clipLag(c, t));
        sampleClip(c, t, p); solveFk(rig, J, p, 0, 0, z, 0, 1, w);
        if (f > 0) {
          for (const b of ["hips", "head", "footL", "footR"]) jump = Math.max(jump, Math.hypot(w.p[B(b) * 3 + 1]! - prev.p[B(b) * 3 + 1]!));
          const v = ["toeL", "toeR"].map((b) => { const k = B(b) * 3; return Math.hypot(w.p[k]! - prev.p[k]!, w.p[k + 2]! - prev.p[k + 2]!); });
          slide += Math.min(...v); planted += dt; // stopa podporowa = wolniejsza z dwóch
        }
        prev.p.set(w.p);
      }
      expect(jump, c.name).toBeLessThan(0.12);
      // Prędkość stopy stojącej wyraźnie mniejsza niż prędkość chodu (wleczona noga ślizga się naprawdę).
      if (!["drag", "crawl", "idle", "run"].includes(c.name)) expect(slide / planted, c.name).toBeLessThan(c.speed * 0.6);
    }
  });

  it("odbicie lustrzane: lewa stopa tam, gdzie była prawa; dwa odbicia wracają do pozy", () => {
    const n = rig.bones.length, p = createPose(n), w = createWorld(n), u = createWorld(n), map = mirrorMap(rig);
    sampleClip(clips.get("limp")!, 1.1, p);
    const q0 = p.q.slice();
    solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
    mirrorPose(p, map);
    solveFk(rig, J, p, 0, 0, 0, 0, 1, u);
    for (const [a, b] of [["footL", "footR"], ["handR", "handL"], ["head", "head"]] as const) {
      expect(u.p[B(a) * 3]).toBeCloseTo(-w.p[B(b) * 3]!, 1);
      for (const k of [1, 2]) expect(u.p[B(a) * 3 + k]).toBeCloseTo(w.p[B(b) * 3 + k]!, 1);
    }
    mirrorPose(p, map);
    for (let i = 0; i < q0.length; i++) expect(p.q[i]).toBeCloseTo(q0[i]!, 5);
  });

  it("ręka sięga celu w zasięgu, a poza zasięgiem prostuje się w jego stronę", () => {
    const n = rig.bones.length, p = createPose(n), w = createWorld(n);
    p.hips.set(J.subarray(0, 3));
    solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
    const [u, m, h] = [B("uarmL"), B("farmL"), B("handL")], s = [w.p[u * 3]!, w.p[u * 3 + 1]!, w.p[u * 3 + 2]!];
    const t: [number, number, number] = [s[0]!, s[1]!, s[2]! - 0.35];
    reachIk(rig, J, 1, w, u, m, h, t, [-0.6, -0.8, 0], 1);
    for (let k = 0; k < 3; k++) expect(w.p[h * 3 + k]).toBeCloseTo(t[k]!, 2);
    expect(w.p[m * 3 + 1]).toBeLessThan(s[1]!);
    reachIk(rig, J, 1, w, u, m, h, [s[0]!, s[1]!, s[2]! - 5], [0, -1, 0], 1);
    expect(s[2]! - w.p[h * 3 + 2]!).toBeGreaterThan(0.4);
  });

  it("obrót kości pociąga tylko jej potomków", () => {
    const n = rig.bones.length, p = createPose(n), w = createWorld(n);
    solveFk(rig, J, p, 0, 0, 0, 0, 1, w);
    const before = w.p.slice();
    addWorldRotation(rig, J, 1, w, B("uarmL"), 0.5, 0, 0);
    expect(w.p[B("handL") * 3 + 2]).not.toBeCloseTo(before[B("handL") * 3 + 2]!, 2);
    for (const b of ["handR", "head", "footL", "uarmL"]) expect(w.p[B(b) * 3 + 1]).toBeCloseTo(before[B(b) * 3 + 1]!, 6);
  });
});

describe("modele zombie (pliki)", () => {
  it("wagi sumują się do 1, segmenty pokrywają każdy poziom szczegółu, pudełka trafień leżą w ciele", () => {
    expect(bodies.length).toBe(5);
    for (const b of bodies) {
      const w = b.attrs.skinWeight.array, n = w.length / 4;
      for (let i = 0; i < n; i += 7) expect(Math.abs(w[i * 4] + w[i * 4 + 1] + w[i * 4 + 2] + w[i * 4 + 3] - 255)).toBeLessThanOrEqual(3);
      for (const L of b.lods) {
        expect(L.segments.length).toBe(SEGMENTS.length);
        expect(L.segments.reduce((s: number, q: [number, number]) => s + q[1], 0)).toBe(L.count);
        for (const [s, c] of L.segments) { expect(c).toBeGreaterThan(0); for (let i = 0; i < c; i += 31) expect(b.index[L.start + s + i]).toBeLessThan(n); }
      }
      expect(b.lods[2].count).toBeLessThan(b.lods[0].count / 3);
      for (const [k, q] of Object.entries(b.boxes as Record<string, { bone: number; size: number[] }>)) { expect(q.bone, k).toBeGreaterThanOrEqual(0); for (const s of q.size) expect(s, k).toBeGreaterThan(0.04); }
    }
  });
});
