# Poziomy testowe (levels)

Poziom = jeden test fizyczny w osobnej scenie. Wszystkie dzielą szkielet: panel UI, formularz parametrów, start/restart, wykres „teoria vs pomiar”, tekst „co testujemy”. Spis stanu: docs/FEATURES.md sekcja 9; kolejka zadań: TASKS.md (otwarte: „Poziomy testowe: rozjazdy” i „Metodyka poziomów” w audycie; zrobione: archiwum „Kolejka poziomów testowych”); sposób pracy: skill `level-task`.

## Decyzje domyślne (zmień tu, jeśli chcesz inaczej)
- **Rury cienkościenne:** komórka pola 2,5 cm, analiza 5 cm, więc ścianka 2 mm jest nieprzedstawialna. Profil „rura” = pierścień z komórek, gdy ścianka ≥ 1 komórka; cieńsze ścianki: przekrój zastępczy o tej samej masie na metr i tym samym momencie bezwładności (pełny walec o zmniejszonej gęstości i dobranej wytrzymałości). Poziom pokazuje ostrzeżenie „przekrój zastępczy” oraz wzór. To jedyne uproszczenie; wspólny model przekrojów (`core/section.ts`) zostaje bez wyjątków.
- **Przykręcony / wbity / przyspawany:** mapowane na parę materiałów i `data/connections.json` (nośność styku na pole). Liczba łączników na metr przelicza się na MPa w `core/connection.ts` (czysta funkcja z testem), nie ma osobnych śrub w polu.
- **Commity:** na gałęzi `levels`, bez pushowania, jeden commit na poziom.
- **Wykres teoretyczny:** zawsze liczony niezależnie od symulacji (czysta funkcja w `src/core/levels/*.ts`, wzór z literatury w komentarzu i tu). Rozjazd poza tolerancją to błąd modelu, nie wykresu.

## Architektura
- `src/core/levels/types.ts`: `LevelDef { id, title, info: {what, formula, expected(params)}, params: ParamSpec[], scenes: SceneDef[], theory(params, sceneId): Curve[], tolerance }`. Czyste, bez DOM.
- `src/core/levels/<id>.ts`: wzory teoretyczne poziomu (funkcje czyste, testowane).
- `src/world/levels/<id>.ts`: `build(params, sceneId)` buduje pole, zwraca instrumenty (co mierzyć: ciała, przekroje, punkty) i obciążenie (rampa, upuszczenie, strzał).
- `src/world/levels/elements.ts`: wspólne klocki: profil (pełny, rura, I, deska, płyta), materiał, długość, mocowanie, ściana/podpora.
- `src/world/maps.ts`: nowa baza `levels` (płaszczyzna ze ścianą/podporami, bez stoisk).
- `src/render/levelpanel.ts`: panel (lista poziomów, scen, formularz z `ParamSpec`, przyciski Start/Restart, tekst „co testujemy”); `src/render/levelchart.ts`: canvas wykresu (krzywa teoretyczna cienka, pomiar gruby, znacznik progu zniszczenia).
- Skróty: **Enter** start, **Backspace** restart (w poziomie; **R** to wszędzie przeładowanie broni), **L** otwiera panel poziomów. Devtools F3 dostaje przycisk „POZIOMY”.
- Pomiary tylko z wielkości, które liczy gra (`Neck.load`, `scanSections`, pozycje ciał); żadnych osobnych obliczeń pod poziom.
- `window.__e2e` dostaje scenariusz na poziom (`level-<id>`), porównanie z teorią w tolerancji.

## Wymagania wspólne (definicja ukończenia poziomu)
1. Test vitest: teoria (wartość z literatury lub obliczenie ręczne) i pomiar z symulacji w tolerancji.
2. Scena(y) i formularz działają; start/restart dają powtarzalny wynik (seed).
3. Tekst „co testujemy”: co, wzór/źródło, oczekiwany wynik dla bieżących parametrów (przeliczany po zmianie).
4. Wykres teoretyczny + pomiar na żywo.
5. Wiersz w docs/FEATURES.md, wpis w docs/TEST-RESULTS.md, opis w tym pliku, `npm run typecheck && npm test && npx vite build`.
6. Bez progów i wyjątków w kodzie fizyki; braki modelu zapisz w TASKS.md.

