# Analiza: opóźniony odrzut, znikające i „sklejające się” kawałki (2026-12-22)

Analiza z 2026-12-22. **Stan:** pkt 3.1–3.3 (D1–D3) i 2.1–2.2 (D4–D5) zrobione tego samego dnia (docs/MATERIALS.md „Bez wtapiania”); reszta otwarta. Dowody: kod (`render/fragments.ts`, `main.ts`) i logi z dzisiejszej sesji gry (`logs/crash-2026-12-22T1[01]*`: 58 zgłoszeń `late`, 47 `slow`, 46 `frame`).

## Objawy zgłoszone przez użytkownika
1. Oderwany element po wybuchu z RPG dostaje odrzut dopiero po kilku sekundach.
2. Oderwane elementy znikają i pojawiają się dopiero po uspokojeniu, „sklejone” z resztą.
3. Leżąca, nieprzytwierdzona cegła po trafieniu tylko się kruszy i się nie przesuwa, jakby była przyklejona do podłogi.
4. Opadający element przykleja się do reszty, choć widać, że jeszcze spada albo się osuwa.

---

## 1. Odrzut po kilku sekundach

### Przyczyna
Pęd od fali kawałek dostaje w chwili utworzenia ciała (`spawnDetached` → `fragments.addFromBlast` → `applyBlastImpulse`), a nie w chwili detonacji. Do tego czasu materiał stoi w polu nieruchomo.

Ciało powstaje na końcu łańcucha etapów. Każdy etap ma budżet 3 ms na klatkę (`WORK_BUDGET_MS`, `OVERLOAD_BUDGET_MS`, `SPAWN_BUDGET_MS`, `BLAST_STEP_MS`). Łańcuch wygląda tak:
1. Front wybuchu (`BlastJob.step`, 3 ms na klatkę): 0,3–0,6 s. Na przykład w logu OG-7V: detonacja o 177,52 s, koniec wybuchu o 178,07 s.
2. `finishBlast`:
   - audyt wiszących brył;
   - kruszenie warstwami po 5000 komórek (`crumbleStage`), etap na klatkę;
   - odrywanie warstwami po 5000 komórek (`detachStage`).

   Okno 60×100×60 komórek to ok. 70 warstw w każdej z tych dwóch faz.
3. Analiza przeciążeń (`queueOverload`): start dopiero po `OVERLOAD_DELAY_MS` = 200 ms. Potem `detachOverloadedGen`, 3 ms na klatkę przy 50–150 ms pracy, czyli kolejne 0,3–0,8 s.
4. Kolejka tworzenia ciał (`spawnQueue`): `addFromBlast` zajmuje 10–43 ms na kawałek, prawie w całości przez `addBody` → `buildMesh`, czyli siatkowanie w głównym wątku. W logu kolejki miały naraz 371 etapów i 65 kawałków.

Zmierzone opóźnienia liczone od **końca** wybuchu (od detonacji trzeba dodać jeszcze 0,3–0,6 s):

| kawałek | opóźnienie |
|---|---|
| 300 kg | 0,48 s |
| 241 kg | 0,59 s |
| 336 kg | 0,61 s |
| 544 kg | 1,76 s |
| 14,6 kg na zawiasie | 2,31 s |
| 3 kg na zawiasie | 2,77 s |
| wiszące bryły z audytu | do 7,5 s |

Do tego kawałki z analizy przeciążeń dostają pęd od fali (`job.e.blast`), mimo że powstają sekundę lub dwie po wybuchu. Fizycznie impuls fali działa przez milisekundy, więc w grze widać wybuch, ciszę, a potem kopnięcie.

