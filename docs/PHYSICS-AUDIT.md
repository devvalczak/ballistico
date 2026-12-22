# Audyt fizyki: model kontra rzeczywistość (2026-12-22)

Zakres: balistyka (lot, penetracja, blachy), nośność (rozciąganie, zginanie, ściskanie, wyboczenie, plastyczność), dane materiałów, wybuch i fala, ogień, udar. Porównanie wyników z gry (te same funkcje co w grze: `scanSections`, `simulateShot`, `blastField`, poziomy L1–L17) z wartościami teoretycznymi dla **nominalnych** wymiarów oraz z danymi z literatury, w przekroju od 1 mm do kilkunastu cm.

Metoda: `npm test` (439/439 zielone), `npm run lab`, skrypty pomiarowe w katalogu tymczasowym (przemiatanie przekroju L1–L4 od 1 mm do 15 cm, wspornik z blachy 1–20 mm, przebicie blach stalowych 1–20 mm, kratery L11), przeczytane: CLAUDE.md, docs/BALLISTICS.md, MATERIALS.md, LEVELS.md, FIX-PLAN.md, CONCEPT.md, TASKS.md, dane `data/*.json`, rdzeń `src/core/*`, `src/core/levels/*`, `src/world/levels/*`, fragmenty `world/structure.ts`.

Źródła danych z rzeczywistości są w ostatnim rozdziale. Wartości oznaczone „(pamięć)” pochodzą z podręczników, których nie zweryfikowałem w tej sesji. Trzeba je sprawdzić przed zmianą danych.

---

## 0. Podsumowanie (co najważniejsze)

| # | Problem | Skala rozjazdu | Waga |
|---|---|---|---|
| 1 | Przekroje mniejsze niż 5 cm (pręty, deski, kantówki 1–4 cm) są w analizie nośności zaokrąglane do bloku 5×5 cm | pręt stalowy 1×1 cm: masa niszcząca wspornika **144× za duża**, 2×2 cm 17×, 2,5×2,5 cm 8× | krytyczna dla „mikro” |
| 2 | Wyboczenie: element niewyrównany do siatki bloków 5 cm ma promień bezwładności liczony z połowy grubości, a długość wyboczeniowa bywa raz 0,1 m, raz 0,9 m | słup stalowy 5×5 cm, 1 m: σ_kr 36 MPa zamiast 212 MPa (**6× za słaby**), drewno 3,5×, PVC 10×10 cm 2,9× | wysoka (błąd kodu) |
| 3 | „Strefa zniszczenia” (30 cm od okna analizy) obniża wytrzymałość o 0,8·kruchość także bez żadnego uszkodzenia | beton w belce L3: **2,25× za słaby** (test L3 sprawdza tylko drewno, więc tego nie łapie) | wysoka |
| 4 | Penetracja szybkich pocisków w piasku, gruncie i drewnie: model Ponceleta rośnie monotonicznie z v², a w rzeczywistości pocisk karabinowy przy dużej prędkości deformuje się, koziołkuje lub rozpada | 7.62 w suchym piasku: model 51 cm, FM 3-06.11 **13 cm (25 m), 18 cm (200 m)**; sosna 49 cm wobec 33 cm (25 m) | wysoka (balistyka) |
| 5 | Cienkie blachy stalowe: opór liniowy w grubości przy oporze dobranym pod 9 mm, więc cienkie blachy są za mocne, a 3/8″ za mocna dla karabinu | 9 mm staje na 2 mm stali, slug i 00 buck na 1–2 mm, 5.56/7.62 FMJ stają na 9,5 mm (FM: 3/8″ przebija 1 pocisk) | średnia |
| 6 | Wspornik z blachy 10 mm: naprężenie zginające w polu jest o połowę mniejsze niż σ = M/(w·t²/6) | 0,08 wobec 0,16 (2×) | średnia (do potwierdzenia) |
| 7 | Poziomy L8 (penetracja) i L9 (tor) porównują grę z tym samym wzorem, który jest w grze, a L1–L4 z teorią policzoną na przekroju już zaokrąglonym do siatki | nie wykrywają błędów 1, 4, 5 | wysoka (metodyka) |
| 8 | Dane materiałów: g-k na zginanie 10–30× za słaba, mur cegła–cegła 3–5× za mocny w spoinach wspornych, energia wybuchu PG-7 ok. 3× za mała | j.w. | średnia |
| 9 | Krater wybuchu: skalowanie V ∝ W w gruncie ma nachylenie 0,65, w betonie 1,5 (teoria 1); brak kalibracji absolutnej | 16× ładunek: grunt ×6, beton ×62 | średnia (znane, L11) |

