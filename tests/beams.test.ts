import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createBullet, createRng, getAmmo, materialMap, simulateShot, v3 } from "../src/core";
import { applyTrace } from "../src/world/damage";
import { FieldWorld } from "../src/world/raycast";
import { BeamSystem, beamCube } from "../src/render/beams";
import { FragmentSystem } from "../src/render/fragments";
import { BEAMS, buildRangeLab } from "../src/world/scene";

const mats = materialMap();

function setup() {
  const field = buildRangeLab();
  const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => field, () => {});
  let broke: string[] = [];
  const beams = new BeamSystem(() => field, mats, sys, {
    onBounds: () => {},
    onBreak: (parts, at) => {
      broke.push(`${at.x.toFixed(2)}`);
      for (const r of parts) if (r.kind === "fragment") sys.add(r.fragment);
    },
  });
  beams.reset(BEAMS);
  const cubes = (n: number, start = 0) => {
    for (let q = start; q < start + n; q++) for (const b of BEAMS) sys.addPersistent(beamCube(b, 0.004 + q * 0.27, mats));
  };
  const run = (t: number) => {
    for (let x = 0; x < t; x += 1 / 60) {
      sys.update(1 / 60);
      beams.update();
    }
  };
  return { field, sys, beams, cubes, run, broke: () => broke };
}

describe("belki: deski na podporach", () => {
  it("deska ze słojami wzdłuż wygina się pod kostką zgodnie ze wzorem belki i nie pęka; w poprzek włókien pęka od razu", () => {
    const { beams, cubes, run } = setup();
    cubes(1);
    run(0.8);
    const [along, across] = beams.info();
    expect(along!.name).toBe("słoje wzdłuż");
    expect(across!.broken).toBe(true); // wytrzymałość w poprzek włókien jest kilkanaście razy mniejsza
    expect(along!.broken).toBe(false);
    // Obciążenie zmierzone ze styku ≈ ciężar kostki (~120 kg); ugięcie δ = P·L³/(48·E·I) rzędu centymetra.
    expect(along!.load).toBeGreaterThan(900);
    expect(along!.load).toBeLessThan(1500);
    expect(along!.ratio).toBeLessThan(0.5);
    expect(along!.sag).toBeGreaterThan(0.006);
    expect(along!.sag).toBeLessThan(0.03);
  });

  it("belka ze słojami wzdłuż pęka dopiero przy odpowiednio ciężkim obciążeniu (kilka kostek)", () => {
    const { beams, cubes, run } = setup();
    cubes(1);
    run(1);
    const one = beams.info()[0]!;
    expect(one.broken).toBe(false);
    cubes(5, 1); // dokładane z góry (wyżej niż poprzednie): spadają na deskę i się układają
    run(3);
    const many = beams.info()[0]!;
    expect(many.broken).toBe(true);
    expect(many.sag).toBeGreaterThan(one.sag); // przed pęknięciem wyginała się coraz bardziej
  });

  it("po złamaniu deski kostka spada między podpory (nie leży w powietrzu)", () => {
    const { sys, cubes, run } = setup();
    cubes(1);
    run(0.2);
    const y0 = Math.max(...sys.poses().map((p) => p.pos.y));
    run(2);
    const ys = sys.poses().map((p) => p.pos.y);
    expect(Math.min(...ys)).toBeLessThan(y0 - 0.3); // kostka na złamanej desce spadła
  });

  it("zniszczenia deski nie znikają po jej wygięciu, a osłabiony przekrój obniża wytrzymałość i zwiększa ugięcie", () => {
    const { field, beams, cubes, run, sys } = setup();
    cubes(1);
    run(1.2);
    const before = beams.info()[0]!;
    const b0 = BEAMS[0]!;
    // Strzał z góry w deskę (obok kostki), bliżej środka rozpiętości.
    const ammo = getAmmo("12ga_slug");
    // Szerokość przekroju liczymy w całych komórkach siatki, więc otwór mniejszy od komórki (8 mm) jej nie zmienia: strzelamy kulą 12 ga (18 mm).
    const x = b0.centerX, z = (b0.k0 + 3) * field.cell;
    const t = simulateShot(new FieldWorld(field), ammo, createBullet(ammo, v3(x, 1.6, z), v3(0, -1, 0), ammo.muzzleVelocityMs), { rng: createRng(3), materials: mats, maxTime: 0.5, maxEvents: 8 });
    let hole = false;
    for (const e of t.events) {
      if (e.kind !== "impact" || e.hit.materialId !== "wood") continue;
      const bounds = applyTrace(field, [e], mats);
      expect(bounds).not.toBeNull();
      beams.damaged(bounds!);
      hole = true;
    }
    expect(hole).toBe(true);
    const ix = Math.round(x / field.cell), kz = Math.round(z / field.cell);
    const holeCells = () => {
      let n = 0;
      for (let k = kz - 3; k <= kz + 3; k++) for (let i = ix - 3; i <= ix + 3; i++) for (let j = b0.j - 2; j <= b0.j + 2; j++) if (field.get(i, j, k) < 0.5) n++;
      return n;
    };
    const solidBefore = holeCells();
    run(2); // belka uzgadnia stan i dalej się ugina
    const after = beams.info()[0]!;
    expect(holeCells()).toBeGreaterThanOrEqual(solidBefore - 12); // dziura nie została „zalana” przez przywrócenie kształtu (okno liczenia jest stałe, a deska się ugina, więc kilka komórek się przesuwa)
    expect(after.ratio).toBeGreaterThan(before.ratio * 1.05); // osłabiony przekrój: większe naprężenie
    expect(after.sag).toBeGreaterThan(before.sag); // i mniejsza sztywność
  });
});

describe("D6: uśpiony gruz nadal obciąża belkę", () => {
  it("swobodna kostka stalowa zasypia na desce, a belka dalej mierzy jej ciężar m·g (±20%)", () => {
    const { sys, beams, run } = setup();
    const fr = beamCube(BEAMS[0]!, 0.004, mats);
    sys.add(fr);
    run(8);
    const b = (sys as unknown as { bodies: Array<{ asleep: boolean }> }).bodies[0]!;
    expect(b.asleep).toBe(true);
    const load = beams.info()[0]!.load;
    expect(load / (fr.mass * 9.81)).toBeGreaterThan(0.8);
    expect(load / (fr.mass * 9.81)).toBeLessThan(1.2);
  });
});

