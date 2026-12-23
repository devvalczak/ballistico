# Plan testów w grze

Cel sesji: przejść w prawdziwej grze (Chrome, `npm run dev`) wszystko, co jest zaimplementowane, i porównać z wartościami z literatury (tabela w docs/BALLISTICS.md „Kalibracja do danych z literatury”) oraz z obliczeniami ręcznymi przy stoiskach (docs/MATERIALS.md). Dotąd nic z tego nie było oglądane przez Claude'a (rozszerzenie Chrome było niepodłączone); wygląd zawsze ocenia też użytkownik. Skill `game-test` opisuje sposób pracy.

Oznaczenia: **[L]** wartość z literatury, **[R]** obliczenie ręczne (test w `tests/` ją pilnuje), **[W]** ocena wizualna (opisz, co widać, nie „ok”). Wynik każdego punktu: OK / odchyłka (liczba) / błąd (log). Wpisuj wyniki do `docs/TEST-RESULTS.md` (data, punkt, wynik, zrzut lub log).

## 0. Przygotowanie
- [ ] `npm run dev`, otwórz stronę w nowej karcie, F3 (devtools), sprawdź, że `window.__crashes` jest puste.
- [ ] Pomiar bazowy: HUD/F3 (FPS, najgorsza klatka, sterta JS). Pole sceny 1800×144×526 komórek (136 M): zapisz `heapMB` po starcie (limit: patrz docs/TEST-PLAN „Pamięć”).
- [ ] Po każdym bloku: `logs/crash-*.json` (kinds: `extreme`, `slow`, `hang`, `error`, `late`); każde zgłoszenie = punkt do analizy.
- [ ] Sterowanie: pointer lock bywa zawodny w automatyzacji; ruch kamery i strzały można robić z konsoli/devtools (przyciski „IDŹ DO: grupa”, wybór amunicji 1–7).

## 1. Balistyka: penetracja [L]
Ściany BETON 30 cm, CEGŁA 20 cm, DREWNO 10 cm, STAL 5 cm, worki z piaskiem (grupa OSŁONY I OTWORY). Strzał prostopadły, głębokość zatrzymania z overlay debug (punkty trafień, energia resztkowa).
- [ ] Beton: 9 mm ≈ 1,0 cm, 5.56 ≈ 5,5 cm, 7.62 ≈ 7 cm (FM 90-10: 5 cm zatrzymuje 5.56).
- [ ] Cegła: 9 mm ≈ 3,9 cm, 5.56 ≈ 14,8 cm, 7.62 ≈ 17,1 cm (7.62 przebija 20 cm? tak wg Metropolis przy 90°).
- [ ] Drewno: 9 mm ≈ 10,8 cm, 5.56 ≈ 42,7 cm, 7.62 ≈ 50 cm (ściana 10 cm jest przebijana przez 5.56 i 7.62).
- [ ] Piasek/worki: 9 mm ≈ 22 cm, 5.56 ≈ 43 cm, 7.62 ≈ 52 cm.
- [ ] Rykoszet pod małym kątem (cegła 5.56 pod 45° nie przebija), kierunek odprysku, kratery okrągłe (nie „kwadratowe”), wygląd kratera HEAT na cegle i betonie [W].
- [ ] Strumień PG-7 (HEAT): stal ≈ 25 cm, cegła ≈ 1,3 m, żelbet ≈ 0,9 m [L]; wygląd tunelu.
- [ ] Śrut/slug 12 ga: obsługa strzału < 20 ms (shootlab).

## 2. Wybuchy i fala [L][W]
Stoisko WYBUCHY (domek, osłona, skrzynie), RPG-7 (grupa 4), HE-Frag, termobaryczna.
- [ ] Szyby pękają od ok. 1 kPa, lekkie uszkodzenia 3 kPa, domy 7 kPa, ściany i dachy 15–20 kPa, wszystko bez zbrojenia 70 kPa (progi TNO): sprawdź, czy odległości pękania szyb nie są przesadzone (użytkownik już raz uznał PG-7 za przesadzone).
- [ ] TBG-7V ≈ 5,5 kg TNT: zasięg i krater w cegle/betonie; krater gładki, bez „kwadratów”.
- [ ] Domek: ściany z zaprawy, dach drewniany, przegroda; fala łamie ściany, strop, dach; ciśnienie wewnątrz zamkniętego pomieszczenia (otwory z szyb i złamanych paneli).
- [ ] Połączenia: dach odrywa się na styku (`connections.json`), nie rozsypuje się na pyły [W].
- [ ] Pył i dym: gęstość chmur, brak wiszących brył 2,5 s po wybuchu (audyt `hangingComponents`); sprzątanie sceny.
- [ ] Wydajność: najgorsza klatka po wybuchu w domek ≤ 9 ms (front ≤ 6,5 ms), brak `late` > 0,2 s.

