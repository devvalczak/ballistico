# Dźwięk i efekty trafień

Warstwa odbioru: nic tu nie zmienia symulacji. Kod: `src/audio/acoustics.ts` (czysty, testy `tests/acoustics.test.ts`), `src/audio/engine.ts` (Web Audio), `src/render/fx.ts` (efekty), haki w `main.ts` (`shotFx`, `impactFx`, `detonate`, `startReload`, `pullTrigger`, pętla `frame`: etapy „dźwięk: słuchacz” i „efekty trafień”).

## Co jest fizyczne, a co dobrane na ucho
| Element | Wartość | Status |
|---|---|---|
| Opóźnienie dźwięku | d / 343 m/s (`AIR_SOUND_SPEED` z `core/blast.ts`) | jak w modelu fali |
| Tłumienie z odległością | ciśnienie ~ 1/r (−6 dB na podwojenie), odniesienie 2 m | rozchodzenie kuliste |
| Pochłanianie w powietrzu | α(f) ≈ 0,084 dB/m · (f/8 kHz)^1,7, odcięcie przy 6 dB | [P] rząd wielkości ISO 9613-1, nie pobrano normy |
| Poziom wybuchu przy graczu | `airOverpressurePa` (ten sam wzór co szyby i panele), dB SPL = 20·log(p/20 µPa) | jak w modelu fali |
| Przytłumienie po wybuchu (bez tonu: piszczenie usunięte 2026-12-23 na prośbę użytkownika) | 165–185 dB szczytowo | [P] próg ponad własnym wystrzałem |
| Wstrząs kamery | nadciśnienie / 7 kPa | [P] |
| Mody metalu | 1 : 2,756 : 5,404 : 8,933 (belka swobodna, Euler–Bernoulli) | wzór podręcznikowy |
| Głośność z energii, barwy materiałów (`data/sounds.json`) | pierwiastki z energii, tony i pasma szumu | [P] na ucho |

Wartości [P] dotyczą tylko odbioru i nie są źródłem do modelu.

## Nagrania (`data/samples.json`, `public/sounds/*.ogg`, 2026-12-24)
- Strzały, przeładowanie, głosy zombie, trafienia w materiały, upadki brył, wybuchy i start RPG grają z nagrań CC0 (133 pliki Opus, 1,4 MB; podpisy w `data/credits.json`). Rykoszety, łuski i kroki to synteza. Brak pliku albo kodeka: gra dawna synteza.
- `tools/build_fx_sounds.py` (wspólne funkcje: `tools/soundlib.py`): trafienia `hit_*` wg materiału, upadki `fall_*` (kamień, drewno, metal, szkło), wybuch z bliska i z daleka (granica `FAR_BLAST_M` 70 m), start RPG. Nagrania źródłowe to petardy i uderzenia, nie prawdziwe wybuchy.
- Upadki brył: `audio/landings.ts` (czysty) wykrywa nagłą utratę prędkości ciała, `AudioEngine.land` gra dźwięk z masy i energii.
- Szczyt na wyjściu (2026-12-25): beton z 4 m 0,18; wybuch 4 MJ z 3 / 15 / 50 / 120 m 1,31 / 0,67 / 0,16 / 0,06; 5.56 0,50; RPG 0,35.
- `tools/build_sounds.py`: strzał = nagranie z bliska + nagranie z kilkunastu metrów, wyrównane do chwili strzału, z podbitym dołem i miękkim nasyceniem; 3–4 wersje na kaliber, losowane bez powtórzeń, wysokość ±3%.
- Przeładowanie: osobne nagranie na każde zdarzenie `reloadEvents` (rytm wspólny z animacją); pistolet ma własne (`pistolReload`).
- `setSpace("open" | "dungeon")`: dwa pogłosy syntetyczne, przełączane przez `DungeonMode`; lochy −60 dB w 2,1 s, gęste odbicia; otwarty teren krótki, z kilkoma odbiciami. Czasy dobrane na ucho [P].
- Nowe nagranie: wpis w skrypcie, `samples.json` i `credits.json`; test `samples` sprawdza pliki, kalibry i zdarzenia.
- Pomiar w grze (szczyt na wyjściu): 9 mm 0,25 (potem podgłośniony 0,75 → 1,15), 5.56 0,53, 7.62 0,67, 12ga 0,67.

