"""Buduje próbki trafień, wybuchów, gruzu i granatnika (public/sounds/hit_*, boom_*, fall_*, rpg_*) z nagrań CC0.

Użycie: python build_fx_sounds.py <katalog z rozpakowanymi paczkami: mw, s1, s2, bang, crack> <public/sounds>
Źródła (docs/SOURCES.md „Dźwięk”, data/credits.json): 100 CC0 metal and wood SFX, 100 CC0 SFX, 100 CC0 SFX #2, 25 CC0 bang / firework SFX (rubberduck),
35 wooden cracks/hits/destructions (Independent.nu).

Trafienie pocisku to złożenie: krótki trzask uderzenia + ciało z nagrania uderzenia w ten materiał + osypujące się okruchy. Wybuch: petarda lub
armata zwolniona 1,6–2,4 raza (większy ładunek = dłuższa fala i niższe pasmo, skalowanie Hopkinsona) + grzmot jako ogon.
"""
import os, sys
import numpy as np
from scipy.signal import resample_poly
import soundlib
from soundlib import R, filt, load, norm, save
SRC, OUT = sys.argv[1:3]
os.makedirs(OUT, exist_ok=True); soundlib.OUT = OUT
PATH = {"mw": "mw/{}.ogg", "s1": "s1/{}.ogg", "s2": "s2/sfx100v2_{}.ogg", "bang": "bang/{}.ogg", "crack": "crack/wood_impact/{}.mp3.flac"}

def src(ref, slow=1.0, ch=1):
    """Nagranie od chwili uderzenia; `slow` > 1 zwalnia (niżej i dłużej)."""
    pack, name = ref.split(":"); x = load(os.path.join(SRC, PATH[pack].format(name)), ch)
    a = np.abs(x).max(1); x = x[max(0, int(np.argmax(a > 0.12 * a.max())) - 48):]
    if slow != 1: x = resample_poly(x, int(round(slow * 100)), 100, axis=0)
    return norm(x, 0)

def mix(dur, *layers, drive=1.0, fade=0.35):
    """Warstwy (sygnał, głośność, opóźnienie s, (rodzaj filtru, Hz) albo None)."""
    n = int(dur * R); out = np.zeros((n, layers[0][0].shape[1]))
    for x, g, t, f in layers:
        if f: x = filt(x, *f)
        a = int(t * R); m = min(len(x), n - a)
        if m > 0: out[a:a + m] += x[:m] / max(1e-9, np.abs(x[:m]).max()) * g
    k = int(n * fade); out[-k:] *= np.cos(np.linspace(0, np.pi / 2, k))[:, None] ** 2
    return np.tanh(norm(out, 0) * drive)

HP, LP, BP = "highpass", "lowpass", "bandpass"
def hits(kind, dur, variants, db=-2, kbps=72):
    for i, l in enumerate(variants): save(f"hit_{kind}-{i + 1}", norm(filt(mix(dur, *l, drive=1.6), HP, 40), db), kbps)

crack = lambda i: src(("bang:shot_01", "bang:shot_02", "s1:shot_02", "bang:shot_02")[i % 4])
stone = lambda i, s=1.0: src(f"s2:stones_0{i % 3 + 1}", s)
hits("masonry", 0.75, [[(crack(i), 0.8, 0, (HP, 300)), (src(b), 0.9, 0, (LP, 1800)), (stone(i, 1.15), 0.5, 0.03, None), (stone(i + 1, 0.9), 0.28, 0.16, None)]
                       for i, b in enumerate(("s2:hit_01", "mw:wood_hit_09", "s2:hit_02", "s1:hit_04"))])
hits("concrete", 0.6, [[(crack(i + 1), 1.0, 0, (HP, 500)), (src(b, 0.8), 0.7, 0, None), (stone(i, 0.8), 0.35, 0.02, (HP, 900))]
                       for i, b in enumerate(("s1:hit_01", "s1:hit_02", "s2:hit_03", "s1:hit_01"))])
