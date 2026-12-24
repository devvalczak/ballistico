# Spis zaimplementowanych funkcji

**Zasada utrzymania:** każda zmiana, która dodaje, zmienia lub usuwa funkcję (model fizyki, stoisko, amunicja, narzędzie, poziom testowy), aktualizuje ten plik w tym samym kroku. Wiersz = jedna funkcja: kod, dokument opisu, testy, gdzie ją zobaczyć w grze. Status: ✅ działa, 🟡 częściowo (patrz TASKS.md), ⬜ planowane.

## 1. Balistyka (docs/BALLISTICS.md)
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Lot pocisku: opór, grawitacja, sweep bez tunelowania | `core/ballistics.ts`, `core/simulate.ts` | `ballistics`, `projectile` | strzał | ✅ |
| Penetracja, rykoszet, ściany warstwowe | `core/impact.ts` | `impact`, `walls`, `calibration` | `npm run lab`, `tools/lab.ts` | ✅ |
| Odrzut, magazynki, rate of fire | `core/weapon.ts` | `weapon` | HUD (magazynek, pasek przeładowania), klawisz V | ✅ |
| Śrut (wiele kulek) | `core/pellets.ts` | `pellets` | amunicja `12ga_00buck` | ✅ |
| Pęd pocisku przekazywany ciałom | `core/collision.ts` (`projectileImpulse`) | `bulletmomentum` | stoisko GRUZ | ✅ |
| Szyba pancerna wg EN 1063 / UL 752 | `data/materials.json`, `world/damage.ts` | `glass` | stoisko SZYBA PANCERNA | ✅ |
| Cele (manekiny, strefy ciała, powalenie) | `core/targets.ts` | `targets` | stoisko CELE | 🟡 (bez AI) |
| Dane: 5 broni, 11 rodzajów amunicji, 3 głowice | `data/weapons.json`, `ammo.json`, `warheads.json` | `warheads` | grupy 1–4 i kółko myszy (`ui/loadout.ts`) | ✅ |

## 2. Materiały i destrukcja (docs/MATERIALS.md)
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Pole gęstości, chunki, Surface Nets, scalanie płaskich ścian | `world/field.ts`, `world/surfaceNets.ts`, `render/chunks.ts` | `world`, `chunks` | cała gra | ✅ |
| Siatkowanie w web workerach | `world/meshjob.ts`, `render/meshworker.ts` | `meshjob`, `chunkworker` | cała gra | ✅ |
| Raycast, grubość bryły, warstwy | `world/raycast.ts` | `world` | strzał | ✅ |
| Destrukcja wg materiału (kruszenie, słoje, wgniecenie, odprysk od tyłu) | `world/damage.ts` | `damage`, `damage-styles` | `range lab` | ✅ |
| 26 materiałów (wood … tissue) | `data/materials.json` | `calibration` | edytor, stoiska | ✅ |
| Szkło: pęknięcia promieniste i pierścieniowe, hartowane, klejone | `world/damage.ts`, `render/debris.ts` | `glass` | stoisko SZKŁO | ✅ |
| Tynk jako osobny materiał | `world/damage.ts` | `plaster` | ściany EU | ✅ |
| Gruz, pył, dym, sprzątanie | `render/debris.ts`, `render/dust.ts` | `cleanup` | po wybuchu | ✅ |