Poprawnie (zgodne z literaturą lub z normą w granicach kilku %): wzory belki, wspornika, Eulera/Johnsona, M_p = 1,5·M_y, interakcja M/M_p + (N/N_y)², pulsacja wspornika (Rayleigh), Kinney–Graham (nadciśnienie i czas fazy dodatniej), DLF układu o 1 stopniu swobody, ISO 834, współczynniki konwekcji i emisyjności, tabele k_y,θ stali (EN 1993-1-2) i betonu (EN 1992-1-2), zwęglanie β₀ = 0,65 mm/min, nośność gruntu Prandtla (5,14·c), opór lotu (Cd 0,29–0,35 zgodny z G7/G1 w zakresie naddźwiękowym), wzór śrutu 1″/jard, masa kulki 00 buck, przebicie betonu przez 5.56/7.62 (5,5 / 6,1 cm wobec „2 cale” w FM), pień/ściana z bali 40 cm (przebija 5.56 i 7.62 jak w FM).

---

## 1. Przemiatanie przekroju 1 mm – 15 cm (poziomy L1–L4, wspólna analiza `scanSections`)

„Nominalnie” = wzór podręcznikowy dla prawdziwego przekroju a×a. „Pole” = wynik analizy nośności w grze. Wszystkie wymiary poniżej 5 cm wychodzą w polu identyczne, bo `profileCells`/`evenCells` zaokrąglają do min. 2 komórek (5 cm).

### 1.1 L1: wspornik 1,2 m, masa niszcząca na końcu [kg]

| a [cm] | stal: nominalnie | stal: pole | drewno: nominalnie | drewno: pole | beton: nominalnie | beton: pole |
|---|---|---|---|---|---|---|
| 0,1 | 0,000 | 517 | 0,000 | 54 | 0 | 2,2 |
| 0,5 | 0,38 | 517 | 0,06 | 54 | 0 | 2,2 |
| 1 | 3,6 | 517 (**144×**) | 0,54 | 54 (100×) | 0 | 2,2 |
| 2 | 31 | 517 (17×) | 4,5 | 54 (12×) | 0 | 2,2 |
| 2,5 | 61 | 517 (8×) | 8,8 | 54 (6×) | 0 | 2,2 |
| 5 | 504 | 517 (1,03) | 72 | 54 (0,75) | 2,0 | 2,2 |
| 7,5 | 1717 | 517 (**0,30**) | 242 | 54 (0,22) | 11,5 | 2,2 (0,19) |
| 10 | 4089 | 4752 (1,16) | 576 | 537 (0,93) | 33 | 42 (1,28) |
| 15 | 13861 | > 8000 | 1948 | 2214 (1,14) | 130 | 196 (1,51) |

Wnioski:
- Od 5 cm wzwyż analiza trzyma teorię w ±15–50% (rozdzielczość bloku 5 cm). Poniżej 5 cm **nie ma żadnej zależności od wymiaru**: pręt 1 mm i 4 cm mają w grze tę samą nośność.
- **Błąd zaokrąglenia 7,5 cm:** `evenCells(0.075)` liczy 0,075/0,025 = 2,9999999999999996, więc wynik to 2 komórki (5 cm), nie 4 (10 cm). Każdy wymiar „pół bloku” (7,5; 12,5 cm…) jest zaokrąglany w dół przez błąd zmiennoprzecinkowy. Poprawka: `Math.round(m / C + 1e-9)`.
- Beton 15 cm: 1,51× (wytrzymałość w polu wyższa niż we wzorze), drewno 0,75 przy 5 cm: przy 1–2 blokach na przekrój rozrzut ±50% jest normą.

### 1.2 L3: belka 1,4 m, siła w środku

| a [cm] | stal ratio teoria/pole | drewno | beton |
|---|---|---|---|
| ≤ 7,5 (w polu 5×5) | 0,055 / 0,059 | 0,335 / 0,446 (1,33×) | 4,08 / **9,23 (2,26×)** |
| 10 | 0,010 / 0,011 | 0,044 / 0,058 (1,32×) | 0,60 / **1,35 (2,25×)** |
| 15 | 0,005 / 0,005 | 0,014 / 0,018 | 0,22 / **0,49 (2,2×)** |

Rozjazd ma stałą proporcję 1/(1 − 0,8·kruchość): beton (kruchość 0,7) 2,27×, drewno (0,5) 1,67×, stal (0,1) 1,09×. Przekrój w środku rozpiętości leży w oknie analizy (klocek obciążający jest oknem), więc dostaje „strefę zniszczenia” (`DAMAGE_ZONE_BLOCKS` = 6, `damagedStrengthPa`), choć nikt w belkę nie strzelał. `tests/levels-l3.test.ts` sprawdza tylko drewno 10×5, a tolerancja 35% przepuszcza drewno.

