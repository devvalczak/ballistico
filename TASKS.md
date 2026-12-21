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
