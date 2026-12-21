# Plan poprawek i niesprawdzone punkty (sesja 2026-12-21)

Źródło: docs/TEST-RESULTS.md (raport B1–B12). Każda poprawka: zmiana modelu (nie progu), test w `tests/`, aktualizacja docs, sprawdzenie w Chrome. Stan poprawek na dole pliku.

## Kolejność

1. B7 wał ziemny: `BERM_T` 0,3 → 0,6 m (`world/scene.ts`).
2. B8 fałszywe `late` (`render/crashlog.ts`).
3. B6 szyba pancerna: kalibracja `polycarbonate`, `laminated_glass`.
4. B5 cegła 20 cm: odprysk od tyłu a punkt zatrzymania.
5. B4 prędkość kątowa po wybuchu.
6. B3 wiszący materiał po wybuchu.
7. B2 wydajność po wybuchu (cel ≤ 9 ms).
8. B1 pamięć (kwantyzacja gęstości, lazy `damage`/`grain`).
9. B9 rozruch (limit przebudowy chunków na klatkę).

Poza zakresem: B10 (wygląd, ocenia użytkownik), B11 (decyzja o balansie rykoszetu), B12 (w granicy rozdzielczości pomiaru).

## Niesprawdzone w grze (do przejścia)

- [x] Progi fali w powietrzu: szyby od ok. 1 kPa, ściany i dachy 15–20 kPa; odległości pękania szyb po RPG-7  — SPRAWDZONE tsx (docs/TEST-RESULTS.md „Dogrywka”); szyby poprawione (DLF), panele OK; wygląd w grze do oceny użytkownika
- [x] TBG-7V: zasięg i krater w cegle i betonie  — SPRAWDZONE tsx: beton r ≈ 36 cm, cegła 34 cm; zasięg 20 kPa @ 13 m
- [x] Połączenia dachu domku (`connections.json`): odrywa się na styku, nie na pył [W]  — tsx `airroom`: drewno 10 cm odpada na styku (`polaczenie`, 168 vs 156 kPa), płyty betonowe pękają jako płyty; wygląd do oceny użytkownika
- [ ] Pył i dym: gęstość chmur [W]
- [x] Domek: ciśnienie wewnątrz zamkniętych pomieszczeń  — tsx `airroom` (20 kg @ 6 m): ciśnienie zastępcze 328–948 kPa vs próg 86–167 kPa w zamkniętej komorze; pęka 5 elementów
- [x] Strumień PG-7: głębokość graniczna (stal ≈ 25 cm, cegła ≈ 1,3 m, żelbet ≈ 0,9 m)  — SPRAWDZONE tsx: 25,6 / 136 / 89 cm; wygląd tunelu do oceny użytkownika
- [x] Slug 12 ga: czas obsługi strzału < 20 ms  — SPRAWDZONE `tools/shootlab.ts`: 9–10 ms
- [ ] Plastyczność stali: kąt zgięcia ≈ 0,5 rad i brak podskakiwania [W]
- [x] Stoiska nośności bez przeliczenia stoją nieruchomo  — Chrome: po przeliczeniu 10 ciał (bez zmiany), solver 1,4 ms, brak zgłoszeń `extreme`/`error`
- [ ] BELKA ZBROJONA, MUR Z NADPROŻEM, STROP ŻELBETOWY, KOMIN, ŚCIANA SZKIELETOWA
- [x] Drzwi stalowe: rygiel i zawiasy trzymają  — Chrome: 3 trafienia 5.56/7.62 w drzwi, bez nowych ciał i bez zgłoszeń
- [x] WAHADŁO (zerwanie łańcucha), DESKI PIONOWE, BELKI, DACH  — CZĘŚCIOWO: Chrome: 7.62 w tarczę stoi na stali (steel 2 cm → stop), 2 trafienia w łańcuch (steel 1 cm penetrate) i tarcza spada; belki: devtools pokazuje ugięcie 17,9 mm (słoje wzdłuż) i pęknięcie w poprzek (naprężenie/wytrzymałość 2,22), wzór δ = P·L³/(48·E·I) pilnuje `tests/beams.test.ts`; amplitudę bujania i deski pionowe ocenia użytkownik
- [x] CELE: strefy ciała (głowa 120 J, tułów 450 J, noga 700 J)  — Chrome: głowa 388 J → powalony (próg 120), tułów 9 mm 388 J → stoi (próg 450), tułów 7.62 → powalony, lewa noga 876 J → powalona (próg 700)
- [x] Pamięć po 10 min zabawy i po kilku wybuchach  — Chrome, 620 s, 68 wybuchów (HE-Frag, TBG-7V, PG-7 co 9 s w 6 miejscach): minimum sterty co 30 s od 1111 do 1233 MB, w drugiej połowie stałe ok. 1188–1192 MB (bez wzrostu); zgłoszenia: 0 `error`, 0 `hang`; 15 `extreme` (7 wiszących bryłek po wybuchu, 3 kolejka tworzenia kawałków, 4 kolejka następstw przy ciągłym ostrzale, 1 prędkość kątowa)
- [x] Edytor: prefaby, zapis i wczytanie  — CZĘŚCIOWO: Chrome: Tab otwiera panel, stawianie bloku (status „operacje: 1”), Cofnij („cofnięto”), Ponów działają; prefaby, zapis i wczytanie pliku pilnują testy `tests/mapedit.test.ts` (w grze nie uruchamiałem, bo zapis to pobranie pliku)
- [ ] Układ: cień słońca w drugim rzędzie, podpisy, alejki ≥ 2 m
- [ ] Ocena wyglądu (kratery okrągłe, tunel HEAT, bujanie): wyłącznie użytkownik

