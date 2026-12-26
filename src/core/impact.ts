import { frontalArea, kineticEnergy, speedFromEnergy } from "./ballistics";
import type { Ammo, BulletState, ImpactResult, Material, SurfaceHit, Vec3 } from "./types";
import { dot, length, normalize, perturb, scale, sub, v3 } from "./vec";

const RAD = Math.PI / 180;

/**
 * Współczynnik oporu bezwładnościowego w modelu Ponceleta: ciśnienie hamujące p = S + ½·C·ρ·v². Dopasowany do głębokości
 * zatrzymania 9 mm / 5.56 / 7.62 w drewnie, cegle, betonie i piasku (tools/ponceletfit.ts, docs/BALLISTICS.md „Kalibracja do danych”).
 */
export const PONCELET_C = 1.15;

/** Głębokość zatrzymania (m) pocisku o masie m, przekroju A (m²) i prędkości v w ośrodku o oporze statycznym S (Pa) i gęstości ρ. */
export function penetrationStopDepth(massKg: number, areaM2: number, v: number, sPa: number, rho: number, dragC = PONCELET_C): number {
  const k = dragC * rho * areaM2;
  if (k < 1e-12 || v <= 0) return (0.5 * massKg * v * v) / (Math.max(sPa, 1e-3) * Math.max(areaM2, 1e-12));
  return (massKg / k) * Math.log(1 + (dragC * rho * v * v) / (2 * Math.max(sPa, 1e-3)));
}

/** Prędkość po przejściu warstwy grubości x (m); 0, gdy pocisk zatrzymany. Rozwiązanie m·v·dv/dx = −A·(S + ½Cρv²). */
export function penetrationExitSpeed(massKg: number, areaM2: number, v: number, sPa: number, rho: number, x: number, dragC = PONCELET_C): number {
  if (x >= penetrationStopDepth(massKg, areaM2, v, sPa, rho, dragC)) return 0;
  const c = dragC * rho;
  const k = (c * areaM2) / massKg;
  const p = (sPa + 0.5 * c * v * v) * Math.exp(-k * x) - sPa;
  return p <= 0 ? 0 : Math.sqrt((2 * p) / c);
}


/** Opór statyczny S (Pa). `penetration` ≠ 1 ma już tylko strumień kumulacyjny (przepływ hydrodynamiczny); przewaga AP wynika z twardego rdzenia (`Ammo.core`). */
export const resistPa = (material: Material, ammo: Ammo): number => {
  const effPenetration = 1 + (ammo.penetration - 1) * material.hardness;
  return ((material.penResistMPa ?? material.strengthJPerCm3) / Math.max(effPenetration, 0.05)) * 1e6;
};

/**
 * Rozstrzyga zderzenie pocisku z powierzchnią: stop / przebicie / rykoszet.
 * Czysta funkcja (poza rng) – cała fizyka penetracji siedzi tutaj.
 *
 * Drogę przez warstwę liczy `penetrate` (Poncelet z deformacją pocisku, koziołkowanie, przebicie cienkiej blachy).
 */
export function resolveImpact(
  bullet: BulletState,
  ammo: Ammo,
  hit: SurfaceHit,
  material: Material,
  rnd: () => number,
): ImpactResult {
  const speed = length(bullet.vel);
  const dir = normalize(bullet.vel);
  const eBefore = kineticEnergy(bullet.massKg, speed);

  const cosInc = Math.min(1, Math.max(0, -dot(dir, hit.normal)));
  const incidenceDeg = Math.acos(cosInc) / RAD;
  const grazingDeg = 90 - incidenceDeg;

  const radius = (ammo.diameterM / 2) * Math.sqrt(ammo.expansion);
  const baseResult = {
    energyBefore: eBefore,
    grazingAngleDeg: grazingDeg,
    tunnelRadius: radius,
  };

  // --- Rykoszet ---
  const critical = material.ricochetAngleDeg * ammo.ricochetFactor;
  if (grazingDeg < critical) {
    const p = 1 - grazingDeg / critical;
    if (rnd() < p) {
      const reflected = normalize(sub(dir, scale(hit.normal, 2 * dot(dir, hit.normal))));
      const retention = material.ricochetRetention * (0.5 + 0.5 * p);
      const eAfter = eBefore * retention;
      const vAfter = speedFromEnergy(bullet.massKg, eAfter);
      return {
        ...baseResult,
        outcome: "ricochet",
        velAfter: scale(perturb(reflected, 3 * RAD, rnd), vAfter),
        energyAfter: eAfter,
        energyDeposited: eBefore - eAfter,
        tunnelDepth: 0,
        entryCraterRadius: radius * (1 + material.brittleness),
        exitCraterRadius: 0,
      };
    }
  }

  // --- Penetracja ---
  const pen = penetrate(bullet, ammo, material, speed, hit.thickness);
  // Tunel ma średnicę zgrzybkowanego pocisku albo samego rdzenia.
  const holeR = (pen.after.diameterM / 2) * Math.sqrt(pen.after.stripped ? 1 : Math.max(ammo.expansion, pen.after.deform ?? 1));
  const entryCrater = holeR * (1 + 2 * material.brittleness);
  if (pen.vExit <= 0) {
    return {
      ...baseResult,
      tunnelRadius: holeR,
      outcome: "stop",
      velAfter: v3(),
      energyAfter: 0,
      energyDeposited: eBefore,
      tunnelDepth: pen.depthM,
      entryCraterRadius: entryCrater,
      exitCraterRadius: 0,
      bulletAfter: pen.after,
    };
  }
  const eAfter = kineticEnergy(pen.after.massKg, pen.vExit);
  const lossFraction = (eBefore - eAfter) / eBefore;
  const yawed = pen.after.yawed === true;
  // Odchylenie po przebiciu: rośnie z oddaną energią, a ukośne wejście (pocisk „zagryza się” w warstwę)
  // odchyla go mocniej. Nawet lekko osłabiony pocisk jest wytrącony z toru (stąd człon 0.5).
  const maxDeflection = material.deflectionDeg * RAD * (0.5 + lossFraction) * (1 + 1.5 * (1 - cosInc)) * (yawed ? 4 : 1);
  return {
    ...baseResult,
    tunnelRadius: holeR,
    outcome: "penetrate",
    velAfter: scale(perturb(dir, maxDeflection, rnd), pen.vExit),
    energyAfter: eAfter,
    energyDeposited: eBefore - eAfter,
    tunnelDepth: hit.thickness,
    entryCraterRadius: entryCrater,
    // Odprysk po stronie wyjścia rośnie z kruchością i ilością energii oddanej materiałowi.
    exitCraterRadius: holeR * (yawed ? 2.5 : 1) * (1 + 4 * material.brittleness * (0.3 + lossFraction)),
    bulletAfter: pen.after,
  };
}

