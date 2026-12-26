import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { airOverpressurePa, getWarhead, materialMap } from "../src/core";
import { setExtremeSink } from "../src/core/extremes";
import { FragmentSystem } from "../src/render/fragments";
import { AirPanelJob, yieldLinePieces } from "../src/world/airload";
import { BlastJob, airRoute, blastTransmission } from "../src/world/blast";
import { detachFloating, detachPoints } from "../src/world/detach";
import { ISO, ISO_D } from "../src/world/field";
import { buildRangeLab } from "../src/world/scene";

// Seria PG-7 w ścianę EU i w jej gruz (logs/ 2026-12-22, noc): po wprowadzeniu korekty wnikania na pseudo-prędkościach ciało zakleszczone między
// stykami o przeciwnych normalnych zbierało pseudo-impulsy bez końca, przeskakiwało w głąb terenu i rozpędzało się do 80–100 m/s (w grze do 2,7e7 m/s)
// kilka sekund po wybuchu, bez żadnego udaru. Pojedynczy strzał tego nie wywoływał; potrzebna jest sterta drobnych kawałków pustaków.
const mats = materialMap();
afterEach(() => setExtremeSink(null));

describe("seria PG-7 w gruz ściany EU", () => {
  it("trzy strzały co 8 s: żadne ciało nie przekracza progów prędkości poza chwilą wybuchu", () => {
    const wh = getWarhead("pg7");
    const f = buildRangeLab();
    const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
    sys.materials = mats;
    const E = wh.blastEnergyJ, Eair = E * (wh.airBlastFraction ?? 1);
    const extremes: string[] = [];
    setExtremeSink((e) => { if (e.name.startsWith("ciało:")) extremes.push(`${e.name} = ${e.value}`); });
    const shot = (c: { x: number; y: number; z: number }) => {
      const at = new THREE.Vector3(c.x, c.y, c.z);
      const shield = (a: THREE.Vector3, b: THREE.Vector3) => blastTransmission(f, mats, a, b, E);
      sys.blast(at, E, mats, shield);
      const bj = new BlastJob(f, mats, c.x, c.y, c.z, E, undefined, undefined, wh.sourceRadiusM ?? 0);
      while (!bj.done) bj.step(1e5);
      const br = bj.result();
      const crumbs = br.bounds ? detachFloating(f, br.bounds, mats) : [];
      const job = new AirPanelJob(f, mats, c, Eair, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, Eair), c, to, (len) => airOverpressurePa(Eair, len)));
      while (!job.done) job.step(1e5);
      for (const r of crumbs) if (r.kind === "fragment") sys.addFromBlast(r.fragment, at, E, shield);
      for (const h of job.hits) {
        const alive = h.nodes()!.filter((q) => f.dens[q]! >= ISO_D);
        for (const p of h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis, mats) : [alive]) {
          const res = detachPoints(f, Int32Array.from(p), mats);
          if (res.kind === "fragment") sys.addFromBlast(res.fragment, at, E, shield);
        }
      }
    };
    for (const c of [{ x: 14.1, y: 1.4, z: 3.45 }, { x: 14.1, y: 0.6, z: 3.6 }, { x: 14.3, y: 0.4, z: 3.9 }]) {
      shot(c);
      for (let i = 0; i < 8 * 60; i++) sys.update(1 / 60);
    }
    expect(extremes).toEqual([]);
  }, 600_000);
});
