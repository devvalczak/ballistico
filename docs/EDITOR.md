# Edytor mapy (Tab)

Edytor w grze: `src/render/editor.ts` (interfejs), `src/world/mapedit.ts` (rdzeń: operacje, prefaby, historia, plik; testy w `tests/mapedit.test.ts`, `tests/editorui.test.ts`), `src/world/maps.ts` (budowa pola z pliku mapy), `src/world/presets.ts` (presety stoisk), `src/world/catalog.ts` (katalog edytora: kategorie → rodziny → warianty), `src/world/presetprefab.ts` (preset → prefab, element liniowy z długością), `src/render/ghostmesh.ts` (podgląd), `src/world/street.ts` (scena „Ulica”).

## Model
Mapa = **baza** (`range` – poligon ze stoiskami, `flat` – płaszczyzna 24 × 12 m, `street` – ulica 24 × 11 m z domami, płotami, drzewem, skrzynkami i koszami) + **lista operacji** (`fill`, `erase`, `paint`, `brick`, `paste`) odtwarzanych po kolei. Plik `.map.json` ma kilka KB. Zniszczenia z gry nie są zapisywane: przycisk „Przeładuj scenę” w devtoolsach (i „Przeładuj mapę” w edytorze) odtwarza mapę z bazy i operacji. Scenę przełącza się w devtoolsach (F3 → Scena); edycje każdej sceny zostają w pamięci sesji. Współrzędne w komórkach pola (2,5 cm), górne granice wyłączne, operacje są przycinane do wnętrza pola (węzły 1..n−1).

## Sterowanie
Tab włącza/wyłącza. Kursor jest wolny, PPM + mysz = rozglądanie, WASD/Shift/Spacja/C = lot. LPM = akcja narzędzia, Shift+LPM = usuń kształtem narzędzia, MMB lub Alt+LPM = pobierz materiał spod kursora, kółko = przesunięcie w pionie (Shift: o siatkę), `0` zeruje. `1`–`7` narzędzia: Buduj (blok, kula, walec), Ściana (dwa kliknięcia), Mur z cegieł (dwa kliknięcia, opcjonalny tynk), Gumka, Maluj (zmiana materiału bryły), Zaznacz (dwa kliknięcia; wysokość = pole H), Wklej/prefab. `R` obrót 90° (dla elementu długiego: odwrócenie strony), `F` odbicie, `[` `]` siatka (1–16 komórek), Esc anuluje, Ctrl+Z/Y cofnij/ponów, Ctrl+C/X/V schowek zaznaczenia, Del usuń zaznaczenie, Ctrl+S zapis.

## Podgląd (duch)
Narzędzia Buduj, Ściana, Mur z cegieł i Wklej pokazują **półprzezroczystą siatkę z prawdziwymi materiałami** (`GhostMesh`: pole tymczasowe + ten sam Surface Nets co świat), a obrys z wymiarami w cm leży na niej. Siatka liczy się tylko przy zmianie operacji (i najwyżej co 70 ms przy przeciąganiu ściany); powyżej 6 mln komórek jest sam obrys. Gumka (czerwony), Maluj (niebieski) i Zaznacz (żółty) mają obrys.

## Katalog elementów (kategorie)
Panel „Katalog elementów”: kategorie (Drzwi, Okna, Ściany, Konstrukcje, Ogrodzenia, Miasto, Pojazdy) → rodziny → warianty, z polem szukaj. Np. Drzwi → Drzwi drewniane / stalowe / kartonowe, każde „z framugą” (ościeżnica stoi sama) lub „samo skrzydło” (sztyfty zawiasów wchodzą w ścianę); Okna → jedna albo dwie szyby, rama drewniana / PVC / bez ramy; Belka na słupach → żelbetowa / betonowa / drewniana / stalowa; Płot → drewniany / metalowy / murowany; Miasto → dom (cegła, bale), drzewo, skrzynka na listy, kosz; Pojazdy → samochód czerwony / niebieski / szary (`world/vehicle.ts`) i dawna KAROSERIA (stoisko); oraz dotychczasowe presety stoisk. **Elementy długie** (belki, płoty, ściana szkieletowa, worki) stawia się jak ścianę: dwa kliknięcia, długość i kierunek (x albo z) z odległości (`Preset.linear`, builder dostaje długość). Katalog to tylko ułożenie materiałów: te same wzory dla pocisku, wybuchu i nośności (korona drzewa to materiał zastępczy „liście + gałęzie” o wytrzymałości efektywnej).

## Własne prefaby
Zaznacz fragment → „Zapisz zaznaczenie” (localStorage `bfps.prefabs`). Prefab to gęstość/materiał/słoje skompresowane RLE + base64; obrót zamienia słoje x/z. Domyślnie wkleja tylko materiał (puste komórki nie kasują otoczenia); opcja „wklej też puste komórki” wycina otwory.

## Zapis
localStorage `bfps.maps` (zapis przez Ctrl+S), plik (Pobierz/Wczytaj), autozapis `bfps.autosave` (po każdej zmianie i przy zamknięciu karty). Plik jest sprawdzany przy wczytaniu (format, wersja, materiały).

## Fizyka po edycji
Edycja nie uruchamia fizyki. Po wyjściu z edytora (albo przyciskiem „Sprawdź podparcie teraz”) obszar zmian idzie do tego samego audytu co po wybuchu: bryły bez połączenia z gruntem odpadają jako ciała.

## Blachy (kategoria „Blachy”)
Pięć wariantów blachy stalowej 1 × 1,2 m o grubości 1, 2, 5, 10 i 20 mm (`buildSheet` w `world/catalog.ts`): jedna warstwa węzłów o ułamkowej gęstości (`DensityField.fillSheet`), więc grubość jest prawdziwa, mimo że komórka ma 2,5 cm. Prefaby RLE zapisują gęstość w bajcie, więc grubość przeżywa zapis i wklejenie (test `sheet.test.ts`); stare mapy ładują się bez zmian.

## Obiekty z modeli 3D (2026-12-26)
- `npx tsx tools/voxmodel.ts <plik.gltf> tools/models/<opis>.json data/models/<id>.json` zamienia model glTF na prefab z naszych materiałów i drukuje wymiary, masę, części bez połączenia z gruntem i najbardziej obciążone przekroje (`SLICE="x=46;y=20"`: przekroje w konsoli). Potem wpis w `world/models.ts`, `catalog.ts` i `data/credits.json`.
- Opis: lista reguł, pierwsza pasująca (`node`, `material` = wyrażenia regularne na nazwy z modelu) daje `mat` (`null` = część pominięta) i tryb: `solid` (pełna bryła, `grain`: słoje wzdłuż najdłuższego boku każdej deski), `shell` (powłoka o grubości `t`), `sheet` (jedna warstwa węzłów o grubości blachy lub szyby). `add`: dodatkowe prostopadłościany, np. silnik.
- Powłoka ukośna ma co najmniej |nx| + |ny| + |nz| komórek grubości: cieńsza styka się tylko narożnikami i ma dziurki. Dlatego karoserię robimy z `sheet_steel*` (blacha zastępcza 1 mm), a nie ze `steel`.
- Granice: detale poniżej ok. 2,5 cm znikają, tekstury przepadają, grubości i materiały podajemy sami [P]. Plików źródłowych modeli nie trzymamy w repozytorium.
