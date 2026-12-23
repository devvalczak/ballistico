# Zadania

Legenda: [x] zrobione, [~] częściowo, [ ] do zrobienia. Najpierw zadania otwarte (pogrupowane tematycznie), na końcu archiwum zrobionych. Źródła danych: docs/SOURCES.md.

## Zasady pracy nad kolejką
- Kolejkę zaczynamy dopiero po poleceniu użytkownika. Bez commitów i pushy, chyba że użytkownik poprosi (wyjątek: gałąź `levels`, commit na poziom). Wygląd ocenia użytkownik.
- Po poleceniu „działaj do końca kolejki” sesja nie kończy się raportem, dopóki wszystkie punkty nie są zrobione albo oznaczone blokadą z powodem. Zatrzymanie tylko gdy kolejka się skończyła, potrzebna jest decyzja użytkownika (jedno pytanie na końcu, niezależne punkty robimy dalej) albo wymagana jest zgoda (np. pobranie pliku; taki punkt pomijamy).
- Tryb każdego zadania fizyki (skill `physics-task`):
  1. literatura (źródło w docs/SOURCES.md i docs/BALLISTICS.md lub MATERIALS.md);
  2. test vitest z wartością z literatury lub obliczenia ręcznego;
  3. implementacja we wspólnym modelu, bez progów pod przypadek;
  4. stoisko w grze (devtools);
  5. pomiar w Chrome;
  6. `npm run typecheck && npm test && npx vite build`;
  7. test e2e w grze;
  8. dokumenty (w tym docs/FEATURES.md, TASKS.md i CLAUDE.md, jeśli zadanie je zmienia).

---

## Proponowana kolejność (sesja 2026-12-22: audyt fizyki + gruz)
**Zasada (ustalona z użytkownikiem 2026-12-22): maksymalny realizm przy sensownej optymalizacji.** Wzory i dane z literatury służą do sprawdzania realizmu w zakresie ich stosowalności; rozjazd wskazuje brak w modelu, a nie wartość do dopasowania.
- Poprawka fizyki nie może pogorszyć wydajności ponad obecne budżety etapów (3–4 ms na porcję, przebudowa chunków, solver).
- Jeśli poprawka tego wymaga, robimy przy niej tanią optymalizację, która nie zmienia wyniku modelu. Przykłady: siatka ciała w workerze przy D5, faza szeroka dla uśpionych ciał przy D1/D2.
- Gruba optymalizacja (D8, D9, B2, przenoszenie analizy do workerów, skracanie budżetów) idzie na koniec. Warunek: model jest pokryty testami z wartościami z literatury, więc testy wykażą, czy optymalizacja go nie zepsuła.
- Każda optymalizacja: przed zmianą i po niej te same testy oraz e2e bez zmian wyników.

Kolejność: najpierw to, co psuje grę i jest tanie, potem błędy kodu w nośności, potem testy, które pokażą skutki dalszych zmian, a na końcu duże zmiany modelu.
1. **D1 + D2 + D3** (jedna zmiana): bez wtapiania, limit tylko aktywnych ciał, tarcie zamiast tłumienia. Usuwa sklejanie, przyklejoną cegłę i większość znikania.
2. **D4 + D5:** wycięcie atomowe i ciało zawsze z siatką; koniec znikania.
3. **D7** (NaN szyb) i **AF3** (`evenCells`): drobne błędy, szybkie.
4. **AF19, część testowa:** pętle po materiałach i wymiarach w testach L1–L4 oraz teoria nominalna obok siatkowej. Daje miarę dla kroków 5–7.
5. **AF1** (wyboczenie) i **AF2** (strefa zniszczenia): błędy w analizie nośności, liczbowo potwierdzone.
6. **AF5** (Z blachy bezwzględnie) i **AF12** (dane materiałów z literaturą).
7. **AF13 + AF14 + AF16** (odbicie fali, β(a/b), energia PG-7): proste wzory w czystych funkcjach.
8. **AF18** (punkty FM 3-06.11 w L8, tablice G7 w L9), potem **AF7 + AF8** (deformacja pocisku, przebicie cienkich płyt) i **AF10**: duża zmiana balistyki, kalibrowana do tych punktów.
9. **AF4** (pręty i deski cieńsze niż komórka): duża zmiana reprezentacji.
10. **D6** (gruz jako podpora, luźne przedmioty w edytorze), **AF6** (kotwy na obwodzie), **AF9** (Cd(M)), **AF15** (impuls fali dla ciał), **AF17** (krater), **AF11**, **AF20**, **AF21**.
11. Gruba optymalizacja na końcu, po pokryciu modelu testami: D8, D9 / B2 i reszta „Wydajność i pamięć”. Każda zmiana weryfikowana tymi samymi testami i e2e (wyniki fizyczne bez zmian).

## Otwarte

### Audyt fizyki 2026-12-22 (docs/PHYSICS-AUDIT.md)
Kolejność według stosunku zysku do kosztu. Liczby i diagnoza w audycie (rozdziały w nawiasach).

**Nośność i przekroje**
- [x] AF1. **Wyboczenie: błąd r_min i długości członka (§1.3).** Słup niewyrównany do bloków 5 cm dostaje `thinDim = area/max(bbox)`, czyli połowę grubości: σ_kr jest 4× za małe (stal 5×5 cm, 1 m: 36 zamiast 212 MPa; drewno 3,5×, PVC 10×10 cm 2,9×). `memberLength` zwraca 0,1–0,2 m albo nie jest wołane (próg `-axial/area > 0,3·crit0`). Poprawka w `structure.ts: cutCheck`:
  - r_min z momentu bezwładności komórek przekroju;
  - `memberLength` liczona na komórkach i zawsze przy ściskaniu.

  Test: słup przesunięty o 1 komórkę ma to samo σ_kr co wyrównany; L4 dla stali, drewna i PVC w 5, 10 i 15 cm.
  Zrobione 2026-12-22: `minRadius` (I_min/A z węzłów) i `memberLength` w obie strony od przekroju, zawsze przy ściskaniu. Przyczyna główna: długość z obwiedni obejmowała klocek na słupie (3,15 m zamiast 2,2 m), a `memberLength` nie była wołana. L4: wszystkie 36 kombinacji macierzy i 18 przypadków stal/drewno/PVC × 5/10/15 cm × 1/2,2 m w ±15%. Stoisko ŚCISK: drewno 0,5 m 0,06 (Johnson 31,5 MPa), PVC 2,2 m σ_kr 1,27 MPa (Euler 1,28). Koszt analizy bez zmian (znaczniki zamiast zbiorów).
- [x] AF2. **Strefa zniszczenia bez uszkodzenia (§1.2).** `DAMAGE_ZONE_BLOCKS` = 6 i strata 0,8·kruchość osłabiają nietknięty materiał przy oknie analizy: beton w L3 2,25×, drewno 1,3–1,67×. Zastąpić rzeczywistym polem `damage` (pocisk zapisuje uszkodzenie wokół tunelu jak wybuch) i przekrojem netto. Test: L3 dla betonu i drewna w tolerancji ≤ 15%. Zamyka też pkt 4 listy rozjazdów poziomów i stałą `DAMAGE_ZONE_BLOCKS` z „Niezweryfikowanych stałych”.
  Zrobione 2026-12-22: `fieldStrengthPa`/`fieldCompStrengthPa` zamiast `damagedStrengthPa`; pocisk zapisuje strefę spękań wokół tunelu (`core/crackzone.ts`: c = a·√(p/f_t), d = 1 − (r/c)²). L3: wszystkie 36 kombinacji w tolerancji, beton i drewno ≤ 15%. Skutki uboczne opisane w testach: zawias drewniany w `detach.test.ts` wymaga dłuższego kawałka (szyjka 2,5 cm pod kostką 20 cm ma 3% nośności), płyta betonowa STROP ŻELBETOWY wisi przy 0,3 zamiast 0,69, a dach z desek na jednej ścianie (stoisko DACH) już nie pęka: nowy punkt „Dach z desek jako lity materiał”.
- [x] AF3. **`evenCells`: 7,5 cm → 5 cm (§1.1).** Błąd zmiennoprzecinkowy (0,075/0,025 = 2,9999…) zaokrągla w dół; dodać epsilon w `world/levels/kit.ts`.
  Zrobione 2026-12-22 (`tests/levels-kit.test.ts`).
- [x] AF4. **Elementy cieńsze niż komórka: pręty, deski, kantówki 1–25 mm (§1.1, §7.4).** Dziś każdy przekrój < 5 cm to blok 5×5 cm (pręt stalowy 1×1 cm jako wspornik 144× za mocny, 2×2 cm 17×). Reprezentacja jak blacha (`fillSheet`/`nodeFill`) w dwóch osiach (pręt = węzeł z ułamkiem t₁·t₂/c²), A, I i Z z ułamków; formularze L1–L4 od 1 mm. Zawiera dawne „Rozdzielczość analizy poniżej 5 cm” i „elementy < 10×5 cm to nitka (`STRONG_SOLID_COUNT`)”.
  Zrobione 2026-12-22 (rdzeń i L1/L3): `fillRod`, `profileCells.thin`, formularz L1 od 1 mm (pręt i pas), L3 wysokość od 1 mm. Otwarte: L3 z prętem (szerokość < 2,5 cm) pod klockiem: rządzi styk klocek–linia węzłów (stal 1×1 cm: 173 zamiast 35); L2 i L4 od 10 cm (styk klocka 5 cm); pręt prostokątny to kwadrat o tym samym polu; `STRONG_SOLID_COUNT` (łączność cienkich elementów) bez zmian.
- [x] AF5. **Moduł Z blachy bezwzględnie (§1.5).** Wspornik z blachy 10 i 20 mm ma w polu σ o połowę mniejsze niż M/(w·t²/6) (pole przekroju się zgadza). `tests/sheet.test.ts` sprawdza tylko stosunek 2/5 mm; dodać test wartości bezwzględnej i poprawić `thinDepthFactor`.
  Zrobione 2026-12-22: `thinDepthM` (h bezwzględnie z węzłów). Pole przed: 0,51–0,53 wzoru dla 5/10/20 mm; po: w ±15%.
- [x] AF6. **Kotwy i pręty w betonie (§1.4, §5).** `connections.json` smuguje nośność na pole czoła (stal–beton 1 MPa). Przyczepność działa na obwodzie × długość zakotwienia (EC2 f_bd ≈ 2–3 MPa): pręt Ø12 na 40 cm to ok. 30–40 kN, a w modelu ok. 0,1 kN. Dotyczy kotew, prętów pod nadprożem i żelbetu.
  Zrobione 2026-12-22: przyczepność na bocznych licach osadzenia (`bondMPa` w `connections.json`, stal–beton 2,25 MPa wg EC2), osobne kryterium wyrwania dla siły osiowej. Otwarte: L2 i stoisko mają pręty stykające się czołem z nadprożem (bez osadzenia), więc wynik się nie zmienił; poziom z prętem osadzonym na L_e do dopisania; brak bondMPa dla innych par (drewno–stal, kotwy w cegle).

