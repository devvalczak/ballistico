"""Buduje animacje zombie (public/models/zombies/anims.bin + anims.json) z mocapu.

Użycie: python build_anims.py <katalog 100STYLE> <katalog cmu .bvh> <bodies.json> <katalog wyjściowy>
Źródła: 100STYLE (Mason, Starke, Komura 2022, CC BY 4.0), CMU Graphics Lab Motion Capture Database (bez ograniczeń użycia).

Przeniesienie ruchu: globalny obrót kości źródła względem jej pozy T, złożony z obrotem pozy spoczynkowej celu na pozę T
(najkrótszy łuk między kierunkami kości). Droga postaci jest wycięta (chód „w miejscu”), a przebyta droga zapisana na klatkę
(`dist`), więc gra odtwarza klip w tempie rzeczywistego ruchu i stopy się nie ślizgają. Pętle: para klatek o najmniejszej różnicy
pozy i prędkości, sklejona przenikaniem. Zdarzenia `steps`: chwile postawienia stopy (dźwięk kroków).
"""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bvh import load

STYLE, CMU, BODIES, OUT = sys.argv[1:5]
FPS = 30
B = json.load(open(BODIES)); BONES, PAR = B["bones"], B["parents"]
J = np.mean([[b["joints"][n] for n in BONES] for b in B["bodies"]], 0)
ANIM = [b for b in BONES if b != "jaw" and not b.startswith("fing")]

def style_map():
    m = dict(hips="Hips", spineA="Chest", spineB="Chest2", chest="Chest4", neck="Neck", head="Head")
    for s, S in (("L", "Left"), ("R", "Right")):
        m |= {f"clav{s}": S + "Collar", f"uarm{s}": S + "Shoulder", f"farm{s}": S + "Elbow", f"hand{s}": S + "Wrist",
              f"thigh{s}": S + "Hip", f"shin{s}": S + "Knee", f"foot{s}": S + "Ankle", f"toe{s}": S + "Toe"}
    return m
def cmu_map():
    m = dict(hips="Hips", spineA="LowerBack", spineB="Spine", chest="Spine1", neck="Neck", head="Head")
    for s, S in (("L", "Left"), ("R", "Right")):
        m |= {f"clav{s}": S + "Shoulder", f"uarm{s}": S + "Arm", f"farm{s}": S + "ForeArm", f"hand{s}": S + "Hand",
              f"thigh{s}": S + "UpLeg", f"shin{s}": S + "Leg", f"foot{s}": S + "Foot", f"toe{s}": S + "ToeBase"}
    return m
CHILD = {}
for s in "LR": CHILD |= {f"uarm{s}": f"farm{s}", f"farm{s}": f"hand{s}", f"hand{s}": f"fing{s}", f"thigh{s}": f"shin{s}", f"shin{s}": f"foot{s}", f"foot{s}": f"toe{s}"}
C = np.diag([-1.0, 1, -1])

def arc(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b); v = np.cross(a, b); c = a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)
def ry(a):
    c, s = np.cos(a), np.sin(a); o = np.zeros(np.shape(a) + (3, 3)); o[..., 0, 0] = c; o[..., 0, 2] = s; o[..., 1, 1] = 1; o[..., 2, 0] = -s; o[..., 2, 2] = c
    return o
def smooth(x, w):
    k = np.hanning(2 * w + 1); k /= k.sum(); p = np.pad(x, [(w, w)] + [(0, 0)] * (x.ndim - 1), mode="edge")
    return np.apply_along_axis(lambda q: np.convolve(q, k, "valid"), 0, p)
def quat(R):
    m = R; t = np.stack([1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2], 1 + m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2]], -1)
    i = t.argmax(-1); q = np.zeros(m.shape[:-2] + (4,))
    a = [np.stack([t[..., 0], m[..., 0, 1] + m[..., 1, 0], m[..., 0, 2] + m[..., 2, 0], m[..., 2, 1] - m[..., 1, 2]], -1),
         np.stack([m[..., 0, 1] + m[..., 1, 0], t[..., 1], m[..., 1, 2] + m[..., 2, 1], m[..., 0, 2] - m[..., 2, 0]], -1),
         np.stack([m[..., 0, 2] + m[..., 2, 0], m[..., 1, 2] + m[..., 2, 1], t[..., 2], m[..., 1, 0] - m[..., 0, 1]], -1),
         np.stack([m[..., 2, 1] - m[..., 1, 2], m[..., 0, 2] - m[..., 2, 0], m[..., 1, 0] - m[..., 0, 1], t[..., 3]], -1)]
    for k in range(4): q[i == k] = a[k][i == k]
    return q / np.linalg.norm(q, axis=-1, keepdims=True)

