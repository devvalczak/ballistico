# Źródła danych z rzeczywistości

Spis źródeł, z którymi porównujemy model (balistyka, materiały, nośność, wybuch, ogień). Każda zmiana danych w `data/*.json` lub modelu powinna wskazywać wpis z tej listy (albo dopisać nowy). Audyt, który z nich korzysta: docs/PHYSICS-AUDIT.md. Wcześniejsze źródła kalibracji są też opisane w docs/BALLISTICS.md („Kalibracja do danych z literatury”, „Źródła”) i docs/MATERIALS.md.

Oznaczenia wiarygodności: **[A]** norma lub publikacja wojskowa/naukowa; **[B]** materiał producenta lub branżowy; **[C]** test amatorski, orientacyjnie; **[P]** wartość podana z pamięci, do sprawdzenia przed użyciem.

## 1. Balistyka: penetracja materiałów budowlanych

### FM 3-06.11 *Combined Arms Operations in Urban Terrain*, rozdz. 7 [A]
Kopia lokalna: `docs/sources/FM-3-06-11-ch7.pdf` (publikacja US Army, domena publiczna). Online: https://www.theblackvault.com/documents/fm/fm30611/ch7.pdf

Dane odczytane z tekstu PDF (pojedynczy pocisk, trafienie prostopadłe, chyba że zaznaczono inaczej):

**Tab. 7-3, 7.62 mm ball, głębokość penetracji [cale]**

| odległość | sosna | suchy luźny piasek | pustak (cinder block) | beton |
|---|---|---|---|---|
| 25 m | 13 | 5 | 8 | 2 |
| 100 m | 18 | 4,5 | 10 | 2 |
| 200 m | 41 | 7 | 8 | 2 |

Tekst obok tabeli: 7.62 ball z 50 m nie przebija pewnie jednej warstwy dobrze ubitych worków z piaskiem; jedną warstwę przebija z 200 m, podwójnej nie. Pocisk AP przebija do 10″ z 600 m. Penetracja 7.62 jest najlepsza na ok. 600 m. Kaliber .50 (ball i AP) przebija 14″ piasku albo 28″ ubitej ziemi z 200 m.

**Osłony przed 5.56 mm z odległości < 50 m** (akapit przed tab. 7-2): jedna warstwa dobrze ubitych worków z piaskiem; ściana z betonu bez zbrojenia 2″; beczka 55 gal z wodą lub piaskiem; mała skrzynka amunicyjna z piaskiem; pustak wypełniony piaskiem (prawdopodobnie pęknie); szyba pod kątem 45° (odłamki mogą polecieć za szybę); okładzina z cegły; karoseria samochodu (5.56 przebija, ale nie zawsze wychodzi).

**Tab. 7-2, 5.56 mm, liczba pocisków (25–100 m)**

| cel | pierwsze przebicie | strzelnica (ok. 7″) | wyrwa |
|---|---|---|---|
| żelbet 8″ | 35 | 250 | — |
| potrójna cegła 14″ | 90 | 160 | — |
| pustak 12″ z okładziną z cegły | — | 60 | 250 |
| podwójna cegła 9″ | 70 | 120 | — |
| pień lub ściana z bali 16″ | 1–3 (tylko przebicie) | — | — |
| pustak 12″ wypełniony piaskiem | — | 35 | — |
| podwójna ściana z worków 24″ | 220 (tylko przebicie) | — | — |
| drzwi z miękkiej stali 3/8″ | 1 (tylko przebicie) | — | — |

Uwaga z tekstu: 5.56 nie przecina prętów zbrojeniowych w żelbecie.

**Tab. 7-5, 7.62 mm NATO ball, 25 m** (grubość [″] / średnica otworu [″] / liczba pocisków): żelbet 8 / 7 / 100; potrójna cegła 14 / 7 / 170; pustak z okładziną z cegły 12 / 6 i 24 / 30 i 200; pustak wypełniony 12 / – / 18; podwójna cegła 9 / – / 45; podwójna ściana z worków 24 / – / 110; ściana z bali 16 / – / 1; drzwi z miękkiej stali 3/8 / – / 1.