**Balistyka**
- [ ] AF7. **Deformacja pocisku przy dużej prędkości (§2.2).** Dodać do amunicji wytrzymałość pocisku `Y_p`. Gdy S + ½ρv² > Y_p, pocisk grzybkuje albo eroduje (Tate). Cel z FM 3-06.11 (7.62 ball):

  | ośrodek | 25 m | 200 m | model dziś |
  |---|---|---|---|
  | suchy piasek | 13 cm | 18 cm | 51 cm |
  | sosna | 33 cm | 104 cm | 49 cm |
  | beton | 5 cm | 5 cm | 6 cm (bez zmian) |

  Potem `penResistMPa` stali (dziś 6,2 GPa), poliwęglanu i `sheet_steel` do wartości fizycznych, a heurystyka `penetration × hardness` do usunięcia. Zastępuje dawne „Kalibracja drewna i pistoletu”.
  **Próba 2026-12-22 (niewdrożona, `tools/af7fit.ts`):** model pole czoła × min(F, max(1, (p/Y_p)^α)), p = S + ½·ρ·v² (ciśnienie spiętrzenia), C członu bezwładnościowego na ośrodek. Dopasowanie do tab. 7-3 i punktów kalibracji: α = 4,5, F = 3,6, Y_p 9 mm 152 / 5.56 209 / 7.62 170 MPa; drewno S 21,6 MPa C 0,52, piasek 9,7 / 0,95, beton 122 / 0,70, cegła 71 / 0,155. Wszystkie 16 punktów w ok. ±30% (sosna 31 / 48 / 90 cm wobec 33 / 46 / 104; piasek 14–15 cm wobec 11–18). Wstrzymane, bo niższy opór ośrodków przenosi się na pociski, które się nie odkształcają: przy Y_p = 1800 MPa dla AP 7.62 AP wchodzi w beton 28 cm (dziś 9), w drewno 133 cm (56); 9 mm FMJ w sklejkę 109 cm (43), w grunt 70 cm (24). Potrzebne dane dla AP (beton, drewno, stal), HP, breneki i śrutu, a dla pozostałych materiałów (sklejka, grunt, gips, szkło) punktów odniesienia dla więcej niż jednej amunicji. AF8 czeka na AF7: energia ścięcia korka τ·π·d·t²/2 dla nieodkształcalnego 5.56 w stali 12 mm to ok. 500 J przy 1770 J pocisku, czyli przebicie płyt, których M855 według testów nie przebija (1/2″).
- [ ] AF8. **Przebicie cienkich płyt (§2.3).** Drugi mechanizm w `resolveImpact` (ścięcie korka lub rozerwanie płatkowe), bierzemy łatwiejszy z dwóch, bez progu grubości. Dziś:
  - 9 mm i slug stają na 2 mm stali, a 00 buck na 1 mm;
  - 5.56 i 7.62 FMJ stają na 3/8″, a według FM przebija ją 1 pocisk.

  Zamyka „łańcuch: 9 mm i slug nie zrywają ogniwa 6 mm” i pozwala usunąć zastępczą `sheet_steel`.
- [x] AF9. **Cd(M) z tablicy G7 (§2.1)** zamiast stałego Cd (błąd rośnie poza ok. 400 m, w zakresie okołodźwiękowym). L9 z krzywą z opublikowanych tablic (M855, M80). Zastępuje dawne „trajektoria vs tablice balistyczne”.
  Zrobione 2026-12-22: `g7Cd`, `g7FormFactor` (5.56 i 7.62), L8/L9/L15 liczą teorię tym samym Cd(M). M80 v/v0 w ±2% tablic na 100–500 jd. Otwarte: tablica G7 ze źródła wtórnego (JBM 404), brak punktów M855 do porównania; pistolet, śrut i loftka mają stałe Cd (krzywa G1 nie dodana).
- [x] AF10. **Gips: `penResistMPa` 0,5 (§2.4).** 9 mm przechodzi 72 cm litego gipsu. Sprawdzić, czy ściany g-k są budowane `fillSheet` z prawdziwą grubością; jeśli tak, przeliczyć opór jak dla szkła (krok 2d), jeśli nie, przejść na `fillSheet`.
  Zrobione 2026-12-22: ściany g-k nie były blachą. Ściana USA: `fillPane` 12,5 mm (`typicalThicknessM`), ŚCIANA SZKIELETOWA: podwójna płyta = jedna komórka 2,5 cm (była 5 cm); `penResistMPa` 1,0 (×2 jak szkło). 9 mm w litym gipsie: 73 → 62 cm (5.56: 128 → 114 cm; człon bezwładnościowy dominuje). Ograniczenie: blacha przy pełnym sąsiedzie (wełna) ma w promieniu 17,9 mm zamiast 12,5 (strona sąsiada liczy się do pół komórki).
- [x] AF11. Odrzut: współczynnik gazów z masy prochu (`chargeMassKg` w `ammo.json`) zamiast stałej 1,25 (§2.4). Zrobione 2026-12-22: m_b·v₀ + m_c·1433 m/s (`shotMomentum`); przy okazji śrut liczy masę wszystkich kulek (był 9× za słaby). Masy prochu to typowe elaboracje, bez jednego źródła na każdą amunicję.

**Dane materiałów (§3)**
- [ ] AF12. Poprawki danych z literaturą (źródła w docs/SOURCES.md):
  - g-k `flexMPa` ok. 2–5 MPa (dziś `holdMPa` 0,2, czyli 10–30× za mało);
  - para cegła–cegła 0,5 MPa (EC6 f_xk1) i ewentualnie f_xk2 jako drugi kierunek (dziś 2 MPa: dwie reprezentacje muru dają różne wyniki);
  - stal `maxBendRad` do ok. π przy zginaniu bez rozciągania (próba zginania 180°);
  - osobna tabela k_E(θ) stali (dziś E spada jak f_y: wyboczenie w ogniu ok. 1,5× za optymistyczne);
  - c_a(θ) stali według EN 1993-1-2;
  - tabela ogniowa cegły (dziś kopia betonu);
  - szkło f_c ok. 1000 MPa;
  - szew roboczy beton–beton poniżej monolitu.
  Zrobione 2026-12-22: g-k `flexMPa` 5,2 / `crossFlexMPa` 1,8 (ASTM C1396, 1/2″); cegła–cegła, cegła–zaprawa, cegła–beton 0,5 / ścinanie 0,3 MPa (EC6 f_xk1; f_vk0 z pamięci [P]); osobna `youngTable` (k_E,θ) i `specificHeatTable` (c_a(θ)) stali z EN 1993-1-2 (wartości z pamięci, zgodne z interpolacjami tab. 3.1 w NSC 04/2024); szkło f_c 1000 MPa; szew beton–beton 0,6 MPa (EN 1992-1-1 §6.2.5, powierzchnia gładka c = 0,2). Skutki: ściana EU na pasku 75 cm ma 0,57 zamiast < 0,5 (trzyma); L1 cegła 15×20 zgodne z teorią (rządzi styk). **Otwarte:** stal `maxBendRad` → π (czeka na decyzję: zmienia scenę L5 „Załamanie” i stoisko PLASTYCZNOŚĆ, pełny pręt składa się do pionu zamiast zerwać); tabela ogniowa cegły (nie znalazłem źródła z wartościami EN 1996-1-2 zał. D; nadal kopia betonu).

**Wybuch i fala (§4)**
- [x] AF13. Współczynnik odbicia z Rankine’a–Hugoniota zamiast stałej `AIR_REFLECTION` = 2 (2,2–8×).
  Zrobione 2026-12-22: `reflectionFactor`/`reflectedPressurePa` w `core/blast.ts`, używane przez szyby, panele i L12 (test w `blast.test.ts`). Test dachu w `connection.test.ts` przestawiony z 30 na 34 kg (patrz AF14).
- [x] AF14. β(a/b) płyty według Roarka zamiast stałego 0,5 (panele kwadratowe pękają dziś przy ok. 1,7× za niskim ciśnieniu).
  Zrobione 2026-12-22: `plateBeta(a, b)` (Roark tab. 11.4, 1a) w szybach, panelach i L12. Ściana betonowa 40 cm 2,4×2,5 m pęka przy 272 kPa zamiast 167 kPa.
- [x] AF15. Pęd ciał od fali z impulsu i_s(Z) (Kinney–Graham / Kingery–Bulmash) zamiast E/c i 5% energii (`blastBodyVelocity`). Zrobione 2026-12-22: `blastBodyImpulse` (i_s = P_s·t_d/e, odbicie do oczyszczenia t_c = 3S/U, opór, limit prędkością gazu u). Otwarte: stałe impulsu K–G nie potwierdzone w źródle (impuls z P_s i t_d, t_d ±30%), porównanie z tablicą Kingery–Bulmash do zrobienia, gdy będzie jej kopia.
- [x] AF16. Energia PG-7: ok. 4 MJ (730 g OKFOL), `airBlastFraction` ok. 0,8 (dziś fala ok. 0,18 kg TNT, 3–5× za mało).
  Zrobione 2026-12-22: 4 MJ, 0,8. Testy mechanizmu krateru (`blast.test.ts`, `damage.test.ts`) mają teraz stały ładunek próbny 1,5 MJ zamiast energii PG-7. Front wybuchu PG-7 przy ścianie: 93 klatki zamiast 35 (koszt klatki bez zmian).
- [ ] AF17. **Krater: kalibracja absolutna i skalowanie.** Przy 16× większym ładunku objętość rośnie: grunt ×6, beton ×62 (teoria ×16). Dane: kraterowanie w gruncie, UFC 3-340-02 (odprysk i wyrwa płyt). Zastępuje dawne „Kalibracja kraterów do realnych rozmiarów” i pkt 8 listy rozjazdów poziomów.
  Próba 2026-12-22 (niewdrożona, kod cofnięty). Pomiar `blastField` w litym materiale, 0,1 / 0,4 / 1,6 / 6,4 kg TNT: grunt 27 / 93 / 212 / 498 L, beton 0,8 / 7,5 / 60 / 196 L, czyli na każde ×4 ładunku grunt rośnie ×3,4 / ×2,3 / ×2,4, a beton ×9 / ×8 / ×3,3.
  - Węzły zniszczone przez promienie nie zgadzają się z budżetem energii η·E/(koszt na m³). Grunt przy 0,1 kg ma 6× więcej, niż pozwala energia, a przy 6,4 kg 1,8×.
  - Przy małym r stożek promienia (4πr²/N) jest węższy niż komórka, a każdy nowy węzeł ginie w całości za ułamek ceny. Przy dużym r promień płaci za cały stożek, a niszczy jedną komórkę.
  - Kruszenie tarczą stożka (przy dużym r) nic nie zmieniło. Model z odkładaniem energii w węzłach (węzeł ginie po zebraniu pełnej ceny, koszt rozłożony na tarczę stożka) dał grunt 20 / 46 / 85 / 206 L, nadal ×2,3 / ×1,8 / ×2,4. Ubytek nadal przekracza budżet promieni, więc węzły niszczy też inny etap (fala powierzchniowa, `pulverized`, wygładzanie maską w `apply`). To trzeba rozłożyć osobno.
  - Każda poprawka bilansu zmniejszy kratery w gruncie 2–6×, więc razem z nią trzeba skalibrować `strengthJPerCm3`/`SPALL_FACTOR` do danych o kraterach (UFC 3-340-02, dane o kraterowaniu w gruncie). Źródła brak w repo: decyzja i dane od użytkownika.

