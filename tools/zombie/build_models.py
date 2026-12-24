"""Buduje modele zombie (public/models/zombies/*.bin, *_color.webp, *_nr.webp, bodies.json) z zasobów MakeHuman (CC0).

Użycie: python build_models.py <katalog makehuman/data> <katalog makehuman_system_assets_cc0> <katalog wyjściowy> [wariant...]
Wymaga numpy, scipy, Pillow. Źródła i licencje: docs/SOURCES.md („Zombie: ciała i ruch”), data/credits.json.

Kolejność: siatka bazowa + morfy (wiek, wychudzenie, twarz) -> ubrania, buty, włosy, oczy, zęby dopasowane do ciała (.mhclo)
-> zgięcie palców w szpony -> wagi 163 kości zredukowane do 25 -> rany (wgłębienia) -> atlas 2048 px: kolor ze źródła przerobiony
w przestrzeni 3D (bladość, żyły, sińce, brud, krew, rany; bez szwów UV) i mapa normalnych (RG) z chropowatością (B).
Układ wyniku: metry, y w górę, przód postaci w -z (jak w grze), stopy na y = 0.
"""
import json, os, struct, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

MH, SYS, OUT = sys.argv[1:4]
ONLY = sys.argv[4:]
S = 2048

BONES = ["hips", "spineA", "spineB", "chest", "neck", "head", "jaw",
         "clavL", "uarmL", "farmL", "handL", "fingL", "clavR", "uarmR", "farmR", "handR", "fingR",
         "thighL", "shinL", "footL", "toeL", "thighR", "shinR", "footR", "toeR"]
PARENT = {"hips": None, "spineA": "hips", "spineB": "spineA", "chest": "spineB", "neck": "chest", "head": "neck", "jaw": "head"}
HEADS = {"hips": "root", "spineA": "spine05", "spineB": "spine03", "chest": "spine02", "neck": "neck01", "head": "head", "jaw": "jaw"}
KEEP = {"root": "hips", "spine05": "spineA", "spine04": "spineA", "spine03": "spineB", "spine02": "chest", "spine01": "chest",
        "neck01": "neck", "head": "head", "jaw": "jaw"}
for s in "LR":
    PARENT |= {f"clav{s}": "chest", f"uarm{s}": f"clav{s}", f"farm{s}": f"uarm{s}", f"hand{s}": f"farm{s}", f"fing{s}": f"hand{s}",
               f"thigh{s}": "hips", f"shin{s}": f"thigh{s}", f"foot{s}": f"shin{s}", f"toe{s}": f"foot{s}"}
    HEADS |= {f"clav{s}": f"clavicle.{s}", f"uarm{s}": f"upperarm01.{s}", f"farm{s}": f"lowerarm01.{s}", f"hand{s}": f"wrist.{s}",
              f"fing{s}": f"finger3-1.{s}", f"thigh{s}": f"upperleg01.{s}", f"shin{s}": f"lowerleg01.{s}", f"foot{s}": f"foot.{s}", f"toe{s}": f"toe2-1.{s}"}
    KEEP |= {f"clavicle.{s}": f"clav{s}", f"upperarm01.{s}": f"uarm{s}", f"lowerarm01.{s}": f"farm{s}", f"wrist.{s}": f"hand{s}",
             f"upperleg01.{s}": f"thigh{s}", f"lowerleg01.{s}": f"shin{s}", f"foot.{s}": f"foot{s}"}
    for f in "2345": KEEP[f"finger{f}-1.{s}"] = f"fing{s}"
    for f in "12345": KEEP[f"toe{f}-1.{s}"] = f"toe{s}"
# Segmenty (odcinanie kończyn, pudełka trafień).
SEGS = ["torso", "head", "armUL", "armLL", "armUR", "armLR", "legUL", "legLL", "legUR", "legLR"]
SEG_OF = {b: 0 for b in BONES} | {"head": 1, "jaw": 1}
for i, s in enumerate("LR"):
    SEG_OF |= {f"uarm{s}": 2 + 2 * i, f"farm{s}": 3 + 2 * i, f"hand{s}": 3 + 2 * i, f"fing{s}": 3 + 2 * i,
               f"thigh{s}": 6 + 2 * i, f"shin{s}": 7 + 2 * i, f"foot{s}": 7 + 2 * i, f"toe{s}": 7 + 2 * i}

VARIANTS = {
    "a": dict(sex="male", age="old", race="caucasian", skin="old_caucasian_male", cloth="male_casualsuit03", shoes="shoes03", hair="short04",
              tint=(0.62, 0.64, 0.50), cloth_sat=0.35, cloth_mul=(0.62, 0.55, 0.50), seed=11, gore=0.9, bite="neck"),
    "b": dict(sex="male", age="old", race="caucasian", skin="middleage_caucasian_male", cloth="male_casualsuit05", shoes="shoes01", hair=None,
              tint=(0.60, 0.66, 0.58), cloth_sat=0.45, cloth_mul=(0.60, 0.60, 0.52), seed=23, gore=0.7, bite="face"),
    "c": dict(sex="male", age="old", race="african", skin="middleage_african_male", cloth="male_casualsuit04", shoes=None, hair=None,
              tint=(0.95, 1.0, 0.92), cloth_sat=0.12, cloth_mul=(0.75, 0.70, 0.60), seed=37, gore=1.0, bite="arm"),
    "d": dict(sex="female", age="old", race="caucasian", skin="old_caucasian_female", cloth="female_casualsuit01", shoes=None, hair="long01",
              tint=(0.64, 0.66, 0.60), cloth_sat=0.15, cloth_mul=(0.85, 0.80, 0.72), seed=41, gore=0.85, bite="chest"),
    "e": dict(sex="male", age="old", race="caucasian", skin="old_caucasian_male", cloth="male_worksuit01", shoes="shoes05", hair="short03",
              tint=(0.58, 0.62, 0.56), cloth_sat=0.4, cloth_mul=(0.42, 0.42, 0.45), seed=59, gore=0.6, bite="shoulder"),
}

