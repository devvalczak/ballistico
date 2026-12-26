# Lochy z zombie

Tryb gry na bazie `dungeon` („Lochy (zombie)” w menu scen i devtoolsach). Cały loch jest polem gęstości: każdą ścianę, filar, kratę i belkę liczy ten sam model materiałów i nośności co reszta gry. Zombie trafia się balistyką tkanki.

## Mapa generowana z presetów (`src/world/gen/`, 2026-12-25)
Podejście proceduralne: reguły i ziarno, więc to samo ziarno daje zawsze tę samą mapę. Moduły są wspólne dla każdej przyszłej mapy; lochy to tylko jeden motyw.

| Plik | Rola |
|---|---|
| `layout.ts` | układ: presety jako kształty z gniazdami (strona modułu, `hall` albo `door`), wzrost od wejścia, pętle, wyjście najdalej od wejścia; czysty |
| `brush.ts` | pędzel w układzie presetu (metry), obrót co 90° razem ze słojami i murem |
| `sector.ts` | składa sektor w polu gęstości: ściany krawędzi, presety, przejścia; oddaje `MapMeta` (światła, zombie, start, przejścia, obrysy) |
| `sectors.ts`, `memory.ts` | odwiedzone sektory: zapamiętane tylko bloki 16³ zmienione od budowy |
| `themes/dungeon.ts` | motyw lochów; `data/mapgen.json`: wymiary, częstości presetów i przejść |

- **Presety** (moduł 4 × 4 m): korytarz, zakręt, rozwidlenie, skrzyżowanie (gniazdo bez sąsiada zamyka się murem, więc powstają też ślepe końce), krypta, cele, magazyn, studnia, karcer, schody wejścia i wyjścia. Przejścia: otwarte, łuk, drzwi, krata z furtką; deski i krata bez furtki tylko na pętlach, bo te nie są jedyną drogą.
- **Wysokości** od posadzki: korytarze i krypta 2,6 m przy ścianie i 3,4 m w kluczu, małe sale 2,6 / 3,0 m, magazyn 2,95 m pod belkami, łuk drzwi 2,4 m. Łuk zawsze kończy się pod wezgłowiem sklepienia (dawniej sklepienie zaczynało się na 1,8 m i zasłaniało przejścia).
- Małe sale mają mury boczne 0,5 m i 70 cm cegły w kluczu: 30 cm przy rozpiętości 3,6 m dawało stosunek naprężeń 1,75–1,9. Prycza stoi 5 cm od ściany (przyrośnięta bokiem pękała w poprzek słojów, 2,5).
- **Sektor**: 6 × 5 modułów (24,8 × 20,8 m, pole 992 × 168 × 832, ok. 700 MB). Drzwi na schodach (**E**) prowadzą dalej i z powrotem, bez końca. Pole poprzedniego sektora oddaje swoje tablice następnemu. Fala, zdrowie i zabite przechodzą między sektorami, żywe zombie wracają do puli fali. Śmierć i Enter: ten sam sektor od nowa, z nietkniętymi murami.
- Po powrocie zostają zniszczenia, zgaszone światła i odkryta minimapa. **Nie wracają** leżące bryły gruzu, ciała i ślady krwi. Przełączenie na inną mapę (np. poligon) też kasuje zniszczenia bieżącego sektora.
- **Ziarno**: menu → Poziom i mapa (wpisane albo losowe). Zapis mapy z edytora ma pole `gen` (ziarno, sektor).
- Wejście do sektora: 3,7–4,3 s zasłony w Chrome przy mocno obciążonym komputerze (load 14–27, bez pomiaru w spokoju); zasłona schodzi, gdy gotowe są siatki 8 m od gracza, reszta dochodzi w tle przez kilka sekund.
- **Nowa mapa generowana**: plik w `themes/` (presety i `Theme`), wpis w `data/mapgen.json`, `generated(...)` w `world/maps.ts` i `BASE_IDS`. Każda baza z `theme` ma tryb gry; wygląd i nazwy daje motyw: `env` (niebo, mgła, światło, księżyc, jasność dla wzroku zombie, dźwięk, zasięg minimapy) i `text` („poziom”, „kwartał”).
- Narzędzia: `npx tsx tools/mapgen-check.ts <preset> | sektor <ziarno>` (czas, luźne bryły, przekroje > 50%), `npx tsx tools/mapgen-plan.ts <ziarno> [sektor]` (plan przejezdności w znakach). Testy: `mapgen`, `mapgen-presets-1..3`, `mapgen-town-1..3`; `THEME=town` przełącza narzędzia na miasto. Dojście do wyjścia i wszystkich zombie sprawdzone dla ziaren 1–99.

