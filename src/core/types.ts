export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Material {
  id: string;
  name: string;
  densityKgM3: number;
  /** Energia (J) potrzebna do wybicia 1 cm3 materiału. */
  strengthJPerCm3: number;
  /**
   * Statyczny opór wnikania pocisku (MPa) w modelu Ponceleta `p = S + ½·C·ρ·v²` (patrz `penetrationStopDepth`).
   * Domyślnie `strengthJPerCm3`; osobne pole, bo ta sama wytrzymałość służy kruszeniu i wybuchowi, a pocisk w piasku
   * czy cegle jest hamowany głównie bezwładnością materiału, nie jego wytrzymałością.
   */
  penResistMPa?: number;
  /** Współczynnik C oporu bezwładnościowego tego ośrodka (domyślnie `PONCELET_C`); piasek ma większy, bo ziarna odrzucane na boki niosą więcej pędu. */
  penDragC?: number;
  /**
   * Przebicie cienkiej blachy (AF8): praca = `platePerfGPa`·d·t² (wycięcie korka z wygięciem wokół). Drugi mechanizm obok Ponceleta, liczy się
   * łatwiejszy, bez progu grubości. Tylko metale.
   */
  platePerfGPa?: number;
  /** Część grubości trafienia, którą naprawdę zajmuje metal (blacha 1 mm rozmyta na komórkę 2,5 cm: 0,04); opór i gęstość liczone jak dla litego metalu. */
  solidFraction?: number;
  /** Typowa grubość tafli z tego materiału (m) przy budowaniu scen (`DensityField.fillPane`): szyba 4 mm jest blachą cieńszą niż komórka siatki, a nie płytą 2,5 cm z przeskalowaną masą. */
  typicalThicknessM?: number;
  /** 0..1 – jak bardzo materiał „niweluje” przewagę amunicji AP. */
  hardness: number;
  /** 0..1 – skłonność do kruszenia się (większy krater/odpryski). */
  brittleness: number;
  /** Kąt ślizgowy (od powierzchni), poniżej którego rykoszet jest możliwy. */
  ricochetAngleDeg: number;
  /** Ułamek energii zachowany po rykoszecie. */
  ricochetRetention: number;
  /** Maks. odchylenie toru po przebiciu (stopnie) przy pełnej utracie energii. */
  deflectionDeg: number;
  debris: string;
  /**
   * Sposób niszczenia: crumble (kruszenie, nierówny krater i odpryski – beton, cegła, zaprawa),
   * grain (pękanie wzdłuż słojów – drewno), ply (rozwarstwienie warstw krzyżowych – sklejka),
   * ductile (gładkie wgniecenie i wybrzuszenie – stal), powder (pył – gips, ziemia, izolacja),
   * shatter (szkło: dziura, pęknięcia promieniste i pierścieniowe, odłamki odpadają, gdy pęknięcia odetną je od ramy).
   */
  fracture?: "crumble" | "grain" | "ply" | "ductile" | "powder" | "shatter";
  /** Ośrodek miękki, w którym pocisk stabilizowany obrotem traci stabilność i koziołkuje (tkanka, żelatyna); patrz `Ammo.yawDepthM`. */
  tumbles?: boolean;
  /** Szkło (`shatter`): zasięg pęknięć promienistych od trafienia w metrach na pierwiastek z energii oddanej tafli (m/√J); pęknięcia dochodzące do ramy odcinają odłamki. */
  crackReachMPerSqrtJ?: number;
  /** Szkło hartowane: pęknięcia tworzą siatkę o tym oczku (m) w całym zasięgu, więc taflę rozsypuje na drobnicę (naprężenia własne uwalniają się w całej tafli). */
  crackSpacingM?: number;
  /** Warstwa przylegająca do podłoża (tynk, okładzina): energia (J) potrzebna do odspojenia 1 m² od podłoża. Uderzenie w podłoże odspaja krąg o polu E/G. */
  bondEnergyJPerM2?: number;
  /** Szkło klejone (folia PVB): pęknięcia osłabiają i bielą taflę, ale kawałki nie tracą spójności (folia je trzyma). */
  crackCohesive?: boolean;
  /**
   * Wytrzymałość (MPa) połączenia osłabionego zniszczeniem: tyle naprężenia utrzyma przekrój łączący kawałek z resztą,
   * zanim pęknie (strefa przy trafieniu jest skruszona, więc to znacznie mniej niż wytrzymałość litego materiału).
   */
  holdMPa?: number;
  /** Wytrzymałość litego materiału na zginanie (MPa): z naprężeniem rozciągającym wzdłuż włókien i w poprzek nich (belki). */
  flexMPa?: number;
  crossFlexMPa?: number;
  /**
   * Graniczny obrót podpory (°) płyty zginanej falą, po którym płyta ciągliwa (stal, żelbet) przestaje nieść i odpada (zniszczenie niebezpieczne,
   * PDC-TR-06-08 / UFC 3-340-02). Panel złożony bierze najmniejszy z materiałów nośnych; brak = płyta ugina się bez granicy (tylko połączenia).
   */
  blastRotationDeg?: number;
  /** Wytrzymałość litego materiału na ściskanie (MPa): wzdłuż włókien i w poprzek nich (zgniatanie przekroju pod ciężarem). */
  compMPa?: number;
  crossCompMPa?: number;
  /**
   * Zachowanie w ogniu (`core/fire.ts`): przewodność (W/(m·K)), ciepło właściwe (J/(kg·K)), tabela spadku wytrzymałości z temperaturą
   * (°C → ułamek wytrzymałości w 20 °C; brak = bez spadku) oraz temperatura zwęglania (materiał palny przy niej zamienia się w `charTo`).
   */
  fire?: {
    conductivityWmK: number;
    specificHeatJkgK: number;
    strengthTable?: Array<[number, number]>;
    /** Spadek modułu sprężystości z temperaturą (°C → ułamek E w 20 °C; brak = jak `strengthTable`). Stal: k_E,θ (EN 1993-1-2 tab. 3.1). */
    youngTable?: Array<[number, number]>;
    /** Ciepło właściwe zależne od temperatury (°C → J/(kg·K)); brak = stałe `specificHeatJkgK`. Stal: c_a(θ) (EN 1993-1-2 §3.4.1.2, pik przemiany ok. 735 °C). */
    specificHeatTable?: Array<[number, number]>;
    charC?: number;
    /** Materiał, w który zamienia się węzeł po przekroczeniu `charC` (zwęglenie: warstwa zostaje, ale traci wytrzymałość i izoluje). */
    charTo?: string;
  };
  /** Współczynnik tarcia powierzchni pęknięcia (ścinanie przekroju ściskanego: poślizg po skośnym pęknięciu). */
  friction?: number;
  /**
   * Zachowanie przewężenia, na którym wisi oderwany kawałek (zawias):
   * brittle = sztywne i pęka nagle; fibrous = sprężyste i zależne od słojów; ductile = wygina się plastycznie.
   */
  joint?: {
    mode: "brittle" | "fibrous" | "ductile";
    /** Pulsacja drgań kawałka na zawiasie (rad/s): im wyższa, tym sztywniejszy zawias. */
    omega: number;
    /** Tłumienie drgań na zawiasie (stosunek do krytycznego): drewno buja się długo, beton i ziemia prawie wcale. */
    damping?: number;
    /** Moduł Younga (GPa): z geometrii przekroju wynika, jak giętka jest szyjka (cienka deska buja się wolniej niż gruby słup). */
    youngGPa?: number;
    /** Udział wytrzymałości przy rozciąganiu w poprzek włókien (drewno, sklejka); 1 = brak zależności od słojów. */
    crossGrain?: number;
    /** Granica plastyczności (MPa) i kąt zgięcia (rad), po którym wygięte przewężenie pęka (tylko ductile). */
    yieldMPa?: number;
    /** Wytrzymałość doraźna na rozciąganie (MPa): ciągliwy przekrój pęka dopiero przy niej (stal ok. 1,3–1,6 granicy plastyczności); brak = 1,3 × plastyczność. */
    ultimateMPa?: number;
    maxBendRad?: number;
  };
}