**Metodyka poziomów (§6)**
- [x] AF18. L8 i L9 porównują grę z tym samym wzorem, który jest w grze. Dodać krzywe z literatury: L8 punkty z tab. 7-2, 7-3 i 7-5 FM 3-06.11 oraz blachy, L9 tablice G7.
  Zrobione 2026-12-22: `core/levels/literature.ts` (FM 3-06.11 tab. 7-3, osłony 5.56, drzwi 3/8″; tablice M80). L8: beton zgodny, sosna/piasek (AF7), stal 3/8″ (AF8), 5.56 w 2″ betonu (siatka 2,5 cm, AF4) jako znane rozjazdy. L9: v/v0 M80 w ±5% do 500 jd. Brak tablicy M855 (AF9).
- [x] AF19. L1–L4: krzywa teorii nominalnej (prawdziwy wymiar) obok teorii siatkowej; testy w pętli po materiałach formularza (dziś np. L3 tylko drewno) i 2–3 wymiarach; tolerancja nachylenia L11 (dziś ±0,55) ciaśniej.
  Zrobione 2026-12-22 (część testowa): krzywa nominalna (przerywana) w L1–L4, testy macierzowe `tests/levelsweep.ts` (L1 39 kombinacji, L2–L4 po 36, L11 4 materiały), L11 ±0,2. Przy okazji poprawione dwie teorie poziomów: L1 liczy przekrój ściany (stal 10×10 cm: rządzi ściana, pole miało rację), L2 masę niszczącą ze stykiem klocek–pręt (była zawyżona 3–5×). Znane rozjazdy (miara dla kolejnych kroków): L3 beton, cegła, szkło (masa niszcząca 2–6× za mała) → AF2; L4 smukłe drewno, PVC, wełna i PVC 15×10 → AF1; L1 elementy 5×5 cm z drewna, szkła, PVC i 15×20 cm z betonu i cegły → rozjazdy L1 niżej; L11 beton i grunt → AF17. Formularze od 1 mm to AF4.
- [x] AF20. L15: opisać próg powalenia manekina z energii jako mechanikę gry, nie fizykę. Zrobione 2026-12-22: ostrzeżenie w panelu L15, opis poziomu, docs/LEVELS.md.
- [x] AF21. Tarcie w kontaktach ciał z `friction` materiałów (dziś 0,7 dla wszystkich par). Zrobione 2026-12-22: μ = √(μ₁·μ₂) (ciało × drugie ciało albo materiał terenu w punkcie styku), test ślizgu w `debris.test.ts`.

### Gruz i ciała sztywne: sklejanie, znikanie, opóźniony pęd (docs/DEBRIS-ANALYSIS.md, 2026-12-22)
Objawy zgłoszone w grze: odrzut kawałka po RPG dopiero po kilku sekundach; kawałki znikają i pojawiają się po „sklejeniu”; leżąca luźna cegła po trafieniu tylko się kruszy, bez przesunięcia; opadający element przykleja się w trakcie osuwania.

**Poprawki zachowania (teraz)**
- [x] D1. **Bez wtapiania swobodnych kawałków w pole** (`FragmentSystem.settle` → `bakeFragment`, obniżenie o 0,6 komórki). Kawałek w spoczynku zostaje uśpionym ciałem (`asleep`); trafienie (`kick`, `projectileImpulse`) go budzi i przesuwa, a kruszenie idzie w jego polu (`hitFragment`, `split`). Test: cegła 2,5 kg na podłodze po 10 s jest ciałem; po impulsie 5.56 przesuwa się o ok. 14 cm (s = v²/(2μg)). Zastępuje dawne „Czy gruz kolizyjny ma wpływ na pociski” w części dotyczącej gruzu z ciał.
- [x] D2. **Limit ciał liczy tylko ciała aktywne.**
  - Usunąć wymuszone wtapianie najstarszego kawałka z `rest > 0` w `addBody`, bo łapie kawałki w trakcie zsuwania.
  - Usunąć rozsypywanie najlżejszego kawałka w locie przy `HARD_MAX_BODIES`.
  - Ciało w ruchu nie znika nigdy, także po `MAX_AGE`.
  - Przy limicie wszystkich ciał (pamięć, rysowanie; ok. 300) w pył idą najpierw drobne uśpione kawałki daleko od gracza.

  Test: 30 ciał w locie, żadne nie znika ani nie zostaje wtopione.

  Zrobione 2026-12-22 (D1–D3): bez wtapiania, uśpienie z zapamiętaną podporą, limit 300 tylko dla uśpionych, Euler półjawny (usunięte pełzanie 4 cm/s na pochyłych stykach), tarcie + opór toczenia, zbieżność iteracji, budżet kroków 6 ms; testy `tests/debris.test.ts`, e2e „luźna cegła”. Stos 40 cegieł w grze: solver 3–4,6 ms (przed: 1–2,5 ms, ale nadmiar był wtapiany), klatki bez spowolnienia. Uśpienie stosu trwa 10–15 s (ciała na ciałach budzą się nawzajem, gdy podpora drgnie o 1 cm).
- [x] D3. **Tłumienie przy kontakcie zamiast tarcia.** Mnożniki v·0,97 i ω·0,93 na krok 1/240 s gaszą ślizg w ok. 0,14 s. Zastąpić je tarciem Coulomba (solver już je ma) i oporem toczenia. Próg spoczynku (v < 0,25 m/s) liczyć tylko dla faktycznego bezruchu. Test: klocek na równi stromszej niż arctan μ zsuwa się do końca.
- [x] D4. **Wycięcie z pola i utworzenie ciała w jednym kroku.** Dziś `detachFloating` i `detachPointsGen` usuwają węzły od razu, a ciało powstaje w `spawnQueue` dopiero po wielu klatkach; przebudowa chunka w międzyczasie pokazuje dziurę bez kawałka. Do wyboru:
  - usunięcie z pola w zadaniu tworzenia ciała;
  - blokada przebudowy chunków z oczekującym wycięciem.

  Test: w żadnej klatce węzły kawałka nie znikają jednocześnie z pola i z ciał. Dodać też pomiar opóźnienia detonacja → ciało (zgłoszenie `late` z `addFromBlast`).

  Zrobione 2026-12-22 (wariant 2): `ChunkManager.hold/release` blokuje przebudowę chunków z oczekującym wycięciem (detachFloating w plastrach, detachPointsGen paneli i audytu, detachOverloadedGen przez `onCut`), zadanie tworzenia ciała zdejmuje blokadę, gdy ciało ma siatkę; blokada wygasa po 10 s (`extreme`). Pomiar `extreme` „wybuch: opóźnienie detonacja → ciało kawałka” (OG-7V w ścianę poligonu: 1,5 s; skrócenie w D8). Test `tests/cuthold.test.ts`.
- [x] D5. **Ciało nigdy nie jest bez siatki.** Kawałek > `DEFER_MESH_CELLS` dostaje dziś pustą grupę, a siatka buduje się 4 ms na klatkę; może spaść i zostać wtopiony niewidoczny. Na teraz: do czasu siatki materiał zostaje w siatce świata (chunk nieprzebudowany, wspólne z D4). Szybsza wersja (siatka w workerze) w D8.
  Zrobione 2026-12-22: ciało czekające na siatkę (`meshPending`) stoi w miejscu i jest dla innych nieruchomą przeszkodą, a jego materiał widać w zablokowanej siatce świata; pęd od fali działa od odbioru siatki.
- [ ] D6. **Gruz i luźne przedmioty:**
  - uśpione ciała przenoszą nacisk na konstrukcję przez kontakty (`contactSink`, belki); sprawdzić stos gruzu na stropie;
  - przedmioty „luźne” z edytora i scen (cegła na podłodze) powstają jako uśpione ciała, a nie jako pole.
  Częściowo zrobione 2026-12-22: uśpiony kawałek leżący na polu oddaje ciężar m·g przez zapamiętane punkty podparcia (`restOn.pts` → `contactSink`), więc belka nie „traci” gruzu, który na niej zasnął (test `beams.test.ts` D6: bez poprawki 38% ciężaru, z nią ok. 100%). Otwarte: ciężar przez stos (kawałek na kawałku) nie schodzi niżej; analiza nośności świata (`scanSections`) nie widzi ciężaru gruzu na stropie (tylko belki z `contactSink`); luźne przedmioty z edytora: katalog nie ma takiej kategorii, trzeba zdecydować, które elementy mają być luźne.
- [x] D7. **Błąd: szyby od fali OG-7V z DLF = NaN i progiem 0 kPa** (log 2026-12-22 11:17, 11 tafli), więc pękają niezależnie od ciśnienia. Przyczyna nieznana; podejrzenie: zerowa grubość lub rozpiętość tafli z `fillPane` w `airBlastPlates` (`world/airblast.ts`).
  Zrobione 2026-12-22: przyczyna to tafla, której wszystkie węzły już pękły (gęstość 0,46 < ISO, `nodeFill` = 0): grubość 0, próg 0 Pa, pulsacja 0/0. Grubość liczona z nietkniętych węzłów, tafla bez nich jest pominięta (już rozbita), DLF spoza [0, 2] idzie do `extreme`. Test w `tests/airblast.test.ts`.

- [x] D10. **Znikające elementy i wyciek geometrii (logi 2026-12-22 15:54–15:59, port 5173).** Znalezione i poprawione:
  - wycięcie w plastrach przenosiło blokadę wstępną na wynik (`moveCutHold`), a `spawnDetached` pomijał pusty wynik (pył z 0 węzłów) bez `releaseCut`, więc blokada wisiła 10 s i chunk się nie przebudowywał; po wygaśnięciu świat zmieniał się skokiem;
  - wygasanie blokad liczyło wiek najstarszej blokady chunku i zdejmowało wszystkie naraz, także świeże: teraz każda ma własny czas (`tests/cuthold.test.ts`);
  - reset sceny w trakcie wycinania w plastrach zostawiał `genBusy` = true, więc każde następne wycięcie (panele od fali, audyt wiszących brył) czekało bez końca; wyjątek w plastrze też (`stepGen` z `try`);
  - `ChunkManager.dispose` nie zwalniał geometrii: każdy reset lub zmiana sceny zostawiał na GPU 500–700 geometrii (w logu 3256 geometrii, sterta 2,3 GB);
  - diagnostyka: notatki przy rozsypaniu ciała przez limit 300 i przy wygaśnięciu blokady, migawka z `chunksHeld` i `meshQueue`; e2e zaczyna scenariusze poza poziomami od świeżego poligonu (`freshRange`).
  Pomiar w grze (8 strzałów PG-7 z pozycji z logu): wygaśnięcia blokad 2 → 0. Otwarte: opóźnienie detonacja → ciało 1,4–3,6 s (D8/D9), limit 300 ciał (w logu 299; rozsypania teraz notowane), sterta.