## Miasto o zmierzchu (baza `town`, `themes/town.ts`, 2026-12-25)
Druga mapa generowana, pierwsza na powierzchni. Ten sam generator, tryby, skradanie, przedmioty i nośność co w lochach.
- Presety: ulica, zakręt, rozwidlenie, skrzyżowanie (bez stropu, latarnie, ślepe zaułki), dom 8 × 8 m z dwoma pokojami, sklep, szopa, podwórko, parking, skwer, brama wjazdowa i wyjazdowa. Niezajęte moduły to działki z drzewem za murem. Dalej doszły: warsztat (samochód, narzędzia), plac z fontanną i kiosk.
- Elewacje losowane na dom: cegła albo tynk na murze (jasny, ochra, niebieski; barwione tynki to osobne materiały o liczbach zwykłego tynku). Szyldy nad drzwiami (`MapMeta.signs`, teksty w `data/mapgen.json`) świecą i znikają, gdy zniszczy się mur, na którym wiszą.
- Niebo nocne z gwiazdami i księżycem (`env.stars`, `render/sky.ts` `createNightSky`) i zabudowa w tle (`env.skyline`, `render/skyline.ts`): tylko obraz, bez pola i kolizji.
- Domy: cegła 3,4 m, dach z desek na belkach, okna z szybą tam, gdzie nie ma drzwi. Mury ulic: beton 2,2 m. Granica mapy: mur 2,9 m. Największy przekrój: nadproże okna, 62% nośności.
- Otwarte niebo daje jasność 0,3 dla wzroku zombie, pod dachem jej nie ma. Latarka na starcie zgaszona.
- Dojście z wejścia do wyjścia, zombie, skrzyń i przedmiotów sprawdzone dla ziaren 1–56 (`THEME=town npx tsx tools/mapgen-reach.ts <od> <do>`), ok. 2 skrzynie na kwartał.
- Klatki (Chrome, skala 35%, komputer obciążony, load ok. 15): ulica do 60, podwórko 45, z 16 zombie 41 kl./s; ogranicza GPU.
- Ograniczenia: domy są parterowe (nawigacja zna jeden poziom podłogi na kolumnę), kwartał ma 24,8 × 20,8 m (pole ok. 700 MB, większy mnoży pamięć).

## Minimapa (M) i przełącznik zombie (Z)
- `world/mapraster.ts` (czysty) liczy rzut z pola gęstości, więc minimapa działa na każdej scenie i pokazuje wybite dziury; `ui/minimap.ts` rysuje. Odkrywa się to, co widać z miejsca gracza (12 m w lochach, 30 m na zewnątrz). Kropki: przejścia (zielone dalej, niebieskie z powrotem).
- Ustawienia → HUD: minimapa (rozmiar, krycie, zasięg, obracanie), broń, celownik, zdrowie i fala, licznik wydajności, tor granatu.
- **Z** wyłącza i włącza zombie (komunikat, stan na HUD, zapis w ustawieniach). Wyłączenie usuwa żywe; po włączeniu ta sama fala rusza dalej. Wybór trybu gry w menu zawsze włącza przeciwników.

## Tryby gry, skradanie i zapasy (2026-12-25)
Wartości gry [P] są w `data/gameloop.json` i `data/senses.json`. Moduły czytają tylko `MapMeta`, więc działają na każdej mapie generowanej; poligon i ulica nie mają trybów ani limitu amunicji.

