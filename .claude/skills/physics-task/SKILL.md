---
name: physics-task
description: Dodawanie lub poprawianie modelu fizyki w ballistic-fps (materiały, nośność, ogień, balistyka, udar) według ustalonego trybu: literatura, test z wartością z literatury, implementacja we wspólnym modelu, stoisko, Chrome, weryfikacja, e2e, dokumenty. Użyj przy zadaniach z TASKS.md dotyczących modelu fizycznego.
---

# Zadanie fizyki (ballistic-fps)

Kolejność obowiązuje; nie pomijaj kroków bez powodu zapisanego w TASKS.md.
1. **Literatura.** Wzór i dane z normy/książki (WebSearch, potem otwarcie dokumentu); pobierz źródło do `docs/sources/` i dopisz wpis w docs/SOURCES.md (zasady w CLAUDE.md, „Źródła zewnętrzne”), a w docs/MATERIALS.md lub docs/BALLISTICS.md odwołaj się do tego wpisu.
2. **Test najpierw.** `tests/*.test.ts` z wartością z literatury (tolerancja uzasadniona). `src/core` czyste: bez DOM, Three, Rapier, `Math.random`, `Date.now`; losowość przez `rng`.
3. **Implementacja we wspólnym modelu** (CLAUDE.md „Jeden wspólny model”): bez progów i wyjątków pod przypadek; balans w `data/*.json` (nowe materiały/amunicję dopisuj na końcu, indeks = pozycja + 1). Gdy wynik odbiega od rzeczywistości, szukaj braku w modelu.
4. **Diagnostyka.** Nowy etap pętli w `guard`, zdarzenia przez `note`, wartości spoza zakresu przez `extreme`.
5. **Stoisko testowe** w devtools (F3) z oczekiwanym wynikiem znanym z rzeczywistości.
6. **Chrome** (skill `game-test`): pomiar liczb, logi `logs/crash-*.json` (filtruj po czasie, nie kasuj). Wygląd ocenia użytkownik.
7. **Weryfikacja:** `npm run typecheck && npm test && npx vite build`.
8. **Scenariusz e2e** w `src/e2e/scenarios.ts` (porównanie z literaturą) i uruchomienie w Chrome.
9. **Dokumenty:** docs/MATERIALS.md / BALLISTICS.md, docs/TEST-RESULTS.md, TASKS.md (uczciwie: co zrobione, co otwarte), CLAUDE.md jeśli zmienia się konwencja.
10. Bez commitów i pushy bez prośby. Niezrobionego celu (np. wydajności) nie zaokrąglaj w górę.
