import { describe, expect, it } from "vitest";
import { AMMO, createBullet, createRng, materialMap, simulateShot } from "../src/core";
import { applyImpact } from "../src/world/damage";
import { detachFloating, detachOverloaded } from "../src/world/detach";
import { DensityField, ISO, materialIndex, ISO_D } from "../src/world/field";
import { ARMOR_PITCH, PRESETS, PRESET_W } from "../src/world/presets";
import { FieldWorld } from "../src/world/raycast";
import { CELL, buildPresets, buildRangeLab, standIndex, standOrigin } from "../src/world/scene";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL);
const Y0 = n(0.4);
const X0 = (id: string) => standOrigin(standIndex(id)).ix;
const Z0 = (id: string) => standOrigin(standIndex(id)).iz;

interface Shot { stopZ: number | null; seq: string[] }
/** Strzał w głąb presetu w komórkach (x, y względem narożnika); `stopZ` = komórka zatrzymania względem przodu presetu (null = przebił na wylot), `seq` = trafione materiały. */
function shoot(f: DensityField, id: string, ammoId: string, px: number, py: number, seed = 7): Shot {
  const a = AMMO.find((q) => q.id === ammoId)!;
  const ox = X0(id);
  const t = simulateShot(new FieldWorld(f), a, createBullet(a, { x: (ox + px + 0.5) * CELL, y: (Y0 + py + 0.5) * CELL, z: Z0(id) * CELL - 0.5 }, { x: 0, y: 0, z: 1 }, a.muzzleVelocityMs), { rng: createRng(seed), materials: mats, maxTime: 0.05, maxEvents: 24 });
  let stopZ: number | null = null;
  const seq: string[] = [];
  for (const e of t.events) {
    if (e.kind !== "impact") continue;
    applyImpact(f, e, mats);
    seq.push(e.hit.materialId);
    const z = e.hit.point.z / CELL - Z0(id);
    if (e.result.outcome === "stop" && z < 24) stopZ = z; // dalej jest wał ziemny stoiska, nie sam preset
  }
  return { stopZ, seq };
}
const bounds = (id: string) => ({ i0: X0(id) - 6, j0: Y0, k0: Z0(id) - 6, i1: X0(id) + PRESET_W + 6, j1: Y0 + 100, k1: Z0(id) + 40 });
const solid = (f: DensityField, id: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat?: string): number => {
  const m = mat ? materialIndex(mat) : 0;
  let c = 0;
  for (let k = z0; k < z1; k++) for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const q = f.idx(X0(id) + i, Y0 + j, Z0(id) + k);
    if (f.dens[q]! >= ISO_D && (!m || f.material[q] === m)) c++;
  }
  return c;
};

describe("presety materiałów złożonych: układ i stabilność", () => {
  it("dziesięć presetów, każdy stoi sam (nic nie odpada ani nie wisi na zawiasie bez trafienia, poza obciążonym wspornikiem)", () => {
    expect(PRESETS).toHaveLength(10);
    const f = buildRangeLab();
    for (const p of PRESETS) {
      const b = bounds(p.id);
      expect(detachFloating(f, b, mats), p.id).toHaveLength(0);
      const ov = detachOverloaded(f, b, mats);
      for (const r of ov) {
        expect(r.kind, p.id).toBe("fragment");
        if (r.kind === "fragment") expect(r.neck?.ratio ?? 2, p.id).toBeLessThan(0.6); // wisi na zawiasie, ale nie jest blisko zerwania
      }
      if (p.id !== "rc_beam") expect(ov, p.id).toHaveLength(0);
    }
  });
});