def retarget(path, cmu, f0, f1):
    d = load(path); m = cmu_map() if cmu else style_map(); ix = [d["names"].index(m[b]) for b in ANIM]
    step = round(1 / FPS / d["dt"]); fr = np.arange(f0, min(f1, d["n"]), step)
    if cmu: Gr = d["G"][0]; Pr = d["P"][0]
    else:
        Gr = np.tile(np.eye(3), (len(d["names"]), 1, 1)); Pr = np.zeros((len(d["names"]), 3))
        for j, p in enumerate(d["par"]): Pr[j] = d["off"][j] + (Pr[p] if p >= 0 else 0)
    G = np.zeros((len(fr), len(BONES), 3, 3)); G[:] = np.eye(3)
    for b, s in zip(ANIM, ix):
        A = np.eye(3)
        if b in CHILD:
            c = CHILD[b]
            if c in ANIM:
                src = C @ (Pr[ix[ANIM.index(c)]] - Pr[s])
                A = arc(J[BONES.index(c)] - J[BONES.index(b)], src)
            else: A = keepA  # dłoń: ta sama poprawka co przedramię
            keepA = A
        G[:, BONES.index(b)] = C @ (d["G"][fr, s] @ Gr[s].T) @ C @ A
    for i, b in enumerate(BONES):
        if b not in ANIM: G[:, i] = G[:, PAR[i]]
    # Skala: długość nóg celu / źródła.
    leg = lambda P, n: sum(np.linalg.norm(P[n(a)] - P[n(b)]) for a, b in (("thighL", "shinL"), ("shinL", "footL")))
    k = leg(J, BONES.index) / leg(Pr, lambda b: ix[ANIM.index(b)])
    hips = (d["P"][fr, ix[0]] @ C) * k
    return G, hips

def fk(G, hips):
    P = np.zeros(G.shape[:2] + (3,)); P[:, 0] = hips
    for i in range(1, len(BONES)): P[:, i] = P[:, PAR[i]] + (G[:, PAR[i]] @ (J[i] - J[PAR[i]]))
    return P

def loco(name, path, cmu, f0, f1, lo, hi):
    """Klip chodu: wycięty kierunek i droga, najlepsza pętla o długości lo..hi sekund."""
    G, h = retarget(path, cmu, f0, f1)
    fwd = -G[:, 0, :, 2]; yaw = np.unwrap(np.arctan2(-fwd[:, 0], -fwd[:, 2])); yaw = smooth(yaw, 15 if hi > 2 else 8)
    path_xz = smooth(h[:, [0, 2]], 12 if hi > 1 else 6); v = np.gradient(path_xz, axis=0)
    if name not in ("idle", "crawl"):
        # Przód klipu = średni kierunek drogi, nie bioder: aktorzy chodzą ze stale skręconą miednicą (utykanie 14°) i postać szłaby bokiem.
        yaw = yaw + np.arctan2((v[:, 0] * -np.cos(yaw) + v[:, 1] * np.sin(yaw)).sum(), (v[:, 0] * -np.sin(yaw) + v[:, 1] * -np.cos(yaw)).sum())
    sp = -(v[:, 0] * np.sin(yaw) + v[:, 1] * np.cos(yaw)); sp = np.maximum(sp, 0)
    R = ry(-yaw); G = R[:, None] @ G
    off = h.copy(); off[:, [0, 2]] -= path_xz; off = (R @ off[..., None])[..., 0]
    P = fk(G, off); ft = P[:, [BONES.index("toeL"), BONES.index("toeR")], 1].min(1)
    off[:, 1] += J[BONES.index("toeL")][1] - np.percentile(ft, 8); P = fk(G, off)
    X = P.reshape(len(P), -1); V = np.gradient(X, axis=0) * 6; Z = np.c_[X, V, sp[:, None] * 60]
    best = (1e9, 0, 0); n = len(Z)
    for i in range(8, n - int(lo * FPS) - 8, 2):
        js = np.arange(i + int(lo * FPS), min(i + int(hi * FPS), n - 8))
        # unikamy zakrętów: średni skręt w oknie małą karą
        e = ((Z[js] - Z[i]) ** 2).sum(1) + 6.0 * np.abs(yaw[js] - yaw[i]) / (js - i) * FPS
        k = e.argmin()
        if e[k] < best[0]: best = (e[k], i, js[k])
    e, a, b = best; N = b - a; q = quat_local(G); X = 8 if N > 60 else 5
    Q = q[a:b].copy(); O = off[a:b].copy(); D = sp[a:b].copy()
    for f in range(X):  # przenikanie końca w klatki sprzed początku
        w = (f + 1) / (X + 1); src = q[a - X + f]; s = np.sign((Q[N - X + f] * src).sum(-1, keepdims=True)); m = Q[N - X + f] * (1 - w) + src * s * w
        Q[N - X + f] = m / np.linalg.norm(m, axis=-1, keepdims=True); O[N - X + f] = O[N - X + f] * (1 - w) + off[a - X + f] * w
    dist = np.r_[0, np.cumsum(D)]
    PP = P[a:b]; steps = []
    for t in ("toeL", "toeR"):
        y = PP[:, BONES.index(t), 1]; z = PP[:, BONES.index(t), 2]; on = y < np.percentile(y, 5) + 0.035
        steps += [f for f in range(N) if on[f] and not on[f - 1] and not on[f - 2]]
    print(f"{name}: {N} klatek ({N / FPS:.1f} s), błąd pętli {e:.3f}, prędkość {dist[-1] / N * FPS:.2f} m/s, kroki {len(steps)}")
    return dict(name=name, frames=int(N), loop=True, dist=dist.round(4).tolist(), steps=sorted(steps)), Q, O

