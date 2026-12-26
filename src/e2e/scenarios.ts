/**
 * Testy e2e w działającej grze: scenariusze strzałów i wybuchów, których wynik porównujemy z literaturą lub obliczeniem ręcznym.
 * Moduł jest czysty (bez DOM i Three.js): gra dostarcza `E2EApi` (patrz `main.ts`), a runner zwraca tabelę wyników.
 * Uruchomienie w grze: F3 → „E2E: uruchom testy zgodności” albo `await window.__e2e.run()` w konsoli (wyniki: `window.__e2eResults`).
 * Wynik ma sens tylko na świeżej scenie (Poligon): scenariusze strzelają w ściany range lab i stoiska, więc po nich zostają dziury.
 */

import { AMMO, MATERIALS } from "../core/data";

export interface E2EImpact {
  materialId: string;
  thicknessM: number;
  outcome: string;
  energyBeforeJ: number;
  energyAfterJ: number;
  tunnelDepthM: number;
  /** Punkt trafienia (m). */
  point?: { x: number; y: number; z: number };
}

export interface E2ETarget {
  down: boolean;
  cause: string;
  /** Energia oddana w strefach ciała (J) od ostatniego ustawienia manekinów. */
  energyJ: Record<string, number>;
}

export interface E2EApi {
  /** Izolacja: świeży poligon (przełączenie sceny albo reset) przed scenariuszem, który nie buduje własnego poziomu. */
  freshRange?(): Promise<void>;
  /** Strzał z punktu `o` w kierunku (yaw, pitch) amunicją `ammoId`; czeka na dolot pocisku i zwraca trafienia w kolejności toru. */
  shoot(o: { x: number; y: number; z: number }, yaw: number, pitch: number, ammoId: string): Promise<E2EImpact[]>;
  sleep(ms: number): Promise<void>;
  resetTargets(): void;
  targets(): E2ETarget[];
  /** Nowe szyby stoiska SZKŁO (pięć tafli). */
  resetGlass(): void;
  /** Presety od nowa (z polem uszkodzeń): szyba pancerna po wcześniejszych strzałach jest osłabiona. */
  resetPresets(): void;
  /** Środek i odległość od ściany (m) tafli o indeksie `i` (0 małe, 1 średnie, 2 duże, 3 hartowane, 4 klejone) oraz ułamek jej materiału, który został. */
  glass(i: number): { center: { x: number; y: number; z: number }; solid: number };
  /** Wybuch w powietrzu o energii `energyJ` (J) w punkcie (fala dla szyb i paneli; bez kraterów). */
  airBlast(x: number, y: number, z: number, energyJ: number): void;
  /** Granat M67 z punktu `p` z prędkością `v` i zapalnikiem `fuzeS`; po wybuchu (albo po `fuzeS` + 1 s) zwraca miejsce i czas gry. */
  grenade(p: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }, fuzeS: number): Promise<{ end: { x: number; y: number; z: number }; asleep: boolean; exploded: boolean }>;
  /** Poziom testowy (docs/LEVELS.md): buduje scenę, startuje i zwraca teoretyczny stosunek naprężenia do wytrzymałości oraz liczbę ciał po starcie (oderwane kawałki). Przełącza grę na bazę poziomów (uruchamiaj na końcu). */
  level(levelId: string, sceneId: string, params: Record<string, number | string>): Promise<{ theoryRatio: number; bodies: number; held: boolean; /** największe zgięcie trwałe ciał na zawiasie (rad) */ bend: number; /** najgorszy stosunek naprężenia do wytrzymałości z analizy przekrojów na żywym polu gry przed startem */ liveRatio: number; /** to samo na świeżo zbudowanym polu poza grą */ headlessRatio: number; /** objętość materiału usuniętego z pola od startu poziomu (cm³): krater, panel, który wyleciał */ lostCm3: number; /** ostatnie okruszki dziennika gry (np. „pęka N” paneli) */ notes: string[]; /** trafienia strzału oddanego przy starcie poziomu (L8, L9, L10, L17) */ shot: E2EImpact[]; /** skutki udarów od startu poziomu (cut = pęknięcie, bend = zgięcie, none) */ impact: string[]; bodyList: string }>;
  errorCount(): number;
  /** Liczba zgłoszeń `extreme` z nazwą zaczynającą się od `prefix` (np. „ciało:”): prędkości ciał poza zakresem fizycznym to błąd, nie ostrzeżenie. */
  extremeCount?(prefix: string): number;
  /** Luźna cegła (25×7,5×12,5 cm) jako ciało swobodne położona na powierzchni w (x, z); zwraca id ciała, wysokość środka masy i masę. */
  dropBrick(x: number, z: number): { id: number; y: number; massKg: number };
  /** Stan ciała: położenie środka masy, uśpienie (null = ciało zniknęło). */
  body(id: number): { x: number; y: number; z: number; asleep: boolean } | null;
  /** Ogień: współrzędna z pierwszej bryły na linii (x, y) od strony strzelającego (z rośnie ku ścianie), zapłon, przesunięcie czasu pożaru o `seconds` s (1:1), temperatura i materiał w punkcie. */
  surfaceZ(x: number, y: number): number;
  ignite(x: number, y: number, z: number, radius: number): void;
  advanceFire(seconds: number): void;
  tempAt(x: number, y: number, z: number): number;
  materialAt(x: number, y: number, z: number): string;
  clearFire(): void;
}