### 1.3 L4: słup 1,0 m, klocek 1 t

| materiał | przekrój | teoria ratio | pole ratio | tryb w polu |
|---|---|---|---|---|
| stal | 5×5 | 0,019 | **0,113 (6×)** | buckle, σ_kr = 36 MPa (teoria Johnson 212 MPa) |
| drewno | 5×5 | 0,196 | 0,693 (3,5×) | buckle, 5,7 MPa |
| beton | 5×5 | 0,151 | 0,282 (1,9×) | |
| PVC | 5×5 | 0,64 | 2,32 (3,6×) | |
| PVC | 10×10 | 0,041 | 0,117 (2,9×) | buckle |
| stal / drewno / beton | 10×10 | 0,004 / 0,032 / 0,035 | 0,005 / 0,041 / 0,037 | OK |

Przyczyna (zdiagnozowana instrumentacją kopii `structure.ts`, `cutCheck`):
- Słup 5×5 cm zbudowany od `cx − 1` leży na granicy bloków 5 cm, więc zajmuje 2×2 bloki. Obwiednia przekroju daje `depth = wid = 0,1 m`, a `thinDim = min(depth, wid, area/max(depth, wid)) = 0,0025/0,1 = 2,5 cm`. Promień bezwładności r = 0,0072 m zamiast 0,0144 m, więc λ jest 2× za duże, a σ_E 4× za małe.
- `memberLength` dla tego samego słupa zwraca 0,10–0,20 m (drewno) albo nie jest wołane i zostaje `Lax` = 0,8–0,95 m (stal). Długość wyboczeniowa zależy więc od materiału przez próg `-axial/area > 0,3·crit0`, a nie od geometrii.
- Przy 10×10 cm (bloki wyrównane) wynik jest poprawny, poza PVC.

Poprawka: r liczyć z rozkładu komórek przekroju (I_min/A z komórek 2,5 cm, tak jak `thinDepthFactor` liczy h), a nie z obwiedni bloków. `memberLength` powinna liczyć warstwy w komórkach (nie w blokach) i być wołana zawsze przy ściskaniu, nie zależnie od progu.

### 1.4 L2: pręt rozciągany 0,8 m

- Stal: nominalna nośność materiału (pręt 10×10 cm: 255 t) jest nieosiągalna, bo rządzi styk stal–beton z `connections.json` (1 MPa → 957 kg). Teoria poziomu i pole zgadzają się (0,533/0,533). Fizycznie: pręt kotwiony w betonie przenosi siłę przyczepnością na długości zakotwienia (EC2: f_bd ≈ 2,25·f_ctd ≈ 2–3 MPa na obwodzie pręta × długość zakotwienia), nie na polu czołowym. Smugowanie nośności na pole czoła zaniża kotwy kilkadziesiąt razy.
- Poniżej 10 cm wszystko jest jednym przekrojem 10×10 cm (minimum poziomu).

### 1.5 Blachy 1–20 mm (wspornik 0,8 m, szer. 40 cm, `fillSheet`)

| t | teoria σ/f_y | pole |
|---|---|---|
| 1 / 2 / 5 mm | 10,2 / 2,7 / 0,51 | przekrój przy ścianie nie pojawia się w wynikach (rządzi styk klocek–blacha stal–beton 1 MPa, ratio 66) |
| 10 mm | 0,16 | **0,08 (2× za mało)** |
| 20 mm | 0,06 | 0,03 (2× za mało) |

Pole przekroju zgadza się (38,5 wobec 40 cm²), więc za małe wychodzi Z, czyli czynnik `thinDepthFactor`. `tests/sheet.test.ts` sprawdza tylko stosunek 2 mm / 5 mm (6,1 wobec 6,25), nie wartość bezwzględną. Do potwierdzenia testem z wartością σ = M/(w·t²/6).

---

## 2. Balistyka

### 2.1 Lot (L9)
- Cd stałe: 5.56 0,30, 7.62 0,29, 9 mm 0,35. Z BC G7 (M855 ≈ 0,151, M80 ≈ 0,200) wynika Cd ≈ 0,29–0,30 przy M ≈ 2,5 (pamięć). Do 300–400 m błąd jest rzędu kilku %. Poza tym zakresem (5.56 schodzi do M ≈ 1,2 około 600 m) rzeczywiste Cd rośnie o 30–40% w zakresie okołodźwiękowym, a potem spada (podźwiękowe ok. 0,15).
- L9 porównuje grę z RK4 tego samego równania (ta sama stała Cd), więc sprawdza tylko całkowanie, nie fizykę. Propozycja: Cd(M) z tablicy G7 (wspólna funkcja w `core/ballistics.ts`), a w L9 krzywa referencyjna z opublikowanych tablic (spadek i prędkość na 100/300/500 m dla M855 i M80).

