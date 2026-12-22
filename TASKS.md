# Zadania

Legenda: [x] zrobione, [ ] do zrobienia

## M-1: Koncept i harness (zrobione)
- [x] Struktura repo, TypeScript, Vitest, tsx
- [x] Dane: bronie, amunicja, materiały (JSON)
- [x] Rdzeń: lot pocisku z oporem, penetracja, rykoszet, symulacja ze sweepem
- [x] Testy: opór, grawitacja, brak tunelowania, penetracja, rykoszet, determinizm
- [x] `npm run lab` – tabela penetracji

## M0: Szkielet gry
- [x] Vite + Three.js, pętla gry (balistyka ma własny stały krok 1/240 s)
- [x] Kamera FPS, pointer lock, WASD (noclip; skok i kolizje z podłożem jeszcze nie)
- [x] Prosta scena z oświetleniem, cieniami i mgłą

## M1: Balistyka w grze
- [x] Adapter rdzenia do gry (wystrzał, rozrzut z `spreadMoa`)
- [x] Wizualizacja pocisków (model, slow-mo) i debug toru (smugi/tracery jeszcze nie)
- [x] Przeładowanie (V), magazynki, rate of fire, odrzut z pędu pocisku i masy broni (`core/weapon.ts`, `tests/weapon.test.ts`); zostaje: animacje i dźwięk
- [x] Wybór amunicji (klawisze 1–7, HUD)
- [ ] Rozszerzyć testy: rozrzut statystyczny, trajektoria vs tablice balistyczne

## M2: Materiały i penetracja w grze
- [ ] Świat testowy "range lab": ściany z każdego materiału o różnych grubościach
- [x] Overlay debug: punkty trafień, energia resztkowa, wynik (stop/przebicie/rykoszet)
- [ ] Panel strojenia parametrów w locie (hot-reload JSON)
- [ ] Replay strzału z seedem

## M3: Pole gęstości i destrukcja
- [x] Prototyp: siatka gęstości + Surface Nets, render w Three.js, strzały przez rdzeń balistyki (`npm run dev`) – czeka na ocenę wyglądu i wydajności (go/no-go)
- [ ] Przeniesienie meshowania do web workera
- [x] Struktura chunków (32³, komórka 2,5 cm), puste/pełne chunki bez meshowania, brak szwów (test szczelności)
- [ ] Materiały per komórka, tekstury triplanarne, normalne z gradientu
- [x] `World.raycast`: marsz 1/4 komórki + bisekcja, grubość ciągłej bryły wzdłuż toru (do optymalizacji: DDA)
- [x] Ubytki gęstości: tunel, krater wejścia, odprysk wyjścia, żłobek po rykoszecie
- [x] Przebudowa tylko dotkniętych chunków (+ sąsiedzi)
- [x] Budżet czasu na klatkę dla przebudowy (4 ms)
- [x] Łączność (przeszukiwanie od fundamentu) i odrywanie fragmentów jako osobne gładkie ciała (własna fizyka bryły sztywnej, wtapianie jako gruz); stoisko „SŁUPY”
- [x] Wytrzymałość połączeń: kawałek na cienkim mostku (< 3 komórki) odpada; oderwane kawałki są celami (zniszczenia, pęd); naprawa podskakiwania kawałków na ziemi
- [x] Stoisko „WAHADŁO”: stalowa tarcza na łańcuchu (symulowany, trafialny, zrywany ogniwo po ogniwie), spada po zerwaniu łańcucha lub zniszczeniu zaczepu
- [x] Przeciążone mostki odpadają pod ciężarem (`holdMPa`), wtapianie kawałków tylko w stabilnym podparciu, trafienia w spadające kawałki w układzie lokalnym, strzał w łańcuch buja tarczą
- [x] Kawałki na zawiasie: wiszące na wąskim przekroju uginają się i bujają (sprężyna obrotowa), pękają wg materiału (kruche / włókniste ze słojami / ciągliwe)
- [x] Stoisko BELKI: deski na podporach (ugięcie i pękanie wg wzorów belki, słoje wzdłuż/w poprzek), stalowe kostki, K dokłada obciążenie
- [x] RPG-7: głowica kumulacyjna (wybuch + strumień), `data/warheads.json`, `tests/blast.test.ts`, `tools/blast.ts`, `tools/jet.ts`
- [x] Stoisko WYBUCHY (domek, osłona, skrzynie), wybuch przyrostowy (krater rośnie falą w klatkach), osłanianie ciał terenem
- [ ] Wybuch: fala ciśnienia w powietrzu, dym/pył, osłanianie ciał przez inne ciała, samozniszczenie rakiety po dystansie
- [x] Stabilność oparcia: zgniatanie, mimośród (przewracanie spójnych konstrukcji), poślizg z tarciem w jednym `sectionCheck` (`tests/section.test.ts`, `tests/support.test.ts`, `tools/scanlab.ts`)
- [x] **Obciążenia dynamiczne (udar)** (zrobione: patrz docs/MATERIALS.md „Udar”, stoisko UDAR; zostaje: limit siły nośnością gruntu, udar pocisk-ciało, skrócenie zgniecionego słupa): upadek lub uderzenie ciała nie niszczy ani ciała, ani celu (np. słup 3 m z 2 m na płot: słup powinien pęknąć, płot się uszkodzić). Plan: impuls kontaktu → siła zastępcza → `sectionCheck` na przekrojach ciała i `applyImpact`-podobne zniszczenie po stronie celu z energią kinetyczną
- [ ] Zgniatanie: skracanie słupka zamiast odcinania kawałka; nośność gruntu
- [x] Kolizje ciało–ciało i solver impulsów skumulowanych (ciężkie bloki nie podskakują, nie przenikają; `tests/bodies.test.ts`, `tools/drop.ts`, `tools/pile.ts`)
- [ ] Belki: obciążenie od kostki leżącej na kostce; belki spoza sceny (dowolna deska/płyta w świecie); obciążenie rozłożone
- [x] Jeden model nośności (`core/section.ts`, `world/structure.ts`): naprężenie od ciężaru w przekroju netto, wytrzymałość wg materiału i słojów; ściana EU na pasku, wspornik, belka i zawias liczą tym samym; wykrywanie bez progów szerokości
- [x] Tryb debugowania (F3): odblokowany kursor, menu, wydajność/symulacja na żywo, siatka, bez mgły, FOV, pauza/krok/skala czasu, obwiednie i zawiasy ciał, wyniki analizy nośności po strzałach, inspektor punktu i sucha analiza nośności (podgląd), zrzut ekranu (F2)
- [ ] Kalibracja zawiasów (omega, holdMPa, yieldMPa) na wrażenie z gry; stal nie pęka od 9 mm; zawias ciągliwy bez testu wizualnego
- [ ] Kalibracja zerwania drutu łańcucha: 9 mm i slug 12 ga nie zrywają ogniwa 6 mm (model penetracji), realnie zerwałyby
- [ ] Łańcuch: przenoszenie obciążenia i obracające się ogniwa (teraz ciężar niesie lina)
- [x] Gruz: pociski w locie liczą tor od nowa, gdy ruchome ciało wejdzie im w drogę (`FlightHooks`, stoisko GRUZ). Pociski wbite w kawałek jadą razem z nim, przenieść szukanie odciętych brył do workera, jeśli wydłuży klatki (do 9 ms)
- [x] Cząsteczki per materiał (odłamki, drzazgi, pył, iskry); decale jeszcze nie
- [ ] Ocena Dual Contouring, jeśli rogi ścian będą zbyt zaokrąglone
- [ ] Testy: raycast i grubość, łączność, tunel vs grubość, wydajność przebudowy chunka