## 3. Nośność i mechanika (jeden wspólny model)
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Naprężenia w przekroju (N/A ± M/Z, ścinanie z tarciem), słoje, osłabienie uszkodzeniem z pola (AF2) | `core/section.ts` | `section`, `support` | devtools: inspektor | ✅ |
| Moduł zginania blachy bezwzględnie z węzłów (AF5; od 2026-12-23 kształt × min(obwiednia, rozpiętość węzłów)) | `world/structure.ts` (`thinDepthM`) | `sheet` | wsporniki z blachy | ✅ |
| Dane z literatury (AF12): k_E,θ i c_a(θ) stali, g-k MOR, szkło f_c, spoina EC6, szew betonu | `data/materials.json`, `data/connections.json`, `core/fire.ts` (`fireYoungFactor`, `specificHeatAt`) | `fire`, `connection` | ogień, mury, L13 | ✅ (bez `maxBendRad` i ognia cegły) |
| Fala: odbicie Rankine’a–Hugoniota (AF13), β(a/b) płyty wg Roarka (AF14), PG-7 4 MJ / 0,8 (AF16) | `core/blast.ts` (`reflectionFactor`, `reflectedPressurePa`, `plateBeta`), `data/warheads.json` | `blast`, `airload`, `warheads` | szyby, panele, L12, RPG | ✅ |
| Punkty z literatury w L8 (FM 3-06.11) i L9 (tablice M80) (AF18) | `core/levels/literature.ts`, `world/levels/l8.ts` (`literatureChecks`), `l9.ts` (`gameRetention`) | `levels-l8`, `levels-l9` | panel poziomów L8, L9 | ✅ |
| Płyta g-k jako blacha 12,5 mm (AF10) | `data/materials.json` (`typicalThicknessM`), `world/scene.ts` (`buildUsWall`), `world/presets.ts` | `walls`, `presets` | ściana USA, ŚCIANA SZKIELETOWA | ✅ |
| Pręt cieńszy niż komórka (`fillRod`), formularz L1 od 1 mm (AF4) | `world/field.ts`, `world/levels/kit.ts` (`profileCells.thin`) | `sheet` (AF4), `levels-l1`, `levels-l3` | L1, L3 | ✅ (L3 pręt, L2, L4: otwarte) |
| Tarcie kontaktów ciał z materiałów (√(μ₁·μ₂), AF21) | `render/fragments.ts` (`pairFriction`) | `debris` (AF21) | GRUZ, STOS | ✅ |
| Odrzut z masy prochu (m_b·v₀ + m_c·v_g, AF11) | `core/weapon.ts` (`shotMomentum`), `ammo.json: chargeMassKg` | `weapon` | każda broń | ✅ |
| L15: próg powalenia opisany jako mechanika gry (AF20) | `world/levels/l15.ts` | — | L15 | ✅ |
| Wyrwanie pręta osadzonego w betonie (τ_b·obwód·L_e, AF6) | `world/structure.ts` (`classifyFace`, `MAX_EMBED_CELLS`), `connections.json: bondMPa` | `connection` (AF6), `levels-l2` (AF6) | poziom L2, scena „Pręt stalowy osadzony” (parametr „osadzenie”), mapa | ✅ (pręty szersze niż 10 cm: AF6b) |
| Cd(M) z krzywej G7 dla pocisków karabinowych (AF9) | `core/ballistics.ts` (`g7Cd`, `dragCoefficientAt`, `speedAtRange`), `ammo.json: g7FormFactor` | `levels-l9` (AF9) | L8, L9, L15, każdy strzał | ✅ |
| Uśpiony gruz nadal obciąża belkę (`restOn` → `contactSink`, D6) | `render/fragments.ts` | `beams` (D6) | BELKI, deski | ✅ (stos i strop: otwarte) |
| Strefa spękań wokół tunelu pocisku (rozszerzanie wnęki, d = 1 − (r/c)²) | `core/crackzone.ts`, `world/damage.ts` | `crackzone` | każdy strzał w beton, cegłę, drewno | ✅ |
| Wyboczenie: r_min z momentu bezwładności węzłów, długość członka w obie strony (AF1) | `world/structure.ts` (`minRadius`, `memberLength`) | `levels-l4` (AF1), `buckling` | ŚCISK I WYBOCZENIE, L4 | ✅ |
| Analiza całej konstrukcji (`scanSections`) | `world/structure.ts` | `support`, `spans` | po trafieniu | ✅ |
| Belka na dwóch podporach (`evalSpan`) | `world/structure.ts` | `spans` | ZGINANIE NA DWÓCH PODPORACH | ✅ |
| Wyboczenie (Euler/Johnson) | `core/section.ts` | `buckling` | ŚCISK I WYBOCZENIE | ✅ |
| Przegub plastyczny stali (sprężysto-idealnie plastyczny, bilans energii) | `core/section.ts`, `core/levels/plastic.ts`, `world/detach.ts`, `render/fragments.ts` | `plastic`, `levels-l5` | PLASTYCZNOŚĆ STALI, poziom L5 | ✅ |
| Przekrój złożony (żelbet) | `core/section.ts` (`compositeTensionPa`) | `section` | BELKA ZBROJONA | ✅ |
| Łączność, odrywanie, zawiasy, kołysanie wspornika (sprężyna zawiasu całkowana niejawnie: stabilna przy każdej sztywności) | `world/detach.ts`, `render/fragments.ts` | `detach`, `plastic` („sprężyna zawiasu”) | SŁUPY, WSPORNIKI | ✅ (2026-12-23: ściana 468 kg odlatująca z 65 rad/s) |
| Belki: deski na podporach, ugięcie, pękanie | `render/beams.ts` | `beams` | stoisko BELKI | 🟡 (bez obciążenia rozłożonego) |
| Połączenia elementów (nośność styku) | `core/connection.ts`, `data/connections.json` | `connection` | ROZCIĄGANIE I STYKI | ✅ |
| Ciała sztywne, solver kontaktów, usypianie | `render/fragments.ts` | `bodies`, `debris`, `cleanup`, `solver`, e2e „luźna cegła” | STOS, GRUZ | ⚠️ działa; wspólny solver z warm startem (2026-12-22; tarcie w warm starcie jako wektor w świecie od 2026-12-24, bez pełzania sterty; stos 10 cegieł stoi; ciężkie ciało na lekkich nie zasypia: W2); bez wtapiania (uśpione ciała z podporą), limit 300 tylko dla uśpionych, tarcie Coulomba + opór toczenia, Euler półjawny, budżet kroków 6 ms (D1–D3); wycięcie atomowe przez blokadę chunków i ciało zawsze z siatką (D4–D5, `cuthold`); korekta wnikania ciało–ciało na pseudo-prędkościach (split impulse, limit 0,3 m/s na ciało; test `rubble-shots`), wnętrze terenu wypycha wierzch ciała w dół (lewitacja przez strop), podpora nieruchoma nie leży na ciele górnym (`restsOn`); test uspokojenia sterty w `house-blast` (2026-12-22, noc). Otwarte: opóźniony pęd od wybuchu (D8) |
| Udar ciężkiego ciała na podparte lekkie: masa podłoża, kruszenie słabszej strony, limit siły `bodyContactCap` (W3) | `render/fragments.ts` (`resolveImpact`, `impactBody`) | `solver` (udar) | gruz, STOS | ✅ |
| Ciężkie ciało na lekkich: sprzężenie jednostronne z podpartym ciałem, kontakty wyprzedzające, przenoszenie nacisku do belek (W5) | `render/fragments.ts` (`fixA`/`fixB`, `carryLoads`, `SPECULATIVE_D`), `world/detach.ts` (próbki na powierzchni) | `solver` (W5), `beams`, `house-blast` (pełny łańcuch PG-7 w domek bez ekstremów prędkości) | gruz, STOS, belki | ✅ (2026-12-22: poprawka po logach: podpora nieruchoma tylko w spoczynku, limit warm startu; 2026-12-23: podporę rozstrzyga para ciał `pairLower`, para zazębiona dwustronna; test ze zrzutu z gry w `extremes`) |
| Przewrócenie zarysowanej ściany kruchej falą: impuls m·√(g·t) (W4) | `core/blast.ts` (`rockingCollapseImpulse`, `friedlanderImpulse`), `world/airload.ts`, poziom L12 | `airload`, `connection`, `levels-l11-l12` | domek (PG-7), L12 | ✅ |
| Zerwany panel wzdłuż linii załomów wg materiału (stal w całości, drewno pasami w poprzek włókien: ściana szkieletowa pęka poziomo przez słupki, mur spoinami) (W6, poprawka 2026-12-22; kierunek afiniczny 2026-12-23) | `world/airload.ts` (`yieldLinePieces`), `main.ts` (`processAirPanels`) | `airload` (Johansen, „linia załomu zależy od materiału”) | domek, poligon (PG-7) | ✅ |
| Obciążenie panelu z obu lic z czasem dojścia fali (siatka 3 × 3, UFC 3-340-02 2-15), faza dodatnia, żebra i podparte krawędzie, ortotropia (Johansen), stal bez oderwania ze zginania, kolejność płyta/połączenie w czasie | `world/airload.ts` (`backAt`, `isRib`, `edgeHeld`, `tensionAlong`, `connectionReleaseS`), `core/blast.ts` (`plateResponse`) | `airload`, `connection`, `house-blast` (linia ścian poligonu) | poligon: PG-7 w ścianę USA łamie tylko ją | ✅ |
| Panel z żebrami po wyłomie: otwór jako wolna krawędź (wspornik 2L), zrywają się tylko przęsła z ciśnieniem miejscowym ponad nośność, wycinanie tylko grubości warstwy (2026-12-23) | `world/airload.ts` (`gapAlong`, `bayFails`, `columnNodes`) | `house-blast` („PG-7 prosto w ścianę EU”) | poligon: ściana EU (wyłom zamiast rozsypania) | ⚠️ bez grafiki; Chrome niesprawdzone |
| Dach pochyły (schodkowy w polu) jako płyta: warstwa panelu szukana w każdej kolumnie (płaszczyzna pokryta przez najwięcej kolumn; w panelu pochyłym najbliższy węzeł warstwy w zasięgu grubości), także na krawędziach (`edgeHeld`); przedtem przęsło 0,03 m i dach odlatywał w całości po połączeniach (2026-12-23) | `world/airload.ts` (`evalPanel`: `faRef`, `faAt`) | `airload` („dach domu na ulicy: rozpiętość 3,6 m”) | ulica: PG-7 w domu | ✅ test i `tools/streetsim.ts`; Chrome niesprawdzone |
| Panel tylko z materiału ciągłego (szczelina 1 komórki rozdziela panele), materiał decydujący wg udziału w nośności (`bendingDominant`) (2026-12-23) | `world/airload.ts` (`continuous` w łączeniu przebiegów, `bendingDominant`, `yieldLinePieces`) | `house-blast` („drzwi stalowe i ich betonowa ściana 4 m dalej stoją”) | poligon: drzwi stalowe za ścianą USA | ⚠️ bez grafiki |
| Płyta ciągliwa pod falą: odpowiedź sprężysto-plastyczna (`plasticPlateResponse`), odpada po przekroczeniu obrotu podpory `blastRotationDeg` (beton 10°, stal 12°) (2026-12-23) | `core/blast.ts`, `world/airload.ts`, `data/materials.json` | `airload` („płyta ciągliwa”) | presety STROP ŻELBETOWY, DRZWI STALOWE | ✅ ugięcie trwałe w polu (`bends`, `warp` w `main.ts`); ⚠️ panel poziomy zawsze w dół; Chrome niesprawdzone |
| Analiza przekrojów po udarze ciał w plastrach (`impactJobs`, `IMPACT_SLICE_MS` = 3 ms na klatkę w grze; bez budżetu od razu) (2026-12-23) | `render/fragments.ts` (`stepImpactJobs`, `applyImpactSections`) | `impact` („z budżetem czasu”) | każde zderzenie ciał | ✅ (najgorsza klatka ciał w odtworzeniu 100 → 45 ms; reszta: kruszenie przy styku i podział ciała) |
| Promienie przez ciała: odrzucanie kulą otaczającą, pamiętana poza ciała (2026-12-23) | `world/composite.ts` (`BodyPose.radius`), `render/fragments.ts` (`poseOf`) | `composite` | strzały i osłanianie fali przez ciała | ✅ |
| Próbki powierzchni ciała (`pickSamples`) w kubełkach przestrzennych, wynik identyczny z prostą wersją (2026-12-23) | `world/detach.ts` | `picksamples` | każdy podział ciała, kruszenie przy styku | ✅ (11,6 → 1,7 ms) |
| Siatki ciał w workerach (ciało symulowane od razu), panele od chwili detonacji, ocena od najbliższego, trzy przebiegi 3 m / bliski / pełny (B7–B9, D8 częściowo) | `render/fragments.ts` (`meshRemote`, `startRemoteMesh`), `render/chunks.ts` (`meshRemote`), `world/airload.ts` (`awaitOpenings`/`setOpenings`, przebiegi), `main.ts` (`processAirPanels`, `__game.spawnDelays`, `meshWorkers`) | `solver` (B7), `airload` (D8: pierwszy panel przed dalekim zasięgiem) | każdy wybuch | ⚠️ opóźnienie 0,44–0,93 s przed przebiegiem 3 m (analiza: pierwszy panel 0,25–0,32 → 0,05–0,08 s); w grze po zmianie niezmierzone; cel 0,3 s |
| Udar (siła hamowania, odprysk, zgięcie plastyczne) | `core/collision.ts`, `render/fragments.ts` (rozpatrywany w kroku, w którym mija okno) | `impact` (także „udar nie zależy od tempa klatek”) | stoisko UDAR | 🟡 (bez pocisk–ciało, bez limitu gruntu; z budżetem kroków chwila wyniku nadal zależy od czasu ściennego) |
| Łańcuch / wahadło | `world/chain.ts` | `chain` | stoisko WAHADŁO | 🟡 |
| Dach po utracie ścian | `world/structure.ts` | `roof` | stoisko DACH | 🟡 |
| Pole uszkodzeń po wybuchu (fala na lico: ciśnienie odbite vs f_c, `pressureDamage`, 2026-12-22) | `world/blast.ts`, `core/blast.ts`, `DensityField.damage` | `damage` (zasięg spękań PG-7) | WYBUCHY, domek | ✅ |
| Stoiska nośności (5) | `world/loadstands.ts` | `loadstands` | grupa NOŚNOŚĆ I MECHANIKA | ✅ |