### Proponowana poprawka
Celem jest, żeby kawałki oderwane bezpośrednio przez wybuch ruszały w ciągu ok. 100 ms od detonacji. Kroki od najtańszego:
1. **Siatka ciała poza głównym wątkiem.** `meshChunk` jest czysty i działa już w workerach (`world/meshjob.ts`). `addBody` może tworzyć ciało od razu, bez siatki, a siatkę zamówić w workerze. Do czasu jej odbioru chunk świata zostaje nieprzebudowany (patrz pkt 2.1), więc kawałek jest cały czas widoczny. Tworzenie ciała spada z 10–43 ms do ok. 1 ms, a `spawnQueue` przestaje być wąskim gardłem.
2. **Kolejność etapów po wybuchu:**
   - odrywanie (`detachFloating`) i audyt brył odciętych frontem przed kruszeniem cienkich resztek;
   - analiza przeciążeń dla okna wybuchu startuje bez opóźnienia 200 ms (to opóźnienie ma sens przy pojedynczych strzałach);
   - kawałki najbliżej ładunku najpierw (`dist2` już to robi, ale tylko w obrębie jednej porcji).
3. **Budżet „chwili wybuchu”:** przez ok. 0,3 s od detonacji suma budżetów następstw rośnie z ok. 12 ms do ok. 20–25 ms na klatkę.
   - To świadome odstępstwo od celu 8,3 ms: krótkie zacięcie w chwili eksplozji jest mniej widoczne niż kawałek, który rusza po 2 s.
   - Wymaga Twojej decyzji (cel wydajności z CLAUDE.md).
4. **Docelowo:** `detachFloating`, `hangingComponents` i `scanSections` w workerze na wycinku pola, tak jak siatkowanie. To zadanie B2 z TASKS.md. Tylko to usuwa opóźnienie bez zacięć; pkt 1–3 je skracają.
5. **Pęd od fali dla późnych kawałków.** Zostaje, bo zniszczenie jest skutkiem wybuchu, ale musi przyjść na czas. Do `addFromBlast` dopisać pomiar opóźnienia (detonacja → ciało) i zgłaszać go przez `late`, żeby widzieć efekt pkt 1–4. Zmniejszanie pędu z czasem byłoby łataniem objawu, nie fizyką.

---

## 2. Znikające kawałki, które pojawiają się dopiero po „sklejeniu”

Są trzy niezależne mechanizmy.

### 2.1 Materiał wycięty z pola, zanim powstanie ciało (główny)
`detachFloating` i `detachPointsGen` usuwają węzły z pola od razu, w etapie kolejki `work`. Ciało i `chunks.markBounds` powstają dopiero w zadaniu `spawnQueue`, czyli po kilkudziesięciu klatkach przy zaległości (65 kawałków w kolejce).

W tym czasie inne etapy przebudowują te same chunki: front wybuchu (`markBounds` co klatkę), kruszenie i audyt. Dziura w ścianie pojawia się więc wcześniej niż ciało. `detachPointsGen` wycina dodatkowo w plastrach przez kilka klatek, więc kawałek może zniknąć częściowo.

**Poprawka:** wycięcie i utworzenie ciała jako jedna operacja. Do wyboru:
- etap odrywania tylko wyznacza węzły, a usunięcie z pola robi zadanie tworzenia ciała;
- `ChunkManager` wstrzymuje przebudowę chunków z „oczekującym wycięciem”, dopóki ciało nie powstanie.

Test: w żadnej klatce suma (materiał w polu + ciała) nie traci węzłów kawałka.

### 2.2 Ciało bez siatki
Kawałek większy niż `DEFER_MESH_CELLS` (120 tys. komórek pola, np. panel ściany z fali w powietrzu 164×100×12) dostaje pustą grupę. Siatka powstaje w `stepMeshJobs` po jednym chunku, 4 ms na klatkę, wspólnie dla wszystkich ciał w kolejce (FIFO).

Ciało w tym czasie spada i jest fizycznie aktywne, ale niewidoczne. Jeśli zdąży się uspokoić (0,6 s), zostaje wtopione w pole (`settle`) i dopiero wtedy widać je jako część świata. Pasuje to dokładnie do objawu „pojawia się po sklejeniu”.

**Poprawka:** jak w pkt 1.1, siatka w workerze, a do czasu jej odbioru materiał zostaje widoczny w siatce świata (chunk nieprzebudowany). Nigdy nie pokazujemy pustej grupy.

### 2.3 Rozsypywanie w pył
- Powyżej `HARD_MAX_BODIES` = 20 swobodnych ciał najlżejszy kawałek *w locie* znika z pyłem (`dissolve`).
- Po `MAX_AGE` = 12 s znika kawałek, który wciąż się rusza.