export type AmmoType = "FMJ" | "HP" | "AP" | "SLUG" | "HE" | "BUCK";

export interface Ammo {
  id: string;
  name: string;
  caliber: string;
  type: AmmoType;
  massKg: number;
  diameterM: number;
  muzzleVelocityMs: number;
  /** Masa ładunku prochowego (kg) do pędu gazów w odrzucie (AF11); brak = `GAS_MOMENTUM_FACTOR` (np. granatnik bezodrzutowy). */
  chargeMassKg?: number;
  dragCoefficient: number;
  /** Współczynnik kształtu względem krzywej G7 (AF9, pociski karabinowe ostrołukowe ze zbieżną piętką): Cd(M) = i·Cd_G7(M). */
  g7FormFactor?: number;
  /** Mnożnik penetracji – działa proporcjonalnie do twardości materiału. */
  penetration: number;
  /** Mnożnik pola przekroju po deformacji (HP > 1). */
  expansion: number;
  /** Mnożnik kąta rykoszetu (AP < 1, HP > 1). */
  ricochetFactor: number;
  /**
   * Utrata stabilności w ośrodku miękkim (materiał z `tumbles`, docs/BALLISTICS.md „Koziołkowanie w tkance”): długość pocisku (m),
   * droga w ośrodku do obrotu bokiem (m, żelatyna 10%), prędkość, powyżej której obrócony pocisk łamie się na kanelurze (m/s),
   * i część masy, która leci dalej po rozpadzie. Brak `yawDepthM` = pocisk nie koziołkuje przed zatrzymaniem.
   */
  lengthM?: number;
  yawDepthM?: number;
  /** Ciśnienie (MPa), od którego miękki pocisk (płaszcz i ołów) grzybkuje, a z pocisku AP schodzi płaszcz (AF7); brak = pocisk się nie odkształca. */
  deformMPa?: number;
  /** Twardy rdzeń AP: po zdarciu płaszcza dalej wchodzi tylko on (masa, średnica), bez deformacji. */
  core?: { massKg: number; diameterM: number };
  fragmentMs?: number;
  fragmentKeep?: number;
  /** Śrut: liczba kulek w naboju (każda z masą `massKg`, średnicą `diameterM`) i średnica wzoru na metr odległości (m/m); patrz `core/pellets.ts`. */
  pellets?: number;
  patternDiameterPerMeter?: number;
  /** Id głowicy z `warheads.json`: pocisk detonuje przy pierwszym trafieniu (wybuch + opcjonalny strumień kumulacyjny). */
  warhead?: string;
}