## 4. Wybuchy i fala
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Głowica: krater, strumień kumulacyjny, wybuch przyrostowy | `core/blast.ts`, `world/blast.ts` | `blast`, `warheads` | RPG-7, `tools/blast.ts` | ✅ |
| Fala w powietrzu: szyby, osłanianie | `world/airblast.ts` | `airblast` | stoisko OKNO | ✅ (pęknięta tafla nie pęka ponownie, D7) |
| Fala na panele ścian, stropów, dachów | `world/airload.ts` | `airload` | `tools/airpanels.ts` | 🟡 |
| Pęd od fali z impulsu i_s (Friedlander, odbicie do oczyszczenia, opór; AF15) | `core/blast.ts` (`blastBodyImpulse`, `blastBodyVelocity`) | `blast` (AF15) | WYBUCHY | ✅ |

## 5. Ogień
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Temperatura, nagrzewanie stali, zwęglanie, utrata wytrzymałości | `core/fire.ts`, `world/fire.ts` | `fire` | devtools „Ogień i temperatura”, KOMIN | ✅ |

## 6. Presety złożone (10) i katalog
OKNO, BELKA ZBROJONA, ŚCIANA SZKIELETOWA, SZYBA PANCERNA, DRZWI STALOWE, MUR Z NADPROŻEM, STROP ŻELBETOWY, WORKI Z PIASKIEM, SAMOCHÓD, KOMIN: `world/presets.ts`, test `presets`. Katalog elementów edytora (domki, płoty, drzwi, okna, drzewa): `world/catalog.ts`, test `catalog`.

## 7. Edytor, mapy, sceny
| Funkcja | Kod | Testy | Status |
|---|---|---|---|
| Edytor mapy (Tab): operacje, prefaby, cofanie, zapis | `render/editor.ts`, `world/mapedit.ts` | `mapedit`, `editorui` | ✅ |
| Bazy: poligon, płaszczyzna, ulica | `world/maps.ts`, `world/scene.ts`, `world/street.ts` | `berm`, `walls` | ✅ |
| Podgląd półprzezroczysty | `render/ghostmesh.ts` | | ✅ |