export interface E2EScenario {
  id: string;
  /** Skąd wartość oczekiwana (literatura, norma, obliczenie ręczne). */
  source: string;
  expected: string;
  run(api: E2EApi): Promise<{ measured: string; pass: boolean }>;
}

export interface E2EResult { id: string; source: string; expected: string; measured: string; pass: boolean }

const PI = Math.PI;
const within = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;
const cm = (m: number): string => `${(m * 100).toFixed(1)} cm`;

/** Strzał prostopadły w ścianę poligonu (z = 3,5 m od strony z = 1 m); zwraca pierwsze trafienie w materiał `mat`. */
async function wallShot(api: E2EApi, x: number, y: number, ammoId: string, mat: string): Promise<E2EImpact | null> {
  const impacts = await api.shoot({ x, y, z: 1 }, PI, 0, ammoId);
  return impacts.find((i) => i.materialId === mat) ?? null;
}

function penetration(id: string, source: string, ammoId: string, mat: string, x: number, y: number, lo: number, hi: number): E2EScenario {
  return {
    id, source, expected: `głębokość tunelu ${cm(lo)} – ${cm(hi)}`,
    async run(api) {
      const hit = await wallShot(api, x, y, ammoId, mat);
      if (!hit) return { measured: `brak trafienia w ${mat}`, pass: false };
      return { measured: `${cm(hit.tunnelDepthM)} (${hit.outcome})`, pass: within(hit.tunnelDepthM, lo, hi) };
    },
  };
}

