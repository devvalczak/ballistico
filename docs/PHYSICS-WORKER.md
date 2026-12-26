# Fizyka brył w osobnym wątku (plan, Z8)

Stan 2026-12-26: etapy F1–F7 wdrożone; **fizyka brył jest domyślnie w workerze**. Devtools „Fizyka brył w osobnym wątku” przełącza na wątek główny (zapamiętane w `localStorage`, klucz `ballistic.physicsThread`, przeładowanie strony); parametru w adresie już nie ma. Testy i narzędzia (`tools/*.ts`) liczą `FragmentSystem` wprost jak wcześniej.

**Co działa:** `render/physhost.ts` (gospodarz: `FragmentSystem` z `headless`, lustro pola), `render/physworker.ts` (worker), `render/physclient.ts`
(klient: jeden krok w drodze, wynik stosowany na początku następnej klatki), `render/physproto.ts` (polecenia, zdarzenia, migawki pól).
- Ciała dodane w wątku głównym mają jego id, ciała tworzone w workerze (podział, udar) id od `WORKER_ID_BASE` = 2²².
- Pole: każde `markBounds` w głównym wątku wysyła wycinek do lustra (bez odsyłania zmian z workera: `applyingRemote`); teren wykruszony udarem w workerze wraca zdarzeniem `field`; przy zmianie sceny lustro dostaje całe pole (`init`), a stan ustawiony wcześniej poleceniami wraca przez `linkResend`.
- Trafienie w ciało: pole zmienione w wątku głównym idzie do workera (`hit`), tam `split`/`remesh`.
- Wybuch w ciałach: `blast` w lalce wysyła polecenie i zwraca pustą listę zadań; worker liczy zniszczenia i pęd w plastrach 3 ms przed krokiem (bez budżetu: od razu), z tą samą osłoną co gra (teren lustra i ciała), a koniec w każdym ciele wraca zdarzeniem `blastDone` do `onDone`. Kawałek z wybuchu (`addFromBlast`) idzie poleceniem `add` z `blast`, pęd od fali liczy worker (`blastPush`).
- Zawiasy i liny: warunek zaczepu jako dane (`HeldProbe`: punkt albo sześcian wokół przekroju), sprawdzany w lustrze; lina z łańcuchem o id z wątku głównego. Łańcuch liczy worker, lalka dostaje jego stan (pozycje, zerwane ogniwa) w wyniku kroku i ma kopię do rysowania i raycastu; trafienie w ogniwo zrywa je od razu w lalce i idzie do workera (`chainHit`). Rodzaj ciała (zawias, lina) w bitach pozy.
- Zdarzenia: pęknięcie zawiasu (`onJointBreak`), rozsypanie w pył (`onDissolve`, przy `removed`), udar (`impactLog`), ekstremum (ujście `setExtremeSink` w workerze → `extreme` w wątku głównym), zrzut do odtworzenia (`onReplay`).
- Belki: obszary z `BeamSystem.reset` (`setSinkBoxes`), worker sumuje impulsy styków na obszar i krok, lalka woła `contactSink` raz na obszar.
- Zegar (`clock`, dla belek), spowolnienie, `takePhysStats` (zamawiane przy raporcie `perf`, więc raport pokazuje okno sprzed jednego raportu).
- Wygładzanie ruchu (`FragmentSystem.smoothing`, w grze włączone w trybie workera, devtools „Fizyka w workerze: wygładzanie ruchu brył”): lalka trzyma 5 ostatnich póz z workera (`SMOOTH_HIST`) i rysuje bryłę według czasu symulacji, który płynie z tempem odczytanym z wyników, z opóźnieniem równym najdłuższej niedawnej przerwie między wynikami (szybko w górę, powoli w dół). Raycast pocisku i ruch gracza widzą tę samą pozę co rysowanie. Czas z `dt` gry, nie z zegara. Po zmianie pola ciała (nowy środek masy) historia ciała od nowa. Test: bryła spada, wyniki co 1–3 klatki: szarpanie w locie (suma |Δ²y|) 2,81 → 0,30, po osiadnięciu poza równa pozie z workera co do bitu. Koszt: dodatkowe opóźnienie rysowania o najdłuższą niedawną przerwę (w teście 2–3 klatki). W grze nie oglądane.
- Diagnostyka zacięć lalki: okruszki „przyjęcie wyniku kroku” (`lastApplyTiming`) i „etap ciał”.

**Testy** (`tests/physworker.test.ts`, wiadomości przez `structuredClone`): wprost i przez gospodarza co do bitu: klocki z pchnięciami, podział po trafieniu, wybuch w ciałach z kawałkiem z wybuchu, lina z zerwanym ogniwem, zawias stalowy zgięty i zerwany; suma nacisku na belkę (do 6 miejsc); wycinek pola w obie strony.

**W grze (Chrome, 2026-12-26):** e2e w trybie workera 30/31, jak bez workera (oblewa znane L11). Wcześniej L6 oblewało, bo dziennik udarów nie wracał z workera (poprawione: zdarzenie `impact`). Zrzuty do odtworzenia z workera zapisują się do `logs/`.