## 8. Diagnostyka i testy
| Funkcja | Kod | Testy | Status |
|---|---|---|---|
| DEVTOOLS (F3): menu, liczniki, nakładki, inspektor, pauza, zrzut | `render/debug.ts` | | ✅ |
| Log błędów, zawieszeń, wolnych etapów, wartości skrajnych | `render/crashlog.ts`, `core/extremes.ts` | `crashlog`, `extremes` | ✅ |
| Ekstrema ruchu zależne od masy: bilans energii klatki (energia „z niczego” sceny i ciała, ponad to, co dostarczyły fala, pocisk, kopnięcie i korekta wnikania oraz co straciły inne ciała), spadek swobodny ≠ g, przenikanie w teren i przez ciało (> 0,25 s), tempo symulacji przy spadku (budżet kroków), prędkość ponad bezpiecznikiem kroku po klatce (ze ścieżką `lastWrite`: kick, fala, podział, masa) | `render/fragments.ts` (`checkEnergy`, `trackTempo`, `kineticOf`) | `extremes` (ściana 720 kg, cegła, ciało w gruncie, nałożone ciała, budżet kroków) | logs/ (`extreme`) | ✅ (2026-12-23) |
| Raport oderwania dużej bryły (≥ 1 t): sonda przed każdym wycięciem z pola (`setDetachProbe` w `extractGen`), powód z drogi odrywania (findFloating, scanSections ze stosunkiem i przekrojem, panel fali, audyt), wycinek pola sprzed wycięcia od dna świata i węzły bryły; analiza: styk z resztą (materiały, uszkodzenia, punkty wytrzymałe), dojście do gruntu przez resztę, dzisiejsze `findFloating`/`detachOverloaded` na tym polu (2026-12-23) | `world/detach.ts` (`setDetachProbe`, etykiety `why`), `world/detachreport.ts` (`analyzeDetach`), `render/replay.ts` (`detachReport`), `render/crashlog.ts` (`postDetach`), `main.ts`, `tools/detach-report.ts`, `tools/streetsim.ts` (`DETACH_KG`) | `detach` („raport oderwania”) | logs/ (`crash-*-detach.json`, do 6 na sesję); `npx tsx tools/detach-report.ts logs/<plik>` | ✅ w grze: 2 raporty (domy 10,8 t i 6 t), przyczyna znaleziona i poprawiona |
| Kontekst analizy w raporcie oderwania: okno i zasięg analizy przeciążeń, czas i liczba plastrów, zmiany pola w jej trakcie z dziennika zmian; powtórzenie analizy w tym samym oknie w narzędziu (LOG-T2, 2026-12-23) | `world/editlog.ts` (`FieldEditLog`), `render/chunks.ts` (`onMark`), `main.ts` (`overloadAnalysis`), `render/replay.ts` (`detachReport` z `extra`), `tools/detach-report.ts` | `editlog`, `detach` („raport z kontekstem analizy”) | logs/ (`crash-*-detach.json`, pole `analysis`) | ✅ testy; w grze niesprawdzone |
| Analiza przeciążeń liczy przekroje od nowa, gdy pole na kawałku do wycięcia lub jego przekroju zmieniło się w trakcie (do 3 razy, potem ponowienie zadania) (LOG-T2, T2b, 2026-12-23) | `world/detach.ts` (`detachOverloadedGen`, `StaleCheck`, `OVERLOAD_MAX_RESCANS`), `main.ts` (`processOverload`) | `detach` („analiza przeciążeń na zmieniającym się polu”) | odrywanie po trafieniu i wybuchu | ✅ testy; w grze niesprawdzone |
| Kawałek oparty na płacie: środek masy nad obrysem oparcia = docisk bez momentu (front złożony z oparcia i pionowego pasa nie jest wspornikiem) (LOG-T2, 2026-12-23) | `world/structure.ts` (`scanSections`, płaty `ups`) | `section-shape` | domy na ulicy | ✅ testy; w grze niesprawdzone |
| Próbki dużego ciała z pola powierzchni (odstęp ≤ 10 cm, 512–4096): cienka ściana nie przechodzi między próbkami (LOG-T1, 2026-12-23) | `world/detach.ts` (`sampleBudget`, `SAMPLE_SPACING_M`), `render/fragments.ts` (`COARSE_SAMPLES`, `DENSE_SAMPLE_D`) | `bodies` („duże ciało na cienkiej ścianie”) | domy na ulicy (dach na ścianach) | ✅ testy; w grze niesprawdzone |
| Wybuch w ciele jak w polu świata: osobna pętla obok frontu (nie kolejka następstw), `sourceRadiusM`, kruszenie resztek, gruz i pył, pęd dla każdej części po zniszczeniu, czas w logach (`extreme` „wybuch w ciele: czas …”, okruszek) (LOG-T3, 2026-12-23) | `render/fragments.ts` (`blast`, `BodyBlastDone`), `main.ts` (`bodyBlasts`, `bodyBlastDone`, `blastDebris`) | `blast` („ładunek przy środku belki”, „blast z defer”) | RPG w oderwaną bryłę | ✅ testy; w grze niesprawdzone |
| Wybuch w ciałach tylko w zasięgu zniszczeń (`blastDamageRange`, `rayRange`, `surfaceRange`: wspólne z `BlastJob`), dalej sam pęd w plastrach; materiały ciała w zadaniu; marsz od granicy pola; ciała od najbliższego ładunku (2026-12-24) | `world/blast.ts`, `render/fragments.ts` (`blast`, `bodyMaterials`, `surfaceDistance`) | `blast` („zniszczenia liczone tylko dla ciał w zasięgu”, „ładunek poza polem”) | RPG/TBG w gruz | ✅ testy; w grze niesprawdzone |
| Raport `frame`: czas GPU (`render/gputimer.ts`, `EXT_disjoint_timer_query_webgl2`), spadek sterty w klatce (`gcMB`), dane rysowania świata (`draw`: wywołania, trójkąty, cienie, obiekty sceny, ciała, odłamki, pył); migawka `render` liczy świat, a nie broń w kadrze (2026-12-24) | `render/crashlog.ts` (`setFrameExtra`), `main.ts` | `crashlog` („klatka z długą resztą niesie dane rysowania”) | logs/crash-*-frame.json | ✅ testy; w grze niesprawdzone |
| Test kosztu GPU brył (devtools „Pociski i diagnostyka”: „Bryły: prosty materiał”, „Bryły: ukryj”; `FragmentSystem.useMaterial`); w raporcie `frame` trójkąty brył i reszty (wszystkie / w widoku, siatki brył w widoku, małe na ekranie) i stan testu; okruszek z rozbiciem czasu detonacji (`lastBlastTiming`, > 20 ms); lista materiałów kawałka z jego tworzenia (`Fragment.materials`) (2026-12-24) | `main.ts` (`triangleSplit`, `drawTest`), `render/fragments.ts`, `world/detach.ts` | `blast` („zniszczenia liczone tylko…”) | F3 → Pociski i diagnostyka | ✅ testy; w grze niesprawdzone |
| Test GPU terenu i efektów (devtools: „Teren: prosty materiał”, „Efekty: ukryj pył, odłamki i smugi”; `ChunkManager.useMaterial`), rozbicie trójkątów w widoku na teren i obiekty sceny, rozdzielczość rysowania w raporcie `frame` (2026-12-24) | `main.ts` (`triangleSplit`, `fxObjects`), `render/chunks.ts` | — | F3 → Pociski i diagnostyka | ✅ typecheck; w grze niesprawdzone |
| Test GPU części shadera terenu (devtools: „Teren: bez rys uszkodzeń / jeden rzut tekstury / bez map normalnych / bez plam szumu”; uniform `uGpuTest` w `TERRAIN_TEX_UNIFORMS`, bez rekompilacji) (2026-12-24) | `render/chunks.ts`, `render/textures.ts`, `main.ts` | — | F3 → Pociski i diagnostyka | ✅ kompiluje się w Chrome; w grze niesprawdzone |
| Tańsze rysy uszkodzeń w shaderze terenu: skrót komórki `h33` (1 zamiast 4), odległości w kwadracie, wzór tylko gdy piksel < pół komórki (dalej średnie zaciemnienie), drobne rysy pomijane przy udziale < 1% (2026-12-24) | `render/chunks.ts` (`voronoiEdge`, `terrain-tex-v8`) | — | uszkodzony teren | ✅ kompiluje się w Chrome; wygląd i klatki w grze niesprawdzone |
| Zasięg pełnego wzoru rys od kamery (`uCrackRange`, domyślnie 2 m dobrane w grze, drobne do połowy; przejście w ostatnich 30%), suwak w devtools „Rysy: zasięg szczegółu”, wartość w raporcie `frame` (2026-12-24) | `render/textures.ts`, `render/chunks.ts` (`terrain-tex-v9`), `main.ts` | — | F3 → Pociski i diagnostyka | ✅ kompiluje się w Chrome; w grze niesprawdzone |
| Pomiar GPU w devtools („Pomiar GPU: wszystkie warianty po kolei”): pary pomiar bez zmian / wariant (części shadera terenu, jedna próbka heksagonu, bez tekstur, cienie, anizotropia 4/2/1, prosty materiał, bryły, efekty), mediana czasu GPU, wynik w `logs/crash-*-bench.json` (`postBench`) i konsoli (2026-12-24) | `main.ts` (`gpuBench`), `render/crashlog.ts`, `render/gputimer.ts` (`samples`) | — | F3 → Pociski i diagnostyka | ✅ działa w Chrome (scena startowa); pomiar z gruzu u użytkownika czeka |
| Shader terenu taniej: pomijanie próbek kafelka o wadze < 0,004 (`HEX_SKIP`), skrót kafelka bez sinusa, obrót tylko dla materiałów bez kierunku (`terrain-tex-v11`); domyślna rozdzielczość renderu 75% (2026-12-24) | `render/textures.ts`, `render/chunks.ts`, `ui/settings.ts` | — | teren | ✅ kompiluje się; zysk niezmierzony (szum pomiaru na scenie startowej ±3 ms) |
| Mapy normalnych terenu tylko w zasięgu od kamery (`uNormRange`, domyślnie 8 m dobrane w grze, przejście w ostatnich 30%; suwak w devtools); raport `perf` co 10 s, gdy średnia klatka > 20 ms: średnie i najgorsze etapy gry, GPU (`perfGpu`), werdykt GPU / kod gry / reszta (2026-12-24) | `render/textures.ts`, `render/chunks.ts` (`terrain-tex-v12`), `render/crashlog.ts` (`perfFrame`), `main.ts` | `crashlog` („podsumowanie perf”) | F3 → Pociski i diagnostyka; logs/crash-*-perf.json | ✅ testy, kompiluje się w Chrome; w grze niesprawdzone |
| Bilans czasu fizyki w raporcie `perf` (`FragmentSystem.takePhysStats`, `setPerfExtra`): tempo, utrata przez limit 8 kroków na klatkę i przez budżet `stepBudgetMs`, kroki na klatkę, koszt kroku, ciała aktywne; raport także przy tempie < 0,9; liczniki zasypiania i budzenia, pary ciał, próbki par, testy budzenia i styki na krok, stan ciał w ruchu (`activeCensus`: w powietrzu, szybkie, pełzające, prawie uśpione); `tools/streetsim.ts` z `CENSUS=1` drukuje to co sekundę, `WH=og7v|tbg7v` wybiera głowicę (2026-12-24); udar w bilansie (`impacts`, `impactMs`: kruszenie + analiza przekrojów, `impactChip`, `impactFail`), `IMPACTS=1` w streetsim drukuje każdy udar z czasem i wynikiem oraz czasy części (kruszenie, podział, analiza, wycinanie) | `render/fragments.ts`, `render/crashlog.ts`, `main.ts` | `physstats` | logs/crash-*-perf.json | ✅ testy; w grze niesprawdzone |
| Styk ciało–ciało: strona wejścia próbki z normalnej własnej powierzchni (`ownNormal`), także dla próbki w pełni we wnętrzu; ciało sztywne zawsze spójne (`connectedFragments` w `add`/`addFromBlast`, `looseParts` w `split`/`breakPieces`, okruchy < 40 węzłów = pył) (2026-12-24) | `render/fragments.ts` | `concave-contact` (cegła w otworze ramki, kawałek z rozłącznymi częściami) | gruz po wybuchach; `tools/streetsim.ts` (`CENSUS`, `CREEP`, `PAIR`, `PAIR_IN`, `PAIR_DUMP`, `BIRTHS`, `SPARSE`) | ✅ testy, odtworzenie ulicy; w grze niesprawdzone |
| Wykrywacz „duża bryła przenika przez sąsiada” (`checkBigOverlap`: bryły ≥ 200 kg, także zawias i łańcuch; próbki sąsiada głęboko w bryle > 0,25 s, co 6 klatek; zrzut do odtworzenia) (2026-12-24) | `render/fragments.ts` | `concave-contact` | logs/crash-*-extreme.json | ✅ test; czeka na grę |
| Regulowana częstotliwość kroku fizyki (`FragmentSystem.stepHz`, 60–240 Hz, domyślnie 240; nadrabianie najwyżej 33 ms na klatkę niezależnie od kroku; stałe liczone w krokach (`WAKE_EVERY_STEPS`, `JOINT_HELD_EVERY`, `MAX_STEPS_PER_FRAME`) są w krokach 240 Hz (`BASE_STEP_HZ`), więc ich czas nie zależy od `stepHz`; zapisywana w zrzucie do odtworzenia i w raporcie `perf`; `tools/streetsim.ts` z `STEP_HZ=`) i budżet czasu kroków (devtools „Fizyka brył”) (2026-12-24). Przegub plastyczny niezależny od kroku (Z8, `tests/stephz.test.ts`). Ciągłe wykrywanie styku (CCD: przemiatanie drogi próbki w kroku, `sweepHit`/`sweepPair`, docs/MATERIALS.md): energia udaru i odbicie bez zależności od kroku; z nim cały zestaw przechodzi przy 120 i 240 Hz (bez CCD przy 120 Hz oblewały: blok 600 kg, pręt na płot, energia udaru L6, łańcuch PG-7 w domek). W lochach CCD zwiększa liczbę udarów i ciał (Z8). Podkroki solvera (`substeps`, devtools „Fizyka: podkroki solvera”, `SUBSTEPS=` w streetsim; domyślnie 1, styki raz na krok; zapisywane w zrzucie i raporcie `perf`); raport `perf` ma czasy faz kroku (`prepMsPerStep`, `solveMsPerStep`, `finMsPerStep`); `TRACE=id,t0,t1` w streetsim śledzi ciało krok po kroku. 120 Hz nie jest domyślne: w lochach (4 × TBG-7V) ciała nie zasypiają (patrz TASKS.md Z8) | `render/fragments.ts`, `render/replay.ts`, `main.ts`, `tools/streetsim.ts` | `physstats`, `stephz` | F3 → Fizyka brył | ✅ 240 Hz; 120 Hz: patrz Z8 |
| Bilans klatki w raporcie `frame` bez podwójnego liczenia etapów zagnieżdżonych (LOG-T5c, 2026-12-23) | `render/crashlog.ts` (`guard`, `topStageMs`) | `crashlog` | logs/ (`crash-*-frame.json`) | ✅ testy |
| Moduł przekroju z rozkładu materiału: obwiednia × współczynnik kształtu (pierścień ścian, rura, teownik, krater), osobno włókno rozciągane i ściskane (S = I/c), płaszczyzna lic na styku dwóch materiałów (2026-12-23) | `world/structure.ts` (`blockShape`, `thinDepthM`, `cutCheck`), `core/section.ts` (`SectionLoad.compDepth`) | `section-shape` (raporty oderwania z gry jako wycinki pola), `levels-l1` (rura bez luki), `presets` | całe domy na ulicy nie odrywają się na zawiasie po wybuchu; L1 rura | ✅ testy, streetsim; w grze niesprawdzone |
| Zrzut do odtworzenia klatki z ekstremum ciała: stan z początku klatki ciał stykających się z ciałem z ekstremum (do 250; zawias z początku klatki: oś, położenie spoczynkowe, zgięcie; pola, prędkości, uśpienie, podpory), wycinek terenu (do 4 M węzłów), impulsy styków (warm start), oczekujące udary, historia 16 kroków ciał (v, ω, styki, głębokość, impuls, energia), styki ostatniego kroku (drugie ciało, głębokość, impuls i impuls startowy, sprzężenie jednostronne), dziennik zmian prędkości spoza solvera (fala, pocisk, podział, masa), okruszki (strzały, detonacje); odtworzenie bez gry krok po kroku z energią i stykami kroku największego zysku | `render/fragments.ts` (`captureFrameStart`, `flushReplay`, `restoreReplay`, `bodyExtreme`), `render/replay.ts`, `render/crashlog.ts` (`postReplay`), `tools/replay.ts` | `extremes` (zrzut i odtworzenie stosu trzech cegieł daje te same położenia), `plastic` (wspornik stalowy na zawiasie: te same położenia i zgięcie) | logs/ (`crash-*-replay.json`, do 30 na sesję i 3 na rodzaj ekstremum, co ≥ 1 s); `npx tsx tools/replay.ts logs/<plik>` (`--order asc` = kolejność ciał jak w grze; wynik solvera od niej zależy) | ✅ (2026-12-23) |
| Audyt wiszących brył po następstwach (siatka bezpieczeństwa; dotyk każdej ściany okna, także dolnej, = zakotwiczenie; 2026-12-23) | `world/detach.ts` (`hangingComponentsGen`), `main.ts` (`auditRegion`) | `cleanup` („bryła wychodząca poza dolną ścianę okna”) | ✅ (dawniej fałszywie wycinał dach domku) |
| Testy e2e w grze (`window.__e2e.run`) | `e2e/scenarios.ts`, `main.ts` (`sleep` na czasie gry, `advanceGameClock`) | | ✅ (okno w tle wstrzymuje klatki: test czeka, zamiast odczytać niepoliczony wynik) |
| Skrypty pomiarowe (`tools/*.ts`) | `tools/` | | ✅ |

