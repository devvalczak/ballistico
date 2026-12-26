# Wyniki testów w grze

Sesja 2026-12-21, Chrome (Claude in Chrome), `npm run dev` na porcie 5174 (5173 był zajęty). Plan: docs/TEST-PLAN.md.

## 0. Przygotowanie

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Start gry, `window.__crashes` puste | 0 zgłoszeń | 12 po ~8 s, potem 14: 8 × `slow`, 6 × `frame`, 0 × `error`/`hang`/`extreme`/`late` | odchyłka |
| Rozruch (budowa 2013 chunków) | klatki ≤ 50 ms | przebudowa chunków 57–70 ms, render 172 ms, klatka 272 ms, FPS 12 | odchyłka (tylko rozruch) |
| Po zakończeniu budowy chunków | najgorsza klatka ≤ 8,3 ms (120 Hz) | FPS 60 (limit karty), najgorsza klatka 17,5 ms, `render()` 2,3 ms CPU, 709 wywołań rysowania, 264 632 trójkątów | odchyłka: 17,5 ms > 8,3 ms |
| Sterta JS po starcie | < 1500 MB | 1096 MB tuż po starcie, 1195 MB po ok. 30 s (limit przeglądarki 4192 MB) | OK, ale rośnie ~100 MB w 30 s w bezruchu: do sprawdzenia |
| Pole sceny | 1800×144×526 | 1800×144×526 (136,3 mln komórek, 2,5 cm) | OK |

Uwagi:
- Zgłoszenia z rozruchu to zacięcia przy pierwszej przebudowie chunków i renderze; nie ma wyjątków.
- `logs/` zawiera 1003 pliki z wcześniejszych sesji; od tej sesji 14 nowych (`crash-2026-12-21T18-27-*`).
- Nie zmierzono jeszcze, czy 17,5 ms to stan ustalony, czy kolejny skok; wymaga pomiaru w dłuższym oknie.

## 1. Balistyka: penetracja (częściowo)

Metoda: strzał z konsoli (`__game.setAmmo/shoot`, kamera 1,5 m przed ścianą, y = 1,6 m, prostopadle), po 1,8 s profil gęstości wzdłuż osi strzału (`field.sample`, krok 1,25 cm, próg 0,5). Głębokość = odległość od pierwotnej powierzchni (z = 3,49 m) do pierwszej komórki stałej. Dokładność ok. ±1,3 cm, a `sample` jest wygładzone, więc to oszacowanie, nie pomiar.

| Punkt | Oczekiwane [L] | Zmierzone | Wynik |
|---|---|---|---|
| Beton 30 cm, 9 mm | ≈ 1,0 cm | ≈ 2,5 cm (HUD: stop) | odchyłka (+1,5 cm; w granicach rozdzielczości pomiaru ×2) |
| Beton 30 cm, 5.56 | ≈ 5,5 cm | ≈ 5,0 cm (stop) | OK (−9%) |
| Beton 30 cm, 7.62 | ≈ 7 cm | ≈ 6,2 cm (stop) | OK (−11%) |
| Cegła 20 cm, 9 mm | ≈ 3,9 cm | krater z przodu ≈ 5 cm, z tyłu ubytek ≈ 1,3 cm (stop) | odchyłka (+1,1 cm) |
| Cegła 20 cm, 5.56 | ≈ 14,8 cm | HUD: „stop (0 J)”, ale oś strzału pusta na całej grubości 20 cm | **niejasne**: sprzeczność HUD vs pole |
| Cegła 20 cm, 7.62 | ≈ 17,1 cm | jak wyżej | **niejasne** |
| Drewno 10 cm, 5.56 / 7.62 | przebija | „penetrate”, 5.56 zostaje 1014 J | OK |
| Drewno 10 cm, 9 mm | ≈ 10,8 cm (granica) | „penetrate”, zostaje 28 J, potem stop w gruncie 52 cm | OK (granica) |
| Stal 5 cm | brak wartości w planie | wszystkie trzy: stop (0 J) | brak odniesienia |

Wizualnie [W]: na froncie betonu, cegły i drewna widać małe, ciemne otwory (po 3 na ścianę), bez „kwadratowych” kraterów. Tyłu cegły nie dało się ocenić (cień, zbyt ciemno).

Do wyjaśnienia (cegła 5.56 i 7.62): albo odprysk od tyłu (`world/blast.ts` / model odprysku) łączy krater z tyłu z kanałem i oś jest pusta mimo „stop”, albo pomiar jest zawyżony wygładzeniem `sample`. Do sprawdzenia: zrzut stanu (`inspectSolid`) lub profil `tools/penresist.ts` dla cegły.

Dalsze punkty bloku 1:

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Worki z piaskiem, 5.56 | ≈ 43 cm | 38 cm (płótno 2 + piasek 17 + płótno 2 + piasek 15 + płótno 2), zatrzymany | OK (−12%) |
| Worki z piaskiem, 7.62 | ≈ 52 cm | 39 cm, zatrzymany z 79 J zapasu w ostatniej warstwie | odchyłka −25% (mur worków ma tylko ok. 39 cm) |
| Worki z piaskiem, 9 mm | ≈ 22 cm | zatrzymany w pierwszej warstwie („fabric 40 cm”) | OK (zatrzymany) |
| Cegła pod 45°, 5.56 / 7.62 / 9 mm | 5.56 nie przebija | wszystkie: „brick 28 cm → stop” (droga 20 cm / cos 45° = 28 cm) | OK; rykoszetu nie było (kąt ślizgowy 45° > 8° w modelu) |
| Rykoszet, beton, 80°, 75°, 65° od normalnej | brak rykoszetu przy małym kącie ślizgowym > 10° | stop za każdym razem | zgodne z parametrem `ricochetAngleDeg` = 10° (patrz uwaga) |
| Rykoszet, beton, 86° od normalnej | możliwy | 1 z 4 strzałów (5.56) rykoszet, 350 J po; reszta stop | zgodne z modelem (p = 1 − kąt/10°), próba za mała na statystykę |
| PG-7 (HEAT) na cegle 20 cm | strumień przebija | `tools/jet.ts`: przebija cegłę 20 cm, beton 30 cm, drewno, stal 5 cm, potem jeszcze grunt 50 cm; w grze po trafieniu: ciemny krater, w środku mały otwór | OK (głębokość graniczna 1,3 m cegły nie była mierzona) |
| Wygląd kratera HEAT [W] | okrągły | środek krateru nieregularny, ale ciemna otoczka (zadymienie/uszkodzenia) ma schodkowy, kwadratowy zarys o skoku ok. 5 cm | do oceny użytkownika; zarys kwadratowy |
| Śrut/slug 12 ga < 20 ms | < 20 ms | nie strzelano; „symulacja strzału” w HUD dla innych kalibrów 0,1–0,8 ms | brak pomiaru dla slug |

## 2. Wybuchy i fala (częściowo, bez oceny wyglądu)

Pociski z konsoli: RPG-7 OG-7V (HE-Frag) w lewą ścianę domku z 6 m, po przeładowaniu sceny RPG-7 TBG-7V (termobaryczny) z 8 m.

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Najgorsza klatka po wybuchu w domek | ≤ 9 ms, brak `late` > 0,2 s | HE-Frag: 157 ms (etap następstw), 65 ms (fala: panele); TBG-7V: 359 ms (rAF), `ciała sztywne` 294 ms, `frame` 150 ms | **błąd** (B2) |
| `late` po wybuchu | brak > 0,2 s | HE-Frag: 0,32–1,68 s; TBG-7V: 0,71–3,95 s (poza tym kilka zgłoszeń 18–47 s, patrz B8) | **błąd** (B2) |
| Brak wiszących brył 2,5 s po wybuchu | 0 węzłów | HE-Frag: 457 węzłów w 6 składowych przy x ≈ 28,4 m (5 cienkich płatów po 77–108 węzłów, na wysokościach 1,2–1,5 m); TBG-7V: 1600 i 1665 węzłów, audyt „17 brył, 110 węzłów” po 0,81 s | **błąd** (B3) |
| Prędkość ciał po wybuchu | brak nierealnych wartości | ciało swobodne 2,7 kg: v = (33; 40; 17) m/s, ω = 648 rad/s (limit `extreme` 646) | **błąd** (B4) |
| Pamięć po wybuchach | < 1500 MB | 1421 MB po HE-Frag, 1617 MB po TBG-7V | **błąd** (B1) |
| Progi fali dla szyb i ścian (kPa), TBG-7V zasięg i krater, połączenia dachu, pył i dym [W] | patrz plan | nie sprawdzono w grze; testy `tests/airload.test.ts` (14) przechodzą | brak weryfikacji w grze |

## 3. Nośność (liczby z `tools/loadstands.ts`, ten sam kod co w grze)

| Stoisko / punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Ściskanie: drewno 0,5 m | ok. 0,11–0,14 | 0,13 | OK |
| Ściskanie: PVC 2,2 m | ratio ≈ 1,5, `buckle` | 1,47 `buckle` | OK |
| Ściskanie: beton / wełna | trzyma / ≈ 30× | 0,04 / 33,6× | OK |
| Zginanie 2 podpory: drewno płasko / na krawędzi | ≈ 1,2 / 0,23 | 1,19 / 0,23 | OK |
| Zginanie: beton / stal | ≈ 3,5× / trzyma | 3,55 / 0,03 | OK |
| Wsporniki: drewno wzdłuż / w poprzek / beton | 0,43 / 6× / ≈ 2× | 0,43 / 6,09 / 1,94 | OK |
| Rozciąganie i styki: drewno, PVC | ≈ 9 / 4,4 | 8,88 / 4,44 | OK |
| Plastyczność stali: 2,6 t / 1,25 t | załamanie / przegub | 3,20 / 1,58; `loadstands-detach`: odpadają oba kawałki | OK (kąt zgięcia 0,5 rad i ruch w grze nie oglądane) |
| Stoiska stoją nieruchomo po „PRESETY: ustaw ponownie” | nic nie odpada | po resecie i „NOŚNOŚĆ: przelicz” 3 zgłoszenia `late` (z odpadania kawałków po przeliczeniu), bez `error` | częściowo (patrz B8) |

Testy: `npm run typecheck` czysto, `npm test` 295 z 295 (37 plików).

## 4. Presety (strzały z konsoli)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Szyba pancerna, pakiet szkło/PC/szkło/PC, 5.56 | zatrzymuje | przebija wszystkie 4 warstwy (po pakiecie zostaje 502 J z ok. 1750 J), potem 30 cm gruntu z 7 J | **błąd** (B6) |
| Szyba pancerna, pakiet, 7.62 | – | po pakiecie 1217 J, po 30 cm gruntu 56 J | do kalibracji (B6) |
| Szyba pojedyncza / klejona 3 cm, 9 mm | – | przechodzi z ≈ 400 J (z ≈ 520 J) | informacyjnie |
| Drzwi stalowe (2 × blacha 1 mm + wełna), 5.56 / 7.62 | blacha przebita | przebita, zostaje 1488 / 2994 J | OK; rygiel i zawiasy nie testowane |
| Samochód 5.56 / worki 7.62 | – | blok silnika (blacha 12 cm) przebity 5.56, 922 J po PVC; worki 7.62 zatrzymują się w 5. warstwie | informacyjnie |
| Belka zbrojona, nadproże, strop, komin, ściana szkieletowa | patrz plan | nie sprawdzono | brak weryfikacji |