# ---------------------------------------------------------------- wczytywanie

def load_obj(path):
    v, vt, faces, group = [], [], [], None
    for ln in open(path, encoding="utf8", errors="ignore"):
        p = ln.split()
        if not p: continue
        if p[0] == "v": v.append([float(x) for x in p[1:4]])
        elif p[0] == "vt": vt.append([float(x) for x in p[1:3]])
        elif p[0] == "g": group = p[1] if len(p) > 1 else None
        elif p[0] == "f":
            f = [tuple(int(x) - 1 if x else 0 for x in (q.split("/") + ["1"])[:2]) for q in p[1:]]
            faces.append((group, f))
    return np.array(v), np.array(vt) if vt else np.zeros((1, 2)), faces

def load_target(rel):
    p = os.path.join(MH, "targets", rel + ".target")
    a = np.loadtxt(p, comments="#", ndmin=2)
    if a.size == 0: return np.zeros(0, int), np.zeros((0, 3))  # morf bez przesunięć
    return a[:, 0].astype(int), a[:, 1:4]

BASE_V, BASE_VT, BASE_F = load_obj(os.path.join(MH, "3dobjs/base.obj"))
SKEL = json.load(open(os.path.join(MH, "rigs/default.mhskel")))
WGT = json.load(open(os.path.join(MH, "rigs/default_weights.mhw")))["weights"]
FULL = list(SKEL["bones"])

def reduced(b):
    while b not in KEEP: b = SKEL["bones"][b]["parent"]
    return BONES.index(KEEP[b])
RED = [reduced(b) for b in FULL]
W_FULL = np.zeros((len(BASE_V), len(FULL)), np.float32)
for i, b in enumerate(FULL):
    for vi, w in WGT.get(b, []): W_FULL[vi, i] = w
W_FULL /= np.maximum(W_FULL.sum(1, keepdims=True), 1e-9)

def joint(V, bone, end="head"): return V[SKEL["joints"][SKEL["bones"][bone][end]]].mean(0)

def rot(axis, a):
    axis = axis / np.linalg.norm(axis); x, y, z = axis; c, s = np.cos(a), np.sin(a); C = 1 - c
    return np.array([[c + x*x*C, x*y*C - z*s, x*z*C + y*s], [y*x*C + z*s, c + y*y*C, y*z*C - x*s], [z*x*C - y*s, z*y*C + x*s, c + z*z*C]])

def claw(V, rng):
    """Palce zgięte w szpony: obroty kolejnych paliczków, skórowanie liniowe pełnym szkieletem."""
    M = {}
    for b in sorted(FULL, key=lambda b: depth(b)):
        par = SKEL["bones"][b]["parent"]
        P = M[par] if par else np.eye(4)
        L = np.eye(4)
        if b.startswith("finger"):
            s = b[-1]; f, k = int(b[6]), int(b[8])
            idx, pin, mid, wr = (joint(V, f"finger{n}-1.{s}") for n in "253"), None, None, joint(V, f"wrist.{s}")
            i2, i5, i3 = idx
            n = np.cross(i2 - wr, i5 - wr)  # normalna dłoni
            fwd = joint(V, b, "tail") - joint(V, b)
            axis = np.cross(n, fwd)
            sign = 1 if s == "L" else -1
            ang = (np.radians([18, 42, 34][k - 1]) if f > 1 else np.radians([4, 14, 20][k - 1])) * (0.75 + 0.5 * rng.random())
            R = rot(axis, sign * ang)
            c = joint(V, b)
            L[:3, :3] = R; L[:3, 3] = c - R @ c
        M[b] = P @ L
    A = np.stack([M[b] for b in FULL])
    H = np.concatenate([V, np.ones((len(V), 1))], 1)
    return np.einsum("vb,bij,vj->vi", W_FULL, A, H, optimize=True)[:, :3]

def depth(b):
    d = 0
    while SKEL["bones"][b]["parent"]: b = SKEL["bones"][b]["parent"]; d += 1
    return d

def load_clo(path):
    refs, dele, meta, mode = [], set(), {}, None
    for ln in open(path, encoding="utf8", errors="ignore"):
        p = ln.split("#")[0].split()
        if not p: continue
        if p[0] == "verts": mode = "v"; continue
        if p[0] == "delete_verts": mode = "d"; continue
        if p[0][0].isalpha(): meta[p[0]] = p[1:]; continue
        if mode == "v":
            if len(p) == 1: refs.append((int(p[0]),) * 3 + (1, 0, 0, 0, 0, 0))
            else: refs.append(tuple(int(x) for x in p[:3]) + tuple(float(x) for x in p[3:9]))
        elif mode == "d":
            i = 0
            while i < len(p):
                if i + 2 < len(p) and p[i + 1] == "-": dele.update(range(int(p[i]), int(p[i + 2]) + 1)); i += 3
                else: dele.add(int(p[i])); i += 1
    return np.array(refs, float), dele, meta