- [x] Podział ciała po zniszczeniu (`FragmentSystem.split`): przestrzelona tarcza dzieli się, odcięta połówka spada
- [x] Stoisko „DESKI PIONOWE” (słoje pionowe / poziome) i kołysanie wspornika z odpowiedzi na pęd (bez progów smukłości)
- [ ] Stabilność oparcia: sprawdzanie ściskania, przewracania wokół krawędzi podparcia i poślizgu po skośnym pęknięciu (teraz tylko rozciąganie/zginanie/ścinanie od ciężaru)
- [ ] Obciążenia dynamiczne (udar, bezwładność uderzającego ciała) w analizie nośności, nie tylko statyczny ciężar
- [ ] Rozdzielczość analizy poniżej 5 cm (cienkie przekroje 1 komórki widzi tylko wykrywanie spójności); dowolne powierzchnie cięcia zamiast jednego frontu odległości
- [ ] Lita ściana drewniana jest fizycznie sztywna (ugięcie ~2 mm od karabinu): rozważyć stoisko z cieńszą ścianą, żeby pokazać granicę widocznego kołysania
- [ ] Debug: histogram czasu klatek, eksport zrzutu z nakładkami i metadanymi (seed, stan), zapis/odczyt stanu sceny

## Zrobione po przeglądzie prototypu
- [x] Okrągłe wgłębienia (czasza kulista, min. promień 2,2 komórki), poprawiony koniec tunelu
- [x] Deformacja po drugiej stronie bez przebicia: wybrzuszenie (stal) i odprysk (beton, cegła, drewno)
- [x] Pocisk jako obiekt 3D lecący po torze z symulacji (T – prędkość/slow-mo), zniszczenia w chwili trafienia, przy penetracji leci dalej
- [x] Podpisy ścian na mapie; ściany referencyjne USA (sklejka + słupki + wełna + płyta g-k) i EU (pustak + tynk cementowy)
- [x] Raycast dzielący bryłę na warstwy według materiału (ściany warstwowe)
- [ ] Przebudowa chunków w workerze: strzał przez ścianę EU przebudowuje ~16 chunków (~40 ms, hitch w głównym wątku)
- [x] Realistyczne zniszczenia wg materiału: kruszenie (beton/cegła), pękanie wzdłuż słojów (drewno), krzyż i rozwarstwienie (sklejka), pył, wgniecenie (stal)
- [x] Naprawa błędu: zniszczenia rosły z kątem padania (pełna kula zamiast czaszy po stronie materiału); ~30 l na strzał -> ~0,5 l
- [x] Pociski zostają w scenie po zatrzymaniu (wbite w materiał, spadają po jego zniszczeniu); odłamki zależne od materiału
- [ ] Kalibracja kraterów do realnych rozmiarów (teraz 5.56 w beton ~0,5 l; ograniczenie: siatka 2,5 cm wymusza kratery >= 2 komórki)
- [x] Szkło: promieniste i pierścieniowe pęknięcia, odpadające odłamki (stoisko SZKŁO, `tests/glass.test.ts`); szkło hartowane i klejone też są; zostaje: wybuch na szyby z dużej odległości, drobnica hartowanego jako ciała zamiast pyłu
- [ ] Szkło/okno w ścianie, drzwi, ściana nośna z zbrojeniem
- [ ] Rozmieszczenie wybrzuszeń/odprysków dla ukośnych trafień (teraz zakłada prostą ścianę)
- [ ] Smuga/ślad pocisku, gilzy, iskry i pył przy trafieniu

