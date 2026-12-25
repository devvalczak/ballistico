# Fizyka brył w osobnym wątku (plan, Z8)

Stan 2026-12-25: etap F1 wdrożony (włączany adresem `?physics=worker`, domyślnie fizyka zostaje w głównym wątku).

**F1, co działa:** `render/physhost.ts` (gospodarz: `FragmentSystem` z `headless`, lustro pola), `render/physworker.ts` (worker), `render/physclient.ts`
(klient: jeden krok w drodze, wynik stosowany na początku następnej klatki), `render/physproto.ts` (polecenia, zdarzenia, kawałki i wycinki pola
w migawkach `snapshotField`). W `FragmentSystem`: `link` (tryb lalki: `update` nie liczy kroków, `applyStep` przyjmuje zdarzenia i pozy),
`hostHooks` (zdarzenia z workera), `addWithId`, `replaceField`, `posesPacked`. Ciała dodane w wątku głównym mają jego id, ciała tworzone
w workerze (podział) id od `WORKER_ID_BASE` = 2²². Każde `markBounds` w głównym wątku wysyła wycinek pola do workera (bez odsyłania zmian, które
przyszły z workera: `applyingRemote`); przy zmianie sceny lustro dostaje całe pole (`init`). Trafienie pociskiem w ciało: pole zmienione w wątku
głównym idzie do workera (`hit`), tam `split`/`remesh`, części wracają zdarzeniami. Test `tests/physworker.test.ts`: ta sama scena wprost
i przez gospodarza (wiadomości przez `structuredClone`) daje położenia identyczne co do bitu, także z podziałem po trafieniu. W grze (Chrome):
skrzynka 65 kg z 3 m spada i ląduje, ciała stoisk zasypiają, bez błędów z workera.

**F1, czego jeszcze nie ma** (w trybie workera okruszek „jeszcze bez obsługi” raz na rodzaj): wybuch w ciałach (`blast` zwraca pustą listę),
pęd od fali dla kawałków z wybuchu (`addFromBlast` dodaje bez pędu), zawiasy i liny (dodawane jako swobodne), łańcuchy, belki (`contactSink`),
`onJointBreak`/`onDissolve`, ekstrema i zrzuty do odtworzenia z workera, raport `perf.physics` (liczy go worker, do wątku głównego nie wraca),
analiza przekrojów po udarze w workerze fizyki (udar idzie tam w plastrach, bez `scanRemote`). Jednoczesna zmiana tego samego wycinka pola po obu
stronach (wątek główny wycina krater, worker kruszy teren udarem) może nadpisać jedną z nich: rzadkie, do rozwiązania w F2.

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

1. **F1 (zrobione 2026-12-25):** gospodarz w workerze i przełącznik (`?physics=worker`, devtools), przy którym `FragmentSystem` w głównym wątku zostaje domyślny. Na początek tylko ciała swobodne, bez zawiasów i lin.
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