def fit(V, W, path, obj):
    refs, dele, meta = load_clo(path)
    ix = refs[:, :3].astype(int); w = refs[:, 3:6]; d = refs[:, 6:9].copy()
    for a, k in enumerate(("x_scale", "y_scale", "z_scale")):
        if k in meta:
            i, j, den = int(meta[k][0]), int(meta[k][1]), float(meta[k][2])
            d[:, a] *= abs(V[i, a] - V[j, a]) / den
    P = (V[ix] * w[..., None]).sum(1) + d
    PW = (W[ix] * np.maximum(w, 0)[..., None]).sum(1)
    PW /= np.maximum(PW.sum(1, keepdims=True), 1e-9)
    _, vt, faces = load_obj(obj)
    return P, PW, vt, faces, dele

# ---------------------------------------------------------------- szum 3D

def hash3(i, j, k, s):
    n = (i * 374761393 + j * 668265263 + k * 1274126177 + s * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFF) / float(0xFFFFFF)

def noise(p, f, s):
    q = p * f; i = np.floor(q).astype(np.int64); t = q - i; t = t * t * (3 - 2 * t)
    r = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (t[..., 0] if a else 1 - t[..., 0]) * (t[..., 1] if b else 1 - t[..., 1]) * (t[..., 2] if c else 1 - t[..., 2])
                r = r + w * hash3(i[..., 0] + a, i[..., 1] + b, i[..., 2] + c, s)
    return r.astype(np.float32)

def fbm(p, f, s, o=4):
    r, a, n = 0, 0.5, 0
    for k in range(o): r = r + a * noise(p, f * 2.03 ** k, s + 17 * k); n += a; a *= 0.5
    return r / n

def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): return a + (b - a) * t[..., None]

# ---------------------------------------------------------------- atlas: (skąd w UV źródła) -> (x, y, w, h) w pikselach

HEAD_SRC = (0.625, 0.165, 1.0, 0.865)   # u0, v0(góra), u1, v1(dół) w obrazie (v liczone od góry)
HAND_SRC = (0.345, 0.79, 0.785, 1.0)
BODY_SRC = (0.0, 0.0, 0.765, 1.0)
RECT = {"head": (0, 0, 768, 1434), "cloth": (768, 0, 1280, 1180), "body": (768, 1180, 650, 868), "hand": (1418, 1180, 630, 301),
        "shoes": (1418, 1481, 567, 567), "hair": (0, 1434, 560, 614), "eye": (560, 1434, 208, 208), "teeth": (560, 1642, 208, 406)}
SRC = {"head": HEAD_SRC, "hand": HAND_SRC, "body": BODY_SRC}

def to_atlas(uv, reg):
    """uv źródła (v od dołu) -> piksele atlasu."""
    x, y, w, h = RECT[reg]; u0, v0, u1, v1 = SRC.get(reg, (0, 0, 1, 1))
    p = 2.0  # margines (px)
    u = (uv[:, 0] - u0) / (u1 - u0); v = ((1 - uv[:, 1]) - v0) / (v1 - v0)
    return np.stack([x + p + u * (w - 2 * p), y + p + v * (h - 2 * p)], 1)

def paste(atlas, img, reg):
    x, y, w, h = RECT[reg]; u0, v0, u1, v1 = SRC.get(reg, (0, 0, 1, 1)); W, H = img.size
    c = img.crop((int(u0 * W), int(v0 * H), int(u1 * W), int(v1 * H))).resize((w, h), Image.LANCZOS)
    atlas[y:y + h, x:x + w] = np.asarray(c, np.float32) / 255

def raster(uvpx, tris, attrs):
    """Rasteryzacja atrybutów wierzchołków w atlasie; zwraca (maska, atrybuty)."""
    out = np.zeros((S, S, attrs.shape[1]), np.float32); mask = np.zeros((S, S), bool)
    T = uvpx[tris]
    for t, tri in zip(T, tris):
        x0, y0 = np.floor(t.min(0) - 1).astype(int); x1, y1 = np.ceil(t.max(0) + 1).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, S - 1), min(y1, S - 1)
        if x1 < x0 or y1 < y0: continue
        d = (t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[2, 0] - t[0, 0]) * (t[1, 1] - t[0, 1])
        if abs(d) < 1e-9: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        b = ((X - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[2, 0] - t[0, 0]) * (Y - t[0, 1])) / d
        c = ((t[1, 0] - t[0, 0]) * (Y - t[0, 1]) - (X - t[0, 0]) * (t[1, 1] - t[0, 1])) / d
        a = 1 - b - c; e = -0.02
        m = (a >= e) & (b >= e) & (c >= e)
        if not m.any(): continue
        A = attrs[tri]
        val = a[m][:, None] * A[0] + b[m][:, None] * A[1] + c[m][:, None] * A[2]
        out[Y[m].astype(int), X[m].astype(int)] = val; mask[Y[m].astype(int), X[m].astype(int)] = True
    return mask, out

