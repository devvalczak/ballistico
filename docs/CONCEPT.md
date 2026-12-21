# Koncept

## Wizja
FPS, w którym każdy strzał ma fizyczne konsekwencje. Gracz wybiera broń i amunicję taktycznie:
AP przebija cienkie ściany i blachę, HP rozpłaszcza się i zatrzymuje w miękkim, FMJ jest uniwersalny.
Otoczenie można rozstrzelać, przebić na wylot albo wykorzystać jako osłonę, która z czasem przestaje chronić.

## Zakres MVP
- 1 gracz, 1 mapa (strzelnica + budynek z różnych materiałów), bez multiplayera i AI
- 4 bronie, 7 rodzajów amunicji (data/*.json), 6 materiałów
- Pocisk jako symulowany obiekt: grawitacja, opór, penetracja, rykoszet
- Destrukcja na polu gęstości z gładkim meshowaniem (bez wyglądu kostkowego): tunele, kratery, odpryski, odrywanie fragmentów i gruz
- Tryb "range lab" do strojenia i debugowania

Poza zakresem MVP: przeciwnicy, multiplayer, zaawansowane obrażenia postaci, sieciowanie, edytor map.

## Stack
- TypeScript + Vite
- Three.js (render), Rapier WASM (gruz i ciała dynamiczne)
- Vitest (testy rdzenia)
- Rdzeń `src/core` bez zależności od przeglądarki i renderu (testowalny w Node, możliwy do uruchomienia w workerze)

## Architektura
- `src/core` – balistyka, materiały, rozstrzyganie zderzeń (czyste funkcje + deterministyczny RNG)
- `src/world` (M3) – pole gęstości (siatka 2,5 cm), raycast z grubością, destrukcja, łączność, meshowanie Surface Nets w workerze
- `src/render` (M0+) – Three.js, meshowanie chunków, efekty
- `src/game` (M0+) – pętla gry, gracz, broń, HUD
- `data/` – broń, amunicja, materiały w JSON (jedno źródło prawdy dla balansu)

Granica: `core` definiuje interfejs `World.raycast` zwracający `SurfaceHit` z grubością materiału
wzdłuż toru. Świat oparty na polu gęstości implementuje ten interfejs; testy używają prostej płyty.

## Ryzyka
- Wydajność meshowania pola gęstości przy intensywnej destrukcji: chunki + worker, pełne/puste chunki bez meshowania
- Szwy między chunkami i zaokrąglone rogi (Surface Nets); w razie potrzeby Dual Contouring
- Spójność Rapier z własną balistyką: pociski poza Rapier, Rapier tylko dla gruzu
- Realizm vs grywalność: parametry w JSON, tryb lab do szybkiego strojenia