### 2.2 Penetracja w ośrodkach (Poncelet, `core/impact.ts`)

Porównanie z FM 3-06.11 (tab. 7-2, 7-3, 7-5; pojedynczy pocisk, prostopadle):

| przypadek | dane | model (`npm run lab`, prędkość wylotowa) | ocena |
|---|---|---|---|
| 7.62 ball, sosna | 13″ = 33 cm (25 m); 18″ = 46 cm (100 m); 41″ = 104 cm (200 m) | 49 cm | za głęboko przy małej odległości i za płytko przy 200 m: brak zależności od reżimu prędkości |
| 7.62 ball, suchy luźny piasek | 5″ = **13 cm** (25 m); 4,5″ (100 m); 7″ = 18 cm (200 m) | **51 cm** (piasek), 56 cm (grunt) | **3–4× za głęboko** |
| 7.62 ball, beton | 2″ = 5 cm (25–200 m) | 6,1 cm | OK |
| 7.62 ball, pustak | 8–10″ | brak materiału „pustak” w tabeli (ściana EU) | — |
| 5.56 przy < 50 m | zatrzymuje: jedna warstwa dobrze ubitych worków, 2″ betonu, pustak z piaskiem, okładzina z cegły | beton 5,5 cm (OK), piasek 42 cm, cegła 14,8 cm | piasek za głęboko; okładzina z cegły (ok. 10 cm) w modelu jest przebijana |
| 5.56 / 7.62, ściana z bali 16″ (41 cm) | przebija 1–3 pociskami | drewno 42,7 / 49 cm | OK |
| 5.56 / 7.62, drzwi z miękkiej stali 3/8″ (9,5 mm) | przebija 1 pocisk | stop na 9,5 mm (5.56 i 7.62 FMJ) | za mocna o ok. 10–30% |
| 5.56, podwójna cegła 9″ (23 cm) | pierwsze przebicie po 70 strzałach | 14,8 cm na pocisk | OK (wymaga serii) |

Przyczyna rozjazdu w piasku i drewnie: model ma jeden opór p = S + ½·C·ρ·v² i nieodkształcalny pocisk. W rzeczywistości, gdy ciśnienie dynamiczne ½·ρ_t·v² (piasek 1600 kg/m³ przy 850 m/s: ok. 0,6 GPa, plus opór S) przekracza wytrzymałość pocisku, pocisk płaszczowy się spłaszcza, koziołkuje i rozpada (reżim Tate–Alekseevskii). Stąd paradoks z FM: najgłębiej przy 600 m, płycej z bliska. Kalibracja w docs/BALLISTICS.md przyjęła dla piasku 43 cm z CALL (worki podwójne 20″). FM podaje jednak 24″ podwójnych worków dopiero po 220 strzałach, a jedną warstwę worków jako osłonę.

Propozycja (jeden model, bez wyjątków): dodać do amunicji wytrzymałość pocisku `Y_p` (płaszcz + ołów ok. 0,3–0,6 GPa, rdzeń AP stalowy 1,5–2 GPa). W kroku penetracji, gdy S_t + ½·ρ_t·v² > Y_p, pole czołowe rośnie (grzybkowanie: A_eff = A·(1 + k·(p/Y_p − 1))) albo masa ubywa (erozja Tate: dL/dt ∝ (v − u)). Ta sama funkcja daje:
- płytszy piasek i drewno z bliska, głębszy z daleka;
- przewagę AP (twardy rdzeń nie grzybkuje) bez sztucznego `penetration × hardness`;
- możliwość podniesienia S stali do wartości z rozszerzania wnęki (S ≈ (2/3)·σ_y·(1 + ln(E/3σ_y)) ≈ 1,1 GPa dla S235 wobec dzisiejszych 6,2 GPa; dziś S stali „ukrywa” deformację pocisku).

Sprawdzać trzeba na zestawie z tab. 7-3 (sosna, piasek, beton dla 25/100/200 m). Poziom L8 powinien rysować te punkty zamiast krzywej Ponceleta, która jest tym samym wzorem co w grze.

### 2.3 Blachy stalowe 1–20 mm (prędkość za blachą, m/s; 0 = zatrzymany)

| t [mm] | 9 mm | 5.56 FMJ | 5.56 AP | 7.62 FMJ | 7.62 AP | slug | 00 buck |
|---|---|---|---|---|---|---|---|
| 1 | 158 | 866 | 870 | 791 | 803 | 117 | **0** |
| 2 | **0** | 795 | 824 | 732 | 768 | **0** | 0 |
| 5 | 0 | 561 | 685 | 541 | 664 | 0 | 0 |
| 6,35 (¼″) | 0 | 434 | 622 | 440 | 616 | 0 | 0 |
| 9,5 (⅜″) | 0 | **0** | 465 | **0** | 499 | 0 | 0 |
| 12 | 0 | 0 | 319 | 0 | 397 | 0 | 0 |