To jest prawdziwe zniknięcie, bez powrotu, i przy dużym wybuchu dotyczy wielu kawałków naraz. Poprawka w pkt 3.

---

## 3. „Sklejanie”: cegła przyklejona do podłogi, element przyklejony w trakcie osuwania

### Przyczyna
Swobodny kawałek, który „się uspokoił”, jest wtapiany w pole gęstości świata (`FragmentSystem.settle` → `bakeFragment`). Dodatkowo jest obniżany o 0,6 komórki, „żeby wgryzł się w podłoże i był z nim spójny”. Od tej chwili:
- cegła jest częścią terenu: połączona z podłogą tą samą gęstością, bez żadnej granicy obiektu;
- trafienie idzie przez `applyImpact` (kruszenie), a `detachFloating` widzi bryłę połączoną z gruntem, więc nic się nie odrywa i nie ma pędu.

Stąd objaw 3: cegła się kruszy, ale nie przesuwa. Wtopienie następuje za wcześnie i za łatwo z trzech powodów:
1. **Wymuszone wtapianie przy nadmiarze ciał.** W `addBody` przy więcej niż `MAX_BODIES` = 10 swobodnych ciałach wtapiany jest najstarszy kawałek z `rest > 0`. `rest > 0` oznacza tylko jeden krok fizyki (1/240 s) z dwoma punktami styku i prędkością < 0,25 m/s. Kawałek osuwający się powoli albo będący w szczycie odbicia spełnia ten warunek i zostaje przyspawany w locie lub w trakcie zsuwania. Po wybuchu ciał jest prawie zawsze ponad 10, więc to główna przyczyna objawu 4.
2. **Próg „spoczynku” obejmuje powolny ruch.** `settle` następuje po `SETTLE_TIME` = 0,6 s z v < 0,25 m/s i ω < 0,8 rad/s. Ślizg 0,2 m/s albo powolne przewracanie się liczy się jako spoczynek.
3. **Sztuczne tłumienie zamiast tarcia.** Przy kontakcie i v < 0,5 m/s prędkość jest mnożona przez 0,97, a ω przez 0,93 w *każdym* kroku 1/240 s. Stała czasowa wynosi ok. 0,14 s (ω: 0,06 s), niezależnie od materiału i nachylenia. Ślizg i przewracanie gasną więc nienaturalnie szybko, ciało spełnia próg z pkt 2 i jest wtapiane. Tarcie Coulomba (`FRICTION` 0,7) już jest w solverze kontaktów, więc to tłumienie dubluje je w sposób niefizyczny.

### Proponowana poprawka
1. **Nie wtapiać swobodnych kawałków w pole.** Kawałek w spoczynku zostaje ciałem uśpionym (mechanizm `asleep` już istnieje: krok jest pomijany, ciało budzi się po uderzeniu, `kick` i `blast`). Wtedy:
   - cegła trafiona pociskiem dostaje pęd z `projectileImpulse` (5.56 w cegłę 2,5 kg: ok. 1,4 m/s, wyraźne przesunięcie) i kruszy się we własnym polu (`hitFragment`, `split`);
   - gruz z wybuchu zostaje osobnymi bryłami, które fala następnego wybuchu rozrzuca.

   Koszt: uśpione ciała nie liczą kroku. Zostaje:
   - faza szeroka `gatherBodies`: O(ciała aktywne × wszystkie), tanie przy sprawdzaniu kul;
   - rysowanie: jedna siatka na ciało. Przy setkach brył można scalać siatki uśpionych ciał w jedną albo dzielić je na rzadziej odświeżane grupy.
2. **Limit dotyczy ciał aktywnych, nie wszystkich.**
   - `MAX_BODIES` i `HARD_MAX_BODIES` liczą tylko ciała nieuśpione (koszt solvera).
   - Gdy limit wszystkich ciał (pamięć, rysowanie, np. 300) jest przekroczony, najpierw znikają drobne uśpione kawałki daleko od gracza: w pył, a nie wtopione.
   - Kawałek w ruchu nie znika nigdy. Zamiast tego, przy przeciążeniu, solver może dostać mniej iteracji dla ciał daleko od kamery.