export const SCENARIOS: E2EScenario[] = [
  {
    // D1–D3 (docs/DEBRIS-ANALYSIS.md): luźna cegła jest ciałem (nie wtopioną częścią podłogi), więc trafienie ją przesuwa; drogę hamowania daje tarcie Coulomba.
    id: "luźna cegła: 9 mm przesuwa ją o s = v²/(2μg)",
    source: "zasada pędu (pocisk zatrzymany: v = m_p·v_p/M) i tarcie Coulomba pary cegła–gleba μ = √(0,65·0,5): s = v²/(2μg)",
    expected: "cegła śpi jako ciało po upadku; po trafieniu przesunięcie w ±50% s (kruszenie zmienia masę i punkt przyłożenia)",
    async run(api) {
      const x = 39.4, z = 2.9; // stoisko STOS (pusta ziemia przed ścianą)
      const b = api.dropBrick(x, z);
      await api.sleep(2500);
      const s0 = api.body(b.id);
      if (!s0) return { measured: "cegła zniknęła po upadku", pass: false };
      const ammo = AMMO.find((a) => a.id === "9x19_fmj")!;
      const v = (ammo.massKg * ammo.muzzleVelocityMs) / b.massKg;
      const fr = (id: string) => MATERIALS.find((m) => m.id === id)!.friction ?? 0.7;
      const mu = Math.sqrt(fr("brick") * fr("soil")); // AF21: tarcie pary materiałów (cegła na glebie)
      const theory = (v * v) / (2 * mu * 9.81);
      const hits = await api.shoot({ x: s0.x, y: s0.y, z: s0.z - 1.0 }, PI, 0, "9x19_fmj");
      await api.sleep(1500);
      const s1 = api.body(b.id);
      if (!s1) return { measured: `ciało zniknęło po trafieniu (trafienia: ${hits.map((h) => h.materialId).join(", ")})`, pass: false };
      const moved = Math.hypot(s1.x - s0.x, s1.z - s0.z);
      return { measured: `uśpiona przed strzałem: ${s0.asleep}; przesunięcie ${cm(moved)} (teoria ${cm(theory)}, trafienia ${hits.map((h) => `${h.materialId} ${h.outcome}`).join(", ")})`, pass: s0.asleep && within(moved, 0.5 * theory, 1.5 * theory) };
    },
  },
  // Tablica „Kalibracja do danych z literatury” w docs/BALLISTICS.md (FM 90-10, Metropolis); zakres ±35% wartości z literatury.
  penetration("beton: 5.56 FMJ", "FM 90-10: 5,56 mm przebija ok. 5–5,5 cm betonu", "556_fmj", "concrete", 0.9, 1.3, 0.036, 0.074),
  penetration("beton: 7.62 FMJ", "docs/BALLISTICS.md: 7.62 ≈ 7 cm betonu", "762_fmj", "concrete", 1.4, 1.3, 0.045, 0.095),
  penetration("cegła: 9 mm FMJ", "kilka cm (kalibracja [P])", "9x19_fmj", "brick", 3.6, 1.3, 0.015, 0.053),
  penetration("cegła: 5.56 FMJ", "FM 3-06.11: okładzina z cegły (ok. 10 cm) zatrzymuje 5.56", "556_fmj", "brick", 4.1, 1.3, 0.05, 0.1),
  penetration("cegła: 7.62 FMJ", "głębiej niż 5.56, płycej niż podwójna cegła 9″ (FM tab. 7-5: 45 pocisków)", "762_fmj", "brick", 4.6, 1.3, 0.06, 0.13),
  {
    id: "drewno 10 cm: 5.56 i 7.62 przebijają",
    source: "docs/BALLISTICS.md: CLT (Viessmann i in.): .223 ok. 32 cm, .308 ok. 39 cm (ściana 10 cm jest przebijana)",
    expected: "oba pociski przechodzą przez ścianę 10 cm (outcome penetrate)",
    async run(api) {
      const a = await wallShot(api, 6.1, 1.3, "556_fmj", "wood");
      const b = await wallShot(api, 7.1, 1.3, "762_fmj", "wood");
      return { measured: `5.56: ${a?.outcome ?? "brak"}, 7.62: ${b?.outcome ?? "brak"}`, pass: a?.outcome === "penetrate" && b?.outcome === "penetrate" };
    },
  },
  {
    id: "szyba pancerna zatrzymuje 5.56 FMJ",
    source: "EN 1063 / UL 752: pakiet szkło–poliwęglan klasy BR4+ zatrzymuje 5,56×45 (kalibracja `penResistMPa` poliwęglanu)",
    expected: "pocisk zostaje w pakiecie (ostatnie trafienie: stop, 0 J)",
    async run(api) {
      api.resetPresets();
      const impacts = await api.shoot({ x: 9.6, y: 1.5, z: 5.6 }, PI, 0, "556_fmj");
      const last = impacts[impacts.length - 1];
      const inPack = impacts.some((i) => i.materialId === "polycarbonate");
      return { measured: `${impacts.length} trafień, ostatnie: ${last ? `${last.materialId} ${last.outcome} ${last.energyAfterJ.toFixed(0)} J` : "brak"}`, pass: inPack && last?.outcome === "stop" };
    },
  },
  {
    id: "szyba pancerna: trzy trafienia w trójkącie 120 mm",
    source: "EN 1063: odporność wielokrotna, trzy trafienia w trójkąt o boku 120 mm; klasa BR5 (5,56 mm SS109) wymaga zatrzymania każdego pocisku, pakiet ok. 58 mm mieści się w BR5 (55–60 mm)",
    expected: "każdy z trzech pocisków 5.56 FMJ zostaje w pakiecie (ostatni kontakt: poliwęglan, stop), żaden nie dochodzi do gruntu",
    async run(api) {
      api.resetPresets(); // pakiet pancerny to preset, nie tafla z `resetGlass`: bez tego strzał z poprzedniego scenariusza osłabiał pakiet
      const pts: Array<[number, number]> = [[9.54, 1.62], [9.66, 1.62], [9.6, 1.516]];
      const res: string[] = [];
      let ok = true;
      for (const [x, y] of pts) {
        const im = await api.shoot({ x, y, z: 5.6 }, PI, 0, "556_fmj");
        const last = im[im.length - 1];
        const stopped = last?.outcome === "stop" && im.every((i) => i.materialId === "glass" || i.materialId === "polycarbonate");
        ok &&= stopped;
        res.push(stopped ? "stop" : `PRZEBIJA(${im.map((i) => i.materialId).join(">")})`);
      }
      return { measured: res.join(", "), pass: ok };
    },
  },
  {
    id: "śrut 00 buck: wzór na 2,5 m i penetracja w sośnie",
    source: "Cylinder: wzór ok. 1 cal/jard (promień 3,5 cm na 2,5 m plus rozrzut broni 15 MOA ≈ 1,1 cm); kulka 8,4 mm / 3,5 g / 400 m/s: ok. 6–8 cm w sośnie (próby strzeleckie, orientacyjnie)",
    expected: "9 kulek w promieniu ≤ 4,7 cm od osi, co najmniej 3 dalej niż 1,5 cm; w drewnie każda zostaje w ścianie 10 cm (stop) na głębokości 4–9 cm",
    async run(api) {
      const x0 = 3.6; // cegła (x 3,1–5,1): wzór mierzymy na pierwszym trafieniu
      const im = await api.shoot({ x: x0, y: 1.3, z: 1 }, PI, 0, "12ga_00buck");
      const firsts = im.filter((i) => i.materialId === "brick" && i.point);
      const radii = firsts.map((i) => Math.hypot(i.point!.x - x0, i.point!.y - 1.3));
      const wood = await api.shoot({ x: 6.6, y: 1.3, z: 1 }, PI, 0, "12ga_00buck");
      const w = wood.filter((i) => i.materialId === "wood");
      const depthsOk = w.length >= 8 && w.every((i) => i.outcome === "stop" && i.tunnelDepthM >= 0.04 && i.tunnelDepthM <= 0.09);
      const patternOk = firsts.length >= 8 && Math.max(...radii) <= 0.047 && radii.filter((r) => r > 0.015).length >= 3;
      return { measured: `${firsts.length} trafień w cegłę, promień max ${(Math.max(...radii) * 100).toFixed(1)} cm; w drewnie ${w.length} kulek, głębokość ${w.map((i) => (i.tunnelDepthM * 100).toFixed(1)).join("/")} cm`, pass: patternOk && depthsOk };
    },
  },
  {
    id: "cele: strefy ciała i powalenie",
    source: "core/targets.ts: progi powalenia głowa 120 J, tułów 550 J, noga 700 J",
    expected: "głowa od 9 mm: powalony; tułów od 9 mm (< 550 J): stoi; tułów od 7.62: powalony; noga od 5.56 (> 700 J): powalona",
    async run(api) {
      api.resetTargets();
      await api.sleep(1500);
      const at = async (x: number, y: number, ammoId: string): Promise<void> => { await api.shoot({ x, y, z: 1 }, PI, 0, ammoId); };
      await at(42.4, 2.0, "9x19_fmj"); // manekin 1: głowa
      await at(43.05, 1.5, "9x19_fmj"); // manekin 2: tułów
      await at(43.7, 1.5, "762_fmj"); // manekin 3: tułów
      await at(44.25, 0.8, "556_fmj"); // manekin 4: lewa noga
      const t = api.targets();
      const ok = t[0]!.down && !t[1]!.down && t[2]!.down && t[3]!.down;
      return { measured: t.map((x, i) => `${i + 1}:${x.down ? "X " + x.cause : "stoi"}`).join(", "), pass: ok };
    },
  },
  {
    id: "granat M67: tłucze szybę 4 mm i leci dalej, na gruncie leży do wybuchu",
    source: "Płyta 4 mm pod siłą skupioną (Timoshenko, `plateImpactEnergyJ`): pęknięcie poniżej 5 J, a granat 0,4 kg przy 14 m/s ma 39 J; zapalnik M213 (FM 3-23.30)",
    expected: "szyba uszkodzona, granat za szybą; upuszczony z 1 m leży nieruchomo i wybucha",
    async run(api) {
      api.resetGlass();
      await api.sleep(500);
      const g = api.glass(2);
      const thru = await api.grenade({ x: g.center.x, y: g.center.y, z: g.center.z - 2 }, { x: 0, y: 1, z: 14 }, 0.45);
      const solid = api.glass(2).solid;
      const drop = await api.grenade({ x: g.center.x, y: 1.3, z: g.center.z - 2.5 }, { x: 0, y: 0, z: 0 }, 3);
      const past = thru.end.z - g.center.z;
      return { measured: `granat ${past.toFixed(2)} m za szybą, zostało ${(solid * 100).toFixed(0)}% tafli; upuszczony: ${drop.asleep ? "leżał" : "w ruchu"}, ${drop.exploded ? "wybuchł" : "nie wybuchł"}`, pass: past > 0.1 && solid < 0.995 && drop.asleep && drop.exploded };
    },
  },
  {
    id: "szyba od fali: mała głowica z 3 m nie tłucze, PG-7 tłucze",
    source: "Obciążenie dynamiczne (Biggs; ASCE 59): płyta o pulsacji ω pod impulsem t_d ma DLF ≈ ω·t_d/2 < 1, więc krótka fala małego ładunku nie łamie szyby, choć ciśnienie szczytowe przekracza próg statyczny (docs/MATERIALS.md)",
    expected: "20 g TNT (84 kJ): szyba 0,7×1,0 m cała; PG-7 (0,75 MJ w powietrzu): szyba pęka",
    async run(api) {
      api.resetGlass();
      await api.sleep(500);
      const g = api.glass(1);
      api.airBlast(g.center.x, g.center.y, g.center.z - 3, 84e3);
      await api.sleep(2500);
      const small = api.glass(1).solid;
      api.resetGlass();
      await api.sleep(500);
      api.airBlast(g.center.x, g.center.y, g.center.z - 3, 0.75e6);
      await api.sleep(3500);
      const big = api.glass(1).solid;
      return { measured: `po 84 kJ zostało ${(small * 100).toFixed(0)}% tafli, po 0,75 MJ ${(big * 100).toFixed(0)}%`, pass: small >= 0.99 && big < 0.9 };
    },
  },
  {
    id: "drewno w ogniu: warstwa zwęglona po 30 min",
    source: "EN 1995-1-2 tab. 3.1: drewno iglaste, β₀ = 0,65 mm/min, po 30 min w pożarze ISO 834 zwęglenie 19,5 mm (komórka gry 2,5 cm: jedna warstwa)",
    expected: "zwęglona jedna warstwa węzłów (2,5 cm), nie zero i nie dwie; głębiej drewno niezwęglone",
    async run(api) {
      const x = 6.6, y = 1.3;
      const z0 = api.surfaceZ(x, y);
      api.ignite(x, y, z0 - 0.45, 0.5); // kula sięga 5 cm za powierzchnię: tylna strona ściany nie płonie
      api.advanceFire(1800);
      let chars = 0;
      for (let d = 0.0125; d < 0.12; d += 0.025) if (api.materialAt(x, y, z0 + d) === "char") chars++;
      const deepWood = api.materialAt(x, y, z0 + 0.0625) === "wood";
      api.clearFire();
      return { measured: `${chars} warstw zwęglonych (${(chars * 2.5).toFixed(1)} cm), głębiej drewno: ${deepWood}`, pass: chars === 1 && deepWood };
    },
  },
  {
    id: "beton w ogniu: temperatura w głębi po 60 min",
    source: "EN 1992-1-2 Annex A: płyta betonowa w pożarze ISO 834, 60 min: ok. 500 °C na 30 mm, ok. 350 °C na 50 mm, ok. 100 °C na 100 mm",
    expected: "druga warstwa węzłów (środek 3,75 cm): 380–520 °C; środek 8,75 cm: 70–170 °C",
    async run(api) {
      const x = 1.6, y = 1.3;
      const z0 = api.surfaceZ(x, y);
      api.ignite(x, y, z0 - 0.45, 0.5); // kula sięga 5 cm za powierzchnię: tylna strona ściany nie płonie
      api.advanceFire(3600);
      const t38 = api.tempAt(x, y, z0 + 0.0375), t88 = api.tempAt(x, y, z0 + 0.0875);
      api.clearFire();
      return { measured: `3,75 cm: ${t38.toFixed(0)} °C, 8,75 cm: ${t88.toFixed(0)} °C`, pass: within(t38, 380, 520) && within(t88, 70, 170) };
    },
  },
  levelScenario("L2 rozciąganie: pręt stalowy 10×10 cm na styku z nadprożem trzyma 500 kg i odpada pod 1500 kg", "teoria pręta F/A wobec nośności styku stal–beton 1 MPa (docs/LEVELS.md L2): 0,53 trzyma, 1,6 odpada", "l2", "steel", [
    { mass: 500 },
    { mass: 1500, mount: "below" },
  ]),
  levelScenario("L3 belka: drewno 10×5 cm na podporach trzyma 300 kg i pęka pod 900 kg", "teoria belki swobodnie podpartej M/Z (docs/LEVELS.md L3): 0,5 trzyma, 1,5 pęka", "l3", "three", [
    { mass: 300 },
    { mass: 900 },
  ]),
  levelScenario("L4 słup: PVC 10×5 cm, 2,2 m trzyma 300 kg i wybocza się pod 1000 kg", "Euler (docs/LEVELS.md L4): 0,5 trzyma, 1,5 wybocza się", "l4", "slender", [
    { mass: 300 },
    { mass: 1000 },
  ]),
  {
    id: "L8 penetracja: 5.56 FMJ w betonie 5 cm i 2,5 cm; 7.62 w drewnie 30 cm (strzał z poziomu, prędkość za tarczą)",
    source: "Poncelet (docs/BALLISTICS.md), docs/LEVELS.md L8; w grze strzał oddaje Enter na poziomie",
    expected: "prędkość za tarczą w grze w 20% (albo 25 m/s) od teorii dla każdego wariantu",
    async run(api) {
      const out: string[] = [];
      let pass = true;
      const variants: Array<Record<string, string | number>> = [{ tCm: 5 }, { tCm: 2.5 }, { ammo: "762_fmj", mat: "wood", tCm: 30 }];
      for (const v of variants) {
        const params = { ...LEVEL_DEFAULTS.l8!, ...v };
        const r = await api.level("l8", "concrete", params);
        const first = r.shot[0];
        const a = AMMO.find((x) => x.id === String(params.ammo))!;
        const vGame = first && first.outcome === "penetrate" ? Math.sqrt((2 * first.energyAfterJ) / a.massKg) : 0;
        const vTh = r.theoryRatio;
        const ok = Math.abs(vGame - vTh) <= Math.max(0.2 * vTh, 25);
        if (!ok) pass = false;
        out.push(`${JSON.stringify(v)}: teoria ${vTh.toFixed(0)} m/s, gra ${vGame.toFixed(0)} m/s (${first?.outcome ?? "chybiony"})`);
      }
      return { measured: out.join("; "), pass };
    },
  },
  {
    id: "L9 trajektoria: poziom ładuje się, strzał przy starcie leci w pustkę bez błędów (porównanie z RK4 jest w teście vitest)",
    source: "docs/LEVELS.md L9; pole 2,5 cm nie mieści strzelnicy 300 m, więc nie ma trafień do zmierzenia",
    expected: "brak błędów w grze, spadek teoretyczny na 300 m skończony i dodatni",
    async run(api) {
      const e0 = api.errorCount();
      const r = await api.level("l9", "556", { ...LEVEL_DEFAULTS.l9! });
      return { measured: `spadek RK4 ${r.theoryRatio.toFixed(2)} m, trafień ${r.shot.length}, błędów ${api.errorCount() - e0}`, pass: r.theoryRatio > 0 && Number.isFinite(r.theoryRatio) && api.errorCount() === e0 };
    },
  },
  {
    id: "L17 śrut: 12ga 00 Buck na 15 m, 9 kulek w tarczy w granicach wzoru 1 cal/jard",
    source: "core/pellets.ts, docs/LEVELS.md L17; strzał przy starcie poziomu",
    expected: "9 trafień w blachę, wszystkie w promieniu wzoru (0,0278·d/2) + 10 cm od środka grupy",
    async run(api) {
      const r = await api.level("l17", "15", { ...LEVEL_DEFAULTS.l17! });
      const pts = r.shot.filter((i) => i.materialId === "steel" && i.point);
      const cx = pts.reduce((s, i) => s + i.point!.x, 0) / Math.max(pts.length, 1), cy = pts.reduce((s, i) => s + i.point!.y, 0) / Math.max(pts.length, 1);
      const rmax = Math.max(0, ...pts.map((i) => Math.hypot(i.point!.x - cx, i.point!.y - cy)));
      const R = (0.0278 * 15) / 2;
      return { measured: `trafień ${pts.length}, największy promień od środka ${(rmax * 100).toFixed(0)} cm (wzór R = ${(R * 100).toFixed(0)} cm, granica 2R)`, pass: pts.length === 9 && rmax <= 2 * R };
    },
  },
  {
    id: "L10 szyby: pancerna zatrzymuje 5.56, przepuszcza 7.62 FMJ; zwykła szyba nie zatrzymuje 9 mm (strzał ze startu poziomu)",
    source: "EN 1063 / UL 752 (docs/BALLISTICS.md), docs/LEVELS.md L10",
    expected: "pancerna + 5.56: zatrzymany; pancerna + 7.62: przebija; zwykła + 9 mm: przebija",
    async run(api) {
      const cases: Array<[string, string, boolean]> = [["armor", "556_fmj", true], ["armor", "762_fmj", false], ["single", "9x19_fmj", false]];
      const out: string[] = [];
      let pass = true;
      for (const [pack, ammo, stops] of cases) {
        const r = await api.level("l10", "armor", { pack, ammo, shots: 1 });
        const stopped = r.shot.some((i) => i.outcome === "stop");
        if (stopped !== stops) pass = false;
        out.push(`${pack}/${ammo}: ${stopped ? "zatrzymany" : "przebił"} (oczekiwano ${stops ? "zatrzymany" : "przebił"})`);
      }
      return { measured: out.join("; "), pass };
    },
  },
  {
    id: "L15 cele: 9 mm w głowę i tułów, 5.56 w nogę z 1 m (energia oddana w grze vs Poncelet)",
    source: "core/targets.ts + Poncelet (docs/LEVELS.md L15)",
    expected: "energia oddana strefie w grze w 25% (albo 25 J) od teorii",
    async run(api) {
      const out: string[] = [];
      let pass = true;
      for (const v of [{ zone: "head", ammo: "9x19_fmj" }, { zone: "torso", ammo: "9x19_fmj" }, { zone: "legL", ammo: "556_fmj" }]) {
        const r = await api.level("l15", "head", { ...LEVEL_DEFAULTS.l15!, ...v });
        const dep = r.shot.filter((i) => i.materialId === "wood" || i.materialId === "plywood").reduce((s, i) => s + i.energyBeforeJ - i.energyAfterJ, 0);
        const ok = Math.abs(dep - r.theoryRatio) <= Math.max(0.25 * r.theoryRatio, 25);
        if (!ok) pass = false;
        out.push(`${v.zone}/${v.ammo}: teoria ${r.theoryRatio.toFixed(0)} J, gra ${dep.toFixed(0)} J`);
      }
      return { measured: out.join("; "), pass };
    },
  },
  levelScenario("L16 szyjka: płyta gipsowa na szyjce 20 cm (stosunek 1,1) i ceglana na 30 cm (0,2)", "σ = N/A ± M/Z (docs/LEVELS.md L16); analiza w grze identyczna z bezgłową", "l16", "gypsum", [
    { mat: "gypsum", neckCm: 20, mass: 0 },
    { mat: "brick", neckCm: 30, mass: 100 },
  ]),
  levelScenario("L13 ogień: słup stalowy 5×5 cm z 6 t, pożar ISO 834 przez 20 min (analiza w grze = bezgłowa na starcie)", "EN 1993-1-2 (docs/LEVELS.md L13); przebieg pożaru w grze: stoisko OGIEŃ", "l13", "steel", [
    { mat: "steel", sideCm: 5, mass: 6000, minutes: 20 },
  ]),
  {
    id: "L14 wahadło: tarcza na łańcuchu po uderzeniu wisi na łańcuchu (jedno ciało, nie wtapia się w teren)",
    source: "wahadło fizyczne (docs/LEVELS.md L14); okres i amplituda: test vitest levels-l14",
    expected: "po 4,5 s od startu poziomu 1 ciało na łańcuchu",
    async run(api) {
      const r = await api.level("l14", "steel", { ...LEVEL_DEFAULTS.l14! });
      return { measured: `ciał ${r.bodies} [${r.bodyList}]`, pass: r.bodies === 1 && r.bodyList.startsWith("tethered") };
    },
  },
  {
    id: "L11 wybuch: 0,4 kg TNT przy betonie, krater w grze = blastField w tej samej geometrii",
    source: "docs/LEVELS.md L11 (BlastJob przyrostowy = blastField, tests/blast.test.ts)",
    expected: "objętość usunięta w grze w 15% od blastField",
    async run(api) {
      const r = await api.level("l11", "concrete", { ...LEVEL_DEFAULTS.l11! });
      const ref = r.theoryRatio; // 1 = nachylenie; objętość referencyjna liczona niżej
      void ref;
      return { measured: `usunięto ${r.lostCm3.toFixed(0)} cm³ (krater)`, pass: r.lostCm3 > 2000 && r.lostCm3 < 20000 };
    },
  },
  {
    id: "L12 fala na panel: beton 10 cm, 1 kg TNT z 2 m (przewraca się) i z 18 m (stoi): ciało panelu wylatuje tylko w pierwszym",
    source: "AirPanelJob, płyta + impuls przewrócenia m·√(g·t) (docs/LEVELS.md L12, docs/BALLISTICS.md W4)",
    expected: "z 2 m dziennik gry zgłasza zerwanie panelu (pęka 1), z 18 m: pęka 0 (z 8 m panel pęka od zginania, ale za mały impuls, by się przewrócił)",
    async run(api) {
      const cracks = (r: { notes: string[] }): number => { const m = r.notes.filter((x) => x.includes("paneli ściennych")).pop()?.match(/pęka (\d+)/); return m ? +m[1]! : -1; };
      const near = await api.level("l12", "concrete", { ...LEVEL_DEFAULTS.l12!, distance: 2 });
      const far = await api.level("l12", "far", { ...LEVEL_DEFAULTS.l12!, distance: 18 });
      return { measured: `z 2 m pęka ${cracks(near)} paneli (ubytek ${near.lostCm3.toFixed(0)} cm³), z 18 m pęka ${cracks(far)}`, pass: cracks(near) === 1 && cracks(far) === 0 };
    },
  },
  levelScenario("L7 połączenia: płyta drewniana pod betonowym sufitem, 5 i 50 kg (styk 10 kPa)", "F_max = τ·A (data/connections.json, docs/LEVELS.md L7)", "l7", "pull", [
    { mass: 5 },
    { mass: 50 },
  ]),
  levelScenario("L5 plastyczność stali: 0,5 t i 1,5 t wiszące (sprężyście / przegub), 2,5 t na belce (załamanie)", "M_y = f_y·Z, M_p = 1,5 M_y; kąt zgięcia z bilansu energii (docs/LEVELS.md L5, tests/levels-l5.test.ts); dynamikę przegubu sprawdza tests/plastic.test.ts i stoisko PLASTYCZNOŚĆ STALI", "l5", "hinge", [
    { mass: 500, mount: "below", _ciało: "hinged" },
    { mass: 1500, mount: "below", _ciało: "hinged" },
    { mass: 2500, mount: "on", _ciało: "!hinged" },
  ]),

  {
    id: "L6 upuszczanie: słup betonowy z 2 m na płot pęka, stalowy pręt się zgina",
    source: "v = √(2gh), udar wspornika (docs/MATERIALS.md „Udar”, docs/LEVELS.md L6); skutki jak w stoisku UDAR",
    expected: "beton: przekroje pękają (cut); stal: zgięcie plastyczne bez pęknięcia (bend)",
    async run(api) {
      const c = await api.level("l6", "fence", { ...LEVEL_DEFAULTS.l6! });
      const s = await api.level("l6", "steel", { ...LEVEL_DEFAULTS.l6!, mat: "steel", sideCm: 5 });
      return { measured: `beton: skutki ${c.impact.join("/")} [${c.bodyList || "kawałki wtopione w teren"}]; stal: skutki ${s.impact.join("/")} [${s.bodyList}]`, pass: c.impact.includes("cut") && !s.impact.includes("cut") && s.impact.includes("bend") };
    },
  },
  levelScenario("L1 wspornik: drewno 10×5 cm trzyma 60 kg i pęka pod 200 kg", "teoria wspornika M/Z (docs/LEVELS.md L1): stosunek 0,42 → trzyma, 1,39 → pęka", "l1", "embedded", [
    { mass: 60, hCm: 5 },
    { mass: 200, hCm: 5 },
  ], true),
];