- Przy grubej blasze (≥ 6 mm) rząd wielkości jest dobry. M193/M855 przebijają ¼″ (testy amatorskie), a ⅜″ w FM przebija jeden pocisk. Model zatrzymuje oba na 9,5 mm, czyli jest o ok. 10–30% za mocny.
- Cienkie blachy (1–3 mm) są za mocne dla pocisków wolnych i tępych. W modelu energia rośnie liniowo z grubością (S·A·t), a S dobrano pod grube płyty. Przy t/d < 1 blacha pęka przez wycięcie korka lub rozerwanie płatkowe, a energia przebicia skaluje się raczej jak t^1,4–1,6 (np. wzór De Marre, pamięć). Śrut 00 buck, który w modelu nie przebija 1 mm stali (poszycie drzwi samochodu ma ok. 0,7–0,8 mm), to wynik nierealny. Pistolet stający na 2 mm wymaga sprawdzenia w danych (brak wiarygodnego źródła w tej sesji).
- Propozycja: w tym samym `resolveImpact` liczyć dwa mechanizmy i brać łatwiejszy: penetrację (Poncelet / rozszerzanie wnęki) i przebicie płyty (praca ścinania korka τ·π·d·t·t/2 plus zginanie membranowe). Jedno prawo dla całego zakresu t/d, bez progu grubości. Ta sama zmiana usuwa potrzebę zastępczej `sheet_steel` (`penResistMPa` 25).

### 2.4 Inne elementy balistyki
- Twardość i AP: `S/(1 + (pen − 1)·hardness)` to heurystyka. Po wprowadzeniu `Y_p` (2.2) wystarczy różna wytrzymałość rdzenia.
- Odchylenie po przebiciu, wzrost oporu po przebiciu i rykoszet (kąty krytyczne 1–18°) to heurystyki o rozsądnym rzędzie wielkości. Danych porównawczych nie znalazłem.
- Odrzut: stały współczynnik gazów 1,25. W rzeczywistości zależy od stosunku masy prochu do masy pocisku (5.56: ok. 1,6 g / 4 g, czyli ok. 1,5–1,6; 9 mm: ok. 0,35 g / 8 g, czyli ok. 1,1; pamięć). Do przeniesienia do `ammo.json` (`chargeMassKg`).
- Manekiny: próg powalenia z energii oddanej strefie (głowa 120 J, tułów 450 J) nie ma odpowiednika w literaturze ranoznawczej. Skutek zależy od trafionej struktury, a nie od energii. To mechanika gry, nie fizyka, i warto to zaznaczyć w L15.
- Gips (`gypsum.penResistMPa` = 0,5): 9 mm przechodzi 72 cm litego gipsu. Opór był obniżony pod komórkę 2,5 cm, gdy płyta 12,5 mm nie miała jeszcze reprezentacji blachy. Jeśli ściany g-k budujemy już przez `fillSheet` z prawdziwą grubością, opór trzeba przeliczyć ×(25/12,5) jak dla szkła (krok 2d), a jeśli nie, przejść na `fillSheet`.

---

## 3. Dane materiałów (`data/materials.json`) wobec literatury