/** Głowica: energia wybuchu (J, równoważnik energii chemicznej ładunku) i strumień kumulacyjny (wąski, bardzo szybki rdzeń). */
export interface Warhead {
  id: string;
  name: string;
  blastEnergyJ: number;
  /**
   * Jaka część `blastEnergyJ` trafia do fali w powietrzu (nadciśnienie na szybach): w ładunku kumulacyjnym część energii idzie w strumień
   * i linerę, a fala jest kierunkowa. Domyślnie 1 (ładunek bez liner). Wartość 0,5 dla PG-7 to szacunek: nie ma publicznych danych o masie ładunku.
   */
  airBlastFraction?: number;
  jet?: Omit<Ammo, "id" | "name" | "caliber" | "type" | "warhead">;
  /**
   * Odłamki obudowy (głowica odłamkowa): `count` kawałków stali (masa, średnica i prędkość z równania Gurneya dla ładunku i obudowy)
   * lecących promieniście. To zwykłe pociski w `simulateShot`: ten sam model penetracji, rykoszetu i trafień w cele co każdy pocisk.
   * Połowa, która leci w powierzchnię trafioną przez głowicę, grzęźnie w niej na milimetrach (jej energia jest w kraterze), więc startuje tylko druga.
   */
  fragments?: Omit<Ammo, "id" | "name" | "caliber" | "type" | "warhead"> & { count: number };
  /**
   * Promień źródła wybuchu (m): ładunek rozproszony w chmurze (głowica termobaryczna: paliwo rozpylone i spalone w objętości, nie w punkcie).
   * Energia pozostaje ta sama, ale koszt kruszenia i fluencja liczą odległość efektywną √(r² + R²), więc blisko źródła nie ma
   * kumulacji (płytszy krater), a siła rozchodzi się szerzej. Środek chmury leży przed powierzchnią o `cloudOffsetM` (albo mniej, gdy brakuje miejsca).
   */
  sourceRadiusM?: number;
  cloudOffsetM?: number;
}

export interface Weapon {
  id: string;
  name: string;
  caliber: string;
  /** Grupa szybkiego wyboru (klawisz 1–9): 1 krótka, 2 długa, 3 strzelby, 4 wyrzutnie. Tylko UI. */
  slot?: number;
  rpm: number;
  spreadMoa: number;
  velocityFactor: number;
  /** Pojemność magazynka (strzały) i czas przeładowania (s). */
  magazine: number;
  reloadS: number;
  /** Masa broni (kg): odrzut = pęd pocisku i gazów / masa. */
  massKg: number;
  /** Jaka część pędu pocisku i gazów trafia w strzelca (RPG-7 jest prawie bezodrzutowy: pęd bierze strumień gazów do tyłu). */
  recoilCoupling: number;
}