## 5. Stare stoiska

| Punkt | Wynik |
|---|---|
| SŁUPY: podcięcie 7.62 w to samo miejsce | po 2 strzałach przekrój przecięty, górna część słupa odpada (OK) |
| STOS / GRUZ / SZKŁO / CELE / BELKI / UDAR (przyciski devtools) | każdy uruchomiony bez zgłoszeń `error`; solver ciał 1,9–2,5 ms; najgorsza klatka 20–56 ms (UDAR 56 ms) przy budżecie 8,3 ms |
| WAHADŁO, DESKI PIONOWE, ugięcie belek δ = P·L³/(48·E·I), CELE (strefy 120/450/700 J), DACH | nie sprawdzono w grze |

## 6. Układ, pamięć, edytor

| Punkt | Wynik |
|---|---|
| Wał za pierwszym rzędem zatrzymuje pociski | **błąd** (B7): 30 cm gruntu nie zatrzymuje 5.56 ani 7.62 (z drzwi stalowych wychodzi 36 J i 164 J, 7.62 trafia dalej w drugi rząd) |
| Pamięć JS | start 1096 MB, po 30 s 1195, po wybuchach 1421–1617, po zmianie scen 1515–1607; 4 × `extreme` powyżej 1500 MB, 1 × przyrost ≥ 250 MB/s; skoki klatek 899 i 1439 ms (GPU / GC) | **błąd** (B1) |
| Przełączanie scen: Poligon, Pusta płaszczyzna, Ulica | działa; razem 2 nowe zgłoszenia (`slow` / `frame` „zmiana sceny”, 424 ms „reset sceny”); Ulica: 1,04 M trójkątów na ekranie |
| Edytor (Tab): postawienie bloku 40 cm betonu i cofnięcie Cmd+Z | działa; klatka 100 ms przy stawianiu |
| Edytor: prefaby, zapis i wczytanie; cień słońca w drugim rzędzie; podpisy i alejki | nie sprawdzono |

# Raport: lista błędów i propozycje napraw

Zgłoszenia w `logs/` z tej sesji: 59 plików (13 `slow`, 14 `frame`, 19 `late`, 11 `extreme`; `error` i `hang` brak). Najgorsze: klatka 1439 ms (GC / przeglądarka), `late` do 47 s (patrz B8), etap 419 ms.

| ID | Waga | Błąd | Dowód | Propozycja naprawy |
|---|---|---|---|---|
| B1 | wysoka | Pamięć przekracza 1500 MB, przerwy GC do 1,4 s | start 1096 MB; pole 136,3 mln komórek × (gęstość 4 B + materiał 1 B + słoje 1 B) ≈ 820 MB, plus pole uszkodzeń 1 B/komórkę (136 MB); po wybuchach 1617 MB | Gęstość w `Uint8`/`Uint16` (kwantyzacja) zamiast `Float32Array` (−60%); `damage` i `grain` alokować per chunk w razie potrzeby; zmniejszyć głębokość lub wysokość pola poza strefą gry; po wybuchu zwalniać tablice robocze (BlastJob) i pulę debris (1660 sztuk w migawce) |
| B2 | wysoka | Najgorsza klatka po wybuchu 150–360 ms (cel ≤ 9 ms) | `etap następstw` 139 ms, `ciała sztywne` 294 ms, `fala: panele ścienne` 52 ms, `tworzenie kawałka` 53 ms | Limit czasu na klatkę dla następstw (kolejka z budżetem ≈ 3 ms), rozbić tworzenie ciał na kilka klatek, `scanSections` i audyt do Web Workera, przejść na przyrostowe przeliczanie paneli fali |
| B3 | wysoka | Materiał bez połączenia z gruntem po wybuchu | HE-Frag: 457 węzłów w 6 składowych (5 cienkich płatów jednokomórkowych na x ≈ 28,4, y 1,2–1,5); TBG-7V: 1600 / 1665 węzłów | Uruchomić „Zrzut stanu bryły” (J) na tych współrzędnych; porównać łączność w polu 2,5 cm i w analizie 5 cm (`structure.ts`, `detach.ts`); prawdopodobnie cienkie płaty trzymane przez próg gęstości lub maskę uszkodzeń: dodać je do `crumbleThin` albo wymusić odpadanie komponentów bez podpory po każdym wybuchu (nie tylko po audycie 2,5 s) |
| B4 | średnia | Nierealna prędkość kątowa: 648 rad/s (ciało 2,7 kg, r = 0,12 m) | log `extreme` „ciało: prędkość kątowa”; v = 33 / 40 / 17 m/s; ω = (−4; −300; 574) | Wyznaczać pęd kątowy z ramienia siły i momentu bezwładności z bilansem energii: energia obrotu ≤ część energii przekazanej bryle; dodać tłumienie kątowe powietrza; nie zwiększać limitu `extreme` |
| B5 | średnia | Cegła 20 cm, 5.56 i 7.62: HUD „stop (0 J)”, ale oś strzału pusta na całych 20 cm | profil pola `sample` po strzale (cegła z przodu 5.56: pusta cała oś) | Zweryfikować `inspectSolid` na otworze i objętość odprysku od tyłu (`core/collision.ts`, `world/blast.ts`): odprysk nie powinien usuwać materiału, gdy pocisk się zatrzymał głębiej niż 2 średnice przed tyłem; dodać test: stop w 14,8 cm ⇒ za nim ≥ 3 cm cegły |
| B6 | średnia | SZYBA PANCERNA (pakiet 4 warstw ≈ 8 cm) nie zatrzymuje 5.56 | po pakiecie zostaje 502 J; szkło 2 cm zabiera tylko ok. 9% energii | Skalibrować `polycarbonate`, `laminated_glass` (`penResistMPa`) według danych klas odporności (EN 1063 / UL 752) w `tools/ponceletfit.ts`; test: pakiet zatrzymuje 5.56 FMJ i nie zatrzymuje 7.62 AP |
| B7 | średnia | Wał ziemny (30 cm) nie zatrzymuje pocisków karabinowych | grunt zatrzymuje 5.56 na 46 cm, 7.62 na 56 cm (`npm run lab`); z drzwi wychodzi 36 J i 164 J, 7.62 trafia w drugi rząd | `BERM_T` w `scene.ts` z 0,3 na ≥ 0,6 m (pozostawić margines w `ROW_Z`), albo dodać warstwę betonu / stali; test: 7.62 AP nie opuszcza wału |
| B8 | niska | Fałszywe `late`: czas liczony od ostatniego wybuchu także przy akcjach devtools | `late` 18,7 / 30,7 / 30,8 / 31 / 47,7 s po wciśnięciu „NOŚNOŚĆ: przelicz” i zmianie sceny | W `crashlog.ts` zerować punkt odniesienia w `impactStarted` przy każdej akcji devtools / resecie / zmianie sceny; nie zgłaszać `late` > 5 s bez nowego trafienia |
| B9 | niska | Rozruch: FPS 12, 14 zgłoszeń `slow`/`frame` przez ok. 8 s | przebudowa chunków 57–70 ms, render 172 ms, klatka 272 ms przy 2013 chunkach w budowie | Budowa chunków z limitem czasu na klatkę; ekran ładowania; kompilacja shaderów przed pierwszą klatką |
| B10 | niska | Zarys zadymienia/uszkodzeń kraterów jest schodkowy (≈ 5 cm) | zrzuty po PG-7 na cegle i HE-Frag w domek | Wygładzić maskę uszkodzeń (próbkowanie trójliniowe lub rozmycie 1 komórki) przed użyciem w shaderze; ocena wyglądu należy do użytkownika |
| B11 | info | Rykoszet tylko poniżej 10° ślizgu (beton) i 8° (cegła) | 80°, 75°, 65° od normalnej: bez rykoszetu; 86°: 1 z 4 | Jeśli oczekiwane są rykoszety na betonie przy większych kątach: podnieść `ricochetAngleDeg` w `data/materials.json` na podstawie literatury; to decyzja o balansie, nie błąd |
| B12 | info | Beton 9 mm: 2,5 cm zamiast 1,0 cm; cegła 9 mm: 5 cm zamiast 3,9 cm; worki 7.62: 39 zamiast 52 cm | pomiar z `field.sample` (±1,3 cm) | W granicach rozdzielczości; worki: sprawdzić grubość muru (≈ 39 cm), lub przyjąć 7.62 jako przebijające |

## Czego nie sprawdziłem

Nie oceniałem wyglądu (poza uwagami [W] wyżej); to zostaje dla użytkownika. Bez weryfikacji w grze: progi fali dla szyb i ścian (kPa), zasięg i krater TBG-7V, odrywanie dachu na `connections.json`, pył i dym, wahadło, deski pionowe, ugięcie belek, strefy celów, dach, plastyczność stali (kąt 0,5 rad), belka zbrojona, nadproże, strop, komin, ściana szkieletowa, rygiel i zawiasy drzwi, prefaby i zapis w edytorze, cień słońca, pamięć po 10 min zabawy, śrut/slug 12 ga. Pomiary penetracji mają rozdzielczość ok. 1,3 cm; strzały szły z konsoli (`__game.shoot`), nie z myszy.

## Stan poprawek po sesji (2026-12-21, wieczór)

Zrobione i sprawdzone w Chrome: B7 (wał 0,6 m), B8 (`clearImpact` przy przyciskach devtools), B6 (poliwęglan `penResistMPa` 1000). Częściowo: B1 (−136 MB, minimum sterty przed strzałem 989 MB). Bez zmian kodu po analizie: B5 (odprysk od tyłu przy ścianie 20 cm), B4 (granica detektora, nie model), B3 (telemetria audytu, który wycina bryły). Niezrobione: B2, B9. Szczegóły i pomiary: docs/FIX-PLAN.md. Typecheck czysty, 300 z 300 testów, `npx vite build` OK.