describe("OKNO: dwie szyby z ramą", () => {
  it("karabinowy pocisk robi dziurę w obu szybach i przechodzi, rama zostaje cała", () => {
    const f = buildRangeLab();
    const frame = () => solid(f, "window", 0, 28, 0, 72, 64, 4, "wood") + solid(f, "window", 0, 28, 0, 72, 64, 4, "pvc");
    const glassBefore = [solid(f, "window", 8, 30, 1, 28, 62, 2, "glass"), solid(f, "window", 8, 30, 3, 28, 62, 4, "glass")];
    const frameBefore = frame();
    const s = shoot(f, "window", "556_fmj", 18, 46);
    expect(s.stopZ).toBeNull();
    expect(s.seq.filter((m) => m === "glass")).toHaveLength(2);
    expect(solid(f, "window", 8, 30, 1, 28, 62, 2, "glass")).toBeLessThan(glassBefore[0]!);
    expect(solid(f, "window", 8, 30, 3, 28, 62, 4, "glass")).toBeLessThan(glassBefore[1]!);
    expect(frame()).toBe(frameBefore);
  });
});

describe("BELKA ZBROJONA: beton ze stalą", () => {
  it("te same cztery strzały w nasadę: wspornik z samego betonu ma wyraźnie wyższy iloraz obciążenia (odpada) niż zbrojony, który jest na granicy", () => {
    const f = buildRangeLab();
    for (const x of [28, 27, 26, 25]) shoot(f, "rc_beam", "762_ap", x, 56); // lewy (beton)
    for (const x of [43, 44, 45, 46]) shoot(f, "rc_beam", "762_ap", x, 56); // prawy (zbrojony)
    const res = [...detachFloating(f, bounds("rc_beam"), mats), ...detachOverloaded(f, bounds("rc_beam"), mats)].filter((r) => r.kind === "fragment");
    // Pole przekroju liczone z ułamków wypełnienia węzłów przy kraterze (nie z liczby węzłów). Strzały trafiają w dolną (ściskaną) warstwę wspornika:
    // od 2026-12-23 moduł przekroju po stronie rozciąganej liczy się z odległości do górnego, nietkniętego włókna (S = I/c_t), więc beton jest
    // przeciążony ok. 1,1 (wcześniej 1,6 z symetrycznym e_max od strony krateru), zbrojony wyraźnie mniej.
    const ratios = res.map((q) => (q.kind === "fragment" ? (q.failed ?? q.neck)!.ratio : 0)).sort((a, b) => b - a);
    expect(ratios).toHaveLength(2);
    expect(ratios[0]!).toBeGreaterThan(1); // beton: przeciążony, pęka
    expect(ratios[1]!).toBeLessThan(0.75 * ratios[0]!); // zbrojony: wyraźnie mniej obciążony (pręty niosą rozciąganie)
    const concrete = res.find((q) => q.kind === "fragment" && q.failed && q.fragment.origin.x < (X0("rc_beam") + 36) * CELL);
    expect(concrete).toBeTruthy(); // z lewej strony słupa odpada beton, ok. 60 kg
    if (concrete?.kind === "fragment") expect(concrete.fragment.mass).toBeGreaterThan(40);
  });

  it("żelbet jest wielokrotnie mocniejszy: ten sam wspornik 3 m z prętami niesie siebie, bez prętów pęka", () => {
    const build = (reinforced: boolean): number => {
      const f = new DensityField(220, 90, 70, CELL);
      f.fillBox(1, 1, 1, 219, 10, 69, "soil");
      f.fillBox(10, 10, 30, 22, 60, 38, "concrete"); // słup
      f.fillBox(22, 40, 30, 142, 44, 38, "concrete"); // wspornik 3 m × 10 cm × 20 cm
      if (reinforced) for (const z of [31, 36]) f.fillBox(14, 42, z, 138, 43, z + 1, "steel");
      const res = detachOverloaded(f, { i0: 5, j0: 30, k0: 25, i1: 150, j1: 60, k1: 45 }, mats).filter((r) => r.kind === "fragment");
      const r = res[0];
      return r && r.kind === "fragment" ? (r.neck ? r.neck.ratio : Infinity) : 0;
    };
    const plain = build(false), rc = build(true);
    expect(plain).toBeGreaterThan(1); // sam beton: pęka pod własnym ciężarem (σ ≈ 3·ρ·g·L²/h ≈ 8 MPa przy wytrzymałości ok. 1,3 MPa)
    expect(rc).toBeLessThan(1); // dwa pręty (6% przekroju, E 200 vs 30 GPa) niosą rozciąganie
    expect(plain).toBeGreaterThan(rc * 3); // zbrojenie daje wielokrotnie większy zapas
  });
});

