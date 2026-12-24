import { describe, expect, it } from "vitest";
import { createRng } from "../src/core";
import { DensityField } from "../src/world/field";
import { NavGrid, WalkColumns } from "../src/world/navgrid";
import { PlayerHealth, WaveDirector, ZOMBIE_CFG, blastZombie, createZombie, hitZombie, stepZombie, type ZombieNav } from "../src/core/zombie";

const C = 0.025;
const n = (m: number) => Math.round(m / C);

/** Sala 6 × 4 m, posadzka 0,2 m, mur w poprzek z przejściem 1 m przy z = 3–4 m i krata (pręty co 15 cm) przy x = 5 m. */
function room(): DensityField {
  const f = new DensityField(n(6), n(3), n(4), C);
  f.fillBox(1, 1, 1, f.nx - 1, n(0.2), f.nz - 1, "concrete");
  f.fillBox(n(3), n(0.2), 1, n(3.25), n(3), n(3), "brick"); // mur z = 0–3 m, przejście z = 3–4 m
  for (let z = 0.1; z < 4; z += 0.15) f.fillBox(n(5), n(0.2), n(z), n(5) + 1, n(2.2), n(z) + 1, "steel");
  return f;
}

function navOf(f: DensityField): { nav: NavGrid; api: ZombieNav; cols: WalkColumns } {
  const cols = new WalkColumns(f);
  const nav = new NavGrid(cols);
  return { nav, cols, api: { direction: (x, z) => nav.direction(x, z), lineWalkable: (a, b, c, d) => nav.lineWalkable(a, b, c, d), floorAt: (x, z) => nav.floor[nav.cellOf(x, z)] ?? NaN } };
}

describe("siatka przejezdności z pola gęstości", () => {
  it("mur i krata (pręty 2,5 cm co 15 cm) nie mają podłogi, posadzka ma; droga omija mur przejściem", () => {
    const f = room();
    const { nav, cols } = navOf(f);
    expect(cols.at(1, 1)).toBeCloseTo(0.1875, 3);
    expect(Number.isNaN(cols.at(3.1, 1))).toBe(true);
    nav.flow(1, 1);
    const behindWall = nav.dist[nav.cellOf(4.5, 1)]!;
    expect(behindWall).toBeGreaterThan(3.5 + 1.5); // dookoła przez przejście przy z = 3–4 m
    expect(behindWall).toBeLessThan(9);
    expect(nav.dist[nav.cellOf(5.6, 2)]).toBe(Infinity); // za kratą
  });

  it("wybita dziura w murze staje się przejściem po przeliczeniu kolumn w obszarze zmiany", () => {
    const f = room();
    const { nav, cols } = navOf(f);
    const b = f.carveSphere(3.12, 1.15, 1.2, 1.1)!;
    cols.updateBounds(b);
    nav.rebuildBounds(b);
    nav.flow(1, 1);
    expect(nav.dist[nav.cellOf(4.5, 1)]!).toBeLessThan(4.2);
  });
});

describe("zombie: ruch, atak, obrażenia", () => {
  it("dochodzi do gracza za murem i zadaje obrażenia", () => {
    const f = room();
    const { nav, api } = navOf(f);
    const rng = createRng(7);
    const z = createZombie(1, 4.5, 0.2125, 1, rng);
    const player = { x: 1, y: 0.2125, z: 1 };
    const hp = new PlayerHealth();
    nav.flow(player.x, player.z);
    for (let t = 0; t < 30 && hp.hp === 100; t += 1 / 60) {
      for (const e of stepZombie(z, { nav: api, player, others: [z], rng, dt: 1 / 60, playerAlive: true })) if (e.kind === "attack") hp.damage(e.damage!);
    }
    expect(hp.hp).toBeLessThan(100);
    expect(z.x).toBeLessThan(3); // przeszedł przez przejście, nie przez mur
  });

  it("strefy: głowa 100 J zabija, noga 600 J = pełzanie, tułów sumuje trafienia; fala 69 kPa powala, 193 kPa niszczy", () => {
    const rng = createRng(1);
    const a = createZombie(1, 0, 0, 0, rng); a.mode = "walk";
    expect(hitZombie(a, "head", 0, 60, { x: 1, z: 0 })).toBeNull();
    expect(hitZombie(a, "head", 0, 50, { x: 1, z: 0 })?.kind).toBe("died");
    const b = createZombie(2, 0, 0, 0, rng); b.mode = "walk";
    hitZombie(b, "leg", 0, ZOMBIE_CFG.regionJ.leg, { x: 1, z: 0 });
    expect(b.crawl).toBe(true);
    for (let i = 0; i < 3; i++) expect(hitZombie(b, "torso", 0, 470, { x: 0, z: 1 })).toBeNull();
    expect(hitZombie(b, "torso", 0, 470, { x: 0, z: 1 })?.kind).toBe("died");
    const c = createZombie(3, 0, 0, 0, rng); c.mode = "walk";
    blastZombie(c, 80e3, { x: 1, z: 0 });
    expect(c.mode).toBe("down");
    expect(blastZombie(c, 200e3, { x: 1, z: 0 })?.kind).toBe("died");
  });

  it("fale: 3, potem 5 zombie; następna fala dopiero, gdy wszystkie nie żyją", () => {
    const w = new WaveDirector(createRng(3));
    let out = 0;
    for (let t = 0; t < 60; t += 0.1) out += w.step(0.1, out);
    expect(w.wave).toBe(1);
    expect(out).toBe(3);
    let second = 0;
    for (let t = 0; t < 60; t += 0.1) second += w.step(0.1, 0);
    expect(w.wave).toBeGreaterThanOrEqual(2);
    expect(second).toBeGreaterThanOrEqual(5);
  });
});

describe("lochy: oprawy światła", () => {
  it("punkt mocowania każdej oprawy leży w materiale (inaczej światło gaśnie od razu)", async () => {
    const { buildDungeon, DUNGEON_LIGHTS } = await import("../src/world/dungeon");
    const f = buildDungeon();
    expect(DUNGEON_LIGHTS.length).toBe(15);
    for (const l of DUNGEON_LIGHTS) expect(f.sample(l.mount.x, l.mount.y, l.mount.z), `${l.kind} ${l.x},${l.z}`).toBeGreaterThanOrEqual(0.5);
    // Płomień i żarnik w powietrzu (widać światło, nie siedzi w murze).
    for (const l of DUNGEON_LIGHTS) expect(f.sample(l.x, l.y, l.z), `${l.kind} ${l.x},${l.z}`).toBeLessThan(0.5);
  });
});

describe("lochy: punkty pojawienia się", () => {
  it("każdy punkt leży w przejezdnej komórce z drogą do startu gracza", async () => {
    const { buildDungeon, DUNGEON_SPAWNS, DUNGEON_START } = await import("../src/world/dungeon");
    const nav = new NavGrid(new WalkColumns(buildDungeon()));
    nav.flow(DUNGEON_START.x, DUNGEON_START.z);
    for (const s of DUNGEON_SPAWNS) {
      const c = nav.cellOf(s.x, s.z);
      expect(nav.walkable(c), `${s.x},${s.z}`).toBe(true);
      expect(nav.dist[c], `${s.x},${s.z}`).toBeLessThan(40);
    }
  });
});