## M4: Zawartość MVP
- [ ] Mapa strzelnica + budynek (cegła, beton, drewno, szkło, stal, ziemia)
- [ ] 4 bronie z animacjami i dźwiękiem
- [ ] 7 rodzajów amunicji, UI wyboru
- [ ] Cele strzeleckie (tarcze, butelki) i prosty licznik

## M5: Wydajność i polish
- [ ] Meshowanie i destrukcja w web workerze
- [ ] Profilowanie (cel: 60 FPS przy intensywnym ostrzale)
- [ ] Dźwięk (strzały, trafienia per materiał, rykoszety)
- [ ] Menu, ustawienia, mobile-off, build produkcyjny

## Otwarte decyzje
- [x] Rozmiar komórki: 2,5 cm (5 cm = kwadratowe dziury). Pomiar: 14,5 M punktów, 72 MB, pełne meshowanie ~460 ms, ~694 tys. trójkątów, przebudowa po strzale 2–9 ms
- [ ] Redukcja trójkątów na płaskich ścianach (greedy/adaptacyjne meshowanie), jeśli FPS będzie za niski
- [ ] Czy gruz kolizyjny ma wpływ na pociski
- [ ] Śrut strzelby (wiele pocisków vs uproszczenie)
- [ ] Kalibracja drewna i pistoletu (patrz docs/BALLISTICS.md)
- [x] Optymalizacja renderu: mapa cieni tylko po zmianie geometrii, przebudowa chunków z budżetem 4 ms/klatkę, współdzielone zasoby (bez alokacji na strzał), rozgrzewka shaderów, HUD 4 Hz, pomiar najgorszej klatki

- [x] Wybuch: pole uszkodzeń, odprysk od tyłu, fala powierzchniowa, mur z cegieł na zaprawie (docs/BALLISTICS.md). Do oceny w grze: wygląd ścian po serii trafień; najgorsza klatka po wybuchu w domek: front ≤ 6,5 ms, kruszenie/odrywanie warstwami ≤ 9 ms; została analiza przeciążeń (50–150 ms, zalewanie całej konstrukcji).
- [ ] Analiza przeciążeń (`scanSections`) wznawialna w porcjach, żeby ostatnia długa klatka po wybuchu zniknęła.
- [ ] Belka na dwóch podporach w `scanSections` (nadproże, dach między ścianami): zginanie w środku rozpiętości jest dziś niewidoczne; próba z płatami i obszarem przypisanym dała fałszywe awarie (sztywne połączenie dach–mur) i 4× koszt; patrz docs/MATERIALS.md „Znane ograniczenie: rozpiętość między podporami”.
- [x] Stoisko DACH (tools/roof.ts, tests/roof.test.ts): dach 5 cm, wspornik pęka, bez podparcia spada.
- [x] Pył i dym po wybuchu (render/dust.ts); sprzątanie: kawałki w locie nie wtapiają się w powietrze, odłamki w spoczynku spadają gdy zniknie podłoże, pociski wbite w znikający materiał spadają okresowo. Do oceny w grze: wygląd i gęstość chmur, brak wiszących obiektów.
- [x] Koszt solvera ciał: próbki kolizji z rozstawem 2 komórek (stoisko STOS, `tools/brickpile.ts`): 20 cegieł p95 11 → 1,8 ms. Usypianie swobodnych ciał w spoczynku jest; zostaje: wyższy limit ciał.
- [x] Łapanie błędów w pętli gry, zapis do `logs/` i watchdog zawieszeń (`src/render/crashlog.ts`, `vite.config.ts`). Otwarte: nieskończona pętla w kodzie synchronicznym jest tylko wykrywana (po zawieszeniu), nie przerywana; ewentualnie dodać limity iteracji w `BlastJob`/`detach`.
- [ ] Przejrzeć logi `extreme` z gry i poprawić model tam, gdzie wartości są nierealne. Z pierwszego pomiaru (ściana EU, 3 strzały): prędkość kątowa małych kawałków do ok. 100 rad/s po kilku kontaktach (artefakt solvera?), kawałki 1–5 kg po 17–40 m/s od ładunku (zgodne z modelem energii, do oceny).
- [ ] `FragmentSystem.blast` kosztuje ok. 7 ms na małe ciało (marsz 1500 promieni + `split`/`remesh`); zniszczenia ciał idą teraz do kolejki `work` (po jednym ciele na etap). Dalsza optymalizacja: ograniczyć marsz do okolicy ładunku.

## Zrobione 2026-12-19 (wieczór)
- [x] Hartowane szkło jako drobnica na ziemi (`DebrisSystem.cullet`), pęd pocisku z jednego wzoru (`projectileImpulse`) i masa utkniętego pocisku, fala wybuchu w powietrzu (szyby, osłanianie przez ciała), tynk jako osobny materiał z odspajaniem, stoisko CELE (manekiny).
- [ ] Pocisk w locie nie oddaje pędu ciałom przez rykoszet od ciała w drugim ciele (kolejne trafienia liczone osobno); fala w powietrzu nie przewraca lekkich ciał (tylko szyby); manekiny nie ruszają się same (nie ma przeciwników z AI).

## Zrobione 2026-12-19 (noc 2)
- [x] Presety materiałów złożonych (10 stoisk), nowe materiały (pvc, poliwęglan, blacha zastępcza, piasek, tkanina, szamot), przekrój złożony w analizie nośności (żelbet), dwa materiały na blok analizy, scalanie płaskich ścian w siatce (11× mniej trójkątów), `airBlastFraction`.
- [ ] Belka na dwóch podporach (zginanie w środku rozpiętości) i nadproże z przewagą nad samymi cegłami; ogień i temperatura (komin, drewno); rozwarstwienie szyby pancernej; drzwi wyrywane z zawiasów wybuchem.