## Dogrywka po sesji (2026-12-21): punkty z listy „Czego nie sprawdziłem”

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Strumień PG-7, głębokość w litym bloku (tsx, ten sam model co pocisk) | stal ≈ 25 cm, cegła ≈ 1,3 m, żelbet ≈ 0,9 m | stal 25,6 cm, cegła 136 cm, beton 89 cm | OK (beton bez zbrojenia; zbrojenie nie jest w tym teście) |
| Szyby od fali PG-7 | nie przesadzone (użytkownik raz uznał za przesadzone) | przed poprawką próg statyczny: ok. 20 m dla szyby 0,7×1,0 m; po poprawce (DLF): 7 m; TBG-7V 77 m | ODCHYŁKA naprawiona (`airblast.ts`, test), wygląd do oceny użytkownika |
| Panele ścian od fali (`tools/airpanels.ts`, 3 kg TNT, 24 m) | próg ścian/dachów 15–20 kPa | ekwiwalent p·DLF 12–21 kPa, pękają: drewno 10 cm 14,2 vs 12,5 kPa, cegła 20 cm 13,5 vs 12,2 kPa, beton 7 cm 12,3 vs 8,0 kPa | OK co do rzędu wielkości (płyty o małej rozpiętości mają próg poniżej 15 kPa, bo próg liczy się z grubości i rozpiętości) |
| Zasięg ciśnień głowic (`airOverpressurePa`) | TNO: 20 kPa, 7 kPa, 1 kPa | PG-7: 20 kPa @ 4,3 m, 7 kPa @ 9,1 m, 1 kPa @ 58 m; TBG-7V: 20 kPa @ 13 m, 7 kPa @ 28 m, 1 kPa @ 180 m | OK (wzór Kinneya–Grahama, `tools/airfit.ts`) |
| Krater TBG-7V (`tools/blast.ts` z głowicą tbg7v) | większy od PG-7 | beton r ≈ 36 cm, cegła 34, drewno 26, stal 19 (PG-7: 10 / 11 / 13 / 4 cm) | OK |
| Obsługa strzału w ściany poligonu (`tools/shootlab.ts`) | bez wyjątków i NaN | najdłużej 56 ms, „brak problemów” | OK |
| Wydajność po wybuchu TBG-7V (Chrome) | najgorsza klatka ≤ 9 ms | 328 → ok. 135 ms; klatka detonacji poniżej progu 40 ms | NIE OSIĄGNIĘTE, patrz FIX-PLAN B2 |
| Pamięć `damage` po HE-Frag (Chrome) | brak skoku o 136 MB | 217 stron ≈ 14 MB | OK |

## Testy e2e w grze (2026-12-21, `window.__e2e.run()`)

| Scenariusz | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| beton 5.56 / 7.62 | 3,6–7,4 / 4,5–9,5 cm | 5,5 / 6,0 cm | OK |
| cegła 9 mm / 5.56 / 7.62 | 3,9 / 14,8 / 17,1 cm (±35%) | 3,8 / 14,8 / 17,0 cm | OK |
| drewno 10 cm | 5.56 i 7.62 przebijają | penetrate / penetrate | OK |
| szyba pancerna vs 5.56 | pocisk zatrzymany w pakiecie | stop w ostatnim poliwęglanie | OK (strzał z z = 5,6 m; z 5,4 m pocisk tracił energię w wale) |
| cele | głowa 9 mm tak, tułów 9 mm nie, tułów 7.62 tak, noga 5.56 tak | X głowa, stoi, X tułów, X noga | OK |
| szyba od fali | 84 kJ cała, 0,75 MJ pęka | 100% / 7% | OK |

Zmiana modelu w tej fazie: pulsacja zawiasu wg Rayleigha (wzrost ω o ok. 19%).

## Sesja 2026-12-21 (część 2): grunt, ogień, śrut, szyba pancerna, workery siatki

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Nośność gruntu (test `impact.test.ts`) | q_ult = (π+2)·c, c = q_u/2: 0,77 MPa, stopa 20×20 cm ≤ 31 kN | zgodne | OK |
| Ogień: drewno 30 min (e2e) | zwęglenie ≈ β·t (1 warstwa `char`) | 1 warstwa | OK |
| Ogień: beton 60 min (e2e) | 3,75 cm: 380–520 °C, 8,75 cm: 70–170 °C | 417 / 128 °C | OK |
| Ogień: stal na stoisku | rośnie do ~600+ °C, ciała 10 | 664 °C, najgorsza klatka 20 ms, 0 błędów | OK |
| Szyba pancerna, 3 trafienia w trójkącie 120 mm (EN 1063) | zatrzymuje | stop, stop, stop | OK |
| Śrut 00 buck, 2,5 m | 9 trafień, rozrzut ≈ 0,0278 m/m | promień ≤ 4,7 cm; 5,9 cm w sośnie | OK |
| Siatka z workerów = bezpośrednia (vitest) | identyczne tablice | bitowo identyczne | OK |
| Wydajność po TBG-7V (Chrome, workery) | najgorsza klatka ≤ 9 ms | 122 ms (przed zmianą 135–197 ms) | **NIE osiągnięte** |

Uwagi: etap „przebudowa chunków” nie przekracza już praktycznie progu 40 ms (1 zgłoszenie w 12 s po wybuchu); średni czas siatkowania w workerze 6,4 ms/chunk. Pozostałe zacięcia: solver ciał (do 131–193 ms) i tworzenie kawałków (56 ms). Wygląd (kolor `char`, pożar, szyba) ocenia użytkownik; nie oceniałem go.

## Poziomy testowe (2026-12-22)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| L1 wspornik, drewno 10×10 cm, 60 kg, wbity 15 cm (vitest) | stosunek σ/f = 0,110; masa niszcząca 576 kg | 0,104; 537 kg | OK (tolerancja 30% / 40%) |
| L1 e2e w grze: drewno 10×5 cm, 60 kg / 200 kg | teoria 0,42 trzyma / 1,39 pęka | trzyma / pęka | OK |
| L1 przykręcony (styk na styk) | σ/f z `connections.json` | model nie ocenia styku | ZNANY BRAK (TASKS.md) |
| L1 pręt okrągły i rura | wg teorii okrągłego przekroju | model zaniża σ o ok. 25% (Z = A·h/6) | ZNANY BRAK (oznaczony w UI) |
| L2 pręt pod nadprożem (vitest): stal 10×10 / drewno / beton | ratio 0,533 / 0,471 / 0,491; masa niszcząca 957 / 5,4 / 1000 kg | 0,533 / 0,471 / 0,472; 957 / 5,4 / 1019 kg | OK (< 4%) |
| L3 belka drewniana 10×5 cm, rozpiętość 1,2 m (vitest) | ratio 0,995 (3 pkt.), 0,698 (4 pkt.); masa niszcząca 592 / 845 kg | 0,995; 0,698; 592 / 846 kg | OK (< 1%) |
| L4 słup PVC 10×5 cm, 2,2 m (Euler) | ratio 1,57 (σ_kr 1,3 MPa, F_kr 6,4 kN); masa niszcząca 634 kg | 1,50; 665 kg | OK (5%) |
| L5 stal 10×5 cm płasko (vitest) | M_y = 10,4 kNm; trzy reżimy dla 0,5 / 1,25 / 2,6 t | zgodne | OK |
| L6 upuszczanie (gra, Chrome): beton 20×20×3 m z 2 m na płot / stal 5×5 cm | v = 6,26 m/s, pęknięcie / zgięcie plastyczne | v 6,29 m/s; cut / bend (3,6°) | OK |
| L7 odrywanie (gra): płyta drewno–beton 5 kg i 50 kg | stosunek 0,24 / 1,35 | analiza w grze = bezgłowa (0,22 / 1,34) | OK; ścinanie = znany brak |
| L8 penetracja (gra): 5.56 w betonie 5 i 2,5 cm; 7.62 w drewnie 30 cm | v za tarczą 220 / 613 / 388 m/s | 212 / 608 / 386 m/s | OK (< 4%) |
| L9 tor 5.56 FMJ, 300 m (vitest) | spadek RK4 z oporem | gra (Euler 1/240 s) w 3% | OK |
| L17 śrut 12ga 00 Buck, 15 m (vitest + gra) | średni promień ⅔R = 13,9 cm; w grze 9 kulek, maks. promień 21 cm = R | 13,8 cm; 21 cm | OK |
| L10 szyby (gra): pancerna + 5.56 zatrzymuje, + 7.62 przebija, zwykła + 9 mm przebija | EN 1063: pakiet 58 mm = BR5 | zgodne | OK |
| L15 cele (gra): energia oddana strefie, 9 mm głowa/tułów, 5.56 noga z 1 m | 390 / 390 / 854 J | 390 / 390 / 876 J | OK (< 3%) |
| L16 szyjka pod płytą (vitest): gips 20 cm / cegła 30 cm / beton 30 cm | stosunek 1,13 / 0,20 / 0,29 | 1,17 / 0,20 / 0,29 | OK (< 3%) |
| L13 ogień (vitest): słup stalowy 5×5 cm, 6 t, 20 min ISO 834 | T stali 642 °C (model skupiony), stosunek 0,257 | 624 °C, 0,260 | OK (3% / 1%) |
| L11 wybuch (gra): 0,4 kg TNT przy betonie | krater = blastField w tej samej geometrii | 7063 cm³ = 7063 cm³ | OK; skalowanie V ∝ W: nachylenie 1,49 (beton), 1,19 (cegła), 0,65 (grunt) przy teorii 1 (± 0,55): słabe |
| L12 fala na panel (vitest + gra): beton 10 cm, 1 kg TNT z 8 m | próg 9,6 kPa; zasięg 14,5 m | 9,6 kPa; 14 m; w grze pęka z 8 m, z 18 m stoi | OK; **błąd wykryty przez poziom**: w grze panel (droga fali do środka panelu) osłaniał sam siebie i nigdy nie pękał — naprawione (droga do lica), test w tests/airload.test.ts |
| L13 ogień (gra): słup stalowy 5×5 cm | analiza w grze = bezgłowa | 0,12 = 0,12 | OK |
| L14 wahadło (vitest + gra): tarcza stalowa R 20 cm, łańcuch 0,8 m | T = 2,016 s; θ₀ 0,039 rad | 2,017 s; 0,038 rad; w grze 1 ciało na łańcuchu | OK |
| Pełny przebieg e2e poziomów w Chrome (L1–L17, 24 scenariusze) | wszystkie zgodne | wszystkie OK (2026-12-22) | OK |
| L5 plastyczność (vitest + gra 2026-12-22): 0,5 t / 1,5 t wiszące, 2,5 t na belce | sprężyście / kąt 0,66 rad / załamanie | 0 / 0,57 rad, ciało `hinged` w grze / załamanie, brak `hinged` | OK; wykryty błąd: przegub zrywał się od sprężystego M/Z > compPa (naprawione) |
| Styk w przekroju na poziomie komórek: pręt 5×5 cm w betonie | M/M_y 0,042 | 0,040 (wcześniej 5,37) | OK |

## Gruz jako ciała, D1–D3 (2026-12-22)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Luźna cegła (e2e w grze): 9 mm FMJ zatrzymany w cegle | uśpiona przed strzałem; s = v²/(2μg) = 3,4 cm | uśpiona; 3,2 cm | OK |
| Cegła 5.56 (vitest) | s = v²/(2μg) ± 35% | zgodne | OK |
| Równia 45° / 25°, μ 0,7 (vitest) | zsuwa się / stoi | > 1,5 m / < 5 cm | OK |
| STOS 40 cegieł (gra, Chrome) | bez regresu klatki | solver 3–4,6 ms (najgorsza 9,3), klatki p50 16,6 / p95 18,7 / max 32 ms; przed zmianą solver 1–2,5 ms, p95 18,6 / max 28 ms | OK (solver droższy, bo ciała nie są wtapiane) |
| L14 wahadło, L6 upuszczanie (e2e w grze) | jak dotąd | OK | OK |