- [ ] AF6b. **Osadzony pręt szerszy niż 10 cm (L2 „embedded”, stal 15×10 i 20×20: pomiar ok. 3× teoria).** Scena L2 z osadzeniem (parametr `embedCm`) zgadza się z teorią (czoło + τ_b·obwód·L_e)/A dla 10×10 (0,308/0,316 przy 10 cm, 0,162/0,164 przy 20 cm) i dla drewna i PVC. Dla szerszych prętów najgorszy jest przekrój na nieplaskim froncie odległości przy wejściu w nadproże: część kolumn bocznych kończy osadzenie przed czołem (`classifyFace`), więc przyczepność wchodzi z części obwodu. Próba „kolumna wewnętrzna też idzie dalej” pogorszyła wynik (0,81 zamiast 0,08: kolumny wolnego pręta docierały do czoła). Do zrobienia: liczyć nośność zakotwienia raz dla całego osadzonego elementu (obwód × L_e z pola), a nie per kolumna przekroju.

- [x] W1. **Zasięg spękań po wybuchu (plan 2, punkt 1, 2026-12-22).** Etap fali powierzchniowej: ciśnienie odbite vs wytrzymałość na ściskanie zamiast energii pękania warstwy przy rozciąganiu (docs/BALLISTICS.md „Fala powierzchniowa”). PG-7 w pełny mur: uszkodzenie > 50% do ok. 1 m zamiast 1,5–2 m w całej kuli (170 tys. → ok. 2 tys. komórek mocno uszkodzonych). Otwarte: (a) ładunek PG-7V (85 mm) w `warheads.json` ma energię ładunku PG-7VL (730 g); masy ładunku PG-7V nie znalazłem w dostępnych źródłach; (b) luźne cegły na krawędzi wyłomu nie odpadają (wcześniej dawał je za duży zasięg spękań); (c) panele przy strzale obok okna lub drzwi: fala wchodzi do środka i może łamać ściany wewnętrzne i strop, co jest fizycznie możliwe, ale wymaga sprawdzenia w grze (punkt 4 planu).

- [~] W2. **Solver ciał (plan 2, punkt 2, 2026-12-22).** Zrobione: wspólny solver kontaktów wszystkich aktywnych ciał z warm startem, budzenie uśpionych własnymi próbkami, 512 próbek, bez losowego obrotu startowego (docs/MATERIALS.md „Solver kontaktów”). Pomiary (`tests/solver.test.ts`, skrypty w scratchpadzie): stos 10 cegieł: stary przewracał się w 2 s, nowy stoi (dryf wierzchu 10,7 mm, pochylenie ok. 1°); cegła na cegle pod stałą siłą 0,4 g: 0 mm poślizgu w obu (wcześniejszy pomiar 9 mm był błędem pomiaru); sterta 30 cegieł + ściana 2,25 t: stary przepychał ścianę przez cegły do ziemi, nowy trzyma ją na cegłach; koszt klatki STOS: mediana 0,02 ms (stary 0,07). Otwarte: (a) [zrobione w W5] ciężkie na lekkich: ściana 2,25 t na 4–9 cegłach kołysze się (ω 0,05–0,15 rad/s) i nie zasypia, cegły pod nią wyciskane z ok. 0,5 m/s; shock propagation (Guendelman 2003) w wersji prędkościowej wyrzucała ścianę z 5 m/s (sztuczny obrót lekkiej cegły przenosił się na ścianę), wycofana; do sprawdzenia: shock propagation z zerowaniem prędkości niższego ciała w punkcie, więcej iteracji tylko dla par o dużym stosunku mas, albo zgniatanie cegły pod naciskiem (punkt 3); (b) pochylenie stosu ok. 1° ze źródła innego niż normalne kontaktu (normalna z obu powierzchni ważona płaskością nic nie zmieniła, wycofana).

- [x] W3. **Udar ciężkiego ciała na podparte lekkie (plan 2, punkt 3, 2026-12-22).** Masa podłoża dla podpartego ciała uderzonego z góry, kruszenie tylko słabszej strony, siła hamowania ograniczona wytrzymałością drugiego ciała (docs/MATERIALS.md „Udar”). Płyta 1,9 t na cegłę: energia 13,8 J → ok. 5 kJ, płyta zachowuje > 97% masy. Otwarte: sztuczne udary od odłamków wyciskanych spod ciężkiego ciała (W2a).

- [x] W4. **Przewrócenie zarysowanej ściany falą (plan 2, punkt 4, 2026-12-22).** Sesja w Chrome: po W1 sam wybuch PG-7 jest mały (3138 komórek), ale fala w powietrzu zrywała 6 paneli (191 tys. komórek). Ściana krucha bez zbrojenia przewraca się dopiero od impulsu m·√(g·t) (`rockingCollapseImpulse`, docs/BALLISTICS.md). Po zmianie: 2 panele (98 tys. komórek). Poziom L12 i testy airload/connection zaktualizowane (dach unosi się z otworem 7,5 m² zamiast 2,25 m²). Otwarte: (a) pierwszy strzał w sesji dał temu samemu panelowi 196 kPa, kolejne 2,3 MPa (inna droga fali, niewyjaśnione); (b) nacisk z góry (strop) zwiększa impuls przewrócenia, pominięty; (c) ściana 20 cm w 1,5 m od ładunku 0,7 kg wylatuje w całości, a w rzeczywistości raczej rozpada się na części.

- [x] W5. **Ciężkie ciało na lekkich (otwarte W2a, 2026-12-22).** Sprzężenie jednostronne z podpartym ciałem pod spodem, kontakty wyprzedzające, korekta wnikania par w solverze, przenoszenie nacisku do pomiaru belek, próbki wyciętych kawałków na powierzchni (docs/MATERIALS.md „Solver kontaktów”). Ściana 2,25 t na 4 i 9 cegłach: zasypia po 0,52 s (wcześniej nigdy), cegły bez ruchu (wcześniej wyciskane z 0,5–0,8 m/s). Test `tests/solver.test.ts` (W5). Poprawka po logach (wieczór): sprzężenie jednostronne tylko z podporą w spoczynku i limit warm startu (gruz po PG-7 rozpędzał się do 80–100 m/s, 800 rad/s); test pełnego łańcucha `tests/house-blast.test.ts`, e2e oblewa scenariusz z ekstremum prędkości ciała.