**Pomiar (F7), 2026-12-26 w nocy:** Chrome, serwer dev, sterta 200 trwałych skrzynek (ok. 210–225 ciał w ruchu), trzy pary przebiegów na przemian (worker, bez workera), okna 10 s po osypaniu się sterty; obciążenie maszyny 3–7 (wcześniejszy pomiar przy 11–15 był niewiarygodny). Statystyki trybu workera są przesunięte o jeden raport.

| | bez workera | worker |
|---|---|---|
| tempo fizyki (pary 1 / 2 / 3) | 0,20–0,24 / 0,26–0,27 / 0,28–0,29 | 0,26–0,32 / 0,46–0,55 / 0,45–0,55 |
| koszt kroku przy ok. 215 ciałach | 8,3–15 ms | 7–8,4 ms (para 1: 14–18,5) |
| etap „ciała sztywne” w wątku głównym, na klatkę | 9–16 ms | 0,2–0,7 ms |
| kod gry w wątku głównym, na klatkę | ok. 10–20 ms | 1,7–2 ms |
| średnia klatka (GPU ok. 40 ms) | 28–41 ms | 30–38 ms |

Wynik: tempo ok. 1,7–1,9× (pary 2–3; plan zakładał 2,3×: budżet 14 ms w workerze, ale jeden krok w drodze i klatki po 33 ms), wątek główny odciążony o całą fizykę brył. Klatka się nie zmienia, bo w tej scenie rządzi GPU. Para 1 była zaraz po starcie i ma gorsze liczby w obu trybach. Wygładzanie ruchu w grze nieocenione wzrokowo (automat nie ocenia płynności). Od 2026-12-26 w drodze są do dwóch kroków, a budżet rośnie do 85% czasu klatki (najwyżej 40 ms); gdy worker liczy panele pod falą, zostaje jeden krok i zwykły budżet (`PhysicsClient.frame`).

**Czego jeszcze nie ma:** podglądu zawiasu (naprężenie, zgięcie, punkt) w devtools lalki (`jointInfo`, nakładki), `inspect`/`debugInfo` z danymi z workera poza rodzajem i stanem snu. Jednoczesna zmiana tego samego wycinka pola po obu stronach (wątek główny wycina krater, worker kruszy teren udarem) może nadpisać jedną z nich: rzadkie.

Dalej: plan podziału `FragmentSystem` między główny wątek i Web Worker (etapy F2–F7).

## Po co

W grze fizyka brył ma budżet `stepBudgetMs` = 6 ms na klatkę w głównym wątku. W stosie gruzu (poligon, 300 brył) daje to tempo 0,2–0,3 (`perf.physics`). Pełzanie po poprawkach z 2026-12-25 już nie trzyma sterty w ruchu bez końca (TASKS.md Z8), ale tempo ogranicza dalej koszt kroku: ok. 0,066 ms na ciało-krok przy 120 Hz.

W workerze fizyka dostaje własny rdzeń:
- Budżet rośnie z 6 ms do ok. 14 ms na klatkę 60 Hz (zostawiamy zapas na komunikaty), czyli tempo ok. ×2,3.
- Główny wątek odzyskuje te 6 ms na rysowanie i resztę gry.

Celu 0,9 w stosie 300 brył to samo nie daje. Szacunek: 0,29 × 2,3 ≈ 0,65.

## Granica wątków

| Zostaje w głównym wątku | Idzie do workera |
|---|---|
| Siatki ciał (`THREE.Group`), rysowanie z pozy | `Body` bez siatek: stan, próbki, pola ciał |
| Kopie pól ciał (raycast pocisku, siatki z `meshRemote`) | Styki, solver, zasypianie i budzenie, udar |
| Raycast w ciała (`CompositeWorld` z `bodyPoses()`) z migawki póz | Lustro pola świata (teren dla styków i podpór) |
| `blast`/`split`/`kick`/`add*` jako polecenia | Wykonanie poleceń na początku kroku |
| Belki (`contactSink`), dźwięki upadków, crashlog | Zdarzenia z powrotem: nowe i usunięte ciała, podziały, zawiasy, ekstrema, nacisk w punktach |

Zasady:
- Klasa `FragmentSystem` zostaje jedna i działa też w tym samym wątku. Testy i narzędzia (`tools/*.ts`) wołają ją bezpośrednio jak dziś, więc wynik co do bitu się nie zmienia.
- Worker to cienki gospodarz:
  - odbiera polecenia;
  - woła `update(dt)`;
  - odsyła pozy (13 liczb na ciało: id, pozycja, kwaternion, v, ω) i zdarzenia.
- Pole świata w workerze to lustro:
  - pierwsza kopia przez `packField`;
  - dalej wycinki z każdego `markBounds` (dziennik `FieldEditLog`, ta sama droga co raporty oderwania).
- Pola ciał przechodzą raz przy tworzeniu, podziale albo wycięciu: `packField`, przenoszone bufory. Siatki dalej liczą workery chunków (`meshRemote`).

