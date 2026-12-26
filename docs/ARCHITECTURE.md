# Architektura

Przeglądarkowy FPS: jedna fizyka materiałów (masa, geometria, wytrzymałość, słoje, zginanie, pękanie) obsługuje pociski, wybuchy, nośność i ciała. Wszystko, co w polu gęstości, sprawdza ten sam kod; FPS jest dodatkiem. Zasady: CLAUDE.md. Szczegóły fizyki: docs/BALLISTICS.md, docs/MATERIALS.md. Plan sprawdzania w grze: docs/TEST-PLAN.md.

## Warstwy
| warstwa | katalog | zasada |
|---|---|---|
| dane | `data/*.json` | balans (bronie, amunicja, materiały, głowice, połączenia), SI |
| rdzeń | `src/core` | czysty (bez DOM/Three/`Math.random`/`Date.now`): lot pocisku, penetracja (Poncelet), `section.ts` (naprężenia, wyboczenie, przegub plastyczny), `blast.ts`, `collision.ts`, `connection.ts`, `weapon.ts`, `targets.ts`, `extremes.ts`, `fire.ts` (ISO 834, przewodzenie, spadek wytrzymałości z temperatury, zwęglanie), `pellets.ts` (śrut) |
| świat | `src/world` | pole gęstości (komórka 2,5 cm): `field.ts`, `raycast.ts`, `damage.ts`, `detach.ts` (łączność, odrywanie), `structure.ts` (`scanSections`, `evalSpan`), `blast.ts`, `airblast.ts`, `airload.ts`, `scene.ts` (układ sceny i grup stoisk), `presets.ts`, `loadstands.ts`, `mapedit.ts`, `fire.ts` (`FireField`: temperatura węzłów, krok niejawny GS+SOR, plastry generatorem), `meshjob.ts` (wycinek pola → siatka bez DOM, dla workera) (edytor, bez DOM) |
| render i ciała | `src/render` | `chunks.ts` (Surface Nets; `enableWorkers` = siatkowanie w `meshworker.ts`), `fragments.ts` (ciała sztywne, zawiasy, solver kontaktów), `beams.ts`, `debris.ts`, `dust.ts`, `debug.ts` (devtools), `crashlog.ts`, `editor.ts` |
| gra | `src/main.ts` | pętla `frame` ze `guard`, kolejki następstw (`work`, `overloadQueue`, `blasts`), devtools |
| narzędzia | `tools/*.ts` | skrypty `tsx` do pomiarów (nie część gry) |
| testy | `tests/*.test.ts` | Vitest; każdy model fizyki ma test z wynikiem znanym z obliczeń lub literatury |

## Przepływ trafienia
strzał (`weapon`) → `simulateShot` (lot, Poncelet, rykoszet) → `applyImpact` (krater, tunel, odprysk, pole uszkodzeń) → przebudowa chunków (budżet 4 ms/klatkę) → `detachOverloaded` (`scanSections` + `sectionCheck`) → kawałek: ciało swobodne / na zawiasie (`FragmentSystem.addHinged`) / zerwane → solver kontaktów, udar (`resolveImpact`), pył.

## Przepływ wybuchu
głowica (`warheads.json`) → `BlastJob` (promienie z kosztem wg wytrzymałości, krater gładzony maską) → następstwa po jednym etapie na klatkę (odrywanie, kruszenie, fala w powietrzu, `airload` panele, ciśnienie wewnątrz, pył) → audyt wiszących brył.

## Układ sceny
Stara linia ścian i stoiska (x 0,6–44,8 m, z ≤ 5,3 m): ściany, słupy, wahadło, belki, deski, udar, wybuchy, gruz, szkło, stos, cele. Za nią trzy grupy stoisk (`STAND_GROUPS`, 3 kolumny × 2 rzędy, z = 7,5 i 11,3 m): OSŁONY I OTWORY, KONSTRUKCJE, NOŚNOŚĆ I MECHANIKA. Położenie tylko przez `standOrigin(i)` / `standIndex(id)`. Pole 1800×144×526 komórek (136 M, ok. 7 B/komórkę: gęstość float32, materiał, słoje, uszkodzenia).

## Diagnostyka
`logs/crash-*.json` (`error`, `slow`, `frame`, `late`, `hang`, `extreme`), migawka i okruszki (`note`), `extreme(...)` dla wartości spoza zakresu. Devtools F3: nakładki przekrojów, inspektor, pauza/krok, przyciski stoisk.

## Siatkowanie w workerach
`ChunkManager.rebuildDirty` w trybie workerów: `snapshotChunk` kopiuje wycinek pola (chunk + margines 2) → `meshworker.ts` woła `meshChunk` z `origin`/`worldShift` → siatka wraca jako tablice przenoszone → `applyMesh` podmienia stary chunk. Chunk zabrudzony ponownie w trakcie pracy czeka na podmianę i idzie jeszcze raz. Bez `Worker` (Node, testy) przebudowa jest synchroniczna. Diagnostyka: `window.__e2e.meshStats()`.

## Testy e2e w grze
`src/e2e/scenarios.ts` (czysty zestaw scenariuszy na interfejsie `E2EApi`), `window.__e2e.run(filtr?)` w `main.ts`, wyniki w `window.__e2eResults`, przycisk devtools „E2E”. Scenariusze porównują grę z literaturą (penetracja, szyba pancerna EN 1063, cele, fala, ogień, śrut). Uruchomienie: skill `game-test`.

## Ogień
`FireField` (`let fire` w `main.ts`, odtwarzany w `resetScene`), etap `guard("ogień")`, skala czasu 60×, krok gry 2 s, podkroki ≤ 30 s, audyt przeciążeń co 6 s. Zwęglone węzły zmieniają materiał na `char` (izolator). Wytrzymałość: `fireStrengthFactor` w `scanSections`.

## Zapis pola (2026-12-26)
- `DensityField.dens` to `Uint16Array`, 1,0 = `D_ONE` = 32768 (potęga dwójki: 0, ISO i 1 dokładne). Progi porównuj z `ISO_D`, wartości 0–1 czytaj przez `dAt(n)` / `get`, zapisuj przez `setD(n, v)`. Krok zapisu to najwyżej 1,5 µm grubości blachy.
- Dlaczego nie inaczej (Chrome 159, tablica 109 M węzłów): `Float16Array` czyta się 3–9× wolniej niż `Float32Array`, `Uint16Array` tak samo szybko; 8 bitów daje błąd grubości blachy do ok. 0,2 mm.
- Migawka (`snapshotField` → `snapshotBuffers` → `fieldFromSnapshot`): słoje i uszkodzenia idą stronami (`ByteStore.pack`), a odbiorca przejmuje tablice bez kopii, więc migawki użyj tylko raz.
- Zrzuty w `logs/` nadal trzymają ułamki 32-bitowe, więc stare odtwarzają się bez zmian.
- Pomiar: `npx tsx tools/fieldmem.ts [baza]`.

## Duża mapa: teren i pola budynków (2026-12-26)
Baza `valley` nie trzyma świata w `field`: teren to siatka wysokości, a budynki to osobne pola 5 cm liczone w wątkach (docs/VALLEY.md). Kod korzystający z `field` widzi tam puste pole; trafienia i chodzenie idą przez `ValleyMode.raycast` i `walkWorld`.