- **Czyszczenie** (domyślny): 6 zombie na pierwszym poziomie, +2 na każdy następny, najwyżej 16; ok. 40% śpi, reszta stoi albo się przechadza. Rozstawione ≥ 9 m od wejścia i poza wzrokiem gracza. Schody w dół otwierają się po wybiciu wszystkich (albo po wyłączeniu zombie); w górę są zawsze otwarte. Liczba pozostałych i przedmioty są pamiętane na każdym odwiedzonym poziomie. Dwa ostatnie zombie widać na minimapie.
- **Fale**: zombie od razu wiedzą, gdzie jest gracz (`Mind.hunter`); po fali dochodzą 4 przedmioty. Schody otwarte.
- **Ucieczka**: brama wyjściowa jest zamknięta, dopóki gracz nie znajdzie klucza (leży daleko od wejścia i wyjścia, HUD podaje odległość). Po 12 s rusza pościg (`PursuitDirector`), który zna położenie gracza; odstępy między zombie maleją z 7 do 2,2 s w 90 s, naraz najwyżej 14. Nie ma powrotu do poprzedniego sektora.
- **Polowanie**: jeden wyznaczony cel (2,5× większe progi) z dwoma strażnikami, najdalej od wejścia; HUD podaje odległość, wyjście otwiera jego śmierć, z celu wypadają 2 przedmioty.
- **Deathmatch**: opis niżej.
- **Wzrok**: 15 m w pełnym świetle, 30% tego w ciemności; kucanie × 0,65, bezruch × 0,8, latarka działa jak jasność 0,85, błysk strzału jak pełne światło na 0,25 s. Kąt ±62°, z bliska ±105°. Dwa promienie w polu gęstości (głowa i tułów), więc mur zasłania, a wybita dziura odsłania. Jasność z zapalonych opraw (`DungeonAmbience.lightAt`): zestrzelona lampa daje kryjówkę. Wykrycie trwa 0,35 s z bliska do 2,8 s na granicy zasięgu.
- **Słuch**: zasięg liczony drogą po korytarzach albo prosto przez mury (2,5× dalej), co krótsze: kucanie 0,9 m, chód 5,5, bieg 13, 9 mm 18, karabiny i strzelba 28–31, wybuch 40, gruz wg √energii. Sam hałas prowadzi najwyżej do szukania w miejscu dźwięku; do pościgu potrzebny jest wzrok, dotyk albo trafienie.
- **Stany** (`core/senses.ts`): śpi → stoi → nasłuchuje (0,25) → szuka (0,55) → goni (1). Po 4 s bez śladu gracza szuka w ostatnim znanym miejscu, po 7 s się uspokaja. Drogi szukających liczy `NavGrid.path`.
- **Wskaźnik wykrycia** (`ui/detect.ts`): łuk w stronę zombie, biały → pomarańczowy → czerwony.
- **Zapasy** (`core/inventory.ts`): amunicja według kalibru, granaty, apteczki (Q: 50 HP po 2 s, bez strzelania), pancerz (pochłania 60% ciosu i tyle samo się zużywa; na falę wybuchu nie działa). Miejsca przedmiotów są w presetach (`MapMeta.loot`; bogatsze: magazyn, cele, karcer, sarkofagi, ślepe końce), 25% zabitych zombie coś zostawia. Ten sam poziom z tym samym ziarnem ma te same przedmioty na starcie.
- **Broń** (`Inventory.weapons`, `weaponFrom`): gra zaczyna się z pistoletem. Na każdym poziomie leży jedna broń, której gracz jeszcze nie ma: strzelba od poziomu 1, 5.56 od 2, 7.62 od 3, RPG od 4; pominięta wraca na następnym. W falach dwie odparte fale liczą się jak kolejny poziom. Amunicja leży tylko do broni dostępnej na danym etapie; druga taka sama broń daje naboje.
- **Skrzynie** (`chest` w `themes/props.ts`, `MapMeta.chests`): drewno w polu gęstości, 2–3 rzeczy na dnie, wieko zdejmuje E (słychać na 4 m) albo zniszczenie. Podnosi się tylko to, co widać z oczu gracza, więc zamknięta skrzynia i krata chronią zawartość. Nowa broń nigdy nie trafia do skrzyni za murem (`shut`: cela bez furtki).
- **Ulepszenia** (`core/upgrades.ts`, `data/upgrades.json`): po zejściu na nowy poziom, a w falach co 2 fale, jedno z trzech losowych (klawisze 1–3, gra stoi): życie, pancerz, przeładowanie, odrzut, kroki, widoczność, apteczka, plecak. Żadne nie zmienia balistyki. Śmierć je kasuje.
- **Trudność** (menu → Poziom i mapa): łatwy, normalny, trudny; mnożniki liczby zombie, obrażeń, tempa wykrycia, łupów i biegaczy.
- **Rekord** osobno dla trybu, mapy i trudności, w pamięci przeglądarki; bez zapisu, gdy w grze włączono nieograniczoną amunicję, B, lot albo wyłączono zombie.
- Koszt zmysłów: ok. 0,14 ms na klatkę przy 6 zombie (Chrome, komputer obciążony).

## Deathmatch (2026-12-25)
Wartości gry [P] w `data/deathmatch.json`. Każdy przeciw każdemu: gracz i 5 przeciwników (trudność zmienia liczbę i celność), do 15 zabić albo 7 minut. Działa na każdej mapie generowanej.
- **Reguły** (`core/deathmatch.ts`, czyste): wynik, odrodzenie po 3 s w miejscu daleko od innych i poza ich wzrokiem, 1,5 s ochrony, samobójstwo zabiera punkt, tabela i miejsce. Rekord: najwięcej zabić, przy remisie krótszy czas.
- **Przeciwnik** (`core/shooter.ts`, czysty): widzi do 40 m w kącie ±65° (z bliska dookoła), promień w polu gęstości, więc mur zasłania. Obraca się do celu, celuje z malejącym błędem, strzela seriami, przeładowuje, zmienia miejsce, idzie do huku i tam, gdzie ostatnio widział cel. Broń: karabin 5.56, pistolet, strzelba, 7.62.
- **Strzał** to ten sam pocisk co gracza (`simulateShot`), więc przebija drewno i kartony, robi dziury i rozbija lampy. Pocisk niesie numer strzelca (`ProjectileSystem.spawn(..., owner)`), a `byShooter` w `main.ts` wyłącza z celów jego własne ciało i włącza ciało gracza (trzy walce: głowa, tułów, nogi). Pocisk leci od oka strzelca, błysk i dźwięk są przy lufie.
- **Obrażenia** (`bulletDamage`): z energii oddanej w ciele, mnożnik i limit dla głowy, tułowia i kończyn; pancerz chroni tułów. Gracz dostaje 60% (`playerDamage`) razy mnożnik trudności.
- **Zapasy**: 8 rzeczy na start, co 15 s do trzech nowych i broń, której gracz nie ma; zabity zostawia amunicję. Przejścia do innych sektorów są zamknięte. Po końcu: Enter = rewanż, N = nowa mapa.
- **Wygląd**: ciała zombie z mundurem, kamizelką, kominiarką i goglami w shaderze (`uSuit`), bieg z nagrań, dłonie na broni z `data/handposes.json` przez IK. Zabity upuszcza broń.
- Nie ma: rzucania granatów przez przeciwników, drużyn, kucania i wychylania zza osłony.