hits("plaster", 0.6, [[(src(b), 0.9, 0, (LP, 1500)), (crack(i), 0.35, 0, (HP, 600)), (stone(i, 1.4), 0.5, 0.02, (LP, 4000))] for i, b in enumerate(("mw:wood_hit_08", "s2:wood_hit_01", "s2:hit_01"))])
hits("wood", 0.55, [[(src(b), 1.0, 0, None), (src(c), 0.55, 0.004, (HP, 400)), (src(d), 0.4, 0, (LP, 900))]
                    for b, c, d in (("mw:wood_hit_01", "mw:wood_cracking_04", "crack:impactwood07"), ("mw:wood_hit_03", "mw:wood_cracking_02", "crack:impactwood14"),
                                    ("mw:wood_hit_04", "mw:wood_cracking_03", "crack:impactwood10"), ("s2:wood_hit_03", "mw:wood_cracking_01", "crack:impactwood12"))])
hits("plywood", 0.45, [[(src(b), 1.0, 0, None), (src(c), 0.45, 0.002, (HP, 600))] for b, c in (("mw:wood_hit_07", "mw:wood_cracking_02"), ("mw:wood_slam_01", "mw:wood_cracking_04"), ("s1:wooden_03", "mw:wood_cracking_01"))])
hits("cardboard", 0.35, [[(src(b, 1.1), 1.0, 0, (LP, 1600)), (src(c), 0.4, 0, (HP, 500))] for b, c in (("mw:wood_hit_05", "s1:paper_01"), ("s2:hit_02", "s1:paper_03"))])
hits("steel", 0.8, [[(crack(i + 1), 0.45, 0, (HP, 1500)), (src(b), 1.0, 0, None), (src(c, s), 0.45, 0, (HP, 500))]
                    for i, (b, c, s) in enumerate((("mw:metal_hit_02", "s1:gong_01", 0.55), ("mw:metal_hit_04", "s1:bell_02", 1.5), ("mw:hammer_01", "s1:gong_01", 0.7), ("mw:metal_hit_05", "s1:bell_01", 1.8)))])
hits("sheet", 0.8, [[(src(b), 1.0, 0, None), (src(c), 0.5, 0, None)] for b, c in (("mw:metal_sheet_01", "s1:metal_06"), ("mw:metal_sheet_02", "s1:metal_05"), ("mw:metal_sheet_04", "s2:metal_hit_01"), ("mw:metal_sheet_03", "s1:metal_03"))])
hits("glass", 1.0, [[(crack(i), 0.3, 0, (HP, 1200)), (src(b), 1.0, 0, None), (src(c), 0.6, 0.05, (HP, 800)), (src(d), 0.4, 0.2, (HP, 1200))]
                    for i, (b, c, d) in enumerate((("s1:glass_04", "s2:glass_03", "s2:glass_05"), ("s1:glass_05", "s2:glass_02", "s1:dishes_02"), ("s1:glass_03", "s2:glass_05", "s2:glass_06"), ("s1:glass_01", "s1:glass_04", "s2:glass_02")))])
hits("plastic", 0.3, [[(src(b), 1.0, 0, None), (src("s1:hit_02"), 0.4, 0, None)] for b in ("s2:misc_07", "s1:switch_01", "s1:hit_01")])
hits("soft", 0.3, [[(src(b), 1.0, 0, (LP, s))] for b, s in (("mw:wood_hit_09", 500), ("s2:hit_02", 600), ("s2:wood_hit_01", 450))])
hits("sand", 0.55, [[(src(b), 1.0, 0, (LP, 500)), (stone(i, 0.7), 0.35, 0.01, (LP, 5000)), (src("s2:air_03"), 0.18, 0.01, None)] for i, b in enumerate(("mw:wood_hit_09", "s2:hit_02", "s2:wood_hit_01"))])
hits("leaves", 0.35, [[(src(b), 1.0, 0, (HP, 700))] for b in ("s1:paper_02", "s1:paper_04", "s1:noise_01")], -6)

# Upadek brył i gruzu (głębiej i dłużej niż trafienie).
def fall(kind, dur, variants):
    for i, l in enumerate(variants): save(f"fall_{kind}-{i + 1}", norm(filt(mix(dur, *l, drive=1.8), HP, 32), -2), 72)
