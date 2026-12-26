import * as THREE from "three";
import type { Material, SurfaceHit, TraceEvent } from "../core";
import { dirToLocal, pointToLocal, type BodyPose } from "../world/composite";
import type { SolidBody } from "../world/bodysolids";
import { DEFAULT_FRICTION, DEFAULT_ULTIMATE_RATIO, RECT_SHAPE_FACTOR, ductileRotationCapacity, ductileRupture, hardeningFactor, hingeOmega, plasticRatio, sectionStresses } from "../core/section";
import { MIN_FRAGMENT_POINTS, crumbleThin, detachPoints, componentSizes, fragmentFromField, fragmentFromFieldGen, surfaceSamples, type Fragment, type Neck } from "../world/detach";
import { VerletChain, LINK_PITCH } from "../world/chain";
import { FieldWorld } from "../world/raycast";
import { DensityField, ISO, materialIdFromIndex, type Bounds, ISO_D } from "../world/field";
import { scanSections, scanSectionsGen, type ScanOptions, type Section } from "../world/structure";
import { snapshotBuffers, snapshotField, type ScanRequest } from "../world/scanjob";
import { blastBodyVelocity, blastReach, compressiveStrengthPa } from "../core/blast";
import { projectileImpulse } from "../core/collision";
import { extreme } from "../core/extremes";
import { copyFieldRegion, packField, packFloats, unpackField, unpackFloats, type BodyState, type ReplayDump } from "./replay";
import { BlastJob, blastDamageRange, type BlastResult } from "../world/blast";
import { POSE_W, POSE_ASLEEP, POSE_HINGED, POSE_TETHERED, applyRegion, blastDoneFromMsg, fragFromMsg, fragToMsg, fragTransfer, type PhysCmd, type PhysEvt, type PhysStepResult } from "./physproto";

/** Wynik wybuchu w polu jednego ciała (`FragmentSystem.blast`, `onDone`): do gruzu, pyłu i logów po stronie gry. */
/** Lalka z wygładzaniem: ile ostatnich póz z workera trzymamy (opóźnienie rysowania do najdłuższej przerwy między wynikami z tego okna). */
const SMOOTH_HIST = 5;

export interface BodyBlastDone {
  bodyId: number;
  massKg: number;
  result: BlastResult;
  /** Środek zniszczonej objętości (świat, m); null: nic nie zniszczono. */
  crater: THREE.Vector3 | null;
  /** Kruszenie cienkich resztek po wybuchu (świat). */
  crumbled: { removed: number; materialIdx: number; center: THREE.Vector3 } | null;
  /** Liczba części po rozpadzie (1: ciało w całości). */
  parts: number;
  /** Czas od wywołania `blast` do końca (ms) i liczba plastrów. */
  ms: number;
  slices: number;
}
import { IMPACT_MIN_SPEED, collisionEnergy, crushedVolume, plasticBendAngle, plasticMoment, reducedMass, maxSoilContactForce, soilBearingCapacityPa } from "../core/collision";
import { CHUNK, meshChunk, type MeshData } from "../world/surfaceNets";
import { addChunkMeshes } from "./chunks";

/**
 * Domyślna częstotliwość kroku fizyki (Hz); w grze regulowana w devtools (`FragmentSystem.stepHz`). 120 od 2026-12-25 (Z8): po usunięciu luk zależnych
 * od kroku (CCD, przegub plastyczny, trwały styk gęstych próbek, limit wypadkowej warm startu, budzenie w punkcie dotyku) gruz zasypia jak przy 240,
 * a sam solver kosztuje ok. 0,6 czasu przy 240 Hz (`tools/streetsim.ts`, 3 sceny: 19,1 zamiast 31,5 s); wszystkie testy przechodzą przy obu.
 */
const DEFAULT_STEP_HZ = 120;
/** Częstotliwość, w której wyrażone są stałe liczone w krokach (WAKE_EVERY_STEPS, JOINT_HELD_EVERY, MAX_STEPS_PER_FRAME): czas = kroki / 240 Hz. */
const BASE_STEP_HZ = 240;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const scaleDir = (d: { x: number; y: number; z: number }, k: number) => ({ x: d.x * k, y: d.y * k, z: d.z * k });
const MAX_STEPS_PER_FRAME = 8;
/** Najwięcej czasu symulacji nadrabianego w jednej klatce (s): 8 kroków po 1/240 s, niezależnie od częstotliwości kroku. */
const MAX_CATCHUP_S = MAX_STEPS_PER_FRAME / BASE_STEP_HZ;
const GRAVITY = 9.81;
const RESTITUTION = 0.12;
const FRICTION = 0.7;
/**
 * Kawałki nie są wtapiane w pole świata (D1): w spoczynku zasypiają i zostają osobnymi ciałami, więc trafienie albo fala je przesuwa.
 * Limit ciał dotyczy wszystkich (pamięć, rysowanie): po jego przekroczeniu w pył (`onDissolve`) idą najpierw drobne uśpione kawałki
 * daleko od gracza (`viewer`). Kawałek w ruchu nie znika nigdy (D2).
 */
const MAX_TOTAL_BODIES = 300;
/**
 * Aktywnych (nieuśpionych) ciał ponad tyle: kawałki dalej niż `FAR_SOLVER_M` od gracza liczą solver z połową iteracji (koszt solvera rośnie
 * z liczbą ciał w ruchu; dalekiego ciała nie widać na tyle dokładnie, by rozróżnić 4 i 8 iteracji). Bliskie liczą się zawsze w pełni.
 */
const ACTIVE_BUDGET = 20;
const FAR_SOLVER_M = 15;
/**
 * Opór toczenia: ramię (m), na którym siła normalna styku przeciwdziała obrotowi (moment = N·e). Rząd 1 mm odpowiada
 * twardym materiałom budowlanym na twardym podłożu (współczynnik oporu toczenia e/R ≈ 0,001–0,01 dla brył rzędu 10 cm).
 */
const ROLLING_ARM_M = 0.001;
/** Marsz promieni wybuchu w polu dużego ciała idzie w plastrach tej długości (ms). */
const BODY_BLAST_SLICE_MS = 4;
/** Pole kawałka większe niż tyle komórek (np. panel ściany 164×100×12) dostaje siatkę stopniowo; `MESH_SLICE_MS` na klatkę. */
const DEFER_MESH_CELLS = 120_000;
const MESH_SLICE_MS = 4;
const ITERATIONS = 8;
/** Pęd od fali poniżej tej prędkości (m/s) pomijamy: niewidoczny, a budziłby uśpione ciało. */
const BLAST_MIN_SPEED = 0.05;
/** Zbieżność solvera: zmiana prędkości ciała od kontaktu w iteracji poniżej tego (m/s, 0,1 mm/s) kończy iteracje. */
const CONVERGED_DV = 1e-4;
/** Ułamek impulsu kontaktu z poprzedniego kroku, od którego startuje solver (warm start; < 1 tłumi przeskoki przy zmianie zbioru kontaktów). */
const WARM_START = 0.9;
/** Limit impulsu startowego (warm start) w krokach ciężaru: (prędkość zbliżania + WARM_CAP_G·g·dt) / masa efektywna styku. */
const WARM_CAP_G = 4;

/** Prędkość (m/s) ruchomego ciała, od której budzi uśpione ciała w swoim zasięgu. */
const WAKE_SPEED = 0.25;
/** Składowa pionowa normalnej udaru, od której ciało uderzone z góry liczy się jako podparte (przenosi udar na podporę). */
const SHOCK_UP = 0.5;
/**
 * Próbki dużego ciała (LOG-T1): wybór najdalszych punktów jest postępujący, więc pierwsze 512 to rzadki zestaw rozłożony po całej bryle jak dawniej
 * (ciało leży na nich jak dawniej), a dalsze (do odstępu 10 cm, `sampleBudget`) dają styk z terenem tylko wtedy, gdy są już w materiale (gęstość ≥ ISO + `DENSE_SAMPLE_D`,
 * ok. 0,4 cm): cienka ściana, która wcisnęła się między rzadkie próbki. Z innymi ciałami tylko rzadki zestaw (patrz `gatherBodies`). Płaska płyta na ziemi nie dostaje przez to tysięcy styków (koszt solvera bez zmian),
 * a sprawdzenie gęstości w próbce jest tanie.
 */
const COARSE_SAMPLES = 512;
const DENSE_SAMPLE_D = 0.1;
/**
 * Kontakt wyprzedzający (speculative contact): próbka tuż przed powierzchnią (gęstość ≥ ISO − SPECULATIVE_D, szczelina do ok. 5 mm) też jest kontaktem,
 * z dozwolonym zbliżeniem o szerokość szczeliny w tym kroku. Bez tego styk ciała leżącego na innym ciele (próbki na samej powierzchni) pojawiał się
 * i znikał co krok: ściana 2,25 t na czterech cegłach miała 2–5 punktów styku naraz, podskakiwała z prędkością 0,16 m/s i wyciskała cegły.
 */
const SPECULATIVE_D = 0.15;
/**
 * Szczelina z ruchu w kroku (ciągłe wykrywanie styku, CCD): próbka, która w tym kroku przejdzie dalej niż szczelina kontaktu wyprzedzającego
 * (`SPECULATIVE_D`, ok. 1,1 cm), jest sprawdzana wzdłuż swojej drogi w kroku (v_punktu·dt) co SWEEP_STEP_CELLS komórki, a miejsce wejścia w materiał
 * (gęstość = ISO) doprecyzowuje SWEEP_BISECT podziałów. Trafienie daje kontakt wyprzedzający z normalną z powierzchni i szczeliną wzdłuż normalnej.
 * Bez tego głębokość wnikania przed pierwszym kontaktem rosła z długością kroku (blok spadający z 1 m: 1,8 cm przy 240 Hz, 3,7 cm przy 120 Hz),
 * a z nią normalne z gradientu wewnątrz materiału (krawędzie, naroża) i wypychanie: wynik udaru i odbicia zależał od częstotliwości kroku.
 */
const SWEEP_STEP_CELLS = 0.5;
const SWEEP_BISECT = 5;
/** Prędkość (m/s), poniżej której podparte ciało jest podporą nieruchomą (sprzężenie jednostronne, `backs`): spoczynek z drganiami solvera. */
const BACK_SPEED = 0.1;
/** Korekta wnikania ciało–ciało w solverze (Baumgarte): ułamek głębokości ponad PENETRATION_SLOP usuwany w jednym kroku, i jej górna granica (m/s). */
const PAIR_BAUMGARTE = 0.2;
const MAX_PAIR_BIAS = 0.3;
/** Swobodny kawałek bez ruchu tak długo (s) zasypia. */
const SLEEP_AFTER_S = 0.5;
/**
 * Bezruch swobodnego kawałka: przez SLEEP_AFTER_S nie oddalił się od położenia z początku okna o więcej niż REST_DRIFT_M ani nie obrócił
 * o więcej niż REST_TURN_RAD. Chwilowa prędkość nie jest dobrą miarą: solver kontaktów (krok 1/240 s) drga na poziomie g·dt ≈ 4 cm/s
 * wokół stałego położenia, a powolne pełzanie (ślizg, przewracanie) przesuwa ciało dalej. Szybszy ruch niż CALM_SPEED / CALM_OMEGA
 * od razu przerywa okno.
 */
const REST_DRIFT_M = 0.005;
const REST_TURN_RAD = 0.02;
const CALM_SPEED = 0.1;
const CALM_OMEGA = 1.0;
/** Uśpiony swobodny kawałek co tyle kroków (0,1 s) sprawdza (tanio, bez kroku fizyki), czy jego podpora jeszcze istnieje. */
const WAKE_EVERY_STEPS = 24;
/** Podpierające ciało przesunięte o tyle (m) od chwili zaśnięcia budzi kawałek, który na nim leży. */
const SUPPORT_MOVE_M = 0.01;
/**
 * Sąsiad jest podporą uśpionego kawałka, gdy w kroku zaśnięcia naciska na niego impulsem ≥ tego ułamka ciężaru (m·g·dt) i siłą nie skierowaną
 * w dół bardziej niż NEIGHBOR_SUPPORT_DOWN (F_y > −0,5·|F|). Ruch takiej podpory budzi kawałek (`supportLost`); ciało leżące na kawałku
 * tylko go dociska, a samo dotknięcie bez nacisku niczego nie podtrzymuje.
 */
const NEIGHBOR_SUPPORT_SHARE = 0.02;
const NEIGHBOR_SUPPORT_DOWN = 0.5;
/** Maks. odległość punktu zawieszenia od powierzchni ciała (m), powyżej której zawias jest zwalniany. */
const HINGE_MAX_OFFSET = 0.1;
/** Granice bezpieczeństwa solvera (rad/s, m/s): wyżej to już błąd numeryczny, nie fizyka. */
const MAX_OMEGA = 800;
const MAX_SPEED = 100;
/** Najwyższa prędkość ciała (m/s), także punktu na obrysie i skoku w klatce: powyżej to błąd solvera, nie fizyka cegły. Kawałki muru tuż przy ładunku (pędem fali, `blastBodyVelocity`) dochodzą do kilkudziesięciu m/s; 80 m/s to szacunek (nie potwierdzony w źródle), wyżej zgłaszamy. */
const MAX_BODY_SPEED = 80;
/** Diagnostyka bilansu energii: stała zaniku skumulowanej nadwyżki (s) i zapas na szum numeryczny jako podniesienie ciała o tyle metrów. */
const ENERGY_PUMP_TAU_S = 1;
const PUMP_SLACK_M = 0.005;
/** Przenikanie: tyle próbek w pełni wewnątrz cudzej bryły przez tyle sekund to zgłoszenie. */
const PENETRATION_SAMPLES = 3;
const PENETRATION_LOG_S = 0.25;
/** Wykrywacz przenikania dużej bryły przez sąsiada (`checkBigOverlap`): od tej masy, co tyle klatek. */
const BIG_OVERLAP_KG = 200;
const BIG_OVERLAP_EVERY = 6;
/** Zawias bez funkcji `held` (zrzut do odtworzenia; wektory i kwaterniony jako tablice, `pivot` i `restW` w świecie). */
export type JointData = Omit<Joint, "held" | "pivot" | "rl" | "q0" | "n" | "q00" | "acc" | "force" | "ignore" | "restW"> & {
  pivot: number[]; rl: number[]; q0: number[]; n: number[]; q00: number[]; acc: number[]; force: number[]; ignore: number[]; restW: number[];
};
function jointData(j: Joint): JointData {
  const { held: _h, pivot, rl, q0, n, q00, acc, force, ignore, restW, ...rest } = j;
  return { ...rest, pivot: pivot.toArray(), rl: rl.toArray(), q0: q0.toArray(), n: n.toArray(), q00: q00.toArray(), acc: acc.toArray(), force: force.toArray(), ignore: Array.from(ignore), restW: Array.from(restW) };
}
function jointFromData(d: JointData, pivot: THREE.Vector3, restW: Float32Array, held: () => boolean): Joint {
  return {
    ...d, pivot, rl: new THREE.Vector3().fromArray(d.rl), q0: new THREE.Quaternion().fromArray(d.q0), n: new THREE.Vector3().fromArray(d.n), q00: new THREE.Quaternion().fromArray(d.q00),
    acc: new THREE.Vector3().fromArray(d.acc), force: new THREE.Vector3().fromArray(d.force), ignore: Uint8Array.from(d.ignore), restW, held,
  };
}
/** Klucz pary ciał niezależny od kolejności. */
/**
 * Klucze styków do warm startu (`warm`): w obrębie 2³⁰ na ciało teren zajmuje 0..4095 (indeks próbki, do 4096 próbek), a styk z innym ciałem
 * 4096 + id sąsiada·1024 + próbka (z innymi ciałami tylko pierwsze COARSE_SAMPLES próbek). Dawniej styk z ciałem miał (id + 1)·1024 + próbka,
 * więc próbki terenu od 1024 dzieliły klucz ze stykami z ciałami o id 0–2: styk z terenem startował od cudzego impulsu.
 */
export const terrainContactKey = (bodyId: number, sample: number): number => bodyId * 2 ** 30 + sample;
export const pairContactKey = (bodyId: number, otherId: number, sample: number): number => bodyId * 2 ** 30 + 4096 + (otherId % (2 ** 20 - 5)) * 2 ** 10 + (sample % 1024);
/** Pamięć styku między krokami: impuls normalny, tarcie (wektor w świecie), normalna styku od strony ciała próbki (`n` dla styku własnego, −`n` dla `rev`). */
type WarmEntry = [number, number, number, number, number, number, number];
const WARM_W = 7;
const pairKey = (a: { id: number }, b: { id: number }): number => (a.id < b.id ? a.id * 2 ** 26 + b.id : b.id * 2 ** 26 + a.id);
/** Zrzut do odtworzenia: historia kroków ciała, układ migawki z początku klatki, limity zrzutu (liczba w sesji, ciała w grupie, węzły terenu). */
const HIST_STEPS = 16;
const HIST_COLS = 11;
const FS_LEN = 34;
const REPLAY_MAX = 30;
const REPLAY_PER_NAME = 3;
const REPLAY_BODIES = 250;
const REPLAY_TERRAIN_NODES = 4_000_000;
/** Okno średniej tempa symulacji (s czasu gry). */
const TEMPO_WINDOW_S = 0.5;
/** Penetracja (m) tolerowana bez korekty: stabilne leżenie zamiast ciągłego wypychania. */
const PENETRATION_SLOP = 0.002;
const CORRECTION = 0.7;
const MAX_CORRECTION = 0.04;
/** Głębsze wnikanie w inne ciało uznajemy za nakładanie się od narodzin (kawałki wycięte obok siebie) i nie rozpychamy go. */
const MAX_PAIR_DEPTH = 0.08;
/**
 * Od tej gęstości w próbce (głębiej niż (0,75 − ISO)·1,5 komórki ≈ 9 mm) styk ciało–ciało bierze normalną przeciw własnej normalnej próbki
 * („wraca tam, skąd weszła”) zamiast z gradientu gęstości drugiego ciała. Gradient przy powierzchni jest dokładny, ale słabnie ku nasyceniu
 * (d = 1) i w cienkiej części zmienia zwrot z kroku na krok (próbka o d 0,88–1,0 w kawałku obok: normalna w górę i w dół na przemian,
 * kawałek 5 kg skakał o 4 mm na krok przez 7 s, `tools/settle.ts 80 2`). Dawniej dopiero od d = 1: na 32 stertach × 80 kawałków mediana
 * zaśnięcia 8,6 s i 4 sterty w ruchu po 16 s; od 0,75: 6,6 s i 0 (0,6: 5,9 s i 1; 0,5: gorzej niż 1).
 */
const OWN_NORMAL_DENSITY = 0.75;
/** Prędkość zbliżania (m/s), od której kontakt się odbija; wolniej leżenie i toczenie bez podskoków. */
const BOUNCE_SPEED = 1.5;
/** Po udarze ciało nie wywołuje kolejnego przez tyle sekund (odbicia i toczenie to nie osobne udary). */
const IMPACT_COOLDOWN = 0.4;
/** Punkty styku zbieramy jeszcze tyle sekund po pierwszym kontakcie: element opadający prawie płasko dotyka drugim końcem kilka ms później, a podpora to wszystkie punkty styku. */
const IMPACT_WINDOW = 0.03;
/** W oknie liczą się kontakty, które nadal zbliżają się z co najmniej tym ułamkiem największej prędkości zbliżania. */
const IMPACT_WINDOW_FRACTION = 0.25;
const MAX_IMPACTS_PER_FRAME = 3;
/** Czas (ms) na klatkę dla analiz przekrojów po udarze w grze (`stepImpactJobs`); reszta przechodzi na następną klatkę. */
const IMPACT_SLICE_MS = 3;
/** Promień (m) wokół punktów styku, w którym bloki ciała są podporą dla analizy udaru. */
const IMPACT_ANCHOR_RADIUS = 0.06;
/** Kawałki odłamane od udaru zachowują ten ułamek prędkości zbliżania (łamanie pochłania tylko część energii). */
const IMPACT_KEEP_SPEED = 0.5;
const MAX_BEND_PAD_CELLS = 40;
const MAX_HINGED = 6;
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const SPLIT_DI = [1, -1, 0, 0, 0, 0];
const SPLIT_DJ = [0, 0, 1, -1, 0, 0];
const SPLIT_DK = [0, 0, 0, 0, 1, -1];
const IDENTITY_Q = new THREE.Quaternion();
/** Macierz obrotu kwaternionu (wierszami, do `out`): w = M·v daje ten sam wynik co `v.applyQuaternion(q)`; Mᵀ obraca odwrotnie. */
/**
 * Próbki ciała w kubełkach siatki w jego układzie lokalnym: pudełko każdego kubełka i indeksy jego próbek. Styk z drugim ciałem sprawdza najpierw
 * pudełka (kubełek dalej od środka drugiego ciała niż jego zasięg odpada w całości), a potem dokładnie ten sam test co dawniej dla każdej próbki.
 */
interface PairBuckets {
  n: number;
  /** Obwiednia wszystkich próbek (układ ciała): lx, ly, lz, hx, hy, hz. */
  all: Float64Array;
  box: Float64Array;
  start: Int32Array;
  members: Int32Array;
}
/** Zapas testu pudełka kubełka (m): odległość liczona w układzie lokalnym zamiast w świecie różni się o błąd zaokrągleń obrotu. */
const BUCKET_MARGIN_M = 1e-4;
function pairBuckets(S: THREE.Vector3[], nS: number): PairBuckets {
  let lx = Infinity, ly = Infinity, lz = Infinity, hx = -Infinity, hy = -Infinity, hz = -Infinity;
  for (let i = 0; i < nS; i++) {
    const p = S[i]!;
    lx = Math.min(lx, p.x); ly = Math.min(ly, p.y); lz = Math.min(lz, p.z);
    hx = Math.max(hx, p.x); hy = Math.max(hy, p.y); hz = Math.max(hz, p.z);
  }
  // Ok. 16 próbek na kubełek; próbki leżą na powierzchni, więc liczba kubełków rośnie jak pole, a nie objętość: krok z pola powierzchni pudełka.
  const ex = hx - lx, ey = hy - ly, ez = hz - lz;
  const area = 2 * (ex * ey + ey * ez + ez * ex);
  const h = Math.max(Math.sqrt((area * 16) / Math.max(nS, 1)), Math.max(ex, ey, ez) / 12, 1e-6);
  const gx = Math.max(1, Math.ceil(ex / h + 1e-9)), gy = Math.max(1, Math.ceil(ey / h + 1e-9)), gz = Math.max(1, Math.ceil(ez / h + 1e-9));
  const cellOf = new Int32Array(nS), counts = new Int32Array(gx * gy * gz);
  for (let i = 0; i < nS; i++) {
    const p = S[i]!;
    const c = Math.min(gx - 1, Math.floor((p.x - lx) / h)) + gx * (Math.min(gy - 1, Math.floor((p.y - ly) / h)) + gy * Math.min(gz - 1, Math.floor((p.z - lz) / h)));
    cellOf[i] = c; counts[c]!++;
  }
  const map = new Int32Array(counts.length).fill(-1);
  let n = 0;
  for (let c = 0; c < counts.length; c++) if (counts[c]! > 0) map[c] = n++;
  const start = new Int32Array(n + 1);
  for (let c = 0; c < counts.length; c++) if (map[c]! >= 0) start[map[c]! + 1] = counts[c]!;
  for (let k = 0; k < n; k++) start[k + 1]! += start[k]!;
  const fill = start.slice(0, n), members = new Int32Array(nS);
  const box = new Float64Array(n * 6);
  for (let k = 0; k < n; k++) { box[6 * k] = box[6 * k + 1] = box[6 * k + 2] = Infinity; box[6 * k + 3] = box[6 * k + 4] = box[6 * k + 5] = -Infinity; }
  for (let i = 0; i < nS; i++) {
    const k = map[cellOf[i]!]!, p = S[i]!;
    members[fill[k]!++] = i;
    box[6 * k] = Math.min(box[6 * k]!, p.x); box[6 * k + 1] = Math.min(box[6 * k + 1]!, p.y); box[6 * k + 2] = Math.min(box[6 * k + 2]!, p.z);
    box[6 * k + 3] = Math.max(box[6 * k + 3]!, p.x); box[6 * k + 4] = Math.max(box[6 * k + 4]!, p.y); box[6 * k + 5] = Math.max(box[6 * k + 5]!, p.z);
  }
  return { all: Float64Array.of(lx, ly, lz, hx, hy, hz), n, box, start, members };
}

function rotMat(q: THREE.Quaternion, out: Float64Array): Float64Array {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = 1 - (yy + zz); out[1] = xy - wz; out[2] = xz + wy;
  out[3] = xy + wz; out[4] = 1 - (xx + zz); out[5] = yz - wx;
  out[6] = xz - wy; out[7] = yz + wx; out[8] = 1 - (xx + yy);
  return out;
}
/** Tłumienie drgań na zawiasie (stosunek do krytycznego) i stała czasowa wygładzania siły reakcji (krok). */
const JOINT_DAMPING = 0.18;
const JOINT_SMOOTH = 0.25;
const JOINT_HELD_EVERY = 24;

/**
 * Zawias: kawałek wciąż trzyma się reszty wąskim przekrojem. Punkt `pivot` jest nieruchomy w świecie (więz położenia),
 * a obrót względem pozycji spoczynkowej `q0` jest sprężysty (pulsacja `omega`, zależna od materiału). Siła reakcji
 * i moment sprężyny dają naprężenie w przekroju; po przekroczeniu wytrzymałości zawias pęka, a kawałek spada.
 */
interface Joint {
  pivot: THREE.Vector3;
  /** Zawias względem środka masy, w układzie ciała. */
  rl: THREE.Vector3;
  /** Pozycja spoczynkowa obrotu (ductile przesuwa ją plastycznie). */
  q0: THREE.Quaternion;
  /** Normalna przekroju (od kawałka ku reszcie). */
  n: THREE.Vector3;
  area: number;
  /** Wysokość przekroju w płaszczyźnie zginania (najmniejszy wymiar przekroju): wchodzi do modułu przekroju Z = A·h/6. */
  depth: number;
  omega: number;
  /** Sztywność sprężyny kątowej k (N·m/rad): moment zwrotny = k·θ. */
  stiffness: number;
  /** Pozycja spoczynkowa przy tworzeniu zawiasu (wstępnie obciążona sprężyna); zgięcie trwałe = obrót `q0` względem niej. */
  q00: THREE.Quaternion;
  damping: number;
  mode: "brittle" | "fibrous" | "ductile";
  /** Wytrzymałość przekroju (Pa) po uwzględnieniu słojów. */
  holdPa: number;
  compPa: number;
  friction: number;
  yieldPa: number;
  /** Moment (N·m) i siła osiowa (N) przekroju przy tworzeniu zawiasu (z analizy nośności): odniesienie dla przegubu plastycznego. */
  mStatic: number;
  nStatic: number;
  /** Prędkość obrotu przegubu plastycznego (rad/s). */
  wP: number;
  /** Nośność plastyczna przegubu (N·m) z ostatniego kroku (`updateJoint`; tylko ductile, Infinity przed pierwszym krokiem). */
  mCap?: number;
  /** Przegub w płynięciu w bieżącym kroku (moment = M_cap). */
  plastic?: boolean;
  /** Wytrzymałość doraźna na rozciąganie (Pa), tylko ductile. */
  ultimatePa: number;
  maxBend: number;
  materialIdx: number;
  /** Suma impulsów więzu w bieżącym kroku oraz wygładzona siła reakcji (N). */
  acc: THREE.Vector3;
  force: THREE.Vector3;
  over: number;
  held: () => boolean;
  tick: number;
  /** Próbki, które w chwili powstania zawiasu stykały się ze światem (przecięta ściana): ignorowane, póki się nie oddalą. */
  ignore: Uint8Array;
  restW: Float32Array;
  /** Do pomiarów i testów: ostatnie naprężenie / wytrzymałość i zgięcie. */
  ratio: number;
}

export interface HingeSpec {
  neck: Neck;
  mode: "brittle" | "fibrous" | "ductile";
  omega: number;
  /** Tłumienie (ułamek krytycznego) i moduł Younga (Pa); gdy podany, giętkość wynika z geometrii przekroju. */
  damping?: number;
  youngPa?: number;
  holdPa: number;
  /** Wytrzymałość na ściskanie przekroju (Pa) i tarcie powierzchni pęknięcia; bez nich zawias sprawdza tylko rozciąganie i ścinanie. */
  compPa?: number;
  friction?: number;
  yieldPa: number;
  /** Wytrzymałość doraźna na rozciąganie (Pa), tylko ductile. */
  ultimatePa?: number;
  maxBend: number;
  /** Czy przekrój nadal ma materiał; bez niej `probe` (sprawdzane w polu świata tego systemu, także w workerze). */
  held?: () => boolean;
  probe?: HeldProbe;
}

/**
 * Warunek „zaczep trzyma” jako dane (do przesłania do workera fizyki): `point` = materiał w punkcie (zaczep łańcucha, pół komórki nad nim),
 * `around` = co najmniej `min` węzłów z materiałem w sześcianie ±`r` komórek wokół punktu (przekrój zawiasu).
 */
export type HeldProbe = { kind: "point"; at: { x: number; y: number; z: number } } | { kind: "around"; at: { x: number; y: number; z: number }; r: number; min: number };

/** Sprawdza `HeldProbe` w polu świata. */
export function heldByProbe(field: DensityField, p: HeldProbe): boolean {
  const a = p.at, c = field.cell;
  if (p.kind === "point") return field.sample(a.x, a.y + c / 2, a.z) >= ISO;
  let cnt = 0;
  for (let dk = -p.r; dk <= p.r; dk++) for (let dj = -p.r; dj <= p.r; dj++) for (let di = -p.r; di <= p.r; di++) if (field.sample(a.x + di * c, a.y + dj * c, a.z + dk * c) >= ISO) cnt++;
  return cnt >= p.min;
}

/** Łańcuch (lina): nierozciągliwy, gdy napięty, luźny w przeciwnym razie; zaczep jest stałym punktem świata. */
interface Tether {
  anchor: THREE.Vector3;
  length: number;
  /** Punkt zawieszenia na ciele względem środka masy, w układzie ciała. */
  attach: THREE.Vector3;
  /** Czy zaczep nadal ma materiał (zniszczony wysięgnik zwalnia łańcuch). */
  held: () => boolean;
}

/** Łańcuch jako symulacja cząstek z siatką ogniw; żyje niezależnie od ciała (górny kawałek zostaje na zaczepie). */
interface ChainEntry {
  id: number;
  sim: VerletChain;
  mesh: THREE.InstancedMesh;
  /** Ciało, do którego przypięty jest dolny koniec (null = koniec swobodny). */
  bodyId: number | null;
  attach: THREE.Vector3;
  anchor: THREE.Vector3;
  held: () => boolean;
  drawn: number;
}

export interface TetherSpec {
  anchor: { x: number; y: number; z: number };
  length: number;
  attach: { x: number; y: number; z: number };
  held?: () => boolean;
  probe?: HeldProbe;
}

/** Wpis dziennika udarów. */
export interface ImpactReport {
  clock: number;
  bodyId: number;
  otherId: number | null;
  closing: number;
  energy: number;
  /** Wyniki analizy przekrojów ciała: iloraz, tryb zawodu i skutek (złamanie, zgięcie o kąt albo nic). */
  sections: Array<{ ratio: number; mode: string; mass: number; effect: "cut" | "bend" | "none"; bendDeg?: number }>;
  point: { x: number; y: number; z: number };
}

/** Zderzenie z dużą prędkością zbliżania: do rozstrzygnięcia po kroku (analiza przekrojów, zniszczenia). */
interface PendingImpact {
  id: number;
  otherId: number | null;
  closing: number;
  /** Czas symulacji, od którego udar jest rozstrzygany (koniec okna zbierania punktów styku). */
  due: number;
  /** Punkty styku (świat) i normalna od przeszkody ku ciału `id`. */
  points: THREE.Vector3[];
  normal: THREE.Vector3;
  /** Udar odłożony na koniec klatki (gra z budżetem kroków): punkty i normalna w układzie ciała `id` z chwili rozstrzygnięcia. */
  local?: { points: THREE.Vector3[]; normal: THREE.Vector3 };
}

/**
 * Kontakt punktu powierzchni ciała z terenem albo z innym ciałem. `n` wskazuje od przeszkody do ciała; impulsy są skumulowane
 * (normalny ≥ 0, styczne ograniczone tarciem Coulomba), więc późniejsza iteracja może cofnąć nadmiar wcześniejszej.
 */
interface Contact {
  /** Drugie ciało ruchome w tym styku (ustalone przy przygotowaniu, `finishContact`): masa efektywna `kN` i przykładanie impulsu muszą
   * widzieć ten sam stan. Ciało budzone w trakcie kroku liczyło się w `kN` jak nieruchome, a impulsy dostawało jak ruchome (logs/ 2026-12-23 19:48). */
  oLive: Body | null;
  p: THREE.Vector3;
  rA: THREE.Vector3;
  rB: THREE.Vector3;
  n: THREE.Vector3;
  t1: THREE.Vector3;
  t2: THREE.Vector3;
  other: Body | null;
  depth: number;
  kN: number;
  kT1: number;
  kT2: number;
  bounce: number;
  /**
   * Prędkość docelowa wzdłuż normalnej (m/s), dodawana do odbicia: ujemna dla kontaktu wyprzedzającego (szczelina `−depth` może się zamknąć w tym kroku,
   * ale nie więcej), dodatnia dla korekty wnikania między ciałami (Baumgarte), zero dla terenu (ten koryguje położenie w `finish`).
   */
  bias: number;
  /** Prędkość korekty wnikania (m/s) rozwiązywana na pseudo-prędkościach (`Body.pv`, `pw`), bez wpływu na prawdziwą prędkość. */
  pbias: number;
  /** Styk z próbki uśpionego drugiego ciała (`pairContactRev`): zapamiętane tarcie ma przeciwny znak niż w styku tej próbki od strony jej ciała. */
  rev: boolean;
  accP: number;
  /**
   * Sprzężenie jednostronne (W5): `fixA` – ciało z próbką jest niżej i podparte (nie przyjmuje impulsu tego styku), `fixB` – to samo dla drugiego ciała.
   * Ciało podparte od dołu (`supported`) jest dla ciała leżącego na nim podporą nieruchomą: w pionie oddaje nacisk dalej na grunt, a w poziomie trzyma je
   * tarcie od dołu μ·(N_góra + m·g) ≥ tarcie od góry μ·N_góra, więc górne ciało nie może go przesunąć. Iteracyjny solver przy stosunku mas 500:1
   * (ściana 2,25 t na cegle 4,5 kg) nie zbiegał: cegły dostawały chwilowe prędkości do 20 m/s i były wyciskane, a ściana drżała bez końca.
   */
  fixA: boolean;
  fixB: boolean;
  /** Impuls normalny, od którego styk wystartował w tym kroku (warm start; diagnostyka zrzutu `replay`). */
  warm0: number;
  /** Prędkość zbliżania (m/s) w chwili wykrycia kontaktu (przed solverem). */
  closing: number;
  accN: number;
  /** Suma impulsów normalnych styku ze wszystkich podkroków kroku (N·s): nacisk, opór toczenia, podparcie. Bez podkroków = `accN`. */
  accSum: number;
  accT1: number;
  accT2: number;
  /** Współczynnik tarcia pary (AF21): √(μ₁·μ₂) z `friction` materiałów obu stron (ciało, drugie ciało albo teren w punkcie styku). */
  mu: number;
  /** Ciało, którego próbka dała kontakt (wspólny solver: kontakty wszystkich ciał w jednej liście). */
  body: Body | null;
  /** Klucz kontaktu między krokami (ciało, druga strona, próbka): impulsy z poprzedniego kroku startują solver (warm start). */
  key: number;
  /**
   * Jakobian styku na czas iteracji (`prepareJacobian`, na początku `solveAll`): rA×d i rB×d oraz I⁻¹(r×d) obu ciał dla d = n, t1, t2
   * (po 3 liczby, kolejno [rA×n, rA×t1, rA×t2, rB×n, rB×t1, rB×t2, IA⁻¹…, IB⁻¹…]). Prędkość względna wzdłuż d to vA·d + ωA·(rA×d) − vB·d − ωB·(rB×d),
   * a impuls λ·d zmienia ωA o λ·IA⁻¹(rA×d): ta sama algebra co `relVel`/`applyContact`, bez iloczynów wektorowych i mnożenia przez tensor w każdej iteracji.
   */
  J: Float64Array;
}

interface Body {
  id: number;
  /** Promień kuli otaczającej próbki (m), do szybkiego odrzucania par ciał. */
  radius: number;
  /** Ostatnia poza dla promieni (`poseOf`), ważna, dopóki położenie, obrót i pole ciała się nie zmienią. */
  poseCache?: { pose: BodyPose; frag: Body["frag"]; r: number; qx: number; qy: number; qz: number; qw: number };
  /** Świat do rzucania promieni w pole kawałka (układ lokalny). */
  ray: FieldWorld;
  frag: Fragment;
  group: THREE.Group;
  pos: THREE.Vector3;
  q: THREE.Quaternion;
  v: THREE.Vector3;
  w: THREE.Vector3;
  /**
   * Pseudo-prędkości korekty wnikania między ciałami (split impulse, Catto / Bullet): przesuwają położenie i obrót tylko w bieżącym kroku i są
   * zerowane po całkowaniu. Dawniej korekta (Baumgarte) szła w prawdziwą prędkość: kawałki wycięte ze wspólnej krawędzi rozpychały się z prędkością
   * do 0,3 m/s bez końca, więc sterta gruzu nie zasypiała, a energia ruchu nie malała.
   */
  pv?: THREE.Vector3;
  pw?: THREE.Vector3;
  invMass: number;
  invI: THREE.Vector3;
  rest: number;
  /** Czy w ostatnim kroku kawałek leży stabilnie (podparcie od dołu pod środkiem masy). */
  supported: boolean;
  /**
   * Ciała, na których kawałek leży (styki od dołu w ostatnim kroku). Podpora nieruchoma (`backs`) nie może być podparta przez ciało, które na niej leży:
   * para zazębionych kawałków (32 kg na odłamku 0,6 kg, który sam leży na nim) podnosiła się wzajemnie, bo każdy był dla drugiego „gruntem”
   * (pęd z niczego, do 0,6 m/s w kroku; sterta gruzu nie zasypiała).
   */
  restsOn?: Body[];
  /** Nacisk przenoszony w dół przez sprzężenie jednostronne (W5): mnożnik impulsów styku z terenem (1 + nacisk z góry / własne podparcie). */
  carryScale?: number;
  carryIn?: number;
  supN?: number;
  /** Prędkość z poprzedniej klatki (wykrywanie nagłych skoków, patrz `checkExtremes`). */
  lastSpeed: number;
  /** Liczba kontaktów w ostatnim kroku i czas (s) bez ruchu i bez kontaktu (wykrywanie ciał wiszących w powietrzu, `checkExtremes`). */
  nc: number;
  hover: number;
  /** Krok (zegar), w którym ciało było ostatnio dociskane przez styk należący do innego ciała (jego próbki w tym ciele): też jest podparte. */
  pressedAt?: number;
  /** Rzuty ciała na osie lokalne x, y, z (m²), liczone z jego pola przy pierwszym wybuchu; po zmianie pola (`remesh`) liczone od nowa. */
  areas: [number, number, number] | null;
  /** Materiały w polu ciała (do zasięgu zniszczeń wybuchu `blastDamageRange`); pole tylko traci materiał, więc lista nie musi się odświeżać. */
  mats?: Material[];
  age: number;
  tether: Tether | null;
  joint: Joint | null;
  /** Kawałek na zawiasie w spoczynku: nie jest liczony, dopóki go coś nie obudzi (uderzenie, zniszczenie, utrata przekroju). */
  asleep: boolean;
  /** Powód ostatniego przebudzenia (diagnostyka: spis ciał w ruchu, `TRACE` w streetsim). */
  wokeBy?: string;
  /** Rozsypane w pył przez limit ciał (`enforceTotalLimit`): diagnostyka budzenia sąsiadów, którym zniknęła podpora. */
  dissolved?: boolean;
  /** Wypadkowa impulsów startowych styków (warm start) i jej skala w bieżącym (pod)kroku (`applyWarm`). */
  warmNet?: THREE.Vector3;
  warmScale?: number;
  calm: number;
  /** Położenie i obrót z początku okna bezruchu (patrz REST_DRIFT_M). */
  calmPos: THREE.Vector3;
  calmQ: THREE.Quaternion;
  /** Kroki od uśpienia swobodnego kawałka (okresowa kontrola podpory). */
  sleepTick: number;
  /**
   * Podpora zapamiętana przy zaśnięciu: punkty styku z terenem (świat, x y z kolejno) i ciała, o które kawałek się opiera, z ich
   * pozycją w tej chwili. Gdy materiału pod punktem już nie ma albo ciało-podpora się ruszyło lub zniknęło, kawałek się budzi.
   */
  restOn: { pts: Float32Array; bodies: Array<{ b: Body; x: number; y: number; z: number }> } | null;
  /**
   * Siatka ciała jeszcze się buduje (duże pole, `DEFER_MESH_CELLS`): do jej odbioru ciało stoi w miejscu (nie jest liczone), a jego materiał
   * widać w siatce świata (blokada chunków, D5). Pęd nadany w tym czasie (fala) działa od chwili odbioru siatki.
   */
  meshPending: boolean;
  /**
   * Siatka liczy się w workerach (`meshRemote`), a ciało już jest symulowane (B7/B8: pęd od razu, bez czekania w kolejce). Do jej przyjścia blokada
   * chunków świata pokazuje materiał w starym miejscu (`whenMeshed` czeka też na to). `meshGen` odrzuca spóźnione siatki po `remesh`.
   */
  meshArriving?: boolean;
  meshGen?: number;
  /** Wołane raz, gdy ciało ma siatkę albo znika (zdjęcie blokady chunków świata). */
  onMeshed: Array<() => void>;
  /** Ciało trwałe (np. kostka na belce): nie zasypia i nigdy nie znika przy limicie ciał. */
  persistent: boolean;
  /** Lalka (tryb workera): rodzaj ciała z bitów pozy (zawias, lina), bo sam zawias i lina żyją w workerze. */
  puppetKind?: "hinged" | "tethered";
  /** Lalka z wygładzaniem: dwie ostatnie pozy z workera (poprzednia i najnowsza), między którymi rysujemy. */
  sm?: { p: THREE.Vector3[]; q: THREE.Quaternion[] };
  /** Wspólny solver: zakres kontaktów ciała w liście kroku, liczba iteracji (dalekie: połowa) i kąt sprężyny zawiasu z fazy przygotowania. */
  cStart?: number;
  cCount?: number;
  iters?: number;
  springAngle?: number;
  /** Czas symulacji ostatniego udaru (s). */
  lastImpact: number;
  samples: THREE.Vector3[];
  /**
   * Obwiednia węzłów bryły w polu kawałka (m, układ pola) poszerzona o komórkę: poza nią gęstość z interpolacji < ISO, więc próbki innego
   * ciała można odrzucić bez próbkowania (`gatherBodies`). Liczona dla obiektu pola `boxOf`; materiał w polu kawałka tylko ubywa, więc
   * obwiednia dawnego stanu jest zachowawcza.
   */
  box: Float64Array;
  boxOf: DensityField | null;
  /** Odwrotność tensora bezwładności w świecie (3×3, wierszami) dla obrotu `iwq`; liczona leniwie w `invInertia`. */
  iw: Float64Array;
  iwq: Float64Array;
  /** Próbki obrócone do świata w bieżącym kroku (bez alokacji). */
  world: THREE.Vector3[];
  /**
   * Diagnostyka bilansu energii (`checkEnergy`): energia mechaniczna na początku klatki, energia dostarczona z zewnątrz w tej klatce (fala, pocisk,
   * kopnięcie; ze znakiem) i z korekty wnikania (podniesienie ciała), skumulowana nadwyżka „z niczego” (zanika w ok. 1 s).
   */
  eStart?: number;
  injJ?: number;
  corrJ?: number;
  pumpJ?: number;
  /** Diagnostyka spadku: v_y na początku klatki i czy w którymś kroku klatki był kontakt. */
  vy0?: number;
  touched?: boolean;
  /** Liczba kroków, w których ciało było liczone w tej klatce (uśpione i czekające na siatkę stoją). */
  steps?: number;
  /** Diagnostyka: ostatnia ścieżka, która zmieniła prędkość ciała poza solverem (kick, fala, podział, masa) i czas symulacji tej zmiany. */
  lastWrite?: string;
  lastWriteAt?: number;
  /** Historia ostatnich kroków (`HIST_STEPS` wierszy po `HIST_COLS`: zegar, v, ω, styki, największa głębokość, największy impuls normalny, energia kinetyczna). */
  hist?: Float64Array;
  histN?: number;
  /** Największa głębokość styku i największy impuls normalny w ostatnim kroku (z `finish`). */
  stepDepth?: number;
  stepAccN?: number;
  /** Zegar symulacji ostatniej zmiany pola ciała (podział, przebudowa): zrzut zaznacza pole zmienione w trakcie klatki. */
  fieldAt?: number;
  /** Stan z początku klatki (`captureFrameStart`, układ `FS_LEN`) i podpory z tej chwili. */
  fs?: Float64Array;
  fsRestOn?: Body["restOn"];
  fsRestsOn?: number[];
  fsJoint?: JointData | null;
  /** Diagnostyka przenikania: próbki głęboko w terenie / w innym ciele w bieżącym kroku, największa liczba w klatce, czas trwania (s). */
  deepStepT?: number;
  /**
   * W ostatnim kroku nieruchoma przeszkoda (teren, uśpione ciało) dociskała ciało od góry. Takie ciało nie dostaje sąsiada pod sobą jako
   * nieruchomej podpory (sprzężenie jednostronne, `backs`): zaklinowane między dwiema nieruchomymi stronami nie ma rozwiązania, a impulsy
   * rosły bez końca (poligon, bryła 2,4 t pod nawisem ściany na kawałku 1 t: 4829 J w klatce).
   */
  lid?: boolean;
  deepStepB?: number;
  /** Obrót i tablica, dla których policzono `world` (`worldSamples`). */
  worldQ?: THREE.Quaternion;
  worldFor?: THREE.Vector3[];
  /** Normalne własnej powierzchni w próbkach (lokalnie, na zewnątrz; 0 = brak kierunku), liczone dla zestawu `sampleNFor` (`ownNormal`). */
  sampleN?: Float32Array;
  /** Czas (s), przez który sąsiad ma ≥ PENETRATION_SAMPLES próbek głęboko w tej (dużej) bryle (`checkBigOverlap`). */
  overlapS?: number;
  /** W tym kroku ciało bierze udział w rozpychaniu pary (`pbias`), więc styki z podłożem ograniczają też pseudo-prędkość. */
  pushed?: boolean;
  sampleNFor?: THREE.Vector3[];
  /** Kubełki przestrzenne pierwszych `COARSE_SAMPLES` próbek (lokalnie) do styku z innymi ciałami (`pairBuckets`), liczone dla zestawu `pairIdxFor`. */
  pairIdx?: PairBuckets;
  pairIdxFor?: THREE.Vector3[];
  deepMaxT?: number;
  deepMaxB?: number;
  deepOther?: number;
  penTS?: number;
  penBS?: number;
}

/**
 * Oderwane fragmenty świata jako bryły sztywne: grawitacja, kolizje punktów powierzchni z polem
 * gęstości i z innymi ciałami (impulsy z tarciem Coulomba, opór toczenia). Po uspokojeniu kawałek zasypia, ale zostaje ciałem
 * (nie jest wtapiany w pole): trafienie, fala albo utrata podpory go budzą.
 */
export class FragmentSystem {
  private bodies: Body[] = [];
  /** Pamięć ciał w tym wątku (MB): pola i tablice siatek (diagnostyka zgłoszeń). */
  memoryMB(): { pola: number; siatki: number } {
    let f = 0, g = 0;
    for (const b of this.bodies) {
      const d = b.frag.field;
      f += d.dens.byteLength + d.material.byteLength + d.grain.bytes + (d.damage?.bytes ?? 0);
      for (const m of b.group.children) {
        const geo = (m as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!geo) continue;
        for (const k in geo.attributes) g += (geo.attributes[k] as THREE.BufferAttribute).array.byteLength;
        g += geo.index?.array.byteLength ?? 0;
      }
    }
    return { pola: Math.round(f / 1e6), siatki: Math.round(g / 1e6) };
  }
  /** Siatki dużych kawałków budowane po jednym chunku na plaster budżetu (panel ściany to ok. 80–100 ms naraz): ciało już działa, siatka dochodzi w kolejnych klatkach. */
  private meshJobs: Array<{ group: THREE.Group; gen: Generator<void, void, void>; done?: () => void; t?: number }> = [];
  /** Kolejka siatek w plastrach (diagnostyka znikania): liczba zadań i wiek najstarszego (s). */
  get meshQueue(): { jobs: number; oldestS: number } {
    const now = performance.now();
    let oldest = 0;
    for (const j of this.meshJobs) if (j.t !== undefined) oldest = Math.max(oldest, (now - j.t) / 1000);
    return { jobs: this.meshJobs.length, oldestS: +oldest.toFixed(2) };
  }
  /** Długość kroku fizyki (s) = 1 / `stepHz`. */
  private fixedStep = 1 / DEFAULT_STEP_HZ;
  /**
   * Częstotliwość kroku fizyki (Hz; domyślnie 120). Koszt fizyki rośnie z nią proporcjonalnie (każdy krok zbiera styki od nowa).
   * Niższa = taniej, ale większe wnikanie przy szybkim ruchu i mniej stabilne stosy (do sprawdzenia na stoiskach); devtools „Fizyka: kroki na sekundę”.
   */
  /**
   * Podkroki solvera na krok: styki (najdroższa część: próbkowanie pól) zbierane raz na krok, a grawitacja, iteracje impulsów i całkowanie
   * w `substeps` podkrokach po 1/(stepHz·substeps) s (jak „soft step” w Box2D v3). Głębokość styku w podkroku = głębokość z początku kroku
   * minus droga względna punktów wzdłuż normalnej; impulsy podkroku startują od impulsów poprzedniego (warm start).
   */
  substeps = 1;
  get stepHz(): number { return 1 / this.fixedStep; }
  set stepHz(hz: number) { this.fixedStep = 1 / Math.min(480, Math.max(30, hz)); }
  private tmpP = new THREE.Vector3();
  private tmpP2 = new THREE.Vector3();
  /** Macierze obrotu (wierszami) do pętli po próbkach (`rotMat`). */
  private rotA = new Float64Array(9);
  private overlapTick = 0;
  private rotB = new Float64Array(9);
  private rotC = new Float64Array(9);
  private pairCand = new Int32Array(COARSE_SAMPLES);

  private tmpOwn = new THREE.Vector3();
  private tmpR = new THREE.Vector3();
  private tmpN = new THREE.Vector3();
  private tmpV = new THREE.Vector3();
  private tmpA = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private tmpQ2 = new THREE.Quaternion();
  private tmpS = new THREE.Vector3();
  private tmpT = new THREE.Vector3();
  private tmpU = new THREE.Vector3();
  private contacts: Contact[] = [];
  /** Materiały do analizy udarów; bez nich zderzenia niczego nie niszczą (jak dotąd). */
  materials: Map<string, Material> | null = null;
  /** Materiał przezroczysty dla szklanych trójkątów kawałków (bez niego szkło jest rysowane jak reszta). */
  glassMaterial: THREE.Material | null = null;
  private impacts: PendingImpact[] = [];
  /**
   * Analizy przekrojów po udarze w toku (kolejka FIFO, po jednej naraz: dwie analizy tego samego pola dzieliłyby tablice robocze).
   * Duże ciało (płyta 2 t, 40 tys. węzłów) to 30–100 ms analizy: przy budżecie (`stepBudgetMs` < ∞) dzieli się ją na klatki po `IMPACT_SLICE_MS`;
   * wynik stosuje się do ciała, jeśli w międzyczasie nie zmieniło pola (rozcięcie, kruszenie) ani nie zniknęło.
   */
  private impactJobs: Array<{ X: Body; frag: Body["frag"]; gen: Generator<void, Section[], void> | null; remote: { done: boolean; result: Section[] | null } | null; makeGen: () => Generator<void, Section[], void>; finish: (secs: Section[]) => void }> = [];
  /**
   * Analiza przekrojów po udarze w workerze (gra: `render/scanworker.ts` przez `main.ts`); null = w plastrach w tym wątku (testy, narzędzia).
   * Dostaje migawkę pola ciała z chwili zlecenia (`world/scanjob.ts`), wynik jest identyczny z analizą w wątku (tests/scanjob.test.ts).
   */
  scanRemote: ((req: ScanRequest) => Promise<Section[]>) | null = null;
  private scanKey = 1;
  /** Dziennik ostatnich udarów (diagnostyka, tryb debugowania i testy): prędkość, energia i wyniki analizy przekrojów. */
  impactLog: ImpactReport[] = [];
  private nContacts = 0;
  private activeList: Body[] = [];
  /** Uśpione ciała, w które wchodzi ruchome ciało: budzone po kroku (w tym kroku są nieruchome). */
  private toWake: Body[] = [];
  private tmpZero = new THREE.Vector3();
  /** Kto budzi uśpione ciało dotykiem (`wokeBy`). */
  private touchWhy = new Map<Body, string>();
  /** Początek kontaktów bieżącego ciała w `contacts` (faza końcowa kroku: uśpienie, udar, opór toczenia). */
  private cBase = 0;
  /** Impulsy kontaktów z poprzedniego kroku (klucz `Contact.key`): normalny i dwa styczne. */
  private warm = new Map<number, WarmEntry>();
  /** Dolne ciało pary w poprzednim kroku (`updatePairLower`); −1 = para zazębiona. */
  private pairLower = new Map<number, number>();
  private pairLowerNext = new Map<number, number>();
  private warmNext = new Map<number, WarmEntry>();
  private tmpM = new THREE.Matrix4();
  private acc = 0;
  private nextId = 1;
  private chains: ChainEntry[] = [];
  private nextChainId = 1;

  constructor(
    private scene: THREE.Scene,
    private material: THREE.Material,
    private getField: () => DensityField,
    private onBaked: (b: Bounds) => void,
  ) {}

  /** Bez siatek (worker fizyki, `physhost.ts`): ciało jest symulowane jak przy siatkach z workerów, ale siatki się nie buduje. */
  headless = false;
  /**
   * Tryb „lalki” (fizyka w workerze, docs/PHYSICS-WORKER.md): ciała tu tylko rysujemy i trafiamy pociskami; położenia przychodzą z workera
   * (`applyStep`), a dodanie, pchnięcie i usunięcie idą do niego poleceniami. Id ciał dodanych tutaj nadaje ten wątek, worker nadaje id
   * ciałom, które sam tworzy (podział), z osobnego zakresu (`WORKER_ID_BASE`).
   */
  link: { send(cmd: PhysCmd, transfer?: ArrayBuffer[]): void } | null = null;
  /** Gospodarz w workerze: zdarzenia o ciałach do odesłania (dodane, usunięte, ze zmienionym polem). */
  hostHooks: { added(b: { id: number; frag: Fragment; persistent: boolean }): void; removed(id: number): void; reshaped(b: { id: number; frag: Fragment }): void } | null = null;
  /** Ciała tworzone w workerze dostają id od tej wartości (pary kluczy styków mieszczą id < 2²³). */
  static readonly WORKER_ID_BASE = 1 << 22;
  /** Worker: pole ciała po trafieniu w wątku głównym. False, gdy ciała już nie ma. */
  replaceField(id: number, field: DensityField): boolean {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) return false;
    b.frag.field = field;
    return true;
  }
  /** Lalka: operacja, której worker nie odtworzy w pełni (raz na rodzaj w okruszkach). */
  private unsupported = new Set<string>();
  onUnsupported: ((what: string) => void) | null = null;
  private puppetSkip(what: string): void {
    if (this.unsupported.has(what)) return;
    this.unsupported.add(what);
    this.onUnsupported?.(what);
  }
  /** Ustawia następne id (worker: zakres `WORKER_ID_BASE`). */
  setNextId(n: number): void { this.nextId = n; }
  /** Lalka: trwa wpisywanie zmian pola z workera (wątek główny nie odsyła ich z powrotem). */
  applyingRemote = false;

  /** Lalka: zdarzenia z kroku workera (w kolejności) i pozy wszystkich ciał po kroku. */
  /** Rozbicie czasu ostatniego `applyStep` wg rodzaju zdarzenia (ms, liczba, największe ciało w węzłach): diagnostyka zacięć lalki. */
  lastApplyTiming: Record<string, { n: number; ms: number; maxPoints?: number }> = {};
  applyStep(events: PhysEvt[], poses: Float64Array, clock?: number): void {
    const tm: Record<string, { n: number; ms: number; maxPoints?: number }> = {};
    this.lastApplyTiming = tm;
    // Ciało trafione wiele razy w jednym kroku (seria, odłamki) wraca w wielu wersjach; każda niesie całe pole, więc liczy się tylko ostatnia
    // (logi 2026-12-26: 34 wersje jednej bryły po ok. 40 ms = zacięcie 1,4 s).
    const last = new Map<number, PhysEvt>();
    for (const e of events) if (e.t === "reshaped") last.set(e.id, e);
    for (const e of events) {
      if (e.t === "reshaped" && last.get(e.id) !== e) { (tm.reshapedSkipped ??= { n: 0, ms: 0 }).n++; continue; }
      const t0 = performance.now();
      try { this.applyEvent(e); } finally {
        const r = (tm[e.t] ??= { n: 0, ms: 0 });
        r.n++; r.ms += performance.now() - t0;
        if ((e.t === "added" || e.t === "reshaped") && e.frag.points > (r.maxPoints ?? 0)) r.maxPoints = e.frag.points;
      }
    }
    const tp = performance.now();
    this.applyPoses(poses, clock);
    tm.poses = { n: poses.length / POSE_W, ms: performance.now() - tp };
  }

  /**
   * Lalka: wygładzanie ruchu (domyślnie wyłączone; gra włącza je w trybie workera). Wynik kroku przychodzi nierówno (krok workera bywa dłuższy
   * niż klatka), więc bryłę rysujemy z krótkiej historii póz (`SMOOTH_HIST` ostatnich) według czasu symulacji, który płynie z tempem
   * odczytanym z wyników, z opóźnieniem równym najdłuższej niedawnej przerwie między wynikami (inaczej bryła czeka na kolejny wynik).
   * Raycast pocisku i ruch gracza widzą tę samą pozę co rysowanie. Czas liczony z `dt` gry, nie z zegara ściennego.
   */
  smoothing = false;
  /** Czasy symulacji póz w historii (najstarsza pierwsza), jak `Body.sm`. */
  private smHist: number[] = [];
  private smRender = 0;
  private smRate = 1;
  private smGap = 0;
  private smArrive = -1;
  private smNow = 0;

  private applyPoses(poses: Float64Array, clock?: number): void {
    const smooth = this.smoothing && clock !== undefined;
    if (smooth) {
      const c = clock!, last = this.smHist.at(-1);
      if (last === undefined || c < last) {
        // Pierwszy wynik albo nowy świat (zegar od zera): historia od nowa.
        this.smHist = [];
        this.smRender = c;
        for (const b of this.bodies) b.sm = undefined;
      } else if (c > last) {
        const gap = c - last, real = this.smNow - this.smArrive;
        if (real > 1e-6) this.smRate += (Math.min(2, gap / real) - this.smRate) * 0.2;
        // Opóźnienie: najdłuższa niedawna przerwa (szybko w górę, powoli w dół).
        this.smGap = gap > this.smGap ? gap : this.smGap + (gap - this.smGap) * 0.05;
      }
      this.smArrive = this.smNow;
      this.smHist.push(c);
      if (this.smHist.length > SMOOTH_HIST) this.smHist.shift();
    }
    const byId = new Map<number, Body>();
    for (const b of this.bodies) byId.set(b.id, b);
    const seen = smooth ? new Set<Body>() : null;
    const n = this.smHist.length;
    for (let o = 0; o + POSE_W <= poses.length; o += POSE_W) {
      const b = byId.get(poses[o]!);
      if (!b) continue;
      seen?.add(b);
      const px = poses[o + 1]!, py = poses[o + 2]!, pz = poses[o + 3]!;
      const qx = poses[o + 4]!, qy = poses[o + 5]!, qz = poses[o + 6]!, qw = poses[o + 7]!;
      b.v.set(poses[o + 8]!, poses[o + 9]!, poses[o + 10]!);
      b.w.set(poses[o + 11]!, poses[o + 12]!, poses[o + 13]!);
      const bits = poses[o + 14]!;
      b.asleep = (bits & POSE_ASLEEP) !== 0;
      b.puppetKind = bits & POSE_HINGED ? "hinged" : bits & POSE_TETHERED ? "tethered" : undefined;
      if (smooth) {
        this.smPush(b, n, px, py, pz, qx, qy, qz, qw);
        continue; // pozę ustawia `smoothStep`
      }
      b.sm = undefined;
      b.pos.set(px, py, pz);
      b.q.set(qx, qy, qz, qw);
      b.group.position.copy(b.pos);
      b.group.quaternion.copy(b.q);
    }
    // Ciało bez pozy w tym wyniku (dodane w tym wątku, worker jeszcze go nie liczył) stoi tam, gdzie jest.
    if (seen) for (const b of this.bodies) if (!seen.has(b)) this.smPush(b, n, b.pos.x, b.pos.y, b.pos.z, b.q.x, b.q.y, b.q.z, b.q.w);
  }

  /** Dopisuje pozę do historii ciała (długość jak `smHist`); ciało bez historii dostaje tę pozę na wszystkich miejscach. */
  private smPush(b: Body, n: number, px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number): void {
    let sm = b.sm;
    if (!sm || sm.p.length === 0) {
      sm = b.sm = { p: [], q: [] };
      for (let i = 0; i < n; i++) { sm.p.push(new THREE.Vector3(px, py, pz)); sm.q.push(new THREE.Quaternion(qx, qy, qz, qw)); }
      return;
    }
    // Najstarsza pozycja idzie na koniec jako nowa (bez tworzenia obiektów co klatkę).
    const p = sm.p.length >= n ? sm.p.shift()! : new THREE.Vector3();
    const q = sm.q.length >= n ? sm.q.shift()! : new THREE.Quaternion();
    sm.p.push(p.set(px, py, pz));
    sm.q.push(q.set(qx, qy, qz, qw));
    while (sm.p.length < n) { sm.p.unshift(sm.p[0]!.clone()); sm.q.unshift(sm.q[0]!.clone()); }
  }

  /** Lalka z wygładzaniem: co klatkę przesuwa czas rysowania i ustawia pozy ciał z historii. */
  smoothStep(dt: number): void {
    this.smNow += dt;
    const h = this.smHist;
    if (!this.smoothing || h.length === 0) return;
    // Czas rysowania płynie z tempem symulacji i dąży do „najnowszy wynik − opóźnienie” (stałe opóźnienie zamiast szarpania).
    this.smRender += dt * this.smRate;
    const target = h.at(-1)! - this.smGap;
    this.smRender += (target - this.smRender) * Math.min(1, dt * 2);
    this.smRender = Math.min(Math.max(this.smRender, h[0]!), h.at(-1)!);
    let i = 0;
    while (i < h.length - 2 && h[i + 1]! < this.smRender) i++;
    const c0 = h[i]!, c1 = h[Math.min(i + 1, h.length - 1)]!;
    const a = c1 - c0 > 1e-9 ? Math.min(1, Math.max(0, (this.smRender - c0) / (c1 - c0))) : 1;
    const j = Math.min(i + 1, h.length - 1);
    for (const b of this.bodies) {
      const sm = b.sm;
      if (!sm || sm.p.length !== h.length) continue;
      b.pos.lerpVectors(sm.p[i]!, sm.p[j]!, a);
      b.q.slerpQuaternions(sm.q[i]!, sm.q[j]!, a);
      b.group.position.copy(b.pos);
      b.group.quaternion.copy(b.q);
    }
  }

  /** Lalka: reszta wyniku kroku (zegar, łańcuchy, belki, statystyki). */
  applyExtra(r: PhysStepResult): void {
    if (r.clock !== undefined) this.clock = r.clock;
    if (r.slowdown !== undefined) this.slowdown = r.slowdown;
    if (r.stats) this.remoteStats = r.stats;
    for (const ch of r.chains ?? []) {
      const c = this.chains.find((x) => x.id === ch.id);
      if (!c || c.sim.pos.length !== ch.pos.length) continue;
      c.sim.pos.set(ch.pos);
      c.sim.broken.set(ch.broken);
      c.sim.startHeld = ch.startHeld;
      c.sim.version++; // rysowanie (`drawChains`) przerysuje łańcuch
    }
    if (r.sink && this.contactSink) {
      const bx = this.sinkBoxes;
      for (let i = 0; i < r.sink.length; i++) if (r.sink[i]! > 0) this.contactSink((bx[i * 6]! + bx[i * 6 + 1]!) / 2, (bx[i * 6 + 2]! + bx[i * 6 + 3]!) / 2, (bx[i * 6 + 4]! + bx[i * 6 + 5]!) / 2, r.sink[i]!);
    }
  }
  private remoteStats: Record<string, number> | null = null;
  private chainSent = new Map<number, number>();
  private sinkBoxes: number[] = [];

  /**
   * Obszary, w których belki zbierają impulsy styków (po 6 liczb: x0, x1, y0, y1, z0, z1). W trybie workera styki liczy worker
   * i odsyła sumę na obszar; bez workera `contactSink` dostaje każdy styk i sam filtruje.
   */
  setSinkBoxes(boxes: number[]): void {
    this.sinkBoxes = boxes;
    this.link?.send({ t: "sink", boxes });
  }

  /** Lalka: po `init` workera (nowy świat) stan ustawiony wcześniej poleceniami trzeba wysłać ponownie (obszary belek). */
  linkResend(): void {
    if (this.link && this.sinkBoxes.length > 0) this.link.send({ t: "sink", boxes: this.sinkBoxes });
  }

  /** Worker: chwilowy stan łańcuchów zmienionych od ostatniego wywołania. */
  chainStates(): NonNullable<PhysStepResult["chains"]> {
    const out: NonNullable<PhysStepResult["chains"]> = [];
    for (const c of this.chains) {
      if (this.chainSent.get(c.id) === c.sim.version) continue;
      this.chainSent.set(c.id, c.sim.version);
      out.push({ id: c.id, version: c.sim.version, pos: new Float64Array(c.sim.pos), broken: new Uint8Array(c.sim.broken), startHeld: c.sim.startHeld });
    }
    return out;
  }

  private applyEvent(e: PhysEvt): void {
    {
      if (e.t === "added") {
        if (this.bodies.some((x) => x.id === e.id)) return; // dodane tutaj (echo nie przychodzi, ale na wszelki wypadek)
        this.addWithId(e.id, fragFromMsg(e.frag), new THREE.Vector3(), e.persistent);
      } else if (e.t === "removed") {
        const b = this.bodies.find((x) => x.id === e.id);
        if (e.dissolved) this.onDissolve?.({ x: e.dissolved.at[0], y: e.dissolved.at[1], z: e.dissolved.at[2] }, e.dissolved.mass, e.dissolved.materialIdx);
        if (b) this.remove(b);
      } else if (e.t === "reshaped") {
        const b = this.bodies.find((x) => x.id === e.id);
        if (!b) return;
        const f = fragFromMsg(e.frag);
        Object.assign(b.frag, f);
        b.invMass = 1 / f.mass;
        b.invI.set(1 / f.inertia.x, 1 / f.inertia.y, 1 / f.inertia.z);
        b.mats = undefined;
        b.sm = undefined; // nowy środek masy: bez płynięcia ze starej pozy (siatka jest już względem nowego)
        this.remesh(b.id, f.samples); // próbki policzył już worker z tego samego pola
      } else if (e.t === "impact") {
        this.impactLog.push(e.report);
        if (this.impactLog.length > 20) this.impactLog.shift();
      } else if (e.t === "jointBreak") {
        this.onJointBreak?.(new THREE.Vector3(...e.at), e.materialIdx);
      } else if (e.t === "extreme") {
        extreme(e.name, e.value, e.lo, e.hi, e.detail ? () => e.detail! : undefined);
      } else if (e.t === "replay") {
        this.onReplay?.(Promise.resolve(e.dump as ReplayDump));
      } else if (e.t === "blastDone") {
        this.blastWaiters.get(e.bid)?.(blastDoneFromMsg(e.d));
      } else if (e.t === "field") {
        this.applyingRemote = true;
        try { applyRegion(this.getField(), e.region); this.onBaked(e.region.b); } finally { this.applyingRemote = false; }
      }
    }
  }

  /** Worker: pozy wszystkich ciał (`POSE_W` liczb na ciało). */
  posesPacked(): Float64Array {
    const out = new Float64Array(this.bodies.length * POSE_W);
    let o = 0;
    for (const b of this.bodies) {
      out[o] = b.id;
      out[o + 1] = b.pos.x; out[o + 2] = b.pos.y; out[o + 3] = b.pos.z;
      out[o + 4] = b.q.x; out[o + 5] = b.q.y; out[o + 6] = b.q.z; out[o + 7] = b.q.w;
      out[o + 8] = b.v.x; out[o + 9] = b.v.y; out[o + 10] = b.v.z;
      out[o + 11] = b.w.x; out[o + 12] = b.w.y; out[o + 13] = b.w.z;
      out[o + 14] = (b.asleep ? POSE_ASLEEP : 0) | (b.joint ? POSE_HINGED : 0) | (b.tether ? POSE_TETHERED : 0);
      o += POSE_W;
    }
    return out;
  }

  /**
   * Podmienia materiał siatek ciał (bez szkła i wbitych pocisków), także dla ciał tworzonych później. Diagnostyka kosztu GPU
   * (devtools „Bryły: prosty materiał”): porównanie shadera terenu z prostym materiałem przy tej samej liczbie trójkątów.
   */
  useMaterial(m: THREE.Material): void {
    const old = this.material;
    this.material = m;
    for (const b of this.bodies) b.group.traverse((o) => { if (o instanceof THREE.Mesh && o.material === old) o.material = m; });
  }

  /** Grupy siatek ciał (do rozbicia trójkątów w raporcie klatki). */
  get groups(): THREE.Object3D[] {
    return this.bodies.map((b) => b.group);
  }

  get count(): number {
    return this.bodies.length;
  }

  /** Dodaje oderwany kawałek; `v0` to prędkość początkowa (np. od pocisku). Zwraca false, gdy nie ma czego rysować. */
  /** `parts`: kawałek już podzielony na spójne części (`connectedFragmentsGen`). */
  add(frag: Fragment, v0: THREE.Vector3 = new THREE.Vector3(), blast?: { c: [number, number, number]; energyJ: number }, parts?: Fragment[]): boolean {
    let ok = false;
    const sent: Array<{ id: number; frag: Fragment }> = [];
    for (const part of parts ?? this.connectedFragments(frag)) { const b = this.addBody(part, v0.clone()); if (b !== null) { ok = true; sent.push({ id: b.id, frag: part }); } }
    if (this.link && sent.length > 0) this.sendAdd(sent, v0, false, blast);
    return ok;
  }

  /** Lalka: ciała dodane tutaj idą do workera z tymi samymi id (pole w migawce: worker ma własną kopię). */
  private sendAdd(parts: Array<{ id: number; frag: Fragment }>, v0: THREE.Vector3, persistent: boolean, blast?: { c: [number, number, number]; energyJ: number }): void {
    const msgs = parts.map((p) => ({ id: p.id, frag: fragToMsg(p.frag), v: [v0.x, v0.y, v0.z] as [number, number, number], persistent }));
    const tr: ArrayBuffer[] = [];
    for (const m of msgs) fragTransfer(m.frag, tr);
    this.link!.send(blast ? { t: "add", parts: msgs, blast } : { t: "add", parts: msgs }, tr);
  }

  /** Worker: pęd od fali dla ciała dodanego jako kawałek z wybuchu (`addFromBlast` w trybie lalki). */
  blastPush(id: number, center: THREE.Vector3, blastEnergyJ: number, shield?: (from: THREE.Vector3, to: THREE.Vector3, selfId?: number) => number): void {
    const b = this.bodies.find((x) => x.id === id);
    if (b) this.applyBlastImpulse(b, center, blastEnergyJ, shield);
  }

  /** Lalka: wybuchy w drodze do workera (`bid` → `onDone` z wątku głównego). */
  private blastWaiters = new Map<number, (d: BodyBlastDone) => void>();
  private nextBlastId = 1;

  /** Worker: dodaje ciało o zadanym id (polecenie z wątku głównego; kawałek już podzielony na spójne części). */
  addWithId(id: number, frag: Fragment, v0: THREE.Vector3, persistent: boolean): void {
    const keep = this.nextId;
    this.nextId = id;
    const b = this.addBody(frag, v0);
    this.nextId = keep;
    if (b && persistent) { b.persistent = true; b.w.set(0, 0, 0); }
  }

  /**
   * Dodaje ciało zawieszone na łańcuchu: wisi pod zaczepem, a gdy zaczep zniknie
   * (zniszczony wysięgnik), łańcuch odpada i ciało spada jak zwykły kawałek.
   */
  addTethered(frag: Fragment, spec: TetherSpec): boolean {
    const anchor = new THREE.Vector3(spec.anchor.x, spec.anchor.y, spec.anchor.z);
    const attach = new THREE.Vector3(spec.attach.x, spec.attach.y, spec.attach.z);
    const held = this.heldOf(spec);
    const body = this.addBody(frag, new THREE.Vector3());
    if (!body) return false;
    body.w.set(0, 0, 0);
    body.pos.copy(anchor).sub(new THREE.Vector3(0, spec.length, 0)).sub(attach); // wisi pionowo, łańcuch napięty
    if (this.link) {
      // Lalka: lina i łańcuch liczy worker; tu łańcuch tylko do rysowania i raycastu (stan ogniw przychodzi z wyniku kroku).
      body.puppetKind = "tethered";
      if (spec.held && !spec.probe) this.puppetSkip("lina bez `probe` (warunek zaczepu jako funkcja nie przechodzi do workera: zaczep zawsze trzyma)");
      const chainId = this.nextChainId;
      this.addChainEntry(body, anchor, attach, spec.length, () => true);
      this.link.send({ t: "tether", id: body.id, chainId, frag: fragToMsg(frag), anchor: [anchor.x, anchor.y, anchor.z], length: spec.length, attach: [attach.x, attach.y, attach.z], probe: spec.probe! });
      return true;
    }
    body.tether = { anchor, length: spec.length, attach, held };
    this.addChainEntry(body, anchor, attach, spec.length, held);
    return true;
  }

  /** Warunek zaczepu: funkcja z wołającego albo `probe` w polu tego systemu; bez obu zaczep trzyma zawsze. */
  private heldOf(spec: { held?: () => boolean; probe?: HeldProbe }): () => boolean {
    if (spec.held) return spec.held;
    const p = spec.probe;
    if (!p) return () => true;
    return () => heldByProbe(this.getField(), p);
  }

  /** Worker: lina z łańcuchem o zadanych id (polecenie z lalki). */
  addTetheredWithId(id: number, chainId: number, frag: Fragment, spec: TetherSpec): void {
    const keepB = this.nextId, keepC = this.nextChainId;
    this.nextId = id; this.nextChainId = chainId;
    try { this.addTethered(frag, spec); } finally { this.nextId = Math.max(keepB, id + 1); this.nextChainId = Math.max(keepC, chainId + 1); }
  }

  /** Worker: zawias o zadanym id. */
  addHingedWithId(id: number, frag: Fragment, spec: HingeSpec): void {
    const keep = this.nextId;
    this.nextId = id;
    try { this.addHinged(frag, spec); } finally { this.nextId = Math.max(keep, id + 1); }
  }

  private addChainEntry(body: Body, anchor: THREE.Vector3, attach: THREE.Vector3, length: number, held: () => boolean): void {
    const spec = { length };
    // Łańcuch: jedna cząstka na ogniwo; górny koniec na zaczepie, dolny na tarczy.
    const links = Math.max(6, Math.round(spec.length / LINK_PITCH));
    const sim = new VerletChain(anchor, links, spec.length / links);
    const mesh = new THREE.InstancedMesh(
      new THREE.TorusGeometry(0.0085, 0.003, 6, 10),
      new THREE.MeshStandardMaterial({ color: 0x8a8f98, metalness: 0.9, roughness: 0.4 }),
      links,
    );
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.chains.push({ id: this.nextChainId++, sim, mesh, bodyId: body.id, attach, anchor, held, drawn: -1 });
  }

  /** Zegar symulacji (s) i odbiornik impulsów normalnych w punktach styku (pomiar obciążenia belek): (x, y, z, impuls N·s). */
  clock = 0;
  contactSink: ((x: number, y: number, z: number, impulse: number) => void) | null = null;

  /** Dodaje ciało trwałe: leży na świecie jak zwykły kawałek, ale nie zasypia i nie znika przy limicie. Zwraca id albo null. */
  addPersistent(frag: Fragment, v0: THREE.Vector3 = new THREE.Vector3()): number | null {
    const body = this.addBody(frag, v0);
    if (!body) return null;
    body.persistent = true;
    body.w.set(0, 0, 0);
    if (this.link) this.sendAdd([{ id: body.id, frag }], v0, true);
    return body.id;
  }

  /** Usuwa ciało po id (np. nadmiar kostek). */
  removeBody(id: number): void {
    const b = this.bodies.find((x) => x.id === id);
    if (b) this.remove(b);
    this.link?.send({ t: "remove", id });
  }

  /** Czy ciało o danym id wciąż istnieje. */
  has(id: number): boolean {
    return this.bodies.some((x) => x.id === id);
  }

  /** Wywoływane przy pęknięciu zawiasu: punkt przekroju (świat) i indeks materiału (do odłamków). */
  onJointBreak: ((at: THREE.Vector3, materialIdx: number) => void) | null = null;

  /**
   * Dodaje kawałek na zawiasie: ruchome ciało przytrzymane w przekroju `spec.neck`. Ugina się i buja pod ciężarem
   * i uderzeniami; pęka, gdy naprężenie przekroczy wytrzymałość materiału, albo gdy przekrój zostanie zniszczony.
   */
  addHinged(frag: Fragment, spec: HingeSpec): boolean {
    const body = this.addBody(frag, new THREE.Vector3());
    if (!body) return false;
    body.w.set(0, 0, 0);
    if (this.link) {
      // Lalka: zawias liczy worker (pęknięcie wraca zdarzeniem `jointBreak`, rodzaj ciała bitami pozy).
      body.puppetKind = "hinged";
      if (spec.held && !spec.probe) this.puppetSkip("zawias bez `probe` (warunek przekroju jako funkcja nie przechodzi do workera: przekrój zawsze trzyma)");
      const { held: _h, ...plain } = spec;
      this.link.send({ t: "hinge", id: body.id, frag: fragToMsg(frag), spec: plain });
      return true;
    }
    const pivot = new THREE.Vector3(spec.neck.center.x, spec.neck.center.y, spec.neck.center.z);
    body.joint = {
      pivot,
      rl: pivot.clone().sub(body.pos),
      q0: new THREE.Quaternion(),
      n: new THREE.Vector3(spec.neck.normal.x, spec.neck.normal.y, spec.neck.normal.z),
      area: spec.neck.area,
      depth: Math.max(spec.neck.thickness, 1e-3),
      omega: this.jointOmega(body, spec, pivot),
      stiffness: 0,
      q00: new THREE.Quaternion(),
      damping: spec.damping ?? JOINT_DAMPING,
      mode: spec.mode,
      holdPa: spec.holdPa,
      compPa: spec.compPa ?? Infinity,
      friction: spec.friction ?? DEFAULT_FRICTION,
      yieldPa: spec.yieldPa,
      wP: 0,
      mStatic: Math.abs(spec.neck.load?.moment ?? 0),
      nStatic: Math.max(0, spec.neck.load?.axial ?? 0),
      ultimatePa: spec.ultimatePa ?? spec.yieldPa * DEFAULT_ULTIMATE_RATIO,
      maxBend: spec.maxBend,
      materialIdx: spec.neck.materialIdx,
      acc: new THREE.Vector3(),
      force: new THREE.Vector3(0, body.invMass > 0 ? 9.81 / body.invMass : 0, 0),
      over: 0,
      held: this.heldOf(spec),
      tick: 0,
      ignore: new Uint8Array(body.samples.length),
      restW: new Float32Array(body.samples.length * 3),
      ratio: 0,
    };
    const jn = body.joint;
    jn.stiffness = this.jointInertia(body, jn.pivot) * jn.omega ** 2;
    // Kawałek wisiał już pod obciążeniem, zanim stał się ciałem: sprężyna startuje wstępnie napięta (równowaga M = k·θ), więc nie ma sztucznego
    // „skoku obciążenia” (dwukrotny moment dynamiczny) i nie pęka od samego ciężaru, który statyka uznała za bezpieczny.
    const tg = this.tmpA.copy(jn.rl).negate().cross(this.tmpB.set(0, -9.81 / body.invMass, 0));
    const tgm = tg.length();
    if (tgm > 1e-9 && jn.stiffness > 0) {
      const th0 = Math.min(0.5, tgm / jn.stiffness);
      jn.q0.setFromAxisAngle(tg.divideScalar(tgm), -th0);
    }
    jn.q00.copy(jn.q0);
    this.markContacts(body);
    const hinged = this.bodies.filter((x) => x.joint);
    if (hinged.length > MAX_HINGED) this.releaseJoint(hinged[0]!, false);
    return true;
  }

  /**
   * Pulsacja zawiasu: z tabeli materiału, ale nie większa niż wynika z belki wspornikowej o przekroju szyjki
   * (k = 3·E·I / L, I – moment bezwładności przekroju względem osi słabej, L – długość kawałka od przekroju). Cienka,
   * długa deska buja się więc wolniej niż krótki gruby blok, a nie z jedną częstością dla wszystkiego.
   */
  private jointOmega(body: Body, spec: HingeSpec, pivot: THREE.Vector3): number {
    if (!spec.youngPa) return spec.omega;
    const { width, thickness } = spec.neck;
    const iSec = (width * thickness ** 3) / 12;
    const reach = Math.max(0.1, 2 * pivot.distanceTo(body.pos));
    const iBody = this.jointInertia(body, pivot);
    const phys = hingeOmega(spec.youngPa, iSec, reach, iBody); // z poprawką na kształt pierwszego modu (Rayleigh), patrz core/section.ts
    return Math.min(spec.omega, Math.max(4, phys));
  }

  /** Bezwładność kawałka względem zawiasu (średnia z osi + twierdzenie Steinera), kg·m². */
  private jointInertia(body: Body, pivot: THREE.Vector3): number {
    return 3 / (body.invI.x + body.invI.y + body.invI.z) + pivot.distanceToSquared(body.pos) / body.invMass;
  }

  /** Czy ciało (po id) wciąż wisi na zawiasie; zgięcie i obciążenie przekroju do testów. */
  jointInfo(id: number): { ratio: number; bend: number; sag: number } | null {
    const b = this.bodies.find((x) => x.id === id);
    if (!b?.joint) return null;
    return { ratio: b.joint.ratio, bend: b.joint.q0.angleTo(b.joint.q00), sag: b.joint.q0.angleTo(b.q) };
  }

  private releaseJoint(b: Body, notify = true): void {
    const j = b.joint;
    if (!j) return;
    b.joint = null;
    b.asleep = false;
    b.age = 0;
    b.rest = 0;
    if (notify && this.onJointBreak) this.onJointBreak(j.pivot, j.materialIdx);
  }

  /** Zaznacza próbki stykające się ze światem w bieżącej pozie (przecięty przekrój); ignorujemy je, póki się nie oddalą. */
  private markContacts(b: Body): void {
    const j = b.joint;
    if (!j) return;
    const field = this.getField();
    j.ignore = new Uint8Array(b.samples.length);
    j.restW = new Float32Array(b.samples.length * 3);
    for (let i = 0; i < b.samples.length; i++) {
      const p = this.tmpP.copy(b.samples[i]!).applyQuaternion(b.q).add(b.pos);
      j.restW[i * 3] = p.x;
      j.restW[i * 3 + 1] = p.y;
      j.restW[i * 3 + 2] = p.z;
      if (field.sample(p.x, p.y, p.z) >= ISO) j.ignore[i] = 1;
    }
  }

  /** Więz położenia zawiasu (trzy osie kolejno, impulsy sekwencyjne); impulsy sumujemy do siły reakcji. */
  private solveJoint(b: Body, j: Joint): void {
    const r = this.tmpR.copy(j.rl).applyQuaternion(b.q);
    const e = this.tmpN.copy(r).add(b.pos).sub(j.pivot);
    b.pos.addScaledVector(e, -0.8);
    for (const axis of AXES) {
      const vp = this.tmpV.copy(b.w).cross(r).add(b.v);
      const vn = vp.dot(axis);
      const rn = this.tmpA.copy(r).cross(axis);
      const k = this.invInertia(b, rn, this.tmpB).cross(r).dot(axis);
      const jn = -vn / (b.invMass + k);
      b.v.addScaledVector(axis, jn * b.invMass);
      b.w.add(this.invInertia(b, this.tmpA.copy(r).cross(axis).multiplyScalar(jn), this.tmpB));
      j.acc.addScaledVector(axis, jn);
    }
  }

  private addBody(frag: Fragment, v0: THREE.Vector3): Body | null {
    let group: THREE.Group | null;
    const remote = this.meshRemote !== null && !this.headless;
    const deferred = !remote && !this.headless && frag.field.nx * frag.field.ny * frag.field.nz > DEFER_MESH_CELLS;
    if (remote || this.headless) group = new THREE.Group();
    else if (deferred) {
      group = new THREE.Group();
      this.meshJobs.push({ group, gen: this.buildMeshGen(frag, group), t: performance.now() });
    } else group = this.buildMesh(frag);
    if (!group) return null;
    const com = new THREE.Vector3(frag.origin.x + frag.comLocal.x, frag.origin.y + frag.comLocal.y, frag.origin.z + frag.comLocal.z);
    group.position.copy(com);
    this.scene.add(group);
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i < frag.samples.length; i += 3) samples.push(new THREE.Vector3(frag.samples[i], frag.samples[i + 1], frag.samples[i + 2]));
    const body: Body = {
      id: this.nextId++,
      ray: new FieldWorld(frag.field),
      frag,
      group,
      pos: com,
      q: new THREE.Quaternion(),
      v: v0.clone(),
      // Bez losowego obrotu na starcie (dawniej do ±0,2 rad/s): ułożony stos dostawał skręt i przewracał się, a spoczywający kawałek kołysał.
      // Obrót nadają tylko impulsy (wybuch, pocisk, kontakty).
      w: new THREE.Vector3(),
      invMass: 1 / frag.mass,
      invI: new THREE.Vector3(1 / frag.inertia.x, 1 / frag.inertia.y, 1 / frag.inertia.z),
      rest: 0,
      supported: false,
      lastSpeed: 0,
      nc: 0,
      hover: 0,
      areas: null,
      age: 0,
      tether: null,
      joint: null,
      asleep: false,
      calm: 0,
      calmPos: com.clone(),
      calmQ: new THREE.Quaternion(),
      sleepTick: 0,
      restOn: null,
      // Siatka w plastrach (bez workerów) dochodzi jak z workerów: ciało jest symulowane od razu (`meshArriving`). Dawniej czekało zamrożone
      // (`meshPending`) tyle klatek, ile trwało budowanie siatki, więc wynik fizyki zależał od szybkości procesora (test łańcucha PG-7 raz
      // przechodził, raz nie), a reszta gruzu wpadała w nieruchome ciało, które miało już pęd od fali.
      meshPending: false,
      meshArriving: deferred || undefined,
      onMeshed: [],
      persistent: false,
      lastImpact: -1e9,
      samples,
      box: new Float64Array(6),
      boxOf: null,
      iw: new Float64Array(9),
      iwq: new Float64Array([NaN, 0, 0, 0, 0, 0, 0]),
      world: samples.map(() => new THREE.Vector3()),
      radius: samples.reduce((m, v) => Math.max(m, v.length()), 0),
    };
    this.bodies.push(body);
    this.lastAddedId = body.id;
    if (remote) this.startRemoteMesh(body);
    this.hostHooks?.added(body);
    // Lalka: limit ciał egzekwuje worker (usunięcie przychodzi zdarzeniem).
    if (!this.link) this.enforceTotalLimit();
    return body;
  }

  /**
   * Siatkowanie w workerach (gra: te same workery co chunki świata, `ChunkManager.meshRemote`); null = synchronicznie (testy, brak workerów).
   * Dodanie dużego kawałka kosztowało na wątku głównym 8–65 ms za ciało, a ciała czekały w kolejce do 5 s (odrzut po wybuchu z opóźnieniem).
   */
  meshRemote: ((f: DensityField, cx: number, cy: number, cz: number) => Promise<MeshData | null>) | null = null;

  /** Wysyła wszystkie chunki pola ciała do workerów; siatka trafia do grupy ciała, gdy przyjdą wszystkie (bez migotania częściowej bryły). */
  private startRemoteMesh(b: Body): void {
    const f = b.frag.field, frag = b.frag, gen = (b.meshGen = (b.meshGen ?? 0) + 1), group = b.group;
    b.meshArriving = true;
    const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK);
    const jobs: Array<Promise<MeshData | null>> = [];
    for (let cz = 0; cz < ncz; cz++) for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < ncx; cx++) jobs.push(this.meshRemote!(f, cx, cy, cz).catch(() => meshChunk(f, cx, cy, cz)));
    void Promise.all(jobs).then((datas) => {
      if (b.meshGen !== gen || !this.bodies.includes(b)) return; // ciało zniknęło albo ma już nowszą siatkę
      for (const data of datas) {
        if (!data) continue;
        const meshes = addChunkMeshes(group, data, this.material, this.glassMaterial, (g) => g.translate(-frag.comLocal.x, -frag.comLocal.y, -frag.comLocal.z));
        for (const m of meshes) m.castShadow = false;
      }
      b.meshArriving = false;
      this.meshed(b);
    });
  }

  /** Id ostatnio dodanego ciała (po `add`, `addFromBlast`, `addHinged`, ...). */
  lastAddedId: number | null = null;

  /** Woła `cb`, gdy ciało `id` ma siatkę (od razu, jeśli już ma albo nie istnieje). */
  whenMeshed(id: number, cb: () => void): void {
    const b = this.bodies.find((x) => x.id === id);
    if (!b || (!b.meshPending && !b.meshArriving)) cb();
    else b.onMeshed.push(cb);
  }

  private meshed(b: Body): void {
    b.meshPending = false;
    b.meshArriving = false;
    const cbs = b.onMeshed;
    b.onMeshed = [];
    for (const cb of cbs) cb();
  }

  /** Budżet czasu kroków fizyki na klatkę (ms); Infinity = bez limitu (testy). Gra ustawia go w `main.ts`. */
  stepBudgetMs = Infinity;
  /** Ułamek czasu symulacji pominięty przez budżet (średnia krocząca; 0 = fizyka w czasie rzeczywistym). */
  slowdown = 0;
  /** Ciała obudzone w przebiegu uśpionych bieżącego kroku (ruszają od następnego). */
  private readonly wokeNow = new Set<Body>();

  /** Pozycja gracza (kamery): decyduje, które uśpione kawałki giną pierwsze przy limicie i które ciała w ruchu liczą solver taniej. */
  viewer: { x: number; y: number; z: number } | null = null;

  /**
   * Limit wszystkich ciał (pamięć, rysowanie). Rozsypują się w pył tylko uśpione swobodne kawałki: najpierw drobne i daleko od gracza
   * (największy stosunek odległości do rozmiaru, rozmiar ∝ ∛masa). Ciała w ruchu, na zawiasie, na linie i trwałe nie znikają.
   */
  private enforceTotalLimit(): void {
    while (this.bodies.length > MAX_TOTAL_BODIES) {
      const v = this.viewer;
      let victim: Body | null = null, best = -Infinity;
      for (const x of this.bodies) {
        if (!x.asleep || x.joint || x.tether || x.persistent) continue;
        const d = v ? Math.hypot(x.pos.x - v.x, x.pos.y - v.y, x.pos.z - v.z) : 1;
        const score = (d + 1) / Math.cbrt(Math.max(x.frag.mass, 1e-3));
        if (score > best) { best = score; victim = x; }
      }
      if (!victim) return;
      this.dissolve(victim);
    }
  }

  /** Liczba ciał w ruchu (nieuśpionych): koszt solvera; diagnostyka i testy. */
  get activeCount(): number {
    let n = 0;
    for (const b of this.bodies) if (!b.asleep && !b.meshPending) n++;
    return n;
  }

  /** Czy uśpiony swobodny kawałek stracił podporę (tanio: próbki pola w zapamiętanych punktach styku, położenie ciał-podpór). */
  private supportLost(b: Body): string | null {
    const r = b.restOn;
    if (!r) return "podpora: brak zapisu";
    const field = this.getField();
    // Próg jak przy wykrywaniu styku (kontakt wyprzedzający): ciało leży na samej powierzchni, nie w niej.
    for (let i = 0; i < r.pts.length; i += 3) if (field.sample(r.pts[i]!, r.pts[i + 1]!, r.pts[i + 2]!) < ISO - SPECULATIVE_D) return "podpora: teren";
    for (const s of r.bodies) {
      if (!this.bodies.includes(s.b)) return `podpora: #${s.b.id} zniknęło${s.b.dissolved ? " (limit ciał)" : ""}`;
      const dx = s.b.pos.x - s.x, dy = s.b.pos.y - s.y, dz = s.b.pos.z - s.z;
      if (dx * dx + dy * dy + dz * dz > SUPPORT_MOVE_M * SUPPORT_MOVE_M) return `podpora: #${s.b.id} przesunięte (${(100 * dx).toFixed(1)}, ${(100 * dy).toFixed(1)}, ${(100 * dz).toFixed(1)}) cm`;
    }
    return null;
  }

  /** Zapamiętuje podporę kawałka z kontaktów bieżącego kroku (`contacts[0..nc)`) i usypia go. */
  private fallAsleep(b: Body, nc: number): void {
    const pts: number[] = [];
    const bodies: Array<{ b: Body; x: number; y: number; z: number }> = [];
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[this.cBase + c]!;
      if (!ct.other) pts.push(ct.p.x, ct.p.y, ct.p.z);
    }
    // Podpory-ciała: sąsiedzi, którzy w tym kroku naciskają na kawałek siłą nie skierowaną w dół (podpierają od dołu albo z boku), ze styków
    // obu stron pary (próbki tego ciała w polu sąsiada i próbki sąsiada w polu tego ciała). Sąsiad leżący na kawałku (nacisk w dół) albo
    // tylko go dotykający (impuls poniżej NEIGHBOR_SUPPORT_SHARE ciężaru) nie jest podporą: jego ruch nie zmienia równowagi kawałka.
    const force = new Map<Body, THREE.Vector3>();
    for (let c = 0; c < this.nContacts; c++) {
      const ct = this.contacts[c]!;
      const o = ct.body === b ? ct.other : ct.other === b ? ct.body : null;
      if (!o || ct.accSum <= 0) continue;
      let F = force.get(o);
      if (!F) force.set(o, (F = new THREE.Vector3()));
      F.addScaledVector(ct.n, ct.body === b ? ct.accSum : -ct.accSum);
    }
    const minJ = NEIGHBOR_SUPPORT_SHARE * b.frag.mass * GRAVITY * this.fixedStep;
    for (const [o, F] of force) {
      const J = F.length();
      if (J >= minJ && F.y > -NEIGHBOR_SUPPORT_DOWN * J) bodies.push({ b: o, x: o.pos.x, y: o.pos.y, z: o.pos.z });
    }
    // Bez punktów w terenie i bez nacisku sąsiadów (np. impulsy z poprzedniego kroku przeniósł warm start) pilnujemy wszystkich dotykanych:
    // kawałek bez zapisanej podpory nie obudziłby się nigdy.
    if (pts.length === 0 && bodies.length === 0) for (const o of force.keys()) bodies.push({ b: o, x: o.pos.x, y: o.pos.y, z: o.pos.z });
    b.restOn = { pts: Float32Array.from(pts), bodies };
    b.asleep = true;
    this.physStats.slept++;
    b.sleepTick = 0;
  }

  update(dt: number): void {
    if (this.link) { this.stepMeshJobs(); this.drawChains(); return; } // lalka: kroki liczy worker, pozy przychodzą w `applyStep`
    this.stepMeshJobs();
    if (this.bodies.length === 0 && this.chains.length === 0) return;
    this.beginEnergyFrame();
    this.captureFrameStart();
    const st = this.physStats;
    st.realS += dt;
    st.lostClampS += Math.max(0, this.acc + dt - MAX_CATCHUP_S);
    this.acc = Math.min(this.acc + dt, MAX_CATCHUP_S);
    const t0 = this.stepBudgetMs < Infinity ? performance.now() : 0;
    const tLoop = performance.now();
    const steps0 = this.frameSteps;
    let dropped = 0;
    while (this.acc >= this.fixedStep && this.frameSteps < this.stepLimit) {
      // Budżet czasu solvera na klatkę: po jego przekroczeniu pozostały czas symulacji przepada (ciała zwalniają, gra nie staje).
      // Każdy wykonany krok jest pełny i taki sam jak bez budżetu, więc wynik fizyczny się nie zmienia, tylko tempo.
      if (t0 && performance.now() - t0 > this.stepBudgetMs) {
        dropped = this.acc;
        this.acc = 0;
        break;
      }
      this.acc -= this.fixedStep;
      // Przy wielu ciałach w ruchu dalekie liczą solver z połową iteracji (patrz ACTIVE_BUDGET).
      const cheapFar = (this.forceCheapFar ?? this.activeCount > ACTIVE_BUDGET) && this.viewer !== null;
      if (cheapFar) this.frameCheapFar = true;
      // Wspólny solver: najpierw kontakty wszystkich aktywnych ciał (pozy z początku kroku), potem jedna pętla iteracji, na końcu całkowanie.
      const S = Math.max(1, Math.round(this.substeps)), h = this.fixedStep / S;
      this.sweepDt = this.fixedStep;
      this.nContacts = 0;
      const active = this.activeList;
      active.length = 0;
      // Dwa przebiegi: najpierw decyzje o uśpionych (budzenie po utracie podpory, kontrola zawiasu), potem przygotowanie styków ciał w ruchu.
      // W jednym przebiegu ciało obudzone po tym, jak sąsiad przygotował z nim styki, liczyło się w masie efektywnej sąsiada jak nieruchome,
      // a w iteracjach dostawało impulsy jak ruchome: belka 172 kg pod domem 10,3 t dawała impuls ×300 na iterację (logs/ 2026-12-23 19:48,
      // wynik zależny od kolejności ciał na liście).
      const tPrep = performance.now();
      const woke = this.wokeNow;
      woke.clear();
      for (let n = this.bodies.length - 1; n >= 0; n--) {
        const b = this.bodies[n]!;
        if (b.meshPending || !b.asleep) continue;
        {
          // Uśpiony zawias: tylko okresowa kontrola, czy przekrój jeszcze istnieje.
          const j = b.joint;
          if (!j) {
            // Swobodny kawałek: co WAKE_EVERY_STEPS sprawdza podporę (punkty styku w polu, ciała-podpory); bez niej budzi się i spada.
            if (++b.sleepTick >= Math.max(1, Math.round((WAKE_EVERY_STEPS / BASE_STEP_HZ) / this.fixedStep))) {
              b.sleepTick = 0;
              { const why = this.supportLost(b); if (why) { this.wake(b, why); this.physStats.wakeSupport++; } }
            }
            // D6: uśpiony kawałek nadal waży: ciężar m·g przechodzi przez zapamiętane punkty podparcia w polu (belki mierzą go jak przy kontakcie).
            // Kawałek leżący na innych ciałach oddaje ciężar im (łańcuch przez stos nie jest jeszcze liczony: TASKS D6).
            const ro = b.restOn;
            if (!b.asleep) { /* obudzony wyżej */ } else if (this.contactSink && ro && ro.pts.length > 0 && ro.bodies.length === 0) {
              const np = ro.pts.length / 3, imp = (b.frag.mass * GRAVITY * this.fixedStep) / np;
              for (let q = 0; q < np; q++) this.contactSink(ro.pts[q * 3]!, ro.pts[q * 3 + 1]!, ro.pts[q * 3 + 2]!, imp);
            }
          } else if (++j.tick % Math.max(1, Math.round((JOINT_HELD_EVERY / BASE_STEP_HZ) / this.fixedStep)) === 0 && !j.held()) {
            b.asleep = false;
            this.releaseJoint(b);
          }
        }
        if (!b.asleep) woke.add(b);
      }
      this.buildBroad(this.sweepDt);
      for (let n = this.bodies.length - 1; n >= 0; n--) {
        const b = this.bodies[n]!;
        if (b.meshPending) continue; // czeka na siatkę: stoi tam, gdzie był materiał (widoczny w siatce świata)
        if (b.asleep || woke.has(b)) continue; // obudzony w tym kroku: rusza od następnego (jak dotąd)
        let iters = ITERATIONS;
        if (cheapFar) {
          const v = this.viewer!;
          if ((b.pos.x - v.x) ** 2 + (b.pos.y - v.y) ** 2 + (b.pos.z - v.z) ** 2 > FAR_SOLVER_M * FAR_SOLVER_M) iters = ITERATIONS >> 1;
        }
        this.prepare(b, h, iters);
        active.push(b);
      }
      this.applyWarm(active, h);
      this.physStats.contacts += this.nContacts;
      const tSolve = performance.now();
      this.physStats.prepMs += tSolve - tPrep;
      this.solveAll(active);
      for (let sub = 1; sub < S; sub++) {
        this.substep(active, h);
        this.solveAll(active);
      }
      const tFin = performance.now();
      this.physStats.solveMs += tFin - tSolve;
      this.updatePairLower();
      if (this.contactSink) this.carryLoads(active);
      for (const b of active) {
        this.finish(b, this.fixedStep, h);
        if ((b.cCount ?? 0) > 0) b.touched = true;
        b.steps = (b.steps ?? 0) + 1;
        this.pushHistory(b);
        b.deepMaxT = Math.max(b.deepMaxT ?? 0, b.deepStepT ?? 0); b.deepStepT = 0;
        b.deepMaxB = Math.max(b.deepMaxB ?? 0, b.deepStepB ?? 0); b.deepStepB = 0;
        if (b.pos.y < -2) {
          this.remove(b);
          continue;
        }
        if (b.tether || b.joint || b.persistent) b.rest = 0;
        else b.age += this.fixedStep;
      }
      this.physStats.finMs += performance.now() - tFin;
      for (const o of this.toWake) if (o.asleep && !o.joint && this.bodies.includes(o)) { this.wake(o, this.touchWhy.get(o) ?? "dotyk"); this.physStats.wakeTouch++; }
      this.touchWhy.clear();
      this.toWake.length = 0;
      this.stepChains(this.fixedStep);
      this.clock += this.fixedStep;
      // Udar rozpatrujemy w kroku, w którym mija jego okno (`due`), a nie po całej klatce: punkty styku są w układzie świata i przeliczane na układ ciała
      // pozą z chwili rozpatrzenia. Po klatce (do 8 kroków później) ciało już się odbiło: przy 30 Hz punkty wypadały poza bryłę i słup L6 z 2 m nie pękał
      // (przy 60 Hz pękał). Wynik zależał od tempa klatek; teraz jest ten sam przy każdym dt (tests/impact.test.ts).
      if (this.impacts.length > 0 && this.impacts.some((e) => e.due <= this.clock)) this.processImpacts();
      this.frameSteps++;
      this.onStepEnd?.();
    }
    this.slowdown = this.slowdown * 0.9 + 0.1 * Math.min(1, dropped / Math.max(dt, 1e-6));
    st.lostBudgetS += dropped;
    st.frames++;
    st.steps += this.frameSteps - steps0;
    st.stepLoopMs += performance.now() - tLoop;
    st.activeSum += this.activeList.length;
    st.bodiesSum += this.bodies.length;
    this.checkEnergy(dt);
    this.checkExtremes();
    this.flushReplay(dt);
    if (this.impacts.length > 0) this.processImpacts();
    if (this.deferredImpacts.length > 0) this.flushDeferredImpacts();
    if (this.impactJobs.length > 0) this.stepImpactJobs();
    for (const b of this.bodies) {
      b.group.position.copy(b.pos);
      b.group.quaternion.copy(b.q);
    }
    this.drawChains();
  }

  /** Energia kinetyczna (J): ruch postępowy i obrót (tensor bezwładności diagonalny w układzie ciała). */
  private kineticOf(b: Body): number {
    const wl = this.tmpU.copy(b.w).applyQuaternion(this.tmpQ2.copy(b.q).invert());
    const I = b.frag.inertia;
    return 0.5 * b.frag.mass * b.v.lengthSq() + 0.5 * (I.x * wl.x * wl.x + I.y * wl.y * wl.y + I.z * wl.z * wl.z);
  }
  /** Energia mechaniczna (J): kinetyczna + potencjalna m·g·y środka masy. */
  private energyOf(b: Body): number {
    return this.kineticOf(b) + b.frag.mass * GRAVITY * b.pos.y;
  }
  private simStart = 0;
  private tempo = 1;

  // ---- Zrzut do odtworzenia (replay, `render/replay.ts`, `tools/replay.ts`) ----
  /** Wołane z obietnicą zrzutu, gdy padło ekstremum ciała (gra: zapis do `logs/` jako `replay`). Bez ujścia nic nie jest zbierane. */
  onReplay: ((dump: Promise<ReplayDump>) => void) | null = null;
  /** Wołane po każdym kroku fizyki (narzędzie `replay`: śledzenie krok po kroku). */
  onStepEnd: (() => void) | null = null;
  /** Najwyżej tyle kroków w jednej klatce (narzędzie `replay` odtwarza klatkę uciętą budżetem); gra: bez limitu poza MAX_STEPS_PER_FRAME. */
  stepLimit = Infinity;
  private frameSteps = 0;
  /** Narzędzie `replay`: tryb połowy iteracji dla dalekich ciał jak w zapisanej klatce (w grze zależy od liczby wszystkich aktywnych ciał). */
  forceCheapFar: boolean | null = null;
  private frameCheapFar = false;
  private frameNo = 0;
  private fsClock = 0;
  private fsAcc = 0;
  private fsWarmK = new Float64Array(0);
  private fsWarmV = new Float64Array(0);
  private fsWarmN = 0;
  private fsImpacts: PendingImpact[] = [];
  private fsPairs: Array<[number, number]> = [];
  private events: Array<{ clock: number; id: number; what: string }> = [];
  private replayWant: { name: string; value: number; id: number } | null = null;
  private replayCount = 0;
  private replayNames = new Map<string, number>();
  /** Największa wartość zrzuconego ekstremum danego rodzaju (`flushReplay`). */
  private replayTop = new Map<string, number>();
  private replayAt = -Infinity;

  /** Zmiana prędkości ciała spoza solvera (fala, pocisk, podział, masa): `lastWrite` i dziennik zdarzeń zrzutu. */
  private mark(b: Body, what: string): void {
    b.lastWrite = what; b.lastWriteAt = this.clock;
    this.events.push({ clock: this.clock, id: b.id, what });
    if (this.events.length > 64) this.events.shift();
  }

  private pushHistory(b: Body): void {
    const h = (b.hist ??= new Float64Array(HIST_STEPS * HIST_COLS));
    const n = b.histN ?? 0, o = (n % HIST_STEPS) * HIST_COLS;
    h[o] = this.clock + this.fixedStep; h[o + 1] = b.v.x; h[o + 2] = b.v.y; h[o + 3] = b.v.z; h[o + 4] = b.w.x; h[o + 5] = b.w.y; h[o + 6] = b.w.z;
    h[o + 7] = b.cCount ?? 0; h[o + 8] = b.stepDepth ?? 0; h[o + 9] = b.stepAccN ?? 0; h[o + 10] = this.kineticOf(b);
    b.histN = n + 1;
  }

  /** Migawka stanu z początku klatki (tania: liczby ciał i kopia impulsów styków); z niej powstaje zrzut, gdy w tej klatce padnie ekstremum. */
  private captureFrameStart(): void {
    this.frameNo++;
    this.frameSteps = 0;
    this.frameCheapFar = false;
    this.replayWant = null;
    if (!this.onReplay) return;
    this.fsClock = this.clock; this.fsAcc = this.acc;
    for (const b of this.bodies) {
      const f = (b.fs ??= new Float64Array(FS_LEN));
      f[0] = b.pos.x; f[1] = b.pos.y; f[2] = b.pos.z; f[3] = b.q.x; f[4] = b.q.y; f[5] = b.q.z; f[6] = b.q.w;
      f[7] = b.v.x; f[8] = b.v.y; f[9] = b.v.z; f[10] = b.w.x; f[11] = b.w.y; f[12] = b.w.z;
      f[13] = b.asleep ? 1 : 0; f[14] = b.calm; f[15] = b.calmPos.x; f[16] = b.calmPos.y; f[17] = b.calmPos.z;
      f[18] = b.calmQ.x; f[19] = b.calmQ.y; f[20] = b.calmQ.z; f[21] = b.calmQ.w; f[22] = b.rest; f[23] = (b.supported ? 1 : 0) | (b.lid ? 2 : 0);
      f[24] = b.sleepTick; f[25] = b.hover; f[26] = b.pressedAt ?? NaN; f[27] = b.lastImpact; f[28] = b.age; f[29] = b.lastSpeed;
      f[30] = b.carryScale ?? NaN; f[31] = this.frameNo; f[32] = b.meshPending ? 1 : 0; f[33] = b.radius;
      b.fsRestOn = b.restOn;
      b.fsJoint = b.joint ? jointData(b.joint) : null;
      const ro = (b.fsRestsOn ??= []);
      ro.length = 0;
      if (b.restsOn) for (const o of b.restsOn) ro.push(o.id);
    }
    const n = this.warm.size;
    if (this.fsWarmK.length < n) { this.fsWarmK = new Float64Array(n * 2); this.fsWarmV = new Float64Array(n * 2 * WARM_W); }
    let i = 0;
    for (const [k, v] of this.warm) { this.fsWarmK[i] = k; this.fsWarmV.set(v, i * WARM_W); i++; }
    this.fsWarmN = i;
    this.fsImpacts = this.impacts.slice();
    this.fsPairs = [...this.pairLower];
  }

  /** `extreme` dla wartości ciała: poza zakresem zamawia zrzut do odtworzenia tej klatki. */
  private bodyExtreme(b: Body, name: string, value: number, lo: number, hi: number, detail: () => Record<string, unknown>): boolean {
    const out = extreme(name, value, lo, hi, detail);
    if (out) this.wantReplay(name, value, b.id);
    return out;
  }

  /** Ekstremum ciała `id` w tej klatce: na końcu klatki powstanie zrzut (pierwsze zgłoszenie klatki; najwyżej `REPLAY_MAX`, `REPLAY_PER_NAME` na rodzaj, co ≥ 1 s symulacji). */
  private wantReplay(name: string, value: number, id: number): void {
    if (this.onReplay && !this.replayWant) this.replayWant = { name, value, id };
  }

  private flushReplay(dt: number): void {
    const want = this.replayWant;
    this.replayWant = null;
    if (!want || !this.onReplay || this.replayCount >= REPLAY_MAX || this.clock - this.replayAt < 1) return;
    // Limit na rodzaj ekstremum: seria drobnych przenikań nie zabiera miejsca rzadkiemu wystrzeleniu ciała.
    // Ponad limit tylko zgłoszenie co najmniej 2× większe niż największe już zrzucone tego rodzaju (jak zapis ekstremów): seria drobnych
    // „energii z niczego” (2–5 J) nie blokuje zrzutu prawdziwego wybuchu (849 J, ulica, 2026-12-25).
    const perName = this.replayNames.get(want.name) ?? 0, top = this.replayTop.get(want.name) ?? 0;
    if (perName >= REPLAY_PER_NAME && !(Math.abs(want.value) >= 2 * top)) return;
    const root = this.bodies.find((b) => b.id === want.id);
    if (!root) return;
    this.replayCount++;
    this.replayNames.set(want.name, perName + 1);
    this.replayTop.set(want.name, Math.max(top, Math.abs(want.value)));
    this.replayAt = this.clock;
    const field = this.getField();
    const cur = this.frameNo;
    const st = (b: Body): Float64Array => {
      if (b.fs && b.fs[31] === cur) return b.fs;
      // Ciało powstało w tej klatce: stan bieżący (przybliżenie).
      const f = new Float64Array(FS_LEN);
      f.set([b.pos.x, b.pos.y, b.pos.z, b.q.x, b.q.y, b.q.z, b.q.w, b.v.x, b.v.y, b.v.z, b.w.x, b.w.y, b.w.z, b.asleep ? 1 : 0, b.calm, b.calmPos.x, b.calmPos.y, b.calmPos.z, b.calmQ.x, b.calmQ.y, b.calmQ.z, b.calmQ.w, b.rest, b.supported ? 1 : 0, b.sleepTick, b.hover, b.pressedAt ?? NaN, b.lastImpact, b.age, b.lastSpeed, b.carryScale ?? NaN, -1, b.meshPending ? 1 : 0, b.radius]);
      return f;
    };
    // Grupa: ciała, których kule (położenia z początku klatki) zachodzą na siebie, zaczynając od ciała z ekstremum; do REPLAY_BODIES.
    const group: Body[] = [root];
    const inGroup = new Set<Body>([root]);
    for (let gi = 0; gi < group.length && group.length < REPLAY_BODIES; gi++) {
      const a = st(group[gi]!);
      for (const o of this.bodies) {
        if (inGroup.has(o) || group.length >= REPLAY_BODIES) continue;
        const c = st(o), r = a[33]! + c[33]! + 0.15;
        if ((a[0]! - c[0]!) ** 2 + (a[1]! - c[1]!) ** 2 + (a[2]! - c[2]!) ** 2 <= r * r) { group.push(o); inGroup.add(o); }
      }
    }
    // Wycinek terenu: obwiednia kul grupy + 0,3 m (najwyżej REPLAY_TERRAIN_NODES węzłów; inaczej tylko wokół ciała z ekstremum).
    const box = (bs: Body[], m: number): number[] => {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const b of bs) { const f = st(b), r = f[33]! + m; x0 = Math.min(x0, f[0]! - r); y0 = Math.min(y0, f[1]! - r); z0 = Math.min(z0, f[2]! - r); x1 = Math.max(x1, f[0]! + r); y1 = Math.max(y1, f[1]! + r); z1 = Math.max(z1, f[2]! + r); }
      const c = field.cell;
      return [Math.max(0, Math.floor(x0 / c)), Math.max(0, Math.floor(y0 / c)), Math.max(0, Math.floor(z0 / c)), Math.min(field.nx, Math.ceil(x1 / c) + 1), Math.min(field.ny, Math.ceil(y1 / c) + 1), Math.min(field.nz, Math.ceil(z1 / c) + 1)];
    };
    let tb = box(group, 0.3);
    if ((tb[3]! - tb[0]!) * (tb[4]! - tb[1]!) * (tb[5]! - tb[2]!) > REPLAY_TERRAIN_NODES) tb = box([root], 0.3);
    const terrainRaw = copyFieldRegion(field, tb[0]!, tb[1]!, tb[2]!, Math.max(tb[3]!, tb[0]! + 1), Math.max(tb[4]!, tb[1]! + 1), Math.max(tb[5]!, tb[2]! + 1));
    const lastStep = this.clock; // historia: zegar z końca kroku
    const cols = ["drugie ciało (−1 teren)", "głębokość", "nx", "ny", "nz", "px", "py", "pz", "accN", "accT1", "accT2", "warm0", "zbliżanie", "odbicie", "pbias", "fixA", "fixB", "mu", "kN"];
    const contacts: Record<string, number[][]> = {}, history: Record<string, number[][]> = {};
    const bodiesRaw = group.map((b) => {
      const f = st(b);
      const h = b.hist, n = b.histN ?? 0, rows: number[][] = [];
      if (h) for (let i = Math.max(0, n - HIST_STEPS); i < n; i++) { const o = (i % HIST_STEPS) * HIST_COLS; rows.push(Array.from(h.subarray(o, o + HIST_COLS))); }
      history[b.id] = rows;
      // Styki z ostatniego kroku (lista kroku jest ważna dla ciał liczonych w tym kroku).
      if (rows.length > 0 && Math.abs(rows[rows.length - 1]![0]! - lastStep) < this.fixedStep / 2 && b.cCount) {
        const cr: number[][] = [];
        for (let c = 0; c < Math.min(b.cCount, 600); c++) {
          const ct = this.contacts[(b.cStart ?? 0) + c]!;
          cr.push([ct.other ? ct.other.id : -1, ct.depth, ct.n.x, ct.n.y, ct.n.z, ct.p.x, ct.p.y, ct.p.z, ct.accN, ct.accT1, ct.accT2, ct.warm0, ct.closing, ct.bounce, ct.pbias, ct.fixA ? 1 : 0, ct.fixB ? 1 : 0, ct.mu, ct.kN]);
        }
        contacts[b.id] = cr;
      }
      const fr = b.frag;
      const state: BodyState = {
        id: b.id, pos: [f[0]!, f[1]!, f[2]!], q: [f[3]!, f[4]!, f[5]!, f[6]!], v: [f[7]!, f[8]!, f[9]!], w: [f[10]!, f[11]!, f[12]!],
        asleep: f[13] === 1, calm: f[14]!, calmPos: [f[15]!, f[16]!, f[17]!], calmQ: [f[18]!, f[19]!, f[20]!, f[21]!], rest: f[22]!, supported: (f[23]! & 1) === 1, lid: (f[23]! & 2) === 2,
        sleepTick: f[24]!, hover: f[25]!, pressedAt: Number.isNaN(f[26]!) ? null : f[26]!, lastImpact: f[27]!, age: f[28]!, lastSpeed: f[29]!,
        carryScale: Number.isNaN(f[30]!) ? null : f[30]!, persistent: b.persistent,
        restsOn: f[31] === cur ? [...(b.fsRestsOn ?? [])] : (b.restsOn ?? []).map((o) => o.id),
        restOn: (() => { const ro = f[31] === cur ? b.fsRestOn : b.restOn; return ro ? { pts: Array.from(ro.pts), bodies: ro.bodies.map((x) => ({ id: x.b.id, x: x.x, y: x.y, z: x.z })) } : null; })(),
        joint: f[31] === cur ? !!b.fsJoint : !!b.joint, jointData: (f[31] === cur ? b.fsJoint : b.joint ? jointData(b.joint) : null) ?? null, tether: !!b.tether, meshPending: f[32] === 1, fieldChanged: (b.fieldAt ?? -Infinity) > this.fsClock, bornInFrame: f[31] !== cur,
      };
      return { state, frag: { comLocal: [fr.comLocal.x, fr.comLocal.y, fr.comLocal.z], mass: fr.mass, inertia: [fr.inertia.x, fr.inertia.y, fr.inertia.z], materialIdx: fr.materialIdx, points: fr.points }, samples: fr.samples.slice(), raw: copyFieldRegion(fr.field, 0, 0, 0, fr.field.nx, fr.field.ny, fr.field.nz) };
    });
    const ids = new Set(group.map((b) => b.id));
    const warm: number[][] = [];
    for (let i = 0; i < this.fsWarmN; i++) { const k = this.fsWarmK[i]!; if (ids.has(Math.floor(k / 2 ** 30))) warm.push([k, ...Array.from(this.fsWarmV.subarray(i * WARM_W, (i + 1) * WARM_W))]); }
    const impacts = this.fsImpacts.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, otherId: e.otherId, closing: e.closing, due: e.due, points: e.points.flatMap((p) => [p.x, p.y, p.z]), normal: [e.normal.x, e.normal.y, e.normal.z] }));
    const head = {
      extreme: { name: want.name, value: want.value, bodyId: want.id },
      frame: { dt, clockStart: this.fsClock, accStart: this.fsAcc, steps: this.frameSteps, stepHz: this.stepHz, substeps: this.substeps, simS: this.clock - this.fsClock, stepBudgetMs: this.stepBudgetMs, slowdown: this.slowdown, bodiesTotal: this.bodies.length, cheapFar: this.frameCheapFar, viewer: this.viewer ? [this.viewer.x, this.viewer.y, this.viewer.z] : null },
      events: this.events.slice(), history, contactColumns: cols, contacts, warm, impacts, impactJobs: this.impactJobs.length,
      pairLower: this.fsPairs.filter(([k]) => ids.has(Math.floor(k / 2 ** 26)) || ids.has(k % 2 ** 26)),
    };
    this.onReplay((async (): Promise<ReplayDump> => ({
      version: 1, ...head,
      bodies: await Promise.all(bodiesRaw.map(async (r) => ({ state: r.state, frag: { ...r.frag, samples: await packFloats(r.samples), field: await packField(r.raw) } }))),
      terrain: { i0: tb[0]!, j0: tb[1]!, k0: tb[2]!, field: await packField(terrainRaw) },
    }))());
  }

  /**
   * Odtwarza stan ze zrzutu (`tools/replay.ts`): teren to wycinek (`getField` zwraca go), więc położenia przesuwamy o −(i0, j0, k0)·cell.
   * Ciała dostają swoje dawne id (klucze impulsów styków zawierają id), stan z początku klatki, impulsy styków i oczekujące udary.
   */
  async restoreReplay(d: ReplayDump): Promise<string[]> {
    const warn: string[] = [];
    const c = d.terrain.field.cell, ox = d.terrain.i0 * c, oy = d.terrain.j0 * c, oz = d.terrain.k0 * c;
    const byId = new Map<number, Body>();
    for (const rb of d.bodies) {
      const s0 = rb.state, fr = rb.frag;
      const field = await unpackField(fr.field);
      const frag: Fragment = { field, origin: { x: 0, y: 0, z: 0 }, comLocal: { x: fr.comLocal[0]!, y: fr.comLocal[1]!, z: fr.comLocal[2]! }, mass: fr.mass, inertia: { x: fr.inertia[0]!, y: fr.inertia[1]!, z: fr.inertia[2]! }, samples: await unpackFloats(fr.samples), materialIdx: fr.materialIdx, points: fr.points };
      const b = this.addBody(frag, new THREE.Vector3(s0.v[0], s0.v[1], s0.v[2]));
      if (!b) { warn.push(`ciało ${s0.id}: brak bryły`); continue; }
      b.id = s0.id;
      b.pos.set(s0.pos[0]! - ox, s0.pos[1]! - oy, s0.pos[2]! - oz);
      b.q.set(s0.q[0]!, s0.q[1]!, s0.q[2]!, s0.q[3]!);
      b.w.set(s0.w[0]!, s0.w[1]!, s0.w[2]!);
      b.asleep = s0.asleep; b.calm = s0.calm; b.calmPos.set(s0.calmPos[0]! - ox, s0.calmPos[1]! - oy, s0.calmPos[2]! - oz); b.calmQ.set(s0.calmQ[0]!, s0.calmQ[1]!, s0.calmQ[2]!, s0.calmQ[3]!);
      b.rest = s0.rest; b.supported = s0.supported; b.lid = s0.lid ?? false; b.sleepTick = s0.sleepTick; b.hover = s0.hover; b.pressedAt = s0.pressedAt ?? undefined;
      b.lastImpact = s0.lastImpact; b.age = s0.age; b.lastSpeed = s0.lastSpeed; b.carryScale = s0.carryScale ?? undefined; b.persistent = s0.persistent;
      b.meshPending = s0.meshPending; b.meshArriving = undefined;
      if (s0.jointData) {
        // Zawias z początku klatki; „czy przekrój jeszcze istnieje” sprawdza teren zrzutu wokół punktu obrotu (jak `held` w main.ts).
        const jd = s0.jointData, pv = new THREE.Vector3(jd.pivot[0]! - ox, jd.pivot[1]! - oy, jd.pivot[2]! - oz), tf = this.getField(), cl = tf.cell;
        const held = (): boolean => { let n = 0; for (let dk = -3; dk <= 3; dk++) for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) if (tf.sample(pv.x + di * cl, pv.y + dj * cl, pv.z + dk * cl) >= ISO) n++; return n >= 3; };
        const restW = Float32Array.from(jd.restW.map((v, i) => v - (i % 3 === 0 ? ox : i % 3 === 1 ? oy : oz)));
        b.joint = jointFromData(jd, pv, restW, held);
        b.w.set(s0.w[0]!, s0.w[1]!, s0.w[2]!);
        warn.push(`ciało ${s0.id}: zawias odtworzony z początku klatki (\`held\` sprawdza teren zrzutu)`);
      } else if (s0.joint || s0.tether) warn.push(`ciało ${s0.id}: ${s0.joint ? "zawias" : "lina"} odtworzone jako swobodne`);
      if (s0.bornInFrame) warn.push(`ciało ${s0.id}: powstało w tej klatce (stan z jej końca)`);
      if (s0.fieldChanged) warn.push(`ciało ${s0.id}: pole zmienione w trakcie klatki (zrzut ma pole po zmianie)`);
      byId.set(s0.id, b);
    }
    this.nextId = Math.max(this.nextId, ...d.bodies.map((x) => x.state.id + 1));
    for (const rb of d.bodies) {
      const b = byId.get(rb.state.id);
      if (!b) continue;
      b.restsOn = rb.state.restsOn.map((id) => byId.get(id)).filter((x): x is Body => !!x);
      const ro = rb.state.restOn;
      if (ro) {
        const pts = Float32Array.from(ro.pts.map((v, i) => v - (i % 3 === 0 ? ox : i % 3 === 1 ? oy : oz)));
        const bodies: Array<{ b: Body; x: number; y: number; z: number }> = [];
        for (const x of ro.bodies) { const o = byId.get(x.id); if (o) bodies.push({ b: o, x: x.x - ox, y: x.y - oy, z: x.z - oz }); else warn.push(`ciało ${rb.state.id}: podpora ${x.id} poza zrzutem`); }
        b.restOn = { pts, bodies };
      } else b.restOn = null;
    }
    this.warm.clear();
    // Zrzuty sprzed 2026-12-24 mają tarcie w osiach styku (3 liczby): bez normalnej nie da się go przeliczyć, startuje od zera.
    for (const w of d.warm) this.warm.set(w[0]!, w.length >= 8 ? [w[1]!, w[2]!, w[3]!, w[4]!, w[5]!, w[6]!, w[7]!] : w.length >= 5 ? [w[1]!, w[2]!, w[3]!, w[4]!, 0, 0, 0] : [w[1]!, 0, 0, 0, 0, 0, 0]);
    this.pairLower.clear();
    for (const [k, v] of d.pairLower ?? []) this.pairLower.set(k!, v!);
    this.impacts = d.impacts.map((e) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < e.points.length; i += 3) pts.push(new THREE.Vector3(e.points[i]! - ox, e.points[i + 1]! - oy, e.points[i + 2]! - oz));
      return { id: e.id, otherId: e.otherId, closing: e.closing, due: e.due, points: pts, normal: new THREE.Vector3(e.normal[0], e.normal[1], e.normal[2]) };
    });
    if (d.impactJobs > 0) warn.push(`${d.impactJobs} rozpoczętych zadań udaru nie jest odtwarzanych`);
    this.clock = d.frame.clockStart;
    this.acc = d.frame.accStart;
    this.stepLimit = d.frame.steps;
    if (typeof d.frame.stepHz === "number") this.stepHz = d.frame.stepHz; // zrzuty sprzed regulacji: 240 Hz
    this.substeps = typeof d.frame.substeps === "number" ? d.frame.substeps : 1; // zrzuty sprzed podkroków: 1
    this.forceCheapFar = d.frame.cheapFar;
    this.viewer = d.frame.viewer ? { x: d.frame.viewer[0]! - ox, y: d.frame.viewer[1]! - oy, z: d.frame.viewer[2]! - oz } : null;
    return warn;
  }
  private beginEnergyFrame(): void {
    this.simStart = this.clock;
    for (const b of this.bodies) {
      b.eStart = b.asleep ? undefined : this.energyOf(b);
      b.injJ = 0; b.corrJ = 0; b.vy0 = b.v.y; b.touched = false; b.steps = 0; b.deepMaxT = 0; b.deepMaxB = 0;
    }
  }

  /**
   * Bilans energii klatki (diagnostyka, nic nie zmienia): zmiana energii mechanicznej ciał minus energia dostarczona z zewnątrz (fala, pocisk,
   * kopnięcie) i z korekty wnikania. Kontakty, tarcie i opór toczenia mogą energię tylko zabierać albo przekazywać między ciałami, więc
   * (1) nadwyżka całej sceny to energia „z niczego” (solver), (2) ciało nie może zyskać więcej, niż dostało z zewnątrz plus to, co w tej klatce
   * straciły inne ciała. (2) zależy od masy: ciężka ściana, która nagle leci i się kręci, ma energię o rzędy większą niż cokolwiek ją uderzyło.
   * Do tego: spadek swobodny (przyspieszenie ≠ g bez żadnego kontaktu), tempo symulacji wobec czasu gry, przenikanie (próbki w pełni wewnątrz
   * terenu lub innego ciała dłużej niż PENETRATION_LOG_S).
   */
  private checkEnergy(dt: number): void {
    const dtSim = this.clock - this.simStart;
    if (dtSim <= 0) {
      let air = 0;
      for (const b of this.bodies) if (!b.asleep && !b.joint && !b.tether && !b.meshPending && b.nc === 0) air++;
      this.trackTempo(dt, 0, air);
      return;
    }
    const decay = Math.exp(-dtSim / ENERGY_PUMP_TAU_S);
    const rows: Array<{ b: Body; d: number; e: number; ke: number }> = [];
    let total = 0, keSum = 0, lost = 0;
    for (const b of this.bodies) {
      if (b.eStart === undefined || b.joint || b.asleep || b.meshPending) continue; // nowe ciała tej klatki, zawiasy (sprężyna) i uśpione pomijamy
      const e = this.energyOf(b), ke = this.kineticOf(b);
      const d = e - b.eStart - (b.injJ ?? 0) - (b.corrJ ?? 0);
      rows.push({ b, d, e, ke });
      total += d; keSum += ke;
      if (d < 0) lost -= d;
    }
    const top = () => rows.slice().sort((x, y) => y.d - x.d).slice(0, 3).map((r) => ({ id: r.b.id, mass: +r.b.frag.mass.toFixed(1), gainJ: +r.d.toFixed(1), keJ: +r.ke.toFixed(1), v: +r.b.v.length().toFixed(2), w: +r.b.w.length().toFixed(2), kind: r.b.tether ? "lina" : r.b.persistent ? "trwałe" : "swobodne", contacts: r.b.nc }));
    if (extreme("ciała: energia z niczego w klatce [J]", total, -1e15, 2 + 0.02 * keSum, () => ({ bodies: rows.length, keSumJ: +keSum.toFixed(1), simS: +dtSim.toFixed(4), top: top() }))) {
      const worst = rows.reduce<(typeof rows)[number] | null>((m, r) => (!m || r.d > m.d ? r : m), null);
      if (worst) this.wantReplay("ciała: energia z niczego w klatce [J]", total, worst.b.id);
    }
    for (const r of rows) {
      const b = r.b, m = b.frag.mass;
      // Zysk ponad to, co mogły oddać inne ciała (ich łączna strata w tej klatce, bez własnej straty ciała).
      const u = r.d - (lost - Math.max(0, -r.d));
      b.pumpJ = (b.pumpJ ?? 0) * decay + Math.max(0, u);
      this.bodyExtreme(b, "ciało: energia z niczego (bilans ciała, ok. 1 s) [J]", b.pumpJ, -1e15, 1 + 0.05 * r.ke + m * GRAVITY * PUMP_SLACK_M, () => ({ id: b.id, mass: +m.toFixed(1), keJ: +r.ke.toFixed(1), v: [b.v.x, b.v.y, b.v.z].map((x) => +x.toFixed(2)), w: [b.w.x, b.w.y, b.w.z].map((x) => +x.toFixed(2)), radius: +b.radius.toFixed(2), contacts: b.nc, deepT: b.deepMaxT, deepB: b.deepMaxB, injectedJ: +(b.injJ ?? 0).toFixed(1), correctionJ: +(b.corrJ ?? 0).toFixed(1), othersLostJ: +(lost - Math.max(0, -r.d)).toFixed(1), age: +b.age.toFixed(1) }));
    }
    let falling = 0;
    for (const b of this.bodies) {
      if (b.asleep || b.joint || b.tether || b.meshPending || b.vy0 === undefined) continue; // czekające na siatkę stoją celowo (D5)
      // Spadek swobodny: bez żadnego kontaktu w całej klatce (własnymi próbkami ani cudzymi), bez pędu z zewnątrz i nie tuż po powstaniu.
      const pressed = b.pressedAt !== undefined && b.pressedAt >= this.simStart;
      const tb = (b.steps ?? 0) * this.fixedStep; // czas, przez który ciało było liczone (budzi się lub zasypia w środku klatki)
      const airborne = !b.touched && !pressed && b.nc === 0;
      if (airborne) falling++;
      if (airborne && b.injJ === 0 && b.age > 0.05 && tb >= 2 * this.fixedStep && b.v.lengthSq() < MAX_SPEED * MAX_SPEED * 0.8) {
        const ratio = -(b.v.y - b.vy0) / (GRAVITY * tb);
        this.bodyExtreme(b, "ciało swobodne: przyspieszenie spadku / g", ratio, 0.9, 1.1, () => ({ id: b.id, mass: +b.frag.mass.toFixed(1), vy0: +b.vy0!.toFixed(3), vy: +b.v.y.toFixed(3), simS: +tb.toFixed(4), y: +b.pos.y.toFixed(2), kind: b.persistent ? "trwałe" : "swobodne" }));
      }
      // Przenikanie: próbki w pełni wewnątrz terenu albo innego ciała utrzymują się (solver nie wypycha). Krótkie zanurzenie przy uderzeniu to norma.
      b.penTS = (b.deepMaxT ?? 0) >= PENETRATION_SAMPLES ? (b.penTS ?? 0) + dtSim : 0;
      b.penBS = (b.deepMaxB ?? 0) >= PENETRATION_SAMPLES ? (b.penBS ?? 0) + dtSim : 0;
      const pinfo = () => ({ id: b.id, mass: +b.frag.mass.toFixed(1), deepSamples: b.deepMaxT, deepInBody: b.deepMaxB, otherId: b.deepOther, otherMass: +(this.bodies.find((o) => o.id === b.deepOther)?.frag.mass ?? 0).toFixed(1), samples: b.samples.length, pos: [b.pos.x, b.pos.y, b.pos.z].map((x) => +x.toFixed(2)), v: +b.v.length().toFixed(2) });
      this.bodyExtreme(b, "ciało: przenikanie w teren [s]", b.penTS, 0, PENETRATION_LOG_S, pinfo);
      this.bodyExtreme(b, "ciało: przenikanie przez inne ciało [s]", b.penBS, 0, PENETRATION_LOG_S, pinfo);
    }
    this.trackTempo(dt, dtSim, falling);
    this.checkBigOverlap(dtSim);
  }

  /**
   * Przenikanie dużej bryły (≥ BIG_OVERLAP_KG, np. dach, ściana; także na zawiasie i na łańcuchu) przez sąsiada, widziane od strony sąsiada:
   * ile jego próbek leży głęboko w materiale dużej bryły (gęstość ≥ 0,9). Zwykły wykrywacz liczy tylko próbki ciała w ruchu, pomija zawiasy,
   * a duża bryła styka się z innymi ciałami rzadkimi próbkami (co ok. 30 cm), więc cienka ściana albo uśpiona cegła mogły przez nią przechodzić
   * bez zapisu (zgłoszenie 2026-12-24: „dach znowu przenika przez inne obiekty”). Co BIG_OVERLAP_EVERY klatek; czas utrzymania jak przy przenikaniu.
   */
  private checkBigOverlap(dtSim: number): void {
    if (++this.overlapTick % BIG_OVERLAP_EVERY !== 0) return;
    const dtw = dtSim * BIG_OVERLAP_EVERY;
    for (const B of this.bodies) {
      if (B.frag.mass < BIG_OVERLAP_KG || B.meshPending) continue;
      if (B.asleep && !B.joint) { B.overlapS = 0; continue; }
      const cl = B.frag.comLocal, field = B.frag.field, mb = rotMat(B.q, this.rotB);
      let worst = 0, worstO: Body | null = null;
      for (const o of this.bodies) {
        if (o === B || o.meshPending) continue;
        const dx0 = o.pos.x - B.pos.x, dy0 = o.pos.y - B.pos.y, dz0 = o.pos.z - B.pos.z, rr = B.radius + o.radius;
        if (dx0 * dx0 + dy0 * dy0 + dz0 * dz0 > rr * rr) continue;
        const mo = rotMat(o.q, this.rotA);
        const nS = Math.min(o.samples.length, COARSE_SAMPLES);
        let deep = 0;
        for (let i = 0; i < nS; i++) {
          const sm = o.samples[i]!;
          const wx = mo[0]! * sm.x + mo[1]! * sm.y + mo[2]! * sm.z + dx0, wy = mo[3]! * sm.x + mo[4]! * sm.y + mo[5]! * sm.z + dy0, wz = mo[6]! * sm.x + mo[7]! * sm.y + mo[8]! * sm.z + dz0;
          const fx = mb[0]! * wx + mb[3]! * wy + mb[6]! * wz + cl.x, fy = mb[1]! * wx + mb[4]! * wy + mb[7]! * wz + cl.y, fz = mb[2]! * wx + mb[5]! * wy + mb[8]! * wz + cl.z;
          if (field.sample(fx, fy, fz) >= 0.9) deep++;
        }
        if (deep > worst) { worst = deep; worstO = o; }
      }
      B.overlapS = worst >= PENETRATION_SAMPLES ? (B.overlapS ?? 0) + dtw : 0;
      if (worstO) {
        const o = worstO, kind = (x: Body) => (x.joint ? "zawias" : x.tether ? "łańcuch" : x.persistent ? "trwałe" : "swobodne");
        this.bodyExtreme(B, "ciało: duża bryła przenika przez sąsiada [s]", B.overlapS, 0, PENETRATION_LOG_S, () => ({
          id: B.id, mass: +B.frag.mass.toFixed(1), kind: kind(B), asleep: B.asleep, v: +B.v.length().toFixed(2), w: +B.w.length().toFixed(2), pos: [B.pos.x, B.pos.y, B.pos.z].map((x) => +x.toFixed(2)), radius: +B.radius.toFixed(2), samples: B.samples.length,
          otherId: o.id, otherMass: +o.frag.mass.toFixed(1), otherKind: kind(o), otherAsleep: o.asleep, otherV: +o.v.length().toFixed(2), otherDeepSamples: worst, otherSamples: Math.min(o.samples.length, COARSE_SAMPLES),
          otherPos: [o.pos.x, o.pos.y, o.pos.z].map((x) => +x.toFixed(2)), tempo: +(1 - this.slowdown).toFixed(2),
        }));
      }
    }
  }

  /**
   * Zwolnione tempo: przy spadających ciałach czas symulacji powinien nadążać za czasem gry (budżet kroków i limit kroków na klatkę ucinają czas,
   * ciała „pływają”). Średnia z ok. 0,5 s gry: pojedyncza klatka z jednym krokiem zamiast dwóch to zwykły takt, nie spowolnienie.
   */
  private trackTempo(dt: number, dtSim: number, falling: number): void {
    if (dt > 0 && dt < 0.1) {
      const k = Math.min(1, dt / TEMPO_WINDOW_S);
      this.tempo = falling > 0 ? this.tempo * (1 - k) + k * (dtSim / dt) : 1;
      if (falling > 0) extreme("ciała: tempo symulacji przy spadku (czas symulacji / czas gry, ok. 0,5 s)", this.tempo, 0.7, 1.3, () => ({ falling, simS: +dtSim.toFixed(4), frameS: +dt.toFixed(4), slowdown: +this.slowdown.toFixed(2), bodies: this.bodies.length }));
    }
  }

  /**
   * Wartości spoza fizycznego zakresu trafiają do logu (core/extremes.ts): NaN w pozycji (ciało jest usuwane, żeby nie psuło reszty),
   * zbyt duża prędkość liniowa lub kątowa, nagły skok prędkości w jednej klatce. Progi z fizyki: po wybuchu 1,5 MJ ciała mają
   * kilka m/s, spadek z 20 m to ok. 20 m/s.
   */
  private checkExtremes(): void {
    for (const b of [...this.bodies]) {
      const info = () => ({ id: b.id, mass: +b.frag.mass.toFixed(1), pos: [b.pos.x, b.pos.y, b.pos.z].map((x) => +x.toFixed(2)), v: [b.v.x, b.v.y, b.v.z].map((x) => +x.toFixed(2)), w: [b.w.x, b.w.y, b.w.z].map((x) => +x.toFixed(2)), radius: +b.radius.toFixed(2), kind: b.joint ? "zawias" : b.tether ? "lina" : b.persistent ? "trwałe" : "swobodne", asleep: b.asleep, supported: b.supported, contacts: b.nc, age: +b.age.toFixed(1), hoverS: +b.hover.toFixed(1), rest: +b.rest.toFixed(2), meshPending: !!b.meshPending, stepsThisFrame: b.steps ?? 0, lastWrite: b.lastWrite ?? "", lastWriteAgoS: b.lastWriteAt !== undefined ? +(this.clock - b.lastWriteAt).toFixed(3) : null, invI: [b.invI.x, b.invI.y, b.invI.z].map((x) => +x.toPrecision(3)) });
      if (extreme("ciało: pozycja skończona i w świecie [m]", b.pos.x + b.pos.y + b.pos.z, -1e4, 1e4, info)) { this.remove(b); continue; }
      const speed = b.v.length();
      // Ciało bez ruchu i bez żadnego kontaktu wisi w powietrzu: swobodne spada, więc to nie może trwać; na zawiasie/linie to
      // bywa poprawne (wtedy w szczegółach jest `kind` i czy zawias jeszcze trzyma).
      // Bez kontaktu: ani własnych próbek w czymkolwiek, ani cudzych próbek dociskających to ciało w ostatnich 0,1 s (duże ciało o rzadkich próbkach
      // leżące na cegle jest trzymane stykami należącymi do cegły; dawniej zgłaszane jako „wiszące w powietrzu”, logs/ 2026-12-22).
      const pressed = b.pressedAt !== undefined && this.clock - b.pressedAt < 0.1;
      if (!b.joint && !b.tether && !b.persistent && b.nc === 0 && !pressed && speed < 0.05 && b.w.length() < 0.1) b.hover += 1 / 60;
      else b.hover = 0;
      extreme("ciało swobodne: czas bez ruchu i kontaktu w powietrzu [s]", b.hover, 0, 1.5, info);
      if (b.asleep) continue;
      // Krok kończy się bezpiecznikiem MAX_SPEED / MAX_OMEGA (`finish`): wartość ponad nim po klatce znaczy, że prędkość zmieniła ścieżka spoza kroku
      // (w szczegółach `lastWrite`) albo ciało nie było liczone (`stepsThisFrame`). Rozbiegnięcie do 10¹² m/s (logs/ 2026-12-23 13:33, 17:21, 17:23).
      this.bodyExtreme(b, "ciało: prędkość ponad bezpiecznikiem kroku (zmiana spoza solvera; × bezpiecznik)", Math.max(speed / MAX_SPEED, b.w.length() / MAX_OMEGA), 0, 1.0001, info);
      if (this.bodyExtreme(b, "ciało: prędkość liniowa [m/s]", speed, 0, MAX_BODY_SPEED, info)) b.v.clampLength(0, MAX_BODY_SPEED); // ucinamy, żeby jeden błąd nie wyrzucił ciała poza świat
      // Obrót ograniczamy prędkością punktu na obrysie, tą samą granicą co ruch postępowy: mała cegła kręci się szybciej niż duży blok. Zgrubnie ω·R
      // (R = promień obejmujący); gdy to przekracza granicę, liczymy prawdziwą największą |ω × r| po próbkach ciała: pręt 3 m kręcący się wokół
      // własnej osi (L6: 90 rad/s po uderzeniu w krawędź płotu, punkty 3 m/s) nie jest błędem, choć ω·R = 134 m/s (e2e L6, 2026-12-23).
      const wl = b.w.length();
      let reach = Math.max(b.radius, 0.03);
      if (wl * reach > MAX_BODY_SPEED && b.samples.length > 0) {
        const wLoc = b.w.clone().applyQuaternion(b.q.clone().invert()); // próbki są w układzie ciała
        let vmax2 = 0;
        for (const r of b.samples) vmax2 = Math.max(vmax2, new THREE.Vector3().crossVectors(wLoc, r).lengthSq());
        reach = Math.max(Math.sqrt(vmax2) / Math.max(wl, 1e-9), 0.03);
      }
      this.bodyExtreme(b, "ciało: prędkość kątowa [rad/s]", wl, 0, MAX_BODY_SPEED / reach, info);
      this.bodyExtreme(b, "ciało: zmiana prędkości w jednej klatce [m/s]", Math.abs(speed - b.lastSpeed), 0, MAX_BODY_SPEED, info);
      b.lastSpeed = Number.isFinite(speed) ? speed : 0;
    }
  }

  private releaseTether(b: Body): void {
    if (!b.tether) return;
    b.tether = null;
    b.age = 0;
  }

  /** Pętla łańcuchów: piny (zaczep, tarcza), krok symulacji, zwolnienie liny przy zerwaniu/utracie zaczepu. */
  private stepChains(dt: number): void {
    const field = this.getField();
    for (const c of this.chains) {
      const body = c.bodyId === null ? undefined : this.bodies.find((x) => x.id === c.bodyId);
      c.sim.setStart(c.held() ? c.anchor : null);
      if (body) {
        const p = this.tmpP.copy(c.attach).applyQuaternion(body.q).add(body.pos);
        c.sim.setEnd(p);
      } else {
        c.bodyId = null;
        c.sim.setEnd(null);
      }
      // Lina niesie ciało tylko wtedy, gdy łańcuch jest cały i zaczep trzyma; inaczej ciało spada.
      if (body?.tether && (!c.sim.intact || !c.sim.startHeld)) this.releaseTether(body);
      c.sim.step(dt, field);
    }
  }

  private drawChains(): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const roll = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const c of this.chains) {
      if (c.drawn === c.sim.version) continue;
      c.drawn = c.sim.version;
      const p = c.sim.pos;
      for (let i = 0; i < c.sim.n - 1; i++) {
        if (c.sim.broken[i]) {
          c.mesh.setMatrixAt(i, hide);
          continue;
        }
        pos.set((p[i * 3]! + p[i * 3 + 3]!) / 2, (p[i * 3 + 1]! + p[i * 3 + 4]!) / 2, (p[i * 3 + 2]! + p[i * 3 + 5]!) / 2);
        dir.set(p[i * 3 + 3]! - p[i * 3]!, p[i * 3 + 4]! - p[i * 3 + 1]!, p[i * 3 + 5]! - p[i * 3 + 2]!);
        if (dir.lengthSq() < 1e-12) dir.set(0, -1, 0);
        q.setFromUnitVectors(Y_AXIS, dir.normalize());
        roll.setFromAxisAngle(Y_AXIS, (i & 1) * Math.PI * 0.5); // naprzemienne ogniwa obrócone o 90°
        q.multiply(roll);
        m.compose(pos, q, scl.set(1, 1.5, 1));
        c.mesh.setMatrixAt(i, m);
      }
      c.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Najbliższe trafienie w ogniwo któregokolwiek łańcucha (`chainSeg` = id łańcucha × 10000 + odcinek). */
  chainRaycast(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, maxDist: number): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    for (const c of this.chains) {
      const h = c.sim.raycast(o, d, maxDist);
      if (!h || (best && h.distance >= best.distance)) continue;
      const { seg, ...hit } = h;
      best = { ...hit, chainSeg: c.id * 10000 + seg };
    }
    return best;
  }

  /**
   * Skutek trafienia w ogniwo: przebicie drutu zrywa ogniwo (łańcuch się rozpada), zatrzymanie lub rykoszet tylko
   * szarpią łańcuch. Zwraca true, gdy ogniwo zerwano.
   */
  hitChain(e: Extract<TraceEvent, { kind: "impact" }>, bulletMassKg: number): boolean {
    const code = e.hit.chainSeg;
    if (code === undefined) return false;
    const c = this.chains.find((x) => x.id === Math.floor(code / 10000));
    const seg = code % 10000;
    if (!c || c.sim.broken[seg]) return false;
    const broke = e.result.outcome === "penetrate";
    // Pęd przekazany ogniwu (ograniczony: lekki łańcuch nie wystrzeli z prędkością pocisku).
    const speed = Math.min(3, Math.sqrt((2 * e.result.energyDeposited) / Math.max(bulletMassKg, 1e-4)) * 0.02);
    const kick: [number, number, number] = [e.dir.x * speed, e.dir.y * speed, e.dir.z * speed];
    const ip = broke ? null : projectileImpulse(bulletMassKg, e.result.energyDeposited, e.dir, e.result.velAfter);
    const imp: [number, number, number] | null = ip ? [ip.x, ip.y, ip.z] : null;
    if (this.link) {
      // Lalka: ogniwo zrywamy od razu (rysowanie, następny raycast), ruch łańcucha i pęd ciała liczy worker.
      if (broke) c.sim.breakSegment(seg);
      this.link.send({ t: "chainHit", chainId: c.id, seg, broke, kick, imp });
      return broke;
    }
    this.applyChainHit(c.id, seg, broke, kick, imp);
    return broke;
  }

  /** Skutek trafienia w ogniwo (wspólny dla trybu zwykłego i workera): zerwanie, szarpnięcie, pęd pocisku na zawieszone ciało. */
  applyChainHit(chainId: number, seg: number, broke: boolean, kick: [number, number, number], impulse: [number, number, number] | null): void {
    const c = this.chains.find((x) => x.id === chainId);
    if (!c) return;
    if (broke) c.sim.breakSegment(seg);
    c.sim.kick(seg, kick[0], kick[1], kick[2], 1 / 240);
    // Pęd pocisku przechodzi przez łańcuch na zawieszone ciało (cząstki łańcucha nie niosą ciężaru, więc przekazujemy go
    // wprost): pocisk zatrzymany lub odbity wprawia cel w ruch. Przy zerwanym ogniwie ciało i tak spada.
    const body = c.bodyId !== null ? this.bodies.find((x) => x.id === c.bodyId) : undefined;
    if (body?.tether && !broke && impulse) {
      const imp = new THREE.Vector3(impulse[0], impulse[1], impulse[2]);
      const at = this.tmpP.copy(body.tether.attach).applyQuaternion(body.q).add(body.pos);
      const k0 = this.kineticOf(body);
      body.v.addScaledVector(imp, body.invMass);
      body.w.add(this.invInertia(body, new THREE.Vector3().subVectors(at, body.pos).cross(imp), new THREE.Vector3()));
      body.injJ = (body.injJ ?? 0) + this.kineticOf(body) - k0;
      this.mark(body, "pocisk przez łańcuch");
    }
  }

  clear(): void {
    this.link?.send({ t: "clear" });
    for (const b of [...this.bodies]) this.remove(b);
    for (const c of this.chains) {
      this.scene.remove(c.mesh);
      c.mesh.geometry.dispose();
      (c.mesh.material as THREE.Material).dispose();
    }
    this.chains = [];
  }

  /** Pozycje i obroty (testy, diagnostyka). */
  poses(): Array<{ pos: THREE.Vector3; q: THREE.Quaternion }> {
    return this.bodies.map((b) => ({ pos: b.pos.clone(), q: b.q.clone() }));
  }

  /** Diagnostyka dla trybu debugowania: rodzaj ciała, obwiednia w świecie (z próbek), zawias i jego naprężenie. */
  debugInfo(): Array<{ id: number; mass: number; kind: "hinged" | "tethered" | "persistent" | "free"; asleep: boolean; min: THREE.Vector3; max: THREE.Vector3; pivot: THREE.Vector3 | null; ratio: number; bend: number; com: THREE.Vector3; force: THREE.Vector3 | null }> {
    return this.bodies.map((b) => {
      const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      // `world` to próbki obrócone do świata, ale względem środka masy: obwiednia w świecie wymaga dodania pozycji.
      for (const w of b.world) {
        min.min(w);
        max.max(w);
      }
      min.add(b.pos);
      max.add(b.pos);
      if (!Number.isFinite(min.x)) {
        min.copy(b.pos).addScalar(-0.05);
        max.copy(b.pos).addScalar(0.05);
      }
      return {
        id: b.id,
        mass: b.frag.mass,
        kind: b.joint ? "hinged" : b.tether ? "tethered" : b.puppetKind ?? (b.persistent ? "persistent" : "free"),
        asleep: b.asleep,
        min,
        max,
        pivot: b.joint ? b.joint.pivot.clone() : null,
        ratio: b.joint?.ratio ?? 0,
        bend: b.joint ? b.joint.q0.angleTo(b.joint.q00) : 0,
        com: b.pos.clone(),
        force: b.joint ? b.joint.force.clone() : null,
      };
    });
  }

  /** Pozy kawałków dla promieni pocisków (CompositeWorld). */
  bodyPoses(): BodyPose[] {
    return this.bodies.map((b) => this.poseOf(b));
  }

  /** Bryły jako przeszkody dla postaci (`world/bodysolids.ts`): poza, ruch, masa efektywna. Łańcuchy i tarcze na linach też; czekające na siatkę nie. */
  solids(): SolidBody[] {
    const p = new THREE.Vector3(), d = new THREE.Vector3();
    return this.bodies.filter((b) => !b.meshPending).map((b) => ({
      pose: this.poseOf(b), field: b.frag.field, massKg: b.frag.mass, v: b.v, w: b.w, asleep: b.asleep, box: this.solidBox(b),
      invMassAt: (q, n) => this.invEff(b, p.set(q.x - b.pos.x, q.y - b.pos.y, q.z - b.pos.z), d.set(n.x, n.y, n.z)),
    }));
  }

  private poseOf(b: Body): BodyPose {
    // Poza promieniami pocisków wołane setki razy na klatkę (osłanianie fali przez ciała: każdy promień pyta o wszystkie ciała), więc poza
    // ciała jest pamiętana, dopóki się nie zmieni (nowa macierz obrotu na każde pytanie kosztowała więcej niż sam test).
    const pc = b.poseCache;
    if (pc && pc.frag === b.frag && pc.pose.com.x === b.pos.x && pc.pose.com.y === b.pos.y && pc.pose.com.z === b.pos.z && pc.qx === b.q.x && pc.qy === b.q.y && pc.qz === b.q.z && pc.qw === b.q.w && pc.r === b.radius && pc.pose.world === b.ray) return pc.pose;
    const pose = this.freshPose(b);
    b.poseCache = { pose, frag: b.frag, r: b.radius, qx: b.q.x, qy: b.q.y, qz: b.q.z, qw: b.q.w };
    return pose;
  }

  private freshPose(b: Body): BodyPose {
    return {
      id: b.id,
      world: b.ray,
      com: { x: b.pos.x, y: b.pos.y, z: b.pos.z },
      e: new THREE.Matrix4().makeRotationFromQuaternion(b.q).elements,
      comLocal: b.frag.comLocal,
      radius: b.radius + 2 * b.frag.field.cell, // promień z próbek powierzchni: zapas na węzły między próbkami
    };
  }

  /**
   * Zdarzenie trafienia w kawałek przeliczone do układu jego pola (żeby `applyImpact` wycięło zniszczenia
   * w kawałku). Zwraca null, gdy kawałek już nie istnieje (rozsypał się albo został usunięty, zanim pocisk dotarł).
   */
  localEvent(e: Extract<TraceEvent, { kind: "impact" }>): { id: number; field: Fragment["field"]; event: Extract<TraceEvent, { kind: "impact" }> } | null {
    const b = this.bodies.find((x) => x.id === e.hit.body);
    if (!b) return null;
    const pose = this.poseOf(b);
    // Dane z chwili strzału (kawałek mógł się od tego czasu przesunąć i obrócić); gdy ich brak, przeliczamy bieżącą pozą.
    const local = e.hit.local;
    const point = local ? local.point : pointToLocal(pose, e.hit.point);
    const normal = local ? local.normal : dirToLocal(pose, e.hit.normal);
    const dir = local ? local.dir : dirToLocal(pose, e.dir);
    return {
      id: b.id,
      field: b.frag.field,
      event: {
        ...e,
        hit: { ...e.hit, point, normal },
        // Prędkość po zdarzeniu: ten sam moduł, kierunek zapisany lokalnie (zniszczenia jej nie czytają, ale ma być spójna).
        result: { ...e.result, velAfter: scaleDir(dir, Math.hypot(e.result.velAfter.x, e.result.velAfter.y, e.result.velAfter.z)) },
        dir,
      },
    };
  }

  private stepMeshJobs(): void {
    if (this.meshJobs.length === 0) return;
    const t0 = performance.now();
    // Bez budżetu kroków (testy, narzędzia) siatki powstają w całości w tej samej klatce: przebieg nie zależy od szybkości procesora
    // (z plastrem 4 ms ciało czekające na siatkę ruszało w różnej klatce zależnie od obciążenia maszyny, a sterta gruzu szła inaczej).
    const sliced = this.stepBudgetMs < Infinity;
    while (this.meshJobs.length > 0 && (!sliced || performance.now() - t0 < MESH_SLICE_MS)) {
      const job = this.meshJobs[0]!;
      if (!this.bodies.some((b) => b.group === job.group)) { this.meshJobs.shift(); continue; } // ciało zniknęło, zanim dostało siatkę
      if (job.gen.next().done) {
        this.meshJobs.shift();
        job.done?.();
        const b = this.bodies.find((x) => x.group === job.group);
        if (b?.meshPending || b?.meshArriving) this.meshed(b);
      }
    }
  }

  /** Po zniszczeniu kawałka: nowa siatka i nowe punkty kolizji (usunięty materiał nie może już zderzać się ze światem); `samples`: gotowe punkty z workera. */
  remesh(id: number, samples?: Fragment["samples"]): void {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) return;
    b.fieldAt = this.clock;
    b.areas = null; // pole się zmieniło: rzuty do ponownego policzenia
    this.meshJobs = this.meshJobs.filter((j) => j.group !== b.group); // niedokończona siatka jest nieaktualna
    b.meshGen = (b.meshGen ?? 0) + 1; // siatka z workera w drodze jest nieaktualna
    const dropOld = (): void => {
      for (const child of [...b.group.children]) {
        if (child.userData.embedded) continue; // wbity pocisk zostaje na ciele
        b.group.remove(child);
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
    };
    if (this.headless) {
      // Worker fizyki: bez siatki.
    } else if (this.meshRemote) {
      // Workery: stara siatka zostaje do przyjścia nowej (podmiana naraz, bez migotania).
      const gen = b.meshGen, frag = b.frag, f = frag.field;
      const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK);
      const jobs: Array<Promise<MeshData | null>> = [];
      for (let cz = 0; cz < ncz; cz++) for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < ncx; cx++) jobs.push(this.meshRemote(f, cx, cy, cz).catch(() => meshChunk(f, cx, cy, cz)));
      void Promise.all(jobs).then((datas) => {
        if (b.meshGen !== gen || !this.bodies.includes(b)) return;
        dropOld();
        for (const data of datas) {
          if (!data) continue;
          const meshes = addChunkMeshes(b.group, data, this.material, this.glassMaterial, (g) => g.translate(-frag.comLocal.x, -frag.comLocal.y, -frag.comLocal.z));
          for (const m of meshes) m.castShadow = false;
        }
        if (b.meshPending || b.meshArriving) this.meshed(b);
      });
    } else if (b.frag.field.nx * b.frag.field.ny * b.frag.field.nz > DEFER_MESH_CELLS) {
      // Duży kawałek: nowa siatka powstaje obok starej w plastrach, a podmiana następuje dopiero po jej zbudowaniu (bez migotania ciała).
      const fresh = new THREE.Group();
      this.meshJobs.push({
        group: b.group,
        gen: this.buildMeshGen(b.frag, fresh),
        t: performance.now(),
        done: () => {
          dropOld();
          for (const child of [...fresh.children]) b.group.add(child);
        },
      });
    } else {
      dropOld();
      const fresh = this.buildMesh(b.frag);
      if (!fresh) return this.remove(b); // kawałek został całkiem zniszczony
      for (const child of [...fresh.children]) b.group.add(child);
      if (b.meshPending || b.meshArriving) this.meshed(b);
    }
    b.frag.samples = samples ?? surfaceSamples(b.frag.field, b.frag.comLocal);
    b.samples = [];
    for (let i = 0; i < b.frag.samples.length; i += 3) b.samples.push(new THREE.Vector3(b.frag.samples[i], b.frag.samples[i + 1], b.frag.samples[i + 2]));
    b.ray = new FieldWorld(b.frag.field);
    b.rest = 0;
    if (b.samples.length === 0) this.remove(b);
    else {
      b.world = b.samples.map(() => new THREE.Vector3());
      b.radius = b.samples.reduce((m, v) => Math.max(m, v.length()), 0);
    }
    if (b.joint) this.markContacts(b);
    b.asleep = false;
    b.calm = 0;
    if (this.hostHooks && this.bodies.includes(b)) this.hostHooks.reshaped(b);
  }

  /**
   * Po zniszczeniu ciała: części odcięte od głównej (spójność w jego własnym polu) stają się osobnymi ciałami, które
   * lecą dalej z prędkością odpowiedniego punktu bryły (v + ω × r); drobiny poniżej progu znikają jako pył. Główna jest ta, na której
   * ciało się trzyma (łańcuch, zawias), a bez tego największa. Masa, środek masy i bezwładność głównej są liczone od nowa.
   * Zwraca true, gdy ciało zostało przebudowane (także bez oddzielenia części: ubytek materiału zmienia masę, środek masy i bezwładność); false = puste pole.
   */
  split(id: number, materials: Map<string, Material>): boolean {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) return false;
    if (this.link) {
      // Lalka: pole ciała zmienione tutaj (trafienie) idzie do workera; on dzieli ciało i odsyła części (`reshaped`, `added`).
      const snap = snapshotField(b.frag.field);
      this.link.send({ t: "hit", id, field: snap }, snapshotBuffers(snap));
      return true;
    }
    const oldCom = { ...b.frag.comLocal };
    const parts = this.looseParts(b, materials, oldCom);
    if (parts === null) return false; // nic nie zostało: `remesh` usuwa ciało
    // Gdy nic się nie oddzieliło, materiał i tak ubył: masa, środek masy i bezwładność od nowa (dawniej zostawały sprzed trafienia, więc resztka
    // ściany po wybuchu ważyła tyle co cała i obracała się wokół punktu poza swoim materiałem).
    this.finishSplit(b, oldCom, parts, materials);
    return true;
  }

  /**
   * Spójne części pola (6-sąsiedztwo, gęstość ≥ ISO), w kolejności skanowania. Sztywne ciało to jedna spójna bryła: części rozłączne
   * spadają osobno, a okruchy poniżej MIN_FRAGMENT_POINTS są pyłem.
   */
  private components(f: DensityField): number[][] {
    return componentSizes(f).map((c) => this.floodFrom(f, c.first));
  }

  /** Węzły spójnej części zawierającej `first` (kolejność zalewania: od niej zależy kolejność sumowania masy części). */
  private floodFrom(f: DensityField, first: number): number[] {
    const { nx, ny, nz } = f;
    const nxy = nx * ny;
    const seen = new Uint8Array(nx * ny * nz);
    const dens = f.dens, members: number[] = [], stack = [first];
    seen[first] = 1;
    while (stack.length > 0) {
      const n = stack.pop()!;
      members.push(n);
      const k = (n / nxy) | 0, rem = n - k * nxy, j = (rem / nx) | 0, i = rem - j * nx;
      const inner = i > 0 && j > 0 && k > 0 && i < nx - 1 && j < ny - 1 && k < nz - 1;
      for (let d = 0; d < 6; d++) {
        const di = SPLIT_DI[d]!, dj = SPLIT_DJ[d]!, dk = SPLIT_DK[d]!;
        if (!inner && (i + di < 0 || j + dj < 0 || k + dk < 0 || i + di >= nx || j + dj >= ny || k + dk >= nz)) continue;
        const m = n + di + nx * dj + nxy * dk;
        if (seen[m] || dens[m]! < ISO_D) continue;
        seen[m] = 1;
        stack.push(m);
      }
    }
    return members;
  }

  /**
   * Oddziela od ciała części rozłączne z główną (wycina je z jego pola): zwraca je jako przyszłe ciała (`finishSplit`), okruchy stają się pyłem.
   * Główna jest ta, na której ciało się trzyma (łańcuch, zawias), a bez tego największa. null = pole puste.
   */
  private looseParts(b: Body, materials: Map<string, Material>, oldCom: { x: number; y: number; z: number }): Array<{ frag: Fragment; rel: THREE.Vector3 }> | null {
    const f = b.frag.field;
    const nx = f.nx, nxy = f.nx * f.ny;
    const sizes = componentSizes(f);
    if (sizes.length === 0) return null;
    const children: Array<{ frag: Fragment; rel: THREE.Vector3 }> = [];
    if (sizes.length === 1) return children;
    const comps = sizes.map((c) => this.floodFrom(f, c.first));
    // Główna część: ta, w której leży punkt zawieszenia/zawiasu (współrzędne pola = względem środka masy + comLocal), inaczej największa.
    const com = oldCom;
    const hold = b.tether ? b.tether.attach : b.joint ? b.joint.rl : null;
    let main = 0;
    if (hold) {
      let best = Infinity;
      for (let q = 0; q < comps.length; q++)
        for (const n of comps[q]!) {
          const k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / nx), i = rem - j * nx;
          const dd = (i * f.cell - com.x - hold.x) ** 2 + (j * f.cell - com.y - hold.y) ** 2 + (k * f.cell - com.z - hold.z) ** 2;
          if (dd < best) {
            best = dd;
            main = q;
          }
        }
    } else for (let q = 1; q < comps.length; q++) if (comps[q]!.length > comps[main]!.length) main = q;
    for (let q = 0; q < comps.length; q++) {
      if (q === main) continue;
      const r = detachPoints(f, Int32Array.from(comps[q]!), materials);
      if (r.kind !== "fragment") continue; // pył: usunięty z pola
      const fr = r.fragment;
      children.push({ frag: fr, rel: new THREE.Vector3(fr.origin.x + fr.comLocal.x - oldCom.x, fr.origin.y + fr.comLocal.y - oldCom.y, fr.origin.z + fr.comLocal.z - oldCom.z) });
    }
    return children;
  }

  /**
   * Nowy kawałek jako spójne bryły: pole z kilkoma rozłącznymi częściami (wycinek panelu z kraterem, okruchy przy krawędzi wyrwy) dzieli się
   * na osobne kawałki, okruchy poniżej MIN_FRAGMENT_POINTS znikają jako pył. Dawniej jedno ciało sztywne obejmowało rozrzucone okruchy:
   * 3 kg o promieniu 3 m stykało się ze wszystkim wokół i wisiało na pojedynczych węzłach (ulica, OG-7V, 2026-12-24).
   */
  private connectedFragments(frag: Fragment): Fragment[] {
    const g = this.connectedFragmentsGen(frag);
    for (;;) { const r = g.next(); if (r.done) return r.value; }
  }
  /** To samo w plastrach: gra dzieli dużą bryłę przed `addFromBlast` (`parts`), bo naraz kosztuje to do ok. 100 ms. */
  *connectedFragmentsGen(frag: Fragment): Generator<void, Fragment[], void> {
    const mats = this.materials;
    if (!mats) return [frag];
    const f = frag.field;
    const comps = componentSizes(f);
    if (comps.length <= 1) return [frag];
    let main = 0;
    for (let q = 1; q < comps.length; q++) if (comps[q]!.size > comps[main]!.size) main = q;
    const out: Fragment[] = [];
    for (let q = 0; q < comps.length; q++) {
      if (q === main) continue;
      yield;
      const r = detachPoints(f, Int32Array.from(this.floodFrom(f, comps[q]!.first)), mats, "część rozłączna nowego kawałka");
      if (r.kind !== "fragment") continue; // okruch: pył (usunięty z pola kawałka)
      const fr = r.fragment;
      fr.origin = { x: frag.origin.x + fr.origin.x, y: frag.origin.y + fr.origin.y, z: frag.origin.z + fr.origin.z };
      out.push(fr);
    }
    yield;
    const fresh = yield* fragmentFromFieldGen(f, mats);
    if (fresh.points > 0) out.unshift({ ...fresh, origin: { ...frag.origin } });
    return out;
  }

  /**
   * Ułamuje z ciała wskazane części (punkty jego pola, np. kawałki za przekrojem, który zawiódł od udaru): wycina je z pola
   * i zamienia w osobne ciała lecące z prędkością odpowiedniego punktu bryły; reszta zostaje. Zwraca liczbę oderwanych części.
   */
  private breakPieces(b: Body, pieces: Int32Array[], materials: Map<string, Material>, extraV?: THREE.Vector3): number {
    const f = b.frag.field;
    const oldCom = { ...b.frag.comLocal };
    const children: Array<{ frag: Fragment; rel: THREE.Vector3 }> = [];
    // Reszta musi coś zachować: ciało bez materiału nie ma masy.
    let total = 0;
    for (let n = 0; n < f.dens.length; n++) if (f.dens[n]! >= ISO_D) total++;
    let cut = 0;
    for (const piece of pieces) cut += piece.length;
    if (total - cut < MIN_FRAGMENT_POINTS) return 0;
    for (const piece of pieces) {
      const r = detachPoints(f, piece, materials);
      if (r.kind !== "fragment") continue;
      const fr = r.fragment;
      children.push({ frag: fr, rel: new THREE.Vector3(fr.origin.x + fr.comLocal.x - oldCom.x, fr.origin.y + fr.comLocal.y - oldCom.y, fr.origin.z + fr.comLocal.z - oldCom.z) });
    }
    // Reszta po ułamaniu może się rozpaść na rozłączne części (okruchy przy linii złamania): też osobno albo jako pył.
    const rest = this.looseParts(b, materials, oldCom);
    if (rest) for (const p of rest) children.push(p);
    this.finishSplit(b, oldCom, children, materials, extraV);
    return children.length;
  }

  /**
   * Wspólny koniec podziału i ułamania: główna część dostaje nową masę, środek masy i bezwładność, ciało przesuwa się tak, by
   * materiał został na miejscu, a oderwane części zaczynają lecieć z prędkością punktu bryły (v + ω × r).
   */
  private finishSplit(b: Body, oldCom: { x: number; y: number; z: number }, children: Array<{ frag: Fragment; rel: THREE.Vector3 }>, materials: Map<string, Material>, extraV?: THREE.Vector3): void {
    const f = b.frag.field;
    const id = b.id;
    b.fieldAt = this.clock;
    // Główna część: nowe parametry masowe; środek masy się przesunął, więc przesuwamy ciało tak, by materiał został na miejscu.
    const fresh = fragmentFromField(f, materials);
    const d = new THREE.Vector3(fresh.comLocal.x - oldCom.x, fresh.comLocal.y - oldCom.y, fresh.comLocal.z - oldCom.z);
    b.frag.comLocal = fresh.comLocal;
    b.frag.mass = fresh.mass;
    b.frag.inertia = fresh.inertia;
    b.frag.points = fresh.points;
    b.frag.materialIdx = fresh.materialIdx;
    b.frag.materials = fresh.materials;
    b.mats = undefined; // zestaw materiałów mógł się zmniejszyć
    b.invMass = 1 / fresh.mass;
    b.invI.set(1 / fresh.inertia.x, 1 / fresh.inertia.y, 1 / fresh.inertia.z);
    this.mark(b, `podział (${children.length} części, masa ${fresh.mass.toFixed(1)} kg)`);
    const dW = d.clone().applyQuaternion(b.q);
    b.pos.add(dW);
    b.v.add(new THREE.Vector3().crossVectors(b.w, dW)); // nowy środek masy porusza się z prędkością swojego punktu bryły: v + ω × d
    if (b.tether) b.tether.attach.sub(d);
    if (b.joint) b.joint.rl.sub(d);
    for (const ch of b.group.children) if (ch.userData.embedded) ch.position.sub(d); // środek masy się przesunął, pociski w układzie ciała też
    for (const ch of this.chains) if (ch.bodyId === b.id) ch.attach.sub(d);
    this.remesh(id);
    for (const { frag, rel } of children) {
      const r = rel.clone().applyQuaternion(b.q); // oldCom → środek części, w układzie świata
      const v = b.v.clone().add(new THREE.Vector3().crossVectors(b.w, r));
      if (extraV) v.add(extraV);
      const child = this.addBody(frag, v);
      if (!child) continue;
      // Środek masy części w świecie: oldCom (w świecie) + r, a oldCom w świecie = nowy środek masy − q·d.
      child.pos.copy(b.pos).sub(d.clone().applyQuaternion(b.q)).add(r);
      child.q.copy(b.q);
      child.w.copy(b.w);
      this.mark(child, `część z podziału ciała ${b.id}`);
      child.group.position.copy(child.pos);
      child.group.quaternion.copy(child.q);
    }
  }

  /**
   * Pęd od fali wybuchu dla jednego ciała (ten sam wzór dla ciał, które były w pobliżu, i dla kawałków oderwanych przez wybuch).
   * Zwraca false, gdy ciało jest całkowicie osłonięte (bez pędu i bez zniszczeń).
   */
  private applyBlastImpulse(b: Body, center: THREE.Vector3, blastEnergyJ: number, shield?: (from: THREE.Vector3, to: THREE.Vector3, selfId?: number) => number): boolean {
    const rel = new THREE.Vector3().subVectors(b.pos, center);
    const dist = rel.length();
    // Bez osłony (t = 1) pęd jest największy: gdy i tak nie przekracza progu ruchu, marsz osłony (5 punktów) jest zbędny (detonacja przy 300 ciałach: 15 ms).
    const dirN = rel.clone().divideScalar(Math.max(dist, 1e-9));
    if (blastBodyVelocity(blastEnergyJ, Math.max(dist - 0.5 * b.radius, 0.3), this.projectedArea(b, dirN), b.frag.mass) <= BLAST_MIN_SPEED) return false;
    // Osłonięcie: średnia przepuszczalność terenu do środka ciała i czterech punktów na jego obrysie (poziomo).
    const t = this.blastTransmission(b, center, shield);
    if (t < 0.02) return false;
    // Pęd: kierunek od środka wybuchu; fala dociera na odległość do najbliższej powierzchni ciała.
    const area = this.projectedArea(b, rel.clone().divideScalar(Math.max(dist, 1e-9)));
    const v = Math.min(blastBodyVelocity(blastEnergyJ * t, Math.max(dist - 0.5 * b.radius, 0.3), area, b.frag.mass), MAX_BODY_SPEED);
    extreme("fala: prędkość nadana ciału [m/s]", v, 0, MAX_BODY_SPEED, () => ({ mass: +b.frag.mass.toFixed(1), dist: +dist.toFixed(2), radius: +b.radius.toFixed(2), transmission: +t.toFixed(2), energyJ: blastEnergyJ }));
    if (v > BLAST_MIN_SPEED && dist > 1e-6) {
      const k0 = this.kineticOf(b);
      b.v.addScaledVector(rel.divideScalar(dist), v);
      b.injJ = (b.injJ ?? 0) + this.kineticOf(b) - k0;
      this.mark(b, `fala ${v.toFixed(1)} m/s`);
      b.rest = 0;
      b.asleep = false;
      b.calm = 0;
      b.lastSpeed = b.v.length(); // kopnięcie od fali nie jest „skokiem w klatce” (patrz checkExtremes)
    }
    return true;
  }

  /**
   * Rzeczywisty przekrój ciała widziany od strony ładunku (m²): suma rzutów na osie lokalne ważona składowymi kierunku fali.
   * Dawny przekrój „tarcza o promieniu 0,7·R” zawyżał go dla długich, cienkich kawałków (3 kg deska o promieniu 1,2 m dostawała
   * 40 m/s), bo liczył powierzchnię koła opisanego, a nie ciała.
   */
  private projectedArea(b: Body, dirWorld: THREE.Vector3): number {
    if (!b.areas) {
      const f = b.frag.field;
      const cell2 = f.cell * f.cell;
      const px = new Uint8Array(f.ny * f.nz), py = new Uint8Array(f.nx * f.nz), pz = new Uint8Array(f.nx * f.ny);
      for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
        if (f.dens[f.idx(i, j, k)]! < ISO_D) continue;
        px[j + f.ny * k] = 1; py[i + f.nx * k] = 1; pz[i + f.nx * j] = 1;
      }
      const sum = (a: Uint8Array) => { let n = 0; for (let q = 0; q < a.length; q++) n += a[q]!; return n * cell2; };
      b.areas = [sum(px), sum(py), sum(pz)];
    }
    const d = dirWorld.clone().applyQuaternion(new THREE.Quaternion().copy(b.q).invert());
    return Math.max(Math.abs(d.x) * b.areas[0] + Math.abs(d.y) * b.areas[1] + Math.abs(d.z) * b.areas[2], this.cellArea(b));
  }

  /** Najmniejszy sensowny przekrój: jedna komórka pola (ciało z samych pojedynczych węzłów). */
  private cellArea(b: Body): number {
    return b.frag.field.cell * b.frag.field.cell;
  }

  /** Diagnostyka: wołane, gdy dodanie kawałka z wybuchu trwa > 8 ms (rozbicie na tworzenie ciała i osłanianie fali). */
  onSlowAdd: ((msg: string) => void) | null = null;

  /** Dodaje kawałek oderwany przez wybuch: dostaje pęd od fali tym samym wzorem co ciała w jej zasięgu. */
  addFromBlast(frag: Fragment, center: THREE.Vector3, blastEnergyJ: number, shield?: (from: THREE.Vector3, to: THREE.Vector3, selfId?: number) => number, parts?: Fragment[]): boolean {
    if (this.link) return this.add(frag, new THREE.Vector3(), { c: [center.x, center.y, center.z], energyJ: blastEnergyJ }, parts); // pęd od fali liczy worker (`blastPush`)
    const t0 = performance.now();
    const bodies: Body[] = [];
    for (const part of parts ?? this.connectedFragments(frag)) { const body = this.addBody(part, new THREE.Vector3()); if (body) bodies.push(body); }
    const t1 = performance.now();
    if (bodies.length === 0) return false;
    for (const body of bodies) this.applyBlastImpulse(body, center, blastEnergyJ, shield);
    const t2 = performance.now();
    if (t2 - t0 > 8) this.onSlowAdd?.(`addBody ${(t1 - t0).toFixed(0)} ms, osłanianie fali ${(t2 - t1).toFixed(0)} ms`);
    return true;
  }

  /**
   * Wybuch w punkcie świata (`blastEnergyJ` w J). Każde ciało w zasięgu ma zniszczony materiał tym samym marszem promieni co teren (`BlastJob`
   * w jego układzie, z tym samym promieniem źródła `sourceRadiusM`), potem te same następstwa co w polu świata: kruszenie cienkich resztek
   * (`crumbleThin`, materiały `crumble`/`powder`), rozpad na rozłączne części (`split`) i pęd od fali (energia padająca na przekrój) dla każdej
   * części osobno, po zniszczeniu (LOG-T3: wcześniej pęd szedł przed zniszczeniem, więc bryła odlatywała w całości i pękała później).
   * `shield(od, do)` zwraca przepuszczalność terenu dla fali (0..1; uśredniamy z kilku punktów ciała): osłona z betonu odcina falę.
   * Nie uwzględnia osłaniania jednych ciał przez drugie (fala dociera do każdego bezpośrednio).
   * Z `defer` zwracamy zadania (po jednym na ciało, w plastrach `BODY_BLAST_SLICE_MS`) do rozłożenia na klatki zamiast liczyć wszystko w klatce
   * detonacji. `onDone` dostaje wynik każdego ciała (gruz, pył i logi po stronie gry, jak `finishBlast` dla pola świata).
   */
  blast(
    center: THREE.Vector3, blastEnergyJ: number, materials: Map<string, Material>, shield?: (from: THREE.Vector3, to: THREE.Vector3, selfId?: number) => number, defer = false,
    opts: { sourceRadiusM?: number; onDone?: (d: BodyBlastDone) => void } = {},
  ): Array<() => void | false> {
    if (this.link) {
      // Zniszczenia i pęd liczy worker; koniec w każdym ciele wraca zdarzeniem `blastDone` (`applyStep` woła `onDone`).
      const bid = this.nextBlastId++;
      if (opts.onDone) this.blastWaiters.set(bid, opts.onDone);
      if (this.blastWaiters.size > 64) this.blastWaiters.delete(this.blastWaiters.keys().next().value!);
      this.link.send({ t: "blast", bid, c: [center.x, center.y, center.z], energyJ: blastEnergyJ, sourceRadiusM: opts.sourceRadiusM ?? 0 });
      this.lastBlastTiming = null;
      return [];
    }
    const reach = blastReach(blastEnergyJ, 30) + 1; // zasięg niszczenia najsłabszego materiału + zapas
    // Zadanie zwraca `false`, gdy marsz promieni nie skończył się w budżecie plastra: wołający wywołuje je ponownie (na początku kolejki).
    const jobs: Array<() => void | false> = [];
    const t0 = performance.now();
    // Najpierw ciała najbliżej ładunku (odległość do powierzchni ≈ do środka − promień): trafiona bryła nie czeka na gruz w zasięgu fali
    // (w grze kilkanaście ciał po 4–5 plastrów: trafiona kończyła się po 0,8–2,4 s).
    const tm = { sortMs: 0, materialsMs: 0, scannedBodies: 0, scannedCells: 0, distanceMs: 0, distanceSamples: 0, shieldMs: 0, shieldBodies: 0, bodies: this.bodies.length, damageJobs: 0, pushOnly: 0 };
    let tq = performance.now();
    const lap = (): number => { const now = performance.now(), d = now - tq; tq = now; return d; };
    const order = [...this.bodies].sort((p, q) => p.pos.distanceTo(center) - p.radius - (q.pos.distanceTo(center) - q.radius));
    tm.sortMs += lap();
    const cell = this.bodies[0]?.frag.field.cell ?? 0.05;
    const ranges = new Map<string, number>(); // zasięg zniszczeń wg zestawu materiałów (gruz z jednego materiału: jedno liczenie)
    const anyRange = blastDamageRange(blastEnergyJ, [...materials.values()], cell) + cell; // dla najsłabszego materiału w ogóle
    const pushOnly: Body[] = [];
    for (const b of order) {
      const rel = new THREE.Vector3().subVectors(b.pos, center);
      const dist = rel.length();
      if (dist > b.radius + Math.max(reach, 6)) continue;
      if (dist - b.radius > anyRange) { pushOnly.push(b); continue; } // tanio: dalej niż zasięg najsłabszego materiału
      // Zniszczenia liczymy tylko tam, gdzie `BlastJob` może coś zrobić: powierzchnia ciała w zasięgu marszu promieni lub fluencji dla jego
      // najsłabszego materiału (te same progi co w zadaniu). Dalej sam pęd, od razu (przy 300 ciałach w zasięgu 6 m kolejka miała 363 zadania
      // po ≥ 4 plastry, a większość nie zmieniała w polu nic; logs/ 2026-12-23 23:0x).
      lap();
      if (!b.mats && !b.frag.materials) { tm.scannedBodies++; tm.scannedCells += b.frag.field.dens.length; }
      const mats = this.bodyMaterials(b, materials);
      const key = mats.map((m) => m.id).join(",");
      let range = ranges.get(key);
      if (range === undefined) { range = blastDamageRange(blastEnergyJ, mats, cell) + cell; ranges.set(key, range); }
      tm.materialsMs += lap();
      tm.distanceSamples += b.samples.length;
      const sd = this.surfaceDistance(b, center, dist);
      tm.distanceMs += lap();
      if (sd > range) { pushOnly.push(b); continue; }
      // Zadanie dostaje tylko materiały ciała: zasięg marszu promieni i fluencji z najsłabszego z nich, a nie z najsłabszego w grze
      // (izolacja: 2,2 m zamiast 0,23 m dla cegły, 3 ms marszu pustym powietrzem na każde ciało). Wynik ten sam: innych materiałów w polu nie ma.
      const own = new Map(mats.map((m) => [m.id, m] as const));
      lap();
      const tr = this.blastTransmission(b, center, shield);
      tm.shieldMs += lap(); tm.shieldBodies++;
      if (tr < 0.02) continue; // osłonięte terenem: fala nie dociera
      tm.damageJobs++;
      // Zniszczenia w polu ciała: środek wybuchu w układzie pola (comLocal + R⁻¹(p − pos)), zapamiętany w chwili wybuchu.
      const inv = new THREE.Quaternion().copy(b.q).invert();
      const lp = new THREE.Vector3().subVectors(center, b.pos).applyQuaternion(inv).add(b.frag.comLocal as THREE.Vector3);
      const id = b.id, mass0 = b.frag.mass;
      let bj: BlastJob | null = null;
      let slices = 0, crumbleDone = false;
      let crater: THREE.Vector3 | null = null, crumbled: BodyBlastDone["crumbled"] = null;
      const job = (): void | false => {
        const body = this.bodies.find((x) => x.id === id);
        if (!body) return; // ciało zdążyło osiąść albo zniknąć
        const f = body.frag.field;
        if (!bj) {
          const far = Math.hypot(f.nx, f.ny, f.nz) * f.cell + Math.hypot(lp.x - (f.nx * f.cell) / 2, lp.y - (f.ny * f.cell) / 2, lp.z - (f.nz * f.cell) / 2);
          bj = new BlastJob(f, own.size > 0 ? own : materials, lp.x, lp.y, lp.z, blastEnergyJ, undefined, far, opts.sourceRadiusM ?? 0);
        }
        slices++;
        // Etapy w osobnych plastrach (z `defer`): marsz promieni, kruszenie resztek, rozpad i pęd. Razem w jednym plastrze dawały 90 ms
        // na ścianę 3 t (rozpad z nowymi próbkami ok. 40 ms).
        if (!bj.done) {
          bj.step(defer ? BODY_BLAST_SLICE_MS : Infinity);
          if (defer || !bj.done) return false;
        }
        const r = bj.result();
        // Krater i resztki w układzie świata (przed przebudową: comLocal zmienia się w `split`).
        const toWorld = (p: { x: number; y: number; z: number }): THREE.Vector3 => new THREE.Vector3(p.x, p.y, p.z).sub(body.frag.comLocal as THREE.Vector3).applyQuaternion(body.q).add(body.pos);
        if (!crumbleDone) {
          crumbleDone = true;
          crater = r.center ? toWorld(r.center) : null;
          if (r.bounds) {
            // Cienkie kruszliwe resztki (mostki, strzępy) kruszą się jak w polu świata (`releaseFloating` w main.ts): część na nich wisząca odpada w `split`.
            const cr = crumbleThin(f, r.removedBounds ?? r.bounds, 3, undefined, (mi) => {
              let fr: string | undefined;
              try { fr = materials.get(materialIdFromIndex(mi))?.fracture; } catch { fr = undefined; }
              return fr === "crumble" || fr === "powder";
            });
            if (cr) crumbled = { removed: cr.removed, materialIdx: cr.materialIdx, center: toWorld(cr.center) };
          }
          if (defer && r.bounds) return false;
        }
        const before = new Set(this.bodies.map((x) => x.id));
        if (r.bounds && !this.split(id, materials)) this.remesh(id);
        // Pęd od fali dla każdej części osobno (przekrój i masa po zniszczeniu).
        const parts = this.bodies.filter((x) => x.id === id || !before.has(x.id));
        for (const part of parts) this.applyBlastImpulse(part, center, blastEnergyJ, shield);
        opts.onDone?.({ bodyId: id, massKg: mass0, result: r, crater, crumbled, parts: parts.length, ms: performance.now() - t0, slices });
      };
      if (defer) jobs.push(job);
      else while (job() === false) { /* bez budżetu: do końca */ }
    }
    tm.pushOnly = pushOnly.length;
    this.lastBlastTiming = { ...tm, totalMs: performance.now() - t0 };
    if (pushOnly.length > 0) {
      // Ciała poza zasięgiem zniszczeń: sam pęd od fali (marsz osłony to kilka ms przy setkach ciał), w plastrach od najbliższych.
      // Fala i tak dociera do nich po r/c (6 m: ok. 17 ms), więc pęd klatkę czy dwie po detonacji nie zmienia przebiegu.
      let q = 0;
      const ids = pushOnly.map((b) => b.id);
      const push = (): void | false => {
        const ts = performance.now();
        while (q < ids.length) {
          const b = this.bodies.find((x) => x.id === ids[q]);
          q++;
          if (b) this.applyBlastImpulse(b, center, blastEnergyJ, shield);
          if (defer && q < ids.length && performance.now() - ts > BODY_BLAST_SLICE_MS) return false;
        }
      };
      if (defer) jobs.unshift(push);
      else push();
    }
    return jobs;
  }

  /** Bilans czasu symulacji od ostatniego `takePhysStats` (raport `perf`): utrata przez limit kroków na klatkę i przez budżet czasu. */
  private physStats = { realS: 0, lostClampS: 0, lostBudgetS: 0, frames: 0, steps: 0, stepLoopMs: 0, activeSum: 0, bodiesSum: 0, slept: 0, wakeSupport: 0, wakeTouch: 0, pairsNear: 0, pairSamples: 0, wakeTests: 0, contacts: 0, impacts: 0, impactMs: 0, impactChip: 0, impactFail: 0, prepMs: 0, solveMs: 0, finMs: 0, moveV: 0, movePair: 0, moveTerr: 0, moveSleep: 0 };
  /**
   * Podsumowanie fizyki od poprzedniego wywołania: tempo (czas symulacji / czas gry), część czasu utracona przez limit `MAX_STEPS_PER_FRAME`
   * (klatka dłuższa niż 33 ms) i przez budżet `stepBudgetMs`, kroki na klatkę, koszt kroku, średnio ciał aktywnych (w ruchu) i wszystkich.
   */
  takePhysStats(): Record<string, number> | null {
    if (this.link) {
      // Lalka: podsumowanie z workera, zamówione przy poprzednim wywołaniu (okno sprzed jednego raportu).
      const r = this.remoteStats;
      this.remoteStats = null;
      this.link.send({ t: "stats" });
      return r;
    }
    const s = this.physStats;
    this.physStats = { realS: 0, lostClampS: 0, lostBudgetS: 0, frames: 0, steps: 0, stepLoopMs: 0, activeSum: 0, bodiesSum: 0, slept: 0, wakeSupport: 0, wakeTouch: 0, pairsNear: 0, pairSamples: 0, wakeTests: 0, contacts: 0, impacts: 0, impactMs: 0, impactChip: 0, impactFail: 0, prepMs: 0, solveMs: 0, finMs: 0, moveV: 0, movePair: 0, moveTerr: 0, moveSleep: 0 };
    if (s.frames === 0 || s.realS <= 0) return null;
    const r = (v: number, d = 2) => +v.toFixed(d);
    return {
      tempo: r(1 - (s.lostClampS + s.lostBudgetS) / s.realS, 3), lostClamp: r(s.lostClampS / s.realS, 3), lostBudget: r(s.lostBudgetS / s.realS, 3),
      stepsPerFrame: r(s.steps / s.frames), msPerStep: s.steps > 0 ? r(s.stepLoopMs / s.steps, 3) : 0, stepLoopMsPerFrame: r(s.stepLoopMs / s.frames),
      activeAvg: r(s.activeSum / s.frames, 1), bodiesAvg: r(s.bodiesSum / s.frames, 1), stepBudgetMs: this.stepBudgetMs, stepHz: this.stepHz, substeps: this.substeps,
      slept: s.slept, wakeSupport: s.wakeSupport, wakeTouch: s.wakeTouch,
      // Na krok: pary ciał w zasięgu kul, próbki sprawdzone w drugim ciele, testy budzenia uśpionych sąsiadów, styki (teren + ciała).
      pairsNearPerStep: s.steps > 0 ? r(s.pairsNear / s.steps, 1) : 0, pairSamplesPerStep: s.steps > 0 ? Math.round(s.pairSamples / s.steps) : 0,
      wakeTestsPerStep: s.steps > 0 ? r(s.wakeTests / s.steps, 1) : 0, contactsPerStep: s.steps > 0 ? Math.round(s.contacts / s.steps) : 0,
      // Udar (`processImpacts`): liczba rozstrzygniętych, czas (kruszenie + analiza przekrojów), ile dało odprysk, ile przekrój ponad nośność.
      impacts: s.impacts, impactMs: r(s.impactMs, 1), impactChip: s.impactChip, impactFail: s.impactFail,
      // Fazy kroku (ms na krok): zbieranie styków (`prepare`: grawitacja, zawias, próbki, teren, pary), solver ze wszystkimi podkrokami, zakończenie (`finish`).
      // Droga ciał (suma |Δ| po ciałach i krokach, m): z prędkości, z korekty wnikania par (pseudo-prędkość), z korekty położenia (teren, uśpione).
      // Korekta wielokrotnie większa niż droga z prędkości przy spoczywającej stercie = pełzanie z korekty (Z8).
      moveV: r(s.moveV, 3), movePair: r(s.movePair, 3), moveTerr: r(s.moveTerr, 3), moveSleep: r(s.moveSleep, 3),
      prepMsPerStep: s.steps > 0 ? r(s.prepMs / s.steps, 3) : 0, solveMsPerStep: s.steps > 0 ? r(s.solveMs / s.steps, 3) : 0, finMsPerStep: s.steps > 0 ? r(s.finMs / s.steps, 3) : 0,
      ...this.activeCensus(),
    };
  }

  /**
   * Stan ciał w ruchu teraz (dlaczego nie śpią): w powietrzu (bez styku), szybkie (ponad próg bezruchu), wolne, ale pełzające
   * (okno bezruchu krótsze niż połowa SLEEP_AFTER_S), prawie uśpione, oraz zawiasy, liny i trwałe (nie zasypiają jak swobodne).
   * Do tego największe ciało w ruchu i średnia prędkość wolnych.
   */
  activeCensus(): Record<string, number> {
    const c = { aktywneTeraz: 0, wPowietrzu: 0, szybkie: 0, pełzające: 0, prawieŚpią: 0, zawiasLinaTrwałe: 0, czekaNaSiatkę: 0, maxMasaAktywnychKg: 0, wolneŚrPrędkośćCm: 0 };
    let slowN = 0, slowV = 0;
    for (const b of this.bodies) {
      if (b.asleep) continue;
      if (b.meshPending) { c.czekaNaSiatkę++; continue; }
      c.aktywneTeraz++;
      c.maxMasaAktywnychKg = Math.max(c.maxMasaAktywnychKg, Math.round(b.frag.mass));
      if (b.joint || b.tether || b.persistent) { c.zawiasLinaTrwałe++; continue; }
      if ((b.nc ?? 0) === 0) { c.wPowietrzu++; continue; }
      const still = b.v.lengthSq() < CALM_SPEED * CALM_SPEED && b.w.lengthSq() < CALM_OMEGA * CALM_OMEGA;
      if (!still) { c.szybkie++; continue; }
      slowN++; slowV += b.v.length();
      if (b.calm > 0.5 * SLEEP_AFTER_S) c.prawieŚpią++; else c.pełzające++;
    }
    c.wolneŚrPrędkośćCm = slowN > 0 ? +((100 * slowV) / slowN).toFixed(1) : 0;
    return c;
  }

  /** Rozbicie czasu ostatniego `blast` w klatce detonacji (do okruszka w grze, gdy detonacja trwa długo). */
  lastBlastTiming: Record<string, number> | null = null;

  /** Materiały w polu ciała (z pamięcią w `b.mats`). */
  private bodyMaterials(b: Body, materials: Map<string, Material>): Material[] {
    if (b.mats) return b.mats;
    const f = b.frag.field, seen = new Set<number>(b.frag.materials ?? []);
    // Lista z tworzenia kawałka (`fragmentFromField`) wystarcza: przegląd pola tylko dla kawałków bez niej (4 mln komórek przy 200 ciałach: 25 ms).
    if (!b.frag.materials) for (let n = 0; n < f.dens.length; n++) if (f.dens[n]! >= ISO_D && f.material[n]! > 0) seen.add(f.material[n]!);
    const out: Material[] = [];
    for (const mi of seen) {
      let m: Material | undefined;
      try { m = materials.get(materialIdFromIndex(mi)); } catch { m = undefined; }
      if (m) out.push(m);
    }
    out.sort((a, c) => (a.id < c.id ? -1 : 1));
    return (b.mats = out);
  }

  /** Odległość (m) od punktu świata do najbliższej próbki powierzchni ciała; `dist` = do środka masy (dolne ograniczenie dist − promień bez przeglądania próbek). */
  private surfaceDistance(b: Body, p: THREE.Vector3, dist: number): number {
    if (b.samples.length === 0) return Math.max(0, dist - b.radius);
    const lp = new THREE.Vector3().subVectors(p, b.pos).applyQuaternion(new THREE.Quaternion().copy(b.q).invert());
    let m = Infinity;
    for (const s of b.samples) m = Math.min(m, s.distanceToSquared(lp));
    return Math.sqrt(m);
  }

  /** Przepuszczalność terenu dla fali do ciała (0..1): średnia z środka i czterech punktów obrysu (poziomo). */
  private blastTransmission(b: Body, center: THREE.Vector3, shield?: (from: THREE.Vector3, to: THREE.Vector3, selfId?: number) => number): number {
    if (!shield) return 1;
    const r = b.radius * 0.7;
    const pts = [b.pos, b.pos.clone().add(new THREE.Vector3(r, 0, 0)), b.pos.clone().add(new THREE.Vector3(-r, 0, 0)), b.pos.clone().add(new THREE.Vector3(0, 0, r)), b.pos.clone().add(new THREE.Vector3(0, 0, -r))];
    return pts.reduce((sum, p) => sum + shield(center, p, b.id), 0) / pts.length;
  }

  /**
   * Zbiera zderzenie z dużą prędkością zbliżania z kontaktów kroku. Pierwszy kontakt otwiera okno `IMPACT_WINDOW`, w którym
   * dopisujemy punkty styku tego samego partnera (rozstrzygamy po oknie, gdy wiadomo, na czym ciało naprawdę się oparło).
   */
  private detectImpact(b: Body, nc: number): void {
    const open = this.impacts.find((e) => e.id === b.id);
    let maxC = 0, best: Contact | null = null;
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[this.cBase + c]!;
      if (ct.closing > maxC) {
        maxC = ct.closing;
        best = ct;
      }
    }
    if (open) {
      const other = open.otherId;
      for (let c = 0; c < nc; c++) {
        const ct = this.contacts[this.cBase + c]!;
        if (ct.closing < IMPACT_WINDOW_FRACTION * open.closing) continue;
        if ((ct.other ? ct.other.id : null) !== other) continue;
        open.points.push(ct.p.clone());
      }
      return;
    }
    if (this.clock - b.lastImpact < IMPACT_COOLDOWN) return;
    if (!best || maxC < IMPACT_MIN_SPEED) return;
    const points: THREE.Vector3[] = [];
    const normal = new THREE.Vector3();
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[this.cBase + c]!;
      if (ct.other !== best.other) continue;
      points.push(ct.p.clone());
      normal.add(ct.n);
    }
    if (normal.lengthSq() < 1e-9) normal.copy(best.n);
    normal.normalize();
    b.lastImpact = this.clock;
    if (best.other) best.other.lastImpact = this.clock;
    this.impacts.push({ id: b.id, otherId: best.other ? best.other.id : null, closing: maxC, due: this.clock + IMPACT_WINDOW, points, normal });
  }

  private stepImpactJobs(): void {
    const t0 = performance.now();
    try { this.stepImpactJobsInner(t0); } finally { this.physStats.impactMs += performance.now() - t0; }
  }
  private stepImpactJobsInner(t0: number): void {
    const sliced = this.stepBudgetMs < Infinity;
    while (this.impactJobs.length > 0) {
      const job = this.impactJobs[0]!;
      if (!this.bodies.includes(job.X) || job.X.frag !== job.frag) {
        job.gen?.return([]);
        this.impactJobs.shift();
        continue;
      }
      if (job.remote) {
        // Worker: czekamy na wynik w kolejności zleceń (wyniki stosują się po kolei, jak w plastrach).
        if (!job.remote.done) return;
        this.impactJobs.shift();
        if (job.remote.result) job.finish(job.remote.result);
        continue;
      }
      const gen = (job.gen ??= job.makeGen());
      let r = gen.next();
      while (!r.done && (!sliced || performance.now() - t0 < IMPACT_SLICE_MS)) r = gen.next();
      if (!r.done) return;
      this.impactJobs.shift();
      if (this.bodies.includes(job.X) && job.X.frag === job.frag) job.finish(r.value);
      if (sliced && performance.now() - t0 >= IMPACT_SLICE_MS) return;
    }
  }

  private processImpacts(): void {
    const ready: PendingImpact[] = [];
    this.impacts = this.impacts.filter((e) => {
      if (e.due > this.clock) return true;
      ready.push(e);
      return false;
    });
    for (const ev of ready.slice(0, MAX_IMPACTS_PER_FRAME)) {
      // W grze (budżet kroków) kruszenie i przygotowanie analizy idą po pętli kroków (`flushDeferredImpacts`), żeby nie zjadały budżetu fizyki
      // (podział ciała i nowa siatka po odprysku to do kilkudziesięciu ms). Punkty styku zapamiętane w układzie ciała, więc po kilku krokach
      // trafiają w to samo miejsce bryły. Bez budżetu (testy, narzędzia) od razu, jak dawniej.
      if (this.stepBudgetMs === Infinity) { this.resolveImpact(ev); continue; }
      const A = this.bodies.find((x) => x.id === ev.id);
      if (!A) continue;
      const inv = this.tmpQ2.copy(A.q).invert();
      ev.local = { points: ev.points.map((p) => p.clone().sub(A.pos).applyQuaternion(inv)), normal: ev.normal.clone().applyQuaternion(inv) };
      this.deferredImpacts.push(ev);
    }
  }
  private deferredImpacts: PendingImpact[] = [];
  /** Odłożone udary (patrz `processImpacts`): punkty z układu ciała z powrotem do świata bieżącą pozą, potem jak zawsze `resolveImpact`. */
  private flushDeferredImpacts(): void {
    const list = this.deferredImpacts;
    this.deferredImpacts = [];
    for (const ev of list) {
      const A = this.bodies.find((x) => x.id === ev.id);
      if (!A || !ev.local) continue;
      ev.points = ev.local.points.map((p) => p.applyQuaternion(A.q).add(A.pos));
      ev.normal = ev.local.normal.applyQuaternion(A.q);
      ev.local = undefined;
      this.resolveImpact(ev);
    }
  }

  /** Moduł Younga (Pa) materiału o indeksie `idx` (pole `joint.youngGPa`; domyślnie 10 GPa). */
  private youngOf(idx: number): number {
    const m = this.materials?.get(materialIdFromIndex(idx || 1));
    return (m?.joint?.youngGPa ?? 10) * 1e9;
  }

  /**
   * Skutek udaru: najpierw odpryski w miejscu styku (energia zderzenia rozbija materiał słabszej strony bardziej), potem analiza
   * przekrojów obu ciał tym samym modelem co dla ciężaru, tylko z siłą hamowania zamiast ciężaru (`scanSections` z `impact`):
   * przekrój kruchy, który zawiódł, łamie ciało; ciągliwy (stal) zgina się plastycznie o kąt wynikający z energii.
   */
  private resolveImpact(ev: PendingImpact): void {
    const t0 = performance.now();
    this.physStats.impacts++;
    try { this.resolveImpactInner(ev); } finally { this.physStats.impactMs += performance.now() - t0; }
  }
  private resolveImpactInner(ev: PendingImpact): void {
    const mats = this.materials;
    const A = this.bodies.find((x) => x.id === ev.id);
    if (!mats || !A) return;
    const B = ev.otherId !== null ? this.bodies.find((x) => x.id === ev.otherId) ?? null : null;
    const field = this.getField();
    const mid = new THREE.Vector3();
    for (const p of ev.points) mid.add(p);
    mid.divideScalar(Math.max(ev.points.length, 1));
    // Ciało B podparte od strony, w którą wciska je A (leży stabilnie albo śpi na podporze, a A uderza z góry), przenosi udar na swoją podporę:
    // w kierunku uderzenia ma masę podłoża. Wcześniej płyta 1,9 t spadająca na cegłę leżącą na ziemi miała energię udaru z masy zredukowanej
    // ok. 4,2 kg (12 J zamiast ok. 5,5 kJ): cegła się nie kruszyła, a ciężkie ciało zachowywało się wobec lekkiego jak lekkie.
    const backed = B !== null && (B.asleep || B.supported) && ev.normal.y > SHOCK_UP;
    const energy = collisionEnergy(reducedMass(A.frag.mass, B && !backed ? B.frag.mass : Infinity), ev.closing, RESTITUTION);
    const strengthAt = (idx: number) => mats.get(materialIdFromIndex(idx || 1))?.strengthJPerCm3 ?? 100;
    const matA = this.materialAtWorld(A, mid);
    const matB = B ? this.materialAtWorld(B, mid) : field.materialAt(mid.x - ev.normal.x * 0.5 * field.cell, mid.y - ev.normal.y * 0.5 * field.cell, mid.z - ev.normal.z * 0.5 * field.cell);
    // Nacisk w styku nie przekracza wytrzymałości na ściskanie słabszej strony (ona ustępuje pierwsza), więc kruszy się tylko ta strona; obie, gdy są
    // równie wytrzymałe (cegła o cegłę). Wcześniej energia dzieliła się odwrotnie do wytrzymałości, więc płyta betonowa (30 MPa) spadająca na cegłę
    // (12 MPa) traciła 37% energii udaru na własne odpryski.
    const compAt = (idx: number) => compressiveStrengthPa(mats.get(materialIdFromIndex(idx || 1)));
    const cA = compAt(matA), cB = compAt(matB), cMin = Math.min(cA, cB);
    const wA = cA <= cMin ? 1 : 0, wB = cB <= cMin ? 1 : 0;
    this.crush(A, mid, ev.normal, (energy * wA) / (wA + wB), strengthAt(matA));
    if (B) this.crush(B, mid, ev.normal.clone().negate(), (energy * wB) / (wA + wB), strengthAt(matB));
    else this.crushTerrain(mid, ev.normal, (energy * wB) / (wA + wB), strengthAt(matB));
    this.impactBody(A, B, ev, matB, false, energy, mid, backed);
    if (B && this.bodies.includes(B)) this.impactBody(B, A, ev, matA, true, energy, mid, false);
  }

  /**
   * Górna granica siły styku z terenem (N): nośność gruntu (Prandtl: 5,14·c, c = q_u/2) razy pole styku, czyli pole rzutu warstwy ciała przy jego przodzie
   * (węzły w odległości jednej komórki od najdalszego punktu w kierunku ruchu `dirLocal`, układ pola ciała). Wzór dotyczy gruntu (materiał sypki/spoisty,
   * `fracture` = powder); sztywniejsze cele (beton, drewno) nie płyną plastycznie pod stykiem, tylko się kruszą (osobny rachunek).
   */
  private terrainContactCap(targetMat: number, f: DensityField, dirLocal: THREE.Vector3): number | undefined {
    const m = this.materials?.get(materialIdFromIndex(targetMat || 1));
    if (!m?.compMPa || m.fracture !== "powder") return undefined;
    const { nx, ny, nz } = f, c = f.cell;
    let smax = -Infinity;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (f.dens[i + nx * (j + ny * k)]! < ISO_D) continue;
      const s = i * dirLocal.x + j * dirLocal.y + k * dirLocal.z;
      if (s > smax) smax = s;
    }
    if (smax === -Infinity) return undefined;
    let cnt = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (f.dens[i + nx * (j + ny * k)]! < ISO_D) continue;
      if (i * dirLocal.x + j * dirLocal.y + k * dirLocal.z >= smax - 1) cnt++;
    }
    return maxSoilContactForce(soilBearingCapacityPa(m.compMPa * 1e6), cnt * c * c);
  }

  /**
   * Górna granica siły styku z innym ciałem (N): wytrzymałość na ściskanie materiału drugiego ciała razy pole styku, czyli mniejsze z czół obu ciał
   * w kierunku uderzenia (`frontArea`). Słabsze ciało kruszy się pod tym naciskiem, zanim przekaże więcej: płyta betonowa 1,9 t spadająca na cegłę
   * nie dostaje siły hamowania większej niż 12 MPa × pole cegły (ok. 0,37 MN), więc jej przekroje nie pękają od cegły.
   * `n` = normalna od drugiego ciała ku X (świat).
   */
  private bodyContactCap(X: Body, other: Body, otherMat: number, n: THREE.Vector3): number | undefined {
    const m = this.materials?.get(materialIdFromIndex(otherMat || 1));
    if (!m) return undefined;
    const dX = n.clone().negate().applyQuaternion(new THREE.Quaternion().copy(X.q).invert());
    const dO = n.clone().applyQuaternion(new THREE.Quaternion().copy(other.q).invert());
    const area = Math.min(this.frontArea(X.frag.field, dX), this.frontArea(other.frag.field, dO));
    return area > 0 ? compressiveStrengthPa(m) * area : undefined;
  }

  /** Pole (m²) warstwy czołowej bryły w kierunku `dirLocal` (węzły w odległości jednej komórki od najdalszego punktu w tym kierunku). */
  private frontArea(f: DensityField, dirLocal: THREE.Vector3): number {
    const { nx, ny, nz } = f, c = f.cell;
    let smax = -Infinity;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (f.dens[i + nx * (j + ny * k)]! < ISO_D) continue;
      const s0 = i * dirLocal.x + j * dirLocal.y + k * dirLocal.z;
      if (s0 > smax) smax = s0;
    }
    if (smax === -Infinity) return 0;
    let cnt = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (f.dens[i + nx * (j + ny * k)]! < ISO_D) continue;
      if (i * dirLocal.x + j * dirLocal.y + k * dirLocal.z >= smax - 1) cnt++;
    }
    return cnt * c * c;
  }

  /** Indeks materiału ciała w punkcie świata (0 gdy pusto). */
  private materialAtWorld(b: Body, p: THREE.Vector3): number {
    const inv = this.tmpQ2.copy(b.q).invert();
    const l = new THREE.Vector3().copy(p).sub(b.pos).applyQuaternion(inv).add(b.frag.comLocal as THREE.Vector3);
    const f = b.frag.field;
    // Punkt styku leży na powierzchni, więc szukamy materiału w niewielkim otoczeniu.
    for (const r of [0, 1, 2]) {
      const m = f.materialAt(l.x, l.y, l.z);
      if (m) return m;
      const c = f.cell * r;
      for (const [dx, dy, dz] of [[c, 0, 0], [-c, 0, 0], [0, c, 0], [0, -c, 0], [0, 0, c], [0, 0, -c]] as const) {
        const mm = f.materialAt(l.x + dx, l.y + dy, l.z + dz);
        if (mm) return mm;
      }
    }
    return b.frag.materialIdx;
  }

  /** Promień półkulistego odprysku (m) dla energii rozbijania `energyJ` w materiale o energii wybicia `strength` (J/cm³); 0 gdy za mały. */
  private chipRadius(energyJ: number, strength: number, cell: number): number {
    const v = crushedVolume(energyJ, strength);
    const r = Math.cbrt((3 * v) / (2 * Math.PI));
    return r < 0.4 * cell ? 0 : Math.min(r, 0.2);
  }

  private crushTerrain(at: THREE.Vector3, n: THREE.Vector3, energyJ: number, strength: number): void {
    const f = this.getField();
    const r = this.chipRadius(energyJ, strength, f.cell);
    if (r <= 0) return;
    const c = at.clone().addScaledVector(n, -0.3 * r); // środek wnęki tuż pod powierzchnią styku (teren leży po stronie −n)
    const bounds = f.carveSphere(c.x, c.y, c.z, r);
    if (bounds) { this.onBaked(bounds); this.physStats.impactChip++; }
  }

  private crush(b: Body, at: THREE.Vector3, nToBody: THREE.Vector3, energyJ: number, strength: number): void {
    const f = b.frag.field;
    const r = this.chipRadius(energyJ, strength, f.cell);
    if (r <= 0 || !this.materials) return;
    const inv = new THREE.Quaternion().copy(b.q).invert();
    const l = new THREE.Vector3().copy(at).sub(b.pos).applyQuaternion(inv).add(b.frag.comLocal as THREE.Vector3);
    const nl = nToBody.clone().applyQuaternion(inv); // od przeszkody ku ciału: wnętrze ciała leży po stronie +n
    l.addScaledVector(nl, 0.3 * r); // środek wnęki tuż pod powierzchnią styku
    if (f.carveSphere(l.x, l.y, l.z, r)) {
      this.physStats.impactChip++;
      if (!this.split(b.id, this.materials)) this.remesh(b.id);
    }
  }

  /**
   * Analiza przekrojów ciała `X` po udarze: podporą są bloki przy punktach styku, obciążeniem siła hamowania kawałków
   * (wsporniki o sztywności z materiału). Kruche przekroje (ratio > 1) łamią ciało, ciągliwe zginają się plastycznie.
   */
  private impactBody(X: Body, other: Body | null, ev: PendingImpact, targetMat: number, flip: boolean, energy: number, mid: THREE.Vector3, otherBacked: boolean): void {
    const mats = this.materials;
    if (!mats || !this.bodies.includes(X)) return;
    const f = X.frag.field;
    const inv = new THREE.Quaternion().copy(X.q).invert();
    const cl = X.frag.comLocal as THREE.Vector3;
    const toLocal = (p: THREE.Vector3) => new THREE.Vector3().copy(p).sub(X.pos).applyQuaternion(inv).add(cl);
    const n = flip ? ev.normal.clone().negate() : ev.normal; // od przeszkody ku X
    const dir = n.clone().negate().applyQuaternion(inv); // kierunek ruchu X względem przeszkody (układ pola)
    const bounds = { i0: 0, j0: 0, k0: 0, i1: f.nx - 1, j1: f.ny - 1, k1: f.nz - 1 };
    const opts: ScanOptions = {
      anchors: { points: ev.points.map((p) => { const l = toLocal(p); return { x: l.x, y: l.y, z: l.z }; }), radius: IMPACT_ANCHOR_RADIUS },
      impact: { dir: { x: dir.x, y: dir.y, z: dir.z }, speed: ev.closing, targetYoungPa: this.youngOf(targetMat), partnerMass: other && !otherBacked ? other.frag.mass : Infinity, maxForceN: other ? this.bodyContactCap(X, other, targetMat, n) : this.terrainContactCap(targetMat, f, dir) },
    };
    const makeGen = () => scanSectionsGen(f, bounds, mats, 0.05, MIN_FRAGMENT_POINTS, 0, opts);
    // Wynik w lokalnym układzie pola ciała, więc stosuje się poprawnie także kilka klatek później (ciało w tym czasie się przesuwa).
    const job: (typeof this.impactJobs)[number] = { X, frag: X.frag, gen: null, remote: null, makeGen, finish: (secs) => this.applyImpactSections(X, other, ev, n, energy, mid, secs) };
    if (this.scanRemote) {
      // Worker: migawka pola teraz (po odprysku z `crush`, jak w analizie w wątku); błąd workera = analiza w plastrach w tym wątku.
      const state: { done: boolean; result: Section[] | null } = { done: false, result: null };
      job.remote = state;
      this.scanRemote({ key: this.scanKey++, field: snapshotField(f), bounds, minRatio: 0.05, minPoints: MIN_FRAGMENT_POINTS, impulse: 0, opts })
        .then((r) => { state.result = r; state.done = true; })
        .catch(() => { job.remote = null; });
    }
    this.impactJobs.push(job);
    if (this.stepBudgetMs === Infinity) this.stepImpactJobs(); // bez budżetu (testy): od razu, jak dawniej
  }

  private applyImpactSections(X: Body, other: Body | null, ev: PendingImpact, n: THREE.Vector3, energy: number, mid: THREE.Vector3, secs: Section[]): void {
    const mats = this.materials;
    if (!mats) return;
    const cl = X.frag.comLocal as THREE.Vector3;
    const report: ImpactReport = { clock: this.clock, bodyId: X.id, otherId: other ? other.id : null, closing: ev.closing, energy, sections: [], point: { x: mid.x, y: mid.y, z: mid.z } };
    this.impactLog.push(report);
    if (this.impactLog.length > 20) this.impactLog.shift();
    for (const sec of secs) report.sections.push({ ratio: sec.neck.ratio, mode: sec.neck.load?.mode ?? "?", mass: sec.mass, effect: "none" });
    const failing = secs.map((sec, i) => ({ sec, i })).filter((q) => q.sec.neck.ratio > 1);
    if (failing.length === 0) return;
    this.physStats.impactFail++;
    const bends: Array<{ points: Int32Array; pivot: THREE.Vector3; axis: THREE.Vector3; angle: number }> = [];
    const cuts: Section[] = [];
    for (const { sec, i } of failing) {
      const m = mats.get(materialIdFromIndex(sec.neck.materialIdx || 1));
      const ld = sec.neck.load;
      if (m?.fracture === "ductile" && ld?.axis && ld.ke !== undefined) {
        const z = (sec.neck.area * sec.neck.thickness) / 6;
        const angle = plasticBendAngle(ld.ke, plasticMoment((m.flexMPa ?? m.holdMPa ?? 100) * 1e6, z));
        if (angle <= (m.joint?.maxBendRad ?? 1.3)) {
          report.sections[i]!.bendDeg = (angle * 180) / Math.PI;
          if (angle > 0.01) report.sections[i]!.effect = "bend";
          if (angle > 0.01) bends.push({ points: sec.points, pivot: new THREE.Vector3(sec.neck.center.x, sec.neck.center.y, sec.neck.center.z), axis: new THREE.Vector3(ld.axis.x, ld.axis.y, ld.axis.z), angle });
          continue; // zgięcie, bez zerwania
        }
      }
      report.sections[i]!.effect = "cut";
      cuts.push(sec);
    }
    const toWorld = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z).sub(cl).applyQuaternion(X.q).add(X.pos);
    if (cuts.length > 0) {
      const at = toWorld(cuts[0]!.neck.center);
      const matIdx = cuts[0]!.neck.materialIdx;
      const keep = n.clone().negate().multiplyScalar(ev.closing * IMPACT_KEEP_SPEED);
      if (this.breakPieces(X, cuts.map((c) => c.points), mats, keep) > 0 && this.onJointBreak) this.onJointBreak(at, matIdx);
    } else if (bends.length > 0) this.bendPieces(X, bends, mats);
  }

  /**
   * Plastyczne zgięcie: każda wskazana część pola obraca się wokół swojego przekroju o kąt (oś i kąt z energii udaru), a pole
   * jest odbudowywane w większej siatce (zgięty koniec wychodzi poza dawne granice). Masa, środek masy i bezwładność liczone od nowa.
   */
  private bendPieces(X: Body, items: Array<{ points: Int32Array; pivot: THREE.Vector3; axis: THREE.Vector3; angle: number }>, mats: Map<string, Material>): void {
    const f = X.frag.field;
    const c = f.cell;
    const { nx, ny, nz } = f;
    const nxy = nx * ny;
    const label = new Int16Array(f.dens.length).fill(-1);
    items.forEach((it, q) => {
      for (const n of it.points) label[n] = q;
    });
    // Zasięg obracanych części od ich zawiasów decyduje o dopełnieniu siatki.
    let pad = 2;
    items.forEach((it) => {
      let reach = 0;
      for (const n of it.points) {
        const k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / nx), i = rem - j * nx;
        reach = Math.max(reach, Math.hypot(i * c - it.pivot.x, j * c - it.pivot.y, k * c - it.pivot.z));
      }
      pad = Math.max(pad, Math.ceil((reach * 2 * Math.sin(Math.min(it.angle, Math.PI) / 2)) / c) + 3);
    });
    pad = Math.min(pad, MAX_BEND_PAD_CELLS);
    const nf = new DensityField(nx + 2 * pad, ny + 2 * pad, nz + 2 * pad, c);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const n = i + nx * (j + ny * k);
          if (f.dens[n]! <= 0 || label[n]! >= 0) continue;
          const m = nf.idx(i + pad, j + pad, k + pad);
          nf.setD(m, f.dAt(n));
          nf.material[m] = f.material[n]!;
          nf.grain.set(m, f.grain.get(n));
          if (f.damage && f.damage.get(n)) nf.raiseDamage(m, f.damage.get(n) / 255);
        }
    const off = pad * c;
    items.forEach((it, q) => {
      const rot = new THREE.Quaternion().setFromAxisAngle(it.axis, it.angle);
      const rinv = rot.clone().invert();
      // Pudełko obejmujące obrócone punkty części (+ margines): tylko tam próbkujemy.
      const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      const v = new THREE.Vector3();
      for (const n of it.points) {
        const k = Math.floor(n / nxy), rem = n - k * nxy, j = Math.floor(rem / nx), i = rem - j * nx;
        v.set(i * c, j * c, k * c).sub(it.pivot).applyQuaternion(rot).add(it.pivot);
        lo.min(v);
        hi.max(v);
      }
      const i0 = Math.max(0, Math.floor((lo.x + off) / c) - 1), i1 = Math.min(nf.nx - 1, Math.ceil((hi.x + off) / c) + 1);
      const j0 = Math.max(0, Math.floor((lo.y + off) / c) - 1), j1 = Math.min(nf.ny - 1, Math.ceil((hi.y + off) / c) + 1);
      const k0 = Math.max(0, Math.floor((lo.z + off) / c) - 1), k1 = Math.min(nf.nz - 1, Math.ceil((hi.z + off) / c) + 1);
      for (let k = k0; k <= k1; k++)
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            // Punkt nowej siatki → punkt starego pola (obrót odwrotny wokół zawiasu); bierzemy go, tylko jeśli leży w tej części.
            v.set(i * c - off, j * c - off, k * c - off).sub(it.pivot).applyQuaternion(rinv).add(it.pivot);
            const oi = Math.round(v.x / c), oj = Math.round(v.y / c), ok = Math.round(v.z / c);
            if (oi < 0 || oj < 0 || ok < 0 || oi >= nx || oj >= ny || ok >= nz) continue;
            const on = oi + nx * (oj + ny * ok);
            if (label[on] !== q) continue;
            const d = f.sample(v.x, v.y, v.z);
            const m = nf.idx(i, j, k);
            if (d <= nf.dAt(m)) continue;
            nf.setD(m, d);
            nf.material[m] = f.material[on]!;
            nf.grain.set(m, f.grain.get(on));
            if (f.damage && f.damage.get(on)) nf.raiseDamage(m, f.damage.get(on) / 255);
          }
    });
    const oldCom = { x: X.frag.comLocal.x + off, y: X.frag.comLocal.y + off, z: X.frag.comLocal.z + off };
    X.frag.field = nf;
    this.finishSplit(X, oldCom, [], mats);
  }

  /** Dodatkowa masa (utknięty pocisk): pęd się zachowuje (masa rośnie po przekazaniu impulsu), bezwładność skaluje się proporcjonalnie. */
  addMass(id: number, dm: number): void {
    if (this.link) { this.link.send({ t: "mass", id, dm }); return; }
    const b = this.bodies.find((x) => x.id === id);
    if (!b || !(dm > 0)) return;
    const k = (b.frag.mass + dm) / b.frag.mass;
    b.v.divideScalar(k);
    b.w.divideScalar(k);
    b.frag.mass += dm;
    b.invMass = 1 / b.frag.mass;
    b.frag.inertia.x *= k; b.frag.inertia.y *= k; b.frag.inertia.z *= k;
    b.invI.divideScalar(k);
    this.mark(b, `masa +${dm.toFixed(2)} kg`);
  }

  /** Pęd od pocisku: impuls `j` (kg·m/s) w kierunku `dir` przyłożony w punkcie świata `at`. */
  kick(id: number, at: THREE.Vector3, dir: THREE.Vector3, j: number): void {
    if (this.link) { this.link.send({ t: "kick", id, at: [at.x, at.y, at.z], dir: [dir.x, dir.y, dir.z], j }); return; }
    const b = this.bodies.find((x) => x.id === id);
    if (!b) return;
    const imp = dir.clone().multiplyScalar(j);
    const k0 = this.kineticOf(b);
    b.v.addScaledVector(imp, b.invMass);
    b.w.add(this.invInertia(b, new THREE.Vector3().subVectors(at, b.pos).cross(imp), new THREE.Vector3()));
    b.injJ = (b.injJ ?? 0) + this.kineticOf(b) - k0;
    this.mark(b, `kick ${j.toFixed(1)} N·s`);
    b.rest = 0;
    b.asleep = false;
    b.calm = 0;
  }

  /** Budzi uśpione ciało (utrata podpory, trafienie, fala). */
  private wake(b: Body, why: string): void {
    b.wokeBy = why;
    b.asleep = false;
    b.calm = 0;
    b.rest = 0;
    b.restOn = null;
  }

  /** Sprężyna obrotowa zawiasu w kroku (albo podkroku) `dt`; zwraca kąt sprężysty z początku (rad). */
  private jointSpring(b: Body, jt: Joint, dt: number): number {
    // Sprężyna obrotowa zawiasu: przyspieszenie kątowe −ω²·θ − 2ζω·w (θ – obrót względem pozycji spoczynkowej).
    const rel = this.tmpQ.copy(jt.q0).invert().premultiply(b.q);
    if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
    const vl = Math.hypot(rel.x, rel.y, rel.z);
    const springAngle = 2 * Math.atan2(vl, rel.w);
    if (vl > 1e-9) {
      // Moment sprężyny τ = −k·θ (k = I_zawiasu·ω² = 3EI/L dla belki), przeliczony na przyspieszenie kątowe wokół środka masy przez prawdziwy tensor
      // bezwładności ciała (I⁻¹·τ), a nie przez jedną liczbę ω² dla wszystkich osi: ciężki kawałek na końcu długiego wspornika ugina się wtedy o M/k.
      // Całkowanie niejawne (Euler wstecz) w osiach głównych ciała: w' = (w + dt·(−k·I⁻¹·θ + c·w_P)) / (1 + dt·c + dt²·k·I⁻¹).
      // Jawne było stabilne tylko przy √(k·I⁻¹)·dt < 2, a k jest jedno dla wszystkich osi, więc oś o małej bezwładności (ściana skręcana wokół
      // własnej długości, pręt) drgała szybciej niż krok: w testach √(k/I)·dt do 1,5, a w grze ponad 2 i ciężka ściana 468 kg rozkołysała się
      // „z niczego” do 65 rad/s, zerwała zawias i odleciała z 60 m/s (logs/ 2026-12-23 17:22). Przy √(k/I)·dt ≪ 1 wynik jest ten sam co dawniej.
      const inv = this.tmpQ2.copy(b.q).invert();
      const th = this.tmpA.set(rel.x / vl, rel.y / vl, rel.z / vl).multiplyScalar(springAngle).applyQuaternion(inv);
      const wp = this.tmpC.set(rel.x / vl, rel.y / vl, rel.z / vl).multiplyScalar(jt.wP).applyQuaternion(inv);
      const wl = this.tmpB.copy(b.w).applyQuaternion(inv);
      const c = 2 * jt.damping * jt.omega, k = jt.stiffness;
      // Przegub plastyczny (odwzorowanie powrotne): gdy moment sprężyny na końcu kroku (θ + dt·w') przekroczyłby nośność M_cap, przekrój płynie.
      // Sztywność styczna w płynięciu jest zerowa, więc przegub działa stałym momentem M_cap przeciw obrotowi, a nie sprężyną k·(θ + dt·w')
      // (sztywność niejawna k·dt² rosła z krokiem: przy 120 Hz przegub L5 zginał się o 0,27 zamiast 0,16 rad przy małym kroku).
      // Pozycja spoczynkowa idzie za ciałem po kroku (`updateJoint`).
      const mCap = jt.mode === "ductile" ? jt.mCap ?? Infinity : Infinity;
      if (mCap < Infinity && k > 0) {
        if (jt.wP > 0 && wl.x * th.x + wl.y * th.y + wl.z * th.z > 0) {
          const s = (dt * mCap) / Math.max(springAngle, 1e-12);
          wl.x -= s * b.invI.x * th.x; wl.y -= s * b.invI.y * th.y; wl.z -= s * b.invI.z * th.z;
          b.w.copy(wl.applyQuaternion(b.q));
          jt.plastic = true;
        } else jt.plastic = false;
      } else jt.plastic = false;
      if (!jt.plastic) {
      wl.x = (wl.x + dt * (-k * b.invI.x * th.x + c * wp.x)) / (1 + dt * c + dt * dt * k * b.invI.x);
      wl.y = (wl.y + dt * (-k * b.invI.y * th.y + c * wp.y)) / (1 + dt * c + dt * dt * k * b.invI.y);
      wl.z = (wl.z + dt * (-k * b.invI.z * th.z + c * wp.z)) / (1 + dt * c + dt * dt * k * b.invI.z);
      b.w.copy(wl.applyQuaternion(b.q));
      }
    } else {
      b.w.divideScalar(1 + 2 * jt.damping * jt.omega * dt);
    }
    return springAngle;
  }

  /** Faza 1 kroku: grawitacja, sprężyna zawiasu, próbki w świecie i kontakty ciała (dopisane do wspólnej listy). */
  private prepare(b: Body, dt: number, iterations: number): void {
    const field = this.getField();
    this.stepDt = dt;
    b.v.y -= GRAVITY * dt;
    // Zawias musi być przy ciele: gdy po podziale (wybuch odciął część) punkt zawieszenia jest dalej od środka masy niż rozmiar kawałka,
    // więz o małej bezwładności robi z ciała procę (w logu: 0,3 kg, 2150 m/s). Takie ciało przestaje wisieć i spada swobodnie.
    if (b.joint && b.joint.rl.length() > b.radius + HINGE_MAX_OFFSET) this.releaseJoint(b);
    const jt = b.joint;
    let springAngle = 0;
    if (jt) {
      springAngle = this.jointSpring(b, jt, dt);
      jt.acc.set(0, 0, 0);
    }
    // Kolejność kroku (Euler półjawny): grawitacja → kontakty i więzy na prędkościach w bieżącej pozie → położenie z prędkości po solverze.
    // Całkowanie położenia przed solverem (jak dawniej) wpychało leżące ciało co krok o g·dt² w podłoże, a korekta wypychała je wzdłuż
    // skośnej normalnej styku: ciało oparte o pochyłość pełzło w bok ok. 4 cm/s (maskowało to sztuczne tłumienie przy kontakcie).
    this.worldSamples(b);

    // Kontakty zbieramy raz na krok (próbkowanie pola jest najdroższe), a solver iteruje po gotowej liście wszystkich ciał.
    b.cStart = this.nContacts;
    this.gatherTerrain(b, jt, field);
    this.gatherBodies(b);
    b.cCount = this.nContacts - b.cStart;
    b.iters = iterations;
    b.springAngle = springAngle;
  }

  /**
   * Faza 2 kroku: wspólny solver kontaktów i więzów wszystkich aktywnych ciał (projected Gauss–Seidel z impulsami skumulowanymi).
   * Wcześniej każde ciało rozwiązywało swoje kontakty osobno i od zera w każdym kroku: ciężar górnego ciała docierał do podłoża tylko częściowo,
   * więc tarcie Coulomba (μ·N) było za słabe (cegła na cegle ślizgała się przy pchnięciu 0,3 g < μ), stosy drżały, a ciężkie ciało w kontakcie
   * z lekkim zachowywało się jak lekkie. Teraz kontakt startuje od impulsu z poprzedniego kroku (warm start, klucz: ciało, druga strona, próbka),
   * a impulsy przechodzą przez cały stos w jednej pętli iteracji.
   */
  /** Iteracje solvera w ostatnim kroku (diagnostyka zbieżności). */
  lastIters = 0;
  private solveAll(active: Body[]): void {
    let maxIters = 0, constrained = false;
    for (const b of active) { maxIters = Math.max(maxIters, b.iters ?? ITERATIONS); if (b.joint || b.tether) constrained = true; }
    const nc = this.nContacts;
    for (const b of active) b.pushed = false;
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      this.prepareJacobian(ct);
      if (ct.pbias > 0) { ct.body!.pushed = true; if (ct.oLive) ct.oLive.pushed = true; }
    }
    for (let it = 0; it < maxIters; it++) {
      for (const b of active) {
        if (it >= (b.iters ?? ITERATIONS)) continue;
        if (b.tether) this.solveTether(b, b.tether);
        if (b.joint) this.solveJoint(b, b.joint);
      }
      let change = 0;
      for (let cc = 0; cc < nc; cc++) {
        const ct = this.contacts[cc]!;
        const b = ct.body!;
        if (it >= (b.iters ?? ITERATIONS)) continue;
        change = Math.max(change, this.solveContact(b, ct) * (ct.fixA ? ct.other!.invMass : b.invMass));
        // Bryła rozpychana przez sąsiada opiera się o grunt i o leżące ciała: bez tego ogranicznika korekta par wciskała ją w ziemię
        // (ulica, TBG-7V, 2026-12-26: 456 kg bez prędkości schodziło po 3–8 mm na krok, a przenikanie w teren trwało 3,5 s).
        if (ct.pbias > 0 || (!ct.oLive && b.pushed)) this.solvePseudo(b, ct);
      }
      // Zbieżność: żaden kontakt nie zmienił już prędkości ciała o więcej niż CONVERGED_DV. Więzy (zawias, lina) liczą pełną liczbę iteracji.
      if (!constrained && it >= 1 && change < CONVERGED_DV) { this.lastIters = it + 1; break; }
      this.lastIters = it + 1;
    }
    // Impulsy tego kroku startują następny (mapa podmieniana, bez alokacji krotek dla istniejących kluczy).
    const next = this.warmNext;
    next.clear();
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      ct.accSum += ct.accN;
      if (ct.accN <= 0) continue;
      if (ct.other) ct.other.pressedAt = this.clock;
      // Tarcie jako wektor w świecie (warm start rzutuje go na osie styczne następnego kroku).
      const sg = ct.rev ? -1 : 1;
      const tx = sg * (ct.accT1 * ct.t1.x + ct.accT2 * ct.t2.x), ty = sg * (ct.accT1 * ct.t1.y + ct.accT2 * ct.t2.y), tz = sg * (ct.accT1 * ct.t1.z + ct.accT2 * ct.t2.z);
      const nx = sg * ct.n.x, ny = sg * ct.n.y, nz = sg * ct.n.z;
      const old = this.warm.get(ct.key);
      if (old) { old[0] = ct.accN; old[1] = tx; old[2] = ty; old[3] = tz; old[4] = nx; old[5] = ny; old[6] = nz; next.set(ct.key, old); }
      else next.set(ct.key, [ct.accN, tx, ty, tz, nx, ny, nz]);
    }
    this.warmNext = this.warm;
    this.warm = next;
  }

  /**
   * Nacisk w stosie przy sprzężeniu jednostronnym: dolne ciało nie dostaje impulsu od górnego (`fixA`/`fixB`), więc jego styki z terenem widzą tylko
   * własny ciężar. Pomiar obciążenia (belki, `contactSink`) dostaje nacisk z góry policzony z impulsów styku, od najwyższego ciała w dół:
   * każde ciało oddaje nacisk z góry (`carryIn`) podporom w proporcji do ich impulsów normalnych.
   */
  private carryLoads(active: Body[]): void {
    for (const b of active) { b.carryIn = 0; b.supN = 0; b.carryScale = 1; }
    const nc = this.nContacts;
    // Podparcie każdego ciała od dołu (składowa pionowa impulsów styku, w których ciało jest górne).
    const upperOf = (ct: Contact): Body | null => (!ct.other ? (ct.n.y > 0 ? ct.body : null) : ct.fixB || ct.n.y > SHOCK_UP ? ct.body : ct.fixA || ct.n.y < -SHOCK_UP ? ct.other : null);
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      const up = upperOf(ct);
      if (up) up.supN = (up.supN ?? 0) + ct.accSum * Math.abs(ct.n.y);
    }
    const sorted = active.slice().sort((a, b) => b.pos.y - a.pos.y);
    const rank = new Map<Body, number>();
    sorted.forEach((b, i) => rank.set(b, i));
    const order: number[] = [];
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      if (ct.other && upperOf(ct)) order.push(c);
    }
    order.sort((a, b) => (rank.get(upperOf(this.contacts[a]!)!) ?? 0) - (rank.get(upperOf(this.contacts[b]!)!) ?? 0));
    for (const c of order) {
      const ct = this.contacts[c]!;
      const up = upperOf(ct)!, low = up === ct.body ? ct.other! : ct.body!;
      const ny = ct.accSum * Math.abs(ct.n.y);
      const share = (up.supN ?? 0) > 0 ? (up.carryIn ?? 0) / up.supN! : 0;
      // Styk jednostronny: dolne ciało nie dostało impulsu, więc nacisk jest w całości przenoszony; dwustronny: tylko nacisk z góry górnego ciała.
      low.carryIn = (low.carryIn ?? 0) + (ct.fixA || ct.fixB ? ny : 0) + ny * share;
    }
    for (const b of active) if ((b.supN ?? 0) > 0) b.carryScale = 1 + (b.carryIn ?? 0) / b.supN!;
  }

  /** Faza 3 kroku: bezpieczniki prędkości, korekta położenia, całkowanie, udar, zawias, opór toczenia, uśpienie. */
  private finish(b: Body, dt: number, h = dt): void {
    const field = this.getField();
    const jt = b.joint;
    const springAngle = b.springAngle ?? 0;
    const contacts = this.contacts;
    const base = b.cStart ?? 0;
    const nc = b.cCount ?? 0;
    this.cBase = base;
    // Bezpiecznik numeryczny: żaden iteracyjny więz nie może dać ciału prędkości spoza fizycznego zakresu (zgłasza to `checkExtremes`).
    if (b.w.lengthSq() > MAX_OMEGA * MAX_OMEGA) b.w.setLength(MAX_OMEGA);
    if (b.v.lengthSq() > MAX_SPEED * MAX_SPEED) b.v.setLength(MAX_SPEED);
    // Korekta położenia raz na krok: średnia z głębokości, bez wpływu na prędkość (nie dodaje energii). Gdy kontakt jest
    // z innym ciałem, każde z nich cofa się proporcjonalnie do swojej odwrotności masy (lekkie ustępuje, ciężkie prawie stoi).
    let cnt = 0;
    this.tmpC.set(0, 0, 0);
    // Podparcie od dołu (diagnostyka `supported`): punkty styku z normalną skierowaną w górę i ich rozstaw w poziomie.
    let supN = 0, sx0 = Infinity, sx1 = -Infinity, sz0 = Infinity, sz1 = -Infinity;
    const restsOn = b.restsOn ??= [];
    restsOn.length = 0;
    let dMax = 0, aMax = 0, lid = false, sleepC = 0, terrC = 0;
    for (let c = 0; c < nc; c++) {
      const ct = contacts[base + c]!;
      if (ct.depth > dMax) dMax = ct.depth;
      if (ct.accSum > aMax) aMax = ct.accSum;
      if (ct.depth > PENETRATION_SLOP && !ct.fixA && !(ct.other && !ct.other.asleep && !ct.other.meshPending)) {
        // Wnikanie w teren albo w uśpione ciało: korekta położenia. Para ruchomych ciał koryguje się w solverze (`bias`), bo tylko tam
        // podparcie przechodzi przez cały stos (cegła oparta o grunt wypycha ciężką ścianę, zamiast sama wchodzić w grunt).
        const share = 1;
        this.tmpC.addScaledVector(ct.n, (ct.depth - PENETRATION_SLOP) * share);
        if (ct.other) sleepC += ct.depth - PENETRATION_SLOP; else terrC += ct.depth - PENETRATION_SLOP;
        cnt++;
      }
      if (ct.n.y < -0.5 && ct.accSum > 0 && !ct.oLive) lid = true;
      if (ct.n.y > 0.5) {
        supN++;
        if (ct.other && !restsOn.includes(ct.other)) restsOn.push(ct.other);
        sx0 = Math.min(sx0, ct.p.x); sx1 = Math.max(sx1, ct.p.x);
        sz0 = Math.min(sz0, ct.p.z); sz1 = Math.max(sz1, ct.p.z);
      }
      if (ct.other) {
        // Uderzenie budzi uśpiony kawałek (zawias w spoczynku), inaczej ciężki blok przeszedłby przez niego. Kryterium to prędkość zbliżania,
        // nie impuls: przy impulsach pamiętanych między krokami (warm start) sam ciężar leżącego ciała przekraczał dawny próg 0,5 N·s i budził podporę bez końca.
        if (ct.other.asleep && ct.closing > WAKE_SPEED) {
          ct.other.wokeBy = `uderzenie #${b.id} ${ct.closing.toFixed(2)} m/s`;
          ct.other.asleep = false;
          ct.other.calm = 0;
        }
      } else if (this.contactSink && ct.accSum > 0) this.contactSink(ct.p.x, ct.p.y, ct.p.z, ct.accSum * (b.carryScale ?? 1));
    }
    b.stepDepth = dMax; b.stepAccN = aMax; b.lid = lid;
    if (cnt > 0) {
      this.tmpC.divideScalar(cnt).multiplyScalar(CORRECTION);
      if (this.tmpC.length() > MAX_CORRECTION) this.tmpC.setLength(MAX_CORRECTION);
      b.pos.add(this.tmpC);
      const cl = this.tmpC.length(), fs = sleepC / Math.max(1e-12, sleepC + terrC);
      this.physStats.moveTerr += cl * (1 - fs);
      this.physStats.moveSleep += cl * fs;
      if (this.tmpC.y > 0) b.corrJ = (b.corrJ ?? 0) + b.frag.mass * GRAVITY * this.tmpC.y; // podniesienie z korekty: energia potencjalna spoza dynamiki
    }
    this.integrate(b, h);
    const touching = nc > 0;
    if (this.materials && nc > 0) this.detectImpact(b, nc);
    if (jt) {
      this.updateJoint(b, jt, springAngle, dt);
      // Spoczynek: ruch zanikł (tłumienie zawiasu), więc przestajemy liczyć, dopóki coś nie obudzi kawałka.
      if (b.joint && b.v.lengthSq() < 0.01 * 0.01 && b.w.lengthSq() < 0.04 * 0.04) {
        b.calm += dt;
        if (b.calm > 0.4) b.asleep = true;
      } else b.calm = 0;
    }
    if (b.tether) {
      b.v.multiplyScalar(0.9994);
      b.w.multiplyScalar(0.998);
    }
    // Ślizg hamuje tarcie Coulomba w solverze kontaktów (μ·N), a toczenie i przewracanie opór toczenia: moment N·e przeciw obrotowi
    // (e = ROLLING_ARM_M). Bez sztucznego mnożnika prędkości: kawałek na równi stromszej niż arctan μ zsuwa się do końca.
    if (touching) this.rollingResistance(b, nc);
    // Swobodny kawałek bez ruchu przez SLEEP_AFTER_S zasypia (zapamiętuje podporę); nie jest wtapiany w pole.
    if (!jt && !b.tether && !b.persistent && nc > 0) {
      const still = b.v.lengthSq() < CALM_SPEED * CALM_SPEED && b.w.lengthSq() < CALM_OMEGA * CALM_OMEGA;
      if (still && b.calm > 0 && b.pos.distanceToSquared(b.calmPos) < REST_DRIFT_M * REST_DRIFT_M && b.q.angleTo(b.calmQ) < REST_TURN_RAD) {
        b.calm += dt;
        if (b.calm > SLEEP_AFTER_S) this.fallAsleep(b, nc);
      } else {
        // Nowe okno bezruchu od bieżącego położenia (albo ruch: okno czeka, aż ciało zwolni).
        b.calm = still ? dt : 0;
        b.calmPos.copy(b.pos);
        b.calmQ.copy(b.q);
      }
    } else if (!jt) b.calm = 0;
    const slow = b.v.lengthSq() < 0.25 * 0.25 && b.w.lengthSq() < 0.8 * 0.8;
    // Stabilne leżenie (diagnostyka): kilka punktów podparcia od dołu, a środek masy nad ich obrysem.
    const margin = field.cell * 0.5;
    b.supported = supN >= 3 && b.pos.x >= sx0 - margin && b.pos.x <= sx1 + margin && b.pos.z >= sz0 - margin && b.pos.z <= sz1 + margin;
    b.rest = nc >= 2 && slow ? b.rest + dt : 0;
    b.nc = nc;
  }

  /**
   * Podkrok solvera (patrz `substeps`): całkowanie poprzedniego podkroku, głębokość styków z drogi względnej punktów wzdłuż normalnej,
   * grawitacja i sprężyna zawiasu na podkrok, potem start impulsów od wyniku poprzedniego podkroku (ułamek WARM_START, ten sam limit co między krokami).
   * Odbicie i korekta wnikania par (`pbias`) tylko w pierwszym podkroku (odbicie liczy się z prędkości zbliżania sprzed kroku).
   */
  private substep(active: Body[], h: number): void {
    const nc = this.nContacts;
    // Głębokość po poprzednim podkroku: droga względna punktów wzdłuż normalnej, z prędkości i z pseudo-prędkości korekty wnikania
    // (całkowane w `integrate` razem; bez nich korekta z poprzedniego podkroku nie zmniejszała głębokości i następny korygował ją drugi raz).
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      const b = ct.body!, o = ct.oLive;
      let rel = this.relVel(b, o, ct).dot(ct.n);
      if (b.pv) rel += this.tmpU.copy(b.pw ?? this.tmpZero).cross(ct.rA).add(b.pv).dot(ct.n);
      if (o && o.pv) rel -= this.tmpU.copy(o.pw ?? this.tmpZero).cross(ct.rB).add(o.pv).dot(ct.n);
      ct.depth -= rel * h;
    }
    for (const b of active) this.integrate(b, h);
    for (const b of active) {
      b.v.y -= GRAVITY * h;
      if (b.joint) b.springAngle = this.jointSpring(b, b.joint, h);
    }
    this.stepDt = h;
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      const b = ct.body!;
      ct.bounce = 0;
      // Korekta wnikania pary w każdym podkroku (Baumgarte na podkrok): przy 120 Hz × 2 tyle samo przebiegów na sekundę co przy 240 Hz × 1.
      // Dawniej tylko w pierwszym podkroku, więc przy 120 Hz para rozsuwała się o połowę wolniej (przenikanie ciało–ciało, Z8).
      ct.pbias = ct.oLive && ct.depth > PENETRATION_SLOP ? Math.min(MAX_PAIR_BIAS, (PAIR_BAUMGARTE * (ct.depth - PENETRATION_SLOP)) / h) : 0;
      ct.accP = 0;
      ct.bias = ct.depth < 0 ? ct.depth / h : 0;
      const n = ct.n;
      const vn = this.relVel(b, ct.oLive, ct).dot(n);
      const an = ct.kN === Infinity ? 0 : Math.min(ct.accN * WARM_START, (Math.max(0, -vn) + WARM_CAP_G * GRAVITY * h) / ct.kN), lim = ct.mu * an;
      const a1 = Math.max(-lim, Math.min(lim, ct.accT1 * WARM_START)), a2 = Math.max(-lim, Math.min(lim, ct.accT2 * WARM_START));
      ct.accN = an; ct.accT1 = a1; ct.accT2 = a2;
    }
    this.applyWarm(active, h);
  }

  /**
   * Warm start wszystkich styków kroku (albo podkroku `dt`) naraz, z limitem **wypadkowej** na ciało: suma wektorowa impulsów startowych działających na ciało
   * nie większa niż m·(|v| + WARM_CAP_G·g·dt), czyli tyle, ile trzeba do zatrzymania bieżącego ruchu i utrzymania ciężaru przez kilka kroków (zamiar
   * limitu `WARM_CAP_G`). Dawniej limit był na każdy styk osobno, więc przy 30–90 stykach suma mogła być dziesiątki razy większa: bryła zaklinowana
   * między stykami o przeciwnych normalnych (teren nad nią, podpora nieruchoma pod nią) startowała od dużych impulsów z obu stron, a gdy zbiór styków
   * z jednej strony się zmienił, starty z drugiej nie miały przeciwwagi i solver nie zdążył ich zdjąć (ulica, 120 Hz × 2: 381 kg z 0,09 do 2,07 m/s
   * w jednym kroku, 849 J). Impulsy przeciwne znoszą się w wypadkowej, więc zaklinowana bryła w równowadze startuje od pełnego nacisku, a stos
   * (dolne ciało: grunt pcha w górę ciężarem obu, górne w dół swoim) ma wypadkową równą własnemu ciężarowi.
   */
  private applyWarm(active: Body[], dt: number): void {
    const nc = this.nContacts;
    for (const b of active) { (b.warmNet ??= new THREE.Vector3()).set(0, 0, 0); b.warmScale = 1; }
    const P = this.tmpA;
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      if (ct.accN <= 0 && ct.accT1 === 0 && ct.accT2 === 0) continue;
      P.copy(ct.n).multiplyScalar(ct.accN).addScaledVector(ct.t1, ct.accT1).addScaledVector(ct.t2, ct.accT2);
      const b = ct.body!, o = ct.oLive;
      if (!ct.fixA && b.warmNet) b.warmNet.add(P);
      if (o && !ct.fixB && o.warmNet) o.warmNet.sub(P);
    }
    for (const b of active) {
      const net = b.warmNet!.length(), cap = b.frag.mass * (b.v.length() + WARM_CAP_G * GRAVITY * dt);
      if (net > cap) b.warmScale = cap / net;
    }
    for (let c = 0; c < nc; c++) {
      const ct = this.contacts[c]!;
      if (ct.accN <= 0 && ct.accT1 === 0 && ct.accT2 === 0) continue;
      const b = ct.body!, o = ct.oLive;
      let k = 1;
      if (!ct.fixA) k = Math.min(k, b.warmScale ?? 1);
      if (o && !ct.fixB) k = Math.min(k, o.warmScale ?? 1);
      if (k < 1) { ct.accN *= k; ct.accT1 *= k; ct.accT2 *= k; ct.warm0 *= k; }
      this.applyContact(b, ct, P.copy(ct.n).multiplyScalar(ct.accN).addScaledVector(ct.t1, ct.accT1).addScaledVector(ct.t2, ct.accT2));
    }
  }

  /** Całkowanie położenia i obrotu z prędkości po solverze (krok albo podkrok `dt`), z pseudo-prędkościami korekty wnikania. */
  private integrate(b: Body, dt: number): void {
    if (b.w.lengthSq() > MAX_OMEGA * MAX_OMEGA) b.w.setLength(MAX_OMEGA);
    if (b.v.lengthSq() > MAX_SPEED * MAX_SPEED) b.v.setLength(MAX_SPEED);
    b.pos.addScaledVector(b.v, dt);
    this.physStats.moveV += b.v.length() * dt;
    // Całkowanie obrotu: q += ½ dt (w ⊗ q); pseudo-prędkości korekty wnikania (split impulse) dochodzą tylko tutaj i znikają po kroku.
    // Prędkość korekty całego ciała ograniczona jak pojedynczego styku (MAX_PAIR_BIAS, także na obwodzie przy obrocie): ciało zakleszczone między
    // stykami o przeciwnych normalnych (szczelina węższa niż ono) zbierało pseudo-impulsy bez końca (znoszące się w pędzie, ale nie w momencie),
    // obracało się skokowo w głąb terenu, a następny krok solvera rozpędzał je do 80–100 m/s (seria PG-7 w gruz ściany EU, logs/ 2026-12-22;
    // `tests/rubble-shots.test.ts`).
    if (b.pv && b.pv.lengthSq() > MAX_PAIR_BIAS * MAX_PAIR_BIAS) b.pv.setLength(MAX_PAIR_BIAS);
    if (b.pw && b.pw.lengthSq() * b.radius * b.radius > MAX_PAIR_BIAS * MAX_PAIR_BIAS) b.pw.setLength(MAX_PAIR_BIAS / Math.max(b.radius, 1e-3));
    const pw = b.pw && b.pw.lengthSq() > 0 ? this.tmpB.copy(b.w).add(b.pw) : b.w;
    if (b.pv && b.pv.lengthSq() > 0) { if (b.pv.y > 0) b.corrJ = (b.corrJ ?? 0) + b.frag.mass * GRAVITY * b.pv.y * dt; b.pos.addScaledVector(b.pv, dt); this.physStats.movePair += b.pv.length() * dt; b.pv.set(0, 0, 0); }
    this.tmpQ.set(pw.x, pw.y, pw.z, 0).multiply(b.q);
    if (b.pw) b.pw.set(0, 0, 0);
    b.q.set(b.q.x + 0.5 * dt * this.tmpQ.x, b.q.y + 0.5 * dt * this.tmpQ.y, b.q.z + 0.5 * dt * this.tmpQ.z, b.q.w + 0.5 * dt * this.tmpQ.w).normalize();
  }

  /** Opór toczenia: impuls kątowy do N·e·dt przeciw prędkości kątowej (nie odwraca obrotu, najwyżej go zatrzymuje). */
  private rollingResistance(b: Body, nc: number): void {
    let n = 0;
    for (let c = 0; c < nc; c++) n += this.contacts[this.cBase + c]!.accSum; // impulsy normalne w tym kroku (N·s, suma podkroków)
    const wl = b.w.length();
    if (n <= 0 || wl < 1e-9) return;
    const axis = this.tmpA.copy(b.w).divideScalar(wl);
    // Zmiana ω od jednostkowego impulsu kątowego wokół osi obrotu: (I⁻¹·axis)·axis.
    const k = this.invInertia(b, axis, this.tmpB).dot(axis);
    const dw = Math.min(wl, ROLLING_ARM_M * n * k);
    b.w.addScaledVector(axis, -dw);
  }

  /** Tarcie materiału o indeksie `idx` (`friction`, brak danych: `FRICTION`); pamięć podręczna po indeksie. */
  private frictionOf(idx: number): number {
    if (!this.materials || idx <= 0) return FRICTION;
    let m = this.muCache[idx];
    if (m === undefined) {
      m = this.materials.get(materialIdFromIndex(idx))?.friction ?? FRICTION;
      this.muCache[idx] = m;
    }
    return m;
  }
  /** Współczynnik tarcia pary (AF21): średnia geometryczna √(μ₁·μ₂) tarcia materiału ciała i drugiej strony styku. */
  private pairFriction(b: Body, otherIdx: number): number {
    return Math.sqrt(this.frictionOf(b.frag.materialIdx) * this.frictionOf(otherIdx));
  }
  private muCache: number[] = [];
  /** Długość bieżącego (pod)kroku solvera (s), dla prędkości docelowych kontaktów (`bias`). */
  private stepDt = 1 / DEFAULT_STEP_HZ;
  /** Długość całego kroku (s): droga próbki w przemiataniu (styki zbierane raz na krok muszą objąć wszystkie podkroki). */
  private sweepDt = 1 / DEFAULT_STEP_HZ;

  /** Nowy kontakt z puli (bez alokacji w kroku). */
  private newContact(): Contact {
    let c = this.contacts[this.nContacts];
    if (!c) {
      c = { p: new THREE.Vector3(), rA: new THREE.Vector3(), rB: new THREE.Vector3(), n: new THREE.Vector3(), t1: new THREE.Vector3(), t2: new THREE.Vector3(), other: null, oLive: null, depth: 0, kN: 1, kT1: 1, kT2: 1, bounce: 0, bias: 0, pbias: 0, rev: false, accP: 0, fixA: false, fixB: false, warm0: 0, closing: 0, accN: 0, accSum: 0, accT1: 0, accT2: 0, mu: FRICTION, body: null, key: 0, J: new Float64Array(36) };
      this.contacts.push(c);
    }
    this.nContacts++;
    return c;
  }

  /** Odwrotność masy efektywnej ciała w punkcie `r` wzdłuż kierunku `d`: 1/m + (I⁻¹(r×d) × r)·d. */
  private invEff(b: Body, r: THREE.Vector3, d: THREE.Vector3): number {
    const rn = this.tmpS.copy(r).cross(d);
    return b.invMass + this.invInertia(b, rn, this.tmpT).cross(r).dot(d);
  }

  /** Prędkość punktu ciała `b` (r od środka masy). */
  private pointVel(b: Body, r: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(b.w).cross(r).add(b.v);
  }

  /** Wypełnia pola kontaktu poza położeniem i normalną: masy efektywne, styczne i prędkość odbicia (z prędkości przed solverem). */
  private finishContact(b: Body, c: Contact): void {
    const n = c.n;
    const o = c.other && !c.other.asleep && !c.other.meshPending ? c.other : null; // uśpiony (albo czekający na siatkę) kawałek traktujemy jak nieruchomy
    c.oLive = o;
    if (Math.abs(n.x) < 0.9) c.t1.set(1, 0, 0);
    else c.t1.set(0, 1, 0);
    c.t1.cross(n).normalize();
    c.t2.copy(n).cross(c.t1);
    const oB = o && !c.fixB ? o : null;
    c.kN = (c.fixA ? 0 : this.invEff(b, c.rA, n)) + (oB ? this.invEff(oB, c.rB, n) : 0);
    c.kT1 = (c.fixA ? 0 : this.invEff(b, c.rA, c.t1)) + (oB ? this.invEff(oB, c.rB, c.t1) : 0);
    c.kT2 = (c.fixA ? 0 : this.invEff(b, c.rA, c.t2)) + (oB ? this.invEff(oB, c.rB, c.t2) : 0);
    if (c.kN <= 0) { c.kN = c.kT1 = c.kT2 = Infinity; } // obie strony nieruchome w tym styku (np. górne ciało uśpione): styk nic nie robi
    const vp = this.pointVel(b, c.rA, this.tmpU);
    if (o) vp.sub(this.pointVel(o, c.rB, this.tmpS));
    const vn = vp.dot(n);
    const dt = this.stepDt;
    if (c.depth < 0) {
      // Szczelina: zbliżenie dozwolone do jej zamknięcia w tym kroku; odbicie dopiero przy faktycznym styku (następny krok).
      c.bounce = 0;
      c.pbias = 0;
      c.bias = c.depth / dt;
      // Udar liczy się w kroku, w którym szczelina się zamyka (kontakt wyprzedzający zatrzyma ciało na powierzchni, więc w następnym kroku
      // prędkość zbliżania byłaby już zerowa i udar by przepadł).
      // Szczelina zamyka się w tym kroku (w którymkolwiek podkroku). Prędkość zbliżania w chwili styku t_c = szczelina / prędkość: vn zawiera już
      // grawitację z pierwszego (pod)kroku h, więc dokładamy (albo odejmujemy) g_n·(t_c − h). Bez tego udar zależał od kroku: przy 120 Hz × 2
      // podkroki energia spadku bloku była o 1,8% mniejsza niż przy 240 Hz (styk w drugim podkroku liczony z prędkością o g·h mniejszą).
      if (-vn * this.sweepDt >= -c.depth && vn < 0) {
        const tc = c.depth / vn, gN = o && !c.fixB ? 0 : GRAVITY * n.y;
        c.closing = Math.max(0, -vn + gN * (tc - dt));
      } else c.closing = 0;
    } else {
      c.bounce = vn < -BOUNCE_SPEED ? -RESTITUTION * vn : 0;
      c.bias = 0;
      c.pbias = o && c.depth > PENETRATION_SLOP ? Math.min(MAX_PAIR_BIAS, (PAIR_BAUMGARTE * (c.depth - PENETRATION_SLOP)) / dt) : 0;
      c.closing = Math.max(0, -vn);
    }
    c.accN = 0;
    c.accSum = 0;
    c.accP = 0;
    c.accT1 = 0;
    c.accT2 = 0;
    c.warm0 = 0;
    // Warm start: impuls tego samego kontaktu z poprzedniego kroku (ułamek WARM_START), przycięty do stożka tarcia. Tarcie jest zapamiętane
    // jako wektor w świecie i rzutowane na bieżące osie styczne. Dawniej zapamiętane były dwie liczby w osiach t1, t2, a te wyznacza normalna
    // (iloczyn z osią x albo y, przełączany przy |nₓ| = 0,9): przy lekko zmiennej normalnej stary impuls tarcia pchał w inną stronę niż ten,
    // który zatrzymał ciało, a przy przełączeniu osi o 90° w bok. Sterta gruzu pełzła wtedy po 1–3 cm/s i nie zasypiała (lochy, 4 × TBG-7V:
    // fizyka w tempie 7% przy 110 ciałach w ruchu; tools/streetsim.ts SCENE=dungeon: bez tarcia w warm starcie wszystko śpi po 9 s).
    const w0 = this.warm.get(c.key);
    if (w0 && vn < BOUNCE_SPEED) {
      // Limit: impuls startowy nie większy niż potrzebny do zatrzymania bieżącego zbliżania i utrzymania ciężaru przez kilka kroków.
      // Bez niego ciało zakleszczone między terenem a nieruchomym kawałkiem zbierało impuls krok po kroku (46 → 253 tys. N·s)
      // i wyskakiwało z 30 m/s (PG-7 w domek: ciała do 80–100 m/s i 800 rad/s).
      const an = Math.min(w0[0] * WARM_START, (Math.max(0, -vn) + WARM_CAP_G * GRAVITY * dt) / c.kN), lim = c.mu * an;
      const sg = c.rev ? -WARM_START : WARM_START;
      const wt1 = (w0[1] * c.t1.x + w0[2] * c.t1.y + w0[3] * c.t1.z) * sg, wt2 = (w0[1] * c.t2.x + w0[2] * c.t2.y + w0[3] * c.t2.z) * sg;
      const a1 = Math.max(-lim, Math.min(lim, wt1)), a2 = Math.max(-lim, Math.min(lim, wt2));
      c.accN = an; c.accT1 = a1; c.accT2 = a2; c.warm0 = an;
      // Stosowane razem dla wszystkich styków po przygotowaniu kroku (`applyWarm`), z limitem wypadkowej na ciało.
    }
  }

  /** Próbki do świata macierzą obrotu (raz na ciało i krok) zamiast kwaternionu na próbkę: ten sam obrót, kilka razy taniej. Zapamiętuje obrót i zestaw próbek. */
  private worldSamples(b: Body): void {
    const m = rotMat(b.q, this.rotA);
    const S = b.samples, W = b.world;
    for (let i = 0; i < S.length; i++) {
      const s = S[i]!, w = W[i]!;
      const x = s.x, y = s.y, z = s.z;
      w.x = m[0]! * x + m[1]! * y + m[2]! * z;
      w.y = m[3]! * x + m[4]! * y + m[5]! * z;
      w.z = m[6]! * x + m[7]! * y + m[8]! * z;
    }
    (b.worldQ ??= new THREE.Quaternion()).copy(b.q);
    b.worldFor = b.world;
  }

  /** Punkt trafienia ostatniego `sweepHit` (układ pola). */
  private sweepHitP = new THREE.Vector3();
  /**
   * Pierwsze wejście odcinka (x, y, z) → (x + dx, y + dy, z + dz) w materiał pola (gęstość ≥ ISO): ułamek drogi 0..1 albo −1 (bez trafienia).
   * Krok marszu SWEEP_STEP_CELLS komórki, potem SWEEP_BISECT podziałów; punkt w `sweepHitP` (środek ostatniego przedziału).
   */
  private sweepHit(field: DensityField, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const n = Math.max(1, Math.ceil(len / (SWEEP_STEP_CELLS * field.cell)));
    let t0 = 0;
    for (let k = 1; k <= n; k++) {
      const t1 = k / n;
      if (field.sample(x + dx * t1, y + dy * t1, z + dz * t1) >= ISO) {
        let lo = t0, hi = t1;
        for (let it = 0; it < SWEEP_BISECT; it++) {
          const tm = 0.5 * (lo + hi);
          if (field.sample(x + dx * tm, y + dy * tm, z + dz * tm) >= ISO) hi = tm;
          else lo = tm;
        }
        const tm = 0.5 * (lo + hi);
        this.sweepHitP.set(x + dx * tm, y + dy * tm, z + dz * tm);
        return tm;
      }
      t0 = t1;
    }
    return -1;
  }

  /** Kontakty punktów powierzchni ciała z polem gęstości świata. */
  private gatherTerrain(b: Body, jt: Joint | null, field: DensityField): void {
    const n = b.samples.length;
    // Przemiatanie drogi próbek w kroku (SWEEP_STEP_CELLS) tylko dla ciała, którego najszybszy punkt przejdzie w kroku dalej niż szczelina wyprzedzająca.
    const dt = this.sweepDt, gapM = SPECULATIVE_D * field.cell * 1.5;
    const sweep = (b.v.length() + b.w.length() * b.radius) * dt > gapM;
    for (let i = 0; i < n; i++) {
      const r = b.world[i]!;
      const p = this.tmpP.copy(r).add(b.pos);
      if (jt && jt.ignore[i]) {
        const dx = p.x - jt.restW[i * 3]!, dy = p.y - jt.restW[i * 3 + 1]!, dz = p.z - jt.restW[i * 3 + 2]!;
        if (dx * dx + dy * dy + dz * dz < 9 * field.cell * field.cell) continue;
        jt.ignore[i] = 0;
      }
      const d = field.sample(p.x, p.y, p.z);
      let depth: number;
      let swept = -1, sdx = 0, sdy = 0, sdz = 0;
      const nrm = this.tmpN;
      // Próbka gęsta (ponad COARSE_SAMPLES), która w poprzednim kroku niosła nacisk (impuls w `warm`), trzyma styk jak rzadka: ze szczeliną wyprzedzającą,
      // dopóki się nie oderwie. Bez tego ciało podparte tylko próbkami gęstymi (belka gruzu oparta krawędzią) traciło styk w kroku po wypchnięciu,
      // spadało swobodnie o g·dt i wbijało się znowu: drganie z prędkością rosnącą z krokiem (lochy, 120 Hz: 15–20 cm/s, ponad CALM_SPEED, gruz nie zasypiał).
      const dense = i >= COARSE_SAMPLES && !this.warm.has(terrainContactKey(b.id, i));
      if (d < (dense ? ISO + DENSE_SAMPLE_D : ISO - SPECULATIVE_D)) {
        if (!sweep || dense) continue;
        // Droga próbki w kroku (v + ω × r)·dt; trafienie w materiał = kontakt wyprzedzający ze szczeliną wzdłuż normalnej powierzchni.
        const w = b.w;
        const ddx = (b.v.x + w.y * r.z - w.z * r.y) * dt, ddy = (b.v.y + w.z * r.x - w.x * r.z) * dt, ddz = (b.v.z + w.x * r.y - w.y * r.x) * dt;
        if (ddx * ddx + ddy * ddy + ddz * ddz <= gapM * gapM) continue;
        const t = this.sweepHit(field, p.x, p.y, p.z, ddx, ddy, ddz);
        if (t < 0) continue;
        const h = this.sweepHitP;
        const g = field.gradient(h.x, h.y, h.z);
        nrm.set(-g[0], -g[1], -g[2]);
        if (nrm.lengthSq() < 1e-8) continue;
        // Normalna w punkcie wejścia na powierzchnię wskazuje stronę, z której próbka przyszła: bez odwracania (reguła z `r` dotyczy próbek w materiale).
        nrm.normalize();
        const into = -(nrm.x * ddx + nrm.y * ddy + nrm.z * ddz);
        if (into <= 0) continue;
        depth = -t * into;
        swept = t; sdx = ddx; sdy = ddy; sdz = ddz;
      } else {
      const g = field.gradient(p.x, p.y, p.z);
      nrm.set(-g[0], -g[1], -g[2]);
      if (nrm.lengthSq() < 1e-8) {
        // Głęboko we wnętrzu (bez gradientu): wypychamy w górę, chyba że próbka leży w górnej części ciała (ta sama reguła co odwracanie normalnej
        // niżej): wtedy w dół, ku środkowi masy. Stałe „w górę” przepychało kawałek ściany, którego wierzch tkwił w stropie, przez cały strop
        // (lewitacja przez dach). Normalne poziome dla próbek z boku ciała zakopanego w gruzie walczyły z pionowymi i rozpędzały je (PG-7 w domek).
        if (r.y > 0.3 * r.length()) nrm.set(0, -1, 0);
        else nrm.set(0, 1, 0);
        depth = field.cell;
        b.deepStepT = (b.deepStepT ?? 0) + 1; // próbka w pełni wewnątrz terenu (diagnostyka przenikania)
      } else {
        nrm.normalize();
        depth = (Math.min(d, 1) - ISO) * field.cell * 1.5;
        // Cienka płyta (1 komórka): próbka w jej dolnej połowie dostaje z gradientu normalną w dół i wciągałaby bryłę głębiej.
        // Normalna świata musi przeciwdziałać kierunkowi „na zewnątrz” próbki (od środka masy), inaczej ją odwracamy.
        // Dotyczy tylko normalnej z gradientu: głęboko we wnętrzu (bez gradientu) wypychamy w górę, także górną powierzchnią ciała.
        if (nrm.dot(r) > 0.3 * r.length()) nrm.negate();
      }
      }
      const c = this.newContact();
      c.p.copy(p);
      // Styk z przemiatania: punkt styku tam, gdzie próbka dojdzie do powierzchni (podpora, udar, nacisk); ramię momentu `rA` zostaje próbką.
      if (swept >= 0) c.p.set(p.x + sdx * swept, p.y + sdy * swept, p.z + sdz * swept);
      c.rA.copy(r);
      c.n.copy(nrm);
      c.other = null;
      c.rev = false;
      c.fixA = false;
      c.fixB = false;
      c.depth = depth;
      c.body = b;
      c.key = terrainContactKey(b.id, i);
      const mi = Math.min(field.nx - 1, Math.max(0, Math.round(p.x / field.cell))), mj = Math.min(field.ny - 1, Math.max(0, Math.round(p.y / field.cell))), mk = Math.min(field.nz - 1, Math.max(0, Math.round(p.z / field.cell)));
      c.mu = this.pairFriction(b, field.material[field.idx(mi, mj, mk)]!);
      this.finishContact(b, c);
    }
  }

  /**
   * Kontakty z innymi ciałami: próbki `b` sprawdzamy w polu gęstości drugiego ciała (jego układ lokalny), więc kawałki
   * zderzają się tym samym mechanizmem co z terenem. Drugie ciało przejmuje swoją część impulsu (masa, bezwładność).
   */
  /**
   * Faza szeroka par (sortowanie po osi x): dla każdego ciała przedział x, poza którym żadne inne ciało nie przejdzie testu zasięgu pary
   * w `gatherBodies` (promienie + 5 cm + droga przemiatania z ograniczeniem prędkości z góry: |v| + g·dt, |ω|·(r + największy promień)).
   * `gatherBodies` przegląda tylko ciała z nakładającym się przedziałem, w kolejności `bodies` (ta sama kolejność styków, więc wynik solvera
   * bez zmian), zamiast wszystkich par aktywne × wszystkie (300 ciał: połowa czasu zbierania styków szła na odrzucanie dalekich par).
   * Zawias i lina zmieniają prędkość w przygotowaniu kroku (sprężyna, zwolnienie), więc są kandydatami zawsze.
   */
  private buildBroad(dt: number): void {
    const B = this.bodies, N = B.length;
    if (this.bpLo.length < N) { const c = Math.max(N, 2 * this.bpLo.length); this.bpLo = new Float64Array(c); this.bpHi = new Float64Array(c); this.bpY = new Float64Array(c); this.bpZ = new Float64Array(c); this.bpHe = new Float64Array(c); this.bpOrder = new Int32Array(c); this.bpCand = new Int32Array(c); }
    let rMax = 0;
    for (let i = 0; i < N; i++) rMax = Math.max(rMax, B[i]!.radius);
    this.bpRMax = rMax;
    this.bpAlways.length = 0;
    let n = 0;
    for (let i = 0; i < N; i++) {
      const o = B[i]!;
      if (o.joint || o.tether) { this.bpAlways.push(i); continue; }
      const mov = !o.asleep && !o.meshPending;
      const he = o.radius + 0.025 + (mov ? (o.v.length() + GRAVITY * dt + o.w.length() * (o.radius + rMax)) * dt * 1.01 : 0);
      this.bpLo[i] = o.pos.x - he; this.bpHi[i] = o.pos.x + he; this.bpY[i] = o.pos.y; this.bpZ[i] = o.pos.z; this.bpHe[i] = he;
      this.bpOrder[n++] = i;
    }
    const lo = this.bpLo;
    const ord = this.bpOrder.subarray(0, n);
    ord.sort((a, b) => lo[a]! - lo[b]!);
    this.bpN = n; this.bpBodies = N; this.bpMaxHe = 0;
    for (let k = 0; k < n; k++) { const i = ord[k]!; this.bpMaxHe = Math.max(this.bpMaxHe, this.bpHi[i]! - lo[i]!); }
  }
  private bpLo = new Float64Array(0);
  private bpHi = new Float64Array(0);
  /** Środek (y, z) i pół-wymiar przedziału ciała: te same przedziały w osiach y i z odrzucają pary nakładające się tylko w x (stos rozciągnięty wzdłuż x). */
  private bpY = new Float64Array(0);
  private bpZ = new Float64Array(0);
  private bpHe = new Float64Array(0);
  private bpOrder = new Int32Array(0);
  private bpCand = new Int32Array(0);
  private bpAlways: number[] = [];
  private bpN = 0;
  private bpBodies = -1;
  private bpRMax = 0;
  private bpMaxHe = 0;
  /** Faza szeroka par (`buildBroad`); wyłączenie do porównań (ten sam wynik, przegląd wszystkich par). */
  broadPhase = true;

  /** Kandydaci na parę z ciałem `b` (indeksy `bodies` rosnąco) albo null, gdy faza szeroka nieaktualna (przegląd wszystkich). */
  private broadCand(b: Body): Int32Array | null {
    const B = this.bodies;
    if (!this.broadPhase || this.bpBodies !== B.length) return null;
    const dt = this.sweepDt;
    const he = b.radius + 0.025 + (b.v.length() + b.w.length() * b.radius) * dt * 1.01;
    const xl = b.pos.x - he, xh = b.pos.x + he;
    const lo = this.bpLo, hi = this.bpHi, ord = this.bpOrder, cand = this.bpCand;
    // Pierwszy w kolejności z lo ≥ xl − największy przedział (wcześniejsze kończą się przed xl).
    let a = 0, z = this.bpN;
    const from = xl - this.bpMaxHe;
    while (a < z) { const m = (a + z) >> 1; if (lo[ord[m]!]! < from) a = m + 1; else z = m; }
    let n = 0;
    for (let k = a; k < this.bpN; k++) {
      const i = ord[k]!;
      if (lo[i]! > xh) break;
      if (hi[i]! >= xl && Math.abs(this.bpY[i]! - b.pos.y) <= he + this.bpHe[i]! && Math.abs(this.bpZ[i]! - b.pos.z) <= he + this.bpHe[i]!) cand[n++] = i;
    }
    for (const i of this.bpAlways) cand[n++] = i;
    const out = cand.subarray(0, n);
    out.sort();
    return out;
  }

  private gatherBodies(b: Body): void {
    const bc = this.broadCand(b);
    const nB = bc ? bc.length : this.bodies.length;
    for (let q = 0; q < nB; q++) {
      const o = this.bodies[bc ? bc[q]! : q]!;
      if (o === b) continue;
      this.pairSamples(b, o, false);
      // Uśpione (albo czekające na siatkę) drugie ciało nie zbiera styków własnymi próbkami, więc jego próbki w polu `b` sprawdzamy tutaj
      // (styk należy do `b`, normalna odwrócona). Bez tego podpora z narożnika sąsiada wbitego w ścianę ciała znikała w chwili, gdy sąsiad
      // zasypiał: ciało opadało, budziło sąsiada dotykiem, a sterta gruzu pełzła i nie zasypiała (Z8, `tools/settle.ts`).
      // Także ciało obudzone w tym kroku: rusza od następnego, więc teraz nie zbiera styków własnymi próbkami (bez tego leżące na nim ciało
      // traciło podporę na jeden krok i spadało o g·dt, co budziło kolejnych sąsiadów).
      if (o.asleep || o.meshPending || this.wokeNow.has(o)) {
        // Próbki w świecie uśpionego ciała pochodzą z jego ostatniego kroku; ciało nigdy nie liczone (albo obrócone poza krokiem) liczymy teraz.
        if (o.worldFor !== o.world || !o.worldQ!.equals(o.q)) this.worldSamples(o);
        this.pairSamples(o, b, true);
      }
    }
  }

  /**
   * Próbki ciała `b` w polu ciała `o`: styki pary. `rev` = próbki uśpionego `b` w polu ruchomego `o`; styk należy wtedy do `o`
   * (`pairContactRev` odwraca strony), a `b` jest w nim nieruchome.
   */
  private pairSamples(b: Body, o: Body, rev: boolean): void {
    const dx = b.pos.x - o.pos.x, dy = b.pos.y - o.pos.y, dz = b.pos.z - o.pos.z;
    // Przemiatanie (SWEEP_STEP_CELLS): gdy względny ruch punktów pary w kroku przekracza szczelinę wyprzedzającą, próbki sprawdzamy wzdłuż drogi
    // względem drugiego ciała, a zasięg kandydatów rośnie o tę drogę. Uśpione albo czekające na siatkę drugie ciało jest nieruchome.
    const dt = this.sweepDt, gapM = SPECULATIVE_D * o.frag.field.cell * 1.5;
    const oMov = !o.asleep && !o.meshPending;
    const swL = (Math.hypot(b.v.x - (oMov ? o.v.x : 0), b.v.y - (oMov ? o.v.y : 0), b.v.z - (oMov ? o.v.z : 0)) + b.w.length() * b.radius + (oMov ? o.w.length() * (o.radius + b.radius) : 0)) * dt;
    const sweep = swL > gapM;
    const rr = b.radius + o.radius + 0.05 + (sweep ? swL : 0);
    if (dx * dx + dy * dy + dz * dz > rr * rr) return;
    this.physStats.pairsNear++;
    // Ruchome ciało w zasięgu uśpionego budzi je na następny krok: uśpione nie sprawdza własnymi próbkami kontaktu, a rzadkie próbki dużego
    // ciała (co ok. 10 cm) mogły minąć cegłę, która wtedy przenikała przez płytę.
    if (o.asleep && !o.joint && (b.v.lengthSq() > WAKE_SPEED * WAKE_SPEED || b.w.lengthSq() * b.radius * b.radius > WAKE_SPEED * WAKE_SPEED) && this.samplesTouch(o, b, WAKE_SPEED)) { this.toWake.push(o); this.touchWhy.set(o, `dotyk #${b.id} v ${b.v.length().toFixed(2)} m/s ω ${b.w.length().toFixed(2)}`); }
    const field = o.frag.field;
    const cl = o.frag.comLocal;
    // Obrót świat → układ drugiego ciała (transpozycja jego macierzy obrotu), raz na parę: próbki odrzucane przez obwiednię bryły
    // (zdecydowana większość) nie przechodzą już przez obiekty Vector3 i kwaternion.
    const m = rotMat(o.q, this.rotB);
    const box = this.solidBox(o);
    const b0 = box[0]! - cl.x, b1 = box[1]! - cl.y, b2 = box[2]! - cl.z, b3 = box[3]! - cl.x, b4 = box[4]! - cl.y, b5 = box[5]! - cl.z;
    // Bryła drugiego ciała leży w kuli o promieniu jego próbek powierzchni + 2 komórki: próbki dalej od jego środka masy odrzucamy bez obrotu do jego układu.
    const reach = o.radius + 2 * field.cell + (sweep ? swL : 0), reach2 = reach * reach;
    // Z innym ciałem tylko rzadki zestaw (`COARSE_SAMPLES`): przenikanie w drugą stronę sprawdzają próbki drugiego ciała (mała bryła ma je gęste
    // względem swojego rozmiaru), a gęste próbki dużego ciała przy każdym pobliskim gruzie kosztowały 4× więcej (płyta 4096 próbek na 30 cegłach).
    const nS = Math.min(b.samples.length, COARSE_SAMPLES);
    // Kandydaci: próbki z kubełków, których pudełko (układ lokalny `b`) leży w zasięgu środka drugiego ciała; rosnąco, więc styki powstają
    // w tej samej kolejności co przy przeglądzie wszystkich próbek (wynik solvera od niej zależy). Dalej ten sam test zasięgu co dawniej.
    const cand = this.pairCand;
    let nCand = 0;
    {
      if (b.pairIdxFor !== b.samples) { b.pairIdx = pairBuckets(b.samples, nS); b.pairIdxFor = b.samples; }
      const PB = b.pairIdx!;
      const mb = rotMat(b.q, this.rotC);
      const cx = -(mb[0]! * dx + mb[3]! * dy + mb[6]! * dz), cy = -(mb[1]! * dx + mb[4]! * dy + mb[7]! * dz), cz = -(mb[2]! * dx + mb[5]! * dy + mb[8]! * dz);
      const rm = reach + BUCKET_MARGIN_M, rm2 = rm * rm;
      // Drugi test kubełka: jego pudełko przeniesione do układu `o` (obrót R = Rₒᵀ·R_b, przesunięcie Rₒᵀ·d; pół-wymiary przez |R|) musi sięgać
      // obwiedni bryły `o` (`solidBox`), poszerzonej o drogę przemiatania. Próbka poza tą obwiednią i tak odpada (`outside`, a przy przemiataniu
      // jej droga w kroku nie dochodzi do bryły), więc wynik jest ten sam co do bitu; odpada za to większość kandydatów z testu kuli wokół `o`,
      // który dla bryły wydłużonej albo płaskiej obejmuje dużo pustego miejsca (stos 300 brył: 32 kandydatów na parę, 2,6 w obwiedni).
      const R00 = m[0]! * mb[0]! + m[3]! * mb[3]! + m[6]! * mb[6]!, R01 = m[0]! * mb[1]! + m[3]! * mb[4]! + m[6]! * mb[7]!, R02 = m[0]! * mb[2]! + m[3]! * mb[5]! + m[6]! * mb[8]!;
      const R10 = m[1]! * mb[0]! + m[4]! * mb[3]! + m[7]! * mb[6]!, R11 = m[1]! * mb[1]! + m[4]! * mb[4]! + m[7]! * mb[7]!, R12 = m[1]! * mb[2]! + m[4]! * mb[5]! + m[7]! * mb[8]!;
      const R20 = m[2]! * mb[0]! + m[5]! * mb[3]! + m[8]! * mb[6]!, R21 = m[2]! * mb[1]! + m[5]! * mb[4]! + m[8]! * mb[7]!, R22 = m[2]! * mb[2]! + m[5]! * mb[5]! + m[8]! * mb[8]!;
      const tx = m[0]! * dx + m[3]! * dy + m[6]! * dz, ty = m[1]! * dx + m[4]! * dy + m[7]! * dz, tz = m[2]! * dx + m[5]! * dy + m[8]! * dz;
      const pad = (sweep ? swL : 0) + BUCKET_MARGIN_M;
      const ox0 = b0 - pad, oy0 = b1 - pad, oz0 = b2 - pad, ox1 = b3 + pad, oy1 = b4 + pad, oz1 = b5 + pad;
      // Najpierw cała obwiednia próbek `b` względem obwiedni `o` w obu układach (6 osi rozdzielających): pary bez żadnego kandydata (połowa par
      // w stosie) odpadają bez przeglądu kubełków. Test zawiera test kubełków (te są wewnątrz obwiedni), więc wynik jest ten sam.
      const A = PB.all;
      const ahx = 0.5 * (A[3]! - A[0]!), ahy = 0.5 * (A[4]! - A[1]!), ahz = 0.5 * (A[5]! - A[2]!), acx = A[0]! + ahx, acy = A[1]! + ahy, acz = A[2]! + ahz;
      const aR0 = Math.abs(R00), aR1 = Math.abs(R01), aR2 = Math.abs(R02), aR3 = Math.abs(R10), aR4 = Math.abs(R11), aR5 = Math.abs(R12), aR6 = Math.abs(R20), aR7 = Math.abs(R21), aR8 = Math.abs(R22);
      const ux = R00 * acx + R01 * acy + R02 * acz + tx, uy = R10 * acx + R11 * acy + R12 * acz + ty, uz = R20 * acx + R21 * acy + R22 * acz + tz;
      const ex0 = aR0 * ahx + aR1 * ahy + aR2 * ahz, ey0 = aR3 * ahx + aR4 * ahy + aR5 * ahz, ez0 = aR6 * ahx + aR7 * ahy + aR8 * ahz;
      let sep = ux - ex0 > ox1 || ux + ex0 < ox0 || uy - ey0 > oy1 || uy + ey0 < oy0 || uz - ez0 > oz1 || uz + ez0 < oz0;
      if (!sep) {
        // Obwiednia `o` (poszerzona) w układzie `b`: środek Rᵀ·(c − t), pół-wymiary |Rᵀ|·h.
        const ohx = 0.5 * (ox1 - ox0), ohy = 0.5 * (oy1 - oy0), ohz = 0.5 * (oz1 - oz0), ocx = ox0 + ohx - tx, ocy = oy0 + ohy - ty, ocz = oz0 + ohz - tz;
        const vx = R00 * ocx + R10 * ocy + R20 * ocz, vy = R01 * ocx + R11 * ocy + R21 * ocz, vz = R02 * ocx + R12 * ocy + R22 * ocz;
        const fx = aR0 * ohx + aR3 * ohy + aR6 * ohz, fy = aR1 * ohx + aR4 * ohy + aR7 * ohz, fz = aR2 * ohx + aR5 * ohy + aR8 * ohz;
        const m2 = BUCKET_MARGIN_M;
        sep = vx - fx > A[3]! + m2 || vx + fx < A[0]! - m2 || vy - fy > A[4]! + m2 || vy + fy < A[1]! - m2 || vz - fz > A[5]! + m2 || vz + fz < A[2]! - m2;
      }
      let sorted = true, last = -1;
      if (!sep) for (let k = 0; k < PB.n; k++) {
        const q = 6 * k;
        const qx = cx < PB.box[q]! ? PB.box[q]! - cx : cx > PB.box[q + 3]! ? cx - PB.box[q + 3]! : 0;
        const qy = cy < PB.box[q + 1]! ? PB.box[q + 1]! - cy : cy > PB.box[q + 4]! ? cy - PB.box[q + 4]! : 0;
        const qz = cz < PB.box[q + 2]! ? PB.box[q + 2]! - cz : cz > PB.box[q + 5]! ? cz - PB.box[q + 5]! : 0;
        if (qx * qx + qy * qy + qz * qz > rm2) continue;
        const hx = 0.5 * (PB.box[q + 3]! - PB.box[q]!), hy = 0.5 * (PB.box[q + 4]! - PB.box[q + 1]!), hz = 0.5 * (PB.box[q + 5]! - PB.box[q + 2]!);
        const sx = PB.box[q]! + hx, sy = PB.box[q + 1]! + hy, sz = PB.box[q + 2]! + hz;
        const lcx = R00 * sx + R01 * sy + R02 * sz + tx, ex = Math.abs(R00) * hx + Math.abs(R01) * hy + Math.abs(R02) * hz;
        if (lcx - ex > ox1 || lcx + ex < ox0) continue;
        const lcy = R10 * sx + R11 * sy + R12 * sz + ty, ey = Math.abs(R10) * hx + Math.abs(R11) * hy + Math.abs(R12) * hz;
        if (lcy - ey > oy1 || lcy + ey < oy0) continue;
        const lcz = R20 * sx + R21 * sy + R22 * sz + tz, ez = Math.abs(R20) * hx + Math.abs(R21) * hy + Math.abs(R22) * hz;
        if (lcz - ez > oz1 || lcz + ez < oz0) continue;
        for (let j = PB.start[k]!; j < PB.start[k + 1]!; j++) { const i = PB.members[j]!; if (i < last) sorted = false; last = i; cand[nCand++] = i; }
      }
      // Zwykle kilka–kilkadziesiąt próbek w prawie rosnących odcinkach: wstawianie w miejscu zamiast nowego widoku tablicy i `sort` na każdą parę.
      if (!sorted) {
        if (nCand > 96) cand.subarray(0, nCand).sort();
        else for (let u = 1; u < nCand; u++) {
          const v = cand[u]!;
          let w = u - 1;
          while (w >= 0 && cand[w]! > v) { cand[w + 1] = cand[w]!; w--; }
          cand[w + 1] = v;
        }
      }
    }
    for (let ci = 0; ci < nCand; ci++) {
      const i = cand[ci]!;
      const r = b.world[i]!;
      const ex = r.x + dx, ey = r.y + dy, ez = r.z + dz;
      if (ex * ex + ey * ey + ez * ez > reach2) continue;
      this.physStats.pairSamples++;
      const lx = m[0]! * ex + m[3]! * ey + m[6]! * ez, ly = m[1]! * ex + m[4]! * ey + m[7]! * ez, lz = m[2]! * ex + m[5]! * ey + m[8]! * ez;
      const outside = lx < b0 || ly < b1 || lz < b2 || lx > b3 || ly > b4 || lz > b5; // poza bryłą: gęstość < ISO
      if (outside && !sweep) continue;
      const p = this.tmpP.copy(r).add(b.pos);
      const lp = this.tmpR.set(lx, ly, lz);
      const fx = lx + cl.x, fy = ly + cl.y, fz = lz + cl.z;
      const d = outside ? 0 : field.sample(fx, fy, fz);
      const nrm = this.tmpN;
      const own = this.ownNormal(b, i);
      let depth: number;
      let pSwept = false;
      if (d < ISO - SPECULATIVE_D) {
        if (!sweep || !this.sweepPair(b, o, oMov, r, ex, ey, ez, m, dt, gapM, box, cl, field, lx, ly, lz)) continue;
        // Kontakt wyprzedzający z przemiatania: normalna z powierzchni drugiego ciała (świat), szczelina wzdłuż niej.
        // Normalna w punkcie wejścia na powierzchnię `o` wskazuje stronę, z której próbka przyszła: bez reguły odwracania z normalnej własnej
        // (ta dotyczy próbek już w materiale; tu odwrócona normalna wpychała ciało w sąsiada: ulica, duża bryła w sąsiedzie do 12 s).
        nrm.copy(this.sweepN);
        const into = -nrm.dot(this.sweepD);
        if (into <= 0) continue;
        depth = -this.sweepT * into;
        pSwept = true;
      } else {
      const g = field.gradient(fx, fy, fz);
      nrm.set(-g[0], -g[1], -g[2]);
      // Normalna powierzchni własnej bryły w tej próbce (na zewnątrz, w świecie): strona, z której próbka weszła w drugie ciało.
      const noGrad = nrm.lengthSq() < 1e-8;
      if (noGrad || (d >= OWN_NORMAL_DENSITY && own)) {
        // Bez gradientu albo próbka głęboko w materiale (`OWN_NORMAL_DENSITY`): próbka wraca tam, skąd weszła, czyli przeciw
        // normalnej własnej powierzchni. Przy nasyceniu gradient z próbek o pół komórki obok wskazuje którąś z pobliskich powierzchni
        // (w cienkiej części raz jedną, raz drugą): dwa kawałki zachodzące na siebie o 2 cm obracały się w miejscu z ω ok. 2,5 rad/s
        // (`tools/settle.ts`, ziarno 19). Dawniej: od środka masy drugiego ciała, co w bryle wklęsłej (otwór, wnęka) albo przy belce
        // wsuniętej w długą ścianę pchało próbkę wzdłuż ściany przez jej materiał (ulica, OG-7V: 42 cm w 2,5 s, sterta bez końca w ruchu).
        if (own) nrm.copy(own).negate();
        else {
          nrm.copy(lp).applyQuaternion(o.q);
          if (nrm.lengthSq() < 1e-12) nrm.set(0, 1, 0);
        }
        nrm.normalize();
        if (noGrad) {
          depth = field.cell;
          if (!rev) { b.deepStepB = (b.deepStepB ?? 0) + 1; b.deepOther = o.id; } // próbka w pełni wewnątrz drugiego ciała (diagnostyka przenikania)
        } else depth = (Math.min(d, 1) - ISO) * field.cell * 1.5;
      } else {
        nrm.normalize().applyQuaternion(o.q);
        depth = (Math.min(d, 1) - ISO) * field.cell * 1.5;
        // Normalna ma wskazywać od drugiego ciała. Gradient pola gęstości wskazuje najbliższą powierzchnię drugiego ciała, a w cienkiej płycie
        // za jej środkiem tę po przeciwnej stronie (przez płytę). Rozstrzyga strona wejścia próbki: normalna zgodna z własną normalną
        // powierzchni (w stronę drugiego ciała) jest odwracana. Dawniej rozstrzygał kierunek do środka masy drugiego ciała, a to odwraca
        // poprawną normalną przy krawędzi otworu i we wnęce (styk wskazuje wtedy do środka masy): próbkę wpychało głębiej.
        if (own) {
          const od = nrm.dot(own);
          if (od > 0.3) nrm.negate();
          else if (od >= -0.3) {
            // Własna normalna prawie prostopadła do gradientu (krawędź próbki wsunięta w cienką część sąsiada, przy jej płaszczyźnie środkowej):
            // strony nie rozstrzyga. Wtedy strona z poprzedniego kroku tego styku (próbka weszła z jednej strony i z niej wraca); bez tego
            // gradient zmieniał zwrot co krok, a dwa kawałki pchały się na przemian w obie strony (`tools/settle.ts`, ziarno 11).
            const w = this.warm.get(pairContactKey(b.id, o.id, i));
            if (w && w[4]! * nrm.x + w[5]! * nrm.y + w[6]! * nrm.z < 0) nrm.negate();
          }
        }
        else if (nrm.dot(this.tmpP2.copy(lp).applyQuaternion(o.q)) < -0.3 * lp.length()) nrm.negate();
      }
      }
      if (depth > MAX_PAIR_DEPTH) continue;
      if (rev) this.pairContactRev(b, o, i, r, nrm, depth, pSwept);
      else this.pairContact(b, o, i, r, nrm, depth, pSwept);
    }
  }

  /**
   * Styk próbki `i` uśpionego ciała `s` (położenie względem jego środka `r`, świat) w ruchomym ciele `b` (normalna `nrm` od `b` do `s`): styk należy
   * do `b` z normalną odwróconą, `s` jest w nim nieruchome. Klucz ten sam co styku tej próbki, gdy `s` było ruchome (`rev` odwraca zapamiętane
   * tarcie), więc impuls przechodzi przez zaśnięcie podpory bez skoku.
   */
  private pairContactRev(s: Body, b: Body, i: number, r: THREE.Vector3, nrm: THREE.Vector3, depth: number, swept: boolean): void {
    const c = this.newContact();
    c.p.copy(r).add(s.pos);
    if (swept) c.p.addScaledVector(this.sweepD, this.sweepT);
    c.rA.copy(c.p).sub(b.pos);
    c.rB.copy(c.p).sub(s.pos);
    c.n.copy(nrm).negate();
    c.other = s;
    c.rev = true;
    const lower = this.pairLower.get(pairKey(b, s));
    c.fixB = false;
    c.fixA = lower === b.id && this.backsStill(b, s);
    c.depth = depth;
    c.body = b;
    c.key = pairContactKey(s.id, b.id, i);
    c.mu = this.pairFriction(b, s.frag.materialIdx);
    this.finishContact(b, c);
  }

  /** Styk próbki `i` ciała `b` (położenie względem środka `r`, świat) z ciałem `o`: normalna od `o` do `b`, głębokość; `swept` = z przemiatania. */
  private pairContact(b: Body, o: Body, i: number, r: THREE.Vector3, nrm: THREE.Vector3, depth: number, swept: boolean): void {
        const c = this.newContact();
        c.p.copy(r).add(b.pos);
        c.rA.copy(r);
        c.rB.copy(c.p).sub(o.pos);
        if (swept) c.p.addScaledVector(this.sweepD, this.sweepT); // punkt styku na powierzchni `o` (jak przy terenie)
        c.n.copy(nrm);
        c.other = o;
        c.rev = false;
        // Podpora nieruchoma tylko w spoczynku: dolne ciało, które samo się rusza (gruz po wybuchu), w styku wymienia pęd w obie strony.
        // Bez tego warunku poruszające się „podparte” ciało odbijało górne jak ściana, samo nie tracąc pędu, i sterta gruzu pompowała energię
        // (PG-7 w domek: ciała rozpędzały się w 2 s do 80–100 m/s i 800 rad/s).
        // Kto kogo podpiera, rozstrzyga para ciał (styki z poprzedniego kroku, `pairLower`), a nie normalna pojedynczego styku: w parze ze stykami
        // o sprzecznych normalnych (cienka deska wbita w róg kostki, gradient deski odwrócony) część styków robiła z deski nieruchomą podporę,
        // a część zostawała dwustronna. Dwustronne podbijały koniec lekkiej deski w kostkę, a jednostronne przenosiły ten ruch na kostkę bez
        // odrzutu na deskę: kostka 122,7 kg dostała 101 J w jednym kroku (impuls rosnący z każdą iteracją, 36 → 114 N·s; logs/ 2026-12-23 18:48,
        // tools/replay.ts). Para zazębiona (styki wskazują oba kierunki) jest dwustronna.
        const lower = this.pairLower.get(pairKey(b, o));
        c.fixB = lower === o.id && this.backs(o, b) && !b.lid;
        c.fixA = lower === b.id && this.backsStill(b, o);
        c.depth = depth;
        c.body = b;
        c.key = pairContactKey(b.id, o.id, i);
        c.mu = this.pairFriction(b, o.frag.materialIdx);
        this.finishContact(b, c);
  }

  private sweepN = new THREE.Vector3();
  private sweepD = new THREE.Vector3();
  private sweepT = 0;
  /**
   * Przemiatanie próbki `r` ciała `b` względem ciała `o` w kroku (ciągłe wykrywanie styku, SWEEP_STEP_CELLS): droga względna punktu
   * (v_b + ω_b × r − v_o − ω_o × (p − o)) · dt w układzie `o`. Trafienie zapisuje normalną powierzchni `o` (świat, na zewnątrz `o`) w `sweepN`,
   * drogę (świat) w `sweepD` i ułamek drogi do styku w `sweepT`. `e*` = próbka względem środka `o` (świat), `m` = macierz obrotu `o`, `l*` = układ `o`.
   */
  private sweepPair(b: Body, o: Body, oMov: boolean, r: THREE.Vector3, ex: number, ey: number, ez: number, m: Float64Array, dt: number, gapM: number, box: ArrayLike<number>, cl: { x: number; y: number; z: number }, field: DensityField, lx: number, ly: number, lz: number): boolean {
    const w = b.w;
    let vx = b.v.x + w.y * r.z - w.z * r.y, vy = b.v.y + w.z * r.x - w.x * r.z, vz = b.v.z + w.x * r.y - w.y * r.x;
    if (oMov) {
      const u = o.w;
      vx -= o.v.x + u.y * ez - u.z * ey; vy -= o.v.y + u.z * ex - u.x * ez; vz -= o.v.z + u.x * ey - u.y * ex;
    }
    const ddx = vx * dt, ddy = vy * dt, ddz = vz * dt;
    if (ddx * ddx + ddy * ddy + ddz * ddz <= gapM * gapM) return false;
    const qx = m[0]! * ddx + m[3]! * ddy + m[6]! * ddz, qy = m[1]! * ddx + m[4]! * ddy + m[7]! * ddz, qz = m[2]! * ddx + m[5]! * ddy + m[8]! * ddz;
    // Odcinek w całości po jednej stronie obwiedni bryły `o`: bez trafienia.
    const b0 = box[0]! - cl.x, b1 = box[1]! - cl.y, b2 = box[2]! - cl.z, b3 = box[3]! - cl.x, b4 = box[4]! - cl.y, b5 = box[5]! - cl.z;
    if ((lx < b0 && lx + qx < b0) || (ly < b1 && ly + qy < b1) || (lz < b2 && lz + qz < b2) || (lx > b3 && lx + qx > b3) || (ly > b4 && ly + qy > b4) || (lz > b5 && lz + qz > b5)) return false;
    const t = this.sweepHit(field, lx + cl.x, ly + cl.y, lz + cl.z, qx, qy, qz);
    if (t < 0) return false;
    const h = this.sweepHitP;
    const g = field.gradient(h.x, h.y, h.z);
    if (g[0] * g[0] + g[1] * g[1] + g[2] * g[2] < 1e-8) return false;
    this.sweepN.set(-g[0], -g[1], -g[2]).normalize().applyQuaternion(o.q);
    this.sweepD.set(ddx, ddy, ddz);
    this.sweepT = t;
    return true;
  }

  /**
   * `b` jest nieruchomą podporą dla leżącego na nim `top` w styku tej pary (`fixA`). Górne ciało uśpione (nieruchome): wystarczy, że `b` samo stoi
   * (prędkość punktów < BACK_SPEED); styk wtedy nie działa na żadne z nich, a wnikanie zostaje zamrożone razem z uśpionym ciałem. Bez tego warunek
   * `supported` (liczba punktów podparcia) migał z kroku na krok, a korekta położenia raz liczyła styk, raz nie: ciało zaklinowane między gruntem
   * a uśpionym sąsiadem skakało co krok o 7 mm (`tools/settle.ts`, ziarno 12). Górne ruchome: `backs` i brak docisku górnego od góry (`lid`).
   */
  private backsStill(b: Body, top: Body): boolean {
    if (top.asleep || top.meshPending) return !b.joint && !b.tether && b.v.lengthSq() < BACK_SPEED * BACK_SPEED && b.w.lengthSq() * b.radius * b.radius < BACK_SPEED * BACK_SPEED;
    return this.backs(b, top) && !top.lid;
  }

  /** Ciało jest nieruchomą podporą dla leżącego na nim (W5): podparte od dołu, swobodne i w spoczynku (prędkość punktów < BACK_SPEED). */
  private backs(b: Body, onTop: Body): boolean {
    return b.supported && !(b.restsOn && b.restsOn.includes(onTop)) && !b.joint && !b.tether && b.v.lengthSq() < BACK_SPEED * BACK_SPEED && b.w.lengthSq() * b.radius * b.radius < BACK_SPEED * BACK_SPEED;
  }

  /**
   * Normalna własnej powierzchni ciała w próbce `i` (na zewnątrz, w świecie) z gradientu jego pola; null, gdy pole nie wyznacza kierunku
   * (próbka bez gradientu). Lokalne normalne są liczone raz na zestaw próbek (`sampleN`, odświeżane z `samples`).
   */
  private ownNormal(b: Body, i: number): THREE.Vector3 | null {
    if (b.sampleNFor !== b.samples) {
      const f = b.frag.field, cl = b.frag.comLocal, n = b.samples.length;
      const arr = new Float32Array(n * 3);
      for (let s = 0; s < n; s++) {
        const r = b.samples[s]!;
        const g = f.gradient(r.x + cl.x, r.y + cl.y, r.z + cl.z);
        const l = Math.hypot(g[0], g[1], g[2]);
        if (l > 1e-6) { arr[3 * s] = -g[0] / l; arr[3 * s + 1] = -g[1] / l; arr[3 * s + 2] = -g[2] / l; }
      }
      b.sampleN = arr;
      b.sampleNFor = b.samples;
    }
    const a = b.sampleN!;
    const x = a[3 * i]!, y = a[3 * i + 1]!, z = a[3 * i + 2]!;
    if (x === 0 && y === 0 && z === 0) return null;
    return this.tmpOwn.set(x, y, z).applyQuaternion(b.q);
  }

  /** Czy któraś próbka ciała `o` jest w bryle ciała `b` albo tuż przy niej (gęstość ≥ ISO/2): test budzenia uśpionego ciała własnymi próbkami. */
  /**
   * Czy ruchome ciało `b` dotyka uśpionego `o` z prędkością ponad `minSpeed` (m/s) w miejscu dotyku: próbka `o` w materiale `b`, a prędkość punktu `b`
   * w tej próbce |v + ω × r| > minSpeed. Bez progu (0) wystarczy dotyk. Dawniej o budzeniu decydowało v + ω·promień obwiedni: belka 1 m drgająca
   * z ω 0,3 rad/s „miała” 0,3 m/s na końcu obwiedni i budziła wszystko, czego dotykała, choć w miejscu dotyku stała (ogon pełzania w lochach).
   */
  private samplesTouch(o: Body, b: Body, minSpeed = 0): boolean {
    this.physStats.wakeTests++;
    const cl = b.frag.comLocal, field = b.frag.field, box = this.solidBox(b);
    // Złożenie obrotów raz na parę: lokalne próbki `o` → układ `b` = Rbᵀ·(Ro·s + (o.pos − b.pos)).
    const mo = rotMat(o.q, this.rotA), mb = rotMat(b.q, this.rotB);
    const dx = o.pos.x - b.pos.x, dy = o.pos.y - b.pos.y, dz = o.pos.z - b.pos.z;
    for (const sm of o.samples) {
      const wx = mo[0]! * sm.x + mo[1]! * sm.y + mo[2]! * sm.z + dx, wy = mo[3]! * sm.x + mo[4]! * sm.y + mo[5]! * sm.z + dy, wz = mo[6]! * sm.x + mo[7]! * sm.y + mo[8]! * sm.z + dz;
      const fx = mb[0]! * wx + mb[3]! * wy + mb[6]! * wz + cl.x, fy = mb[1]! * wx + mb[4]! * wy + mb[7]! * wz + cl.y, fz = mb[2]! * wx + mb[5]! * wy + mb[8]! * wz + cl.z;
      if (fx < box[0]! - field.cell || fy < box[1]! - field.cell || fz < box[2]! - field.cell || fx > box[3]! + field.cell || fy > box[4]! + field.cell || fz > box[5]! + field.cell) continue;
      if (field.sample(fx, fy, fz) < ISO * 0.5) continue;
      if (minSpeed <= 0) return true;
      const w = b.w, v = b.v; // prędkość punktu b w miejscu dotyku (r = wx, wy, wz względem środka masy b)
      const px = v.x + w.y * wz - w.z * wy, py = v.y + w.z * wx - w.x * wz, pz = v.z + w.x * wy - w.y * wx;
      if (px * px + py * py + pz * pz > minSpeed * minSpeed) return true;
    }
    return false;
  }

  /**
   * Para ciał, w której jedno leży na drugim (styki z normalną w górę lub w dół, ponad SHOCK_UP, z impulsem w tym kroku): id dolnego ciała.
   * Para ze stykami wskazującymi oba kierunki (zazębienie) dostaje −1 i jest dwustronna. Używane w następnym kroku przez sprzężenie jednostronne.
   */
  private updatePairLower(): void {
    const next = this.pairLowerNext;
    next.clear();
    for (let c = 0; c < this.nContacts; c++) {
      const ct = this.contacts[c]!, o = ct.other;
      // Styk dolnego ciała z uśpionym górnym przy nieruchomej podporze (`fixA`, obie strony nieruchome: kN = ∞) ma impuls zero, a i tak trwa
      // (wnikanie > 0): liczy się do kierunku pary, inaczej para traciła kierunek co drugi krok i podpora migała. Styk wyprzedzający (szczelina)
      // się nie liczy: podtrzymywał kierunek pary bez dotyku, a styk boczny dostawał wtedy nieruchomą podporę (lochy: 977 N·s, 445 kg do 1,4 m/s).
      if (!o || (ct.accN <= 0 && !(ct.kN === Infinity && ct.fixA && ct.depth > 0))) continue;
      const ny = ct.n.y;
      const lower = ny > SHOCK_UP ? o.id : ny < -SHOCK_UP ? ct.body!.id : 0;
      if (lower === 0) continue;
      const k = pairKey(ct.body!, o), prev = next.get(k);
      next.set(k, prev === undefined || prev === lower ? lower : -1);
    }
    this.pairLowerNext = this.pairLower;
    this.pairLower = next;
  }

  /** Impuls `P` w punkcie kontaktu: ciało `b` dostaje +P, drugie ciało −P. */
  private applyContact(b: Body, c: Contact, P: THREE.Vector3): void {
    if (!c.fixA) {
      b.v.addScaledVector(P, b.invMass);
      b.w.add(this.invInertia(b, this.tmpS.copy(c.rA).cross(P), this.tmpT));
    }
    const o = c.oLive;
    if (o && !c.fixB) {
      o.v.addScaledVector(P, -o.invMass);
      o.w.sub(this.invInertia(o, this.tmpS.copy(c.rB).cross(P), this.tmpT));
    }
  }

  /** Prędkość względna punktu styku (ciało `b` względem `o`; bez domknięcia, bo to najgorętsza pętla solvera). */
  private relVel(b: Body, o: Body | null, c: Contact): THREE.Vector3 {
    const vp = this.pointVel(b, c.rA, this.tmpU);
    if (o) vp.sub(this.pointVel(o, c.rB, this.tmpV));
    return vp;
  }

  /** Wypełnia `c.J` (patrz `Contact.J`) dla bieżących obrotów ciał. */
  private prepareJacobian(c: Contact): void {
    const J = c.J, b = c.body!, o = c.oLive;
    const t = this.tmpT, x = this.tmpS;
    for (let k = 0; k < 3; k++) {
      const d = k === 0 ? c.n : k === 1 ? c.t1 : c.t2;
      x.copy(c.rA).cross(d);
      J[3 * k] = x.x; J[3 * k + 1] = x.y; J[3 * k + 2] = x.z;
      this.invInertia(b, x, t);
      J[18 + 3 * k] = t.x; J[19 + 3 * k] = t.y; J[20 + 3 * k] = t.z;
      if (o) {
        x.copy(c.rB).cross(d);
        J[9 + 3 * k] = x.x; J[10 + 3 * k] = x.y; J[11 + 3 * k] = x.z;
        this.invInertia(o, x, t);
        J[27 + 3 * k] = t.x; J[28 + 3 * k] = t.y; J[29 + 3 * k] = t.z;
      }
    }
  }

  /** Prędkość względna wzdłuż kierunku k (0 = n, 1 = t1, 2 = t2) z Jakobianu; `v`, `w` – prędkości (prawdziwe albo pseudo). */
  private static jVel(J: Float64Array, k: number, d: THREE.Vector3, vA: THREE.Vector3, wA: THREE.Vector3, vB: THREE.Vector3 | null, wB: THREE.Vector3 | null): number {
    const q = 3 * k;
    let r = vA.x * d.x + vA.y * d.y + vA.z * d.z + wA.x * J[q]! + wA.y * J[q + 1]! + wA.z * J[q + 2]!;
    if (vB) r -= vB.x * d.x + vB.y * d.y + vB.z * d.z + wB!.x * J[q + 9]! + wB!.y * J[q + 10]! + wB!.z * J[q + 11]!;
    return r;
  }

  /** Impuls λ wzdłuż kierunku k: `b` dostaje +λ·d, drugie ciało −λ·d (z pominięciem strony nieruchomej, `fixA`/`fixB`). */
  private static jApply(c: Contact, k: number, d: THREE.Vector3, lam: number, vA: THREE.Vector3, wA: THREE.Vector3, invA: number, vB: THREE.Vector3 | null, wB: THREE.Vector3 | null, invB: number): void {
    const J = c.J, q = 18 + 3 * k;
    if (!c.fixA) {
      const s = lam * invA;
      vA.x += d.x * s; vA.y += d.y * s; vA.z += d.z * s;
      wA.x += J[q]! * lam; wA.y += J[q + 1]! * lam; wA.z += J[q + 2]! * lam;
    }
    if (vB && !c.fixB) {
      const s = lam * invB;
      vB.x -= d.x * s; vB.y -= d.y * s; vB.z -= d.z * s;
      wB!.x -= J[q + 9]! * lam; wB!.y -= J[q + 10]! * lam; wB!.z -= J[q + 11]! * lam;
    }
  }

  /** Korekta wnikania na pseudo-prędkościach (split impulse): impuls skumulowany ≥ 0 wzdłuż normalnej, bez tarcia i bez wpływu na prędkość. */
  private solvePseudo(b: Body, c: Contact): void {
    const o = c.fixB ? null : c.oLive;
    const pvA = b.pv ??= new THREE.Vector3(), pwA = b.pw ??= new THREE.Vector3();
    let pvB: THREE.Vector3 | null = null, pwB: THREE.Vector3 | null = null;
    if (o) { pvB = o.pv ??= new THREE.Vector3(); pwB = o.pw ??= new THREE.Vector3(); }
    const goal = c.pbias > 0 ? c.pbias : Math.min(0, c.depth) / this.stepDt; // podpora: najwyżej zamknięcie szczeliny
    const lam = (goal - FragmentSystem.jVel(c.J, 0, c.n, pvA, pwA, pvB, pwB)) / c.kN;
    const acc = Math.max(c.accP + lam, 0);
    const d = acc - c.accP;
    c.accP = acc;
    if (d === 0) return;
    FragmentSystem.jApply(c, 0, c.n, d, pvA, pwA, b.invMass, pvB, pwB, o ? o.invMass : 0);
  }

  /** Jedna iteracja solvera kontaktu: impuls normalny (skumulowany ≥ 0, z odbiciem) i dwa styczne ograniczone tarciem. */
  private solveContact(b: Body, c: Contact): number {
    const o = c.oLive;
    const vB = o ? o.v : null, wB = o ? o.w : null, iA = b.invMass, iB = o ? o.invMass : 0;
    const J = c.J;
    const lam = (c.bounce + c.bias - FragmentSystem.jVel(J, 0, c.n, b.v, b.w, vB, wB)) / c.kN;
    const accN = Math.max(c.accN + lam, 0);
    const dn = accN - c.accN;
    c.accN = accN;
    if (dn !== 0) FragmentSystem.jApply(c, 0, c.n, dn, b.v, b.w, iA, vB, wB, iB);
    const lim = c.mu * c.accN;
    const lt1 = -FragmentSystem.jVel(J, 1, c.t1, b.v, b.w, vB, wB) / c.kT1;
    const a1 = Math.max(-lim, Math.min(lim, c.accT1 + lt1));
    const d1 = a1 - c.accT1;
    c.accT1 = a1;
    if (d1 !== 0) FragmentSystem.jApply(c, 1, c.t1, d1, b.v, b.w, iA, vB, wB, iB);
    const lt2 = -FragmentSystem.jVel(J, 2, c.t2, b.v, b.w, vB, wB) / c.kT2;
    const a2 = Math.max(-lim, Math.min(lim, c.accT2 + lt2));
    const d2 = a2 - c.accT2;
    c.accT2 = a2;
    if (d2 !== 0) FragmentSystem.jApply(c, 2, c.t2, d2, b.v, b.w, iA, vB, wB, iB);
    return Math.max(Math.abs(dn), Math.abs(d1), Math.abs(d2)); // największa zmiana impulsu w tej iteracji (N·s)
  }

  /** Naprężenie w przekroju zawiasu: pęknięcie, plastyczne wyginanie (stal) i sprawdzanie, czy przekrój jeszcze istnieje. */
  private updateJoint(b: Body, j: Joint, springAngle: number, dt: number): void {
    this.tmpA.copy(j.acc).divideScalar(dt); // siła reakcji w tym kroku
    j.force.lerp(this.tmpA, JOINT_SMOOTH);
    const tension = j.force.dot(j.n);
    const shear = this.tmpB.copy(j.force).addScaledVector(j.n, -tension).length();
    const inertia = 3 / (b.invI.x + b.invI.y + b.invI.z);
    const moment = j.stiffness * springAngle; // moment zginający przekrój = moment sprężyny
    // Ten sam rozkład naprężeń co w analizie nośności (core/section.ts): rozciąganie ze ścinaniem pomniejszonym o tarcie i ściskanie.
    const st = sectionStresses(j.area, j.depth, { axial: tension, shear, moment }, j.friction);
    const sigma = st.tension;
    j.ratio = Math.max(sigma / j.holdPa, st.compression / j.compPa);
    if (j.mode === "ductile") {
      // Przegub plastyczny (`plasticRatio`: M/M_p + (N/N_y)²): powyżej 1 pozycja spoczynkowa podąża za obrotem (szybciej przy większym przeciążeniu),
      // więc zgięcie zostaje po ustaniu obciążenia. Zginanie samo nie zrywa; zrywa rozciąganie osiowe ponad wytrzymałość doraźną i kąt `maxBend`.
      // Sprężysto-idealnie plastyczny przegub (rate-independent return map): moment sprężyny k·θ nie może przekroczyć nośności plastycznej przekroju
      // M_cap = M_p·(1 − (N/N_y)²) (interakcja z `plasticRatio`). Nadwyżka przesuwa pozycję spoczynkową `q0` ku ciału (trwałe zgięcie), więc przegub niesie
      // najwyżej M_cap, a ciało obraca się, dopóki ramię (cos kąta) nie zmniejszy momentu ciężaru do M_cap albo praca ciężaru M₀·sinθ nie zrówna się z
      // rozproszoną M_cap·θ (rozwiązanie energetyczne; test w tests/plastic.test.ts).
      const mp = RECT_SHAPE_FACTOR * j.yieldPa * (j.area * j.depth / 6);
      const nAx = Math.max(tension, j.nStatic) / Math.max(j.area * j.yieldPa, 1e-9);
      // Umocnienie: nośność rośnie od M_p do M_p·f_u/f_y z obrotem plastycznym (kąt między pozycją spoczynkową a początkową), `hardeningFactor`.
      const mCap = mp * hardeningFactor(j.yieldPa, j.ultimatePa, j.q0.angleTo(j.q00)) * Math.max(0, 1 - nAx * nAx);
      j.mCap = mCap;
      // Kąt sprężysty na końcu kroku (po całkowaniu obrotu): nadwyżka ponad M_cap/k to obrót plastyczny tego kroku.
      const mSpring = j.stiffness * j.q0.angleTo(b.q);
      j.wP = 0;
      if (mSpring > mCap && j.stiffness > 0) {
        const step = (mSpring - mCap) / j.stiffness;
        j.q0.rotateTowards(b.q, step);
        j.wP = step / dt;
      }
      // Zdolność obrotu maleje z rozciąganiem osiowym (`ductileRotationCapacity`): przegub pęka, gdy obrót plastyczny przekroczy to, co zostało po rozciąganiu.
      if (j.q0.angleTo(j.q00) > ductileRotationCapacity(j.maxBend, ductileRupture(j.area, tension, j.ultimatePa))) return this.releaseJoint(b);
      // Zginanie ponad granicę sprężystości to płynięcie (rozproszone w przegubie przez M_cap), a nie zgniecenie: naprężenie sprężyste M/Z nie jest tu miarą
      // wytrzymałości. Zrywa tylko rozciąganie osiowe ponad wytrzymałość doraźną i osiowe ściskanie ponad wytrzymałość na ściskanie.
      j.ratio = Math.max(ductileRupture(j.area, tension, j.ultimatePa), Math.max(0, -tension) / Math.max(j.area, 1e-9) / j.compPa);
    }
    j.over = j.ratio > 1 ? j.over + 1 : 0;
    if (j.over >= 2) return this.releaseJoint(b);
    if (++j.tick % Math.max(1, Math.round((JOINT_HELD_EVERY / BASE_STEP_HZ) / this.fixedStep)) === 0 && !j.held()) this.releaseJoint(b);
  }

  /** Więz liny: gdy punkt zawieszenia oddala się od zaczepu ponad długość łańcucha, przyciąga ciało i zeruje prędkość „na zewnątrz”. */
  private solveTether(b: Body, t: Tether): void {
    const r = this.tmpR.copy(t.attach).applyQuaternion(b.q);
    const pa = this.tmpP.copy(r).add(b.pos);
    const d = this.tmpN.copy(pa).sub(t.anchor);
    const dist = d.length();
    if (dist <= t.length || dist < 1e-9) return;
    d.divideScalar(dist);
    b.pos.addScaledVector(d, -(dist - t.length));
    const vp = this.tmpV.copy(b.w).cross(r).add(b.v);
    const vn = vp.dot(d);
    if (vn <= 0) return;
    const rn = this.tmpA.copy(r).cross(d);
    const k = this.invInertia(b, rn, this.tmpB).cross(r).dot(d);
    const j = -vn / (b.invMass + k);
    b.v.addScaledVector(d, j * b.invMass);
    b.w.add(this.invInertia(b, this.tmpA.copy(r).cross(d).multiplyScalar(j), this.tmpB));
  }

  /** I⁻¹ · vec w układzie świata (tensor diagonalny w układzie ciała). Wynik w `out`. */
  private invInertia(b: Body, vec: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const q = b.q, c = b.iwq, m = b.iw;
    if (c[0] !== q.x || c[1] !== q.y || c[2] !== q.z || c[3] !== q.w || c[4] !== b.invI.x || c[5] !== b.invI.y || c[6] !== b.invI.z) {
      // R·diag(I⁻¹)·Rᵀ dla bieżącego obrotu (macierz obrotu z kwaternionu); przeliczana tylko po zmianie obrotu lub bezwładności.
      const x = q.x, y = q.y, z = q.z, w = q.w;
      const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
      const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
      const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
      const a = b.invI.x, bb = b.invI.y, cc = b.invI.z;
      m[0] = r00 * r00 * a + r01 * r01 * bb + r02 * r02 * cc;
      m[1] = r00 * r10 * a + r01 * r11 * bb + r02 * r12 * cc;
      m[2] = r00 * r20 * a + r01 * r21 * bb + r02 * r22 * cc;
      m[4] = r10 * r10 * a + r11 * r11 * bb + r12 * r12 * cc;
      m[5] = r10 * r20 * a + r11 * r21 * bb + r12 * r22 * cc;
      m[8] = r20 * r20 * a + r21 * r21 * bb + r22 * r22 * cc;
      m[3] = m[1]; m[6] = m[2]; m[7] = m[5];
      c[0] = q.x; c[1] = q.y; c[2] = q.z; c[3] = q.w; c[4] = a; c[5] = bb; c[6] = cc;
    }
    const vx = vec.x, vy = vec.y, vz = vec.z;
    return out.set(m[0]! * vx + m[1]! * vy + m[2]! * vz, m[3]! * vx + m[4]! * vy + m[5]! * vz, m[6]! * vx + m[7]! * vy + m[8]! * vz);
  }

  /** Obwiednia bryły w polu kawałka (patrz `Body.box`), liczona przy pierwszym użyciu dla danego obiektu pola. */
  private solidBox(b: Body): Float64Array {
    const f = b.frag.field;
    if (b.boxOf === f) return b.box;
    let i0 = Infinity, j0 = Infinity, k0 = Infinity, i1 = -Infinity, j1 = -Infinity, k1 = -Infinity;
    const d = f.dens;
    for (let k = 0, n = 0; k < f.nz; k++)
      for (let j = 0; j < f.ny; j++)
        for (let i = 0; i < f.nx; i++, n++) {
          if (d[n]! <= 0) continue;
          if (i < i0) i0 = i; if (i > i1) i1 = i;
          if (j < j0) j0 = j; if (j > j1) j1 = j;
          if (k < k0) k0 = k; if (k > k1) k1 = k;
        }
    const c = f.cell, bx = b.box;
    bx[0] = (i0 - 1) * c; bx[1] = (j0 - 1) * c; bx[2] = (k0 - 1) * c;
    bx[3] = (i1 + 1) * c; bx[4] = (j1 + 1) * c; bx[5] = (k1 + 1) * c;
    b.boxOf = f;
    return bx;
  }

  /** Wywoływane, gdy kawałek rozsypuje się w pył (limit ciał): środek (m), masa (kg), materiał (indeks). */
  onDissolve: ((at: { x: number; y: number; z: number }, mass: number, materialIdx: number) => void) | null = null;

  /** Kawałek znika bez śladu w polu (rozsypuje się w pył); tylko uśpione drobne kawałki przy limicie ciał (`enforceTotalLimit`). */
  private dissolve(b: Body): void {
    b.dissolved = true;
    this.onDissolve?.({ x: b.pos.x, y: b.pos.y, z: b.pos.z }, b.frag.mass, b.frag.materialIdx);
    this.remove(b);
  }

  /** Scena ciała o danym id (do przyczepiania wbitych pocisków). */
  groupOf(id: number): THREE.Object3D | null {
    return this.bodies.find((b) => b.id === id)?.group ?? null;
  }

  /** Wywoływane dla obiektów przyczepionych do ciała (pociski), gdy ciało znika. */
  onReleaseAttached: ((obj: THREE.Object3D) => void) | null = null;

  private remove(b: Body): void {
    this.releaseTether(b);
    this.meshed(b); // ciało znika: blokady czekające na jego siatkę trzeba zdjąć
    for (const ch of [...b.group.children]) {
      if (ch.userData.embedded) {
        if (this.onReleaseAttached) this.onReleaseAttached(ch);
        else b.group.remove(ch);
      }
    }
    this.scene.remove(b.group);
    b.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    const i = this.bodies.indexOf(b);
    if (i >= 0) { this.bodies.splice(i, 1); this.hostHooks?.removed(b.id); }
  }

  private *buildMeshGen(frag: Fragment, group: THREE.Group): Generator<void, void, void> {
    const f = frag.field;
    const ncx = Math.ceil(f.nx / CHUNK), ncy = Math.ceil(f.ny / CHUNK), ncz = Math.ceil(f.nz / CHUNK);
    for (let cz = 0; cz < ncz; cz++)
      for (let cy = 0; cy < ncy; cy++)
        for (let cx = 0; cx < ncx; cx++) {
          const data = meshChunk(f, cx, cy, cz);
          if (!data) continue;
          const meshes = addChunkMeshes(group, data, this.material, this.glassMaterial, (g) => g.translate(-frag.comLocal.x, -frag.comLocal.y, -frag.comLocal.z)); // pivot w środku masy
          for (const m of meshes) m.castShadow = false; // mapa cieni jest statyczna, więc ruchome kawałki same cienia nie rzucają
          yield;
        }
  }
  private buildMesh(frag: Fragment): THREE.Group | null {
    const group = new THREE.Group();
    const g = this.buildMeshGen(frag, group);
    while (!g.next().done) { /* całość naraz */ }
    return group.children.length > 0 ? group : null;
  }
}