## Piętra (2026-12-26)
- **Nawigacja** (`world/navgrid.ts`): kolumna ma do 3 podłóg (tylko w polach wyższych niż 5 m), komórki sąsiednich kolumn łączą się po wysokości podłogi (stopień ≤ 0,42 m), więc schody i dziury w stropie wynikają z pola, bez opisu mapy. Zapytania przyjmują wysokość `y` (stopy albo oczy); bez niej najniższy poziom, a w lochach wszystko jest jak dawniej.
- **Kamienica** (`themes/town.ts`): 1 lub 2 w każdym kwartale; parter, schody betonowe 15 × 20/25 cm, piętro z 4 oknami, taras z attyką 0,9 m nad tylną izbą. Nośność tym samym testem co reszta presetów.
- **Stanowiska** (`MapMeta.posts`): okna i taras; patrolujący przeciwnik wybiera je z szansą `postChance` i zostaje tam kilka sekund.
- Pole miasta urosło z 693 do 1089 MB (wyższe, ten sam rzut 6 × 5 modułów). Od zapisu 16-bitowego (docs/ARCHITECTURE.md „Zapis pola”) to 654 MB i strony słojów 159 MB; pole ma drugą kopię w workerze fizyki.

## Osłony, granaty i drużyny (2026-12-26)
Liczby gry [P] w `data/deathmatch.json` (`tactics`, `grenade`, `teams`).
- **Osłona** (`core/cover.ts`, czyste): miejsce do 7 m, z którego wzrok przeciwnika nie sięga głowy ani tułowia na całej szerokości ciała, a obok (albo w wyższej postawie) jest skąd strzelać. Osłoną jest wszystko w polu gęstości; zniszczona przestaje działać i strzelec ją porzuca. Fazy w `Shooter.cover`: dojście, krycie (przeładowanie, apteczka), wyjście, strzał.
- **Postawy**: z daleka klęka (od 9 m) albo kładzie się (od 20 m), celuje wtedy dokładniej; wysokość oczu `eyeM` przesuwa broń, wzrok i cel. Leżący nie czołga się.
- **Granaty**: 2 na życie, rzut tam, gdzie zniknął cel (6–15 m), prędkość jak u gracza, tor sprawdzany odcinkami. Przeciwnicy uciekają przed uzbrojonym granatem po czasie reakcji; gracz widzi „GRANAT!” w promieniu 7 m. Zabicie granatem i jego odłamkami liczy się rzucającemu (`owner`).
- **Drużynowy** (`teams`): gracz i dwóch swoich przeciw trzem, do 25 zabić drużyny. Kule i granaty swoich nie ranią, strzelec czeka, gdy swój stoi na linii, a zauważonego przeciwnika przekazuje swoim w pobliżu. Własny granat nadal rani rzucającego.

## Nawigacja (`src/world/navgrid.ts`)
- `WalkColumns` zapisuje dla każdej kolumny węzłów wysokość podłogi z prześwitem 1,6 m.
- `NavGrid` (komórka 0,25 m, stopień ≤ 0,42 m, erozja o 1 komórkę) liczy pole przepływu algorytmem Dijkstry w 8 kierunkach, bez ścinania narożników.
- Zniszczenie pola (`markBounds`) przebudowuje kolumny i komórki w obszarze co 0,4 s; wybita dziura w murze staje się przejściem.
- Pole przepływu do gracza jest liczone co 0,25 s. Gdy cel widać w linii prostej, zombie idzie wprost.

## Zombie (`src/core/zombie.ts`, `data/zombies.json`)
Strefy ciała zbierają energię oddaną tkance przez pocisk (Poncelet, materiał `tissue`, docs/BALLISTICS.md „Tkanka”). Progi są wartościami gry, nie fizjologii:

| Próg | Skutek |
|---|---|
| głowa ≥ 100 J | śmierć |
| tułów ≥ 1500 J (suma) | śmierć |
| noga ≥ 600 J | pełzanie |
| ręka ≥ 400 J | utrata ręki |
| pojedyncze trafienie ≥ 250 J | zachwianie |