- [x] W6. **Panel wylatuje w częściach, ciśnienie średnie z lica (otwarte W4, 2026-12-22).** Linie załomów Johansena (`yieldLinePieces`, 4 części), ciśnienie średnie z 5 punktów lica zamiast jednego promienia (196 kPa / 2,3 MPa → 1,26 MPa). Chrome: PG-7 w domek, dach i ściany stoją, ściana 20 cm w 1,5 m wylatuje w 4 częściach. Nacisk z góry w kryterium przewrócenia świadomie pominięty (dach domku ok. 5% ciężaru ściany).
- [x] E2E-K. **Porażki e2e zależne od kolejności (L12, L6, L1; 2026-12-23).** Pełny przebieg po poprawkach 29/31 (L1, L6, L12 zaliczone; reszta: W1b, E2E-S). L6: dodatkowo ekstremum ω liczone z promienia obejmującego zamiast prędkości punktów (pręt kręcący się wokół własnej osi), poprawione w `checkExtremes`. Przyczyny znalezione: (1) przeglądarka wstrzymuje klatki okna w tle (w dzienniku przerwy 17–396 s, karta „visible”), a e2e czekało zegarem ściennym: L1 200 kg „trzyma, brak ciał”. Teraz `sleep` e2e liczy czas gry (`advanceGameClock` w `main.ts`), limit 180 s bez klatek. (2) Udar rozpatrywany po klatce zamiast w kroku: przy 30 Hz słup L6 nie pękał, a przy innych tempach ω do 90 rad/s (ekstrema). Poprawione w `fragments.ts` (test `impact`). (3) L12 „pęka 2”: ten sam panel zgłoszony dwa razy w jednej analizie; poprawka obronna: przed oceną grupa musi mieć materiał w ≥ połowie przebiegów (panel wycięty przez grę w trakcie analizy odpada), wynik bez zmian pola identyczny. Bez gry duplikatu nie udało się odtworzyć (60 opóźnień wycięcia), więc przyczyna (3) niepotwierdzona; do sprawdzenia pełnym przebiegiem e2e.
- [ ] E2E-S. **Szyba pancerna, trzy trafienia: w grze trzeci strzał 5.56 czasem przebija pakiet (2026-12-23).** Bez gry pakiet zatrzymuje wszystkie trzy dla 12 ziaren (test `presets`). W grze (losowe ziarno strzału) przy powtórzeniach na jednej stronie: f6362ea 1/4 zaliczone, HEAD 1/2; wejście drugiego/trzeciego strzału bywa od razu w poliwęglan (przednie szkło usunięte pęknięciami pierwszego trafienia, `shatterCracks`). Znaleziona i poprawiona część: odbudowa presetów nie czyściła pola uszkodzeń (`emptyBox` zeruje teraz `damage` i `heat`; e2e woła `resetPresets`). Reszta niewyjaśniona: odrywanie wysp po trafieniu to tylko 17 węzłów (nie to); do sprawdzenia: różnica toru w grze (świat złożony z ciałami, `maxTime` 0,5 s) kontra test.
- [ ] LOG-P. **Nowe logi z e2e (2026-12-23): przenikanie i energia z niczego.** (a) ciało 5 kg leży z 13–14 z 78 próbek w pełni w terenie przez 0,9 s (korekta wnikania go nie wypycha: sprawdzić próbki bez gradientu i limit `MAX_CORRECTION`); (b) ~~ciało 122,7 kg (promień 0,21 m) zyskuje 9–20 J przy 11–19 stykach i v ≈ 0,3 m/s (pompowanie solvera kontaktów)~~ naprawione 2026-12-23: kostka stoiska BELKI na złamanej desce, sprzężenie jednostronne niespójne w parze ciał (zrzut z gry, `pairLower`); (c) tempo symulacji przy spadku 0,2–0,7 przy wielu ciałach (budżet kroków 6 ms: zwolnione tempo zamiast utraty klatek; decyzja projektowa).
- [~] LOG-H. **Dom na ulicy podniesiony w całości jednym strzałem PG-7 w środku (logs/ 2026-12-23 19:09, plan w 4 krokach).** (1) ✅ zrzut do odtworzenia zapisuje zawias z początku klatki i grupę do 250 ciał (test w `plastic.test.ts`); (3) ✅ przyczyna oderwania całego dachu: analiza paneli nie widziała warstwy dachu pochyłego (przęsło 0,03 m), więc dach 5,4 t odlatywał jako jedna bryła po zerwaniu połączeń; teraz pęka od zginania na części (`airload.test.ts`, docs/BALLISTICS.md „Dach pochyły jako płyta”). Bez gry (`tools/streetsim.ts`, te same 2 detonacje) nie powstaje już ani bryła 5,4 t, ani skorupa domu na zawiasie. (2) ✅ skok impulsu (w grze 19:48: 4,6·10¹⁸ N·s, +15 MJ, dom 10,3 t i belka 172 kg): ciało budzone w pętli kroku po przygotowaniu styków sąsiada (masa efektywna jak nieruchome, impulsy jak ruchome); poprawione (osobny przebieg uśpionych, `oLive` w styku), test na zrzucie z gry. (3b) otwarte: w tej samej sesji skorupa domu 10,3 t oderwała się w całości jako ciało swobodne po 3 strzałach PG-7 nisko w ściany (16,83/0,49/1,87; 16,71/0,95/0,59; 14,49/1,24/2,04); `tools/streetsim.ts` tego nie odtwarza (rozjazd z grą już po pierwszym strzale: inne panele pękają). Dodany raport oderwania dużej bryły (`logs/*-detach.json`, `tools/detach-report.ts`). ✅ 2026-12-23: powtórzone w grze, 2 raporty (dom z cegieł 10,8 t i dom z bali 6 t, oba mają drogę do gruntu, oba odcięte jako bryła na zawiasie przez `scanSections` przy stosunku 0,45–0,52). Przyczyny w modelu przekroju: (a) pierścień ścian liczony jako prostokąt (Z = A·h/6 z obwiedni), więc mimośród 1,1 m dawał rozciąganie na styku ściana–płyta (wytrzymałość łącznika 10 kPa); (b) normalna frontu przechylona o 35° na poziomym styku drewno–beton dawała poślizg. Poprawione we wspólnym modelu: współczynnik kształtu z rozkładu materiału z osobnym włóknem rozciąganym i ściskanym oraz płaszczyzna lic na styku dwóch materiałów (docs/MATERIALS.md). Testy na wycinkach pola z raportów (`section-shape.test.ts`); streetsim z detonacjami z logu: żaden dom się nie odrywa. Skutki uboczne: belka zbrojona (krater od spodu) beton 1,10 zamiast 1,6 (nadal pęka); L1 cegła 15×20 (front ukośny) 0,32 wobec teorii 0,48 dopisana do znanych luk (wcześniej 0,36). (4) opóźnienie następstw 11 s (kolejka > 1000 etapów): zmierzone (docs/TEST-RESULTS.md 2026-12-23): okno wycięcia dachu dzielone na 2 × 218 plastrów po ok. 10 ms, każdy zalewa dom od nowa do gruntu (7,4 s obliczeń wobec 0,46 s naraz); czeka na decyzję (pamięć „podparty” wspólna dla plastrów jednego okna i plastry wg czasu zamiast objętości).
- [ ] LOG-E. **Rozbieganie solvera do 10¹² m/s i ściana 468 kg odlatująca z 60 m/s, 65 rad/s (logs/ 2026-12-23 13:33, 17:21, 17:22, 17:23).** Poprawione, co znalezione: sprężyna zawiasu całkowana niejawnie (jawny Euler rozbiegał się przy √(k/I)·dt > 2; w testach do 1,5); ubytek materiału bez oddzielenia części przelicza masę i bezwładność. Nieznalezione: ścieżka, która zmienia ω ponad bezpiecznik 800 rad/s po kroku (skok był już przed udarem w kroku, 02646bb). Dodana diagnostyka: „prędkość ponad bezpiecznikiem kroku” z `lastWrite` i `stepsThisFrame`, bilans energii ciała (`injectedJ`, `correctionJ`, `othersLostJ`). Następny log wskaże przyczynę; zamknąć po analizie. 2026-12-23 19:45: ściana 514 kg na gruzie zyskała 9,8 MJ w jednym kroku przy 12 stykach (fala dała jej 1,4 m/s, kawałkowi gruzu obok 46 m/s); dodany zrzut do odtworzenia (`tools/replay.ts`): następne ekstremum w grze daje plik, z którego klatkę da się powtórzyć bez gry.
- [ ] W1b. **Krater od W1 za duży (2026-12-23, e2e L11):** 0,4 kg TNT przy betonie usuwa 38,7 l (przed W1 7,1 l; literatura: kilka litrów). Kruszenie lica przy p_r ≥ f_c z zanikiem ciśnienia w głąb exp(−x/0,25 m) sięga ok. 0,6 m. Do zrobienia trybem physics-task: zanik naprężeń w głąb z literatury (fala sferyczna w ciele stałym), test z wymiarami krateru ładunku przyłożonego (np. UFC 3-340-02 rozdz. 4, McVay 1988).
- [x] W6d. **Poprawki po zgłoszeniu (2026-12-23): ekstrema gruzu, ściana EU.** (1) Limit prędkości korekty wnikania 0,3 m/s na ciało (seria PG-7 w gruz EU: 80–100 m/s, w grze 2,7e7 m/s; `tests/rubble-shots.test.ts`). (2) Ściana EU: otwór kończy przęsło (wspornik), zrywają się tylko przęsła przy wyłomie, wycinanie tylko grubości warstwy (zostaje 86% ściany zamiast 39%; docs/BALLISTICS.md „Panel z żebrami po wyłomie”). (3) Drzwi stalowe: panel tylko z materiału ciągłego, materiał decydujący wg udziału w nośności. (4) Wykrywanie ciała „wiszącego w powietrzu” liczy też styki należące do innych ciał (`pressedAt`; hipoteza: duże ciało o rzadkich próbkach leżące na cegle, niepotwierdzona odtworzeniem). Wiszący dach po serii strzałów w domek: fałszywy alarm audytu (`hangingComponents` nie traktował dolnej ściany okna jako połączenia z materiałem poza oknem, więc dach z górą ścian, stojących poniżej okna, był wycinany jako spadające ciało; odtworzone serią strzałów z logu 2026-12-23 08:51, poprawione). (5) Granica obrotu płyt ciągliwych: odpowiedź sprężysto-plastyczna, `blastRotationDeg` (beton 10° PDC-TR-06-08, stal 12° UFC 3-340-02). (6) Analiza paneli: odczyt próbek bez alokacji, przerwania co 60 tys. odczytów (1217 → 477 ms, krok 11 ms po rozgrzaniu). Promienie przez ciała z kulą otaczającą (osłanianie fali 14,6 → 9,5 ms przy 31 ciałach). Analiza przekrojów po udarze ciał w plastrach po 3 ms (najgorsza klatka ciał 100 → 45 ms w odtworzeniu). `pickSamples` w kubełkach (11,6 → 1,7 ms; kruszenie i podział ciała 12–19 ms). Ugięcie trwałe płyt ciągliwych w polu (`bends` + `warp`). Otwarte: solver kontaktów przy kilkunastu ruchomych ciałach.
- [x] W6c. **Poprawka po zgłoszeniu (2026-12-22, noc): spadek wydajności, lewitacja przez dach, sterta bez spoczynku.** Analiza paneli 13× tańsza (lico tylne leniwie, trasy za krawędziami raz na panel, całkowanie bez obciążenia po fazie dodatniej, pomieszczenia przyrostowo; docs/BALLISTICS.md „Koszt analizy paneli”); korekta wnikania ciało–ciało split impulse, normalna wnętrza terenu wg strony ciała, podpora nieruchoma bez cyklu (`restsOn`) (docs/MATERIALS.md). Testy: `solver` (strop), `house-blast` (uspokojenie). Otwarte: (a) najdłuższy krok analizy paneli ok. 30 ms (pierwszy panel przy ładunku), ponad budżet 8,3 ms; (b) po 12 s ok. 1/3 ciał sterty nie śpi (energia ≈ 0, ale budzone przez sąsiadów); (c) Chrome; (d) ściana EU kruszy się w całości, dach „w kopertę” (pytanie użytkownika, przyczyny niesprawdzone).
- [x] W6b. **Poprawka po zgłoszeniu (2026-12-22, wieczór): PG-7 w ścianę USA łamał sąsiednie ściany, stal pękała „w kopertę”.** Obciążenie panelu z obu lic z czasem dojścia fali (UFC 3-340-02 2-15), tylko faza dodatnia, żebra i podparte krawędzie, ortotropia (Johansen), stal nie odrywa się ze zginania, kolejność płyta/połączenie w czasie; podział na części wg materiału (docs/BALLISTICS.md). Test `tests/house-blast.test.ts` (linia ścian). Otwarte: (a) wolnostojąca ściana oparta tylko na gruncie liczona jak płyta na obwodzie zamiast wspornika; (b) trwałe ugięcie stali nie jest widoczne (płyta stoi bez zmian); (c) sprawdzenie w Chrome.