**Tab. 7-4, kaliber .50 w żelbet pod kątem 25°** (grubość [ft]: pociski ze 100 m / 200 m): 2: 300 / 1200; 3: 450 / 1800; 4: 600 / 2400.

Inne zdania z rozdziału: 7.62 przebija szybę pod kątem 45°, pusty pustak i obie strony karoserii, łatwo przebija budynki szkieletowe drewniane; ściany działowe, tynk, stropy i meble przebijają zarówno 7.62, jak i .50.

### ATP 3-37.34 *Survivability Operations* [A]
https://www.scribd.com/doc/147963808/ATP-3-37x34 (kopia niepełna; tabela grubości osłon przed bronią strzelecką odczytana tylko częściowo, nagłówki kolumn nieczytelne). Do pobrania pełnej wersji z oficjalnej strony publikacji US Army.

### Forrestal i in., penetracja betonu przez pociski ostrołukowe (rozszerzanie wnęki) [A]
- Forrestal, Altman, Cargile, Hanchak, *An empirical equation for penetration depth of ogive-nose projectiles into concrete targets*, Int. J. Impact Eng. 15 (1994) 395–405. OSTI: https://www.osti.gov/servlets/purl/6721599
- Sjøl, Teland, *Prediction of Concrete Penetration Using Forrestal’s Formula*, FFI 2000: https://kudos.dfo.no/documents/50842/files/33290.pdf

### Tablice lotu 7.62×51 M80 147 gr [B]
- MilitarySpot, M80 147 gr FMJBT, 2800 ft/s (24″), G1 0,389: 2572 / 2356 / 2151 / 1772 ft/s na 100 / 200 / 300 / 500 jd. https://www.militaryspot.com/?p=103
- PMC X-TAC 7.62×51 147 gr FMJ-BT, 2800 ft/s, BC 0,398: 2593 / 2397 / 2210 / 1866 ft/s (karta producenta, odczyt przez wyszukiwarkę). https://pmcammo.com/product/x-tac-7-62x/
Używa L9 (`RETENTION_POINTS`, ułamek v/v0). Dla M855 nie znalazłem pełnej tablicy (TM 43-0001-27 tylko we fragmentach na forach).

### Przebicie miękkiej stali przez 5.56 [C]
- Kommandoblog, *Practical Material Penetration of M855 and M193* (M193 i M855 przebijają 1/4″, M855 nie przebija 1/2″): https://kommandoblog.com/?p=8726
- Ammoman, *M855 vs M193* (A36 ze 100 yd; grubość nie podana): https://www.ammoman.com/blog/?p=1922