Fala w powietrzu: 69 kPa powala, 193 kPa zabija; to progi uszkodzenia płuc i śmiertelności z FM 8-9 (docs/SOURCES.md). Postać za przeszkodą dostaje połowę ciśnienia.

W grze 9 mm FMJ oddaje głowie 100–470 J, czyli jedno trafienie w głowę zabija, a w tułów zachwiewa (ok. 450 J).

Fale: pierwsza ma 3 zombie, każda następna o 2 więcej, i jeszcze o 1 na każdy poziom głębokości; naraz żyje najwyżej 12; przerwa między falami 8 s. Gracz ma 100 HP, które nie odnawia się samo (apteczki, niżej); atak zombie zadaje 18 HP po zamachu 0,45 s.

### Typy zombie, cichy atak i kamień (2026-12-25)
Liczby w `data/zombies.json` (`kinds`, `melee`) i `data/senses.json` to wartości gry [P].
- **Opancerzone** (od poziomu 2): płyta stalowa 3 mm na piersi i plecach oraz hełm 2 mm. To materiał `steel` liczony zwykłym modelem przebijania, bez osobnej reguły: w modelu 9 mm przebija 1,3 mm, a karabiny 8,7–9,3 mm. Boki tułowia, twarz i kończyny są odkryte. Trafienie w blachę ma `SurfaceHit.actor` = id·100 + 50 + część.
- **Krzykacz** (blady, od poziomu 2, nie w falach): gdy zauważy gracza, krzyczy 1,6 s i po 0,45 s alarmuje zombie w zasięgu 24 m, raz. Zabity wcześniej nie zaalarmuje.
- **V**: cios bronią (70 J, zasięg 1,35 m). Zombie, które śpi albo jest odwrócone i nie wie o graczu, ginie po cichu (słychać na 2 m); podpowiedź „[V] Cichy atak”. Zwykły cios słychać na 6 m.
- **X**: rzut kamieniem. Hałas (do 12 m, wg energii odbicia) prowadzi zombie do miejsca upadku, nie do gracza. Szybę może wybić.

## Tłok i reakcje na trafienia (2026-12-24)
- Zombie idą tylko w kierunku, w który patrzą, omijają sąsiadów i leżące ciała; `separateZombies` trzyma odstęp 0,62 m. W symulacji 12 postaci par bliżej niż 50 cm: 33% → 0; w grze przy 7 postaciach najmniej 0,69 m.
- Ręka trafiona bez odcięcia odskakuje i opada bezwładnie na 0,9–2,5 s, od 20% progu odcięcia (380 J) na stałe; bark cofa się razem z nią. Trafiona noga utyka (klip `limp`, 60% prędkości). Siły reakcji [P], dobrane na oko.
- Próg odcięcia ręki i nogi: 1900 J, więcej niż cała energia jednego 5,56. Wcześniej 400 i 600 J oraz pudełka trafień obejmujące stopę i dłoń (33 cm tkanki w goleni z przodu) sprawiały, że urywał ją jeden strzał. Zmierzone w grze, strzał wzdłuż wyciągniętej ręki: 9 mm 290–490 J, 5,56 ok. 1740 J, 7,62 2100–3400 J (odcina).
- Ruch gracza jest wspólny dla wszystkich scen (`core/walker.ts`, `render/playermove.ts`), nie należy do lochów.

## Zombie i gruz (2026-12-25)
- Lecąca lub spadająca bryła zachwiewa, powala albo zabija (`strikeZombie`, model: docs/BALLISTICS.md „Bryła uderza w postać”); duża bryła na leżącej postaci ją przygniata (`pinZombie`).
- Leżące bryły są przeszkodą w siatce przejezdności, zombie je obchodzą. Gracz przez bryły nie przechodzi i dostaje od nich obrażenia.
- Konsola: `__game.dropBox(materiał, [x,y,z] wymiary, [x,y,z] miejsce, [x,y,z] prędkość)`.
- Ręce zombie nadal mogą przechodzić przez kraty i mur.

