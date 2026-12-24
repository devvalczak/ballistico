"""Buduje próbki dźwięku gry (public/sounds/*.ogg, Opus) z nagrań CC0.

Użycie: python build_sounds.py <Prepared SFX Library> <katalog z nagraniami przeładowań> <katalog zombies wav> <katalog 80-CC0 ogg> <public/sounds>
Źródła (docs/SOURCES.md „Dźwięk”, data/credits.json): The Free Firearm Sound Library, OpenGameArt gun-reload-*, zombies-sound-pack, 80 CC0 creature SFX.

Strzał: nagranie z bliska (uderzenie, mechanika) + nagranie z kilkunastu metrów (ciało huku, ogon), wyrównane do chwili strzału,
z podbiciem dołu i miękkim nasyceniem (mikrofon nie oddaje zakresu dynamiki strzału). Każda kombinacja daje osobną wersję.
"""
import os, subprocess, sys
import numpy as np
from scipy.signal import butter, sosfilt
FF, RL, ZO, CR, OUT = sys.argv[1:6]
R = 48000
os.makedirs(OUT, exist_ok=True)

def load(p, ch=2):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-ac", str(ch), "-ar", str(R), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, "<f4").reshape(-1, ch).copy()
def save(name, x, kbps):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(R), "-ac", str(x.shape[1]), "-i", "-", "-c:a", "libopus", "-b:a", f"{kbps}k", f"{OUT}/{name}.ogg"], input=x.astype("<f4").tobytes(), check=True)
    print(f"{name}: {len(x) / R:.2f} s, szczyt {20 * np.log10(np.abs(x).max()):.1f} dB, RMS {10 * np.log10((x[:R // 5] ** 2).mean()):.1f} dB")
def filt(x, kind, hz, order=2): return sosfilt(butter(order, hz, kind, fs=R, output="sos"), x, axis=0)
def cut(x, t, dur, pre=0.002, fade=0.35):
    """Fragment od pierwszego silnego narastania w pobliżu t (dokładnie do próbki)."""
    a = int((t - 0.03) * R); w = np.abs(x[a:a + int(0.09 * R)]).max(1); a += int(np.argmax(w > w.max() * 0.12)) - int(pre * R)
    y = x[a:a + int(dur * R)].copy()
    n = int(dur * R * fade); y[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))[:, None] ** 2 if len(y) >= n else 1
    m = int(0.001 * R); y[:m] *= np.linspace(0, 1, m)[:, None]
    return y
def norm(x, db=-1): return x * (10 ** (db / 20) / np.abs(x).max())

def shots(name, near, nt, mid, mt, dur, low, drive, bg):
    N, M = load(f"{FF}/{near}.wav"), load(f"{FF}/{mid}.wav"); k = 0
    for i, a in enumerate(nt):
        for j, b in enumerate(mt):
            if k >= 4 or (len(nt) > 2 and (i + j) % 2): continue
            n, m = norm(cut(N, a, dur), 0), norm(cut(M, b, dur), 0)
            x = filt(n, "highpass", 35) + bg * filt(m, "highpass", 35)
            x = x + low * filt(x, "lowpass", 160)
            x = np.tanh(norm(x, 0) * drive)
            k += 1; save(f"{name}-{k}", norm(x), 112)

shots("shot_9x19", "Walther PPQ/X_39P", [1.41, 6.44, 10.66], "Walther PPQ/X_31P", [1.08, 5.24], 1.2, 0.9, 2.6, 0.5)
shots("shot_556", "AR-15/D_32P", [0.70, 5.64], "AR-15/D_24P", [0.55, 3.91], 1.5, 1.1, 3.2, 0.7)
shots("shot_762", "Tikka/W_29P", [0.57, 5.66], "Mosin Nagant/M_26P", [1.14, 6.10], 1.7, 1.3, 3.4, 0.75)
shots("shot_12ga", "CD/H_21P", [0.46, 3.08], "CD/H_16P", [0.60, 4.12], 1.8, 1.5, 3.4, 0.7)

def clip(name, path, t, dur, db=-3):
    x = load(path); save(name, norm(cut(filt(x, "highpass", 90), t, dur, fade=0.4), db), 80)
ar, hg = f"{RL}/ar_reload.wav", f"{RL}/handgun_reload.wav"; sg = f"{RL}/sg/ShotgunSounds"
clip("rl_release", ar, 0.26, 0.16, -8); clip("rl_magOut", hg, 0.10, 0.28, -7); clip("rl_magIn", ar, 1.04, 0.14, -3)
clip("rl_bolt", f"{RL}/shotguncock.wav", 0.05, 0.15, -5); clip("rl_boltHome", ar, 1.28, 0.26, -2)
clip("rl_pistolIn", hg, 0.69, 0.25, -4); clip("rl_slide", hg, 1.03, 0.14, -6); clip("rl_slideHome", hg, 1.19, 0.36, -3)
for i, t in enumerate((0.52, 1.62, 2.67, 3.73)): clip(f"rl_shell-{i + 1}", f"{sg}/4 Shell Reload.mp3", t, 0.34, -4)
clip("rl_pumpBack", f"{sg}/4 Shell Reload.mp3", 4.50, 0.075, -4); clip("rl_pumpFwd", f"{sg}/4 Shell Reload.mp3", 4.58, 0.36, -2)
clip("rl_dry", f"{RL}/clipload1.wav", 0.12, 0.10, -8)

def voice(kind, files):
    for i, p in enumerate(files):
        x = load(p, 1); e = np.abs(x[:, 0]) > 0.02 * np.abs(x).max(); a, b = np.argmax(e), len(e) - np.argmax(e[::-1])
        x = x[a:b]; n = min(len(x) // 5, 3000); x[-n:] *= np.linspace(1, 0, n)[:, None]
        x = filt(x, "highpass", 70); x = np.tanh(norm(x, 0) * 1.8)
        # Wyrównanie głośności: nagrania różnią się o kilkanaście dB.
        save(f"z_{kind}-{i + 1}", norm(x, -1) * min(1, 10 ** (-14 / 20) / np.sqrt((x ** 2).mean())), 64)
z = lambda *n: [f"{ZO}/zombie-{i}.wav" for i in n]; c = lambda *n: [f"{CR}/{i}.ogg" for i in n]
voice("groan", z(16, 17, 18, 19, 20, 21, 15, 9) + c("monster_01", "monster_06"))
voice("snarl", z(1, 8, 23, 12) + c("roar_02", "monster_03", "troll_02"))
voice("pain", z(5, 6, 7, 11, 13, 24) + c("monster_05"))
voice("death", z(17, 21) + c("monster_04", "monster_07", "burble_01"))
voice("gore", c("eat_01", "eat_02", "eat_04", "spit_02"))
voice("hurt", c("hurt_01", "hurt_02", "hurt_04"))