## 9. Poziomy testowe (✅ wszystkie 17 zaimplementowane; spec: docs/LEVELS.md, kolejka: TASKS.md)
Jeden poziom = jeden test, z formularzem parametrów, startem/restartem, informacją „co testujemy” i wykresem teoretycznym vs pomiar.
0. Szkielet poziomów (panel L, Enter/R, wykres, baza `levels`) ✅ · `render/levelpanel.ts`, `world/levels/*`, `core/levels/*`
1. Grawitacja na wspornik ✅ (`world/levels/l1.ts`, `core/levels/cantilever.ts`, test `levels-l1`, e2e „L1 wspornik”)
L1–L4: krzywa teorii nominalnej obok siatkowej i testy w pętli po materiałach i wymiarach z listą znanych rozjazdów (`tests/levelsweep.ts`, AF19) ✅
2. Rozciąganie ✅ (`l2.ts`, `core/levels/tension.ts`) · 3. Zginanie na dwóch podporach ✅ (`l3.ts`, `core/levels/beam.ts`) · 4. Ściskanie i wyboczenie ✅ (`l4.ts`, `core/levels/column.ts`) · 5. Plastyczność stali ✅ (`l5.ts`)
6. Upuszczanie i udar ✅ (`l6.ts`) · 7. Połączenia ✅ (`l7.ts`; ścinanie = znany brak) · 8. Penetracja ✅ (`l8.ts`; strzał przy starcie: `BuiltLevel.shot`) · 9. Trajektoria i rozrzut ✅ (`l9.ts`, tor liczony poza polem) · 10. Szkło i szyby pancerne ✅ (`l10.ts`)
11. Wybuch ✅ (`l11.ts`; skalowanie krateru, bez kalibracji absolutnej) · 12. Fala na panele ✅ (`l12.ts`) · 13. Ogień ✅ (`l13.ts`; beton: brak, model skupiony nie dotyczy) · 14. Wahadło i łańcuch ✅ (`l14.ts`) · 15. Cele ✅ (`l15.ts`) · 16. Łączność i odrywanie ✅ (`l16.ts`; wynik fizyczny „odpada” nie sprawdzany w grze) · 17. Śrut ✅ (`l17.ts`)

