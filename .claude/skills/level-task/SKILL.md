---
name: level-task
description: Implementacja jednego poziomu testowego (levelu) w ballistic-fps wg docs/LEVELS.md: wzór teoretyczny, test, scena, formularz, wykres, e2e, dokumenty. Użyj przy zadaniach z TASKS.md (otwarte: „Poziomy testowe: rozjazdy” i „Metodyka poziomów” w audycie; zrobione: archiwum „Kolejka poziomów testowych”).
---

# Poziom testowy (ballistic-fps)

Spec: docs/LEVELS.md (decyzje domyślne, architektura, spec poziomu Lx). Kolejność obowiązuje.
1. Przeczytaj docs/LEVELS.md (decyzje, wymagania wspólne, spec poziomu) i docs/FEATURES.md.
2. **Teoria najpierw:** czysta funkcja w `src/core/levels/<id>.ts` + test `tests/levels-<id>.test.ts` z wartością z literatury/obliczenia ręcznego. `src/core` bez DOM, Three, `Math.random`, `Date.now`.
3. **Scena i obciążenie:** `src/world/levels/<id>.ts` przez wspólne klocki `elements.ts`; ta sama analiza (`core/section.ts`, `world/structure.ts`), żadnych progów pod poziom. Gdy pomiar odbiega od teorii: napraw model albo zapisz brak w TASKS.md; nie dopasowuj wykresu.
4. **Test symulacji:** headless (tsx/vitest) pomiar vs teoria w tolerancji.
5. **UI:** wpis w rejestrze poziomów (panel, formularz z `ParamSpec`, tekst „co testujemy”, wykres, Enter/R). Nowy etap pętli w `guard`.
6. **e2e:** scenariusz `level-<id>` w `src/e2e/scenarios.ts`; w Chrome tylko jeśli rozszerzenie połączone (skill `game-test`), inaczej zapisz „niesprawdzone w grze”.
7. **Weryfikacja:** `npm run typecheck && npm test && npx vite build`.
8. **Dokumenty:** docs/FEATURES.md (wiersz poziomu ⬜→✅), docs/LEVELS.md (odchylenia), docs/TEST-RESULTS.md, TASKS.md (odhacz uczciwie), CLAUDE.md (jeśli zmienia się konwencja, moduł lub klawisz).
9. Commit na gałęzi `levels` (jeden na poziom), bez pushowania. Niezrobionego celu nie zaokrąglaj w górę.