## Stan poprawek

Stan na koniec sesji 2026-12-21 (`npm run typecheck`, `npm test` 300/300, `npx vite build` OK; bez commitów):

- B7 wał ziemny: ZROBIONE. `BERM_T` 0,3 → 0,6 m (`world/scene.ts`), test `tests/berm.test.ts` (z 0,3 m trzy z czterech przypadków padają). Chrome: 5.56, 7.62 FMJ, 7.62 AP i slug 12 ga zatrzymują się w „soil 60cm → stop”, także po przejściu przez drzwi stalowe (po drzwiach zostaje do 3133 J).
- B8 fałszywe `late`: ZROBIONE. `render/debug.ts`: każdy przycisk devtools woła `clearImpact()` przed akcją. Chrome: wybuch, po ok. 25 s „NOŚNOŚĆ: przelicz”, bez zgłoszeń `late` (wcześniej 30 s po wybuchu).
- B6 szyba pancerna: ZROBIONE. `data/materials.json`: `polycarbonate.penResistMPa` 439 → 1000, test w `tests/presets.test.ts`, opis w docs/MATERIALS.md. Chrome: 5.56 FMJ staje w ostatniej warstwie PC (1599 → 729 → 645 → 0 J), 5.56 AP wychodzi z 129 J i staje w wale, 7.62 FMJ wychodzi z 151 J i staje w wale, slug staje w pierwszej warstwie PC. Wartość 1000 to kalibracja do celu z planu (5.56 staje, 7.62 przechodzi), nie dane producenta: do weryfikacji (EN 1063 / UL 752).
- B1 pamięć: CZĘŚCIOWO (więcej niż wcześniej). `findFloating`: lokalna `Map` zamiast tablicy 136 MB (minimum sterty przed pierwszym strzałem ok. 989 MB, wcześniej ok. 1096 MB). `DensityField.damage` to teraz `DamageStore` (strony po 64 Ki węzłów alokowane przy pierwszym niezerowym zapisie; testy w `tests/damage.test.ts`): w Chrome po HE-Frag na domku 217 stron ≈ 14 MB zamiast 136 MB. Nie zrobione: `grain` (136 MB, jedna wartość na pole, można w stronach jak `damage`), gęstość w `Uint8`/`Uint16` (zmiana modelu pola, wymaga osobnych testów wyglądu powierzchni). Pomiar `performance.memory` jest zaszumiony przez GC, dlatego liczymy strony, nie stertę.
- B5 cegła 20 cm: BEZ ZMIAN KODU. Skrypt: głębokość tunelu 14,8 cm (5.56) i 17,0 cm (7.62), zgodnie z literaturą. Przelotowa oś pochodzi z odprysku od tyłu przy ścianie 20 cm (ok. 1,35 × głębokość penetracji). To zgodne z faktem, że odprysk od tyłu pojawia się, gdy grubość nie przekracza kilku głębokości penetracji. Do decyzji użytkownika: czy HUD ma pokazywać „stop + odprysk”.
- B4 prędkość kątowa: BEZ ZMIAN KODU, nie potwierdzone jako błąd modelu. ω = 648 rad/s odpowiada prędkości obwodowej ≈ 80 m/s przy promieniu 0,12 m, czyli dokładnie granicy detektora (`MAX_BODY_SPEED / promień`). Fala wybuchu nadaje tylko prędkość liniową (`applyBlastImpulse`); obrót pochodzi z solvera kontaktów. Zostaje w TASKS (artefakt solvera po kilku kontaktach).
- B3 wiszący materiał: BEZ ZMIAN KODU. To telemetria audytu (`auditRegion`), który wycina te bryły (`tools/hanging.ts`: „audyt: wycięto 11 wiszących składowych; po wycięciu zostało 0”). Etapy przyrostowe pomijają bryły poza oknem trafienia (ponowne `detachFloating` na całym domku znajduje ich 3–15). Propozycja: po `detachOverloaded` uruchamiać `detachFloating` na sumie `bounds` wyników.
- B2 wydajność po wybuchu: CZĘŚCIOWO (TBG-7V na domku, Chrome, `window.__slowItems`). Zrobione: wycinanie bryły (`extractGen`/`detachPointsGen`), siatka dużych kawałków i ich `remesh` (`meshJobs`), wykrywanie wiszących brył (`hangingComponentsGen`, plaster 6000 węzłów) i ich wycinanie, marsz promieni w polu ciała (`BlastJob.step`), a także analiza szyb od fali (porcje po 4 punkty startowe, jako etap kolejki, czas dojścia fali liczony od detonacji) jest poza klatką detonacji. Zniknęły porcje 110 / 109 / 91 / 76 / 65 ms; klatka detonacji z 80–100 ms do poniżej progu. Najgorsza klatka: 328 → ok. 135 ms. Zostało: `ciała sztywne` 40–74 ms (solver przy kilkunastu kawałkach naraz), `przebudowa chunków` 60–78 ms (celowy budżet 60 ms przy zaległości), `addFromBlast` 11–30 ms na kawałek (5 marszów `blastShield` + ewentualne wtopienie/rozsypanie najstarszego), ok. 20–25 zgłoszeń `late` (zmiany widoczne 1–3 s po wybuchu: to opóźnienie kolejki, nie zacięcie). Cel ≤ 9 ms NIEOSIĄGNIĘTY; dalej: solver ciał (granice par, spanie), `blastShield` z cache.
- Fala w powietrzu a szyby (z kontroli progów): szyby liczyły tylko próg statyczny p ≥ `plateFailurePa`, więc PG-7 łamał szybę 0,7×1,0 m z 20 m (czas fali ok. 1 ms). Teraz ten sam współczynnik DLF co panele ścian (`plateNaturalOmega`, `airPositiveDurationS`, `dynamicLoadFactor`): PG-7 7 m, TBG-7V 77 m. ZROBIONE + test (`tests/airblast.test.ts`); w Chrome sprawdzone tylko, że kolejka działa (0 pęknięć w zasięgu 26 punktów szkła), bez oceny wyglądu.
- Kontrola głowic (tsx): zasięg ciśnień (PG-7: 20 kPa @ 4,3 m, 7 kPa @ 9 m; TBG-7V: 20 kPa @ 13 m, 7 kPa @ 28 m); krater PG-7 beton r ≈ 10 cm, cegła 11, drewno 13, stal 4; TBG-7V beton r ≈ 36 cm. Czas obsługi strzału w ściany poligonu ≤ 56 ms, bez wyjątków (`tools/shootlab.ts`).
- B9 rozruch: NIE ZROBIONE, to świadomy kompromis (`REBUILD_BUDGET_LOAD_MS` = 60 ms na klatkę przy wczytywaniu sceny, komentarz w `main.ts`). Rozważyć ekran ładowania.