## Wycięcie atomowe, D4–D5 (2026-12-22)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Blokada chunku (vitest) | stara siatka do zdjęcia blokady | trójkąty bez zmian; po zdjęciu mniej | OK |
| Panel z siatką w plastrach (vitest) | stoi do odbioru siatki, potem spada | zgodne | OK |
| L12 i L11 e2e w grze | jak dotąd | OK | OK |
| OG-7V w ścianę poligonu (gra) | ciało bez dziury przed nim | blokady zdjęte po utworzeniu ciał; opóźnienie detonacja → ciało 1,5 s | OK; opóźnienie do skrócenia (D8) |

## D7 i AF3 (2026-12-22)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Tafla całkiem pęknięta a fala (vitest) | brak ponownego pęknięcia, DLF skończone | brak trafień | OK (wcześniej próg 0 Pa, DLF NaN) |
| Tafla pęknięta w 1/3 węzłów (vitest) | próg jak dla całej szyby | zgodny | OK |
| `evenCells(0,075)` (vitest) | 4 komórki (10 cm) | 4 | OK (wcześniej 2) |
| e2e szyby w grze (pancerna, od fali, L10) | jak dotąd | OK | OK |
| e2e „trzy trafienia w trójkącie” | stop ×3 | świeża scena: stop ×3; po scenariuszu „pancerna zatrzymuje 5.56” w tej samej sesji: trzeci strzał w przestrzelinę | OK na świeżej scenie; scenariusz zależy od kolejności |

## AF19: poziomy L1–L4 i L11 w pętli po materiałach (2026-12-22)

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| L1 (wbity i przykręcony × 6 materiałów, przyspawany tylko stal; 3 wymiary) | teoria = pomiar | 31 z 39 w tolerancji; 8 znanych (5×5 cm drewno/szkło/PVC, 15×20 cm beton/cegła ×2 sceny, PVC 15×20 przy dużej masie) | OK z listą znanych |
| L1 stal 10×10 cm w betonie | rządzi słabszy z elementu i ściany | ściana: σ = M/Z − N/A = 0,71 MPa przy 954 kg, pole 0,243, teoria 0,243 | OK (wcześniej pomiar 0: przekrój ściany odfiltrowany) |
| L2 (3 sceny × 6 × 3) | teoria = pomiar | wszystkie w tolerancji | OK (masa niszcząca z klockiem; wcześniej 4 rozjazdy 3–5×) |
| L3 (2 × 6 × 3) | teoria = pomiar | 25 z 36; 11 znanych: beton, cegła, szkło (AF2) | OK z listą znanych |
| L4 (2 × 6 × 3) | teoria = pomiar | 30 z 36; 6 znanych: smukłe drewno, PVC, wełna, PVC 15×10 (AF1) | OK z listą znanych |
| L11 (4 materiały, nachylenie 1 ± 0,2) | 1 | cegła 1,19, drewno 0,95; beton 1,49, grunt 0,65 (AF17) | OK z listą znanych |
| Panel poziomu w grze (L1) | krzywa i linia teorii nominalnej | linia „teoria nominalna (wymiar z formularza)” w opisie, 2 wykresy; e2e „L1 wspornik” OK | OK (wygląd linii przerywanej do oceny przez użytkownika) |

## AF1 (wyboczenie) i AF2 (uszkodzenie tylko z pola), 2026-12-22

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| L4 macierz (36) i AF1 (stal, drewno, PVC × 5/10/15 cm × 1/2,2 m) | Euler/Johnson ±15% | wszystkie w tolerancji; drewno 10×10, 2,2 m: σ_kr 16,99 MPa (teoria 17,0), stosunek 0,077 = teoria | OK (wcześniej 6 rozjazdów, stal 5×5 6×) |
| Stoisko ŚCISK I WYBOCZENIE | drewno 0,5 m trzyma, PVC 2,2 m wybacza się | drewno 0,06 (Johnson 31,5 MPa), PVC σ_kr 1,27 MPa (Euler 1,28), 1,57 | OK |
| L3 macierz (36) | teoria = pomiar, beton/drewno ≤ 15% | wszystkie w tolerancji | OK (wcześniej 11 rozjazdów, beton 2,25×) |
| Strefa spękań 5.56 w betonie (vitest) | d = 1 − (r/c)², c = a·√(p/f_t) | zgodne ±0,05; drewno ma < 50% sumy uszkodzeń betonu | OK |
| Wspornik betonowy po 3 trafieniach przy utwierdzeniu | stosunek rośnie | ≥ 1,2× | OK |
| Koszt analizy stoisk (mediana, ms) | bez pogorszenia | kolumny 3,5→3,5, belki 31→32, wsporniki 20→21, pręty 87→78, plastyczność 44→47 | OK (w szumie) |
| Koszt strzału (`tools/bench.ts`, wygryzanie) | bez pogorszenia | beton 3,7→3,7 ms, mur 2,2→2,8 ms; te same chunki | OK |
| e2e pełny przebieg w grze | wszystkie | 28/31; trzy porażki (szyba pancerna w trójkącie, drewno w ogniu, L6) przechodzą każda osobno na świeżej scenie | zależność od kolejności scenariuszy (TASKS: izolacja e2e) |
| Stoisko DACH (dach na jednej ścianie) | pęka | 0,68: trzyma | znany rozjazd: deski jako lity materiał (TASKS, `it.fails`) |

## AF5 (Z blachy) i AF12 (dane z literatury), 2026-12-22

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| σ wspornika z blachy 5/10/20 mm | M/(w·t²/6) ±15% | przed: 0,53 / 0,52 / 0,51 wzoru; po: w tolerancji | OK |
| k_E,θ, c_a(θ) stali (vitest) | EN 1993-1-2 | 600 °C: k_E 0,31, k_y 0,47, c 760; pik 5000 przy 735 °C | OK |
| Blacha 4 mm w ISO 834 (pole kontra model skupiony z tym samym c(θ)) | ±6% | w tolerancji | OK |
| Spoina cegła–zaprawa, szew betonu | 0,5 MPa, 0,6 MPa | 0,5 / 0,6 | OK |
| Ściana EU na pasku 75 cm | trzyma | 0,57 (wcześniej < 0,5) | OK |
| L1 cegła 15×20 (osadzony, przykręcony) | teoria = pomiar | zgodne, rządzi styk 0,5 MPa | OK (znany rozjazd zamknięty) |
| e2e: ogień drewno/beton, L12, cegła ×4 | wszystkie | OK (cegła na świeżej scenie; po L12 w jednym przebiegu „brak trafienia”: zależność od kolejności) | OK |

## AF13, AF14, AF16 (fala), 2026-12-22

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Odbicie R–H (vitest) | 2 / 2,16 (20 kPa) / 2,75 (100 kPa) / ≤ 8 | zgodne | OK |
| β(a/b) Roark (vitest) | 0,287 / 0,610 / 0,75 | zgodne | OK |
| Dom z oknem (airload): ściana 40 cm, dach na łącznikach | ściana pęka przy 272 kPa (β 0,30) | 33 kg: ściana pęka; 34 kg z oknem: dach odrywa się na łącznikach, bez okna nie | OK (próg przesunięty z 30 kg) |
| PG-7: równoważnik fali | 0,6–1 kg TNT | 0,76 kg | OK |
| Koszt wybuchu PG-7 przy ścianie (`tools/blastframes.ts`) | klatka bez pogorszenia | najgorsza 5,7 ms (przed 16,9 ms, szum); front 93 klatki zamiast 35 (0,8 s zamiast 0,3 s przy 120 Hz); kruszenie 16,5 ms, odrywanie 13,4 ms (18 wyników zamiast 8) | klatka OK, czas frontu dłuższy |
| e2e: szyba od fali, L12, L11 | OK | OK | OK |
| Strzał PG-7 w grunt przy domku (gra, rAF przez 12 s) | bez pogorszenia | 1,5 MJ: najgorsza klatka 63 ms, 2 > 50 ms (razem 114 ms), 1 panel, 6045 węzłów; 4 MJ: 106 ms, 4 > 50 ms (316 ms), 4 panele, 11 237 węzłów, 3 kawałki | **gorzej** (więcej zniszczeń; TASKS: wydajność większego wybuchu) |

## AF18: literatura w L8 i L9, 2026-12-22

| Punkt | Literatura | Gra | Wynik |
|---|---|---|---|
| 7.62 ball w betonie, 25/100/200 m | 5,1 cm | 5,9 / 5,3 / 4,7 cm | OK (±30%) |
| 7.62 ball w sośnie, 25/100/200 m | 33 / 46 / 104 cm | 48 / 45 / 41 cm | znany rozjazd (AF7) |
| 7.62 ball w suchym piasku, 25/100/200 m | 13 / 11 / 18 cm | 50 / 49 / 47 cm | znany rozjazd (AF7) |
| 5.56 w betonie 2″ z < 50 m | zatrzymuje | przebija (płyta 5 cm w siatce, głębokość 5,5 cm) | znany rozjazd (AF4) |
| 5.56 / 7.62 w stali 3/8″ | przebija | zatrzymuje | znany rozjazd (AF8) |
| 7.62 M80 v/v0 na 100/200/300/500 jd | 0,923 / 0,849 / 0,778 / 0,650 | 0,927 / 0,852 / 0,784 / 0,666 | OK (±5%) |

## AF10 (g-k) i próba AF7/AF8, 2026-12-22

| Punkt | Oczekiwane | Zmierzone | Wynik |
|---|---|---|---|
| Płyta g-k w ścianie USA (promień) | 12,5 mm | 17,9 mm (przy wełnie; wcześniej 25 mm) | częściowo (ograniczenie blachy przy pełnym sąsiedzie) |
| 9 mm / 5.56 w litym gipsie (`npm run lab`) | — | 62 / 114 cm (wcześniej 73 / 128) | opór ×2 |
| AF7: dopasowanie deformacji do FM 3-06.11 | ±30% | 16 punktów FMJ w ±30% | niewdrożone: AP 7.62 w betonie 28 cm (dziś 9), 9 mm w sklejce 109 cm (43); TASKS AF7 |

## AF4: pręty i pasy cieńsze niż komórka, 2026-12-22