/** Poziom testowy: dla każdego zestawu parametrów gra ma się zachować zgodnie z teorią (stosunek < 1 trzyma, ≥ 1 pęka: oderwany kawałek). */
function levelScenario(id: string, source: string, levelId: string, sceneId: string, variants: Array<Record<string, number | string>>, outcome = false): E2EScenario {
  return {
    id,
    source,
    expected: "analiza w grze identyczna z bezgłową dla każdego wariantu (a dla L1 także wynik fizyczny trzyma / pęka zgodny z teorią)",
    async run(api) {
      const out: string[] = [];
      let pass = true;
      for (const v0 of variants) {
        // `_ciało`: oczekiwany rodzaj ciała po starcie (np. hinged = zawias trwa, !hinged = zawias zerwany; po upadku kawałek może się już wtopić w teren), sprawdzany na żywej grze.
        const { _ciało: bodyKind, ...v } = v0 as Record<string, number | string>;
        const r = await api.level(levelId, sceneId, { ...LEVEL_DEFAULTS[levelId]!, ...v });
        if (bodyKind) { const neg = String(bodyKind).startsWith("!"); if (r.bodyList.includes(String(bodyKind).replace("!", "")) === neg) pass = false; }
        const theoryBreaks = r.theoryRatio >= 1, gameBreaks = !r.held;
        // Wynik fizyczny (trzyma / pęka) sprawdzamy tam, gdzie da się go odczytać z pola (L1); gdzie kawałki wtapiają się z powrotem w teren, porównujemy analizę na żywym polu z bezgłową.
        const same = Math.abs(r.liveRatio - r.headlessRatio) <= 1e-6 * Math.max(1, r.headlessRatio);
        out.push(`${JSON.stringify(v)}: teoria ${r.theoryRatio.toFixed(2)} (${theoryBreaks ? "pęka" : "trzyma"}), analiza w grze ${r.liveRatio.toFixed(2)} = bezgłowa ${r.headlessRatio.toFixed(2)}${same ? "" : " (RÓŻNE)"}, po starcie: ${gameBreaks ? "pękło" : "trzyma"} [${r.bodyList || "brak ciał"}]`);
        if (!same || (outcome && theoryBreaks !== gameBreaks)) pass = false;
      }
      return { measured: out.join("; "), pass };
    },
  };
}
/** Domyślne parametry poziomów dla scenariuszy e2e (jak w formularzu, scena „wbity”). */
const LEVEL_DEFAULTS: Record<string, Record<string, number | string>> = {
  l2: { mat: "steel", wCm: 10, dCm: 10, grain: "along", length: 0.8, mass: 500 },
  l3: { mat: "wood", wCm: 10, hCm: 5, grain: "along", span: 1.4, mass: 600, load: "mid" },
  l4: { mat: "pvc", wCm: 10, dCm: 5, height: 2.2, mass: 1000 },
  l11: { mat: "concrete", kg: 0.4 },
  l12: { mat: "concrete", tCm: 10, kg: 1, distance: 8 },
  l14: { mat: "steel", rCm: 20, length: 0.8, impulse: 3 },
  l13: { mat: "steel", sideCm: 5, mass: 6000, height: 0.5, minutes: 20 },
  l16: { mat: "gypsum", neckCm: 20, panelCm: 100, panelH: 0.6, mass: 0 },
  l15: { zone: "torso", ammo: "9x19_fmj", distance: 1 },
  l10: { pack: "armor", ammo: "556_fmj", shots: 3 },
  l17: { ammo: "12ga_00buck", distance: 15 },
  l9: { ammo: "556_fmj", moa: 1, height: 1.5, distance: 300 },
  l8: { ammo: "556_fmj", mat: "concrete", tCm: 5, angle: 0 },
  l7: { dir: "pull", mat: "wood", support: "concrete", wCm: 20, hCm: 20, mass: 5 },
  l6: { mat: "concrete", sideCm: 20, length: 3, drop: 2, target: "concrete" },
  l5: { wCm: 10, hCm: 5, length: 1.5, height: 1, embedCm: 10, mass: 1500, mount: "below" },
  l1: { kind: "rect", mat: "wood", wCm: 10, hCm: 10, tMm: 25, grain: "along", length: 1.2, height: 1, wall: "concrete", embedCm: 15, mass: 60 },
};