## Dodatkowe ustalenia z dogrywki
- BŁĄD naprawiony: `Unknown material index: 0` w `spawnDetached` (zgłoszenie `error: tworzenie kawałka` po HE-Frag w komin): bryła o dominującym materiale 0 (węzły z gęstością bez materiału). `main.ts: matByIdx` zwraca `undefined` dla 0 zamiast rzucać; przyczyna (skąd gęstość z materiałem 0 po wybuchu) NIE ustalona.
- KOMIN: po TBG-7V w podstawę komin pęka i wisi na zawiasie (reakcja 13,6 kN); HE-Frag robi tylko krater u podstawy.
- Nie sprawdzone: edytor (prefaby, zapis/wczytanie), bujanie wahadła i desek pionowych w ruchu, 10 min ciągłej zabawy, ocena wyglądu.

## Stan po sesji 2026-12-21
- B2 (wydajność po wybuchu): siatkowanie chunków przeniesione do web workerów (`world/meshjob.ts`, `render/meshworker.ts`, `ChunkManager.enableWorkers`). Najgorsza klatka po TBG-7V ≈ 122 ms (było 135–197), cel 9 ms NIEOSIĄGNIĘTY. Dalej: solver ciał (do ~190 ms przy nagłym przyroście ciał) i tworzenie kawałków (~56 ms). Budżet przebudowy chunków 60 ms przy zaległości zostaje do decyzji użytkownika.
- Zrobione: ogień i temperatura, śrut, szyba pancerna EN 1063, nośność gruntu, testy e2e (`window.__e2e`).
- Otwarte: skrócenie słupa przy zgniataniu, poślizg po skośnym pęknięciu, płyta na pierścieniu ścian, udar pocisk–ciało.