## Opóźnienie

**Kopia (`postMessage`):**
- Pozy z kroku N widać w klatce N+1, czyli opóźnienie 8–17 ms.
- Pocisk liczy raycast w ciała z póz sprzed jednej klatki; trafienie i pęd idą do workera poleceniem `kick`.
- Rysowanie można interpolować między dwiema ostatnimi pozami: ruch jest gładki, a opóźnienie rośnie o pół klatki.
- Działa wszędzie, także na GitHub Pages.

**`SharedArrayBuffer`:**
- Pozy bez kopiowania, ale nadal asynchronicznie: worker liczy w tym samym czasie, więc i tak rysujemy ostatni skończony krok.
- Zysk względem kopii jest mały (300 ciał to 31 KB, a klonowanie trwa ok. 0,002 ms).
- Wymaga nagłówków COOP/COEP. Na GitHub Pages da się to tylko obejść service workerem (`coi-serviceworker`), który przy pierwszej wizycie przeładowuje stronę.

## Etapy

1. **F1 (zrobione 2026-12-25; F2–F6 zrobione 2026-12-26, F7 częściowo):** gospodarz w workerze i przełącznik (`?physics=worker`, devtools), przy którym `FragmentSystem` w głównym wątku zostaje domyślny. Na początek tylko ciała swobodne, bez zawiasów i lin.
2. **F2:** lustro pola świata i jego aktualizacje z `markBounds`. Test: styk z terenem po wycięciu krateru jest ten sam w obu trybach.
3. **F3:** polecenia: `add`, `addPersistent`, `addHinged`, `addTethered`, `kick`, `blast`, `split`, `removeBody`, `clear`.
   - `blast` zwraca dziś zadania (`BlastJob`) używane od razu w `main.ts`, więc trzeba je zamienić na zdarzenie „wybuch w ciele skończony” z wynikiem.
4. **F4:** zdarzenia z powrotem:
   - nowe i usunięte ciała, podziały (pola dla siatek i raycastu);
   - `onJointBreak`, `onDissolve`, `onReleaseAttached`;
   - nacisk do belek (`contactSink`: suma na punkt na klatkę);
   - ekstrema i zrzuty do odtworzenia (`onReplay`), okruszki do crashlogu.
5. **F5:** raycast w ciała w głównym wątku z migawki póz i kopii pól (`CompositeWorld`), łańcuchy (`chainRaycast`) i `solids()` dla postaci.
6. **F6:** diagnostyka (już jest: okruszek „przyjęcie wyniku kroku N ms” z rozbiciem wg rodzaju zdarzenia, `FragmentSystem.lastApplyTiming`, gdy przyjęcie trwa > 20 ms, i „etap ciał N ms” z podziałem na siatki lalki i wynik kroku, gdy etap trwa > 40 ms; pierwsza sesja w grze 2026-12-25 miała w tym etapie zacięcia 41 i 213 ms bez znanej przyczyny): `takePhysStats`, `debugInfo`, inspektor i nakładki z danych odesłanych co klatkę albo na żądanie.
   - `guard` i watchdog obejmują worker: błąd w workerze idzie do `logs/` jako zgłoszenie z etapem „fizyka (worker)”.
7. **F7:** e2e w Chrome w obu trybach. Pomiar tempa w stosie 300 brył (devtools „Fizyka brył”) i najgorszej klatki.

## Ryzyka

- Kolejność poleceń w kroku zmienia wynik (solver zależy od kolejności ciał). Polecenia wykonujemy więc w kolejności nadejścia, na początku kroku, a nie w jego trakcie.
- Udar (`flushDeferredImpacts`) i analiza przekrojów (`scanRemote`) wycinają pola ciał w trakcie gry. Wycięcie musi iść w workerze, a wynik (nowe pola) wracać jako zdarzenie podziału.
- Blokady chunków przy wycięciu (`ChunkManager.hold`, `whenMeshed`) zależą od tego, kiedy ciało ma siatkę. Kolejność „ciało w workerze → pole do głównego wątku → siatka → zwolnienie blokady” trzeba zachować.
- Zrzuty do odtworzenia i `tools/replay.ts` muszą działać na stanie z workera (`captureFrameStart` po stronie workera).

## Panele pod falą (2026-12-26)

Ten sam worker liczy `AirPanelJob`, bo ma już aktualne lustro pola (druga kopia mapy kosztowałaby kilkaset MB). Polecenia `panels` i `panelOpenings`, wyniki osobną wiadomością `PanelMsg` (przyrost `hits` i `bends`), nie z krokiem. Analiza idzie w plastrach po 4 ms między poleceniami (`MessageChannel` w `physworker.ts`), wybuchy na zmianę. Pojedynczy plaster bywa dłuższy (p95 13 ms, najgorszy 24 ms) i o tyle może opóźnić krok fizyki. Węzły panelu mogą być starsze niż pole w głównym wątku: przed wycięciem zostają tylko te, które nadal są materiałem. Test zgodności z obliczeniem wprost: `tests/panelworker.test.ts`.