## Wnioski z implementacji (2026-12-22)
- **Okno nasiania i strefa zniszczenia:** do AF2 (2026-12-22) analiza traktowała materiał do 30 cm od okna nasiania jako osłabiony; teraz osłabia tylko pole uszkodzeń (pociski zapisują strefę spękań wokół tunelu), więc okno może leżeć w dowolnym miejscu. Minimalne wymiary formularzy (słup ≥ 0,4 m, pręt ≥ 0,5 m) i filtry przekrojów w L2 zostały z tamtego okresu.
- **Rozdzielczość:** przekroje liczą się w blokach 5 cm; styk węższy niż 10 cm ma zawyżone pole, a okrągły przekrój zaniżone naprężenie (Z = A·h/6). Poziomy oznaczają takie porównania jako „znany brak” (⚠), test ich nie wymaga.
- **Rury:** (2026-12-23: moduł przekroju z rozkładu materiału, rura w L1 zgodna z teorią ±14%, bez znacznika luki; pręt okrągły 10 cm nadal −31%) pierścień z komórek (ścianka ≥ 25 mm), cieńsze ścianki są zaokrąglane w górę z ostrzeżeniem; przekroju zastępczego o tej samej sztywności nie zrobiono (wspólny model bez wyjątków).
- **Mocowanie przykręcone:** styk na styk nie jest oceniany jako łącznik (przekrój analizy leży w pierwszej warstwie elementu): znany brak, TASKS.md.
- **Rozpiętość w świetle:** reakcja podpory działa na jej krawędzi (nie w osi), więc teoria L3 używa rozpiętości między wewnętrznymi krawędziami podpór; przy tym wzorze pomiar zgadza się z teorią do < 1%.
- **Teoria nominalna i macierz materiałów (AF19, 2026-12-22):** L1–L4 rysują dwie krzywe teorii: na przekroju zaokrąglonym do komórek pola (ciągła) i na wymiarze z formularza (przerywana). Rozjazd nominalna–siatkowa to błąd reprezentacji, siatkowa–pomiar to błąd analizy. Testy `levels-l1…l4` i L11 sprawdzają każdy materiał formularza w 2–3 wymiarach (`tests/levelsweep.ts`); rozjazdy przypisane do otwartych zadań (AF1, AF2, AF4, AF17 i rozjazdy L1 w TASKS.md) są na liście znanych i test wymaga ich usunięcia, gdy poprawka modelu je zamknie. L1 liczy też przekrój ściany pod elementem (σ = M/Z − N/A; dla stali 10×10 cm w betonie 25 cm rządzi ściana), a L2 masę niszczącą z klockiem (styk klocek–pręt). L11: nachylenie 1 ± 0,2.
- **Przemiatanie:** wykresy mierzą punkty dla 7 mas (każdy to osobna scena i analiza), masa niszcząca z interpolacji; limit 8 t.
- **Wynik fizyczny w grze:** kawałki po upadku wtapiają się w teren i nie da się go odczytać z pola (po zadaniu D1 z TASKS.md zostaną ciałami, więc wynik będzie czytelny); e2e poziomów porównuje analizę w grze z bezgłową, a L1 dodatkowo sprawdza wynik (trzyma / pęka).

## Specyfikacje poziomów
Wzory: E modułu Younga i I momentu bezwładności z `data/materials.json`; g = 9,81 m/s².

### L1 Grawitacja na wspornik
Sceny: wbity w ścianę, przykręcony, przyspawany (stal–stal), na zawiasie, na wysokości X. Parametry: profil, materiał, długość, wysokość X, materiał ściany, głębokość osadzenia, słoje, masa na końcu. Teoria: δ = (q·L⁴/8 + P·L³/3)/(E·I), σ = M/Z przy utwierdzeniu, ocena przekroju wg wytrzymałości. Wykres: ugięcie końca w czasie (sprężyste, tłumienie), σ vs wytrzymałość.