fall("stone", 1.1, [[(src(b, 1.7), 1.0, 0, (LP, 1100)), (stone(i, 1.8), 0.55, 0.01, None), (stone(i + 1, 1.3), 0.3, 0.2, None)] for i, b in enumerate(("s1:slam_02", "s1:slam_03", "crack:impactwood05", "s2:hit_01"))])
fall("wood", 0.9, [[(src(b), 1.0, 0, None), (src(c), 0.5, 0.08, None)] for b, c in (("crack:impactwood15", "mw:wood_falling_04"), ("crack:impactwood11", "mw:wood_falling_02"), ("crack:impactwood24", "mw:wood_falling_05"), ("crack:impactwood07", "mw:wood_falling_03"))])
fall("metal", 1.2, [[(src(b, 1.4), 1.0, 0, None), (src(c), 0.5, 0.05, None)] for b, c in (("mw:metal_slam_01", "mw:metal_falling_01"), ("s1:metal_08", "mw:metal_falling_02"), ("s1:metal_12", "mw:metal_sheet_03"))])
fall("glass", 1.0, [[(src(b), 1.0, 0, None), (src(c), 0.7, 0.12, None)] for b, c in (("s1:glass_05", "s2:glass_02"), ("s2:glass_03", "s1:dishes_01"), ("s1:glass_04", "s2:glass_05"))])

# Wybuchy: stereo.
sub = lambda f0, f1, dur: (lambda t: np.repeat((np.sin(2 * np.pi * (f1 * t + (f0 - f1) * 0.12 * (1 - np.exp(-t / 0.12)))) * np.exp(-t / (dur / 4)))[:, None], 2, 1))(np.arange(int(dur * R)) / R)
rubble = lambda i: (src(f"s2:stones_0{i % 3 + 1}", 1.5, 2), src(f"s2:stones_0{(i + 1) % 3 + 1}", 1.1, 2))
for i, (a, b, s) in enumerate((("bang:cannon_01", "bang:bang_01", 1.9), ("bang:bang_09", "bang:cannon_04", 2.1), ("bang:bang_03", "bang:cannon_02", 1.7), ("bang:cannon_04", "bang:bang_06", 2.3))):
    r1, r2 = rubble(i)
    x = mix(3.4, (src(a, s, 2), 1.0, 0, None), (src(b, 1.15, 2), 0.7, 0, (HP, 250)), (sub(75, 26, 1.6), 0.9, 0, None), (src("s2:thunder_01", 1.0 + 0.12 * i, 2), 0.55, 0.05, None), (r1, 0.10, 0.7, None), (r2, 0.08, 1.05, None), drive=3.2, fade=0.55)
    save(f"boom_near-{i + 1}", norm(filt(x, HP, 24), -1), 112)
for i, (a, s) in enumerate((("bang:fw_06", 2.2), ("bang:bang_03", 2.6), ("bang:fw_03", 2.4))):
    x = mix(4.2, (src(a, s, 2), 1.0, 0, (LP, 900)), (src("s2:thunder_01", 1.15 + 0.15 * i, 2), 0.9, 0.04, (LP, 1200)), (sub(55, 24, 2.0), 0.5, 0, None), drive=2.0, fade=0.6)
    save(f"boom_far-{i + 1}", norm(filt(x, HP, 24), -1), 96)

# Granatnik: ładunek startowy (głuchy, krótki) i silnik rakiety (syk powietrza z nagrania, zapłon po ok. 0,1 s).
for i, (a, s) in enumerate((("bang:cannon_02", 1.5), ("bang:bang_07", 1.6))):
    x = mix(2.3, (src(a, s, 2), 1.0, 0, None), (sub(95, 38, 0.7), 0.7, 0, None), (src("s2:air_01", 1.35, 2), 0.42, 0.06, (LP, 5200)), (src("s2:air_02", 1.8, 2), 0.35, 0.09, (LP, 3000)), drive=2.6, fade=0.6)
    save(f"rpg_launch-{i + 1}", norm(filt(x, HP, 30), -1), 104)