## Rysowanie i odbiór
- `render/zombiemodel.ts`: 5 postaci na siatce MakeHuman (`public/models/zombies`, własny format binarny, 3 poziomy szczegółu, skóra i ubranie w teksturach), jeden materiał z ranami malowanymi w miejscu trafienia, kikuty i ochłapy. Budowa: `tools/zombie/build_models.py`, `build_lods.mjs`.
- Ruch: `core/skeletal.ts` (czysty: klipy, mieszanie, FK, IK rąk) i `anims.bin` z nagrań ruchu (100STYLE, CMU; `tools/zombie/build_anims.py`): 6 chodów, każdy też w odbiciu lustrzanym (przód klipu = średni kierunek ruchu stóp; `tools/zombie/lean.ts` mierzy pochylenie), bezruch, pełzanie, wstawanie z brzucha i pleców. Na klip nakładane: sięganie rąk do gracza, patrzenie, wzdrygnięcie po trafieniu, żuchwa zgodna z głosem.
- `render/zombies.ts`: raycast (tułów i głowa: pudełka, kończyny: kapsuły wokół kości) oddaje `SurfaceHit` z `actor` = id·100 + część. Po śmierci i powaleniu **ragdoll z brył sztywnych** (`core/bodydoll.ts`: 11 części, XPBD, zakresy stawów, tarcie, zasypianie, napięcie mięśni gasnące po powaleniu, kolizja `fieldCollide` i z kapsułami innych ciał), pęd z `projectileImpulse` i fali. Powalony wstaje klipem od pozy, w której leży. **Odcinanie**: część odpada jako osobne ciało, zostaje kikut; rozerwanie głowy daje ochłapy (`core/ragdoll.ts`, punktowy). `spawn` zwraca null, dopóki modele się nie wczytają (`ready`); fale na to czekają.
- `render/ambience.ts`: tło i mgła wykładnicza, chłodne światło odbite 0,3, słońce ukryte; `DUNGEON_LOOK` w `postfx.ts`.
  - Pula 6 świateł punktowych przypisywanych co 0,15 s do najbliższych świecących opraw, z migotaniem płomienia.
  - Płomienie i poświata jako sprite'y, żarzące się iskry, 1500 drobin pyłu.
  - Latarka (T) to światło stożkowe z cieniem.
  - Oprawa gaśnie, gdy w punkcie mocowania nie ma już materiału.
- `render/dungeonmode.ts`: winieta obrażeń, ekran śmierci (Enter = loch odbudowany). Otwarte menu zatrzymuje zombie i gracza.
- Dźwięk (interfejs `ZombieAudio`): głos z nagrań `zombieVoice` (jęk, warknięcie przed atakiem, ból, śmierć; wysokość i „długość gardła” z `Persona`), trafienie w ciało `flesh` (energia, głowa, przestrzał), kroki `zombieStep`, upadek ciała `bodyFall`, oderwanie `sever`, `zombieHit` i `playerHurt` przy ataku.
- `render/occlusioncull.ts` + `world/occlusion.ts`: ukrywanie siatek chunków zasłoniętych ścianami. Siatka „pełnych” komórek 20 cm z pola gęstości (aktualizowana po zniszczeniach), promienie DDA od kamery do środka i rogów pudełka chunka; budżet 1,2 ms na klatkę (połowa: ukryte siatki w polu widzenia, połowa: obieg wszystkich), chunk widziany zostaje na ekranie ≥ 1 s (dłużej, gdy obieg trwa dłużej), bliżej niż 4 m zawsze, a sąsiedzi (26 chunków) widzianego też (`dilate`, zapas na ruch). Gdy kamera stoi, a pole i liczba chunków się nie zmieniają, nic nie liczy (`still`). Wyłączenie w konsoli: `__game.dungeon.culler.enabled = false`.