| materiał | parametr | model | literatura | ocena |
|---|---|---|---|---|
| drewno (sosna) | f_m wzdłuż / E / f_t,90 / f_c,0 / f_c,90 | 45 / 10 GPa / 2,5 / 35 / 5 MPa | drewno bez wad: MOR 80–90, f_t,90 2–3, f_c,0 40–50, f_c,90 5–7 MPa; C24: 24 / 11 GPa / 0,4 / 21 / 2,5 (pamięć) | OK (między drewnem bez wad a klasą C24) |
| cegła | f_t / f_c / E | 2 / 12 MPa / 15 GPa | element ceramiczny f_t 2–4, f_c 15–40; mur f_k 4–10 MPa, E ≈ 1000·f_k = 4–10 GPa | ten sam materiał gra rolę cegły i muru; E za wysokie dla muru |
| mur: cegła–cegła w `connections.json` | rozciąganie przez spoinę | 2 MPa | EC6 f_xk1 (płaszczyzna zniszczenia równoległa do spoin wspornych) 0,4–0,7 MPa, f_xk2 1,2–2,0 MPa (BDA, Marshalls) | **3–5× za mocny** w spoinie wspornej (opisane w pliku jako kalibracja). Mur z `buildBrickWall` (zaprawa 0,3 MPa) jest realistyczny, więc dwie reprezentacje muru dają różne wyniki |
| beton | f_ct / f_c / E | 3 / 30 MPa / 30 GPa | C25/30: f_ctm 2,6, f_ct,fl ≈ 3,5, E_cm 31 GPa | OK |
| beton–beton | szew roboczy | 3 MPa (jak monolit) | szew roboczy: wyraźnie mniej niż monolit (EC2 6.2.5) | za mocny, mała waga |
| stal | f_y / f_u / E | 250 / 400 MPa / 200 GPa | S235: 235 / 360–510 MPa, 210 GPa | OK |
| stal | `maxBendRad` 1,3 rad (75°) | | próba zginania prętów i blach S235 na trzpieniu: 180° bez pęknięć (EN ISO 7438, pamięć) | **za mała zdolność obrotu** przy zginaniu bez rozciągania (przegub w rzeczywistości się rozszerza) |
| szkło | f_t / f_c | 40 / 100 MPa | odprężone ok. 45, hartowane ok. 120 MPa na zginanie, ściskanie ok. 1000 MPa | ściskanie 10× za małe (rzadko istotne) |
| płyta g-k | zginanie (`holdMPa`, brak `flexMPa`) | **0,2 MPa** | MOR min. 1,8–6,7 MPa wg kierunku i grubości (Gypsum Association, ASTM C1396) | **10–30× za słaba** na zginanie |
| sklejka | 35 / 20 MPa, E 7 GPa | | 30–50 MPa, E 6–9 GPa | OK |
| PVC / PC | f_y 40 / 60 MPa, E 3 / 2,4 GPa | | PVC-U 45–50, PC 60–65 MPa | OK |
| poliwęglan | `penResistMPa` 1015 | | dynamiczna granica plastyczności ok. 0,1 GPa, opór wnęki rzędu 0,3–0,5 GPa | „ukrywa” erozję pocisku na szkle (szkło w pakiecie pancernym niszczy czubek pocisku), patrz 2.2 |
| grunt | q_u 0,3 MPa, E 50 MPa | | glina zwarta 0,1–0,4 MPa, E 20–100 MPa | OK |
| piasek / tkanina | f_c 2 MPa (worek) | | piasek luźny bez ograniczenia ok. 0 | opisane jako zastępcze; OK, jeśli tylko w workach |

Ogień: tabele k_y,θ stali i betonu są zgodne z EN 1993-1-2 / EN 1992-1-2. Cegła używa tabeli betonu, a ceramika traci wytrzymałość wolniej (do sprawdzenia w EN 1996-1-2). Stała c_stali = 600 J/(kgK). Norma ma c(θ) z pikiem ok. 5000 przy 735 °C, co opóźnia nagrzewanie w zakresie 700–800 °C o kilka minut. E spada tym samym współczynnikiem co f_y (opisane w dokumentacji: 0,47 zamiast k_E = 0,31 przy 600 °C), czyli wyboczenie w ogniu jest za optymistyczne o ok. 1,5×.

---

## 4. Wybuch i fala

- **Kinney–Graham** (nadciśnienie, czas fazy dodatniej) i współczynnik wybuchu naziemnego 1,8: zgodne z literaturą.
- **Odbicie `AIR_REFLECTION` = 2 stałe.** Z Rankine’a–Hugoniota: P_r = 2·P_s·(7p₀ + 4P_s)/(7p₀ + P_s), czyli 2,2× przy 20 kPa, 2,7× przy 100 kPa, do ok. 8× w polu bliskim. Panele i szyby blisko ładunku dostają dziś za małe obciążenie. Poprawka: wzór zamiast stałej (jedna linijka, czysta funkcja).
- **Płyta `plateFailurePa`, β = 0,5 dla każdego panelu.** Roark: β = 0,287 (kwadrat), 0,49 (a/b = 1,6), 0,61 (2,0), 0,75 (pas). Kwadratowe panele pękają dziś przy ciśnieniu ok. 1,7× za niskim. Poprawka: β(a/b) z tabeli.
- **Ciała od fali:** pęd jako E/c i 5% energii to oszacowania. Literatura podaje impuls właściwy i_s(Z) (Kingery–Bulmash / Kinney–Graham) i obciążenie dyfrakcyjne plus opór (drag). Prędkość ciała v ≈ (i_r·A_czoło + C_d·q-impuls·A)/m. Propozycja: zastąpić `blastBodyVelocity` impulsem z tego samego wzoru, z którego bierzemy ciśnienie.
- **Energia PG-7:** 1,5 MJ, z czego 0,5 do powietrza (ok. 0,18 kg TNT). Ładunek 730 g OKFOL (HMX z flegmatyzatorem) to ok. 1 kg TNT, czyli ok. 4–5 MJ (sama dokumentacja to podaje). W ładunku kumulacyjnym do strumienia idzie ok. 10–20% energii, reszta to fala. Fala PG-7 jest więc ok. 3–5× za słaba w TNT, a zasięgi progów ciśnienia ok. 1,4–1,7× za krótkie. TBG-7V (5,5 kg TNT) i OG-7V są w porządku.
- **Krater (promienie z kosztem `strengthJPerCm3/SPALL_FACTOR`):** brak kalibracji absolutnej (opisane). Zmierzone: 0,1 → 1,6 kg TNT (×16) daje objętość beton ×62, cegła ×27, drewno ×14, grunt ×6, a teoria daje ×16. Grunt ma największy krater, ale najsłabsze skalowanie. Źródłem jest prawdopodobnie wypłaszczenie przez okno pola i stały koszt kroku. Kalibracja wymaga danych z kraterowania w gruncie i wykresów odprysku i wyrwy płyt betonowych (UFC 3-340-02). W tej sesji ich nie pobrałem.