## Edytor mapy (2026-12-19)
- [x] Edytor w grze (Tab): narzędzia, prefaby, presety, cofanie, zapis/wczytanie (docs/EDITOR.md).
- [x] Podgląd półprzezroczysty (siatka z materiałami), katalog z kategoriami i wariantami, elementy długie (belki, płoty), scena „Ulica”, devtools w akordeonach z przyciskami zamiast skrótów klawiszowych (2026-12-19).
- [ ] Do oceny w grze i poprawy: ergonomia sterowania, zapis zniszczeń (tylko operacje edytora), większe płaszczyzny (limit pamięci), skrzynki/ciała/obiekty ruchome w edytorze (nie ma), przesuwanie zaznaczenia.

## Runda naprężeń (2026-12-19 – 2026-12-21)
- [x] Wyboczenie (Euler/Johnson, `bucklingStressPa`), belka na dwóch podporach (`evalSpan`), nietknięty materiał poza oknem analizy (`DAMAGE_ZONE_BLOCKS`)
- [x] Przegub plastyczny stali (`plasticRatio`, `ductileRupture`, `ductileHolds`, `updateJoint`), sprężyna zawiasu k = I·ω² z prawdziwym tensorem bezwładności i wstępnym napięciem
- [x] Naprawa „kwadratowych” kraterów HEAT (jitter addytywny w `carveSphere`)
- [x] Stoiska nośności: ŚCISK I WYBOCZENIE, ZGINANIE NA DWÓCH PODPORACH, WSPORNIKI, ROZCIĄGANIE I STYKI, PLASTYCZNOŚĆ STALI (`world/loadstands.ts`, `tests/loadstands.test.ts`)
- [x] Układ stoisk w trzech grupach (3×2) za starą linią ścian, `standOrigin`/`standIndex`, przyciski „IDŹ DO: grupa”, wał za pierwszym rzędem
- [ ] Skrócenie słupa przy zgniataniu (zamiast odcinania kawałka); nośność gruntu
- [ ] Dach/strop na pierścieniu ścian jako rozpiętość (przypadek obciążenia grawitacją w `AirPanelJob`); ścinanie i przebicie
- [ ] `beams.ts` kontra wspólny model (belka deski liczona osobno)
- [ ] Niezweryfikowane stałe: `K = 1` (wyboczenie), `MEMBER_END_AREA_RATIO = 2`, `DAMAGE_ZONE_BLOCKS = 6`; elementy < 10×5 cm to nitka dla łączności (`STRONG_SOLID_COUNT`)
- [ ] Skok ω w kontakcie ciało–ciało, narost sterty, 1-komórkowe skórki tynku po cięciu paneli
- [ ] Pamięć: pole sceny 136 M komórek (było 95 M); jeśli przeglądarka ma kłopot, zmniejszyć głębokość (jeden rząd na grupę) lub zrzedzić pole

## M6: Sesja testowa w grze (następna)
Plan: docs/TEST-PLAN.md, sposób pracy: skill `game-test` (`.claude/skills/game-test/SKILL.md`), wyniki: docs/TEST-RESULTS.md. Wymaga połączonego Chrome (`/chrome`, rozszerzenie „Claude in Chrome”).
- [ ] 0. Przygotowanie: dev, F3, baza pamięci i klatek, puste `__crashes`
- [ ] 1. Penetracja vs tabela z literatury (beton, cegła, drewno, piasek; 9 mm / 5.56 / 7.62; PG-7)
- [ ] 2. Wybuchy i fala (progi TNO, TBG-7V ≈ 5,5 kg TNT, domek, połączenia, pył)
- [ ] 3. Pięć stoisk nośności (wyniki z obliczeń ręcznych)
- [ ] 4. Presety (grupy OSŁONY I OTWORY, KONSTRUKCJE)
- [ ] 5. Stare stoiska + regresja po naprawie sprężyny zawiasu (szyjki mogą pękać wcześniej)
- [ ] 6. Układ grup, cień, wał, pamięć, edytor
- [ ] 7. Wyniki do docs/TEST-RESULTS.md, poprawki modelu (nie progów), nowe testy, aktualizacja TASKS
- [ ] Niesprawdzone po ostatnich zmianach: `tools/roof.ts`, `tools/airpanels.ts`, `tools/perfprobe.ts` (uruchomić przed sesją)

## Po sesji testowej 2026-12-21 (docs/TEST-RESULTS.md, docs/FIX-PLAN.md)
- [x] Wał ziemny 0,6 m (zatrzymuje 5.56, 7.62, slug), fałszywe `late` z devtools, poliwęglan `penResistMPa` 1000 (pakiet szyby pancernej zatrzymuje 5.56 FMJ), pamięć podręczna `findFloating` bez tablicy 136 MB
- [ ] Pamięć: `damage` i `grain` per chunk (pierwszy strzał +136 MB), gęstość w mniejszym typie; cel < 1500 MB po serii wybuchów
- [ ] Wydajność po wybuchu: pojedyncze porcje pracy > budżet (139 ms etap następstw, 294 ms ciała sztywne po termobarycznym): etykiety porcji w `work`, profilowanie, cel ≤ 9 ms
- [ ] Po `detachOverloaded` uruchamiać `detachFloating` na sumie `bounds` wyników (audyt dziś wycina 3–15 brył po wybuchu w domek)
- [ ] Przejść punkty niesprawdzone w grze (docs/FIX-PLAN.md „Niesprawdzone w grze”)