## Granat (2026-12-25)
Zawleczka i łyżka: nagrania zwolnienia magazynka i zamka o podniesionej wysokości z krótkim dzwonieniem; odbicie: nagranie upadku na dany materiał (`land`) i dźwięk pustego stalowego korpusu (nie na piasku i ziemi). Wybuch jak każda głowica (`explosion`). Dobrane na ucho, brzmienia nikt jeszcze nie ocenił.

## Zombie (lochy, `AudioEngine`, interfejs `ZombieAudio`)
- `zombieVoice(at, rodzaj, wysokość, gardło)`: nagranie z zestawu (jęk 10, warknięcie 7, ból 7, śmierć 5 wersji), wysokość z cech postaci zwężona do ok. ±12%; zwraca długość (ruch żuchwy). Zapas: synteza formantowa.
- `flesh(at, E, głowa, przestrzał)`: synteza z energii oddanej tkance + nagrane mlaśnięcie. `sever`: jak wyżej, niżej i głośniej.
- `zombieStep`, `bodyFall`: synteza. `playerHurt`: nagranie.
- Opóźnienie i tłumienie z odległości jak dla innych źródeł (`audio/acoustics.ts`).

## Ograniczenia
- Odłamki głowicy (`caliber: frag`) i strumień kumulacyjny (`jet`) nie grają dźwięków trafień ani rykoszetów (setki naraz dawały piszczenie); słychać je w huku wybuchu.
- Brak przesłaniania dźwięku przez ściany i brak odbić od geometrii (są dwa pogłosy syntetyczne: otwarty teren i lochy).
- Brak dźwięku pękania konstrukcji; zderzenia ciał słychać tylko jako upadek (utrata prędkości), bez osobnego dźwięku tarcia i toczenia.
- Smugi rysujemy za każdym pociskiem w locie, także odłamkami głowicy (limit 192).
- Ślad leży na powierzchni z chwili trafienia: w kraterze może wisieć nad dnem, dopóki pod nim (do 30 cm w głąb) jest materiał.
- Łuski odbijają się zawsze jak od poziomego podłoża (bez normalnej powierzchni).

