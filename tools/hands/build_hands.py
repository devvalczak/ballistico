"""Buduje rękę strzelca (public/models/hands/hand.glb, prawa; lewa = odbicie w grze) z zasobów MakeHuman (CC0).

Użycie: python tools/hands/build_hands.py <katalog makehuman/data> <katalog makehuman_system_assets_cc0> <katalog wyjściowy>
Układ dłoni (m): początek = środek wewnętrznej strony dłoni (powierzchnia skóry), X = w stronę kciuka, Y = kierunek palców, Z = od dłoni na zewnątrz.
Kości: hand (korzeń), forearm (początek w nadgarstku, -Y w stronę łokcia), f1-1 ... f5-3; obrót kości wokół własnego X zgina palec do dłoni.
Siatka: skóra (jedno zagęszczenie Catmulla-Clarka) i rękaw (rura z fałdami i mankietem).
"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
code = open(os.path.join(HERE, "../zombie/build_models.py"), encoding="utf8").read()
exec(compile(code[:code.index("def build(")], "build_models", "exec"))  # wczytywanie MakeHuman, szum, kolory

V = BASE_V.copy()
def T(rel, w):
    i, d = load_target(rel); V[i] += d * w
T("macrodetails/caucasian-male-young", 1); T("macrodetails/universal-male-young-averagemuscle-averageweight", 1)
J = lambda b, e="head": joint(V, b + ".R", e)
unit = lambda v: v / np.linalg.norm(v)
wrist = J("wrist"); k1 = {i: J(f"finger{i}-1") for i in range(1, 6)}
f = unit((k1[2] + k1[3] + k1[4] + k1[5]) / 4 - wrist); a = k1[2] - k1[5]; a = unit(a - f * (a @ f)); n = np.cross(a, f)
FR = np.stack([a, f, n])
hv = np.array([b.startswith("finger") or b.startswith("wrist") or b.startswith("metacarpal") for b in FULL]) & np.array([b.endswith(".R") for b in FULL])
arm = np.array([b.startswith("lowerarm") and b.endswith(".R") for b in FULL])
wh, wa = W_FULL[:, hv].sum(1), W_FULL[:, arm].sum(1)
mid = wrist * 0.4 + (k1[3] + k1[4]) / 2 * 0.6
sel = np.where(wh > 0.5)[0]; q = (V[sel] - mid) @ FR.T
near = np.hypot(q[:, 0], q[:, 1]) < 0.2
# Dłoń: znak normalnej sprawdza kierunek zgięcia palców w pozie spoczynkowej (końce palców leżą po stronie dłoni).
tips = (np.mean([J(f"finger{i}-3", "tail") for i in (2, 3, 4, 5)], 0) - mid) @ FR.T
print("końce palców względem dłoni (dm):", tips.round(3), "dłoń z:", q[near][:, 2].min().round(3), q[near][:, 2].max().round(3))
org = mid + n * q[near][:, 2].max()
conv = lambda p: ((p - org) @ FR.T) * 0.1

faces = [[(v, t) for v, t in fc] for g, fc in BASE_F if g == "body"]
P0 = conv(V); el = conv(J("lowerarm01")); wr = conv(wrist); axis = unit(el - wr)
keep = [fc for fc in faces if all(wh[v] + wa[v] > 0.6 and (P0[v] - wr) @ axis < 0.085 for v, _ in fc)]
used = sorted({v for fc in keep for v, _ in fc}); ix = {v: i for i, v in enumerate(used)}

BN = ["hand", "forearm"] + [f"f{i}-{k}" for i in range(1, 6) for k in (1, 2, 3)]
def owner(b):
    if b.startswith("lowerarm"): return 1
    if b.startswith("finger") and b.endswith(".R"): return 2 + (int(b[6]) - 1) * 3 + int(b[8]) - 1
    return 0
W = np.zeros((len(used), len(BN)))
for i, b in enumerate(FULL): W[:, owner(b)] += W_FULL[used][:, i]
W /= W.sum(1, keepdims=True)
P = P0[used]; F = [[ix[v] for v, _ in fc] for fc in keep]; UV = [np.array([BASE_VT[t] for _, t in fc]) for fc in keep]
print("ściany", len(F), "długość dłoni (m):", np.round(P[:, 1].max() - wr[1], 3))

def subdivide(P, W, F, UV):
    D = np.c_[P, W]; edges = {}
    for i, fc in enumerate(F):
        for j in range(len(fc)): edges.setdefault(tuple(sorted((fc[j], fc[(j + 1) % len(fc)]))), []).append(i)
    C = np.array([D[fc].mean(0) for fc in F]); nV, nF = len(D), len(F)
    ei = {e: nV + nF + i for i, e in enumerate(edges)}
    E = np.array([(D[e[0]] + D[e[1]]) / 2 if len(fs) < 2 else (D[e[0]] + D[e[1]] + C[fs[0]] + C[fs[1]]) / 4 for e, fs in edges.items()])
    fsum, fcnt, msum, mcnt = np.zeros_like(D), np.zeros(nV), np.zeros_like(D), np.zeros(nV); bs, bc = np.zeros_like(D), np.zeros(nV)
    for i, fc in enumerate(F):
        for v in fc: fsum[v] += C[i]; fcnt[v] += 1
    for (x, y), fs in edges.items():
        m = (D[x] + D[y]) / 2
        for v in (x, y):
            msum[v] += m; mcnt[v] += 1
            if len(fs) < 2: bs[v] += m; bc[v] += 1
    N = fcnt[:, None]; V2 = (fsum / N + 2 * msum / mcnt[:, None] + (N - 3) * D) / N
    b = bc > 0; V2[b] = D[b] * 0.5 + bs[b] / bc[b][:, None] * 0.5
    D2 = np.r_[V2, C, E]; F2, U2 = [], []
    for i, fc in enumerate(F):
        m = len(fc); u = UV[i]; c = u.mean(0)
        for j in range(m):
            e1, e0 = ei[tuple(sorted((fc[j], fc[(j + 1) % m])))], ei[tuple(sorted((fc[j - 1], fc[j])))]
            F2.append([fc[j], e1, nV + i, e0]); U2.append(np.array([u[j], (u[j] + u[(j + 1) % m]) / 2, c, (u[j] + u[j - 1]) / 2]))
    return D2[:, :3], D2[:, 3:], F2, U2
P, W, F, UV = subdivide(P, W, F, UV)
fn = np.zeros_like(P)
for fc in F: fn[fc] += np.cross(P[fc[2]] - P[fc[0]], P[fc[3]] - P[fc[1]])
NO = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)

# Atlas: wyspa dłoni i wyspa przedramienia (u góry 0..0,62 wysokości, niżej reszta).
skin = Image.open(os.path.join(SYS, "skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png")).convert("RGB"); TW, TH = skin.size
isl = np.array([(1 - u[:, 1]).mean() > 0.79 for u in UV])
def crop(m):
    u = np.concatenate([UV[i] for i in np.where(m)[0]]); lo, hi = u.min(0) - 0.004, u.max(0) + 0.004
    return lo, hi, skin.crop((int(lo[0] * TW), int((1 - hi[1]) * TH), int(hi[0] * TW), int((1 - lo[1]) * TH)))
S2 = 1024; tex = Image.new("RGB", (S2, S2)); rects = {}
for m, y0, h in ((True, 0, 768), (False, 768, 256)):
    if not (isl == m).any(): continue
    lo, hi, im = crop(isl == m); tex.paste(im.resize((S2, h), Image.LANCZOS), (0, y0)); rects[m] = (lo, hi, y0 / S2, h / S2); print("wyspa", m, lo.round(3), hi.round(3), im.size)
def auv(u, m): lo, hi, y0, h = rects[m]; q = (u - lo) / (hi - lo); return np.c_[q[:, 0], y0 + (1 - q[:, 1]) * h]
pos, nor, uv, wei, tri, seen = [], [], [], [], [], {}
for fc, u, m in zip(F, UV, isl):
    w = auv(u, m); ids = []
    for v, t in zip(fc, w):
        key = (v, *np.round(t * 4096).astype(int))
        if key not in seen: seen[key] = len(pos); pos.append(P[v]); nor.append(NO[v]); uv.append(t); wei.append(W[v])
        ids.append(seen[key])
    tri += [(ids[0], ids[1], ids[2]), (ids[0], ids[2], ids[3])]
if np.linalg.det(FR) < 0: tri = [(x, z, y) for x, y, z in tri]
skinM = [np.array(x) for x in (pos, nor, uv, wei, tri)]

# Rękaw: pierścienie wokół przedramienia, promień z przekroju skóry + luz, fałdy, mankiet podwinięty do środka.
e1 = unit(np.array([1., 0, 0]) - axis * axis[0]); e2 = np.cross(axis, e1)
body = P0[(wa + wh) > 0.6]; s_ = (body - wr) @ axis; L = np.linalg.norm(el - wr)
def raw(s):
    m = np.abs(s_ - np.clip(s, 0, L * 0.92)) < 0.03; p = body[m] - wr; return np.abs(p @ e1 - np.median(p @ e1)).max(), np.abs(p @ e2 - np.median(p @ e2)).max(), np.median(p @ e1), np.median(p @ e2)
# Pierścienie siatki bazowej leżą co ok. 3 cm: przekrój wygładzony wzdłuż ręki (inaczej rękaw wychodzi w harmonijkę).
gs = np.arange(-0.05, L + 0.5, 0.004); tab = ndi.gaussian_filter1d(np.array([raw(x) for x in gs]), 9, axis=0, mode="nearest")
def radii(s): return [np.interp(s, gs, tab[:, c]) for c in range(4)]
rows, NU = [], 40; st = 0.022
prof = [(st + 0.012, -0.0045), (st + 0.002, -0.0035), (st, -0.0005), (st, 0.0035)] + [(st + x, 0.0045) for x in (0.004, 0.018, 0.032, 0.036)] + [(st + 0.038, 0.0025)] + [(s, 0.0035) for s in np.linspace(st + 0.042, L + 0.42, 120)]
th = np.arange(NU + 1) / NU * 2 * np.pi; sp = []
for s, off in prof:
    ra, rb, c1, c2 = radii(s); cuff = s < st + 0.04
    d = np.stack([np.cos(th), np.sin(th)], 1); q3 = np.c_[d * 0.05, np.full(NU + 1, s)]
    # Fałdy ukośne, nieregularne (szum rozciągnięty w poprzek rękawa), najgłębsze przy łokciu.
    qf = np.c_[d * 0.1, np.full(NU + 1, s * 1.5)] + 0.02 * (fbm(q3, 9, 21, 2) - 0.5)[:, None]
    fold = 0 if cuff else (0.014 * (fbm(qf, 13, 3, 2) - 0.45) + 0.006 * (fbm(qf, 30, 9, 2) - 0.5)) * (0.45 + 0.55 * ss(0.1, 0.26, np.array(s))) * ss(st + 0.036, st + 0.06, np.array(s)) - 0.002
    ex = 0.0025 + 0.008 * max(0, s - 0.08); r1, r2 = (ra + off + ex) + fold, (rb + off + ex) + fold
    sp.append(wr + axis * s + e1 * (c1 + d[:, :1] * np.asarray(r1).reshape(-1, 1)) + e2 * (c2 + d[:, 1:] * np.asarray(r2).reshape(-1, 1)))
sp = np.array(sp); sp[:, -1] = sp[:, 0]; R_ = len(prof); G = np.arange(R_ * (NU + 1)).reshape(R_, NU + 1)
arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(sp[:, 0], axis=0), axis=1))]
suv = np.stack([np.tile(np.arange(NU + 1) / NU * 0.26 / 0.04, (R_, 1)), np.tile((arc / 0.04)[:, None], (1, NU + 1))], -1).reshape(-1, 2)
st3 = np.concatenate([np.stack([G[:-1, :-1], G[1:, :-1], G[1:, 1:]], -1).reshape(-1, 3), np.stack([G[:-1, :-1], G[1:, 1:], G[:-1, 1:]], -1).reshape(-1, 3)])
sP = sp.reshape(-1, 3); fnn = np.cross(sP[st3[:, 1]] - sP[st3[:, 0]], sP[st3[:, 2]] - sP[st3[:, 0]])
ctr = wr + axis * ((sP - wr) @ axis)[:, None]
# Zwrot na zewnątrz wg większości trójkątów (pojedynczy przy mankiecie bywa odwrócony: rękaw był wywrócony na lewą stronę).
if (np.einsum('ij,ij->i', fnn, (sP - ctr)[st3[:, 0]]) > 0).mean() < 0.5: st3 = st3[:, ::-1]; fnn = -fnn
sn = np.zeros_like(sP)
for c in range(3): np.add.at(sn, st3[:, c], fnn)
sn = sn.reshape(R_, NU + 1, 3); sn[:, 0] = sn[:, -1] = sn[:, 0] + sn[:, -1]; sn = sn.reshape(-1, 3); sn /= np.maximum(np.linalg.norm(sn, axis=1, keepdims=True), 1e-12)
sw = np.zeros((len(sP), len(BN))); hw = 0.4 * (1 - ss(st, st + 0.06, np.repeat([p[0] for p in prof], NU + 1))); sw[:, 0] = hw; sw[:, 1] = 1 - hw
sleeve = [sP, sn, suv, sw, st3]

# Tkanina: splot skośny 256 px na 4 cm (kolor i normalna).
Y, X = np.mgrid[0:256, 0:256].astype(float); w1 = np.sin((X + Y) * 2 * np.pi / 8) * 0.5 + 0.5; w2 = np.sin((X - 3 * Y) * 2 * np.pi / 16) * 0.5 + 0.5; hgt = w1 * 0.75 + w2 * 0.25
rs = np.random.default_rng(3); g_ = ndi.gaussian_filter(rs.random((256, 256)), 6, mode="wrap"); g_ = (g_ - g_.min()) / np.ptp(g_); g2 = ndi.gaussian_filter(rs.random((256, 256)), 0.8, mode="wrap")
colr = np.array([0.093, 0.098, 0.066])[None, None] * (0.62 + 0.45 * hgt + 0.25 * (g_ - 0.5) + 0.35 * (g2 - 0.5))[..., None]
cloth = Image.fromarray((srgb(colr) * 255).astype(np.uint8)); gy, gx = np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0), np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)
nn = np.dstack([-gx * 0.5, gy * 0.5, np.ones_like(gx)]); nn /= np.linalg.norm(nn, axis=2, keepdims=True); clothN = Image.fromarray(((nn * 0.5 + 0.5) * 255).astype(np.uint8))
# Relief skóry z jasności zdjęcia (pory, zmarszczki, stawy).
Lm = np.asarray(tex, np.float32).mean(2) / 255; h2 = np.clip((Lm - ndi.gaussian_filter(Lm, 5)) * 9, -1, 1) + (ndi.gaussian_filter(rs.random((S2, S2)), 1.1) - 0.5) * 1.3; gy, gx = np.gradient(ndi.gaussian_filter(h2, 0.8))
nn = np.dstack([-gx * 1.1, gy * 1.1, np.ones_like(gx)]); nn /= np.linalg.norm(nn, axis=2, keepdims=True); skinN = Image.fromarray(((nn * 0.5 + 0.5) * 255).astype(np.uint8))

# Kości: układ lokalny Y = kierunek kości, X = oś zgięcia.
M = {}
def frame(o, y, x): y = unit(y); x = unit(x - y * (x @ y)); m = np.eye(4); m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, np.cross(x, y), o; return m
M["hand"] = np.eye(4); M["forearm"] = frame(wr, -axis, np.array([1., 0, 0]))
PAR = {"forearm": "hand"}
for i in range(1, 6):
    for k in (1, 2, 3):
        o, t = conv(J(f"finger{i}-{k}")), conv(J(f"finger{i}-{k}", "tail")); d = unit(t - o)
        toward = np.array([0, 0, 1.]) if i > 1 else unit(np.array([-0.02, 0.0, 0.03]) - t)
        M[f"f{i}-{k}"] = frame(o, t - o, np.cross(d, toward)); PAR[f"f{i}-{k}"] = "hand" if k == 1 else f"f{i}-{k-1}"
tips = {i: [round(float(x), 4) for x in conv(J(f"finger{i}-3", "tail"))] for i in range(1, 6)}

buf, views, accs = b"", [], []
def view(b, target=None):
    global buf
    buf += b"\0" * (-len(buf) % 4); views.append({"buffer": 0, "byteOffset": len(buf), "byteLength": len(b), **({"target": target} if target else {})}); buf += b; return len(views) - 1
def acc(x, ct, ty, target=None, mm=False, norm=False):
    x = np.ascontiguousarray(x); accs.append({"bufferView": view(x.tobytes(), target), "componentType": ct, "count": len(x), "type": ty, **({"min": x.min(0).tolist(), "max": x.max(0).tolist()} if mm else {}), **({"normalized": True} if norm else {})}); return len(accs) - 1
def img(i, q): b = io.BytesIO(); i.save(b, "JPEG", quality=q); return view(b.getvalue())
def prim(m, mat):
    p, nn, u, w, t = m; top = np.argsort(-w, 1)[:, :4]; tw = np.take_along_axis(w, top, 1); tw = tw / tw.sum(1, keepdims=True)
    return {"attributes": {"POSITION": acc(p.astype("<f4"), 5126, "VEC3", 34962, True), "NORMAL": acc(nn.astype("<f4"), 5126, "VEC3", 34962), "TEXCOORD_0": acc(u.astype("<f4"), 5126, "VEC2", 34962),
            "JOINTS_0": acc(top.astype("u1"), 5121, "VEC4", 34962), "WEIGHTS_0": acc(tw.astype("<f4"), 5126, "VEC4", 34962)}, "indices": acc(t.astype("<u2").ravel(), 5123, "SCALAR", 34963), "material": mat}
prims = [prim(skinM, 0), prim(sleeve, 1)]
ibm = acc(np.array([np.linalg.inv(M[b]).T.ravel() for b in BN]).astype("<f4"), 5126, "MAT4")
nodes = [{"name": b, "matrix": (np.linalg.inv(M[PAR[b]]) @ M[b] if b in PAR else M[b]).T.ravel().tolist(), "children": [BN.index(c) for c in BN if PAR.get(c) == b]} for b in BN]
for x in nodes:
    if not x["children"]: del x["children"]
nodes.append({"name": "arm", "mesh": 0, "skin": 0})
tx = lambda i: {"index": i}
g = {"asset": {"version": "2.0", "generator": "tools/hands/build_hands.py"}, "scene": 0, "scenes": [{"nodes": [0, len(BN)]}], "nodes": nodes, "meshes": [{"primitives": prims}],
     "skins": [{"joints": list(range(len(BN))), "inverseBindMatrices": ibm, "skeleton": 0}],
     "materials": [{"name": "skin", "pbrMetallicRoughness": {"baseColorTexture": tx(0), "metallicFactor": 0, "roughnessFactor": 0.58}, "normalTexture": tx(1)},
                   {"name": "sleeve", "pbrMetallicRoughness": {"baseColorTexture": tx(2), "metallicFactor": 0, "roughnessFactor": 0.95}, "normalTexture": tx(3), "doubleSided": True}],
     "textures": [{"source": i, "sampler": 0} for i in range(4)], "samplers": [{"magFilter": 9729, "minFilter": 9987}],
     "images": [{"bufferView": img(im, q), "mimeType": "image/jpeg"} for im, q in ((tex, 90), (skinN, 88), (cloth, 85), (clothN, 88))],
     "extras": {"tips": tips}}
buf += b"\0" * (-len(buf) % 4)
g |= {"bufferViews": views, "accessors": accs, "buffers": [{"byteLength": len(buf)}]}
js = json.dumps(g, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
os.makedirs(OUT, exist_ok=True)
with open(f"{OUT}/hand.glb", "wb") as o: o.write(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(buf)) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(buf), b"BIN\0") + buf)
print("trójkąty", len(skinM[4]), len(st3), "KB", (28 + len(js) + len(buf)) // 1024, "nadgarstek", wr.round(3), "łokieć", el.round(3), "końce", tips)