### Deformacja pocisku, rdzeń AP, drewno i cienka blacha (AF7, AF8, dostęp 2026-12-26)
- **Børvik, Dey, Olovsson, „Penetration of granular materials by small-arms bullets”** (NTNU, wersja autorska, CC BY-NC-ND). Rekord: https://hdl.handle.net/11250/2464942. Kopia: `docs/sources/Borvik-Dey-Olovsson-granular-small-arms.pdf`. Ocena [A]. Tab. 2: 7.62 ball 9,5 g (rdzeń Pb-Sb); 7.62 AP 10,5 g, rdzeń stalowy 5,0 g, Ø6,1 mm, HRC 63. Tab. 4: 902 i 917 m/s. Tab. 5, suchy piasek 1726 kg/m³: ball 98 mm, AP 202 mm; 12.7 AP 505 mm przy 829 m/s i 498 mm przy 673 m/s.
- **Durmuş, Güden, Gülçimen, Ülkü, Musa, „Experimental investigations on the ballistic impact performances of cold rolled sheet metals”**, Materials & Design 32 (2011) 1356–1366. URL: https://gcris.iyte.edu.tr/handle/11147/4368. Kopii nie zapisano (licencja niesprawdzona). Ocena [A]. Stal H320LA, 9×19 FMJ 8 g: granica przebicia 97 m/s (1 mm), 332 m/s (2 mm), 306 m/s (2 × 1 mm); prędkości przed i za blachą w `tools/af7fit.ts`; pocisk grzybkuje do 9–15 mm.
- **Viessmann, Barbu, Kristak**, BioResources 22(1), 874–894 (2027), CLT i LVL. URL: https://bioresources.cnr.ncsu.edu/resources/layer-resolved-ballistic-outcomes-and-observed-perforation-arrest-brackets-in-clt-and-lvl-based-timber-wall-assemblies/. Kopii nie zapisano. Ocena [A]. Świerk 480 kg/m³: 9 mm FMJ 312 m/s przebija 120 mm, staje w 160 mm; .223 (971 m/s) 250, 340, 360 mm; .308 (828 m/s) 340, 390, 430 mm.
- **Lo Ricco i in., WCTE 2023**, CLT. URL: https://doi.org/10.52202/069179-0010. Kopii nie zapisano. Ocena [A]. SPF 248 mm przebijają M80, M193 i M855; płyta miękkiej stali 12,5 mm zatrzymuje te pociski. Użyte jako kontrola.
- **Jones, Barnes-Warden, Fielden, „Determination of the Cause of the Differing Ballistic Performance of 9mm DM11 Bullets from Two Manufacturers”** (14th Personal Armour Systems Symposium, 2018, wersja autorska). URL: https://shura.shu.ac.uk/23219/. Kopii nie zapisano. Próg deformacji o twardą płytę ok. 130–136 m/s. Z niego Y ≈ ½·10500·133² = 93 MPa. Ocena [B].
- **Równanie Tate'a** (½ρ_p(v−u)² + Y = ½ρu² + S), gęstość pocisku 10 500 kg/m³ i ciśnienie rozszerzania wnęki stali 1100 MPa: **[P]**, z pamięci.
- Nie udało się otworzyć: Børvik i in. 2009 (płyty stalowe, płatny), Stewart i Netherton 2020 (AP w miękkiej stali), preprint o betonie 120 mm (dostęp zablokowany).

## 2. Materiały i nośność

### Mur: wytrzymałość na zginanie (Eurokod 6) [A/B]
- Brick Development Association, *Eurocode 6: masonry lateral resistance*: f_xk1 (płaszczyzna zniszczenia równoległa do spoin wspornych) dla ceramiki grupy 1–2, nasiąkliwość < 7%: 0,7 / 0,5 / 0,4 MPa (zaprawa M12 / M6–M4 / M2). https://www.brick.org.uk/uploads/downloads/d-eurocode-6-masonry-lateral-resistance.pdf
- Marshalls, *Characteristic Flexural Strength*: f_xk2 (płaszczyzna prostopadła do spoin wspornych) 2,0 / 1,5 / 1,2 MPa. Źródło podaje to jako wartości z projektu EC6, nie z wersji końcowej. https://media.marshalls.co.uk/image/upload/v1612168706/Characteristic-Flexural-Strength-BTB16.pdf

### Płyta gipsowo-kartonowa [B]
Gypsum Association, *Gypsum Board Properties* (ASTM C1396), minimalny efektywny MOR: 3/8″ ok. 6,7 MPa (wzdłuż) / 2,4 MPa (w poprzek); 1/2″ ok. 5,2 / 1,8 MPa. https://inspectapedia.com/interiors/Gypsum-Board-Properties-Gypsum-Association.pdf