| Punkt | Teoria | Pole | Wynik |
|---|---|---|---|
| Pręt stalowy 8/12/20 mm, wspornik 0,8 m (vitest) | σ = M/(t³/6) | ±20% | OK |
| L1 osadzony, stal 1×1 cm | stosunek 17,2 | 16,8 | OK |
| L1 osadzony, drewno 0,5×0,5 cm | 819 | 799 | OK |
| L1 osadzony, stal 1×10 cm (pas pionowy) | 0,252 | 0,197 | OK (tolerancja) |
| L3 pas 10×1 cm (stal, drewno; trzy- i czteropunktowe) | 4,12 / 29,1 | 4,12 / 29,1 | OK |
| L3 pręt 1×1 cm pod klockiem | 34,7 | 173 | rozjazd (styk klocka), formularz L3 od 5 cm szerokości |
| Gra (Chrome): L1 stal 1×1 cm, 2 kg | 8,66 | na żywo 8,48 = bez gry 8,48 | OK |

## AF20, AF21, AF11, 2026-12-22

| Punkt | Teoria | Wynik | Status |
|---|---|---|---|
| Ślizg stal–stal i cegła–beton (vitest, s = v²/(2μg), μ = √(μ₁μ₂)) | ±35% | w tolerancji, stal ≥ 1,3× dalej | OK |
| Gra (Chrome) e2e „luźna cegła” (μ cegła–gleba 0,57) | 4,2 cm | 3,9 cm | OK |
| Odrzut M16 (m_b·v₀ + m_c·1433 m/s) | ok. 4 ft·lbf ≈ 5,4 J | 5,5 J, 1,8 m/s | OK |
| Odrzut śrutu 00 (9 kulek) | ≈ loftka | 4,83 m/s = loftka | OK (wcześniej 9× za słaby) |
| L15: ostrzeżenie „próg powalenia to mechanika gry” | — | w panelu | OK |

## AF15: pęd ciał od fali z impulsu, 2026-12-22

| Punkt | Oczekiwane | Wynik | Status |
|---|---|---|---|
| i_s przy Z = 1 (1 kg TNT naziemnie) | 150–250 kPa·ms | 193 | OK |
| Płyta 720 kg z 0,5 m (1,5 MJ) | < 4 m/s, ≤ R·i_s·A/m | 0,06 m/s | OK |
| Odłamek 50 g z 0,5 m | > 30 m/s, ≤ u | ok. 150 m/s | OK |
| Gra (Chrome) e2e L12 fala na panel | pęka z 8 m, stoi z 18 m | 1 / 0 | OK |
| Gra (Chrome) e2e L11 krater (osobno) | krater = blastField | 7063 cm³ | OK (po L12 w tym samym przebiegu 0 cm³: zależność od kolejności, jak wcześniej) |
| `tools/aftermathsim.ts` | brak ekstremów | brak | OK |

## AF6: wyrwanie pręta osadzonego w betonie, 2026-12-22

| Punkt | Teoria | Pole | Status |
|---|---|---|---|
| Pręt 5×5 cm, L_e 10 cm, 377 kg | nośność 47,5 kN, stosunek 0,078 | 0,080 | OK |
| Pręt 5×5 cm, L_e 20 cm | 92,5 kN, 0,040 | 0,041 | OK |
| L1 osadzony stal (zginanie, bez zmian) | 17,2 / 2,20 | 16,8 / 2,15 | OK |

## AF9: Cd(M) z krzywej G7, 2026-12-22

| Punkt | Literatura | Model | Status |
|---|---|---|---|
| M80 v/v0, 100 / 200 / 300 / 500 jd | 0,922 / 0,849 / 0,779 / 0,650 | 0,924 / 0,852 / 0,783 / 0,649 | OK (±2%) |
| Gra (Chrome) e2e L9 trajektoria | bez błędów | OK | OK |
| Gra (Chrome) e2e beton 5.56 FMJ (osobno) | 3,6–7,4 cm | 5,5 cm | OK |

## D6 (część): uśpiony gruz na belce, 2026-12-22

| Punkt | Oczekiwane | Wynik | Status |
|---|---|---|---|
| Kostka stalowa zasypia na desce, obciążenie belki (vitest) | m·g ±20% | ok. 1,0·m·g (bez poprawki 0,38) | OK |

## D10: znikające elementy i wyciek geometrii, 2026-12-22

| Punkt | Przed | Po |
|---|---|---|
| Wygaśnięcia blokady chunku na 8 strzałów PG-7 (Chrome) | 2 (po 10 s, kolejki puste: zgubiona blokada) | 0 |
| Geometrie po 3 resetach sceny bez strzałów (Chrome) | 3678 → 4154 → 4817 → 5532 | stałe (ok. 1380 przy pełnym renderze) |
| Świeża blokada przy wygasłej starszej na tym samym chunku (vitest) | zdejmowana razem ze starą | trzyma |
| Opóźnienie detonacja → ciało | 0,6–5,3 s | 1,4–3,6 s (bez zmian, D8/D9) |

## W2: wspólny solver kontaktów, 2026-12-22 (bez grafiki)

| Pomiar | Stary solver | Nowy |
|---|---|---|
| Stos 10 cegieł, 3 s | przewraca się (cegły do 0,87 m od miejsca) | stoi, zasypia, dryf wierzchu 10,7 mm |
| Stos 3 cegieł | zasypia po 0,65 s, dryf do 5,6 mm | 0,50 s, do 0,9 mm |
| Cegła na cegle, stała siła 0,4 g (< μ 0,65) | 0 mm | 0 mm |
| Sterta 30 cegieł + przewrócona ściana 2,25 t (12 s) | ściana przepchnięta do ziemi, wszystko śpi | ściana na cegłach, kołysze się (W2a) |
| Płyta na uśpionej cegle (bez niszczenia) | cegła nie w płycie | cegła nie w płycie |
| STOS, koszt klatki 1/120 s | mediana 0,07 ms, p95 0,77 ms | mediana 0,02 ms, p95 0,62 ms |

## W4: PG-7 w domek, Chrome (port 5199, własny serwer), 2026-12-22
| Pomiar | Przed W4 | Po W4 |
|---|---|---|
| Komórki usunięte przez wybuch (krater + fala powierzchniowa) | 3138 | bez zmian |
| Panele zerwane falą w powietrzu | 6 (2 × cegła 20 cm, 2 × drewno 5 cm, 2 × cegła 20 cm w 3–4 m) | 2 (cegła 20 cm w 1,5 m, drzwi drewniane w 2,9 m) |
| Ubytek komórek w polu łącznie | 191 496 | 98 756 |
| Ciała po strzale | 58 | 25 |
Powtórzenie po resecie: ten sam panel 2318 i 2279 kPa (pierwszy strzał w sesji przed zmianą: 196 kPa, różna droga fali, niewyjaśnione). Wyglądu nie oceniano (bez zrzutów); stosu i gruzu w tej sesji nie sprawdzano w Chrome (pokryte testami `solver`).

## W5–W6: ciężkie na lekkich, panel w częściach, Chrome (port 5199), 2026-12-22
- Ściana 2,25 t na 4 / 9 cegłach (skrypt, bez grafiki): zasypia po 0,52 s (przed W5 nigdy), cegły bez ruchu (przed: 0,5–0,8 m/s).
- PG-7 w domek (to samo ujęcie co w W4): krater 3478 komórek; panele: cegła 20 cm w 1,5 m (1260 kPa średnio z lica, wcześniej 2318 kPa z jednego promienia) w 4 częściach (11 600 / 10 368 / 25 288 / 31 264 węzłów), dwa panele drewniane po 4 części. Zrzut: dach i pozostałe ściany stoją, części ściany leżą obok. Wygląd do oceny przez użytkownika.

## Część B (D8): opóźnienie detonacja → ciało, Chrome (port 5199), 2026-12-22
PG-7 w domek (ujęcie z W4), `__game.spawnDelays` (s, wszystkie ciała z jednego strzału):
| Wariant | Opóźnienia |
|---|---|
| przed (siatka na wątku głównym) | 5 ciał, mediana 2,63, maks. 2,81 |
| siatki ciał w workerach | 1,14–1,20 |
| + panele odrywane od razu po zgłoszeniu | 0,43–1,20 |
| + analiza paneli od detonacji, równolegle z szybami | 0,63–0,79 (mur) |
| + ocena od najbliższego, dwa przebiegi | 0,44–0,93 |
Cel 0,3 s nieosiągnięty. Analiza paneli: 410 ms obliczeń (ocena 77 ms, reszta to zbieranie przebiegów) w ok. 70 klatkach po 4 ms.

## Ekstrema z logów po W5–B9 (2026-12-22, wieczór; bez grafiki)
Logi od 18:00: prędkości ciał do 6e20 m/s i 9,4e20 rad/s (port 5199, moje sesje 19:23–20:49), do 100 m/s (limit) i 760 rad/s (sesja użytkownika 21:05–21:06), wszystkie przy PG-7 w domek. Odtworzone bez grafiki (krater + panele w częściach + ciała, 3 s, `tests/house-blast.test.ts`):
| Wariant solvera | Maks. prędkość ciała | Maks. ω |
|---|---|---|
| przed W5 (W4) | 6,6 m/s | 35 rad/s |
| W5–B9 (z błędem) | 80–214 m/s | 776 rad/s |
| podpora nieruchoma tylko w spoczynku | 34,7 m/s | 167 rad/s |
| + warm start 90% z limitem | 7,9 m/s | 51 rad/s |
Przyczyny i poprawka: docs/MATERIALS.md „Solver kontaktów”. Ściana 2,25 t na 4 i 9 cegłach dalej zasypia po 0,52 s. Nowy test zawodzi na wersji z błędem (214 m/s) i przechodzi po poprawce. Dalej: „materiał bez połączenia z gruntem” do 47 785 węzłów to dach, który odrywanie po panelach wycinało kilka klatek po audycie (audyt stał w kolejce przed plastrami odrywania); audyt po panelach rusza teraz po ostatnim plastrze, a audyty frontu wybuchu (zwykła droga odrywania) nie zgłaszają ekstremum. Sterta JS > 1500 MB: od rana przy każdym wczytaniu poligonu (1,65–1,95 GB, skoki do 2,7 GB), nie regresja; otwarte w „Wydajność i pamięć”. e2e: scenariusz z nowym ekstremum prędkości ciała jest teraz oblany (`extremeCount`).

## PG-7 w linię ścian poligonu (2026-12-22, wieczór; bez grafiki, `tests/house-blast.test.ts`)
Zgłoszenie: strzał w ścianę USA łamał ścianę EU obok i lite drewno 5 m dalej, stal pękała „w kopertę”.
| Strzał PG-7 w | Przed (pęka) | Po (pęka) |
|---|---|---|
| ścianę USA | USA, EU (3 panele 14–42 kPa przy 75–243 kPa), lite drewno (22,8 wobec 15,8 kPa), beton 10 cm 4 m za linią, blacha 9 m | USA, beton 10 cm 4 m za linią (45 kPa wobec 22) |
| lite drewno 10 cm | drewno | drewno (138 wobec 81 kPa; pasy wzdłuż włókien) |
| płytę stalową 5 cm | stal (4 części), drewno obok | nic (stal ugina się, nie odrywa) |
| domek (ujęcie z W4) | beton 20 cm, mur 20 cm, deski | nic (mur pęka, za mały impuls do przewrócenia) |
Model: docs/BALLISTICS.md „Obciążenie panelu z obu lic”. W grze (Chrome) niesprawdzone. Test łańcucha solvera używa teraz 3× PG-7 (12 ciał), żeby gruz nadal się zderzał; na starym solverze z błędem W5 zawodzi (136 m/s). Deterministyczność: ciało z siatką w plastrach (bez workerów) rusza od razu (`meshArriving`), dawniej stało zamrożone tyle klatek, ile trwało budowanie siatki, więc ten sam test raz przechodził, raz nie.