def fill(mask, arr):
    """Tekselom bez trójkąta przypisuje najbliższy teksel (marginesy dla mipmap)."""
    idx = ndi.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return arr[idx[0], idx[1]]

def lin(c): return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def srgb(c): c = np.clip(c, 0, 1); return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)

# ---------------------------------------------------------------- wariant

def build(name, o):
    rng = np.random.default_rng(o["seed"]); sd = o["seed"]
    V = BASE_V.copy()
    def T(rel, w):
        i, d = load_target(rel); V[i] += d * w
    sx, ag = o["sex"], o["age"]
    # Mieszanka wieku (młody/stary), mięśnie przeciętne/małe, waga najmniejsza: wychudzona, ale nie szkielet.
    for a, wa in ((ag, 0.7), ("young", 0.3)):
        T(f"macrodetails/{o['race']}-{sx}-{a}", wa)
        T(f"macrodetails/universal-{sx}-{a}-averagemuscle-averageweight", 0.35 * wa)
        T(f"macrodetails/universal-{sx}-{a}-averagemuscle-minweight", 0.35 * wa)
        T(f"macrodetails/universal-{sx}-{a}-minmuscle-minweight", 0.30 * wa)
    j = lambda a, b: a + (b - a) * rng.random()
    T("head/head-fat-decr", j(0.6, 1.0)); T("head/head-age-incr", j(0.3, 0.8))
    for s in "lr":
        T(f"cheek/{s}-cheek-volume-decr", j(0.7, 1.0)); T(f"cheek/{s}-cheek-inner-decr", j(0.5, 1.0)); T(f"cheek/{s}-cheek-bones-incr", j(0.3, 0.8))
        T(f"eyes/{s}-eye-push1-in", j(0.4, 0.8)); T(f"eyes/{s}-eye-bag-incr", j(0.3, 0.9)); T(f"eyes/{s}-eye-height2-incr", j(0.0, 0.5))
    T("stomach/stomach-tone-incr", 0.4)
    asy = sorted(f[:-7] for f in os.listdir(os.path.join(MH, "targets/asym")) if f.endswith(".target"))
    for a in rng.choice(asy, 8, replace=False): T(f"asym/{a}", j(0.3, 0.8))
    V = claw(V, rng)
    W = np.zeros((len(V), len(BONES)), np.float32)
    for i, r in enumerate(RED): W[:, r] += W_FULL[:, i]

    J = {b: joint(V, HEADS[b]) for b in BONES}

    # Części: (pozycje, wagi, uv px, trójkąty, rodzaj)
    parts, hidden = [], set()
    def add_clo(folder, fname, reg, kind):
        P, PW, vt, faces, dele = fit(V, W, os.path.join(SYS, folder, fname + ".mhclo"), os.path.join(SYS, folder, fname + ".obj"))
        hidden.update(dele)
        parts.append((P, PW, vt, faces, reg, kind))
    add_clo(f"clothes/{o['cloth']}", o["cloth"], "cloth", 1)
    if o["shoes"]: add_clo(f"clothes/{o['shoes']}", o["shoes"], "shoes", 2)
    add_clo("teeth/teeth_base", "teeth_base", "teeth", 3)
    add_clo("eyes/low-poly", "low-poly", "eye", 4)
    if o["hair"]: add_clo(f"hair/{o['hair']}", o["hair"], "hair", 5)
    body = [(g, f) for g, f in BASE_F if g == "body" and not all(a in hidden for a, _ in f)]

    pos, wei, uvp, tri, kinds, seen = [], [], [], [], [], {}
    def emit(P, PW, vt, faces, regof, kind):
        for _, f in faces:
            reg = regof(np.mean([vt[t] for _, t in f], 0))
            ids = []
            for a, t in f:
                key = (kind, a, t, reg)
                if key not in seen:
                    seen[key] = len(pos); pos.append(P[a]); wei.append(PW[a]); uvp.append(to_atlas(vt[t][None], reg)[0]); kinds.append(kind)
                ids.append(seen[key])
            for k in range(1, len(ids) - 1):
                tri.append((ids[0], ids[k], ids[k + 1]))
                if kind == 5: tri.append((ids[0], ids[k + 1], ids[k]))  # włosy dwustronne
    def skin_reg(c):
        u, v = c[0], 1 - c[1]
        if u > HEAD_SRC[0] + 0.005 and v < HEAD_SRC[3] - 0.003 and v > HEAD_SRC[1]: return "head"
        if v > HAND_SRC[1] + 0.005 and HAND_SRC[0] + 0.005 < u < HAND_SRC[2] - 0.005: return "hand"
        return "body"
    emit(V, W, BASE_VT, body, skin_reg, 0)
    for P, PW, vt, faces, reg, kind in parts: emit(P, PW, vt, faces, lambda c, r=reg: r, kind)
    pos = np.array(pos); wei = np.array(wei, np.float32); uvp = np.array(uvp, np.float32); tri = np.array(tri); kinds = np.array(kinds)

    # Układ gry: metry, przód -z, stopy na 0.
    y0 = pos[:, 1].min()
    conv = lambda p: np.stack([-p[..., 0], p[..., 1] - y0, -p[..., 2]], -1) * 0.1
    pos = conv(pos); JP = {b: conv(J[b][None])[0] for b in BONES}
    # Buty nie mają nic pod spodem: skala do 1,75 m.
    k = 1.75 / pos[kinds != 5][:, 1].max(); pos *= k; JP = {b: p * k for b, p in JP.items()}

    def normals(p):
        # po pozycji (spójne na szwach UV)
        q, inv = np.unique(np.round(np.c_[p * 1e5, (kinds * 10)[:, None]]).astype(np.int64), axis=0, return_inverse=True); inv = inv.ravel()
        fn = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
        n = np.zeros((len(q), 3))
        for c in range(3): np.add.at(n, inv[tri[:, c]], fn)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        return n[inv]
    nor = normals(pos)

    # Rany: środki na powierzchni skóry i ubrania; wgłębienie + mięso w teksturze.
    front = lambda b, dx, dy: JP[b] + np.array([dx, dy, -0.1])
    spots = {"neck": JP["neck"] + [0.05, 0.03, -0.03], "face": JP["head"] + [0.045, 0.045, -0.075], "arm": (JP["farmL"] + JP["handL"]) / 2 + [0, 0, -0.03],
             "chest": front("chest", 0.05, 0.05), "shoulder": JP["uarmR"] + [0.02, 0.02, -0.05]}
    W_C = [(spots[o["bite"]], 0.042)]
    vis = np.where((kinds == 0) | (kinds == 1))[0]
    for _ in range(int(3 + 5 * o["gore"])):
        W_C.append((pos[rng.choice(vis)], 0.018 + 0.03 * rng.random()))
    W_C = [(pos[vis[np.argmin(((pos[vis] - c) ** 2).sum(1))]], r) for c, r in W_C]
    def wound(p):
        w = np.zeros(p.shape[:-1], np.float32); jag = (fbm(p, 45, sd + 5, 3) - 0.5)
        for c, r in W_C:
            d = np.sqrt((((p - c) * [1, 0.8, 1]) ** 2).sum(-1)) / r + jag * 1.1
            w = np.maximum(w, 1 - ss(0.55, 1.05, d))
        return w
    wv = wound(pos) * ((kinds == 0) | (kinds == 1))
    pos = pos - nor * (wv * 0.007)[:, None]
    # Drobne nierówności (opuchlizna, zapadnięcia) skóry.
    pos = pos + nor * (((fbm(pos, 22, sd + 9, 3) - 0.5) * 0.006) * (kinds == 0))[:, None]
    nor = normals(pos)
    # Włosy: płaty z podwójnymi (przeciwnymi) ściankami dają normalne zerowe; miękkie cieniowanie od środka głowy na zewnątrz.
    hair = kinds == 5
    if hair.any(): h = pos[hair] - (JP["head"] + [0, 0.04, 0.03]); h[:, 1] = np.maximum(h[:, 1], -0.05); nor[hair] = h / np.linalg.norm(h, axis=1, keepdims=True)

    # ------------------------------------------------------------ tekstury
    col = np.zeros((S, S, 4), np.float32); col[..., 3] = 1; nm = np.zeros((S, S, 3), np.float32); nm[:] = (0.5, 0.5, 1)
    im = lambda *p: Image.open(os.path.join(SYS, *p)).convert("RGBA")
    first = lambda d, suf: next(os.path.join(d, f) for f in sorted(os.listdir(os.path.join(SYS, d))) if f.endswith(suf))
    skin = im(first(f"skins/{o['skin']}", "diffuse.png"))
    for r in ("head", "body", "hand"): paste(col, skin, r)
    cd = f"clothes/{o['cloth']}"
    paste(col, im(f"{cd}/{o['cloth']}_diffuse.png"), "cloth")
    if os.path.exists(os.path.join(SYS, cd, o["cloth"] + "_normal.png")):
        t = np.zeros((S, S, 4), np.float32); paste(t, im(f"{cd}/{o['cloth']}_normal.png"), "cloth"); x, y, w, h = RECT["cloth"]; nm[y:y+h, x:x+w] = t[y:y+h, x:x+w, :3]
    ao = np.ones((S, S), np.float32)
    if os.path.exists(os.path.join(SYS, cd, o["cloth"] + "_ao.png")):
        t = np.zeros((S, S, 4), np.float32); paste(t, im(f"{cd}/{o['cloth']}_ao.png"), "cloth"); x, y, w, h = RECT["cloth"]; ao[y:y+h, x:x+w] = t[y:y+h, x:x+w, 0]
    if o["shoes"]: paste(col, im(first(f"clothes/{o['shoes']}", "diffuse.png")), "shoes")
    paste(col, im("teeth/teeth_base/teeth.png"), "teeth"); paste(col, im("eyes/materials/grey_eye.png"), "eye")
    if o["hair"]: paste(col, im(first(f"hair/{o['hair']}", "diffuse.png")), "hair")

    mask, A = raster(uvp, tri, np.c_[pos, nor, kinds[:, None]].astype(np.float32))
    A = fill(mask, A); P, N = A[..., :3], A[..., 3:6]; K = np.rint(A[..., 6]).astype(int)
    rgb = lin(col[..., :3]); alpha = col[..., 3]
    L = (rgb @ [0.2126, 0.7152, 0.0722])
    isS, isC, isB, isT, isE, isH = (K == q for q in range(6))
    f1, f2, f3 = fbm(P, 7, sd + 1), fbm(P, 28, sd + 2), fbm(P, 110, sd + 3, 3)
    rough = np.full((S, S), 0.75, np.float32); hgt = np.zeros((S, S), np.float32)

    # Skóra: blada, zielonkawoszara, plamy opadowe, żyły (grzbiety szumu), brud; oczodoły i usta ciemne.
    tint = np.array(o["tint"], np.float32)
    sk = mix(rgb, L[..., None] * np.array([1.0, 1.0, 0.93]), np.full((S, S), 0.72)) * tint
    sk = mix(sk, sk * [0.72, 0.62, 0.80], ss(0.50, 0.68, f1) * 0.8)            # sińce
    sk = mix(sk, sk * [0.95, 1.02, 0.70], ss(0.52, 0.70, fbm(P, 11, sd + 31)) * 0.6)  # żółtozielone plamy
    warp = P + (np.stack([noise(P, 30, sd + a) for a in (61, 62, 63)], -1) - 0.5) * 0.03
    vein = 1 - np.abs(noise(warp, 26, sd + 4) - 0.5) * 2; vein = ss(0.955, 0.995, vein) * ss(0.42, 0.6, fbm(P, 6, sd + 8))
    sk = mix(sk, sk * [0.42, 0.42, 0.60], vein * 0.7); hgt += vein * 0.5 * isS
    sk = sk * (0.78 + 0.44 * f2)[..., None]
    eyes = [pos[(kinds == 4) & (pos[:, 0] * q > 0)].mean(0) for q in (-1, 1)]
    for e in eyes:
        d = np.sqrt((((P - e) * [1, 1.25, 0.7]) ** 2).sum(-1)); sk = mix(sk, sk * [0.30, 0.20, 0.22], (1 - ss(0.013, 0.036, d + (f2 - 0.5) * 0.012)) * 0.95)
    mouth = (pos[kinds == 3].mean(0) * [0, 1, 0]) + [0, -0.002, pos[kinds == 3][:, 2].min() - 0.012]
    grime = ss(0.48, 0.72, fbm(P, 16, sd + 12) + 0.25 * f3 - 0.1)
    sk = mix(sk, np.full(3, 0.020) * [1.2, 1.0, 0.7], grime * 0.55)
    hand = np.minimum(*(np.sqrt(((P - JP[f"fing{q}"]) ** 2).sum(-1)) for q in "LR"))
    sk = mix(sk, np.array([0.022, 0.015, 0.010]), (1 - ss(0.03, 0.13, hand + (f2 - 0.5) * 0.08)) * 0.75)

    # Ubranie: mniej nasycone, brudne od dołu, przetarcia, rozdarcia (malowane: ciemna dziura z postrzępionym brzegiem).
    cb = rgb.copy(); x, y, w, h = RECT["cloth"]
    if o["cloth"] in ("male_casualsuit04", "female_casualsuit01", "male_casualsuit02"):
        # Znak i lamówki na koszulce: piksele odstające barwą od tkaniny zastępuje barwa tkaniny (sam relief zostaje z mapy normalnych).
        shirt = (rgb[..., 2] > rgb[..., 0] * 3) & isC & (L < 0.2); base = np.median(rgb[shirt], 0)
        top = P[..., 1] > JP["hips"][1] + 0.03
        far = isC & top & (np.abs(rgb - base).sum(-1) > 0.05) & (P[..., 1] > JP["hips"][1] + 0.05)
        cb[ndi.binary_dilation(far, iterations=4) & isC & top] = base
    cl = cb @ np.array([0.2126, 0.7152, 0.0722])
    cb = mix(cl[..., None] * np.ones(3), cb, np.full((S, S), o["cloth_sat"])) * np.array(o["cloth_mul"])
    cb = cb * (0.55 + 0.6 * f1 + 0.25 * f2)[..., None] * (0.35 + 0.65 * ao)[..., None]
    low = 1 - ss(0.05, 0.75, P[..., 1] + (f1 - 0.5) * 0.5)
    cb = mix(cb, np.array([0.030, 0.021, 0.012]) * (0.6 + 0.8 * f3)[..., None], np.clip(low * 0.75 + grime * 0.35, 0, 0.92))
    tear = fbm(P * [1, 0.55, 1], 19, sd + 40, 3); hole = ss(0.685, 0.70, tear) * isC; edge = ss(0.655, 0.685, tear) * (1 - hole) * isC
    cb = mix(cb, cb * 2.0 + 0.02, edge * 0.5)
    under = sk * 0 + np.array([0.055, 0.040, 0.030]) * (0.5 + f2)[..., None]
    cb = mix(cb, under, hole); hgt -= hole * 1.6 * isC; hgt += edge * 0.4

    out = np.where(isS[..., None], sk, rgb)
    out = np.where(isC[..., None], cb, out)
    out = np.where(isB[..., None], mix(rgb * 0.35, np.array([0.028, 0.02, 0.012]), 0.35 + 0.5 * f1), out)
    # Zęby: żółtobrązowe, dziąsła prawie czarne; oczy: mętne białka z krwią, tęczówka zbielała.
    gum = ss(0.10, 0.35, rgb[..., 0] - rgb[..., 1])
    out = np.where(isT[..., None], mix(rgb * [0.42, 0.33, 0.17], np.array([0.05, 0.008, 0.008]), gum), out)
    el = L; ey = mix(np.array([0.36, 0.33, 0.24]) * np.ones_like(rgb), np.array([0.30, 0.03, 0.02]), ss(0.5, 0.75, f3) * 0.55)
    iris = 1 - ss(0.16, 0.30, el); ey = mix(ey, np.array([0.50, 0.50, 0.44]), iris * 0.9)
    out = np.where(isE[..., None], ey, out)
    out = np.where(isH[..., None], mix(rgb, L[..., None] * np.ones(3), np.full((S, S), 0.8)) * 0.35, out)

    rough[isS] = (0.62 + 0.25 * (1 - f2) + 0.1 * grime)[isS]; rough[isC] = 0.92; rough[isB] = 0.7; rough[isT] = 0.35; rough[isE] = 0.12; rough[isH] = 0.65

    # Rany: brzeg zakrzepły, w środku mokre mięso z włóknami.
    wd = wound(P) * (isS | isC)
    fib = noise(P * [1, 0.25, 1], 420, sd + 71) * 0.6 + f3 * 0.4
    flesh = mix(np.array([0.085, 0.008, 0.005]) * np.ones_like(out), np.array([0.030, 0.002, 0.002]), ss(0.35, 0.65, fib))
    flesh = mix(flesh, np.array([0.17, 0.075, 0.03]), ss(0.70, 0.82, fib) * 0.5)
    rim = ss(0.02, 0.25, wd) * (1 - ss(0.35, 0.7, wd))
    out = mix(out, flesh, ss(0.25, 0.6, wd)); out = mix(out, np.array([0.022, 0.003, 0.002]), rim * 0.85)
    hgt += -wd * 2.5 + ss(0.3, 0.7, wd) * fib * 1.6; rough = np.where(wd > 0.3, 0.30, rough)

    # Krew: broda, szyja i pierś od ust; zacieki pod ranami; dłonie; bryzgi.
    blood = np.zeros((S, S), np.float32); drip = fbm(P * [1, 0.10, 1], 60, sd + 80, 3)
    dm = P - mouth; frontal = ss(0.15, -0.35, N[..., 2])
    rx = np.abs(dm[..., 0]) / (0.024 + 0.10 * np.clip(-dm[..., 1], 0, 0.5))
    run = (1 - ss(0.5, 1.25, rx + (drip - 0.5) * 1.6)) * (dm[..., 1] < 0.016) * (1 - ss(0.10 + 0.38 * o["gore"], 0.16 + 0.55 * o["gore"], -dm[..., 1] + (drip - 0.5) * 0.5)) * frontal
    blood = np.maximum(blood, run * ss(0.30, 0.45, drip + 0.12 + 0.2 * (1 - np.clip(rx, 0, 1))))
    for c, r in W_C:
        d = P - c; lat = np.sqrt(d[..., 0] ** 2 + d[..., 2] ** 2) / r
        tr = (1 - ss(0.5, 1.3, lat + (drip - 0.5) * 1.8)) * (d[..., 1] < r * 0.5) * (1 - ss(2.0, 9.0, -d[..., 1] / r + (drip - 0.5) * 8))
        halo = 1 - ss(0.8, 1.9, np.sqrt((d ** 2).sum(-1)) / r + (f2 - 0.5) * 1.6)
        blood = np.maximum(blood, np.maximum(tr * 0.95, halo * 0.85))
    blood = np.maximum(blood, (1 - ss(0.02, 0.15, hand + (f1 - 0.5) * 0.16)) * ss(0.42, 0.55, f2) * o["gore"])
    blood = np.maximum(blood, ss(0.74 - 0.04 * o["gore"], 0.80 - 0.04 * o["gore"], fbm(P, 30, sd + 90, 4)) * 0.8)
    blood *= (isS | isC | isT | isB | isH) * (1 - ss(0.5, 0.8, wd))
    bc = mix(np.array([0.034, 0.0035, 0.0022]) * np.ones_like(out), np.array([0.010, 0.0022, 0.0015]), ss(0.4, 0.65, f2))
    out = mix(out, bc, np.clip(blood, 0, 1) * 0.93)
    rough = rough + (0.34 + 0.30 * f2 - rough) * np.clip(blood, 0, 1) * 0.8

    # Relief: pory i zmarszczki z jasności zdjęcia skóry + rany, żyły, dziury; dodane do mapy normalnych tkaniny.
    det = L - ndi.gaussian_filter(L, 3); hgt += np.clip(det * 14, -0.8, 0.8) * (isS | isB) + (f3 - 0.5) * 0.5 * isS
    hgt = ndi.gaussian_filter(hgt, 0.7)
    gy, gx = np.gradient(hgt); n = nm * 2 - 1; amp = 1.1
    nx = n[..., 0] - gx * amp; ny = n[..., 1] + gy * amp; nz = np.maximum(n[..., 2], 0.2)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nr = np.stack([nx / ln * 0.5 + 0.5, ny / ln * 0.5 + 0.5, np.clip(rough, 0.05, 1)], -1)

    c8 = (srgb(out) * 255).round().astype(np.uint8); a8 = np.where(isH, alpha * 255, 255).astype(np.uint8)
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(np.dstack([c8, a8]), "RGBA").save(f"{OUT}/{name}_color.webp", quality=84, method=5)
    Image.fromarray((nr * 255).round().astype(np.uint8), "RGB").resize((1024, 1024), Image.BOX).save(f"{OUT}/{name}_nr.webp", quality=92, method=5)

    # ------------------------------------------------------------ siatka
    top4 = np.argsort(-wei, axis=1)[:, :4]; tw = np.take_along_axis(wei, top4, 1); tw /= tw.sum(1, keepdims=True)
    q = np.floor(tw * 255).astype(int); q[:, 0] += 255 - q.sum(1)
    seg_v = np.array([SEG_OF[b] for b in BONES])[top4[:, 0]]
    st = np.sort(seg_v[tri], axis=1); seg_t = st[:, 1]  # mediana = większość
    order = np.argsort(seg_t, kind="stable"); tri = tri[order]; seg_t = seg_t[order]
    ranges = [[int(np.searchsorted(seg_t, s)) * 3, int((seg_t == s).sum()) * 3] for s in range(len(SEGS))]
    lo, hi = pos.min(0), pos.max(0)
    qp = np.round((pos - lo) / (hi - lo) * 65535).astype("<u2")
    buf = b"".join([
        np.c_[qp, np.zeros(len(qp), "<u2")].astype("<u2").tobytes(),
        np.c_[np.round(nor * 127), np.zeros(len(nor))].astype("i1").tobytes(),
        np.round(np.clip(uvp / S, 0, 1) * 65535).astype("<u2").tobytes(),
        top4.astype("u1").tobytes(), q.astype("u1").tobytes(), tri.astype("<u2").tobytes()])
    open(f"{OUT}/{name}.bin", "wb").write(buf)
    # Pudełka trafień: oś kończyny + obwiednia (percentyle) w układzie kości.
    boxes = {}
    solid = np.isin(kinds, (0, 1, 2)) & (wei.max(1) > 0.34)
    def box(key, bones, bone, tip, sel=None):
        if sel is None: sel = solid & np.isin(top4[:, 0], [BONES.index(b) for b in bones])
        ax = JP[bone] - tip; ax = ax / np.linalg.norm(ax)
        xx = np.array([1.0, 0, 0]) - ax * ax[0]; xx /= np.linalg.norm(xx); R = np.stack([xx, ax, np.cross(xx, ax)], 1)
        if not sel.any(): raise SystemExit(f"puste pudełko {key}: {[(b, int((top4[:, 0] == BONES.index(b)).sum())) for b in bones]}")
        l = (pos[sel] - JP[bone]) @ R; a, b = np.percentile(l, 1.5, 0), np.percentile(l, 98.5, 0)
        boxes[key] = dict(bone=bone, basis=R.T.round(5).ravel().tolist(), center=((a + b) / 2).round(4).tolist(), size=(b - a).round(4).tolist())
    up = lambda b: JP[b] - [0, 1, 0]
    # Miednica: pas od krocza do talii (sama kość bioder prowadzi mało wierzchołków).
    y0, y1 = JP["thighL"][1] - 0.09, JP["spineA"][1] + 0.05
    arms = np.isin(top4[:, 0], [BONES.index(b + s) for b in ("uarm", "farm", "hand", "fing") for s in "LR"])
    box("pelvis", ["hips"], "hips", up("hips"), np.isin(kinds, (0, 1, 2)) & ~arms & (pos[:, 1] > y0) & (pos[:, 1] < y1))
    box("torso", ["spineA", "spineB", "chest", "clavL", "clavR"], "spineB", up("spineB")); box("head", ["head", "jaw"], "head", up("head"))
    for s in "LR":
        box(f"armU{s}", [f"uarm{s}"], f"uarm{s}", JP[f"farm{s}"]); box(f"armL{s}", [f"farm{s}", f"hand{s}", f"fing{s}"], f"farm{s}", JP[f"hand{s}"])
        box(f"legU{s}", [f"thigh{s}"], f"thigh{s}", JP[f"shin{s}"]); box(f"legL{s}", [f"shin{s}", f"foot{s}", f"toe{s}"], f"shin{s}", JP[f"foot{s}"])
    print(name, "wierzchołki", len(pos), "trójkąty", len(tri), "miara", hi.round(2), flush=True)
    return dict(id=name, vertices=len(pos), indices=int(tri.size), lo=lo.tolist(), hi=hi.tolist(), segments=ranges, boxes=boxes,
                joints={b: JP[b].round(5).tolist() for b in BONES}, eyes=[e.round(4).tolist() for e in eyes])

if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    names = ONLY or list(VARIANTS)
    with ProcessPoolExecutor(min(3, len(names))) as ex: res = list(ex.map(build, names, [VARIANTS[n] for n in names]))
    path = f"{OUT}/bodies.json"; old = json.load(open(path))["bodies"] if ONLY and os.path.exists(path) else []
    keep = {b["id"]: b for b in old} | {b["id"]: b for b in res}
    json.dump(dict(comment="Generuje tools/zombie/build_models.py (MakeHuman, CC0). Kości w układzie świata bez obrotu w pozie spoczynkowej.",
                   bones=BONES, parents=[BONES.index(PARENT[b]) if PARENT[b] else -1 for b in BONES], segments=SEGS, bodies=[keep[k] for k in sorted(keep)]), open(path, "w"), ensure_ascii=False)
