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
