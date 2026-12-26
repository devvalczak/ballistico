# Dolina i broń ciężka (baza `valley`, 2026-12-26)

Poligon dużej skali: 1024 × 768 m prawdziwej rzeźby terenu (dolina górnego Sanu w Bieszczadach, okolice dawnego Tworylnego), rzeka, las i wieś „Zakole”. Rzeźba, koryto, zasięg i wysokość lasu pochodzą z pomiaru laserowego (docs/SOURCES.md „Dolina”). **Zmyślone:** nazwa, zagrody, płoty, stanowiska dział. Droga idzie śladem widocznym w pomiarze.

## Sterowanie
5 haubica 155 mm, 6 moździerz 120 mm, 7 bomba Mk 82 (cel = punkt pod celownikiem), 8 zapalnik (uderzeniowy / ze zwłoką / w powietrzu), 9 liczba strzałów (1 / 4 / 8), 0 powtórz ostatni ogień, N lornetka ×8. E przy haubicy: obsługa z bliska (LPM ogień, PPM celownik ×4, E wyjście). F3 „Dolina i broń ciężka” → „Odbuduj dolinę”. Edytor (Tab) i minimapa są na tej mapie wyłączone.

## Budowa
- Jedno pole 2,5 cm nie obejmie doliny (setki miliardów węzłów). **Teren** to siatka wysokości 1 m (`world/terrain.ts`), a w lejach kafle 25 cm; **każdy budynek i przęsło płotu** ma własne pole 5 cm w obróconym układzie (`world/valleyhouses.ts`, `PlacedSite` w `world/valley.ts`). Te same materiały i ten sam kod: `BlastJob`, `AirPanelJob`, `scanSections`, `FragmentSystem`.
- **Wątki** (`render/sitehost.ts`, `siteworker.ts`; 2–6): budynek trafia do wątku dopiero, gdy dosięgnie go fala (> 3,5 kPa, płot > 14 kPa, najwyżej 12 domów na wybuch) albo pocisk; wcześniej jest instancją gotowej siatki. Najmocniej trafiony dom liczony jest pierwszy i dostaje wątek prawie dla siebie (`load`). Odłamki czekają na koniec następstw wybuchu. Kafel siatki w trakcie następstw przebudowuje się najwyżej co 350 ms.
- Kolejność w `blastGen`: panele oceniane są na polu **sprzed** krateru, potem krater, potem wycięcie paneli i jedna analiza nośności. Po kraterze wyrwa odciążałaby sąsiednie płyty i ściany stały mimo 90 kPa w pokoju.
- Główny wątek tylko rysuje i liczy trafienia (`render/valley/`). Pole główne gry jest tu puste (32³).
- Mapę buduje `tools/valley/build_terrain.py` (teren) i `layout.py` (zagrody → `data/valley.json`). Bez gry: `npx tsx tools/valleysim.ts <dom> "x,y,z" <MJ> <udział fali> <s>`.

## Modele
- **Lej** (`craterFor`): D = 0,8·W^⅓, głębokość D/4 (Luccioni i Ambrosini; rozrzut ok. 30%). Zwłoka i zanik nad ziemią: [P].
- **Drzewo** (`core/tree.ts`): impuls ciśnienia dynamicznego na koronę kontra praca złamania pnia; pień przy ładunku przecięty do 0,5·W^⅓ m. Wszystkie stałe [P], progu nie porównano z pomiarem.
- **Gazy w pomieszczeniu** (`core/gasroom.ts`, `world/gasroom.ts`): docs/BALLISTICS.md. [P].
- **Zapalnik**: zwłoka haubicy 10 ms [P] (przy nominalnych 50 ms pocisk 563 m/s przelatuje dom na wylot); deski płotu go nie uzbrajają; uderzeniowy działa też na lustrze wody.

## Ograniczenia
- Bryły z dwóch budynków nie zderzają się ze sobą, a drzewa nie uderzają w domy. Leje mają gładkie dno i nie odsłaniają warstw gruntu.
- Pełne zawalenie domu trwa dłużej niż w rzeczywistości: następstwa Mk 82 w domu piętrowym liczą się ok. 4–5 s, a opadanie idzie w zwolnionym tempie, dopóki wątek nie nadrobi (100–300 brył).
- Bryły wchodzą w siebie o centymetry (pole 5 cm): ekstrema „przenika przez sąsiada”.
- Domy mają same ściany, stropy, dach, okna i drzwi, bez mebli i instalacji. Zombie i przeciwników tu nie ma.