### Moduł przekroju sprężysty S = I/c (Wikipedia, *Section modulus*) [B]
Wikipedia, hasło *Section modulus* (CC BY-SA), stan z 2026-12-23, wzory z powołaniem na Gere i Timoshenko, *Mechanics of Materials*, wyd. 4, 1997. https://en.wikipedia.org/wiki/Section_modulus. Kopia lokalna (źródło wiki): `docs/sources/Wikipedia-Section-modulus.wiki`.
Odczytane (sekcja „Elastic section modulus” i tabela wzorów): S = I/c, gdzie c to odległość od osi obojętnej do skrajnego włókna; prostokąt S = b·h²/6; prostokątny przekrój pusty S = B·H²/6 − b·h³/(6·H); rura S = π(d₂⁴ − d₁⁴)/(32·d₂). Użyte (2026-12-23) w `structure.ts` (`blockShape`, `thinDepthM`): moduł przekroju z rozkładu materiału, osobno dla skrajnego włókna rozciąganego i ściskanego (`SectionLoad.compDepth`); dla skrzynki 2 × 2 m ze ścian 10 cm wysokość zastępcza 6·S/A = 3,62 m wobec 2 m prostokąta (`tests/section-shape.test.ts`). Rozdzielenie stron (c_t, c_c) to ten sam wzór S = I/c policzony dla każdego włókna; źródło pierwotne (Gere i Timoshenko) nie zostało otwarte.