- [x] Szyby od fali w powietrzu liczone z DLF (jak panele ścian), nie z progu statycznego (test w `tests/airblast.test.ts`).
- [ ] B2: dalej pociąć `auditRegion`/`hangingComponents` i `detachFloating` na plastry; cel najgorszej klatki po wybuchu ≤ 9 ms (stan: ok. 250 ms, patrz docs/FIX-PLAN.md).
- [x] B1: `damage` w stronach (`DamageStore`), pierwszy strzał nie dodaje już 136 MB; [ ] to samo dla `grain`.

## Kolejne zadania (ustalone 2026-12-21)
Tryb pracy dla każdego: 1) literatura (wzory, dane; źródło w docs/MATERIALS.md lub BALLISTICS.md), 2) testy `vitest` z wartością z literatury lub obliczenia ręcznego, 3) implementacja we wspólnym modelu (bez progów pod przypadek), 4) stoisko testowe w grze (devtools), 5) test w Chrome (pomiar, nie ocena wyglądu), 6) weryfikacja (`npm run typecheck && npm test && npx vite build`), 7) test e2e w grze na zgodność zachowania z literaturą.
- [~] 1. Nośność gruntu ZROBIONA (siła styku ≤ q_ult·A, Prandtl–Terzaghi; tests/impact.test.ts, docs/MATERIALS.md „Udar”). OTWARTE: skrócenie słupa przy zgniataniu (wymaga przesuwania węzłów górnej części) i podparcie całą powierzchnią styku zamiast kilku próbek (patrz „Znane braki” w „Udar”)
- [~] 2. Przewracanie wokół krawędzi podparcia jest już w modelu (reakcja w punkcie płatu najbliższym środkowi masy + nośność styku z `connections.json`; tests/roof.test.ts, tests/support.test.ts), poślizg: kryterium `slide` (tarcie μ·σ_n). OTWARTE: poślizg po skośnym pęknięciu (przekroje to tylko fronty osiowe)
- [~] 3. Obciążenia dynamiczne są w modelu (udar: V = v·√(k·m_eff), `core/collision.ts`, `resolveImpact`; fala: DLF płyty, `world/airblast.ts`, `airload.ts`; tests/impact.test.ts, tests/airblast.test.ts); doszło ograniczenie nośnością gruntu. OTWARTE: udar pocisk–ciało
- [~] 4. Belka na dwóch podporach jest w `scanSections` (`evalSpan`: M = w·L²/8 w środku rozpiętości; tests/spans.test.ts, stoisko ZGINANIE NA DWÓCH PODPORACH). OTWARTE: płyta (dach/strop) na pierścieniu ścian jako rozpiętość dwuwymiarowa: zginanie w środku rozpiętości
- [x] 5. Ogień i temperatura (komin, drewno, stal): `core/fire.ts`, `world/fire.ts`, tabele `Material.fire`, materiał `char`, ubytek wytrzymałości w `scanSections`, devtools „Ogień i temperatura”, testy (tests/fire.test.ts, 9+1) i e2e (drewno 30 min, beton 60 min); zależy od niego jeszcze zapis „komin w ogniu” jako osobne stoisko (do oceny wyglądu przez użytkownika): spadek wytrzymałości z temperaturą, palenie drewna
- [x] 6. Szyba pancerna: kalibracja do EN 1063 / UL 752 (klasa BR5 dla pakietu 58 mm, seria 3 trafień, tył NS; testy + e2e). Geometryczne rozwarstwienie (szczelina) świadomie niemodelowane, patrz docs/BALLISTICS.md
- [x] 7. Śrut strzelby 00 buck: 9 kulek, wzór 1 cal/jard, osobna penetracja każdej (tests/pellets.test.ts, e2e, docs/BALLISTICS.md)
- [x] 8. Meshowanie w web workerach: `world/meshjob.ts` (wycinek pola z marginesem → ta sama `meshChunk`, siatka bitowo identyczna: tests/meshjob.test.ts), `render/meshworker.ts`, `ChunkManager.enableWorkers` (kolejka w locie, ponowne zabrudzenie w trakcie nie ginie: tests/chunkworker.test.ts). Chrome: etap „przebudowa chunków” po TBG-7V nie przekracza już progu 40 ms; zostaje solver ciał (131 ms) i tworzenie kawałków (56 ms)
- [ ] Wcześniej otwarte (kolejka bieżąca): B2 wydajność po wybuchu (cel ≤ 9 ms), B1 `grain` w stronach, węzły z materiałem 0 po wybuchu, deski pionowe i wahadło (pomiary), testy e2e w grze dla przypadków już uznanych za zgodne z literaturą