**Optymalizacja (później, na polecenie użytkownika)**
- [ ] LOG-T1. **Dach przenika przez ścianę (test w grze 2026-12-23 22:05–22:14, ulica, PG-7; uwaga użytkownika).** Prawdopodobna przyczyna (niepotwierdzona powtórką): duże ciało ma najwyżej 512 próbek styku (`MAX_SAMPLES` w `world/detach.ts`, `pickSamples`); na bryle wielkości domu (11,3 t, 4,3 t) to jedna próbka co ok. 0,5 m, a ściana 25 cm mieści się między próbkami (teren i inne ciała sprawdzamy tylko w próbkach). Detektor przenikania tego nie widzi: liczy tylko próbki w pełni wewnątrz (`deepMaxT`/`deepMaxB`) i pomija ciała na zawiasie i uśpione (`checkEnergy` w `fragments.ts`). Ślad pośredni: „energia z niczego” na dużych ciałach (dom 11,3 t: +184 J od styku z terenem o normalnej w dół, −0,83; ciała 4,3 t: 660–1340 J), czyli nagłe wypychanie, gdy ściana trafi w próbkę. Zrzuty: `logs/crash-2026-12-23T21-06-29-861Z-167-replay.json`, `…21-14-09-593Z-114-replay.json` (`tools/replay.ts --order asc`). Do zrobienia: liczba próbek z gęstości powierzchni (odstęp ≤ najcieńszy element, ok. 2 komórki) zamiast stałego limitu, albo styk ściana–ciało sprawdzany z obu stron (próbki pola przy powierzchni ciała); detektor przenikania także dla zawiasów i z próbkami pola w ciele.
- [ ] LOG-T2. **Bryła domu nadal odcinana analizą przekrojów mimo podparcia (ten sam test).** Po poprawce modułu przekroju (7432876): 21:06 górna część domu z dachem 11,3 t na zawiasie przy stosunku 0,21 (przekrój 430 × 300 cm, rozciąganie 0,04 wobec 0,19 MPa, środek [18,79; 1,84; 2,36]); 21:13 bryła 4,3 t przy 0,36. Obie mają drogę do gruntu (raport: 36 tys. par styku). Nie odtwarza się na polu z raportu (ok. 150 okien analizy po całym domu: brak przekroju ≥ 2 t). Hipoteza: `detachOverloadedGen`/`scanSectionsGen` liczy w plastrach przez wiele klatek (kolejka 617–870 etapów, wycięcie ok. 3 s po starcie), a pole w tym czasie się zmienia (wylatują panele), więc wycięcie używa przekroju ze starszego stanu; masa z analizy 10 810 kg wobec 11 285 kg wyciętych. Do zrobienia najpierw w logu: w raporcie oderwania okno analizy, czas jej startu i licznik zmian pola w oknie między startem a wycięciem (albo wycinek pola z chwili startu); potem poprawka (np. ponowne sprawdzenie przekroju na bieżącym polu przed wycięciem). ✅ 2026-12-23 logi: raport ma `analysis` (okno, zasięg, czas od startu, plastry, zmiany pola w obszarze i na bryle z `FieldEditLog`), `tools/detach-report.ts` powtarza analizę w tym samym oknie i rozstrzyga „odtworzony / nie odtworzony”. Pełnej kopii pola ze startu nie zapisujemy (obszar z zasięgiem 4 m to do kilkudziesięciu MB na zadanie). Test w grze 2026-12-23 21:41–21:44 UTC: 3 wycięcia z analizy przeciążeń ≥ 1 t. **(a)** 1017 kg i 7243 kg: nie odtwarzają się na polu z chwili wycięcia, w trakcie analizy (2,1 s / 55 plastrów; 5,1 s / 78 plastrów) pole w obszarze zmieniło się 35 i 46 razy, także na samej bryle: wycięcie z wyniku policzonego na starszym stanie pola (hipoteza potwierdzona). **(b)** 4872 kg (`crash-2026-12-23T21-43-43-321Z-*-detach.json`, bez zmian pola w trakcie): odtwarza się. Kawałek to dolna część domu stojąca całym spodem na fundamencie (bloki kawałka od odległości 1 w górę), przekrój to front odległości 0, a pionowa część tego frontu leży na granicy zasięgu zalewania (x ≈ 19,4 m = okno + 80 bloków): bloki za granicą są uznane za podporę, więc dom wygląda jak wspornik z tej sztucznej ściany (mimośród 1,66 m, stosunek 0,28 → zawias). Do poprawki: front odległości 0 przy granicy zasięgu (albo kawałek leżący na podporze) nie jest wspornikiem. ✅ 2026-12-23 poprawka (czeka na test w grze): **(a)** `detachOverloadedGen` przed każdym wycięciem pyta `StaleCheck.changed()` (zmiany materiału w obszarze analizy z `FieldEditLog` od startu skanu); gdy pole się zmieniło, liczy przekroje od nowa na bieżącym polu, po `OVERLOAD_MAX_RESCANS` (3) rezygnuje, a `main.ts` ponawia zadanie za 0,5 s (okruszek „analiza przeciążeń: … liczone od nowa”, w raporcie `analysis.rescans`). **(b)** płat oparcia w `scanSections` (docs/MATERIALS.md „Kawałek oparty na płacie”): przypadek 4872 kg już nie odcina się. Testy: `section-shape` (fixture + kontrola), `detach` („analiza przeciążeń na zmieniającym się polu”). Test w grze 2026-12-23 22:02–22:05 UTC wykonał jeszcze stary kod (raport bez `rescans`, 1129 kg przy 94 zmianach pola w trakcie analizy, na polu z chwili wycięcia nie odtwarza się); dodane wykrywanie starego kodu w karcie (`codeCheck`), czeka na powtórkę. Powtórka 22:06–22:12 UTC (bieżący kod, `codeCheck` ok): żadnego wycięcia domu z analizy przeciążeń; duże bryły to panele fali (1295, 2953 kg) i 3333 kg bez żadnego styku z resztą po ~140 s ostrzału (`findFloating`, prawdziwie oderwana). Ale analiza liczy od nowa często: 10 analiz z ponownym liczeniem, 8 z nich porzucone po 3 razach i ponowione. Obszar sprawdzania (okno ± 4 m) obejmuje sąsiednie ściany, więc każda zmiana w pobliżu unieważnia wynik. Do rozważenia (LOG-T2b): unieważniać tylko zmiany na zalanej konstrukcji albo na kawałku i jego przekroju, żeby odrywanie przy ciągłym ostrzale nie czekało. ✅ 2026-12-23 LOG-T2b: `StaleCheck.changed(b)` pyta tylko o obwiednię kawałka do wycięcia + 4 komórki (przekrój), od startu ostatniego skanu (`restart`); test `detach` („pytanie dotyczy tylko kawałka z przekrojem”). Czeka na test w grze (okruszki „liczone od nowa”: mniej porzuceń).
- [ ] LOG-T3. **Wybuch w oderwanym kawałku jest uboższy i wolniejszy niż w tym samym materiale w polu (uwaga użytkownika, 2026-12-23).** Dwie osobne drogi, wbrew zasadzie jednego modelu: w polu `BlastJob` liczy się od razu w pętli `blasts` (krater rośnie co klatkę), potem `finishBlast` + `releaseFloating` (gruz `debris.burst`, chmura pyłu z materiału, `crumbleThin`, analiza przeciążeń, audyt wiszących). W ciele (`FragmentSystem.blast`) zadanie idzie na koniec wspólnej kolejki `work` (w logach 617–870 etapów, budżet 3–6 ms na klatkę), liczy się w plastrach po 4 ms (`BODY_BLAST_SLICE_MS`) i nic nie widać do końca marszu promieni; potem tylko `split` (rozłączne części) i przebudowa siatki (1–3 klatki w workerze). Brakuje: gruzu, pyłu, kruszenia cienkich resztek, przeciążeń (części na cienkich szyjkach nie odpadają, bez zawiasów), pęknięcia z pola uszkodzeń niczego nie zmieniają (brak analizy przekrojów w ciele), brak `sourceRadiusM` (inny kształt krateru). Pęd całej bryły (`applyBlastImpulse`) idzie przed zniszczeniem: bryła odlatuje w całości, a pęka później. Niesprawdzone: strumień kumulacyjny w ciele. Brak miary czasu wybuchu w ciele w logach (dopisać `extreme`/`note`). Do zrobienia: ten sam przebieg następstw dla pola ciała co dla pola świata, poza wspólną kolejką.
- [ ] LOG-T4. **Wydajność w tym samym teście.** Opóźnienie detonacja → ciało kawałka do 4,5 s; zmiany świata widoczne późno (`late`: audyt wiszących do 13,7 s, zawias do 7,5 s, swobodny kawałek do 5,1 s, kruszenie do 2,9 s); tempo symulacji przy spadku 0,36–0,7; sterta 1,5–1,68 GB, skoki ok. +500 MB/s; najdłuższe etapy: przebudowa chunków 1,1 s (reszta poza kodem gry), pociski 645 ms, ciała sztywne 427 ms, trafienie 368 ms. Wiąże się z D8/D9 i LOG-H (4).
- [ ] LOG-T5. **Drobne z tego testu.** (a) ciało 4,3 kg nieruchome w powietrzu > 1,5 s w (14,36; 3,8; 2,78); (b) po wybuchu 27 węzłów bez połączenia z gruntem (siatka bezpieczeństwa audytu); (c) ✅ 2026-12-23 błąd diagnostyki: raport `frame` miał ujemną „resztę” (do −460 ms), bo etap zagnieżdżony w innym `guard` doliczał się dwa razy; teraz bilans klatki liczy tylko etapy najwyższego poziomu (test `crashlog`); (d) nowe przypadki LOG-P: kawałki 1,7–5,3 kg w terenie lub w ciałach 94–1290 kg przez 0,25–2,2 s (ulica i poligon).
- [~] D8. Skrócenie opóźnienia pędu od wybuchu (część B planu, 2026-12-22). Zrobione:
  - siatka ciała w workerach chunków (`FragmentSystem.meshRemote`, `ChunkManager.meshRemote`, klucze ujemne): ciało jest symulowane od razu (pęd przy dodaniu), siatka dochodzi w 1–3 klatki, blokada chunku trzyma materiał w starym miejscu do jej przyjścia (`whenMeshed` czeka na `meshArriving`); `remesh` też w workerach (stara siatka do podmiany);
  - analiza paneli startuje w chwili detonacji, równolegle z szybami (otwory podawane przez `setOpenings` przed przebiegiem pomieszczeń);
  - panele zgłaszane przez analizę idą od razu, nie po jej końcu; ocena od najbliższego ładunku; dwa przebiegi (bliski zasięg: > 20 kPa + 2 m, potem pełny bez paneli już ocenionych).
  - Pomiar w grze (PG-7 w domek, `__game.spawnDelays`): przed 2,6 s (mediana, ciała z paneli), siatki w workerach 1,1–1,2 s, panele od razu 0,43–1,2 s, po dwóch przebiegach 0,44–0,93 s. **Cel 0,3 s nieosiągnięty.** Reszta czasu: bliski przebieg analizy paneli dostaje 4 ms na klatkę przy klatkach 18–25 ms w trakcie wybuchu (ok. 0,4 s), plus wycięcie w plastrach. Dalej: analiza paneli i wycięcie w workerze (B2) albo większy budżet „chwili wybuchu” (D9, decyzja).
  - 2026-12-23: trzeci, najbliższy przebieg zbierania paneli (3 m, `NEAREST_PASS_M`) przed bliskim (dla PG-7 9 m): zbieranie przebiegów materiału w 9 m to 90–150 ms obliczeń przed oceną pierwszego panelu. Pierwszy pękający panel (pomiar bez gry, 4 ms na klatkę, poligon, PG-7): 15–19 klatek (0,25–0,32 s) → 3–5 klatek (0,05–0,08 s); łączny koszt analizy bez zmian (~400 ms), wynik końcowy identyczny co do bajtu (10 wybuchów, posortowane panele i ślad). Test `airload` „kolejność pracy analizy paneli (D8)”. Opóźnienie w grze (detonacja → ciało) jeszcze niezmierzone po tej zmianie.
  Otwarte jak wcześniej: odrywanie przed kruszeniem resztek; analiza przeciążeń okna wybuchu bez `OVERLOAD_DELAY_MS`.
- [ ] D9. **Decyzja użytkownika:** budżet „chwili wybuchu” (ok. 0,3 s po detonacji, następstwa 20–25 ms na klatkę zamiast ok. 12 ms) kontra cel 8,3 ms. Docelowo `detachFloating`, `hangingComponents` i `scanSections` w workerze (patrz B2 w „Wydajność i pamięć”).