## Broń w kadrze (`render/viewmodel.ts`, `render/viewanim.ts`)
- Modele: `public/models/weapons/*.glb` (TastyTony, CC BY 4.0, podpisy: `data/credits.json` → menu „Autorzy”, `CREDITS.md`). Konfiguracja w `data/viewmodels.json`: długość broni `lengthM` [P] (skala modelu), położenie od biodra `hip` i przy celowaniu `adsZ`, powiększenie `zoom`, czas złożenia `adsTimeS`, wysokość lufy `boreY`, linia celowania `sightY` (0 = najwyższy punkt przedniej części, `sightFront`), okno wyrzutowe `portZ`, `flip`/`rotationDeg` dla innych modeli.
- Nowy model: dopisz plik, wpis w `viewmodels.json` i podpis w `credits.json` (test `viewanim` sprawdza oba). Orientacja: najdłuższa oś modelu idzie wzdłuż Z, wylot w −Z (`flip`, gdy odwrotnie). Lampy i kamery z pliku są usuwane.
- Części ruchome w modelach ze szkieletem: `mag_N` (w dół o 25 cm przy przeładowaniu), `bolt_N` (w tył o 8% długości przy strzale i przeładowaniu; po ostatnim naboju zostaje w tyle), `charginghandle_N` (tylko przy przeładowaniu).
- Części ruchome w modelach bez szkieletu (Beretta, Remington, RPG): lista `parts` w `viewmodels.json` (węzły GLB, rola, przesunięcie w metrach, obrót wokół punktu). `action`: `auto` (suwadło od strzału), `pump` (czółenko 0,16–0,58 s po strzale, łuska przy dojściu do tyłu), `launcher` (głowica znika po strzale i wsuwa się przy przeładowaniu). Skoki 45 i 95 mm, kąty i czasy [P].
- Odrzut w kadrze: cofnięcie ≈ prędkość odrzutu swobodnej broni × 12 ms [P] (bark hamuje broń), obrót w dłoni 2–5° [P]; kamera dalej podnosi się o `muzzleRise` z `core/weapon.ts`.
- Rysowanie: osobna scena o stałym FOV 54° w tym samym buforze HDR co świat (`FsrUpscaler.render(..., overlay)`), więc AO, bloom, krzywa filmowa, barwa i ziarno są wspólne. Najpierw przejście kasujące głębię pod sylwetką (`depthRange(1,1)`), potem broń z normalną głębią; mapa cieni liczy się dopiero w drugim przejściu. Broń ma przez to rozdzielczość świata (przy skali renderu < 100% krawędzie są mniej ostre niż dawniej). Przy wyłączonych efektach: na płótnie z ACES, jak wcześniej.
- Światło broni: słońce z cieniem własnym, zgaszone, gdy promień z kamery do słońca trafia w materiał; 3 najsilniejsze światła z puli lochów; odbicia z dwóch map (dzień, lochy) obracanych ze światem. Kolory autorów (0,4–3% odbicia) rozjaśnione do 6–12% [P], faktura metalu, zabrudzenia i rysy z szumu (`gunSurface`). Strojenie w konsoli: `__viewmodel`.
- Cień własny broni i rąk rysuje tył powierzchni (`backShadow` w `hands.ts`), a promień AO maleje poniżej 2,2 m od oka (`postfx.ts`): wcześniej dawały ciemne linie i kratkę na broni i dłoni (2026-12-25).
- **Ręce** (2026-12-25, `render/hands.ts`): dłoń i przedramię MakeHuman z kośćmi palców (`public/models/hands/hand.glb`, budowa `tools/hands/build_hands.py`), lewa to odbicie prawej. Chwyty dla każdej broni liczy `tools/hands/grip.py` z geometrii modelu i `tools/hands/grips.json` do `data/handposes.json`. Lewa ręka w przeładowaniu (`ViewAnim.leftHand`) wymienia magazynek, przeciąga zamek, wkłada naboje do strzelby po jednym i niesie głowicę RPG. Broń jest przy tym uniesiona i przechylona do gracza.
- Modele broni zostały low-poly: krótkie wyszukiwanie (2026-12-25) nie znalazło realistycznych na CC0 lub CC BY z osobnymi częściami ruchomymi.
- Ograniczenia: przy celowaniu z pistoletu przedramiona zajmują dół kadru, a ze strzelby zasłania go komora; RPG celuje środkiem (prawdziwy celownik PGO-7 jest z lewej).