---

## 5. Udar, ciała, połączenia

- Siła udaru V = v·√(k·m_eff) z pierwszej postaci: poprawna metoda energetyczna (masa modalna 0,236·m i Γ = 1,66 dla wspornika to wartości podręcznikowe). Brak fali naprężeń przy krótkich uderzeniach, co jest opisane.
- Restytucja 0,12 i tarcie 0,7 dla wszystkich par: rząd wielkości dobry (beton–beton 0,6–0,7, stal–stal 0,5–0,8, drewno 0,3–0,5). Tarcie z `friction` materiału jest już w przekrojach, więc mogłoby być też w kontaktach ciał (np. średnia z dwóch materiałów).
- Kotwy i pręty w betonie (`connections.json`, nośność na polu czoła): przyczepność pręta działa na obwodzie i długości zakotwienia, nie na polu czołowym. Pręt Ø12 zakotwiony na 40 cm przenosi ok. 30–40 kN, a w modelu (1 MPa × 1,13 cm²) ok. 0,1 kN. Dotyczy to też żelbetu, w którym stal i beton to „styk”.
- Wtapianie kawałków, limity ciał i usypianie to mechanizmy wydajnościowe. Wpływają na wynik fizyczny (TASKS „rozjazdy” pkt 12), ale nie są błędem modelu.

---

## 6. Metodyka poziomów testowych

1. **L8 i L9 porównują grę z tym samym wzorem.** L8: krzywa „teoria” to `penetrationExitSpeed` (ta sama funkcja co w grze), więc wynik „zgodne w 4%” mierzy tylko marsz promienia w siatce. L9: RK4 z tym samym Cd. Oba poziomy powinny mieć trzecią krzywą z literatury: L8 punkty FM 3-06.11 (tab. 7-2, 7-3, 7-5) i blachy; L9 tablice G7 dla M855/M80.
2. **L1–L4 liczą „teorię” na przekroju już zaokrąglonym do komórek** (`theoryFor` z `pc.area`, `pc.section`). Zaokrąglenie 1 cm → 5 cm jest więc niewidoczne. Proponuję dwie krzywe teoretyczne: nominalną (prawdziwy wymiar z formularza) i siatkową. Rozjazd nominalna–siatkowa to błąd reprezentacji, a siatkowa–pole to błąd analizy. Formularze dopuszczają dziś min. 5 cm (L1, L3) i 10 cm (L2, L4), więc zakresu „mikro” nie da się w grze w ogóle sprawdzić.
3. **Testy pokrywają jeden materiał na poziom** (L3 tylko drewno). Pętla po materiałach z formularza (drewno, stal, beton, PVC) i po 2–3 wymiarach wykryłaby błędy 2 i 3 z podsumowania.
4. **L11 ma tolerancję nachylenia ±0,55**, czyli przepuszcza 0,65 i 1,5. To nie jest sprawdzenie.
5. **`tests/sheet.test.ts`** sprawdza stosunek 2/5 mm, a nie σ bezwzględne (punkt 1.5).

---

## 7. Co poprawić i jak (kolejność wg stosunku zysku do kosztu)