## Wydajność paneli, lewitacja, uspokojenie sterty (2026-12-22, noc; bez grafiki)

| Pomiar | Przed | Po |
|---|---|---|
| „fala: panele ścienne” w grze (logs/, po e6663f8) | śr. 526 ms, maks. 779 ms na klatkę | nie mierzono w grze |
| Linia ścian, ocena paneli (tsx) | 2657 ms, 5274 trasy | 200 ms, 249 tras |
| Linia ścian, najdłuższy krok zadania (tsx) | 139 ms | 31 ms |
| Ściana wbita wierzchem w strop o 1 komórkę, 3 s | +9 cm w górę (w strop) | −2,4 cm (w dół) |
| PG-7 3× w domek, po 12 s: ciała / nieuśpione | 126 / 79 | 50 / 17 |
| j.w., energia ruchu 10–12 s (próbki co 1 s) | 4,8–133 J | 0–10 J |
| j.w., solver bez grafiki | 16–20 ms/klatkę | ok. 9 ms/klatkę |

Chrome: niesprawdzone.

## Seria PG-7 w gruz ściany EU (2026-12-23; bez grafiki, `tests/rubble-shots.test.ts`)

Logi z gry po 3a93664: gruz przy ścianie EU dostawał 1,9e5 i 2,7e7 m/s kilka sekund po wybuchu, bez udaru. Odtworzone bez grafiki (3. strzał w gruz, t = 23,78 s: ciała 59 i 146 kg z 0 do 64–80 m/s w jednej klatce; zakleszczone między stykami terenu o przeciwnych normalnych, impulsy do 49 600 N·s). Przyczyna: pseudo-impulsy korekty wnikania bez limitu. Po limicie 0,3 m/s na ciało: 0 ekstremów ciał w 3 strzałach; bez limitu test oblewa (24 ekstrema). Test łańcucha w domek mierzy teraz prędkość obwodową po próbkach ciała (|ω × r|), nie |ω|·promień otoczki (listwa 0,9 kg obracająca się wokół długiej osi dawała 24,5 m/s „na obwodzie”).

## Ściana EU, drzwi stalowe, wiszące bryły (2026-12-23; bez grafiki)

| Pomiar | Przed | Po |
|---|---|---|
| PG-7 prosto w ścianę EU: materiał ściany po następstwach | 39% (24 z 59 tys. węzłów) | 86% (51 tys.), odpada ok. 28 kg ścianek przy wyłomie |
| Strzał w ścianę USA: panel z drzwiami stalowymi 4 m dalej | „beton” 3,68 m² z drzwiami, eq 39,6 / nośność 40,6 kPa (w grze 23 / 22 kPa: pękał w 4 częściach) | beton 2,16 m² (eq 36 / 44 kPa) i osobne skrzydło ze stali (ugina się, nie pęka) |
| Wiszący dach po serii strzałów w domek (log 08:51, 5 strzałów) | 57,6 tys. węzłów (odtworzenie: 67 tys.) uznane za wiszące i wycięte jako ciało | audyt uznaje dotyk dolnej ściany okna za połączenie: nic nie wisi |
| Ciało „w powietrzu” 40,8 kg, 0 własnych styków, v = 0 (log) | zgłaszane | styki innych ciał liczą się jako podparcie; przyczyna niepotwierdzona |

Chrome: niesprawdzone.

## Wydajność: udar ciał w plastrach (2026-12-23; bez grafiki, siatki ciał w osobnym zadaniu jak w workerach)

Seria 7 strzałów PG-7 (domek, ściana EU), 6 s symulacji po każdym, budżet solvera 6 ms. Najgorsza klatka `FragmentSystem.update`: 100 ms (analiza przekrojów udaru 30–70 ms w jednej klatce) → 45 ms; dalej kosztują kruszenie przy styku z przebudową pola (do 25 ms) i podział ciała po pęknięciu (`breakPieces`, do 20 ms). W grze (logi 2026-12-23) etap „ciała sztywne” miał 92–161 ms. Cel 8,3 ms nieosiągnięty. Przebiegi przed i po nie są identyczne (inne czasy wyniku udaru), więc porównanie jest przybliżone.

## Wydajność: analiza paneli bez alokacji przy zbieraniu przebiegów (2026-12-23; bez grafiki)

Strzał PG-7 w ścianę USA (57 paneli): całość `AirPanelJob` 1217 → 477 ms; najdłuższy pojedynczy krok 72 → 30 ms przy zimnym JIT (pierwszy wybuch w sesji), 11 ms po rozgrzaniu (wcześniej ok. 31 ms). Przyczyna: odczyt próbki tworzył tablicę [x, y, z] przy każdym wywołaniu (1/4 czasu), a przerwania były co dwa rzędy kolumn niezależnie od ich długości; teraz co 60 tys. odczytów. Wyniki paneli bez zmian (pełny zestaw testów).

## Wydajność: promienie przez ciała (2026-12-23; bez grafiki)

Osłanianie fali przez ciała (`bodiesTransmission`, 5 promieni na ciało przy każdym wybuchu; każdy promień pytał wszystkie ciała, każde pytanie tworzyło nową macierz obrotu każdego ciała): 155 promieni przy 31 ciałach 14,6 → 9,5 ms (kula otaczająca w `CompositeWorld`, pamiętana poza ciała). Koszt rośnie z kwadratem liczby ciał; w grze przy 91 ciałach etap „detonacja: pęd ciał” miał 36–66 ms (po zmianie niezmierzone w grze).

## Gra (Chrome) e2e po poprawkach 2026-12-23 (build statyczny, pełny przebieg 31 scenariuszy)

| Scenariusz | Wynik | Uwagi |
|---|---|---|
| 28 z 31 | OK | |
| L12 fala na panel | w pełnym przebiegu „pęka 2”, osobno „pęka 1”: OK | zależność od kolejności scenariuszy (jak wcześniej) |
| L6 upuszczanie | w pełnym przebiegu 2 nowe ekstrema ciał, osobno OK (bez ekstremów) | nieodtworzone osobno |
| L11 krater 0,4 kg TNT przy betonie | 38 859 cm³ w grze = 38 750 cm³ `blastField` (0,3%), ale poza przedziałem scenariusza 2000–20 000 | krater urósł 5,5× (7063 → 38 750 cm³) w W1 (`fbe5e11`, 2026-12-22): kruszenie lica przy p_r ≥ f_c z zanikiem w głąb exp(−x/0,25 m) sięga ok. 0,6 m w głąb; z literatury krater 0,4 kg przy betonie to rzędu kilku litrów. Otwarte (TASKS) |

Audyt wiszących brył: dach domku (log 08:51) odtworzony bez grafiki i poprawiony; w grze po poprawce niesprawdzony osobno.

## Wydajność: próbki powierzchni ciała w kubełkach (2026-12-23; bez grafiki)

`pickSamples` (najdalszy punkt, do 512 próbek z 6000 punktów) był większością kosztu podziału ciała, kruszenia przy styku i przebudowy: 11,6 → 1,7 ms na wywołanie (kubełki przestrzenne, pomijanie kubełków, które nie mogą się zmienić; wynik identyczny co do bitu, `tests/picksamples.test.ts`, także dla płyty i odcinka). Najgorsza klatka ciał w serii 7 strzałów 45 → 39 ms (teraz dominuje solver kontaktów przy kilkunastu ruchomych ciałach; pomiar z instrumentacją każdego wywołania, więc zawyżony). Cel 8,3 ms nieosiągnięty.

## D8: pierwszy pękający panel, przebieg 3 m (2026-12-23, bez gry)
Poligon, PG-7, analiza paneli z budżetem 4 ms na klatkę (skrypt `firsthit`, kod zbudowany esbuild, rozgrzany).

| Ładunek | Pierwszy panel przed | Po (przebieg 3 m) | Łączny koszt przed / po |
|---|---|---|---|
| (11,67; 1,79; 3,49) | brak paneli | brak paneli | 455 / 433 ms |
| (14,1; 1,4; 3,45) | 15 klatek (0,25 s) | 3 klatki (0,05 s) | 405 / 407 ms |
| (28,29; 1,6; 4,53) | 19 klatek (0,32 s) | 5 klatek (0,08 s) | 399 / 409 ms |

Wynik końcowy (posortowane panele, ślad, pomieszczenia) identyczny co do bajtu w 10 wybuchach (5 miejsc × 2 ładunki).

## surfaceSamples bez `get` (2026-12-23, bez gry)
Punkty powierzchni ciała (po każdym `remesh`, kruszeniu i podziale) czytają sąsiadów wprost z tablicy zamiast 12 wywołań `DensityField.get` na węzeł. Wynik identyczny co do bitu (test `picksamples` „surfaceSamples”, 12 losowych brył z materiałem na brzegu pola). Profil serii strzałów (`prof`): czas własny `surfaceSamples` 26 → 21 ms łącznie; `breakPieces` po zmianie `pickSamples` ok. 5–10 ms na wywołanie (było ok. 13 ms, pojedynczo do 43 ms przy pierwszym wywołaniu). Najgorsza klatka ciał w skrypcie nadal 49 ms (pierwsze kruszenie przy udarze: `crush` + `remesh` dużego ciała); liczby wywołań solvera w tym skrypcie są zawyżone przez obwijanie funkcji do pomiaru.

## e2e zależne od kolejności (2026-12-23, Chrome, build statyczny na 5188)
- Pełny przebieg 31 scenariuszy przed poprawkami: 28/31 (L11 krater: pominięty z polecenia; L12 „pęka 2”; L6 2 ekstrema ω = 72 i 90 rad/s przy granicy 53,5 rad/s, słup 58,9 kg 0,6 s po upadku). Przebieg „L1…” (9 scenariuszy): L1 200 kg „trzyma, brak ciał” (w dzienniku przerwy między klatkami 17, 40 i 113 s: przeglądarka wstrzymała klatki okna w tle, a test czekał zegarem ściennym).
- Odtworzenie L6 bez gry (`l6.ts`, 10 prób na wariant): przy 1/30 s i 0,1 s na klatkę słup 288 kg nie pękał wcale, przy 1/60 s pękał na 4 części. Po rozpatrywaniu udaru w kroku bez budżetu: te same 7 części przy 60, 30 i 10 Hz; z budżetem 6 ms pęka przy każdym tempie (liczba części zależy od plastrów).
- Po poprawkach (czas gry w e2e, udar w kroku, żywe przebiegi paneli, ekstremum ω z prędkości punktów, reset presetów z uszkodzeniami) pełny przebieg 31 scenariuszy (build statyczny, karta podtrzymywana): **29/31**, 0 ekstremów ciał, 0 błędów. L1, L6, L12 zaliczone. Oblewają: L11 (krater W1b, pominięty z polecenia) i „szyba pancerna: trzy trafienia” (trzeci strzał przebija; w powtórzeniach na jednej stronie także na f6362ea sprzed zmian: 1/4; TASKS E2E-S).

