import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { airOverpressurePa, getWarhead, materialMap } from "../src/core";
import { setExtremeSink } from "../src/core/extremes";
import { FragmentSystem } from "../src/render/fragments";
import { AirPanelJob, yieldLinePieces } from "../src/world/airload";
import { BlastJob, airRoute, blastTransmission } from "../src/world/blast";
import { detachFloating, detachPoints } from "../src/world/detach";
import { ISO } from "../src/world/field";
import { buildRangeLab } from "../src/world/scene";

// Pełny łańcuch jak w grze (bez grafiki): PG-7 przy domku na poligonie → krater → panele pod falą w częściach (linie załomów) → ciała z pędem
// od fali → 3 s fizyki. Wcześniej żaden test nie łączył świeżo wyciętych, stykających się kawałków z solverem: regresja W5 (warm start 1,0
// bez limitu, sprzężenie jednostronne z poruszającą się podporą) rozpędzała ciała do 80–100 m/s i 800 rad/s tylko w grze (logs/, 2026-12-22).
const mats = materialMap();
afterEach(() => setExtremeSink(null));

describe("PG-7 w domek: łańcuch następstw bez sztucznej energii", () => {
  it("ciała z krateru i z paneli nie przyspieszają w kontaktach ponad prędkość nadaną przez falę; brak ekstremów prędkości ciał", () => {
    const extremes: string[] = [];
    setExtremeSink((e) => { if (e.name.startsWith("ciało:")) extremes.push(`${e.name} = ${e.value}`); });
    const wh = getWarhead("pg7");
    const f = buildRangeLab();
    const c = { x: 29.62, y: 1.36, z: 1.59 };
    const E = wh.blastEnergyJ, Eair = E * (wh.airBlastFraction ?? 1);
    const bj = new BlastJob(f, mats, c.x, c.y, c.z, E, undefined, undefined, wh.sourceRadiusM ?? 0);
    while (!bj.done) bj.step(1000);
    const br = bj.result();
    const crumbs = br.bounds ? detachFloating(f, br.bounds, mats) : [];
    const job = new AirPanelJob(f, mats, c, Eair, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, Eair), c, to, (len) => airOverpressurePa(Eair, len)));
    while (!job.done) job.step(1000);
    expect(job.hits.length).toBeGreaterThan(0);
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const at = new THREE.Vector3(c.x, c.y, c.z);
    const shield = (a: THREE.Vector3, b: THREE.Vector3) => blastTransmission(f, mats, a, b, E);
    for (const r of crumbs) if (r.kind === "fragment") sys.addFromBlast(r.fragment, at, E, shield);
    for (const h of job.hits) {
      const alive = h.nodes()!.filter((q) => f.density[q]! >= ISO);
      for (const p of h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis) : [alive]) {
        const res = detachPoints(f, Int32Array.from(p), mats);
        if (res.kind === "fragment") sys.addFromBlast(res.fragment, at, E, shield);
      }
    }
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; radius: number }> }).bodies;
    expect(bodies.length).toBeGreaterThan(4);
    const v0 = Math.max(...bodies.map((b) => b.v.length()));
    let vMax = 0, rimMax = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      sys.update(1 / 60);
      for (const b of bodies) { vMax = Math.max(vMax, b.v.length()); rimMax = Math.max(rimMax, b.w.length() * b.radius); }
    }
    // Spadek z wysokości domku (≤ 3 m) dodaje najwyżej √(2·g·3) ≈ 7,7 m/s; kontakty nie mogą dodać energii.
    expect(vMax).toBeLessThan(v0 + 8);
    expect(rimMax).toBeLessThan(v0 + 8);
    expect(extremes).toEqual([]);
  });
});