## Pomiary (2026-12-24, ten komputer, Chrome, Retina 3420 × 1902)
- Pełna rozdzielczość: 15–22 kl./s; pixel ratio 1: ok. 28 kl./s. Bez cienia latarki +2,5 kl./s.
- Siatka przejezdności ok. 120 ms przy wejściu, przebudowa obszaru 4–7 ms, pole przepływu 8–11 ms. Duży obszar (panel po wybuchu) idzie kaflami 20 węzłów (`TileQueue`, mediana 0,5 ms, najgorszy 4 ms), a leżące bryły pytane są tylko na wysokościach, na których pion przecina ich pudełko: obszar 4,5 × 5,3 m z 33 bryłami 2,0–2,4 s → ok. 0,07–0,09 s łącznie (próba syntetyczna).
- Po ukrywaniu zasłoniętych (2026-12-24, korytarz, pełna rozdzielczość): rysowanych ok. 820 z 1512 chunków, CPU renderu 29 → 5,7 ms, 26 kl./s z ukrywaniem kontra 20 bez. Ogranicza GPU (ok. 31 ms): wyłączenie cienia latarki +1,4 kl./s, świateł i mgły w granicach szumu. Koszt ukrywania 1,2–2 ms. Siatka zasłaniania przy wejściu ok. 40 ms. Pomiar bez sąsiadów; z sąsiadami (domyślnie) w ruchu rysowanych 1100–1400 z 1550, więc zysk w ruchu mniejszy.
- Dziury (chunk widoczny promieniem, a schowany, w polu widzenia; przejście 4 tras 3,5 m/s z obrotem w kierunku ruchu): bez sąsiadów 6–96 klatek ze 116–144 na trasie, do 83 chunków naraz; z sąsiadami 0, 0, 12 i 27 klatek, najgorzej 96 chunków w pojedynczej klatce przy nagłym obrocie za rogiem. Pomiar przy obciążonym komputerze (12,9 kl./s bez ukrywania zamiast 20).
- Wybuchy w lochach (2026-12-24, zgłoszenie „z każdą falą mniej klatek”, ok. 12 strzałów RPG-7 OG-7V): analiza paneli od fali (`world/airload.ts`) trwała 5–7 s obliczeń na wybuch (średnio 20–60 ms na klatkę, kolejka kolejnych wybuchów, spadek do 8 kl./s). Przyczyna: lochy mają > 300 m³ powietrza, więc `interiorPass` uznaje je za otwarte i przerywa zalewanie na 300 tys. komórek, a każdy następny panel zalewał od nowa te same komórki. Teraz zalewanie kończy się po dojściu do przestrzeni znanej jako otwarta, test „pełna komórka” jest zapamiętany na czas analizy, przerwa co 4 tys. komórek: 0,6–0,7 s obliczeń na wybuch, po 8 strzałach klatki jak przed nimi. Przejezdność: zmienione obszary trzymane osobno i przebudowywane po kolei w ok. 3 ms na klatkę (wcześniej jeden prostokąt rósł do całego lochu, ok. 120 ms).
- **Gdzie idzie czas GPU** (2026-12-24, Apple M2, ekran 60 Hz): przy rozdzielczości prawie zerowej 60 kl./s (sufit ekranu), więc geometria (1,4 mln trójkątów w widoku), światła, cień i procesor mieszczą się w klatce; koszt to cieniowanie pikseli ścian. „Pomiar GPU”: 32,5 ms, prosty materiał 9,1 ms, bez tekstur 12,3 ms. Tekstury 1/4 rozdzielczości (16× mniej danych) +1,2 kl./s, więc nie pamięć tekstur; jeden rzut + jedna próbka heksagonu + bez map normalnych 23 → 29,5 kl./s, bez tekstur 48,8: większość to obliczenia shadera (hasze, obroty, mieszanie trzech rzutów). Wstępne przejście z głębią nic nie daje (karta sama pomija zasłonięte piksele). Kierunek: szybka ścieżka shadera ścian (TASKS.md Z6).
- **FSR 1** (`render/upscale.ts`): świat w skali z suwaka „Rozdzielczość renderu” do bufora, EASU + RCAS do płótna w pełnej rozdzielczości (wcześniej mniejsze płótno rozciągane przez przeglądarkę). Klatki w ujęciu z korytarza: skala 0,75 → 24, 0,6 → 29,4, 0,5 → 32,7, 0,4 → 37,1, 0,35 → 39,5 kl./s; przy tej samej liczbie pikseli świata tyle samo co stare rozciąganie (32,7 wobec 33,1 przy 0,5), obraz ostrzejszy. Bufor świata bez MSAA: MSAA w osobnym buforze kosztuje na M2 ok. 6 kl./s (na płótnie było prawie darmowe), więc krawędzie były mniej wygładzone niż dawniej. **Wygładzanie krawędzi** (2026-12-25, ustawienie): SMAA lub FXAA po obróbce obrazu, przed EASU, albo MSAA 4×. Średni czas klatki w korytarzu z kratami (M2, zasilacz, ekran 60 Hz, 3 × 50 klatek na tryb): skala 75%: wyłączone 44,0, SMAA 45,3, FXAA 42,9, MSAA 54,9 ms (różnice SMAA/FXAA w granicach szumu); 35%: 16,6 / 16,7 / 16,7 / 19,6 ms. Rozmiar punktów (`PointsMaterial`) skalowany na czas przejścia świata.
- **Procesor w walce** (raporty perf z gry 2026-12-24: kod gry 31–49 ms, GPU 18–27 ms): render 11–18 ms (1250–3600 wywołań, do 4 mln trójkątów), ciała sztywne 6–10 ms, panele od fali 7 ms, lochy 3–5 ms. Zmiany: pole przepływu tylko po zmianie mapy albo gdy gracz odejdzie > 0,5 m (wcześniej co 0,25 s po 8–11 ms); chunki dalej niż 10 m nie rzucają cienia latarki (`OcclusionCuller.shadowM`; na stojąco 1749 → 1413 wywołań, render CPU 5,0 → 4,7 ms); leżące pociski i odłamki mniejsze niż ok. 1,5 px ukryte (`ProjectileSystem.cullTiny`; 300 odłamków OG-7V na wybuch, każdy 2 wywołania; w scenariuszu 4 × RPG + 3 zombie 1488 → 1310 wywołań, render CPU 6,0 → 5,3 ms); zalewanie pomieszczeń w analizie paneli co 1000 komórek (kroki > 8 ms: 143 → 46 na 3 wybuchy w Node). Renderu 11–18 ms z gry nie odtworzyłem skryptem (u mnie 5–6 ms), więc reszta to do sprawdzenia w raporcie z kolejnej gry.
- **Chunki w `BatchedMesh`** (2026-12-24): nieprzezroczyste siatki wszystkich chunków w jednym buforze, rysowane jednym wywołaniem (multi-draw); culler ukrywa instancje (`ChunkManager.parts`). Start lochów: 1413 → 62 wywołań, render CPU 5,0 → 1,6 ms (kl./s bez zmian, 40: tu rządzi GPU). Walka (4 × RPG, 3 zombie): 1310 → 275 wywołań, render CPU 5,3 → 2,3 ms, 43,2 → 46,4 kl./s. Koszt: bufor ma zapas (lochy: 7,96 mln miejsc na 4,9 mln wierzchołków, ok. 130 MB więcej niż osobne siatki), a powiększenie bufora przesyła go na GPU w całości (do ok. 100 ms; tylko przy ładowaniu mapy, w walce wolne miejsca wystarczają). Cień latarki: odległość `shadowM` dotyczy już tylko szyb (cień paczki to jedno wywołanie). Od 2026-12-26 zamiast jednego bufora są części (`ChunkManager.pages`, kwadraty 8 × 8 chunków, 40 tys. wierzchołków): częściowa zmiana używanego bufora kopiuje na karcie cały bufor, więc jeden duży kosztował 26 ms na klatkę przy 8 zmianach, części ok. 8 ms (próba w osobnej stronie, M2).
- Dawny system zombie (modele z kodu): ok. 1,1–1,9 ms na klatkę; nowego etapu osobno nie mierzono (cała praca CPU przy 5–8 zombie 4–7 ms).
- **Shader i interfejs** (Z6, 2026-12-26, M2, 60 Hz, skala 75%, pomiary parami w jednej karcie): rozmycie tła paneli HUD (`backdrop-filter`) kosztowało 3,5–4 ms i zniknęło (33,8 → 37,9 kl./s); światła bez wkładu i szum z tekstury 3D −2,2 ms; heksagony kosztują 3–3,5 ms, zostają (bez nich widać rzędy), wyłączone tylko dla zapraw; bloom w połowie rozdzielczości ok. 8 → 5 ms (porównanie między przeładowaniami, mniej pewne). Jeden rzut na płaskich ścianach daje tylko 0,4 ms, więc odrzucony. Stary i nowy kod po przeładowaniu: lochy 34–39 → 32–39 ms, poligon 32–34 → 26–29 ms. **60 kl./s przy 75% nieosiągnięte.** `GpuTimer` myli się, gdy klatki się nakładają: mierz czas klatki parami.
- **Tańszy teren** (2026-12-25, M2, ekran 60 Hz): `mergeRuns` w `surfaceNets.ts` (6,87 → 1,15 mln trójkątów), tańsze próbkowanie heksagonalne (`hexProj` w `textures.ts`), płótno najwyżej 2× większe niż bufor świata przy FSR (`applySettings`). Korytarz, kod sprzed zmian (a5f6a4d) i po nich, jeden pomiar na wariant, bez testów w tle:

  | Rozdzielczość renderu | przed | po | z 10 zombie po |
  |---|---|---|---|
  | 35% | 26 kl./s | 47 kl./s | 49 kl./s |
  | 75% (domyślna) | 20 | 28 | 28 |
  | 100% | 11 | 20 | 18 |

  Pomiary bezwzględne wahają się: godzinę wcześniej przy 35% było 60 kl./s i 11 ms GPU, w tej serii ok. 21 ms (przyczyna nieustalona), więc porównuj tylko wartości z jednej serii i zawsze podawaj skalę. **Cel 60 kl./s przy domyślnej skali nie jest osiągnięty**; ogranicza GPU. Walki z wybuchami RPG nie mierzono.
- Otwarte punkty: TASKS.md Z1–Z5.

## Wyposażenie z modeli 3D (2026-12-26)
- Preset stawia obiekt przez `model(b, id, x, z, obrót, y)`, a z przedmiotem na blacie przez `modelLoot` (`themes/props.ts`; miejsce na blacie szuka `shelfTop`, brak równego miejsca = brak przedmiotu). (x, z) to narożnik obrysu po obrocie.
- Nowe presety: `winiarnia`, `kaplica` (skrzynia i figura za zamkniętą bramą, trzeba się przebić), `korytarz_sklad`, `zaplecze`, `ogrodek`.
- Otwarte skrzydło drzwi sięga 1,35 m w głąb, 0,65 m od osi przejścia: duże rzeczy stawiaj w rogach (do 1,3 m) albo między przejściami (2,7–5,3 m) i zostaw co najmniej 1 m wolnej drogi. Skrzydła wiszą zawsze po tej samej ręce, żeby dwa nie zamknęły rogu. Ciasny preset może wymusić `style: "arch"` (bez drzwi).
- Stanowisko strzeleckie z murem bliżej niż 3 m przed oknem jest odrzucane w `buildSector`.