## Logi 2026-12-23: ekstrema, ściana USA „w kopertę” (bez gry, potem Chrome)
- Nowe ekstrema (test `extremes`, 13 przypadków): energia z niczego (scena, ciało; granica rośnie z masą), spadek ≠ g, przenikanie w teren i przez ciało, tempo symulacji przy spadku, prędkość ponad bezpiecznikiem kroku. Pełny łańcuch PG-7 w domek (`house-blast`) i `aftermathsim`: 0 nowych ekstremów. Seria strzałów `prof` (28 ciał, budżet 6 ms): „tempo symulacji przy spadku” do 0,69 (budżet kroków ucina czas: ciała spadają w zwolnionym tempie).
- Sprężyna zawiasu: zawias stalowy z √(k/I_min)·dt = 4: jawnie 800 rad/s (bezpiecznik), niejawnie drgania gasną (< 1 rad/s).
- Ściana USA, OG-7V w wał (11,80; 1,20; 4,99), łańcuch krater → panele (`yieldLinePieces`): przed poprawką 2 pasy pionowe 1,00 × 2,50 m + 2 paski 1,95 × 0,25 m (jak w logu gry: 20514, 20187, 2286, 2380 węzłów); po poprawce 2 połowy 1,95 × 1,25 m (pęknięcie poziome przez słupki) + 2 trójkąty boczne 0,30 m.
- e2e (Chrome, build statyczny e5f6d22 bez zmian kodu, 31 scenariuszy): **30/31**, oblewa tylko L11 (krater W1b, pominięty z polecenia); szyba pancerna tym razem zaliczona (E2E-S dalej niestabilne). Nowe logi w przebiegu: „tempo symulacji przy spadku” 0,20–0,70 (budżet kroków przy wielu ciałach); „przenikanie w teren” do 0,9 s: ciało 5 kg w (20,97; 0,58; 4,24) leży nieruchomo z 13–14 z 78 próbek w pełni w terenie; „energia z niczego” 9–20 J przy ciele 122,7 kg (promień 0,21 m, 11–19 styków, v ≈ 0,3 m/s): pompowanie przez solver kontaktów. Oba do analizy (TASKS LOG-P).
- 2026-12-23, dom na ulicy (LOG-H): po poprawce „dach pochyły jako płyta” (4d6d286) i zapisie zawiasu w zrzucie (13dbb9d) pełny e2e (Chrome, build statyczny, 31 scenariuszy): **29/31**, oblewają te same co wcześniej: L11 (krater W1b, pominięty z polecenia) i „szyba pancerna: trzy trafienia” (E2E-S, trzeci strzał przebija). Zgłoszenia w przebiegu: przenikanie w teren 4×, przez inne ciało 5×, tempo przy spadku 5×, sterta 3× + przyrost 2×, `late` 5×, wolne etapy i klatki. Brak ekstremów energii i prędkości ciał. Bez gry (`tools/streetsim.ts`, 2 detonacje z logu 19:09): dach pęka na 4 części od zginania (rozpiętość 3,6 m, było 0,03 m i jedna bryła 5,4 t); skorupa domu na zawiasie nie powstaje. Pomiar opóźnienia następstw (okno wycięcia dachu 218 × 89 × 217 komórek): plastrowanie po 5000 komórek daje 218 plastrów kruszenia (4,2 s obliczeń, mediana 12 ms) i 218 plastrów odrywania (3,2 s, mediana 9 ms; każdy plaster zalewa dom od nowa do gruntu), a odrywanie całego okna naraz to 0,46 s; przy budżecie 3–6 ms na klatkę to jeden plaster na klatkę, czyli ok. 7 s.

## Granat M67 (2026-12-25, Chrome, port 5199, laptop na baterii 2–4%, w tle skrypt drugiego agenta)
- Po uwadze „rzut za mocny” (ta sama data): 12 m/s zamiast 18,7, spod ręki 6 zamiast 7,5, większy opór toczenia; sprawdzone testem `grenade` i symulacją bez gry (na wprost: upadek 8,8 m, spoczynek 14,5 m; przed zmianą 15,7 i 56 m). Wynik poniżej jest sprzed tej zmiany.
- Poligon: rzut 18,7 m/s, odbicie od skarpy, toczenie, spoczynek po ok. 2 s, wybuch po 4,4 s. Szyby (14 m/s): zwykła przebita, granat 0,98 m za nią; hartowana rozsypana (zostało 9%); klejona cała na folii.
- Lochy: 0,6 m od zombie: jedno powalone, jedno zabite. Wybuch w dłoni zabija gracza. 0 błędów gry.
- Wydajność w tunelu (wybuch w powietrzu, 400 odłamków): etap `pociski` najgorzej 105 → 25 ms po zakolejkowaniu odrywania; najgorsze klatki nadal 75–80 ms (panele od fali 52 ms, lochy 47 ms). Pomiar orientacyjny (bateria, limit 30 kl./s).

## Lochy generowane (2026-12-25, Chrome, port 5199, komputer obciążony: load 14–27)
- Ziarno 1: obejrzane schody, rozwidlenie, magazyn, cele, studnia i korytarz: łuki niezasłonięte, sklepienia nad głową, 30/30 świateł.
- Klawisze M i Z, podpowiedź i przejście E w obie strony: działają; dziura po strzale jest po powrocie (liczba pustych węzłów identyczna, pamięć zmian 0,2 MB).
- Przejście sektora: 10–12 s przed poprawką, 3,7–4,3 s po niej (3 przejścia).
- RPG i zmiana sceny po 0,7 s: 0 błędów (dawniej `RangeError` w audycie).
- W zgłoszeniach: sterta JS 1,5–1,8 GB przy przejściu poligon → lochy i „ciało: przenikanie w teren” (na poligonie przy starcie), bez analizy w tej sesji.

## Pętla gry i skradanie (2026-12-25, Chrome, port 5199, komputer obciążony: load 10–13)
Kursor przejęty podstawiony skryptem, klawisze i mysz jako zwykłe zdarzenia; ziarno 1.
- Czyszczenie: 6 zombie (część śpi na ziemi), zejście zamknięte z licznikiem; po wybiciu wszystkich E prowadzi na poziom 2 (8 zombie), a po powrocie poziom 1 jest czysty i ma te same przedmioty.
- Skradanie 1,8 m od śpiącego przez 2,5 s: nie budzi. Strzał budzi: przy pierwszych wartościach (45 m) cały poziom naraz, zasięgi skrócone.
- Magazynek 30 → 27/60, po R 30/57; cios 50 przy pancerzu 50: życie 80, pancerz 20; Q leczy po 2 s i blokuje strzał; granat 2 → 1.
- Śmierć: podsumowanie, Enter zaczyna od poziomu 1. Fale: 3 zombie w pościgu, po fali przedmioty 12 → 17 (w tym upuszczony).
- 0 błędów gry. Nie sprawdzono: dłuższej zwykłej rozgrywki (trudność, liczba łupów), scenariuszy e2e, 16 zombie naraz.

## Rozwój między poziomami i miasto (2026-12-25, Chrome, port 5199, skala 35%, load 10–15)
Kursor przejęty podstawiony skryptem, gracz przenoszony skryptem, zombie w teście przejścia zabite skryptem.
- Miasto: gra zaczyna się z pistoletem; skrzynia otwiera się na E, strzelba podniesiona (6/14), klawisz 3 ją wybiera, klawisz 2 (brak broni) nic nie robi. Brama zamknięta przy 6 zombie, po wybiciu prowadzi do kwartału 2 (8 zombie), tam wybór ulepszenia i gra stoi.
- Śmierć: podsumowanie z trybem, trudnością i mapą, rekord zapisany osobno.
- Lochy, fale: po drugiej fali wybór ulepszenia, klawisz 1 je bierze. Powrót na poligon: dzienne światło i pełny arsenał.
- Klatki w mieście: ulica do 60, podwórko 45, z 16 zombie 41 kl./s (GPU). Budowa kwartału: do 1,9 s w jednym zadaniu, pod zasłoną tylko przy przejściu bramą.
- Zgłoszenia fizyki z samego miasta: 0. Dwa trafienia OG-7V (dom, podwórko; `SCENE=town tools/streetsim.ts`, bez gry): dach wytrzymuje, deska odpada, ekstrema: brak.
- Pełne testy: 988 z 991 w dwóch częściach równolegle; trzy (`extremes`, `scanjob`, `detach`) przekroczyły limit czasu pod obciążeniem, osobno przeszły.
- Nie sprawdzono: zwykłej rozgrywki od początku do końca, strzelania w mieście w samej grze, e2e.

## Różnorodność walki, nowe tryby i miasto (2026-12-25, Chrome, port 5199, skala 35%, load 14–30)
Kursor przejęty podstawiony skryptem, gracz i zombie ustawiani skryptem.
- Pancerz: 9 mm w pierś daje zachwianie, 0 J w ciele i komunikat; V od tyłu na opancerzonym: śmierć „cichy atak”. Krzykacz krzyczy i alarmuje.
- Kamień: zombie z „stoi” przechodzi w „szuka” z celem w miejscu upadku (3,4 m od gracza). Rzut wprost przed ścianę wraca pod nogi gracza i prowadzi do niego.
- Ucieczka: brama zamknięta bez klucza, otwarta po podniesieniu; pościg rusza. Polowanie: brama zamknięta, po śmierci celu otwarta, wypadają przedmioty.
- Szyld, gwiazdy i zabudowa w tle widoczne; lochy bez nich, na poligonie wraca dzienne niebo. Miasto 54 kl./s przy 5 zombie, lochy 50, poligon 56.
- Zgłoszenia poza czasem klatek: sterta JS (1607 MB; przyrost 643 MB przy zmianie sceny). Innych brak.
- Nie sprawdzono: zwykłej rozgrywki, karabinu na pancerzu w samej grze (jest test modelu), wyglądu księżyca, warsztatu, placu i kiosku z bliska, dźwięku krzyku.
- Pełne testy: 1004 z 1006 w dwóch częściach równolegle; dwa (`extremes`, `scanjob`) przekroczyły limit czasu pod obciążeniem, osobno przeszły.