### Normy i podręczniki przywołane z pamięci [P]
Do sprawdzenia przed zmianą danych:
- EN 1993-1-2 (stal w pożarze: k_y,θ, k_E,θ, c_a(θ)) — użyte w AF12; tab. 3.1 zgodna z interpolacjami w *New Steel Construction* 04/2024 (k_y 0,634 / k_E 0,464 przy 547 °C): https://www.newsteelconstruction.com/wp/wp-content/uploads/2024/04/NSCApr2024-Tech.pdf;
- EN 1992-1-2 (beton w pożarze);
- EN 1995-1-2 (zwęglanie β₀);
- EN 1996-1-1 i EN 1996-1-2 (mur, mur w pożarze);
- EN 1992-1-1 §8.4 (przyczepność i zakotwienie prętów, f_bd);
- EN 1992-1-1 §6.2.5 (styk betonów, szew roboczy) — użyte w AF12 (gładka c = 0,2, μ = 0,6; ząbkowana c = 0,5, μ = 0,9 potwierdzone w dokumentacji weryfikacyjnej SOFiSTiK: https://docs.sofistik.com/2026/en/verification/_static/verification/pdf/dce-en11.pdf);
- EN ISO 7438 (próba zginania metali);
- EN 338 (klasy drewna, np. C24);
- Wood Handbook (USDA FPL, drewno bez wad);
- Roark’s Formulas for Stress and Strain (płyty prostokątne, β(a/b)).

## 3. Wybuch i fala

Przywołane z pamięci [P] (część jest też w docs/BALLISTICS.md):
- Kinney i Graham, *Explosive Shocks in Air* (1985): nadciśnienie, czas fazy dodatniej, impuls;
- Kingery–Bulmash / UFC 3-340-02 (odbicie fali, impuls, odprysk i wyrwa płyt betonowych);
- równania Rankine’a–Hugoniota (współczynnik odbicia);
- TNO (Mercx, Weerheijm, Verhagen): progi zniszczeń.

Kalibracja krateru wymaga jeszcze danych z kraterowania w gruncie i wykresów odprysku i wyrwy płyt (nie pobrane).

## 4. Ogień
ISO 834 (krzywa pożaru normowego), EN 1991-1-2 (konwekcja α_c = 25 W/(m²K), emisyjność). Patrz docs/MATERIALS.md „Ogień i temperatura”.

## Odrzut (AF11, 2026-12-22)
- Bilans pędu m_f·v_f = m_b·v₀ + m_c·v_g (metoda SAAMI wg opisu w https://en.wikipedia.org/wiki/Free_recoil i https://docs.rs/crate/ballistics-engine/0.31.0/source/src/recoil.rs); v_g = 4700 ft/s to reguła kciuka, nie wartość SAAMI. Masy prochu: typowe elaboracje (do potwierdzenia danymi producentów).

## Krzywa oporu G7 (AF9, 2026-12-22)
- Tablica Cd(M) G7, 20 punktów: https://docs.rs/crate/ballistics-engine/0.17.0/source/src/drag.rs (zapasowa tablica w kodzie, źródło wtórne). Pierwotna tablica JBM (jbmballistics.com, mcg7.txt) zwracała 404. Punkt M 1,9 pominięty.

## Linie załomu płyt ortotropowych i ściany szkieletowe pod falą (2026-12-23)
- **MIT 1.054/1.541 Outline 11 „Yield Line Theory for Slabs”**, O. Buyukozturk, MIT OpenCourseWare 2004. URL: https://ocw.mit.edu/courses/1-054-mechanics-and-design-of-concrete-structures-spring-2004/cde398fbea61d6c97dc555e23ace9866_Outline_11.pdf. Kopia: `docs/sources/MIT-1.054-Outline11-yield-line.pdf`. Ocena [B] (materiały wykładowe). Odczytane: s. 6: m_n = m_x·cos²α + m_y·sin²α; płytę ortotropową sprowadza się do izotropowej przez zmianę wymiarów; s. 7: praca wewnętrzna Σ(m_x·θ_x·y₀ + m_y·θ_y·x₀). Kierunek skalowania wyprowadzony z tego wzoru (nie podany wprost): y′ = y/√μ dla m_y = μ·m_x, czyli wymiar w kierunku słabszej nośności się wydłuża. To samo daje fizyczny przypadek graniczny μ → 0 (deski bez połączenia pękają w połowie rozpiętości). Artykuł STRUCTURE magazine (https://www.structuremag.org/article/design-of-concrete-flat-slabs-to-resist-flexure-induced-punching/, dostęp 2026-12-23, strona online, bez kopii) podaje regułę „wymiary w x × α^(−1/2)” dla nośności m (x) i α·m (y); jego konwencja nazw kierunków jest niejednoznaczna, więc nie opieramy się na nim.
- **Lacroix D., Doudak G., „Modelling the Behaviour of Light-Frame Wood Stud Walls Subjected to Blast Loading”**, CSCE 3rd Specialty Conference on Material Engineering & Applied Mechanics, Montréal 2013, MEC-021. URL: https://legacy.csce.ca/elf/apps/CONFERENCEVIEWER/conferences/2013/pdfs/mechanics/21.pdf. Kopia: `docs/sources/Lacroix-Doudak-CSCE2013-MEC021.pdf`. Ocena [A] (badania w rurze uderzeniowej, 20 ścian). Odczytane: s. 2: odpowiedź ścian szkieletowych pod falą zdominowana przez zginanie słupków, nie połączenia; s. 3: model jednokierunkowy, swobodnie podparty, R = 8·S_D/L², K = 384·E·I/(5·L³), K_LM = 0,78; przekrój T: słupek 38 × 140 mm co 406 mm z pasem poszycia; s. 5: DIF drewna MSR 1,4, SIF 1,5 (CSA S850). Wniosek dla modelu: ściana szkieletowa pęka poziomo przez słupki (w poprzek włókien), a nie wzdłuż nich. Pełne prace dyplomowe (uOttawa, Lacroix 2014, Viau) odrzucają pobieranie automatyczne („Request Rejected”).

## Tkanka i żelatyna balistyczna, progi obrażeń od fali (zombie w lochach, 2026-12-24)
- **Wikipedia, „Ballistic gelatin”** (stan z 2026-12-24). URL: https://en.wikipedia.org/wiki/Ballistic_gelatin. Kopia (wikitekst): `docs/sources/Wikipedia-Ballistic-gelatin.wiki`. Ocena [B] (źródło wtórne; przywołuje protokół INS National Firearms Unit 1998 i Fackler 1988). Odczytane: żelatyna 10% (1 część żelatyny 250 bloom typu A na 9 części wody), 4 °C; kalibracja: stalowa kulka BB .177 (4,5 mm) z prędkością 183 ± 3 m/s penetruje 8,3–9,5 cm. Żelatyna dobrze oddaje gęstość i lepkość mięśni, nie oddaje skóry ani kości.
- **Brassfetcher, „Bare 10-Percent Ballistic Gelatin”, 9 mm Luger** (tabela wyników, bez daty). URL: https://brassfetcher.com/Handguns/9mm%20Luger/9mm%20Luger%2010%25%20gelatin%20results.pdf. Kopia: `docs/sources/Brassfetcher-9mm-10pct-gelatin.pdf`. Ocena [C] (niezależny tester, próby 1–6 strzałów). Odczytane (s. 2–3): 124 gr JHP przy 1106–1213 ft/s penetruje 10,6–12,7″ (27–32 cm), pole po rozszerzeniu 0,32–0,39 in² (3,3–3,9 × przekrój kalibru 0,099 in²); 147 gr JHP przy 975–992 ft/s: 13,7–15,1″.
- **FM 8-9 *NATO Handbook on the Medical Aspects of NBC Defensive Operations*, część I, rozdz. 4** (US Army, 1996; domena publiczna). URL: https://nuke.fas.org/guide/usa/doctrine/dod/fm8-9/1ch4.htm. Kopia: `docs/sources/FM-8-9-part1-ch4.htm`. Ocena [A] dla długiej fali (wybuch jądrowy), dla krótkiego impulsu ładunku konwencjonalnego tylko orientacyjnie (krótki impuls wymaga wyższego nadciśnienia). Odczytane (pkt 4-4): próg uszkodzenia płuc ok. 68,9 kPa; próg pęknięcia błony bębenkowej ok. 22 kPa, 50% przy 90–130 kPa; śmiertelność możliwa od 193 kPa, przeżycie możliwe do 262 kPa.
- **Wikipedia, „5.56×45mm NATO”** (dostęp 2026-12-24, kopii nie zapisano: strona tylko odczytana). URL: https://en.wikipedia.org/wiki/5.56%C3%9745mm_NATO. Ocena [B] dla liczb z tekstu, [C] dla liczb ze streszczenia długiej strony. Odczytane: SS109/M855 penetruje ok. 38–51 cm (15–20″) tkanki miękkiej; przy prędkości uderzenia powyżej ok. 762 m/s (2500 ft/s) może koziołkować i łamać się na kanelurze. Ze streszczenia (do potwierdzenia): 70% pocisków 5.56 zaczyna koziołkować dopiero po ok. 12 cm (4,7″) tkanki.
- **Wikipedia, „7.62×39mm”** (dostęp 2026-12-24, kopii nie zapisano). URL: https://en.wikipedia.org/wiki/7.62%C3%9739mm. Ocena [B]. Odczytane: pocisk M43 zaczyna koziołkować dopiero po ok. 26 cm (10″) tkanki. Gra nie ma tej amunicji.
- **Fackler, profile ran pocisków wojskowych** (źródło pierwotne dla głębokości obrotu): DTIC ADA181087 i ADA183285 zwracają 403, JMVH (M. Andrew, „High velocity missile wounding using military projectiles”) nie odpowiada. **Obrót 5.56 po 12 cm i 7.62×51 po 16 cm: [P].**
- **Gęstość żelatyny 10%: 1030 kg/m³ [P].** Wyniki wyszukiwania wskazują 1030–1060 kg/m³ (Jussila 2004, *Forensic Sci. Int.* 141:91–98, płatny; raport DTIC ADA621865 zwraca 403; artykuł SGSP 2023 za blokadą przed botami), dokumentu nie otworzyliśmy.

## Postaci zombie, ruch, ragdoll i nagrania dźwięków (2026-12-24; tylko wygląd i dźwięk, nie wartości modelu materiałów)
Kopii paczek nie trzymamy w `docs/sources/` (setki MB); w repozytorium są przerobione wyniki, a skrypty `tools/zombie/` i `tools/build_sounds.py` odtwarzają je z paczek.
- **MakeHuman, zasoby bazowe i systemowe** (siatka, szkielet, wagi, skóry, ubrania). URL: https://github.com/makehumancommunity/makehuman, https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip. Licencja CC0. Użyte: 5 postaci.
- **100STYLE** (Mason, Starke, Komura, „Real-Time Style Modelling of Human Locomotion via Feature-Wise Transformations and Local Motion Phases”, 2022, doi 10.1145/3522618). URL: https://zenodo.org/records/8127870. Licencja CC BY 4.0 (podpis obowiązkowy). Użyte: chody.
- **CMU Graphics Lab Motion Capture Database**. URL: http://mocap.cs.cmu.edu (konwersja BVH: B. Hahne, przez github.com/una-dinosauria/cmu-mocap). Użyte próby: 111_03, 140_01, 140_09, 35_17.
- **The Free Firearm Sound Library** (CC0), URL: https://opengameart.org/content/the-free-firearm-sound-library. Użyte nagrania: Walther PPQ, AR-15, Tikka, Mosin Nagant, CD (12ga). Karabin 7.62×51 w grze składa się z nagrań Tikki (z bliska) i Mosina (z dali, inny nabój): dobór na ucho.
- **OpenGameArt, CC0**: gun-reload-sounds, gun-reload-sound-effects, handgun-reload-sound-effect, shotgun-reload-sound-effects, zombies-sound-pack, 80-cc0-creature-sfx (autorzy i adresy: `data/credits.json`).
- **OpenGameArt, CC0 (2026-12-25)**: 100-cc0-sfx, 100-cc0-sfx-2, 100-cc0-metal-and-wood-sfx, 25-cc0-bang-firework-sfx (rubberduck), 35-wooden-crackshitsdestructions (Independent.nu). Trafienia w materiały, upadki brył, wybuchy, RPG (`tools/build_fx_sounds.py`). Żadne nie jest nagraniem prawdziwego wybuchu ani granatnika: dobór na ucho.
- **MakeHuman (dłoń i przedramię)**: ten sam zestaw CC0 co postaci; `tools/hands/build_hands.py`.
- **Müller i in., „Detailed Rigid Body Simulation with Extended Position Based Dynamics”**, CGF 39(8), 2020: schemat solvera w `core/bodydoll.ts`. Przywołane z pamięci, dokumentu nie zapisano: **[P]**. Udziały mas segmentów ciała (Winter) i zakresy stawów: **[P]**.

## Uderzenie bryły w postać: śmiertelność urazu tępego (2026-12-25)
- **van der Voort, van der Pol, van Duijnhoven, Wullink, „Comparison of the NATO 79J hazardous fragment with contemporary blunt impact and penetration injury models”** (TNO i holenderskie MoD). URL: https://www.denix.osd.mil/ddes/denix-files/sites/32/2026/04/25IESSE-0029-Comparison-of-79-J-hazardous-fragment_REV1.pdf. Kopia: `docs/sources/TNO-2026-79J-hazardous-fragment-blunt-injury.pdf`. Wiarygodność **[B]**. Odczytane z tabeli 2 (s. 4–5), model szwajcarski z AASTP-4, prawdopodobieństwo śmierci dla głowy / klatki / brzucha / kończyn: 79 J → 20 / 5 / 0,1 / 0,01%; 300 J → 99,9 / 70 / 50 / 10%. Użyte w `core/bodyimpact.ts` (`BLUNT`).
- Progi przewrócenia (podparcie 0,12 m i krok ratunkowy 0,4 m), czas równowagi 0,3 s i wysokość środka masy 0,55 H: **[P]**.

## Granat ręczny M67 (2026-12-25)
- **FM 3-23.30 *Grenades and Pyrotechnic Signals*** (US Army, 15 października 2009; domena publiczna). URL: https://archive.org/download/MManuals/Fm3-23-30_2009GrenadesAndPyrotechnicSignals.pdf. Kopia (okładka i s. A-1, A-2): `docs/sources/FM-3-23-30-2009-appA-M67.pdf`. Ocena [A]. Odczytane (tab. A-1): Composition B 6,5 oz, zapalnik 4–5,5 s, masa 14 oz, rzut przeciętnego żołnierza 35 m, promień śmiertelny 5 m, rażenia 15 m. Starszy FM 23-30 (1988, https://bulletpicker.com/pdf/FM-23-30-1988.pdf, bez kopii) podaje rzut 40 m.
- **FAS, „M67 Fragmentation Hand Grenade”** (dostęp 2026-12-25, bez kopii). URL: https://man.fas.org/dod-101/sys/land/m67.htm. Ocena [B]. Odczytane: stalowa kula 2,5 cala, odłamki do 230 m.
- **Wikipedia, „Gurney equations”** (stan z 2026-12-25). URL: https://en.wikipedia.org/wiki/Gurney_equations. Kopia: `docs/sources/Wikipedia-Gurney-equations.wiki`. Ocena [B]. Odczytane: Composition B √2E = 2,70 mm/µs; kula V/√2E = (M/C + 3/5)^−½; kruche korpusy ok. 80% wartości z wzoru.
- **[P]**: masa i liczba odłamków, energia fali, odbicie i tarcie granatu, wzór na płytę pod siłą skupioną (Timoshenko, z pamięci, bez otwartego dokumentu).

## Dolina (2026-12-26)
- **Główny Urząd Geodezji i Kartografii, Geoportal: numeryczny model terenu (NMT, siatka 1 m) i pokrycia (NMPT)**, usługi WCS `mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF` i `.../NMPT/GRID1/WCS/DigitalSurfaceModel` (układ EPSG:2180, wysokości KRON86-NH; opis usługi: bez opłat i ograniczeń). Ocena [A]. Surowych kafli nie trzymamy; `tools/valley/build_terrain.py` pobiera je i buduje `public/maps/valley/*.bin`. Głębokość wody jest dopisana: laser widzi lustro, nie dno **[P]**.

## Broń ciężka i leje (2026-12-26)
- **Luccioni, Ambrosini, „Craters produced by explosions on the soil surface”** (Mecánica Computacional, AMCA). URL: https://amcaonline.org.ar/ojs/index.php/mc/article/download/713/675. Kopia: `docs/sources/Luccioni-Ambrosini-amca713-craters.pdf`. Ocena [A]. Odczytane: średnica leja pozornego D = 0,8·W^⅓ (m, kg TNT; równanie 4, za Kinneyem i Grahamem), rozrzut ok. 30%, w praktyce spotykany 30–40%.
- **Wikipedia: „M107 projectile”, „M114 155 mm howitzer”, „Mark 82 bomb”, „Tritonal”** (stan z 2026-12-26). Kopie: `docs/sources/Wikipedia-{M107_projectile,M114_155_mm_howitzer,Mark_82_bomb,Tritonal}.wiki`. Ocena [B]. Odczytane: M107 43,2 kg, 6,86 kg TNT; prędkość wylotowa M114 563 m/s; Mk 82 241 kg, 89 kg wypełnienia; tritonal 80% TNT i 20% aluminium.
- **[P]**: energia i masa pocisku moździerzowego M934, udziały energii w fali, liczba i prędkość odłamków, współczynniki oporu, rozrzut, zwłoka i zagłębienie, skutek dla drzew, wał leja, lej wbitego pocisku, cały model gazów w pomieszczeniu (z podstaw termodynamiki, bez porównania z pomiarem).