/**
 * Średni przekrój walca (długość L, średnica d) obracającego się wokół osi poprzecznej, uśredniony po kącie:
 * A(θ) = L·d·|sin θ| + (π d²/4)·|cos θ|, średnia |sin| = średnia |cos| = 2/π.
 */
export function tumblingArea(lengthM: number, diameterM: number): number {
  return (2 / Math.PI) * (lengthM * diameterM + frontalArea(diameterM));
}

/** Wykładnik i granica grzybkowania: dopasowane jednym zestawem do piasku, betonu i stali (`tools/af7fit.ts`, docs/BALLISTICS.md „Deformacja pocisku”). */
export const DEFORM = { exponent: 1.3, max: 2.46 };
/** Gęstość żelatyny (kg/m³), w której zmierzono `Ammo.yawDepthM`: w innym ośrodku pocisk obraca się po tej samej masie na drodze. */
export const YAW_MEDIUM_DENSITY = 1030;

/** Mnożnik pola czoła miękkiego pocisku przy ciśnieniu wejścia p (Pa). */
export function deformFactor(pPa: number, deformMPa: number | undefined): number {
  return deformMPa === undefined ? 1 : Math.min(DEFORM.max, Math.max(1, (pPa / (deformMPa * 1e6)) ** DEFORM.exponent));
}

/** Gęstość miękkiego pocisku (ołów w płaszczu z miedzi), kg/m³. */
const BULLET_DENSITY = 10500;
/** Prędkość u, z jaką cel ustępuje przed odkształcalnym pociskiem (Tate 1967): ½ρ_p(v−u)² + Y = ½ρu² + S; 0, gdy cel nie ustępuje. */
export function interfaceSpeed(v: number, yPa: number, sPa: number, rho: number): number {
  const net = (u: number) => 0.5 * BULLET_DENSITY * (v - u) ** 2 + yPa - 0.5 * rho * u * u - sPa; // maleje z u
  if (net(0) <= 0) return 0;
  if (net(v) >= 0) return v;
  let lo = 0, hi = v;
  for (let i = 0; i < 30; i++) { const u = (lo + hi) / 2; if (net(u) > 0) lo = u; else hi = u; }
  return (lo + hi) / 2;
}

type PenBullet = Partial<Pick<BulletState, "mediumPathM" | "mediumEntryMs" | "yawed" | "fragmented" | "deform" | "stripped">> & Pick<BulletState, "massKg" | "diameterM">;
export interface Penetration {
  /** Droga w warstwie (m); równa grubości, gdy przebita. */
  depthM: number;
  /** Prędkość za warstwą; 0 = zatrzymany. */
  vExit: number;
  after: PenBullet;
}

/**
 * Droga pocisku przez warstwę grubości `thickness` (AF7, AF8). Wspólne dla gry, poziomów testowych i narzędzi.
 * 1. Ciśnienie na czole p = S + ½ρv² przy wejściu. Powyżej `deformMPa` miękki pocisk grzybkuje (pole ×`deformFactor`, nieodwracalnie),
 *    a z pocisku AP schodzi płaszcz i dalej idzie sam rdzeń.
 * 2. Poncelet z tym polem. W ośrodku `tumbles` pocisk o znanym `yawDepthM` obraca się bokiem po tej samej masie na drodze co w żelatynie i hamuje
 *    średnim przekrojem koziołkującego walca; przy prędkości wejścia ≥ `fragmentMs` łamie się na kanelurze (dalej leci `fragmentKeep` masy).
 * 3. Metal: praca przebicia blachy K·d·t². Liczy się łatwiejszy mechanizm (większa prędkość za warstwą). Cienka blacha nie grzybkuje pocisku.
 */