### L2 Rozciąganie
Osadzenie (AF6, 2026-12-22): parametr `embedCm` (0–25 cm) wpuszcza pręt w nadproże; nośność styku = czoło + f_bd·obwód·L_e/A (`bondMPa` z `connections.json`, EC2 8.4.2). Scena „Pręt stalowy osadzony w nadprożu na 20 cm”: 10×10 cm zgodne z teorią; szersze pręty: AF6b.
Sceny: pręt pod nadprożem, zawieszenie na linie/łańcuchu, kotwa w ścianie. Parametry: przekrój, materiał, masa ciężarka (rampa), styk. Teoria: σ = F/A, ΔL = F·L/(E·A), zerwanie przy F = R·A (lub nośność styku z `connections.json`). Wykres: F vs ΔL do zerwania.

### L3 Zginanie na dwóch podporach
Sceny: siła środkowa, próba czteropunktowa, obciążenie rozłożone. Parametry: rozpiętość, przekrój, materiał, kierunek słojów, masa. Teoria: δ = P·L³/(48·E·I), M = P·L/4, q: δ = 5·q·L⁴/(384·E·I). Wykres: δ vs P, M(x).

### L4 Ściskanie i wyboczenie
Sceny: słup centryczny, słup z mimośrodem. Parametry: przekrój, wysokość, materiał, mimośród, masa. Teoria: Euler σ_cr = π²·E/λ², Johnson poniżej λ granicznego; z mimośrodem sieczna. Wykres: σ_cr vs λ z zaznaczonym punktem próby.

### L5 Plastyczność stali
Sceny: sprężyście / zgięcie trwałe / zerwanie. Parametry: granica plastyczności, przekrój, masa narastająca. Teoria: M_y = f_y·Z, M_p = f_y·Z_p (współczynnik kształtu 1,5 dla prostokąta), zerwanie wg `ductileRupture`. Wykres: M–κ i kąt trwały vs obciążenie.

### L6 Upuszczanie i udar
Sceny: spadek na grunt, na płot, na belkę. Parametry: wysokość, masa, materiał i kształt obu ciał. Teoria: v = √(2gh), E = m·g·h, V = v·√(k·m_eff) (`core/collision.ts`), nośność gruntu. Wykres: F(t), energia pochłonięta vs zdeformowana.

### L7 Połączenia
Sceny: wyrywanie kotwy, ścinanie przykręconej płyty, dach na murłacie. Parametry: para materiałów, liczba łączników/m, kierunek siły. Teoria: F_max = τ·A_styku z `connections.json`, ześlizg do `slipM`. Wykres: F vs przemieszczenie, zerwanie.

### L8 Balistyka: penetracja
Sceny: tarcza grubości t, strzał pod kątem. Parametry: broń, amunicja, materiał, grubość, kąt, odległość. Teoria: wartości z `npm run lab` i literatury (docs/BALLISTICS.md „Kalibracja do danych z literatury”). Wykres: v rezydualna vs t, próg przebicia.
Literatura (AF18, 2026-12-22): drugi wykres „głębokość kontra odległość” z punktami FM 3-06.11 tab. 7-3 (7.62 ball w sośnie, piasku, betonie z 25/100/200 m; prędkość przy tarczy z oporu gry) i sprawdzenia przebicia: 2″ betonu zatrzymuje 5.56, drzwi z miękkiej stali 3/8″ (płyta `fillSheet`) przebija 1 pocisk 5.56/7.62. Dane w `core/levels/literature.ts`. Beton zgodny ±30%; sosna, piasek, stal i 2″ betonu to znane rozjazdy (`LITERATURE_GAPS`: AF7, AF8, AF4), test pilnuje, że nie znikną po cichu. Sceny „FM 3-06.11: 7.62 w piasku” i „drzwi stalowe 3/8″”.

### L9 Trajektoria i rozrzut
Sceny: strzelnica 0–300 m, tarcze co 50 m. Parametry: amunicja, MOA, wysokość lufy. Teoria: tablice balistyczne dla G1/G7 (całkowanie niezależne od gry). Wykres: spadek toru vs dystans, rozkład trafień.
Literatura (AF18, 2026-12-22): dla 7.62 FMJ wykres zachowanej prędkości v/v0 na 100–500 jd z dwóch tablic M80 147 gr (MilitarySpot G1 0,389 i PMC X-TAC 0,398) obok lotu w grze; gra mieści się w ±5% (0,927/0,852/0,784/0,666 wobec 0,923/0,849/0,778/0,650). 5.56: brak wiarygodnej tablicy (AF9).

