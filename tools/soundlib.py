"""Wspólne narzędzia budowy próbek dźwięku (build_sounds.py, build_fx_sounds.py). Wymaga ffmpeg, numpy, scipy."""
import subprocess
import numpy as np
from scipy.signal import butter, sosfilt
R = 48000
OUT = "."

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