## Co zrobić przed zatrzymaniem sesji (kolejność obowiązuje; start dopiero po poleceniu użytkownika)
Sesja nie kończy się raportem, dopóki wszystkie punkty nie są zrobione albo oznaczone blokadą z powodem. Zatrzymanie tylko gdy: skończyła się kolejka, albo potrzebna jest decyzja użytkownika (jedno pytanie, potem następny punkt niezależny od niej), albo wymagana jest zgoda (np. pobranie pliku; ten punkt pomijamy). Bez commitów i pushy; wygląd ocenia użytkownik.
Tryb każdego punktu: literatura → testy → implementacja → stoisko testowe → test w Chrome → weryfikacja → test e2e w grze na zgodność z literaturą.
- [ ] A. B2: wydajność po wybuchu (solver ciał, `addFromBlast`, przebudowa chunków), cel ≤ 9 ms
- [ ] B. B1: `grain` w stronach jak `damage`
- [ ] C. Węzły z materiałem 0 po wybuchu: przyczyna, test (dziś tylko łatka `matByIdx`)
- [x] D. Deski pionowe i wahadło: okres wahadła zgodny z T = 2π√((r²/4+d²)/(g·d)) (test), pulsacja zawiasu skorygowana wg Rayleigha (`hingeOmega`, test w tests/section.test.ts)
- [x] E. Framework e2e w grze (`src/e2e/scenarios.ts`, `window.__e2e.run()`, przycisk w devtools): 9/9 scenariuszy zaliczonych w Chrome (penetracja beton/cegła, drewno, szyba pancerna, cele, szyba od fali)
- [~] 1. Nośność gruntu zrobiona; skrócenie słupa otwarte (patrz wyżej)
- [~] 2. Stabilność oparcia: część w modelu, poślizg po skośnym pęknięciu otwarty (patrz wyżej)
- [~] 3. Obciążenia dynamiczne: w modelu, udar pocisk–ciało otwarty (patrz wyżej)
- [~] 4. Belka na dwóch podporach: w modelu, płyta na pierścieniu ścian otwarta (patrz wyżej)
- [x] 5. Ogień i temperatura (komin, drewno, stal)
- [x] 6. Szyba pancerna: kalibracja do EN 1063 / UL 752 (patrz wyżej)
- [x] 7. Śrut strzelby: wiele kulek z rozrzutem, osobna penetracja każdej
- [x] 8. Meshowanie w web workerze (patrz wyżej)
- [x] F. (zrobione 2026-12-21: typecheck, 337 testów, vite build OK; docs zaktualizowane) Kontrola końcowa (`npm run typecheck && npm test && npx vite build`), aktualizacja docs/FIX-PLAN.md, TEST-RESULTS.md, TASKS.md, zamknięcie mojego serwera i karty Chrome


## Stan na koniec sesji 2026-12-21 i plan na kolejne sesje
Zrobione: D, E, 5 (ogień), 6 (szyba pancerna), 7 (śrut), 8 (workery siatki), nośność gruntu. Weryfikacja: typecheck, 337 testów, `vite build` OK; e2e w Chrome zaliczone (penetracja, szyba, cele, fala, ogień, śrut).
Otwarte, w kolejności sugerowanej:
- [ ] **Decyzja użytkownika:** budżet przebudowy chunków 60 ms przy zaległości (tańsze klatki, wolniejsze odświeżanie siatki) czy niższy (wolniejsze zanikanie zaległości po wybuchu).
- [ ] A. B2 wydajność po TBG-7V: najgorsza klatka ≈ 122 ms, cel ≤ 9 ms. Winni: solver ciał (do ~190 ms przy nagłym przyroście ciał; limit miękki 10 / twardy 20), `tworzenie kawałka` (~56 ms), kopiowanie wycinków w `snapshotChunk` (główny wątek). Pomysły: plasterkowanie solvera, szybsze `snapshotChunk` (kopiowanie wierszami), mniejszy limit zadań w locie, sprawdzenie, czy 33 klatek > 50 ms po zmianie `maxInFlight = 4·workery` to regres.
- [ ] B. B1 `grain` w stronach jak `damage`.
- [ ] C. Węzły z materiałem 0 po wybuchu: znaleźć przyczynę, test (dziś łatka `matByIdx`).
- [ ] 1b. Skrócenie słupa przy zgniataniu (przesuwanie węzłów górnej części) i podparcie całą powierzchnią styku zamiast próbek.
- [ ] 2b. Poślizg po skośnym pęknięciu (dziś tylko fronty osiowe w `scanSections`).
- [ ] 3b. Udar pocisk–ciało (dziś tylko zderzenia ciał).
- [ ] 4b. Płyta (dach/strop) na pierścieniu ścian jako rozpiętość 2D.
- [ ] Przejść w grze rzeczy oceniane wizualnie przez użytkownika: kolor `char`, wygląd pożaru, szyba pancerna, śrut.