describe("ŚCIANA SZKIELETOWA", () => {
  it("pistolet i karabin przechodzą przez przęsło ściany szkieletowej (deski, OSB, wełna, g-k) – to nie jest osłona", () => {
    const f = buildRangeLab();
    const pistol = shoot(f, "frame_wall", "9x19_fmj", 8, 40);
    expect(pistol.stopZ).toBeNull();
    expect(pistol.seq.slice(0, 4)).toEqual(["wood", "plywood", "insulation", "gypsum"]);
    expect(shoot(f, "frame_wall", "556_fmj", 17, 40).stopZ).toBeNull();
  });
});

describe("SZYBA PANCERNA", () => {
  it("pojedyncza i klejona szyba nie zatrzymują nikogo, pakiet szkło/poliwęglan zatrzymuje pistolet i śrut, karabin go przebija", () => {
    const f = buildRangeLab();
    expect(shoot(f, "armor_glass", "9x19_fmj", 12, 48).stopZ).toBeNull();
    expect(shoot(f, "armor_glass", "9x19_fmj", 36, 48).stopZ).toBeNull();
    for (const a of ["9x19_fmj", "9x19_hp", "12ga_slug"]) expect(shoot(f, "armor_glass", a, 58, 48).stopZ, a).not.toBeNull();
    const rifle = shoot(buildRangeLab(), "armor_glass", "762_fmj", 58, 50); // świeża szyba: poprzednie strzały wybiły przednią taflę
    expect(rifle.stopZ).toBeNull();
    expect(rifle.seq.slice(0, 4)).toEqual(["glass", "polycarbonate", "glass", "polycarbonate"]);
  });
});

describe("SZYBA PANCERNA: karabin 5.56", () => {
  it("pakiet 10 cm szkło/poliwęglan zatrzymuje 5.56 FMJ w sobie (nie w wale za nim), a 7.62 FMJ wychodzi z niego z resztką energii", () => {
    const f5 = buildRangeLab();
    const r5 = shoot(f5, "armor_glass", "556_fmj", 58, 48);
    expect(r5.stopZ).not.toBeNull();
    expect(r5.seq.every((m) => m === "glass" || m === "polycarbonate")).toBe(true);
    expect(shoot(buildRangeLab(), "armor_glass", "762_fmj", 58, 50).stopZ).toBeNull();
  });
});

