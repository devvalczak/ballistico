import { describe, expect, it } from "vitest";
import { AMMO, MATERIALS } from "../src/core";
import { airCutoffHz, arrivalDelayS, blastAtListener, distanceGain, gunshotGain, impactGain, impactVoice, impactVoiceName, muzzleEnergyJ, peakSplDb } from "../src/audio/acoustics";
import { sanitize, DEFAULT_SETTINGS } from "../src/ui/settings";
import sounds from "../data/sounds.json";

const ammo = (id: string) => AMMO.find((a) => a.id === id)!;

describe("akustyka", () => {
  it("dźwięk dochodzi z prędkością 343 m/s", () => {
    expect(arrivalDelayS(343)).toBeCloseTo(1, 6);
    expect(arrivalDelayS(100)).toBeCloseTo(0.2915, 3);
  });
  it("rozchodzenie kuliste: −6 dB na podwojenie odległości, bez wzmocnienia bliżej niż odniesienie", () => {
    expect(distanceGain(20) / distanceGain(10)).toBeCloseTo(0.5, 6);
    expect(distanceGain(0.5)).toBe(1);
  });
  it("powietrze tłumi wysokie częstotliwości tym bardziej, im dalej", () => {
    expect(airCutoffHz(1)).toBe(20000);
    expect(airCutoffHz(100)).toBeGreaterThan(airCutoffHz(500));
    expect(airCutoffHz(500)).toBeGreaterThan(1000);
  });
  it("energia wylotowa: ½mv², śrut sumuje kulki; głośność rośnie z energią", () => {
    expect(muzzleEnergyJ(ammo("556_fmj"))).toBeCloseTo(0.5 * 0.004 * 940 * 940, 3);
    expect(muzzleEnergyJ(ammo("12ga_00buck"))).toBeCloseTo(9 * 0.5 * 0.0035 * 400 * 400, 3);
    const g9 = gunshotGain(muzzleEnergyJ(ammo("9x19_fmj"))), g556 = gunshotGain(muzzleEnergyJ(ammo("556_fmj"))), g762 = gunshotGain(muzzleEnergyJ(ammo("762_fmj")));
    expect(g9).toBeLessThan(g556);
    expect(g556).toBeLessThan(g762);
    expect(impactGain(10)).toBeLessThan(impactGain(1000));
  });
  it("poziom szczytowy z ciśnienia: 20 Pa = 120 dB", () => {
    expect(peakSplDb(20)).toBeCloseTo(120, 6);
  });
  it("wybuch PG-7 (4 MJ): z bliska szum w uszach i wstrząs, ze 150 m bez szumu i ze słyszalnym opóźnieniem", () => {
    const near = blastAtListener(4e6, 5), far = blastAtListener(4e6, 150);
    expect(near.ringing).toBeGreaterThan(0.5);
    expect(near.shake).toBeGreaterThan(far.shake);
    expect(far.ringing).toBe(0);
    expect(far.delayS).toBeCloseTo(150 / 343, 6);
  });
  it("każdy materiał ma barwę trafienia, a każda barwa istnieje w data/sounds.json", () => {
    for (const m of MATERIALS) {
      const name = impactVoiceName(m);
      expect(sounds.voices, `${m.id} → ${name}`).toHaveProperty(name);
      expect(impactVoice(m).decayS).toBeGreaterThan(0);
    }
    expect(impactVoiceName(MATERIALS.find((m) => m.id === "steel"))).toBe("steel");
    expect(impactVoiceName(MATERIALS.find((m) => m.id === "brick"))).toBe("masonry");
    expect(impactVoiceName(MATERIALS.find((m) => m.id === "glass"))).toBe("glass");
    expect(impactVoiceName(undefined)).toBe("masonry");
  });
  it("ustawienie głośności: domyślne i przycięte do 0–1", () => {
    expect(sanitize({}).volume).toBe(DEFAULT_SETTINGS.volume);
    expect(sanitize({ volume: 3 }).volume).toBe(1);
    expect(sanitize({ volume: -1 }).volume).toBe(0);
  });
});