## 10. Znane braki (skrót, pełna lista w TASKS.md)
Rury cienkościenne (rozdzielczość 2,5 cm / analiza 5 cm), skrócenie zgniecionego słupa, nośność gruntu w udarze, udar pocisk–ciało, dach/strop na pierścieniu ścian jako rozpiętość, brak AI przeciwników, brak dźwięku i animacji broni.

| Styk w przekroju: szereg/równoległość na poziomie komórek | `world/structure.ts` (`faceCells`, `classifyFace`) | `tests/levels-l5.test.ts` (pręt 5×5 cm), L7, stoisko ROZCIĄGANIE I STYKI | każdy przekrój z `scanSections` | ✅ |
| Cienkie elementy: blacha o grubości < komórki (etap 1) | `world/field.ts` (`fillSheet`, `nodeFill`), `world/raycast.ts`, `world/structure.ts` | `sheet`, `presets` | brak jeszcze w edytorze | ⚠ częściowo |
| Łączność przez słabe mostki (blacha, pręt, słupek): nośność z przekroju zamiast progu węzłów | `world/detach.ts` (`findFloating`) | `sheet` | wszędzie | ✅ |
| Szyby jako prawdziwe blachy (4 mm), `fillPane`, bez skalowania masy | `world/field.ts`, `world/presets.ts`, `world/scene.ts`, `world/airblast.ts`, `data/materials.json` | `sheet`, `glass`, `presets`, `levels-l10` | SZKŁO, SZYBA PANCERNA, L10 | ✅ |
| Ogień i wybuch na ułamkach wypełnienia węzłów (blacha) | `world/fire.ts`, `world/blast.ts`, `world/field.ts` (`nodeExtentAlong`) | `sheet` | wszędzie | ✅ |
| Katalog edytora: Blachy stalowe 1–20 mm | `world/catalog.ts` (`buildSheet`) | `sheet`, `catalog` | edytor (Tab) → Blachy | ✅ |
| Umocnienie stali w przegubie plastycznym (M_p → M_p·f_u/f_y z obrotem) | `core/section.ts` (`hardeningFactor`), `render/fragments.ts`, `core/levels/plastic.ts`, `world/levels/l5.ts` | `plastic`, `levels-l5`, `loadstands` | L5, stoisko PLASTYCZNOŚĆ STALI | ✅ |
| Zdolność obrotu przegubu maleje z rozciąganiem osiowym | `core/section.ts` (`ductileRotationCapacity`), `render/fragments.ts` | `plastic` | przegub plastyczny (L5, stoisko) | ✅ |