describe("SZYBA PANCERNA: kalibracja do EN 1063 / UL 752", () => {
  // Pakiet to 4 mm szkła + 25 mm poliwęglanu, dwa razy (ok. 58 mm materiału): klasa BR5 (grubość typowa 55–60 mm; BR6: ok. 70 mm; BR7: ok. 80 mm).
  const triangle = [[58, 50], [63, 50], [60.5, 45.7]]; // trójkąt o boku 120 mm (5 komórek) jak w EN 1063
  it("trzy trafienia w trójkącie 120 mm (EN 1063): 9 mm FMJ (BR2) i 5.56 FMJ (BR5) zostają w pakiecie za każdym razem", () => {
    for (const ammo of ["9x19_fmj", "556_fmj"]) {
      const f = buildRangeLab();
      for (const [px, py] of triangle) expect(shoot(f, "armor_glass", ammo, px!, py!).stopZ, `${ammo} ${px},${py}`).not.toBeNull();
    }
  });
  it("wynik trzech trafień nie zależy od ziarna losowości (w grze ziarno jest losowe): 5.56 FMJ zostaje w pakiecie dla 12 ziaren", () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const f = buildRangeLab();
      triangle.forEach(([px, py], n) => { if (shoot(f, "armor_glass", "556_fmj", px!, py!, seed * 7919 + n).stopZ === null) bad.push(`ziarno ${seed}, strzał ${n + 1}`); });
    }
    expect(bad).toEqual([]);
  });
  it("odbudowa presetów (devtools, e2e `resetPresets`) zeruje pęknięcia: pakiet po trzech trafieniach i odbudowie jest jak nowy", () => {
    const f = buildRangeLab();
    for (const [px, py] of triangle) shoot(f, "armor_glass", "556_fmj", px!, py!);
    let cracked = 0;
    const b = bounds("armor_glass");
    const count = () => { let c = 0; for (let k = b.k0; k < b.k1; k++) for (let j = b.j0; j < b.j1; j++) for (let i = b.i0; i < b.i1; i++) if (f.getDamage(f.idx(i, j, k)) > 0) c++; return c; };
    cracked = count();
    expect(cracked).toBeGreaterThan(0);
    buildPresets(f);
    expect(count()).toBe(0);
    for (const [px, py] of triangle) expect(shoot(f, "armor_glass", "556_fmj", px!, py!).stopZ).not.toBeNull();
  });
  it("klasy ponad grubość pakietu: 7.62 FMJ (BR6) i 7.62 AP (BR7) go przebijają (potrzebne ok. 70–80 mm)", () => {
    for (const ammo of ["762_fmj", "762_ap"]) expect(shoot(buildRangeLab(), "armor_glass", ammo, 58, 50).stopZ, ammo).toBeNull();
  });
  it("tylna warstwa to poliwęglan, który nie pęka na odłamki (typ NS: bez odprysków od strony chronionej)", () => {
    const f = buildRangeLab();
    shoot(f, "armor_glass", "556_fmj", 58, 48);
    const k = Z0("armor_glass") + 3 * ARMOR_PITCH; // tylna warstwa pakietu
    let pc = 0;
    for (let j = 28; j < 68; j++) for (let i = 50; i < 70; i++) if (f.material[f.idx(X0("armor_glass") + i, Y0 + j, k)] === materialIndex("polycarbonate") && f.dens[f.idx(X0("armor_glass") + i, Y0 + j, k)]! >= ISO_D) pc++;
    expect(pc).toBeGreaterThan(0.9 * 20 * 40); // tylna warstwa została praktycznie cała
  });
});

describe("DRZWI STALOWE", () => {
  it("skrzydło z blach 1 mm: karabin przechodzi na wylot, rygiel ze stali zatrzymuje pocisk", () => {
    const f = buildRangeLab();
    const door = shoot(f, "steel_door", "556_fmj", 30, 40);
    expect(door.stopZ).toBeNull();
    expect(door.seq.slice(0, 3)).toEqual(["sheet_steel", "insulation", "sheet_steel"]);
    expect(shoot(f, "steel_door", "762_fmj", 50, 37).stopZ).not.toBeNull();
  });
});

describe("MUR Z NADPROŻEM", () => {
  it("nadproże żelbetowe: po trzech trafieniach beton jest wykruszony, a pręty zostają", () => {
    const f = buildRangeLab();
    const steel0 = solid(f, "lintel", 0, 64, 0, 32, 72, 8, "steel");
    for (const x of [8, 14, 20]) shoot(f, "lintel", "762_fmj", x, 68);
    expect(solid(f, "lintel", 0, 64, 0, 32, 72, 8, "concrete")).toBeLessThan(32 * 8 * 8);
    expect(solid(f, "lintel", 0, 64, 0, 32, 72, 8, "steel")).toBeGreaterThanOrEqual(steel0 - 8);
  });
});

