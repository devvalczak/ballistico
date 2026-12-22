import type { Params, ParamSpec } from "../../core/levels/types";
import { L1 } from "./l1";
import { L2 } from "./l2";
import { L3 } from "./l3";
import { L4 } from "./l4";
import { L5 } from "./l5";
import { L6 } from "./l6";
import { L7 } from "./l7";
import { L8 } from "./l8";
import { L9 } from "./l9";
import { L10 } from "./l10";
import { L11 } from "./l11";
import { L12 } from "./l12";
import { L13 } from "./l13";
import { L14 } from "./l14";
import { L15 } from "./l15";
import { L16 } from "./l16";
import { L17 } from "./l17";
import type { BuiltLevel, LevelDef } from "./types";

/** Rejestr poziomów testowych (docs/LEVELS.md). Nowy poziom dopisz do `LEVELS` i do docs/FEATURES.md. */
export const LEVELS: LevelDef[] = [L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11, L12, L13, L14, L15, L16, L17];
export const levelById = (id: string): LevelDef | undefined => LEVELS.find((l) => l.id === id);

/** Parametry startowe sceny: domyślne z formularza nadpisane predefiniowanymi wartościami sceny. */
export function sceneParams(level: LevelDef, sceneId: string): Params {
  const out: Params = {};
  for (const s of level.params(sceneId)) out[s.id] = s.def;
  const sc = level.scenes.find((s) => s.id === sceneId);
  if (sc?.preset) Object.assign(out, sc.preset);
  return out;
}
export type { BuiltLevel, LevelDef, ParamSpec };
