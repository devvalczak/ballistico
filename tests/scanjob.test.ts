import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FragmentSystem } from "../src/render/fragments";
import { fragmentFromField } from "../src/world/detach";
import { materialMap } from "../src/core";
import { DensityField, ISO_D } from "../src/world/field";
import { runScan, snapshotField, type ScanRequest } from "../src/world/scanjob";
import { scanSections } from "../src/world/structure";

const mats = materialMap();

/** Ciało w kształcie litery L (drewno ze słojami na betonowej stopie), z uszkodzeniem i nagrzanym fragmentem. */
function body(): DensityField {
  const f = new DensityField(40, 30, 12, 0.025);
  f.fillBox(2, 2, 2, 37, 6, 9, "concrete");
  f.fillBox(4, 6, 3, 9, 27, 8, "wood", 1);
  for (let n = 0; n < f.dens.length; n += 7) if (f.dens[n]! > ISO_D) f.raiseDamage(n, 0.4);
  f.heat = new Map([[f.idx(6, 20, 5), 420], [f.idx(6, 21, 5), 380]]);
  return f;
}

describe("analiza udaru w workerze (world/scanjob.ts)", () => {
  it("migawka pola po przesłaniu (klon strukturalny) daje te same przekroje co pole oryginalne", () => {
    const f = body();
    const bounds = { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 };
    const opts = {
      anchors: { points: [{ x: 0.15, y: 0.05, z: 0.15 }, { x: 0.8, y: 0.05, z: 0.15 }], radius: 0.06 },
      impact: { dir: { x: 0.3, y: -0.95, z: 0 }, speed: 7, targetYoungPa: 30e9, partnerMass: Infinity },
    };
    const direct = scanSections(f, bounds, mats, 0.05, 8, 0, opts);
    const req: ScanRequest = structuredClone({ key: 1, field: snapshotField(f), bounds, minRatio: 0.05, minPoints: 8, impulse: 0, opts });
    const viaWorker = runScan(req, mats);
    expect(direct.length).toBeGreaterThan(0);
    expect(JSON.stringify(viaWorker)).toBe(JSON.stringify(direct));
  });

  it("słup betonowy L6 z 2 m na płot: z analizą w „workerze” (klon strukturalny, odpowiedź asynchroniczna) ta sama analiza pierwszego udaru co w wątku", async () => {
    const { levelById, sceneParams } = await import("../src/world/levels");
    const L = levelById("l6")!;
    const parts = async (remote: boolean): Promise<string> => {
      const b = L.build("fence", sceneParams(L, "fence"));
      const f = b.field;
      const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => f, () => {});
      sys.materials = mats;
      sys.stepBudgetMs = 1e6; // jak w grze: udar po pętli kroków, analiza z kolejki
      if (remote) sys.scanRemote = (req) => new Promise((res) => setTimeout(() => res(structuredClone(runScan(structuredClone(req), mats))), 0));
      const sp = b.spawn![0]!;
      const frag = fragmentFromField(sp.mini, mats);
      frag.origin = { ...sp.origin };
      sys.add(frag, new THREE.Vector3());
      const list = () => (sys as unknown as { bodies: Array<{ frag: { mass: number }; w: THREE.Vector3 }> }).bodies;
      list()[0]!.w.set(0, 0, 0);
      while ((sys as unknown as { clock: number }).clock < 2.5) {
        sys.update(1 / 60);
        await new Promise((r) => setTimeout(r, 0)); // odpowiedź workera przychodzi między klatkami
      }
      // Pierwszy udar (słup o płot): wynik analizy przekrojów i skutki. Dalszy przebieg (wtórne uderzenia kawałków) zależy od chwili, w której wynik
      // dochodzi (worker: klatkę później), więc końcowa sterta może się różnić; analiza ma być ta sama.
      const first = sys.impactLog[0]!;
      return `${first.bodyId}:${first.closing.toFixed(3)}:` + first.sections.map((x) => `${x.effect}/${x.mode}/${x.mass.toFixed(2)}/${x.ratio.toFixed(4)}`).join(",");
    };
    const local = await parts(false);
    expect(local).toContain("cut"); // pęka
    expect(await parts(true)).toBe(local);
  });
});
