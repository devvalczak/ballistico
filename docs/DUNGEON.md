# Lochy z zombie

Tryb gry na bazie `dungeon` („Lochy (zombie)” w menu scen i devtoolsach). Cały loch jest polem gęstości: każdą ścianę, filar, kratę i belkę liczy ten sam model materiałów i nośności co reszta gry. Zombie trafia się balistyką tkanki.

## Scena (`src/world/dungeon.ts`)
- Obrys 24 × 4 × 14 m; obwodowe mury ceglane 0,4 m (`buildBrickWall`), posadzka na 0,4 m.
- Krypta (x 0,5–14, z 0,5–8,5): dwa sklepienia kolebkowe, gurt ceglany, 4 filary ceglane, przejścia łukowe.
- Korytarz (z 8,9–10,9) pod sklepieniem; 4 cele z kratami stalowymi co 0,15 m (cela 2 otwarta), prycze z desek.
- Magazyn (x 14,4–23,5): belki sosnowe co 1,2 m i pomost z desek (bez nasypu: naprężenie ok. 54 MPa przekroczyłoby wytrzymałość sosny), beczki, skrzynie, regał, studnia ceglana.
- Klatka schodowa: 6 stopni po 0,15 m na podest, drzwi z desek z gruntem za nimi.
- Oprawy: 11 pochodni (uchwyt stalowy 5 × 10 cm i kij) i 4 lampy (wieszak stalowy, blacha, szyby). Przekrój mocowań ≥ 5 × 10 cm, bo cieńsze elementy są dla analizy łączności „nitką”.
- Budowa ok. 0,4 s, ok. 540 MB pamięci (pole 960 × 160 × 560 węzłów). Analiza przekrojów nienaruszonej krypty: 0 przeciążeń.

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

Fale: pierwsza ma 3 zombie, każda następna o 2 więcej; naraz żyje najwyżej 12; przerwa między falami 8 s. Gracz ma 100 HP i regeneruje 4 HP/s po 5 s bez obrażeń; atak zombie zadaje 18 HP po zamachu 0,45 s.

## Rysowanie i odbiór
- `render/zombies.ts`: postać z prostopadłościanów na stawach, animacja chodu, pełzania, ataku, upadku i wstawania. Raycast OBB oddaje `SurfaceHit` z `actor` = id·100 + część. Trafienie rozpryskuje krew (pula 700 cząstek) i zostawia ślad na podłodze i na ścianie za ranami wylotowymi.
- `render/ambience.ts`: tło i mgła wykładnicza, światło otoczenia 0,06, słońce ukryte.
  - Pula 6 świateł punktowych przypisywanych co 0,15 s do najbliższych świecących opraw, z migotaniem płomienia.
  - Płomienie i poświata jako sprite'y, żarzące się iskry, 1500 drobin pyłu.
  - Latarka (T) to światło stożkowe z cieniem.
  - Oprawa gaśnie, gdy w punkcie mocowania nie ma już materiału.
- `render/dungeonmode.ts`: chodzenie z grawitacją, skokiem i kolizją z polem (ślizg po osiach), winieta obrażeń, ekran śmierci (Enter = loch odbudowany). Otwarte menu zatrzymuje zombie i gracza.
- Dźwięk: `AudioEngine.groan` (jęk, słychać do 30 m) i `zombieHit` (uderzenie).

## Pomiary (2026-12-24, ten komputer, Chrome, Retina 3420 × 1902)
- Pełna rozdzielczość: 15–22 kl./s; pixel ratio 1: ok. 28 kl./s. Bez cienia latarki +2,5 kl./s.
- Siatka przejezdności ok. 120 ms przy wejściu, przebudowa obszaru 4–7 ms, pole przepływu 8–11 ms.
- Otwarte punkty: TASKS.md Z1–Z4.