export interface BulletState {
  pos: Vec3;
  vel: Vec3;
  massKg: number;
  diameterM: number;
  dragCoefficient: number;
  /** Współczynnik kształtu względem krzywej G7 (AF9): Cd(M) = i·Cd_G7(M); brak = stałe `dragCoefficient`. */
  g7Form?: number;
  /** Droga przebyta w ośrodkach z `tumbles` (m), obrócony bokiem, rozpadnięty: stan niesiony między trafieniami. */
  mediumPathM?: number;
  /** Prędkość wejścia w pierwszy ośrodek z `tumbles` (m/s): próg rozpadu dotyczy prędkości uderzenia. */
  mediumEntryMs?: number;
  yawed?: boolean;
  fragmented?: boolean;
  /** Mnożnik pola czoła po zgrzybkowaniu (≥ 1, nie maleje) i czy z pocisku AP został sam rdzeń. */
  deform?: number;
  stripped?: boolean;
}

/** Trafienie w powierzchnię zwrócone przez świat. */
export interface SurfaceHit {
  point: Vec3;
  /** Normalna powierzchni skierowana ku strzelcowi (jednostkowa). */
  normal: Vec3;
  materialId: string;
  /** Odległość od początku promienia. */
  distance: number;
  /** Grubość materiału wzdłuż toru pocisku (m) – od wejścia do wyjścia. */
  thickness: number;
  /**
   * Wejście nie jest wolną powierzchnią, tylko granicą warstw wewnątrz tej samej litej bryły
   * (pocisk właśnie opuścił sąsiednią warstwę innego materiału).
   */
  entryInterface?: boolean;
  /** Wyjście z tej warstwy prowadzi do kolejnej warstwy innego materiału, a nie w powietrze. */
  exitInterface?: boolean;
  /** Identyfikator oderwanego kawałka, w który trafiono (brak = teren). Ustawia warstwa świata. */
  body?: number;
  /** Trafienie w ogniwo łańcucha: identyfikator łańcucha × 10000 + numer odcinka (brak = nie łańcuch). */
  chainSeg?: number;
  /** Trafienie w postać spoza pola (zombie, `render/zombies.ts`): identyfikator postaci × 100 + numer części ciała. Bez śladu w terenie. */
  actor?: number;
  /** Duża mapa (`world/valley.ts`): numer stanowiska budynku, powierzchnia terenu z mapy wysokości, numer drzewa. */
  site?: number;
  ground?: boolean;
  tree?: number;
  /**
   * Trafienie w ruchomy kawałek: punkt, normalna i kierunek strzału w układzie kawałka z chwili strzału.
   * Pocisk dociera z opóźnieniem (lot wizualny), a kawałek zdąży się ruszyć, więc zniszczenia liczymy na tych danych.
   */
  local?: { point: Vec3; normal: Vec3; dir: Vec3 };
}

export interface World {
  raycast(origin: Vec3, dir: Vec3, maxDist: number): SurfaceHit | null;
}

export type ImpactOutcome = "stop" | "penetrate" | "ricochet";

export interface ImpactResult {
  outcome: ImpactOutcome;
  /** Prędkość pocisku po zdarzeniu (wektor). Dla "stop" zerowa. */
  velAfter: Vec3;
  energyBefore: number;
  energyAfter: number;
  energyDeposited: number;
  /** Głębokość wybitego tunelu (m). */
  tunnelDepth: number;
  /** Promień tunelu (m) – wejście. */
  tunnelRadius: number;
  /** Promień krateru/odprysku od strony wyjścia (m); 0 gdy brak przebicia. */
  exitCraterRadius: number;
  /** Stan pocisku po zdarzeniu, gdy się zmienił (koziołkowanie, rozpad na kanelurze, grzybkowanie, zdarcie płaszcza). */
  bulletAfter?: Pick<BulletState, "massKg" | "diameterM" | "mediumPathM" | "mediumEntryMs" | "yawed" | "fragmented" | "deform" | "stripped">;
  /** Promień krateru od strony wejścia (m). */
  entryCraterRadius: number;
  grazingAngleDeg: number;
}

export type TraceEvent =
  | { kind: "impact"; hit: SurfaceHit; result: ImpactResult; /** Jednostkowy kierunek lotu w chwili trafienia. */ dir: Vec3 }
  | { kind: "end"; reason: "slow" | "range" | "max_events"; pos: Vec3; speed: number };