1. **Wyboczenie** (`structure.ts: cutCheck`): r_min z momentu bezwładności komórek przekroju (nie z obwiedni bloków), `memberLength` na komórkach i zawsze przy ściskaniu. Test: słup 5×5 przesunięty o 1 komórkę daje to samo σ_kr co wyrównany; L4 dla stali, drewna i PVC w 5, 10, 15 cm.
2. **Strefa zniszczenia:** usunąć założoną stratę `0,8·kruchość` w promieniu 30 cm. Zamiast niej użyć rzeczywistego pola `damage` (pocisk zapisuje uszkodzenie wokół tunelu, jak dziś wybuch) i przekroju netto (otwór już zmniejsza pole). Wtedy przekrój bez trafienia ma pełną wytrzymałość, a pęknięty styk dalej „nie skleja się”, bo ma `damage` = 1. Test: L3 dla betonu i drewna w tolerancji ≤ 15%.
3. **`evenCells` (7,5 cm → 5 cm):** epsilon w zaokrągleniu.
4. **Elementy cieńsze niż komórka (pręty, deski, kantówki 1–25 mm):** reprezentacja „blachy” (`fillSheet`: ułamek wypełnienia węzła) dla elementów liniowych w dwóch osiach (pręt = węzeł z ułamkiem t₁·t₂/c²), z polem, I i Z liczonymi z ułamków, jak `thinDepthFactor`. Do tego poprawka absolutnego Z blachy (1.5). Formularze L1–L4 od 1 mm.
5. **Penetracja z deformacją pocisku** (`Y_p` w amunicji, grzybkowanie lub erozja przy p > Y_p) i **przebicie płyty** (korek lub płatki) jako drugi mechanizm w `resolveImpact`. Kalibracja: FM 3-06.11 tab. 7-2, 7-3, 7-5 (sosna, piasek, beton, cegła, stal ⅜″; 25/100/200 m). Potem `penResistMPa` stali, poliwęglanu i `sheet_steel` do wartości fizycznych.
6. **Dane:** g-k `flexMPa` ≈ 2–5 MPa; para cegła–cegła do 0,5 MPa (rozciąganie przez spoinę) i ewentualnie f_xk2 jako osobny kierunek (słoje „mur”); `maxBendRad` stali do ok. π przy zginaniu bez rozciągania (rozwarcie przegubu); k_E(θ) stali osobno; energia PG-7 ok. 4 MJ z `airBlastFraction` ok. 0,8.
7. **Fala:** odbicie z Rankine’a–Hugoniota, β(a/b) płyty, impuls i_s(Z) dla ciał.
8. **Poziomy:** krzywe literaturowe w L8 i L9, teoria nominalna obok siatkowej w L1–L4, pętle materiałów w testach, ciaśniejsza tolerancja L11.

Każdy punkt zgodnie z CLAUDE.md: zmiana modelu (nie progu), test z wartością z literatury, aktualizacja docs/BALLISTICS.md lub MATERIALS.md i FEATURES.md.

---

## Źródła

Pełny spis z odczytanymi danymi i oceną wiarygodności: docs/SOURCES.md (kopia FM 3-06.11 rozdz. 7: `docs/sources/FM-3-06-11-ch7.pdf`). Zadania z tego audytu: TASKS.md „Audyt fizyki 2026-12-22”.

- FM 3-06.11 *Combined Arms Operations in Urban Terrain*, rozdz. 7 (tab. 7-2: 5.56 przeciw celom miejskim 25–100 m; tab. 7-3: 7.62 ball: sosna, suchy luźny piasek, pustak, beton dla 25/100/200 m; tab. 7-5: 7.62 przeciw celom miejskim; akapit o osłonach przed 5.56 do 50 m): https://www.theblackvault.com/documents/fm/fm30611/ch7.pdf
- ATP 3-37.34 *Survivability Operations* (tabela grubości osłon przed bronią strzelecką; tekst odczytany tylko częściowo): https://www.scribd.com/doc/147963808/ATP-3-37x34
- Brick Development Association, *Eurocode 6: masonry lateral resistance* (f_xk1): https://www.brick.org.uk/uploads/downloads/d-eurocode-6-masonry-lateral-resistance.pdf ; Marshalls, *Characteristic Flexural Strength* (f_xk2, wartości z projektu EC6): https://media.marshalls.co.uk/image/upload/v1612168706/Characteristic-Flexural-Strength-BTB16.pdf
- Gypsum Association, *Gypsum Board Properties* (MOR wg ASTM C1396): https://inspectapedia.com/interiors/Gypsum-Board-Properties-Gypsum-Association.pdf
- Forrestal i in., wzór penetracji betonu (rozszerzanie wnęki): https://www.osti.gov/servlets/purl/6721599 ; Sjøl i Teland, FFI 2000: https://kudos.dfo.no/documents/50842/files/33290.pdf
- Testy przebicia miękkiej stali przez M193/M855 (amatorskie, orientacyjnie): https://kommandoblog.com/?p=8726 , https://www.ammoman.com/blog/?p=1922
- Normy przywołane z pamięci (do sprawdzenia przed zmianą danych): EN 1993-1-2, EN 1992-1-2, EN 1995-1-2, EN 1996-1-1, EN 1992-1-1 (przyczepność prętów), EN ISO 7438 (próba zginania), Roark (płyty), Rankine–Hugoniot (odbicie fali), UFC 3-340-02 (odprysk i wyrwa płyt).
