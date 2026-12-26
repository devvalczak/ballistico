import { expect, it } from "vitest";
import { airOverpressurePa, getWarhead, materialMap } from "../src/core";
import type { PhysicsClient } from "../src/render/physclient";
import { RemotePanels } from "../src/render/physclient";
import { PhysicsHost } from "../src/render/physhost";
import type { PanelMsg, PhysCmd } from "../src/render/physproto";
import { AirPanelJob } from "../src/world/airload";
import { airRoute, blastTransmission } from "../src/world/blast";
import { snapshotField } from "../src/world/scanjob";
import { buildStreet } from "../src/world/street";

// Panele pod falą liczone w workerze fizyki na lustrze pola mają dać te same panele, części i ugięcia co liczone wprost.
it("dwa wybuchy na ulicy: panele z workera takie same jak liczone wprost, także gdy analizy idą na zmianę", () => {
  const mats = materialMap(), f = buildStreet(), wh = getWarhead("pg7"), E = wh.blastEnergyJ * (wh.airBlastFraction ?? 1);
  const at = [{ x: 16.87, y: 1.97, z: 4.31 }, { x: 14.5, y: 1.2, z: 4.6 }], openings = [{ center: { x: 16, y: 1.5, z: 4 }, areaM2: 1, pressurePa: 30e3, distance: 1.5 }];
  const host = new PhysicsHost(mats), send = (c: PhysCmd): void => { host.handle(structuredClone(c)); };
  send({ t: "init", field: snapshotField(f), stepHz: 120, substeps: 1, stepBudgetMs: Infinity });
  const client = { send } as unknown as PhysicsClient, runs = at.map((c, i) => { send({ t: "panels", bid: i + 1, c: [c.x, c.y, c.z], energyJ: E }); return new RemotePanels(i + 1, client); });
  const pump = (): void => { while (host.panelsPending) { const m = host.panelSlice(4); if (m) runs[m.bid - 1]!.take(structuredClone(m) as PanelMsg); } };
  pump();
  expect(runs.every((r) => !r.done && r.hits.length > 0)).toBe(true); // bliskie panele są, zanim znane są zbite szyby
  for (const r of runs) r.setOpenings(openings);
  pump();
  at.forEach((c, i) => {
    const job = new AirPanelJob(f, mats, c, E, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, E), c, to, (len) => airOverpressurePa(E, len)), { openings });
    while (!job.done) job.step(1e5);
    const r = runs[i]!, strip = (h: (typeof job.hits)[number]) => ({ ...h, nodes: Array.from(h.nodes() ?? []) });
    expect(r.done).toBe(true);
    expect(r.panels).toBe(job.panels);
    expect(r.hits.map(strip)).toEqual(job.hits.map(strip));
    expect(r.bends).toEqual(job.bends);
    expect(r.rooms).toEqual(job.rooms);
  });
}, 60_000);