## 10. Interfejs gracza (UI, gałąź `ui`, 2026-12-23)
Kod w `src/ui/` (bez fizyki; `main.ts` podaje stan przez `GameUi.frame()` i haki menu). Style: `src/ui/ui.css`.
| Funkcja | Kod | Testy | W grze | Status |
|---|---|---|---|---|
| HUD broni: grupa, nazwa broni i amunicji, typ, v₀, masa, magazynek graficznie (naboje), pasek przeładowania, stan „pusty / mało” | `ui/hud.ts` | | prawy dolny róg | ✅ |
| Licznik wydajności: FPS, czas klatki (średni i maks.), praca CPU klatki, `renderer.render`, zapas lub opóźnienie względem odświeżania ekranu (szacowane z 10. percentyla odstępów), spóźnione klatki | `ui/perf.ts` (`FrameMeter`), `ui/hud.ts` | `ui` | lewy górny róg; wyłączany w ustawieniach | ✅ |
| Szybki wybór w grupach: 1 krótka, 2 długa, 3 strzelby, 4 wyrzutnie (`slot` w `weapons.json`); ponowne naciśnięcie = następna amunicja w grupie, powrót do ostatnio używanej; kółko myszy przewija całą listę; panel grup przez 1,6 s | `ui/loadout.ts`, `ui/hud.ts` | `ui` | klawisze 1–4, kółko | ✅ |
| Menu pauzy (Esc) i ekran startowy: wznów, mapy, poziomy testowe (z wyborem sceny, komunikat Enter/R/L), ustawienia, sterowanie; pauza zatrzymuje symulację (ekran startowy i `__e2e.run` nie) | `ui/menu.ts`, `ui/index.ts` | | Esc | ✅ |
| Tryb debugowania bez przeładowania: magazynek się nie opróżnia, przeładowanie wyłączone (odrzut i szybkostrzelność bez zmian); ikona „∞ bez przeładowania”, niebieska ramka i licznik ∞ na HUD, komunikat przy przełączeniu | `main.ts` (`noReload`, `toggleNoReload`), `ui/hud.ts` | | klawisz B, F3 → Scena | ✅ |
| Ustawienia w `localStorage`: czułość, odwrócenie Y, FOV, skala rozdzielczości, licznik wydajności, głośność | `ui/settings.ts` | `ui` | menu → Ustawienia | ✅ |
| Statystyki dawnego HUD (solver, cele, lot pocisku, magazynek, kamera) | `main.ts` (`debugStats`) | | F3 | ✅ |

## 11. Dźwięk i efekty trafień (gałąź `fx-audio`, 2026-12-23; opis: docs/AUDIO-FX.md)
Tylko odbiór (bez wpływu na fizykę). Dźwięk syntezowany w Web Audio, bez plików; kontekst audio rusza po pierwszym kliknięciu lub klawiszu.
| Funkcja | Kod | Testy | W grze | Status |
|---|---|---|---|---|
| Akustyka: opóźnienie d/343 m/s, −6 dB na podwojenie odległości, pochłanianie wysokich tonów w powietrzu, poziom szczytowy wybuchu przy graczu z `airOverpressurePa` | `audio/acoustics.ts` | `acoustics` | wybuch daleko: najpierw błysk, potem huk | ✅ |
| Wystrzały: podmuch, dudnienie, trzask pocisku naddźwiękowego, zamek; głośność z energii wylotowej; granatnik: wyrzut i syk silnika | `audio/engine.ts` (`gunshot`) | `acoustics` (głośność) | każda broń | ✅ |
| Trafienia wg materiału: mur, beton, tynk, drewno, sklejka, stal (mody belki 1 : 2,76 : 5,40 : 8,93), blacha, szkło, plastik, grunt, piasek, liście; barwy w `data/sounds.json` | `audio/engine.ts` (`impact`), `data/sounds.json` | `acoustics` (każdy materiał ma barwę) | ściany poligonu | ✅ |
| Rykoszet (świst z miejsca odbicia), suchy spust, przeładowanie (magazynek; strzelba nabój po naboju), łuski na podłożu | `audio/engine.ts` | | V, pusty magazynek | ✅ |
| Wybuch: trzask, huk z zanikiem rosnącym z energią, gruz; chwilowe przytłumienie przy poziomie > 165 dB szczytowo (bez tonu szumu w uszach, usunięty na prośbę użytkownika); odłamki i strumień kumulacyjny bez własnych dźwięków trafień i rykoszetów | `audio/engine.ts` (`explosion`), `audio/acoustics.ts` (`blastAtListener`) | `acoustics` | RPG, poziomy z wybuchem | ✅ |
| Głośność w ustawieniach | `ui/settings.ts`, `ui/menu.ts` | `acoustics` | menu → Ustawienia | ✅ |
| Błysk wylotowy (światło punktowe + gwiazdka), łuski wyrzucane w prawo (mosiądz, łuska śrutu czerwona) z odbiciem od podłoża | `render/fx.ts` | | każdy strzał | ✅ (wygląd do oceny) |
| Smuga za pociskiem w locie (długość = droga w ok. 1/30 s, nie dłuższa niż przebyty tor) | `render/fx.ts`, `render/projectile.ts` (`heads`) | | slow-mo i pełna prędkość | ✅ (wygląd do oceny) |
| Ślady po trafieniach (wejście i wyjście po przebiciu, rozmiar wg materiału, obwódka w kolorze materiału); znikają, gdy pod nimi zniknie materiał | `render/fx.ts` (`decal`) | | ściany poligonu | ✅ |
| Iskry przy rykoszecie od twardego materiału i trafieniu w stal; wstrząs kamery od fali (nadciśnienie przy graczu, z opóźnieniem dojścia) | `render/fx.ts` | | stal, RPG | ✅ (wygląd do oceny) |

## 12. Broń w kadrze i celowanie (gałąź `fx-audio`, 2026-12-23; opis: docs/AUDIO-FX.md „Broń w kadrze”)
| Funkcja | Kod | Testy | W grze | Status |
|---|---|---|---|---|
| Modele 5 broni (TastyTony, CC BY 4.0; podpisy w menu → Autorzy i `CREDITS.md`), skalowane do długości broni, osobna scena rysowana na wyczyszczonej głębi (nie wchodzi w ściany), stałe pole widzenia 54°, oświetlenie słońcem i mapą otoczenia; model zastępczy z brył, gdy pliku brak | `render/viewmodel.ts`, `data/viewmodels.json`, `data/credits.json`, `public/models/weapons/` | `viewanim` (pliki i podpisy) | każda broń | ✅ (wygląd do oceny) |
| Materiały spec-gloss z eksportu Sketchfab przepisane na metal/roughness (Three r187 ich nie czyta) | `render/viewmodel.ts` (`fixSpecGloss`) | | Beretta, Remington, RPG | ✅ |
| Odrzut broni w kadrze: sprężyna z prędkości odrzutu swobodnej broni (`recoilVelocity`, cofnięcie ≈ v·12 ms) i uniesienia lufy | `render/viewanim.ts` | `viewanim` | strzał | ✅ |
| Przeładowanie w rytmie dźwięku (`reloadEvents`, wspólne z `audio/engine.ts`); M4A1 i SCAR-H: magazynek i zamek na kościach modelu | `render/viewanim.ts`, `render/viewmodel.ts` | `viewanim` | V | ✅ |
| Zmiana broni (chowanie / wyjmowanie, bez strzału w trakcie), kołysanie przy ruchu, bezwładność przy obrocie, oddech | `render/viewanim.ts`, `main.ts` | `viewanim` | 1–4, ruch | ✅ |
| Celowanie PPM: przyrządy w osi wzroku (wysokość muszki z geometrii modelu), powiększenie FOV wg broni, czułość skalowana z FOV, krzyżyk znika; tylko przy przechwyconym kursorze (w F3 i edytorze PPM obraca kamerą jak dotąd) | `render/viewanim.ts`, `render/viewmodel.ts`, `main.ts` | `viewanim` | PPM | ✅ (wygląd do oceny) |
| Błysk i łuski z gniazd modelu (wylot, okno wyrzutowe) przeliczonych na ekran | `render/viewmodel.ts` (`socketWorld`) | | strzał | ✅ |

