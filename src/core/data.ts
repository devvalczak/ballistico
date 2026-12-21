import ammoJson from "../../data/ammo.json";
import materialsJson from "../../data/materials.json";
import warheadsJson from "../../data/warheads.json";
import weaponsJson from "../../data/weapons.json";
import type { Ammo, Material, Warhead, Weapon } from "./types";

export const AMMO = ammoJson as Ammo[];
export const MATERIALS = materialsJson as Material[];
export const WEAPONS = weaponsJson as Weapon[];
export const WARHEADS = warheadsJson as Warhead[];

export const materialMap = (): Map<string, Material> => new Map(MATERIALS.map((m) => [m.id, m]));

export function getAmmo(id: string): Ammo {
  const a = AMMO.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown ammo: ${id}`);
  return a;
}

export function getMaterial(id: string): Material {
  const m = MATERIALS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown material: ${id}`);
  return m;
}

export function getWarhead(id: string): Warhead {
  const w = WARHEADS.find((x) => x.id === id);
  if (!w) throw new Error(`Unknown warhead: ${id}`);
  return w;
}

/** Odłamek obudowy głowicy odłamkowej jako amunicja (stal, nieregularny kawałek: duży opór, bez ekspansji). */
export function fragmentAmmo(warhead: Warhead): Ammo | null {
  if (!warhead.fragments) return null;
  const { count: _count, ...rest } = warhead.fragments;
  return { ...rest, id: `${warhead.id}_frag`, name: `${warhead.name}: odłamek`, caliber: "frag", type: "FMJ" };
}

/** Strumień kumulacyjny głowicy jako amunicja (do `simulateShot`: ten sam model penetracji co zwykły pocisk). */
export function jetAmmo(warhead: Warhead): Ammo | null {
  if (!warhead.jet) return null;
  return { ...warhead.jet, id: `${warhead.id}_jet`, name: `${warhead.name}: strumień`, caliber: "jet", type: "AP" };
}