export function penetrate(bullet: PenBullet, ammo: Ammo, material: Material, speed: number, thickness: number): Penetration {
  const frac = material.solidFraction ?? 1, t = thickness * frac, rho = material.densityKgM3 / frac;
  const sPa = resistPa(material, ammo), dragC = material.penDragC ?? PONCELET_C;
  const p = sPa + 0.5 * rho * speed * speed;
  let m = bullet.massKg, d = bullet.diameterM, deform = bullet.deform ?? 1, stripped = bullet.stripped ?? false, v = speed;
  if (ammo.core && !stripped && ammo.deformMPa !== undefined && p > ammo.deformMPa * 1e6) {
    stripped = true; m = Math.min(m, ammo.core.massKg); d = ammo.core.diameterM;
  }
  if (!ammo.core && ammo.deformMPa !== undefined) {
    // Pocisk skraca się i rozpłaszcza na drodze t·(v−u)/u (Tate): w szybie 4 mm zdąży częściowo, o stal, która mu nie ustępuje, od razu.
    const u = interfaceSpeed(speed, ammo.deformMPa * 1e6, sPa, rho), used = u > 0 ? (t * (speed - u)) / u / d : 1;
    deform = Math.max(deform, 1 + (deformFactor(p, ammo.deformMPa) - 1) * Math.min(1, used));
  }
  const nose = frontalArea(d) * (stripped ? 1 : Math.max(ammo.expansion, deform));
  const after: PenBullet = { massKg: m, diameterM: d, deform, stripped };
  let depth = 0;
  const yaws = material.tumbles && ammo.yawDepthM !== undefined && !stripped;
  if (yaws) {
    const k = rho / YAW_MEDIUM_DENSITY, path0 = bullet.mediumPathM ?? 0, entry = bullet.mediumEntryMs ?? speed;
    let yawed = bullet.yawed ?? false, fragmented = bullet.fragmented ?? false;
    const tumbleA = Math.max(nose, tumblingArea(ammo.lengthM ?? 3.5 * d, d));
    // Odcinek 1: ostrzem do obrotu.
    if (!yawed) {
      const toYaw = Math.max(0, ammo.yawDepthM! - path0) / k, x = Math.min(t, toYaw), stop = penetrationStopDepth(m, nose, v, sPa, rho, dragC);
      depth = Math.min(x, stop);
      v = stop <= x ? 0 : penetrationExitSpeed(m, nose, v, sPa, rho, x, dragC);
      if (v > 0 && x >= toYaw) {
        yawed = true;
        if (!fragmented && ammo.fragmentMs !== undefined && entry >= ammo.fragmentMs) { fragmented = true; m *= ammo.fragmentKeep ?? 0.5; }
      }
    }
    // Odcinek 2: koziołkując, do końca warstwy.
    if (v > 0 && t > depth) {
      const left = t - depth, stop = penetrationStopDepth(m, tumbleA, v, sPa, rho, dragC);
      depth += Math.min(left, stop);
      v = stop <= left ? 0 : penetrationExitSpeed(m, tumbleA, v, sPa, rho, left, dragC);
    }
    Object.assign(after, { massKg: m, mediumPathM: path0 + depth * k, mediumEntryMs: entry, yawed, fragmented });
  } else {
    const stop = penetrationStopDepth(m, nose, v, sPa, rho, dragC);
    depth = Math.min(t, stop);
    v = stop <= t ? 0 : penetrationExitSpeed(m, nose, v, sPa, rho, t, dragC);
  }
  if (material.platePerfGPa !== undefined) {
    const e = kineticEnergy(bullet.massKg, speed) - material.platePerfGPa * 1e9 * bullet.diameterM * t * t;
    const vPlate = e > 0 ? speedFromEnergy(bullet.massKg, e) : 0;
    if (vPlate > 0 && kineticEnergy(bullet.massKg, vPlate) >= kineticEnergy(m, v)) return { depthM: thickness, vExit: vPlate, after: { massKg: bullet.massKg, diameterM: bullet.diameterM, deform: bullet.deform, stripped: bullet.stripped } };
  }
  return { depthM: depth / frac, vExit: v, after };
}

/** Maks. grubość (m), jaką pocisk przebije przy zadanej prędkości – narzędzie diagnostyczne. Blacha: większa z dróg obu mechanizmów. */
export function maxPenetrationDepth(ammo: Ammo, material: Material, speed: number): number {
  const deep = penetrate(ammo, ammo, material, speed, 1e3).depthM;
  if (material.platePerfGPa === undefined) return deep;
  const tPlate = Math.sqrt(kineticEnergy(ammo.massKg, speed) / (material.platePerfGPa * 1e9 * ammo.diameterM));
  return Math.max(deep, tPlate / (material.solidFraction ?? 1));
}
