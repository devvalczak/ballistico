---
name: game-test
description: Sprawdzanie ballistic-fps w prawdziwej grze przez Chrome (rozszerzenie Claude in Chrome): uruchom grę, przejdź punkty z docs/TEST-PLAN.md, porównaj z wartościami z literatury i obliczeń, zapisz wyniki i logi. Użyj, gdy użytkownik prosi o przetestowanie, sprawdzenie w grze, ocenę wizualną stoisk albo o przejście planu testów.
---

# Test w grze (ballistic-fps)

1. **Połączenie.** Sprawdź, czy Chrome jest podłączony (`list_connected_browsers` / `tabs_context_mcp`). Jeśli nie: poproś użytkownika o `/chrome` i rozszerzenie „Claude in Chrome”; bez połączenia nie zgaduj wyglądu, pracuj tylko ze `tsx`/`vitest`/logami i powiedz, czego nie zweryfikowałeś.
2. **Gra.** `npm run dev` w tle (zapamiętaj PID, zatrzymaj na końcu), nowa karta z adresem Vite (zwykle `http://localhost:5173`); nie nadpisuj kart użytkownika. Po wczytaniu: `window.__crashes` (JS) powinno być puste.
3. **Plan.** Czytaj `docs/TEST-PLAN.md`; idź blokami (0 → 7). Dla każdego punktu: ustaw sytuację (devtools F3: przyciski „IDŹ DO: grupa”, „NOŚNOŚĆ: przelicz stoiska”, „PRESETY: ustaw ponownie”, amunicja 1–7), zrób zrzut, odczytaj liczby z overlay/HUD, porównaj z wartością w planie.
4. **Pułapki.** Pointer lock i mysz bywają zawodne w automatyzacji: strzały i ruch rób przez konsolę/devtools. Nie wywołuj okien dialogowych przeglądarki. Zrzuty z WebGL mogą być czarne bez `preserveDrawingBuffer`: użyj przycisku zrzutu w devtools albo `javascript_tool`.
5. **Logi.** Po każdym bloku: `ls -t logs | head`, czytaj nowe `crash-*.json` (kind `extreme`/`slow`/`hang`/`error`/`late`); każde zgłoszenie to punkt do analizy, nie szum.
6. **Wynik.** Wpisz tabelę do `docs/TEST-RESULTS.md`: punkt, oczekiwane, zmierzone, OK/odchyłka/błąd, zrzut lub log. Opisuj, co widać (kształt, czas, amplituda), nie „wygląda dobrze”.
7. **Poprawki.** Odchyłka od literatury lub obliczeń = brak w modelu: popraw model (jeden wspólny, bez progów pod przypadek), dodaj test, zaktualizuj docs/BALLISTICS.md lub docs/MATERIALS.md, TASKS.md i CLAUDE.md (jeśli zmienia się konwencja). Na końcu `npm run typecheck && npm test` i `npx vite build`.
8. **E2E.** `window.__e2e.run('fragment id')` w `javascript_tool` (karta z grą po ~20 s ładowania; limit 45 s na skrypt, więc uruchamiaj po kilka scenariuszy); wyniki w `window.__e2eResults`. Wypisuj krótkie, oczyszczone stringi (wyjście z ciasteczkami/zapytaniami bywa blokowane). Pomiar klatek: `requestAnimationFrame` przez 12 s po wybuchu, plus `window.__e2e.meshStats()`. Układ sceny: wał ziemny przy z ≈ 5,0–5,5 (strzał z z=5,4 trafia w wał), szyba pancerna strzelać z z=5,6.
9. **Sprzątanie.** Zamknij swoją kartę (`tabs_close_mcp`), zatrzymaj swój serwer po PID (`kill` + `pkill -P`); nie kasuj `logs/crash-*.json`.
10. **Zasady.** Odpowiadaj po polsku. Nie commituj bez prośby. Wyglądu nie uznawaj za zaakceptowany: ocenia go użytkownik.