## Prefaby i Deathmatch (2026-12-25, Chrome, port 5199, skala 35%)
- Przegląd wszystkich elementów katalogu. Poprawione: samochód (model od nowa), czerwona blacha na drzwiach, koszach i bramach (teraz szara), worki z piaskiem jako jedna bryła, schodkowe drzewa i kosze, karton wyglądający jak kamuflaż. Reszta bez uwag; kiosk obejrzany tylko częściowo.
- Deathmatch w mieście (ziarno 4) i lochach (ziarno 5): przeciwnicy biegają, celują, strzelają do siebie i do gracza; działa śmierć z odliczaniem, odrodzenie, wybuch z punktem dla gracza, przełącznik Z (0 → 5 przeciwników), blokada przejść, tabela końcowa.
- Pierwszy pomiar: gracz ginął w 0,3 s od jednej serii 5.56; obrażenia zmniejszone (`playerDamage` 0,6, limit na tułów 45). Potem 4 trafienia w lochach zabrały 45 HP i cały pancerz.
- Klatki: miasto 60 kl./s po wczytaniu mapy, lochy 43–60. Pojedyncze klatki 80–100 ms przy trafieniach zaraz po wczytaniu, sterta JS 2181 MB przy zmianie mapy.
- Nie sprawdzono: całego meczu rozegranego do końca (koniec wymuszony skryptem), zapisu rekordu, poziomów trudności łatwy i trudny.
- Pełne testy po scaleniu: 1023 z 1025 w dwóch częściach równolegle; dwa (`extremes`, `scanjob`) przekroczyły limit 5 s pod obciążeniem, osobno przeszły.

## Fizyka brył w workerze (2026-12-26, Chrome, port 5207, obciążenie 11–15, w tle gra drugiego agenta)
- 2026-12-26, fizyka brył w workerze (`?physics=worker`, gałąź `physics-tempo`, serwer dev): pełny e2e 31 scenariuszy: najpierw 29/31 (L11 znane, L6 „skutki []”: dziennik udarów nie wracał z workera), po poprawce L6 zaliczone (beton cut ×9, stal bend/bend), czyli 30/31 jak bez workera. 0 błędów. Ekstrema w przebiegu: przenikanie w teren (to samo ciało ok. 5 kg w (20,9; 0,6; 4,2) przy starcie także bez workera), tempo przy spadku, sterta JS. Pomiar tempa: docs/PHYSICS-WORKER.md (niewiarygodny przy obciążonej maszynie).

## Osłony, granaty, drużyny, postawy gracza (2026-12-26, Chrome, port 5199, miasto, ziarno 4)
- Gracz: oczy 1,62 / 1,05 / 0,35 m (stoi, kuca, leży), wychylenie 0,42 m. Klękanie, leżenie i zamach granatem przeciwników obejrzane na zrzucie.
- Walka 3 na 3 bez udziału gracza, ok. 80 s: 9 rzutów, wszystkie fazy osłony i ucieczka przed granatem wystąpiły, wynik 5:8, zero wyjątków. Mediana klatki 16,7 ms, 99% klatek poniżej 36,7 ms, najgorsza 61,8 ms, przy komputerze obciążonym innymi programami (load ok. 6–11 na 8 rdzeni), więc to nie jest pomiar wydajności samej gry.
- Nie sprawdzone: cały mecz do końca, wychylanie i leżenie w prawdziwej walce gracza, dźwięk.

## Piętra (2026-12-26, Chrome, port 5199, miasto, ziarno 5)
- Kamienica obejrzana z zewnątrz i od środka. Droga ze startu na wszystkie 7 stanowisk istnieje. Patrol bez walki, 39 s: 18% czasu na piętrze, 10 przejść między poziomami. W walce 3 na 3 przez 66 s (szansa na stanowisko 35%, potem podniesiona do 50%) nikt na górę nie dotarł.
- GPU w 16 ujęciach (te same miejsca, skala 0,35, bez postaci): przed piętrami 10–20 ms, po 6–17 ms; układ mapy jest inny, więc to tylko brak widocznego pogorszenia. Klatka 16,7 ms przed w 16 z 16 ujęć, po w 12 z 16 (reszta 18–25 ms).
- Walka: mediana 16,9 ms, 99% 44 ms, najgorsza 119 ms. Sterta karty 1,7–2,0 GB, szczyt 2,7 GB przy zmianie mapy.
- Powtórka przy wolnym komputerze (load ok. 3): walka 3 na 3 przez 120 s. Idący na stanowisko nie dają się już odciągnąć hałasem: na schodach i piętrze ok. 1% czasu (wcześniej 0). Mediana 17,1 ms, 95% 30 ms, 99% 52 ms, najgorsza 518 ms: pęknięcia pochyłej szyby samochodu.
- Poprawka `fractureTube` (przegląd tylko przy osi pęknięcia, wynik co do węzła ten sam, test `fracture-tube`): ten sam strzał 5,56 w szybę hartowaną 125 → 5,7 ms (pomiar w Node).

## Oszczędny zapis pola (2026-12-26, Node i Chrome, port 5199)
- Miasto (218 M węzłów) w Node: bufory procesu z migawką dla workera 3804 → 1625 MB, migawka i odtworzenie 2251 → 305 ms. Poligon 2238 → 874 MB, lochy 2356 → 970 MB, ulica 1481 → 602 MB.
- Chrome, miasto: proces karty 3,3 → 1,65 GB (po jednym odczycie `ps`).
- Szybkość starego i nowego kodu na przemian w Node (3 pary): próbkowanie pola, siatkowanie i wycinanie kul bez różnicy ponad rozrzut, przekroje najlepiej 79 → 68 ms.
- Chrome, jedna para na przemian, walka 3 na 3 w mieście, 25–43 s: najdłuższy postój przy wczytaniu 5,8 → 2,6 s; mediana klatki 18,3 → 16,7 ms, 95% 78 → 20 ms. Komputer był obciążony drugą kartą i innymi programami, więc to potwierdza tylko brak pogorszenia. Wcześniejsza próba nowej wersji przy load 12 dała medianę 26 ms.
- Bez wyjątków. Nie sprawdzone: długa gra z wieloma wybuchami i przejściami między sektorami.

## Produkcja bez przeciwników i dźwięków (2026-12-26)
- Zgłoszenie z GitHub Pages: 404 dla `models/zombies/*` i `sounds/*`. Adresy zaczynały się od `/`, a gra stoi w `/ballistico/`.
- Po poprawce: wersja zbudowana z `BASE_PATH=/ballistico/` i podana spod tego podkatalogu (Chrome, port 5197): modele 24/24, dźwięki 133/133, tekstury 52/52 z kodem 200, przeciwnicy w mieście walczą, zero wyjątków. Na samej stronie produkcyjnej do sprawdzenia po wdrożeniu.

## Modele 3D jako bryły (2026-12-26, Chrome, port 5199, płaszczyzna)
- Samochód 2,6 × 4,4 × 1,2 m (szerokość ze skręconymi kołami), 1153 kg; bariera 1031 kg, bryła 429 l wobec 439 l w modelu; szafka 92 kg, bryła i model po 176 l. Bez odpadających części.
- 14 strzałów 5,56: przestrzeliny w karoserii, wybite szyby. Dwa granaty: zerwany dach z drzwiami, w środku fotele i kierownica. Zero wyjątków. Bariery nie ostrzelano, uszkodzeń szafki nie oceniano.
- Zacięcie 727 ms: analiza przeciążeń wycięła całe auto (Z25); poza grą to samo daje dotychczasowy samochód.

## Wyposażenie z modeli w mapach generowanych (2026-12-26)
- Dojście od startu do każdego punktu zombie i skrzyni: 86 układów miasta (ziarna 1–84, 90, 123) bez zablokowanych miejsc; lochy ziarna 1–70 bez zablokowanych. Wcześniej wykryte i poprawione: meble przy skrzydłach drzwi, dwa skrzydła zamykające róg sali, stanowiska patrzące w mur sąsiada.
- Obejrzane na zrzutach (osobna przeglądarka bez okna, port 5199; rozszerzenie Chrome było rozłączone): winiarnia, kaplica, korytarz, zaplecze, ogródek. Granat dziurawi beczki, skrzynię i ławki; żelazna brama wytrzymuje jeden granat. Zero wyjątków. Najgorsza klatka po granacie: 239 ms (kaplica). RPG na bramę i dłuższej gry nie sprawdzono.

## Dolina i broń ciężka (2026-12-26, osobny Chrome bez okna, port 5199, 1280×633, pełna skala)
- Wczytanie 3,4–9,8 s, 60 kl./s w spoczynku. Sterta 978–985 MB (poligon 1017 MB), bez wzrostu po przejściu dolina → płaszczyzna → poligon → dolina.
- Mk 82 ze zwłoką w domu piętrowym: odpadło 194 z 215 t, zostały narożniki i część wieńca; średnia klatka 16,7 ms, najgorsza 23 ms w trakcie walenia. W innym przebiegu, zaraz po wybuchu, 92 ms.
- Nalot 8 bomb: dom piętrowy −36 t, dom z cegły −60 t, najgorsza klatka 27 ms; leje 3,2 × 0,8 m (wzór: 3,65 m przy pełnych 95 kg TNT, liczone z wysokością środka bomby).
- 4 × 155 mm w domu z cegły: pomiar w grze sprzed poprawek kolejności 44 t; bez gry jeden pocisk zdejmuje 138 → 105 t.
- „Odbuduj dolinę”, wejście do domu pieszo i powrót na poligon działają. Zero wyjątków.
- Ekstrema bez gry: „duża bryła przenika przez sąsiada”, „przenikanie w teren”, tempo poniżej 0,7. Nie sprawdzono: ustawień domyślnych użytkownika, dłuższej gry, dźwięku.

## Deformacja pocisku, cienkie płyty i shader ścian (AF7, AF8, Z6; 2026-12-26, Chrome, port 5210)
- Vitest: 1041 z 1041 w trzech częściach równolegle, build i typecheck bez błędów.
- E2e, pełny przebieg: 29 z 32. L11: znany krater W1b (38,9 l). „Śrut 00 buck”: 8,8 cm w drewnie przy granicy 8 cm; zakres poszerzony do 9 cm (próby strzeleckie: 5,7–7,6 cm, model za głęboko o ok. 16%). „Cegła: 9 mm”: głębokość dobra (2,8 cm), oblana przez zgłoszenie „ciało: przenikanie w teren” od 5-kilogramowego ciała w (20,96; 0,55; 4,24), które pojawia się przy starcie poligonu od 2026-12-23. Powtórka na świeżej scenie: śrut i cegła zaliczone; „luźna cegła” raz oblana przez to samo zgłoszenie, raz zaliczona (4,3 cm wobec 4,2).
- Oczekiwania e2e dla cegły zmienione: wcześniej wpisane były wyniki starego modelu (5.56: 14,8 cm), teraz FM 3-06.11 (okładzina z cegły zatrzymuje 5.56): zmierzone 8,2 cm (5.56) i 10,0 cm (7.62).
- Błędów i zawieszeń: 0. Nie oceniono: wyglądu dziur, szyb i bloomu (do oceny użytkownika).