## 13. Tekstury materiałów (gałąź `fx-audio`, 2026-12-23; opis: docs/AUDIO-FX.md „Tekstury materiałów”)
| Funkcja | Kod | Testy | W grze | Status |
|---|---|---|---|---|
| Indeks materiału per wierzchołek siatki (`MeshData.mats`, z workera tak samo jak bez niego; płaskie czworokąty różnych materiałów nie są scalane) | `world/surfaceNets.ts`, `render/meshworker.ts`, `render/chunks.ts` | `meshjob` | wszystkie bryły i ciała | ✅ |
| Faktury 9 tekstur CC0 (ambientCG, 512 px: kolor, normalne, chropowatość, wysokość) dla 16 materiałów, trójplanarnie; kolor zostaje z palety, tekstura daje jasność względem średniej (kontrast `detail`), relief i chropowatość; materiały bez wpisu: dawny szum | `render/textures.ts`, `render/chunks.ts` (`createTerrainMaterial`), `data/textures.json`, `public/textures/` | `textures` | wszędzie | ✅ (wygląd do oceny) |
| Faktury 5 kolejnych tekstur CC0 (2026-12-24): wełna, PVC, korona drzewa, dachówka, węgiel drzewny (`char`: kolor z mapy wysokości); szkło i poliwęglan bez tekstury | `data/textures.json`, `public/textures/`, `data/credits.json` | `textures` | wszędzie | ✅ test; wygląd w grze niesprawdzony |
| Bez widocznego powtarzania: kafelkowanie heksagonalne (Mikkelsen 2022) z losowym przesunięciem, obrotem (materiały bez kierunku) albo odbiciem (słoje, splot), plamy jasności 1–3 m, słabnięcie faktury i reliefu z odległością (6–30 m) | `render/textures.ts` (`hexTile`), `render/chunks.ts` | | grunt, ściany | ✅ (wygląd do oceny) |
| Mapy wysokości: na styku komórek kafla wygrywa wyższe miejsce (kamień nad ziemią), zagłębienia ciemniejsze (`cavity`) | `render/textures.ts` (`hexWeights`), `render/chunks.ts` | | grunt, beton, otwory | ✅ (wygląd do oceny) |
| Wygląd uszkodzeń z pola (`DensityField.damage`, pęknięcia po wybuchu): sieć rys Voronoi (płyty ~9 cm i drobne ~3 cm; gęstość i szerokość rosną z uszkodzeniem), jaśniejszy pył ze skruszonego materiału, okopcenie przy uszkodzeniu > 0,55, matowe rysy; zastąpiło przyciemnianie koloru wierzchołka o 45% | `world/surfaceNets.ts` (`MeshData.crack` = uszkodzenie dla wszystkich materiałów), `render/chunks.ts` (`voronoiEdge`) | `meshjob` | po wybuchu | ✅ (wygląd do oceny) |

## 14. Lochy z zombie (gałąź `dev-2`, 2026-12-24; opis: docs/DUNGEON.md)
| Funkcja | Kod | Testy | W grze / narzędzie | Status |
|---|---|---|---|---|
| Materiał tkanka (żelatyna 10%, Poncelet) | `data/materials.json` (`tissue`) | `tissue` | trafienie zombie | ✅ |
| Koziołkowanie pocisku karabinowego w tkance i rozpad na kanelurze (średni przekrój walca, stan niesiony między warstwami) | `core/impact.ts` (`tumblingPenetration`, `tumblingArea`), `Ammo.yawDepthM`/`lengthM`/`fragmentMs`/`fragmentKeep`, `Material.tumbles` | `tissue` | trafienie zombie z 5.56 / 7.62 | ✅ (głębokości obrotu [P]) |
| Scena lochów 24 × 14 m: krypta ze sklepieniami i filarami, korytarz, 4 cele z kratami, magazyn z belkami i studnią, schody | `world/dungeon.ts`, baza `dungeon` w `world/maps.ts` | `zombie` (oprawy, punkty pojawienia) | devtools / menu: scena „Lochy (zombie)” | ✅ |
| Siatka przejezdności z pola gęstości (prześwit, stopnie, erozja), pole przepływu Dijkstry, aktualizacja po zniszczeniach | `world/navgrid.ts` | `zombie` (krata, ściana, wybita dziura) | lochy | ✅ |
| Zombie: strefy ciała z energii oddanej tkance, pełzanie, utrata ręki, zachwianie, fala w powietrzu (FM 8-9), fale ataku | `core/zombie.ts`, `data/zombies.json` | `zombie` | lochy | ✅ |
| Postaci zombie: model w kodzie (8 wariantów), animacja z charakterem, raycast OBB (`SurfaceHit.actor`), krew i ślady | `render/zombiemodel.ts`, `render/zombies.ts` | `ragdoll` (model) | lochy | ✅ |
| Ragdoll (Verlet, więzy, tarcie, zasypianie) z kolizją z polem gęstości | `core/ragdoll.ts`, `world/navgrid.ts` (`fieldCollide`) | `ragdoll` | śmierć / powalenie zombie | ✅ |
| Odcinanie kończyn i rozerwanie głowy | `render/zombies.ts` (`sever`, `burstHead`) | – (w grze) | lochy | ✅ |
| Głos zombie (synteza formantowa), trafienie w ciało, kroki, upadek, oderwanie | `audio/engine.ts` (`zombieVoice`, `flesh`, `zombieStep`, `bodyFall`, `sever`, `playerHurt`) | – (w grze) | lochy | ✅ |
| Świat w niższej rozdzielczości powiększany FSR 1 (EASU + RCAS), skala z suwaka „Rozdzielczość renderu” (35–100%) | `render/upscale.ts`, `main.ts` (render) | – (w grze) | wszystkie sceny | ✅ (bez MSAA w buforze świata) |
| Styk ciało–ciało: kubełki próbek w układzie ciała (pomija próbki daleko od drugiego ciała, wynik identyczny) | `render/fragments.ts` (`pairBuckets`, `gatherBodies`) | wszystkie testy ciał | wszystkie sceny | ✅ |
| Ukrywanie leżących pocisków i odłamków mniejszych niż ok. 1,5 px | `render/projectile.ts` (`cullTiny`), `main.ts` (render) | – (w grze) | wszystkie sceny | ✅ |
| Chunki w jednym `BatchedMesh` (jedno wywołanie rysowania na nieprzezroczysty teren; szyby osobno; przebudowa w miejscu z zapasem 25%, wolne miejsca używane ponownie, bufor rośnie ×1,5) | `render/chunks.ts` (`putSolid`, `parts`, `bufferStats`) | `chunks` | wszystkie sceny (`__game.chunks.bufferStats`) | ✅ |
| Ukrywanie chunków zasłoniętych ścianami | `world/occlusion.ts`, `render/occlusioncull.ts` | `occlusion` | lochy (`__game.dungeon.culler`) | ✅ (tylko lochy) |
| Światło lochów: pochodnie, lampy, pula 6 świateł punktowych, mgła, pył, latarka T z cieniem; zgaszenie po zniszczeniu mocowania | `render/ambience.ts` | `zombie` (mocowania) | lochy | ✅ |
| Tryb gracza w lochach: chodzenie z grawitacją i kolizją z polem, HP z regeneracją, śmierć, Enter = od nowa | `render/dungeonmode.ts` | `zombie` | lochy | ✅ |