### Nośność, udar, ciała (sprzed audytu)
- [ ] Skrócenie słupa przy zgniataniu (przesuwanie węzłów górnej części zamiast odcinania kawałka) i podparcie całą powierzchnią styku zamiast kilku próbek.
- [ ] Poślizg po skośnym pęknięciu (dziś przekroje to tylko fronty osiowe w `scanSections`).
- [ ] Udar pocisk–ciało (dziś tylko zderzenia ciał).
- [ ] Płyta (dach, strop) na pierścieniu ścian jako rozpiętość 2D (przypadek grawitacji w `AirPanelJob`); ścinanie i przebicie płyty.
- [~] Rury i pręty okrągłe: Z z rzeczywistego momentu bezwładności. 2026-12-23: rura zgodna (współczynnik kształtu z rozkładu materiału, L1 ±14%); pręt okrągły 10 cm nadal −31% (front ukośny), 20 cm zgodny. Dwie próby wycofane, bo fronty odległości (metryka Manhattan) tną smukłe elementy ukośnie. Potrzebne: front przekroju wzdłuż osi elementu i moduł liczony osobno dla spójnych składowych przekroju; czynnik kształtu: rura ≈ 1,5, pręt ≈ 0,75 względem A·h/6.
- [ ] Zerwanie przegubu stali przy f_u dopiero po wyczerpaniu rotacji (dziś `maxBendRad`), pęknięcie szyjki (patrz też AF12).
- [ ] Dowolne powierzchnie cięcia zamiast jednego frontu odległości.
- [ ] Niezweryfikowane stałe: `K = 1` (wyboczenie), `MEMBER_END_AREA_RATIO = 2` (koniec członka; L4 zgodne z teorią dla klocka 40 cm na słupie 5–15 cm). `DAMAGE_ZONE_BLOCKS` usunięta w AF2.
- [ ] `beams.ts` (deska na podporach) kontra wspólny model: belka deski liczona osobno; obciążenie od kostki leżącej na kostce, belki spoza sceny, obciążenie rozłożone.
- [ ] Kalibracja zawiasów (omega, holdMPa, yieldMPa) na wrażenie z gry; zawias ciągliwy bez testu wizualnego.
- [ ] Łańcuch: przenoszenie obciążenia i obracające się ogniwa (dziś ciężar niesie lina).
- [ ] Logi `extreme`: prędkość kątowa małych kawałków do ok. 100–650 rad/s po kilku kontaktach (artefakt solvera; skok ω w kontakcie ciało–ciało); kawałki 1–5 kg po 17–40 m/s od ładunku (do oceny).
- [ ] Pocisk nie oddaje pędu ciałom przez rykoszet od ciała w drugim ciele; fala w powietrzu nie przewraca lekkich ciał (tylko szyby).
- [ ] Węzły z materiałem 0 po wybuchu: przyczyna i test (dziś łatka `matByIdx` w `spawnDetached`).
- [ ] Po `detachOverloaded` uruchamiać `detachFloating` na sumie `bounds` wyników (audyt dziś wycina 3–15 brył po wybuchu w domek).
- [ ] 1-komórkowe skórki tynku po cięciu paneli.

### Balistyka i wybuch (sprzed audytu)
- [ ] Samozniszczenie rakiety po dystansie.
- [ ] Rozwarstwienie szyby pancernej (świadomie niemodelowane; okno kalibracji wąskie z natury); drzwi wyrywane z zawiasów wybuchem.
- [ ] Rozmieszczenie wybrzuszeń i odprysków dla ukośnych trafień (dziś zakłada prostą ścianę).
- [ ] Testy: rozrzut statystyczny broni w grze (dziś rozrzut MOA to tylko teoria w L9).

### Poziomy testowe: rozjazdy z kontroli końcowej K (otwarte)
Pozostałe punkty listy K są w AF2, AF4, AF17 i AF19 albo zostały naprawione.
- [ ] `evalSpan` pomija przekrój pod pojedynczym środkowym klockiem (L3 używa dwóch klocków z odstępem ≥ 6 komórek).
- [ ] Normalna przekroju przy ścianie odchylona o ok. 27°, więc pionowe słoje słabo osłabiają wspornik (L1). Ten sam front przy licu: dla elementu 15×20 cm z betonu i cegły normalna odchylona o 37°, pomiar 0,65× teorii; dla elementu 5×5 cm (drewno, szkło, PVC) front obejmuje beton kieszeni ściany, pomiar 1,3–3,8× teorii (`tests/levels-l1.test.ts`, lista znanych).
- [ ] **Wydajność wybuchu PG-7 po AF16:** 4 MJ niszczy ok. 2× więcej (krater 11 tys. węzłów, 4 panele, 3 kawałki do 1 t); w grze najgorsza klatka 106 ms zamiast 63 ms, front wybuchu 93 klatki zamiast 35. Etapy następstw (wycięcie paneli, `addFromBlast`) są pojedynczo w budżecie, ale trafiają do tych samych klatek; do rozłożenia w czasie razem z D8–D9.
- [ ] **Test czasowy `detach.test.ts` „duże podparte bryły”** (`findFloating` < 250 ms) zawodzi przy pełnym `npm test` (2 z 6 przebiegów 2026-12-22, 3–9 s pod obciążeniem), osobno przechodzi. Do zamiany na licznik odwiedzonych węzłów zamiast czasu.
- [ ] **Izolacja scenariuszy e2e:** pełny `window.__e2e.run()` po 2026-12-22 daje 28/31; „szyba pancerna: trzy trafienia”, „drewno w ogniu” i „L6 upuszczanie” przechodzą osobno na świeżej scenie, a w przebiegu zależą od stanu po poprzednich (przestrzeliny w tej samej tafli, ciała, kolejki). Każdy scenariusz powinien zaczynać od resetu swojej sceny.
- [ ] **Dach z desek jako lity materiał** (stoisko DACH, `tests/roof.test.ts` `it.fails`): deski 5 cm wysunięte 4 m w poprzek włókien w rzeczywistości nie mają ciągłości (osobne deski) i dach odpada; w polu to lity materiał z rozciąganiem w poprzek włókien 2,5 MPa (stosunek 0,68). Potrzebna reprezentacja styku deska–deska (np. `connections.json` między pasami desek albo słoje „deskowanie”). Do AF2 test przechodził dzięki założonemu osłabieniu.
- [ ] L1: przemiatanie mas klockiem z materiału elementu: dla PVC 1,3–4 t to wieża wysoka na metry (pomiar nie dotyczy już wspornika). Klocek stalowy jak w L3/L4 (sprawdzić styk klocek–element przy masie wiszącej z L5).
- [ ] Zwęglenie drewna ma rozdzielczość 2,5 cm ≈ 38 min (L13).
- [ ] Ścinanie pionowego styku: brak analizy (L7 „ścinanie”).
- [ ] Obliczenie wykresów poziomów jest synchroniczne (L12 ok. 3 s, L13 4–10 s): przenieść do workera.
- [ ] Wynik „pękło” po upadku trudno odczytać z pola (kawałki się wtapiają). e2e porównuje analizę żywą z bezgłową.

### Wydajność i pamięć
- [ ] B2: wydajność po wybuchu, cel ≤ 9 ms na klatkę (stan: po TBG-7V najgorsza ok. 122 ms; wcześniej mierzono też ok. 250 ms). Winni:
  - solver ciał (do ok. 190 ms przy nagłym przyroście ciał);
  - tworzenie kawałka (ok. 56 ms);
  - `addFromBlast` (11–30 ms na kawałek);
  - `snapshotChunk` w głównym wątku;
  - `auditRegion`, `hangingComponents` i `detachFloating` do pocięcia na plastry.

  Pomysły: plasterkowanie solvera, szybsze kopiowanie wycinków, `blastShield` z cache, mniejszy limit zadań w locie (sprawdzić, czy `maxInFlight = 4·workery` to regres).
- [ ] Analiza przeciążeń (`scanSections`) wznawialna w porcjach (50–150 ms po wybuchu w domek).
- [ ] `FragmentSystem.blast` ok. 7 ms na małe ciało (marsz 1500 promieni + `split`/`remesh`): ograniczyć marsz do okolicy ładunku.
- [ ] B1: `grain` w stronach jak `damage`; gęstość w mniejszym typie; cel < 1500 MB po serii wybuchów; pole sceny 136 M komórek (w razie kłopotów: jeden rząd na grupę albo rzadsze pole).
- [ ] Nieskończona pętla w kodzie synchronicznym jest tylko wykrywana (watchdog), nie przerywana: limity iteracji w `BlastJob` i `detach`.
- [ ] Profilowanie: cel 60 FPS przy intensywnym ostrzale, budżet najgorszej klatki 8,3 ms.

### Weryfikacja w grze (Chrome, skill `game-test`)
Plan: docs/TEST-PLAN.md; niesprawdzone punkty: docs/FIX-PLAN.md „Niesprawdzone w grze”; wyniki: docs/TEST-RESULTS.md.
- [ ] Penetracja vs literatura (beton, cegła, drewno, piasek; 9 mm / 5.56 / 7.62; PG-7); po AF7 i AF8 ponownie.
- [ ] Wybuchy i fala (progi TNO, TBG-7V ≈ 5,5 kg TNT, domek, połączenia, pył: gęstość chmur).
- [ ] Pięć stoisk nośności, presety (BELKA ZBROJONA, MUR Z NADPROŻEM, STROP ŻELBETOWY, KOMIN, ŚCIANA SZKIELETOWA), regresja starych stoisk po naprawie sprężyny zawiasu.
- [ ] Plastyczność stali: kąt zgięcia ≈ 0,5 rad i brak podskakiwania; deski pionowe i wahadło w ruchu (amplituda).
- [ ] Układ grup, cień słońca w drugim rzędzie, podpisy, alejki ≥ 2 m, wał, pamięć, edytor (prefaby, zapis i wczytanie w grze).
- [ ] Niesprawdzone po ostatnich zmianach: `tools/roof.ts`, `tools/airpanels.ts`, `tools/perfprobe.ts`.
- [ ] Ocena wyglądu przez użytkownika: kratery, tunel HEAT, bujanie, kolor `char`, pożar, szyba pancerna, śrut, blacha 2 mm, krawędzie szyb.