3. **Usunąć tłumienie 0,97/0,93 przy kontakcie.** Zostaje:
   - tarcie Coulomba ze współczynnikiem z materiałów (dziś stałe 0,7, patrz AF21 w TASKS.md);
   - opór toczenia (moment ∝ siła normalna × ramię rzędu 1 mm) dla przewracania i toczenia.

   Usypianie (`SLEEP_AFTER_S` = 1 s przy v < 1 cm/s i ω < 0,04 rad/s) zostaje i dotyczy tylko faktycznego bezruchu.
4. **Gruz jako podpora w analizie nośności.** Dziś wtopiony gruz niesie obciążenie jako część pola. Uśpione ciało musi przenosić nacisk przez kontakty: `contactSink` już przekazuje siły styku do świata, a belki (`beams.ts`) mierzą obciążenie ze styku. Do sprawdzenia: stos gruzu na stropie i nadproże z gruzem.
5. **Przedmioty z edytora i scen.** Cegła postawiona w edytorze na podłodze to też pole, czyli ten sam objaw. Pole nie zna granic obiektów. Do wyboru:
   - elementy oznaczone jako „luźne” powstają jako ciała uśpione (`fragments.add` w stanie snu);
   - styk dwóch osobno postawionych elementów jest połączeniem o zerowej wytrzymałości na rozciąganie w `connections.json`. To ten sam model połączeń co dziś, ale samo pole nie dostaje pędu, więc pierwsza opcja jest właściwa dla przedmiotów ruchomych.

### Testy do dodania (vitest, bez przeglądarki)
- Cegła na podłodze jako ciało: po 10 s symulacji nadal jest ciałem (nie wtopiona); po `kick` impulsem 5.56 przesuwa się o kilka–kilkanaście cm (tarcie 0,7: s = v²/(2μg) ≈ 1,4²/(2·0,7·9,81) ≈ 14 cm).
- Klocek na równi o nachyleniu większym niż arctan μ zsuwa się do końca, a nie zatrzymuje po 0,15 s (dziś zatrzymuje go tłumienie).
- Przy 30 ciałach w locie żadne nie znika i żadne nie zostaje wtopione.
- Po wycięciu kawałka w żadnej klatce nie ma dziury bez ciała (pkt 2.1).

---

## 4. Przy okazji znalezione w logach
- **Szyby od fali OG-7V:** „szyba w 10,8 m, 3,9 kPa × NaN (próg 0,0 kPa)” w 11 taflach (log 11:17, `fala w powietrzu`). Współczynnik dynamiczny DLF wychodzi NaN, a próg 0. Szyby pękają więc niezależnie od ciśnienia. Przyczyny nie badałem; prawdopodobnie zerowa grubość lub rozpiętość tafli w `airBlastPlates` (`world/airblast.ts`) dla szyb z `fillPane`.
- **Kolejka następstw:** do 371 etapów naraz (próg `extreme` 600). To ta sama przyczyna co pkt 1.

## Kolejność wdrożenia (propozycja)
Zadania w TASKS.md:
- D1–D3: pkt 3.1–3.3;
- D4–D5: pkt 2.1–2.2;
- D6: pkt 3.4–3.5;
- D7: pkt 4;
- D8–D9: pkt 1, optymalizacja na później.

Wspólna kolejność z audytem fizyki jest w TASKS.md, „Proponowana kolejność”.
1. Pkt 3.1–3.3: bez wtapiania, limit tylko aktywnych ciał, bez tłumienia. Usuwa objawy 3 i 4 oraz większość objawu 2.
2. Pkt 2.1 i 2.2 razem z 1.1: siatka ciała w workerze, wycięcie atomowe z utworzeniem ciała. Usuwa znikanie i skraca opóźnienie.
3. Pkt 1.2: kolejność etapów, bez opóźnienia 200 ms dla wybuchu.
4. Decyzja o budżecie chwili wybuchu (pkt 1.3).
5. B2: analiza nośności i odrywanie w workerze (pkt 1.4).
6. Pkt 3.4–3.5: gruz jako podpora, luźne przedmioty z edytora.
7. Błąd NaN szyb (pkt 4).