### L10 Szkło i szyby pancerne
Sceny: szyba w ramie, seria trafień. Parametry: typ szkła, grubość, amunicja. Teoria: klasy EN 1063 / UL 752 (docs/BALLISTICS.md). Wykres: liczba trafień do przebicia vs klasa.

### L11 Wybuch
Sceny: ładunek przy ścianie, w pomieszczeniu, za osłoną. Parametry: masa TNT-równoważna, odległość, materiał i grubość ściany. Teoria: skalowanie Hopkinsona–Cranza Z = R/W^(1/3), nadciśnienie Kingery–Bulmash (dane z `core/blast.ts`), objętość krateru vs energia. Wykres: p vs R.

### L12 Fala w powietrzu na panele
Sceny: okno, ściana, dach. Parametry: odległość, ładunek, typ panelu, otwory, styk. Teoria: płyta swobodnie podparta z DLF, granica P–I. Wykres: diagram P–I z granicą zniszczenia.

### L13 Ogień
Sceny: słup stalowy, słup drewniany, ściana. Parametry: krzywa gazów (ISO 834), materiał, obciążenie. Teoria: `iso834C`, nagrzewanie stali (Eurocode 3, `lumpedHeatingStepK`), zwęglanie 0,65 mm/min, `fireStrengthFactor`. Wykres: T(t) stali vs ISO 834, współczynnik wytrzymałości vs T.

### L14 Wahadło i łańcuch
Sceny: tarcza na łańcuchu, zerwanie ogniwa. Parametry: masa, długość, drut, amunicja. Teoria: T = 2π√((r²/4+d²)/(g·d)) (test istnieje). Wykres: kąt vs czas.

### L15 Cele i manekiny
Sceny: manekin, strefy ciała. Parametry: amunicja, odległość, strefa. Teoria: tabela stref z `core/targets.ts`. Wykres: tabela skutku trafienia (bez krzywej). Progi powalenia (głowa 120 J, tułów 450 J, noga 700 J) to mechanika gry, nie fizyka: literatura ranoznawcza nie wiąże skutku z energią oddaną, tylko z trafioną strukturą (AF20); poziom sprawdza energię oddaną i spadek prędkości, a próg traktuje jako umowę.

### L16 Łączność i odrywanie
Sceny: ściana/słup na wąskim pasku. Parametry: szerokość paska, materiał, masa nad. Teoria: ściana EU na pasku (test istnieje), ratio = σ/R. Wykres: ratio vs szerokość paska.

### L17 Śrut
Sceny: tarcza w 5/15/30 m. Parametry: śrut, odległość. Teoria: wzór 1 cal na jard (`core/pellets.ts`). Wykres: średnica rozrzutu vs odległość.

### L5 (przebudowa 2026-12-22)
Scena nie testowała plastyczności: pokazywała „pęka”, bo przegub zrywał się od sprężystego naprężenia ściskającego (patrz docs/MATERIALS.md „Przegub plastyczny”). Teraz: masa wisi pod belką (sprężyście / przegub plastyczny) albo leży na niej (załamanie); wykres „kąt zgięcia względem masy” (teoria energetyczna `core/levels/plastic.ts` wobec symulacji `FragmentSystem`); kontrola zgięcia w teście i w grze (ciało `hinged` po starcie).

- **Przekroje cieńsze niż komórka (AF4, 2026-12-22):** L1 przyjmuje prostokąt od 1 mm (pręt `fillRod` albo pas blachy `fillSheet`; `profileCells.thin`), L3 wysokość od 1 mm przy szerokości ≥ 5 cm. L1 osadzony: stal i drewno 5×5 mm … 2×2 cm, 10×1 i 1×10 cm zgodne z teorią. L3 z prętem pod klockiem się nie zgadza (klocek opiera się na jednej linii węzłów; TASKS AF4). L2 i L4 nadal od 10 cm.