### Render, edytor, treść gry
- [~] Materiały per komórka, tekstury triplanarne; decale otworów; smuga pocisku, gilzy, iskry i pył przy trafieniu. Zrobione 2026-12-23 (gałąź `fx-audio`, `render/fx.ts`): ślady po trafieniach, smugi, łuski, iskry, błysk wylotowy, wstrząs kamery; wygląd do oceny przez użytkownika. Tekstury zrobione 2026-12-23 (`render/textures.ts`, `data/textures.json`): trójplanarne CC0 z ambientCG, kafelkowanie heksagonalne bez powtarzania, mieszanie wg mapy wysokości i zacienienie zagłębień. Otwarte: mieszanie dwóch materiałów na ich styku (materiał jest stały na trójkącie), parallax occlusion mapping z bliska (opcja w ustawieniach), tekstury dla szkła, wełny, PVC, poliwęglanu, liści, dachówki i węgla drzewnego.
- [ ] Dźwięk zderzeń ciał i pękania konstrukcji (hak w `render/fragments.ts`, po ustabilizowaniu solvera).
- [ ] **Tłumienie dźwięku przez ściany i ugięcie wokół nich (odłożone 2026-12-23, decyzja użytkownika).** Samo „jest ściana na linii = wycisz” brzmi źle na poligonie z wolnostojącymi ścianami (dźwięk obchodzi murek górą i bokiem). Plan: (1) przenikanie z prawa masy TL ≈ 20·log₁₀(m″·f) − 47 dB, m″ = Σ gęstość·grubość warstw z `world.raycast` (zależne od częstotliwości: filtr dolnoprzepustowy + tłumienie); (2) ugięcie na krawędzi wg Maekawy z różnicy dróg przez górę i boki przeszkody, słychać głośniejszą drogę; (3) krótszy pogłos w zamkniętych pomieszczeniach (wykrywanie jak w modelu fali). Źródła pobrać do docs/sources/, test: ściana 200 kg/m² przy 500 Hz ≈ 53 dB. Koszt: promień na zdarzenie (śrut, odłamki) → limit / pamięć podręczna. Raycast czyta ciała z `fragments.ts` (tylko odczyt). docs/AUDIO-FX.md „Ograniczenia”.
- [ ] Ocena Dual Contouring, jeśli rogi ścian będą zbyt zaokrąglone.
- [ ] Edytor: ergonomia sterowania, zapis zniszczeń (dziś tylko operacje edytora), większe płaszczyzny (limit pamięci), skrzynki i ciała w edytorze, przesuwanie zaznaczenia.
- [ ] Narzędzia: panel strojenia parametrów w locie (hot-reload JSON), replay strzału z seedem; debug: histogram czasu klatek, eksport zrzutu z nakładkami i metadanymi, zapis i odczyt stanu sceny.
- [ ] Testy: raycast i grubość, łączność, tunel vs grubość, wydajność przebudowy chunka.
- [ ] Stoisko z cieńszą ścianą drewnianą, żeby pokazać granicę widocznego kołysania (lita ściana 10 cm ugina się od karabinu tylko ok. 2 mm).
- [ ] MVP (M4/M5):
  - mapa strzelnica + budynek;
  - [x] bronie z animacjami i dźwiękiem: 5 modeli GLB (TastyTony, CC BY 4.0), odrzut, przeładowanie (magazynek i zamek na kościach w M4A1 i SCAR-H), zmiana broni, kołysanie, celowanie PPM (`render/viewmodel.ts`, `render/viewanim.ts`, gałąź `fx-audio`, 2026-12-23). Otwarte: ręce, osobne suwadło/czółenko w pistolecie i strzelbie, celownik PGO-7 dla RPG;
  - [x] UI wyboru amunicji: grupy 1–4 i kółko myszy (`src/ui`, gałąź `ui`, 2026-12-23);
  - cele strzeleckie (tarcze, butelki) z licznikiem;
  - [x] dźwięk (strzały, trafienia per materiał, rykoszety, wybuchy, przeładowanie, łuski; `src/audio/`, gałąź `fx-audio`, 2026-12-23);
  - [~] menu, ustawienia, build produkcyjny: menu pauzy z wyborem mapy i poziomu oraz ustawienia gotowe (2026-12-23); build produkcyjny otwarty. Plan (2026-12-23, do uzgodnienia z agentem fizyki, bo dotyka `main.ts`, `crashlog.ts`, `fragments.ts`): przełącznik `src/devmode.ts` (`import.meta.env.DEV` albo `?dev`); w buildzie bez `?dev` ukryte F3, tryb B, `window.__*`, zrzuty do odtworzenia (`captureFrameStart`, `pushHistory`, `flushReplay`) i wysyłka na `/__crashlog` (dziś w buildzie leci w próżnię); zostają sprawdzenia ekstremów i bilansu energii (pomiar: cała diagnostyka ≈ 0,2 ms na klatkę przy 33 ciałach, ok. 4% fizyki), zgłoszenia do `localStorage` + „Kopiuj raport błędów” w menu; devtools, poziomy i e2e ładowane dynamicznie (paczka 1,2 MB / 375 kB gzip), ekran ładowania; weryfikacja `npm run preview`. Decyzja użytkownika: czy edytor (Tab) i poziomy testowe zostają dla gracza. Później: KTX2/meshopt;
  - skok i kolizje gracza z podłożem;
  - przeciwnicy (poza zakresem MVP).

### Decyzje użytkownika
- [ ] Budżet przebudowy chunków 60 ms przy zaległości (tańsze klatki, wolniejsze odświeżanie) czy niższy; ekran ładowania zamiast długiego rozruchu (B9).
- [ ] Czy gruz kolizyjny ma wpływ na pociski.
- [ ] HUD przy „stop” z przelotowym odpryskiem od tyłu (cegła 20 cm): pokazywać „stop + odprysk”? (B5)
- [ ] Balans rykoszetu (B11).

---

## Archiwum: zrobione

### M-1 – M3: harness, szkielet, balistyka, pole gęstości
- [x] Struktura repo, TypeScript, Vitest, tsx; dane JSON (bronie, amunicja, materiały); rdzeń: lot z oporem, penetracja, rykoszet, symulacja ze sweepem; testy (opór, grawitacja, brak tunelowania, penetracja, rykoszet, determinizm); `npm run lab`.
- [x] Vite + Three.js, pętla gry (stały krok balistyki 1/240 s), kamera FPS, scena ze światłem, cieniami i mgłą.
- [x] Adapter rdzenia do gry (rozrzut z `spreadMoa`), pociski 3D i slow-mo, przeładowanie, magazynki, szybkostrzelność, odrzut (`core/weapon.ts`), wybór amunicji, overlay debug trafień.
- [x] Pole gęstości (komórka 2,5 cm, chunki 32³, Surface Nets, puste/pełne chunki bez siatki, brak szwów), raycast z grubością i warstwami materiałów, ubytki (tunel, krater, odprysk, żłobek po rykoszecie), przebudowa tylko dotkniętych chunków z budżetem.
- [x] Łączność i odrywanie fragmentów jako ciała sztywne (stoisko SŁUPY); kawałki jako cele; przeciążone mostki odpadają; wtapianie tylko w stabilnym podparciu.
- [x] Kawałki na zawiasie (kruche, włókniste ze słojami, ciągliwe); stoiska WAHADŁO (łańcuch), BELKI, DESKI PIONOWE; podział ciała po zniszczeniu (`split`).
- [x] Jeden model nośności (`core/section.ts`, `world/structure.ts`); stabilność oparcia (zgniatanie, mimośród, poślizg w `sectionCheck`); udar (`core/collision.ts`, stoisko UDAR); kolizje ciało–ciało i solver impulsów skumulowanych.
- [x] RPG-7 (PG-7, OG-7V, TBG-7V), stoisko WYBUCHY, wybuch przyrostowy, pole uszkodzeń, odprysk od tyłu, fala powierzchniowa, mur z cegieł na zaprawie, pył i dym, sprzątanie wiszących obiektów, koszt solvera (próbki co 2 komórki).
- [x] Tryb debugowania F3 (devtools w akordeonach), łapanie błędów i watchdog (`render/crashlog.ts`, `logs/`).
- [x] Po przeglądzie prototypu: okrągłe wgłębienia, wybrzuszenie i odprysk bez przebicia, pociski zostają w scenie, zniszczenia wg materiału, naprawa zniszczeń rosnących z kątem, podpisy i ściany referencyjne USA/EU, szkło (zwykłe, hartowane, klejone), cząsteczki per materiał.
- [x] Decyzja: komórka 2,5 cm (5 cm = kwadratowe dziury); optymalizacja renderu (mapa cieni po zmianie geometrii, budżet przebudowy, rozgrzewka shaderów); scalanie płaskich ścian (11× mniej trójkątów).

### 2026-12-19
- [x] Hartowane szkło jako drobnica, pęd pocisku z `projectileImpulse`, fala w powietrzu na szyby z osłanianiem przez ciała, tynk z odspajaniem, stoisko CELE.
- [x] Presety materiałów złożonych (10 stoisk), nowe materiały, przekrój złożony (żelbet), dwa materiały na blok analizy, `airBlastFraction`.
- [x] Edytor mapy (Tab): narzędzia, prefaby, presety, cofanie, zapis/wczytanie, podgląd półprzezroczysty, katalog z kategoriami, elementy długie, scena „Ulica”.
- [x] Stoisko DACH (`tools/roof.ts`, `tests/roof.test.ts`).

### Runda naprężeń 2026-12-19 – 2026-12-21
- [x] Wyboczenie (Euler/Johnson), belka na dwóch podporach (`evalSpan`), materiał nietknięty poza oknem analizy (patrz AF2).
- [x] Przegub plastyczny stali, sprężyna zawiasu k = I·ω² z tensorem bezwładności i wstępnym napięciem; naprawa „kwadratowych” kraterów HEAT.
- [x] Stoiska nośności (ŚCISK I WYBOCZENIE, ZGINANIE NA DWÓCH PODPORACH, WSPORNIKI, ROZCIĄGANIE I STYKI, PLASTYCZNOŚĆ STALI); układ stoisk w trzech grupach, wał za pierwszym rzędem.

### Sesja testowa i poprawki 2026-12-21 (docs/TEST-RESULTS.md, docs/FIX-PLAN.md)
- [x] Wał ziemny 0,6 m, fałszywe `late` z devtools, poliwęglan (szyba pancerna zatrzymuje 5.56 FMJ), `findFloating` bez tablicy 136 MB, `damage` w stronach (`DamageStore`), szyby od fali z DLF.
- [x] Nośność gruntu (Prandtl–Terzaghi), przewracanie wokół krawędzi podparcia, obciążenia dynamiczne (udar, DLF płyt), belka na dwóch podporach w `scanSections` (pozostałe części: „Nośność, udar, ciała”).
- [x] Ogień i temperatura (`core/fire.ts`, `world/fire.ts`, materiał `char`, devtools, e2e).
- [x] Szyba pancerna wg EN 1063 / UL 752; śrut 00 buck; meshowanie w web workerach (`world/meshjob.ts`, `render/meshworker.ts`).
- [x] Okres wahadła i pulsacja zawiasu wg Rayleigha (`hingeOmega`); framework e2e (`src/e2e/scenarios.ts`, `window.__e2e.run()`); kontrola końcowa (typecheck, testy, vite build).

### Kolejka poziomów testowych (docs/LEVELS.md, gałąź `levels`)
- [x] P0 szkielet (panel, rejestr, baza `levels`, wykres, e2e `api.level`).
- [x] L1 wspornik, L2 rozciąganie, L3 zginanie na dwóch podporach, L4 ściskanie i wyboczenie, L5 plastyczność stali (przebudowany: przegub return map, kąt zgięcia, stoisko PLASTYCZNOŚĆ STALI z masami wiszącymi).
- [x] L6 udar, L7 połączenia, L8 penetracja, L9 trajektoria, L10 szkło i szyby pancerne, L11 wybuch, L12 fala na panele (naprawione samoosłanianie panelu), L13 ogień, L14 wahadło, L15 cele, L16 łączność, L17 śrut.
- [x] Kontrola końcowa K; styk na styk liczony na poziomie komórek (szereg/równoległość); `ScanOptions.spanMinRatio`.

### Cienkie elementy (krok 2)
- [x] Etap 1: reprezentacja `fillSheet`/`nodeFill`, raycast, masa i pole przekroju z ułamków; moduł zginania blachy (`thinDepthFactor`, patrz AF5).
- [x] (a) Łączność przez słabe mostki (nośność z przekrojów zamiast progu liczby węzłów).
- [x] (c) Katalog „Blachy” 1–20 mm, prefaby zachowują grubość.
- [x] (d) Szkło na wspólnej ścieżce (`fillPane`), kalibracja EN 1063 powtórzona.
- [x] (e) Siatka, ogień i wybuch na ułamkach wypełnienia; `warp` na cienkich warstwach (przesunięcie o całkowite komórki).
- [x] Umocnienie stali w przegubie (`hardeningFactor`); zdolność obrotu przegubu malejąca z rozciąganiem.
