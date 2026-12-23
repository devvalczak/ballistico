/**
 * Akustyka gry bez DOM i Web Audio (testowalna w Vitest): kiedy i jak głośno słychać zdarzenie w danej odległości oraz jaka jest barwa
 * trafienia w materiał. Fizyczne są: opóźnienie z prędkości dźwięku, rozchodzenie kuliste (−6 dB na podwojenie odległości), pochłanianie
 * wysokich częstotliwości w powietrzu i nadciśnienie fali wybuchu przy graczu (to samo `airOverpressurePa` co dla szyb i paneli).
 * Mapowanie energii na głośność to wybór słuchowy [P], nie model.
 */
import { AIR_SOUND_SPEED, airOverpressurePa } from "../core/blast";
import type { Ammo, Material } from "../core/types";
import soundsJson from "../../data/sounds.json";

export type Recipe = "knock" | "ring" | "shatter" | "thud";
export interface Voice {
  recipe: Recipe;
  /** Ton własny (Hz): dla „ring” podstawowa częstotliwość drgań giętnych, mody wyższe z `BAR_MODES`. */
  toneHz: number;
  /** Środek pasma szumu uderzenia (Hz). */
  noiseHz: number;
  q: number;
  /** Czas zaniku (s) do −60 dB w przybliżeniu (stała czasowa obwiedni = decayS / 6,9). */
  decayS: number;
  /** Udział „żwiru” (drobne trzaski sypiącego się materiału), 0–1,5. */
  grit: number;
}
interface SoundsData {
  voices: Record<string, Voice>;
  byFracture: Record<string, string>;
  byMaterial: Record<string, string>;
}
const SOUNDS = soundsJson as unknown as SoundsData;

/** Stosunki częstotliwości modów giętnych belki swobodnej na obu końcach (Euler–Bernoulli: (βL)² względem pierwszego modu). */
export const BAR_MODES = [1, 2.756, 5.404, 8.933] as const;

/** Czas dojścia dźwięku na odległość d (s). */
export const arrivalDelayS = (d: number): number => Math.max(0, d) / AIR_SOUND_SPEED;

/** Wzmocnienie amplitudy z rozchodzenia kulistego względem odległości odniesienia (ciśnienie ~ 1/r). */
export const distanceGain = (d: number, refM = 2): number => refM / Math.max(d, refM);

/**
 * Częstotliwość odcięcia (Hz) od pochłaniania w powietrzu: tam, gdzie tłumienie na drodze d osiąga 6 dB. Pochłanianie
 * α(f) ≈ 0,084 dB/m · (f / 8 kHz)^1,7 (rząd wielkości ISO 9613-1 przy 20 °C i wilgotności 50–70%) [P].
 */
export function airCutoffHz(d: number): number {
  if (d <= 1) return 20000;
  const f = 8000 * Math.pow(6 / (0.084 * d), 1 / 1.7);
  return Math.min(20000, Math.max(400, f));
}

/** Energia wylotowa (J): suma kulek śrutu. */
export function muzzleEnergyJ(ammo: Ammo, velocityFactor = 1): number {
  const v = ammo.muzzleVelocityMs * velocityFactor;
  return 0.5 * ammo.massKg * v * v * (ammo.pellets ?? 1);
}

/** Głośność wystrzału względem karabinu 5.56 (ok. 1770 J) [P]: pierwiastek czwartego stopnia z energii. */
export const gunshotGain = (energyJ: number): number => Math.min(1.4, Math.pow(Math.max(energyJ, 1) / 1770, 0.25));

/** Głośność trafienia z energii oddanej materiałowi [P]. */
export const impactGain = (energyJ: number): number => Math.min(1.2, Math.max(0.12, Math.pow(Math.max(energyJ, 1) / 1500, 0.3)));

/** Głośność wybuchu (przed tłumieniem odległością) [P]. */
export const explosionGain = (energyJ: number): number => Math.min(2, Math.max(0.3, Math.pow(Math.max(energyJ, 1) / 1e6, 0.2)));

/** Pocisk szybszy od dźwięku daje własny trzask fali czołowej (słyszalny wzdłuż toru). */
export const isSupersonic = (v: number): boolean => v > AIR_SOUND_SPEED * 1.02;

/** Poziom szczytowy (dB SPL) z ciśnienia akustycznego (Pa), odniesienie 20 µPa. */
export const peakSplDb = (pa: number): number => 20 * Math.log10(Math.max(pa, 2e-5) / 2e-5);

export interface BlastAtListener {
  delayS: number;
  overpressurePa: number;
  splDb: number;
  /**
   * Siła przytłumienia po wybuchu 0–1 (dawniej szum w uszach, ton usunięty): od 165 do 185 dB szczytowo. Próg ponad poziomem własnego wystrzału przy uchu (ok. 155–165 dB [P]), żeby
   * seria z karabinu go nie wywoływała; granica hałasu impulsowego dla pracy to 140 dB (szum przy niej byłby stale).
   */
  ringing: number;
  /** Wstrząs kamery 0–1 (nadciśnienie do ok. 7 kPa) [P]. */
  shake: number;
}

/** Wybuch słyszany przez gracza w odległości r (m). */
export function blastAtListener(energyJ: number, r: number): BlastAtListener {
  const p = airOverpressurePa(energyJ, Math.max(r, 0.5));
  const spl = peakSplDb(p);
  return {
    delayS: arrivalDelayS(r),
    overpressurePa: p,
    splDb: spl,
    ringing: Math.min(1, Math.max(0, (spl - 165) / 20)),
    shake: Math.min(1, p / 7000),
  };
}

/** Barwa trafienia: najpierw wpis dla materiału, potem sposób pękania, na końcu mur. */
export function impactVoice(m: Pick<Material, "id" | "fracture"> | undefined): Voice {
  const key = (m && SOUNDS.byMaterial[m.id]) ?? (m?.fracture ? SOUNDS.byFracture[m.fracture] : undefined) ?? "masonry";
  return SOUNDS.voices[key] ?? SOUNDS.voices.masonry!;
}

/** Nazwa głosu (do testów i diagnostyki). */
export function impactVoiceName(m: Pick<Material, "id" | "fracture"> | undefined): string {
  return (m && SOUNDS.byMaterial[m.id]) ?? (m?.fracture ? SOUNDS.byFracture[m.fracture] : undefined) ?? "masonry";
}