## 3. Nośność: grupa NOŚNOŚĆ I MECHANIKA [R]
Devtools: „IDŹ DO: GRUPA: NOŚNOŚĆ…”, potem „NOŚNOŚĆ: przelicz stoiska” (stoiska ważą się same ciężarem klocków).
- [ ] ŚCISK I WYBOCZENIE (klocek 1 t): drewno 0,5 m trzyma (ok. 11–14%), PVC 2,2 m wybacza się (Pcr 6,4 kN < 9,8 kN, ratio ≈ 1,5; tryb `buckle`), beton trzyma, wełna zgniata się (≈ 30×). [W]: PVC wygina się w bok, nie skraca.
- [ ] ZGINANIE NA DWÓCH PODPORACH (2 × 600 kg): drewno płasko pęka w środku rozpiętości (ratio ≈ 1,2), na krawędzi trzyma (0,23), beton pęka (≈ 3,5×), stal trzyma.
- [ ] WSPORNIKI: drewno wzdłuż włókien trzyma (0,43), w poprzek pęka (6×), beton pęka (≈ 2×), stal trzyma.
- [ ] ROZCIĄGANIE I STYKI (2 t): pręty drewniane i PVC odpadają na styku z betonem (ratio ≈ 9 / 4,4), pręt betonowy trzyma.
- [ ] PLASTYCZNOŚĆ STALI: 0,5 t trzyma, 1,25 t zgina się trwale o ok. 0,5 rad (28°) i zostaje na przegubie, 2,6 t załamuje się i spada. [W]: czas i amplituda ugięcia, brak podskakiwania.
- [ ] Wszystkie pięć stoisk bez przeliczenia stoi nieruchomo (nic nie odpada samo).

## 4. Presety: grupy OSŁONY I OTWORY, KONSTRUKCJE
- [ ] OKNO (szyby drewno/PVC), SZYBA PANCERNA (szkło/poliwęglan), DRZWI STALOWE (blacha 1 mm + wełna, rygiel), SAMOCHÓD, WORKI Z PIASKIEM: strzał i wybuch; rygiel i zawiasy trzymają, szyba pancerna zatrzymuje 5.56.
- [ ] BELKA ZBROJONA: lewa (beton) pęka po trafieniu, prawa wisi na zbrojeniu; MUR Z NADPROŻEM: nadproże żelbetowe trzyma otwór, bez niego cegły spadają; STROP ŻELBETOWY: wysadź podporę; KOMIN: po wybiciu podstawy przewraca się (ok. 1,4 t); ŚCIANA SZKIELETOWA: warstwy.
- [ ] „PRESETY: ustaw ponownie” przywraca wszystkie stoiska w nowym układzie (wał za pierwszym rzędem, brak resztek w alejkach).

## 5. Stare stoiska
- [ ] SŁUPY (podetnij głowicę), WAHADŁO (zerwanie łańcucha ogniwo po ogniwie), BELKI (deski wzdłuż/w poprzek, K dokłada kostkę; ugięcie δ = P·L³/(48·E·I)), DESKI PIONOWE (słoje pionowe/poziome, kołysanie), UDAR (słup 3 m z 2 m na płot: słup pęka, płot uszkodzony), GRUZ (tor pocisku w locie), SZKŁO (zwykłe, hartowane, klejone), STOS (koszt solvera), CELE (głowa 120 J, tułów 450 J, noga 700 J), DACH.
- [ ] **Regresja po naprawie sprężyny zawiasu**: szyjki (deski, kawałki na zawiasie) mogą pękać wcześniej niż dawniej; oceń [W] wygląd bujania (czas, amplituda) i czy nic nie pęka od samego ciężaru.

## 6. Układ sceny i devtools [W]
- [ ] Trzy grupy za domkiem (3×2), podpisy stoisk i grup czytelne, alejki ≥ 2 m, przyciski „IDŹ DO” ustawiają kamerę przed grupą, cień słońca pokrywa całą scenę (zwłaszcza drugi rząd).
- [ ] Wał za pierwszym rzędem zatrzymuje pociski; strzał w pierwszy rząd nie uszkadza drugiego.
- [ ] Pamięć: sterta JS po 10 min zabawy i po kilku wybuchach (cel: bez wzrostu > 250 MB/s i poniżej 1500 MB; jeśli przekroczy, zmniejszyć głębokość układu, patrz TASKS).
- [ ] Edytor (Tab): stawianie, cofanie, prefaby, zapis/wczytanie; scena „Ulica” i „Płaszczyzna”.

## 7. Wynik sesji
Po sesji: `docs/TEST-RESULTS.md` (tabela punktów), poprawki w modelu (nie w progach), nowe testy dla każdego błędu, aktualizacja TASKS.md. Odchyłki od literatury > 30% to zadanie kalibracyjne (`tools/ponceletfit.ts`, `tools/penresist.ts`).
