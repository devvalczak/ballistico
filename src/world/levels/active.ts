import type { Params } from "../../core/levels/types";
import { sceneParams, levelById, LEVELS } from "./index";
import type { BuiltLevel } from "./types";

/**
 * Aktywny poziom testowy (baza „levels” w `world/maps.ts`): wybór poziomu, sceny i parametrów z panelu. `buildActiveLevel` buduje pole z tych
 * ustawień i zapamiętuje wynik (okna analizy, kamera), z których korzysta start symulacji.
 */
export interface ActiveLevel { levelId: string; sceneId: string; params: Params; built: BuiltLevel | null }
export const active: ActiveLevel = (() => {
  const l = LEVELS[0]!;
  const s = l.scenes[0]!;
  return { levelId: l.id, sceneId: s.id, params: sceneParams(l, s.id), built: null };
})();

export function setActive(levelId: string, sceneId: string, params: Params): void {
  active.levelId = levelId;
  active.sceneId = sceneId;
  active.params = params;
}
export function buildActiveLevel(): BuiltLevel {
  const l = levelById(active.levelId) ?? LEVELS[0]!;
  active.built = l.build(active.sceneId, active.params);
  return active.built;
}