## Kolejka: poziomy testowe (docs/LEVELS.md, skill `level-task`; start po poleceniu „działaj do końca kolejki”)
Gałąź `levels`, commit na poziom, bez pushowania. Decyzje domyślne (rury cienkościenne = przekrój zastępczy itd.): docs/LEVELS.md.
- [x] P0. Szkielet (panel `render/levelpanel.ts`, rejestr `world/levels`, baza `levels`, L/Enter/R, wykres canvas, e2e `api.level`): `core/levels/types.ts`, baza `levels` w `maps.ts`, `world/levels/elements.ts`, panel `render/levelpanel.ts`, wykres `render/levelchart.ts`, skróty Enter/R/L, rejestr poziomów, test szkieletu
- [x] L1 Grawitacja na wspornik (wbity / przykręcony / przyspawany do stali; rura jako pierścień ≥ 1 komórka). Znane braki modelu wykryte przez poziom: (a) styk na styk (embed 0) nie jest oceniany jako łącznik z `connections.json` (przekrój leży w pierwszej warstwie elementu); (b) `Z = A·h/6` zaniża naprężenie okrągłych przekrojów o ok. 25%; (c) normalna przekroju przy ścianie jest pochylona o ok. 27° (wpływ pionu ściany), więc słoje pionowe są osłabiane tylko częściowo; (d) rura ze ścianką < 2,5 cm ma w polu ściankę 2,5 cm.
- [x] L2 Rozciąganie (styk pręt–nadproże i klocek–pręt; pręt ≥ 10×10 cm: przekrój styku liczy się w blokach 5 cm i dla węższych jest zawyżony 2–4×) · [x] L3 Zginanie na dwóch podporach (teoria = analiza `evalSpan` z dokładnością < 1%; rozpiętość w świetle podpór, bo reakcja działa na krawędzi podpory) · [x] L4 Ściskanie i wyboczenie (słup PVC: 1,50 vs 1,57) · [x] L5 Plastyczność stali (reżimy sprężysty / zawias / przegub / załamanie; fizyczne następstwa: stoisko PLASTYCZNOŚĆ STALI)
- [x] Z poziomów L1–L5 (opisane też w liście rozjazdów K): `scanSections` zgłasza przekroje rozpiętości (`evalSpan`) tylko gdy ratio ≥ 1 (dodano `ScanOptions.spanMinRatio` dla diagnostyki); strefa zniszczenia okna analizy (6 bloków = 30 cm) osłabia przekroje blisko okna, więc poziomy mierzą dalej niż 30 cm od okna; kawałki po upadku wtapiają się w teren, więc wynik „pękło” nie da się odczytać z pola (e2e poziomów porównuje analizę żywą z bezgłową)
- [x] L6 Upuszczanie i udar · [x] L7 Połączenia (odrywanie zmierzone; ścinanie pionowego styku: znany brak analizy, teoria z connections.json) · [x] L16 Łączność i odrywanie (szyjka pod mimośrodową płytą: σ = N/A ± M/Z, zgodne w 5%; odpadanie w grze sprawdza stoisko, nie poziom)
- [x] L8 Penetracja (teoria = rozwiązanie zamknięte Ponceleta, pomiar = `simulateShot` na polu; zgodne w 4%, głębokość zatrzymania na siatce 2,5 cm) · [x] L9 Trajektoria i rozrzut (porównanie z niezależnym RK4; pole 2,5 cm nie mieści strzelnicy, więc tor poza polem, brak pomiaru rozrzutu w grze: rozrzut tylko teoria) · [x] L17 Śrut (pomiar 1000 kulek: średni promień ⅔R w 2%) · [x] L10 Szkło i szyby pancerne (klasa z grubości pakietu: wymagane grubości to przybliżenie EN 1063, nie norma 1:1) · [x] L15 Cele (energia oddana: teoria Poncelet kontra pole, 1–3%)
- [x] L11 Wybuch (tylko skalowanie V ∝ W w granicach ±55% nachylenia i wykres fali; brak kalibracji absolutnej krateru do literatury) · [x] L12 Fala na panele (znaleziony i naprawiony błąd: panel osłaniał sam siebie, bo droga fali liczyła się do jego środka; teraz do lica) · [x] L13 Ogień (stal i drewno; beton pominięty, bo model skupiony jest dla niego błędny; zwęglenie drewna ma rozdzielczość 2,5 cm = knownGap; w grze sprawdzany tylko stan początkowy, przebieg pożaru to stoisko; obliczenie wykresu trwa 4–10 s i blokuje wątek gry: do przeniesienia do workera) · [x] L14 Wahadło i łańcuch (okres i amplituda w 1–5%)
- [x] K. Kontrola końcowa: typecheck, 413 testów, `vite build` OK; FEATURES/LEVELS/TEST-RESULTS aktualne; lista rozjazdów poniżej
- [ ] **Rozjazdy teoria–model wykryte przez poziomy testowe (lista z kontroli końcowej K):**
  1. ~~Styk na styk~~ **naprawione**: styk liczony na poziomie komórek (szereg/równoległość, docs/MATERIALS.md „Styk w przekroju”), więc pręt 5×5 cm w betonie i element przykręcony są oceniane tak samo jak szerokie. Zostaje ścinanie pionowego styku (L7 „ścinanie”).
  2. Z = A·h/6 dla każdego kształtu: przekroje okrągłe i rury mają naprężenie zaniżone o ok. 25% (L1 koło/rura).
  3. **Do zrobienia (krok 2, na później):** elementy cienkie (blachy 1–20 mm, rury, szyby): pole i Z liczone z liczby komórek 2,5 cm, więc grubość < 2,5 cm jest zaokrąglana; potrzebna grubość efektywna (ułamek wypełnienia komórek). Pole przekroju przy elemencie węższym niż blok 5 cm jest wciąż zawyżone (L2).
  4. Strefa zniszczenia okna analizy (30 cm) osłabia przekroje blisko okna: poziomy mierzą dalej (minimalne wysokości w L2, L4).
  5. `evalSpan` pomija przekrój pod pojedynczym środkowym klockiem (L3: dwa klocki z odstępem ≥ 6 komórek).
  6. Normalna przekroju przy ścianie jest odchylona o ok. 27°, więc pionowe słoje słabo osłabiają wspornik (L1 „w poprzek” zamiast „pionowo”).
  7. Zwęglenie drewna ma rozdzielczość 2,5 cm ≈ 38 min (L13 drewno).
  8. Krater wybuchu: tylko skalowanie V ∝ W (nachylenie 0,65–1,5 zamiast 1), brak kalibracji absolutnej do literatury (L11).
  9. Rozrzut broni (MOA) i śrutu w grze mierzony tylko dla śrutu; rozrzut MOA to teoria (pole 2,5 cm nie mieści strzelnicy 300 m) (L9).
  10. **Naprawiono:** panel pod falą osłaniał sam siebie (droga fali do środka panelu), więc w grze wolnostojące ściany nie pękały od wybuchu (L12; docs/MATERIALS.md).
  11. Obliczenie wykresów poziomów jest synchroniczne: L12 ok. 3 s, L13 4–10 s blokują wątek gry przy zmianie parametru; do przeniesienia do workera.
  12. Wyniki fizyczne po upadku (czy element pękł) trudno odczytać z pola, bo kawałki wtapiają się z powrotem: e2e poziomów porównuje analizę w grze z bezgłową, a tam gdzie się da (L1, L8, L10, L12) także skutek.