## Tekstury materiałów (`render/textures.ts`, `data/textures.json`)
Tylko wygląd, bez wpływu na fizykę. Siatka niesie indeks materiału na wierzchołek (`MeshData.mats`), shader terenu wybiera z niego warstwę tablicy tekstur (`sampler2DArray`, 512 px, mipmapy, anizotropia do 8), skalę kafla w metrach i parametry.
- **Kolor:** zostaje z palety (`world/palette.ts`). Tekstura daje jasność względem własnej średniej, podniesioną do potęgi `detail` (1 = pełny kontrast zdjęcia, 0,5 = ściśnięty), plus łagodne plamy w skali 1–3 m.
- **Trójplanarnie:** rzut na trzy płaszczyzny osi, wagi |n|⁴; rzuty o wadze < 0,02 są pomijane (płaska ściana = jeden rzut).
- **Bez powtarzania:** kafelkowanie heksagonalne wg Mikkelsen, „Practical Real-Time Hex-Tiling”, JCGT 11(2), 2022: każdy węzeł siatki trójkątów dostaje losowe przesunięcie kafla, obrót (`rotate: true`: beton, tynk, grunt, piasek, asfalt) albo odbicie lustrzane (słoje drewna, splot, fale kartonu, blacha). Próbki z gradientami obróconymi razem z UV (bez szwów mipmap); normalne obracane z powrotem (Rᵀ).
- **Mapa wysokości:** na styku komórek wygrywa wyższe miejsce mapy (`hexWeights`: s = 3·w + 0,5·z, z w odchyleniach standardowych warstwy), zamiast przenikania dwóch obrazów; zagłębienia (z < 0) ciemniejsze o `cavity`.
- **Uszkodzenia po wybuchu:** `MeshData.crack` niesie uszkodzenie z pola 0..1 dla każdego materiału (szkło jak dotąd: biel i krycie). Shader rysuje sieć rys (krawędzie komórek Voronoi 3D w dwóch skalach, ~9 i ~3 cm, zakrzywione szumem; komórka ma rysę, gdy jej los < uszkodzenie, więc sieć gęstnieje z uszkodzeniem), rozjaśnia powierzchnię pyłem, a powyżej 0,55 dodaje okopcenie; rysy i strefa są matowe. Wcześniej uszkodzenie tylko przyciemniało kolor wierzchołka. Rysy nie mają reliefu (tylko kolor i chropowatość).
- **Odległość:** faktura i relief słabną od 6 do 30 m (do 40%), żeby drobny szczegół nie migotał przy ruchu kamery.
- Ograniczenia: materiał jest stały na trójkącie (styk dwóch materiałów to twarda krawędź siatki 5 cm); brak parallaksy (relief tylko z map normalnych); szkło i poliwęglan (przezroczyste, osobna siatka) nie mają tekstury. Od 2026-12-24 tekstury mają też wełna (Fabric034, filc), PVC (Plastic010, prawie gładki), korona drzewa (ScatteredLeaves008), dachówka (RoofingTiles014A, bez obrotu kafla, rzędy wzdłuż osi rzutu, nie spadku dachu) i węgiel drzewny (Ground099: kolor złożony z mapy wysokości, ciemne szczeliny między komórkami jak spękanie zwęglonego drewna); razem 14 warstw z 16. Koszt: na scenie poligonu czas klatki z teksturami i bez nich nie różnił się ponad rozrzut pomiaru (mediana 17–19 ms przy 60 Hz, dpr 2; pomiar przy 120 Hz nie był robiony).

## Efekty obrazu (`render/postfx.ts`, `render/sky.ts`, 2026-12-24)
Świat rysuje się do bufora HDR z głębią, potem AO z głębi, poświata mgły, bloom, krzywa filmowa, korekcja barw, winieta i ziarno, a na końcu FSR. Ustawienie „Efekty obrazu” w menu (`effects`). Wygląd sceny to `Look`: `OUTDOOR_LOOK`, `DUNGEON_LOOK`. Niebo: siatka „niebo”, ukryta w lochach.
- Koszt w lochach (Apple M2, 4 naprzemienne pomiary po 2,5 s, bez zombie): 33,4 kl./s bez efektów, 31,8 z efektami.
- Bloom to jedno przejście (połowa rozdzielczości) i mipmapy sumowane w złożeniu. Pierwsza wersja (łańcuch 9 przejść po osobnych buforach) zabierała na poligonie 4,0–4,3 ms GPU z 15 przy świecie 1197×690 i zbijała 60 kl./s; teraz wszystkie efekty razem ok. 0,4 ms, a całość zmian graficznych (efekty, niebo, broń) ok. 1,6 ms (2026-12-24, naprzemienne pomiary `EXT_disjoint_timer_query`). Na GPU Apple licz przejścia, nie piksele: nowy efekt dokładaj do istniejącego przejścia.
- Jeden wierzchołek z zerową normalną daje NaN, który bloom rozlewa na ekran; filtr NaN jest w przejściu jasnych miejsc.
