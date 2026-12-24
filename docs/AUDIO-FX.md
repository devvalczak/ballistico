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

## Zombie (lochy, `AudioEngine`, interfejs `ZombieAudio`)
- `zombieVoice(at, rodzaj, wysokość, gardło)`: synteza formantowa (piła z vibrato, modulacja podharmoniczną dla chrypy, szum oddechu, trzy filtry F1–F3 przechodzące między samogłoskami). Rodzaje: jęk co 3–10 s, warknięcie przy zamachu, ból (60% trafień), śmierć. Wysokość i długość gardła z cech postaci. Dobrane na ucho.
- `flesh(at, E, głowa, przestrzał)`: trafienie w ciało, głośność i barwa z energii oddanej tkance.
- `zombieStep`, `bodyFall` (z prędkości uderzenia ragdolla > 1,1 m/s), `sever` (oderwanie kończyny), `playerHurt`.
- Opóźnienie i tłumienie z odległości jak dla innych źródeł (`audio/acoustics.ts`).

## Ograniczenia
- Odłamki głowicy (`caliber: frag`) i strumień kumulacyjny (`jet`) nie grają dźwięków trafień ani rykoszetów (setki naraz dawały piszczenie); słychać je w huku wybuchu.
- Brak przesłaniania dźwięku przez ściany i brak odbić od geometrii (pogłos jest jeden, syntetyczny).
- Brak dźwięku zderzeń ciał i pękania konstrukcji (wymaga haka w `render/fragments.ts`; do zrobienia, gdy prace nad solverem się ustabilizują).
- Smugi rysujemy za każdym pociskiem w locie, także odłamkami głowicy (limit 192).
- Ślad leży na powierzchni z chwili trafienia: w kraterze może wisieć nad dnem, dopóki pod nim (do 30 cm w głąb) jest materiał.
- Łuski odbijają się zawsze jak od poziomego podłoża (bez normalnej powierzchni).

## Broń w kadrze (`render/viewmodel.ts`, `render/viewanim.ts`)
- Modele: `public/models/weapons/*.glb` (TastyTony, CC BY 4.0, podpisy: `data/credits.json` → menu „Autorzy”, `CREDITS.md`). Konfiguracja w `data/viewmodels.json`: długość broni `lengthM` [P] (skala modelu), położenie od biodra `hip` i przy celowaniu `adsZ`, powiększenie `zoom`, czas złożenia `adsTimeS`, wysokość lufy `boreY`, linia celowania `sightY` (0 = najwyższy punkt przedniej części, `sightFront`), okno wyrzutowe `portZ`, `flip`/`rotationDeg` dla innych modeli.
- Nowy model: dopisz plik, wpis w `viewmodels.json` i podpis w `credits.json` (test `viewanim` sprawdza oba). Orientacja: najdłuższa oś modelu idzie wzdłuż Z, wylot w −Z (`flip`, gdy odwrotnie). Lampy i kamery z pliku są usuwane.
- Części ruchome: kości o nazwach `mag_N` (w dół o 25 cm przy przeładowaniu), `bolt_N` i `charginghandle_N` (w tył o 8% długości przy strzale i przeładowaniu). Modele bez kości ruszają się jako całość.
- Odrzut w kadrze: cofnięcie ≈ prędkość odrzutu swobodnej broni × 12 ms [P] (bark hamuje broń), obrót w dłoni 2–5° [P]; kamera dalej podnosi się o `muzzleRise` z `core/weapon.ts`.
- Rysowanie: druga scena po świecie (`clearDepth`), bez cieni, stałe FOV 54°. Strojenie w konsoli: `__viewmodel` (np. `__viewmodel.debugAim = true` trzyma celowanie bez PPM).
- Ograniczenia: brak rąk; pistolet, strzelba i RPG nie mają osobnych części (suwadło, czółenko); przy celowaniu ze strzelby komora zasłania dół kadru; RPG celuje środkiem (prawdziwy celownik PGO-7 jest z lewej).

## Tekstury materiałów (`render/textures.ts`, `data/textures.json`)
Tylko wygląd, bez wpływu na fizykę. Siatka niesie indeks materiału na wierzchołek (`MeshData.mats`), shader terenu wybiera z niego warstwę tablicy tekstur (`sampler2DArray`, 512 px, mipmapy, anizotropia do 8), skalę kafla w metrach i parametry.
- **Kolor:** zostaje z palety (`world/palette.ts`). Tekstura daje jasność względem własnej średniej, podniesioną do potęgi `detail` (1 = pełny kontrast zdjęcia, 0,5 = ściśnięty), plus łagodne plamy w skali 1–3 m.
- **Trójplanarnie:** rzut na trzy płaszczyzny osi, wagi |n|⁴; rzuty o wadze < 0,02 są pomijane (płaska ściana = jeden rzut).
- **Bez powtarzania:** kafelkowanie heksagonalne wg Mikkelsen, „Practical Real-Time Hex-Tiling”, JCGT 11(2), 2022: każdy węzeł siatki trójkątów dostaje losowe przesunięcie kafla, obrót (`rotate: true`: beton, tynk, grunt, piasek, asfalt) albo odbicie lustrzane (słoje drewna, splot, fale kartonu, blacha). Próbki z gradientami obróconymi razem z UV (bez szwów mipmap); normalne obracane z powrotem (Rᵀ).
- **Mapa wysokości:** na styku komórek wygrywa wyższe miejsce mapy (`hexWeights`: s = 3·w + 0,5·z, z w odchyleniach standardowych warstwy), zamiast przenikania dwóch obrazów; zagłębienia (z < 0) ciemniejsze o `cavity`.
- **Uszkodzenia po wybuchu:** `MeshData.crack` niesie uszkodzenie z pola 0..1 dla każdego materiału (szkło jak dotąd: biel i krycie). Shader rysuje sieć rys (krawędzie komórek Voronoi 3D w dwóch skalach, ~9 i ~3 cm, zakrzywione szumem; komórka ma rysę, gdy jej los < uszkodzenie, więc sieć gęstnieje z uszkodzeniem), rozjaśnia powierzchnię pyłem, a powyżej 0,55 dodaje okopcenie; rysy i strefa są matowe. Wcześniej uszkodzenie tylko przyciemniało kolor wierzchołka. Rysy nie mają reliefu (tylko kolor i chropowatość).
- **Odległość:** faktura i relief słabną od 6 do 30 m (do 40%), żeby drobny szczegół nie migotał przy ruchu kamery.
- Ograniczenia: materiał jest stały na trójkącie (styk dwóch materiałów to twarda krawędź siatki 5 cm); brak parallaksy (relief tylko z map normalnych); szkło i poliwęglan (przezroczyste, osobna siatka) nie mają tekstury. Od 2026-12-24 tekstury mają też wełna (Fabric034, filc), PVC (Plastic010, prawie gładki), korona drzewa (ScatteredLeaves008), dachówka (RoofingTiles014A, bez obrotu kafla, rzędy wzdłuż osi rzutu, nie spadku dachu) i węgiel drzewny (Ground099: kolor złożony z mapy wysokości, ciemne szczeliny między komórkami jak spękanie zwęglonego drewna); razem 14 warstw z 16. Koszt: na scenie poligonu czas klatki z teksturami i bez nich nie różnił się ponad rozrzut pomiaru (mediana 17–19 ms przy 60 Hz, dpr 2; pomiar przy 120 Hz nie był robiony).