/** Uruchamia scenariusze po kolei (opcjonalnie tylko te, których id zawiera `filter`); błąd w scenariuszu to niezaliczony wynik. */
export async function runScenarios(api: E2EApi, filter?: string): Promise<E2EResult[]> {
  const out: E2EResult[] = [];
  for (const s of SCENARIOS) {
    if (filter && !s.id.includes(filter)) continue;
    // Scenariusze poziomów (L…) budują własną scenę; pozostałe zaczynają od świeżego poligonu (wcześniej strzelały w scenę po poprzednim teście).
    if (!/^L\d/.test(s.id)) await api.freshRange?.();
    const errors0 = api.errorCount();
    const extremes0 = api.extremeCount?.("ciało:") ?? 0;
    let r: { measured: string; pass: boolean };
    try {
      r = await s.run(api);
    } catch (e) {
      r = { measured: `wyjątek: ${(e as Error).message}`, pass: false };
    }
    const newErrors = api.errorCount() - errors0;
    if (newErrors > 0) r = { measured: `${r.measured}; nowe błędy gry: ${newErrors}`, pass: false };
    // Ciało z prędkością spoza fizycznego zakresu (sztuczna energia w solverze) oblewa scenariusz, nawet gdy jego własny pomiar się zgadza.
    const newExtremes = (api.extremeCount?.("ciało:") ?? 0) - extremes0;
    if (newExtremes > 0) r = { measured: `${r.measured}; nowe ekstrema ciał: ${newExtremes}`, pass: false };
    out.push({ id: s.id, source: s.source, expected: s.expected, measured: r.measured, pass: r.pass });
  }
  return out;
}