describe("STROP ŻELBETOWY", () => {
  const clearBox = (f: DensityField, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
    const ox = X0("slab");
    for (let k = z0; k < z1; k++) for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const q = f.idx(ox + i, Y0 + j, Z0("slab") + k); f.dens[q] = 0; f.material[q] = 0; }
  };
  const pieces = (reinforced: boolean) => {
    const f = buildRangeLab();
    if (!reinforced) {
      const b = bounds("slab"), steel = materialIndex("steel"), conc = materialIndex("concrete");
      for (let k = b.k0; k < b.k1; k++) for (let j = b.j0; j < b.j1; j++) for (let i = b.i0; i < b.i1; i++) { const q = f.idx(i, j, k); if (f.material[q] === steel) f.material[q] = conc; }
    }
    clearBox(f, 64, 0, 0, 72, 56, 16); // prawa podpora wysadzona
    for (const x of [9, 10, 11, 12, 13, 14]) shoot(f, "slab", "762_fmj", x, 60); // i sześć trafień w nasadę płyty przy lewej podporze
    return [...detachFloating(f, bounds("slab"), mats), ...detachOverloaded(f, bounds("slab"), mats)].filter((r) => r.kind === "fragment");
  };
  it("po wysadzeniu jednej podpory i ostrzale nasady płyta zbrojona jest nietknięta jak balkon, a z samego betonu wisi na zawiasie przy ok. 30% wytrzymałości", () => {
    const rc = pieces(true), plain = pieces(false);
    expect(rc).toHaveLength(0); // żelbet: obciążenie poniżej 5% wytrzymałości, nawet nie wisi na zawiasie
    // Beton bez zbrojenia: wspornik z ciężarem własnym, σ = M/Z wobec 3 MPa ok. 0,3 (pełna wytrzymałość; strefa spękań 6 trafień 7.62
    // obniża średnio przekrój o kilka procent). Do AF2 analiza zakładała osłabienie 2,3× przy oknie i dawała 0,69.
    expect(plain.some((r) => r.kind === "fragment" && (!r.neck || r.neck.ratio >= 0.2))).toBe(true);
  });
});

describe("SAMOCHÓD", () => {
  it("drzwi nie zatrzymują nawet pistoletu, blok silnika zatrzymuje karabin", () => {
    const f = buildRangeLab();
    expect(shoot(f, "car", "556_fmj", 20, 20).stopZ).toBeNull();
    const eng = shoot(f, "car", "762_fmj", 58, 12);
    expect(eng.stopZ).not.toBeNull();
    expect(eng.seq.slice(0, 2)).toEqual(["sheet_steel", "steel"]);
  });
});

describe("WORKI Z PIASKIEM", () => {
  it("karabin 7,62 zatrzymuje się w murze (40 cm piasku), pistolet w pierwszym worku", () => {
    const f = buildRangeLab();
    expect(shoot(f, "sandbags", "9x19_fmj", 20, 30).stopZ).toBeLessThan(5);
    const rifle = shoot(f, "sandbags", "762_fmj", 20, 20);
    expect(rifle.stopZ).not.toBeNull();
    expect(rifle.stopZ!).toBeLessThan(16);
  });
});

describe("KOMIN", () => {
  it("trzon stoi na podstawie; po wybiciu podstawy cały komin (ok. 1,4 t) przewraca się", () => {
    const f = buildRangeLab();
    const ox = X0("chimney");
    expect(detachFloating(f, bounds("chimney"), mats)).toHaveLength(0);
    for (let k = 0; k < 24; k++) for (let j = 0; j < 4; j++) for (let i = 20; i < 52; i++) { const q = f.idx(ox + i, Y0 + j, Z0("chimney") + k); f.dens[q] = 0; f.material[q] = 0; }
    const res = detachFloating(f, bounds("chimney"), mats).filter((r) => r.kind === "fragment");
    expect(res).toHaveLength(1);
    expect(res[0]!.kind === "fragment" && res[0]!.fragment.mass).toBeGreaterThan(1000);
  });
  it("trzon z cegły: karabin nie przebija 60 cm muru, wykładzina paleniska jest cieńsza i przepuszcza", () => {
    const f = buildRangeLab();
    expect(shoot(f, "chimney", "762_fmj", 26, 50).stopZ).not.toBeNull();
    expect(shoot(f, "chimney", "762_fmj", 36, 8).seq[0]).toBe("fireclay");
  });
});
