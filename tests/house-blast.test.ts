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
    // Ładunek 3× PG-7 (ok. 2,3 kg TNT): jeden PG-7 po modelu obu lic (2026-12-22) już domku nie burzy, a test ma mieć dużo stykających się
    // kawałków (ściana z cegły, płyta betonowa, deski) w ruchu naraz.
    const E = 3 * wh.blastEnergyJ, Eair = E * (wh.airBlastFraction ?? 1);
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
      for (const p of h.mode === "plyta" ? yieldLinePieces(f, alive, h.axis, mats) : [alive]) {
        const res = detachPoints(f, Int32Array.from(p), mats);
        if (res.kind === "fragment") sys.addFromBlast(res.fragment, at, E, shield);
      }
    }
    const bodies = (sys as unknown as { bodies: Array<{ v: THREE.Vector3; w: THREE.Vector3; radius: number }> }).bodies;
    expect(bodies.length).toBeGreaterThan(8);
    const v0 = Math.max(...bodies.map((b) => b.v.length()));
    let vMax = 0, rimMax = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      sys.update(1 / 60);
      // Prędkość obwodowa: największe |ω × r| po próbkach ciała (rzeczywisty obrys), nie |ω|·promień otoczki: cienka listwa (0,9 kg, połowa długości
      // 0,62 m) obracająca się wokół własnej długiej osi ma punkty powierzchni o kilka cm od osi.
      for (const b of bodies) {
        vMax = Math.max(vMax, b.v.length());
        for (const r of (b as unknown as { world: THREE.Vector3[] }).world) rimMax = Math.max(rimMax, new THREE.Vector3().crossVectors(b.w, r).length());
      }
    }
    // Spadek z wysokości domku (≤ 3 m) dodaje najwyżej √(2·g·3) ≈ 7,7 m/s; kontakty nie mogą dodać energii.
    expect(vMax).toBeLessThan(v0 + 8);
    expect(rimMax).toBeLessThan(v0 + 8);
    expect(extremes).toEqual([]);
    // Uspokojenie sterty (zgłoszenie 2026-12-22: „sterta gruzu nie potrafi się uspokoić”). Przed poprawką (korekta wnikania przez prawdziwą
    // prędkość, para zazębionych kawałków jako wzajemne podpory nieruchome) po 10–12 s ok. 63% ciał nie spało, a energia ruchu skakała do 130 J.
    // Po poprawce: ok. 35% i średnio kilka J (pomiar 2026-12-22).
    type B = { v: THREE.Vector3; w: THREE.Vector3; asleep: boolean; frag: { mass: number } };
    const all = bodies as unknown as B[];
    let ekSum = 0, n = 0;
    for (let t = 3; t < 12; t += 1 / 60) {
      sys.update(1 / 60);
      if (t >= 10) { ekSum += all.reduce((a, b) => a + (b.asleep ? 0 : 0.5 * b.frag.mass * b.v.lengthSq()), 0); n++; }
    }
    expect(ekSum / n).toBeLessThan(20);
    expect(all.filter((b) => !b.asleep).length / all.length).toBeLessThan(0.5);
  }, 120_000);
});

describe("PG-7 w linię ścian poligonu: fala biegnąca wzdłuż ścian nie łamie sąsiednich (UFC 3-340-02, 2-15: oba lica, przebieg fali)", () => {
  const shot = (slot: number) => {
    const f = buildRangeLab();
    const wh = getWarhead("pg7");
    const c = { x: 0.6 + slot * 2.5 + 1.0, y: 1.7, z: 3.45 }; // na licu ściany ze stanowiska `slot`, na wysokości 1,3 m
    const E = wh.blastEnergyJ * (wh.airBlastFraction ?? 1);
    const job = new AirPanelJob(f, mats, c, E, (to) => airRoute((a, b) => blastTransmission(f, mats, a, b, E), c, to, (len) => airOverpressurePa(E, len)));
    while (!job.done) job.step(1e5);
    // Ściany stanowisk stoją w jednej linii (z = 3,5–3,8 m), 2 m szerokie co 2,5 m; panel „należy” do stanowiska, nad którym leży jego środek.
    return job.hits.filter((h) => h.center.z < 4.2).map((h) => ({ slot: Math.floor((h.center.x - 0.6) / 2.5), mat: h.materialId }));
  };
  it("strzał w ścianę USA: pęka tylko ona (dawniej także ściana EU 1,7–3 m i lite drewno 5 m dalej)", () => {
    const hit = shot(4);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((h) => h.slot === 4)).toBe(true);
  });
  it("strzał w lite drewno 10 cm: pęka ono, stal i ściana USA obok stoją; strzał w płytę stalową: stal się nie odrywa (ugina się trwale), drewno obok stoi", () => {
    const wood = shot(2);
    expect(wood.some((h) => h.slot === 2 && h.mat === "wood")).toBe(true);
    expect(wood.every((h) => h.slot === 2)).toBe(true);
    expect(shot(3)).toEqual([]);
  });
});