- [x] Krok 3 (L5): przegub plastyczny przebudowany (return map, bez zrywania od sprężystego M/Z), stoisko PLASTYCZNOŚĆ STALI z masami wiszącymi, L5 z kątem zgięcia. Do rozważenia: umocnienie stali (400/250 MPa), tłumienie w ruchu plastycznym.
- [ ] Umocnienie stali w przegubie plastycznym: dziś M_cap = M_p stałe (stal idealnie plastyczna), więc klocek leżący na belce zawsze się załamuje po uplastycznieniu, a w rzeczywistości umocnienie odkształceniowe (f_u/f_y = 400/250 MPa w `data/materials.json`) pozwala zatrzymać obrót przy niewielkim przeciążeniu. Wzór ogólny z danych materiału (M_cap rosnące z obrotem plastycznym do M_u), bez stałych per przypadek; zgodność z teorią energetyczną z umocnieniem (`core/levels/plastic.ts`), test w `tests/plastic.test.ts`, stoisko PLASTYCZNOŚĆ STALI i L5.
- [ ] Krok 2 (cienkie elementy, blachy 1–20 mm, rury, szyby): etap 1 zrobiony (reprezentacja `fillSheet`/`nodeFill`, raycast, masa i pole przekroju z ułamków wypełnienia; docs/MATERIALS.md „Cienkie elementy”). Etapy: (a) łączność blachy w `findFloating`; (b) Z z rzeczywistego momentu bezwładności przekroju; (c) edytor/katalog; (d) szkło bez `penDensityKgM3`/`plateThicknessM` + kalibracja EN 1063; (e) siatkowanie, ogień, wybuch, niszczenie.
  - Etap (a) zbadany, bez zmiany kodu: `findFloating` jest „wszystko albo nic”: skupiska punktów wytrzymałych (≥ 36 w kostce 5×5×5) bez wytrzymałego połączenia z gruntem są oderwane, niezależnie od masy i materiału mostka. Obniżenie progu do 25 uczyniło wytrzymałymi węzły płotu metalowego przy słupkach, a słupki (2×2) i tak zostały słabym mostkiem, więc płot „odpadał” (catalog.test, ulica) i szkło `slug 12 ga` nie tworzyło odłamków. Przyczyna to nie próg, tylko że zasada „nitka” dubluje to, co robi `detachOverloaded`. Propozycja: mostek słaby przepuszcza łączność, a o oderwaniu decyduje nośność przekroju mostka wobec ciężaru wiszącej części (ta sama `sectionCheck`), bez progu liczby węzłów. Wymaga przejrzenia testów „nitka” (`loadstands`, `detach`).
  - Etap (a) wdrożony (łączność przez słabe mostki, nośność z przekrojów; docs/MATERIALS.md „Łączność (etap 1c)”). Zostają (c)–(e).
  - Etap (d) zrobiony: szkło na wspólnej ścieżce (`fillPane`, bez `penDensityKgM3`/`plateThicknessM`), kalibracja EN 1063 powtórzona (docs/BALLISTICS.md). Zostają (c) edytor/katalog, (e) siatkowanie, ogień, wybuch, niszczenie, rury. Znane: okno kalibracji pakietu jest wąskie; `warp` rozmywa jedną warstwę węzłów przy dużym przesunięciu.
  - Etap (e) zrobiony częściowo: siatka (test), ogień i wybuch na ułamkach wypełnienia. Niezweryfikowane wzrokowo: wygląd blachy stalowej 2 mm i krawędzie szyb (tylko szyba w Chrome). Zostaje (c) edytor/katalog (blacha o zadanej grubości) i rury/pręty okrągłe.
  - Etap (c) zrobiony: katalog „Blachy” (1–20 mm), prefaby zachowują grubość. Zostają rury i pręty okrągłe (Z z momentu bezwładności).
  - Rury i pręty okrągłe (Z z rzeczywistego momentu bezwładności): próba zakończona wycofaniem. Współczynnik kształtu h = 6·I/(e_max·A) z rozkładu węzłów względem jednorodnego pasa o tej samej projekcji dawał poprawne 1 dla prostokąta, ale: (1) przekroje ukośne frontu odległości (artefakt analizy) i zginanie po przekątnej siatki dają rozkład trójkątny (czynnik 0,48 dla pełnych kwadratów), więc czynnik wolno stosować tylko przy normalnej i kierunku zginania zgodnych z osiami; (2) przekroje poprzeczne całych ścian z otworami (okno, drzwi) dają 0,6–1,2 i psuły preset MUR Z NADPROŻEM (przekrój przez otwór faktycznie ma mniejszy moduł, ale nośność nadproża rządzi osobny model złożony). Do zrobienia: liczyć moduł osobno dla spójnych składowych przekroju (jedna rura / jeden pręt), nie dla całego frontu; dopiero wtedy wprowadzić czynnik kształtu (rura cienkościenna ≈ 1,5, pręt okrągły ≈ 0,75 względem A·h/6).
  - Umocnienie stali w przegubie plastycznym: zrobione (docs/MATERIALS.md „Umocnienie stali”). Zostaje: zerwanie w przegubie przy f_u dopiero po wyczerpaniu rotacji (dziś maxBendRad), pęknięcie szyjki.
  - `warp` na cienkich warstwach: naprawione (warstwa < 2 węzły przesuwa się o całkowite komórki). Okno kalibracji szyby pancernej nie poszerzyło się (wąskie z natury: 5.56 vs 7.62 w pakiecie 58 mm).
  - Zdolność obrotu przegubu a rozciąganie: zrobione. Rury i pręty okrągłe: wycofane po próbie 2 (fronty odległości tną smukłe elementy poziome ukośnie, czynnik kształtu nie działa). Do zrobienia: front przekroju wzdłuż osi elementu zamiast metryki Manhattan.