def quat_local(G):
    return quat(np.stack([G[:, i] if p < 0 else np.swapaxes(G[:, p], 1, 2) @ G[:, i] for i, p in enumerate(PAR)], 1))

def once(name, path, f0, f1):
    """Klip jednorazowy (wstawanie): koniec w początku układu, przodem do -z."""
    G, h = retarget(path, True, f0, f1); f = -G[-1, 0, :, 2]; yaw = np.arctan2(-f[0], -f[2]); R = ry(np.array(-yaw))
    G = R @ G; h = h - h[-1] * [1, 0, 1]; h = h @ R.T; P = fk(G, h)
    # Wysokość: stojąca postać ma stopy na podłodze; leżąca nie może wchodzić pod posadzkę (promień ciała ok. 9 cm).
    h[:, 1] += J[BONES.index("toeL")][1] - P[-1, [BONES.index("toeL"), BONES.index("toeR")], 1].min(); P = fk(G, h)
    core = [BONES.index(b) for b in ("hips", "spineB", "chest", "head")]; ends = [BONES.index(b) for b in ("toeL", "toeR", "handL", "handR", "farmL", "farmR", "shinL", "shinR")]
    need = np.maximum(0.10 - P[:, core, 1].min(1), 0.045 - P[:, ends, 1].min(1)); h[:, 1] += smooth(np.maximum(need, 0), 4)
    P = fk(G, h); up = P[0, BONES.index("neck")] - P[0, 0]
    print(f"{name}: {len(G)} klatek ({len(G) / FPS:.1f} s), kierunek leżenia {np.degrees(np.arctan2(-up[0], -up[2])):.0f}°")
    return dict(name=name, frames=len(G), loop=False, lie=round(float(np.arctan2(-up[0], -up[2])), 4), dist=[], steps=[]), quat_local(G), h

S = lambda n: f"{STYLE}/{n.split('_')[0]}/{n}.bvh"
clips = [
    loco("shamble", S("Zombie_FW"), False, 413, 5000, 7, 13), loco("shamble2", S("Zombie_FW"), False, 5200, 10051, 5, 9),
    loco("limp", S("LimpRight_FW"), False, 317, 8777, 5, 10),
    loco("drunk", S("Drunk_FW"), False, 417, 7327, 7, 13), loco("hurry", S("Zombie_FR"), False, 396, 4656, 3, 7),
    loco("run", f"{CMU}/35_17.bvh", True, 1, 168, 0.6, 0.85),
    loco("idle", S("Zombie_ID"), False, 566, 1614, 4, 9), loco("crawl", f"{CMU}/111_03.bvh", True, 560, 1150, 1.4, 3.6),
    once("getupFront", f"{CMU}/140_01.bvh", 120, 625), once("getupBack", f"{CMU}/140_09.bvh", 60, 560)]
buf, off, meta = [], 0, []
for m, q, o in clips:
    ib = [BONES.index(b) for b in ANIM]
    Q = np.round(q[:, ib] * 32767).astype("<i2"); O = np.round(o * 8192).astype("<i2")
    m["offset"] = off; b = Q.tobytes() + np.c_[O, np.zeros(len(O), "<i2")].astype("<i2").tobytes(); buf.append(b); off += len(b); meta.append(m)
open(f"{OUT}/anims.bin", "wb").write(b"".join(buf))
json.dump(dict(comment="Generuje tools/zombie/build_anims.py (100STYLE CC BY 4.0, CMU mocap). Klip: frames×kości×4 int16 (kwaternion lokalny), potem frames×4 int16 (biodra, 1/8192 m).",
               fps=FPS, bones=ANIM, rest=J.round(5).tolist(), clips=meta), open(f"{OUT}/anims.json", "w"), ensure_ascii=False)
print("bajtów", off)
