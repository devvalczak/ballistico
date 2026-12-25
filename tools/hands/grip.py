"""Dopasowuje chwyty dłoni do broni: tools/hands/grips.json (punkt, kierunki, cele palców) -> data/handposes.json i podglądy PNG.

Użycie: npx tsx tools/hands/dumpguns.mts <katalog roboczy>; python tools/hands/grip.py <katalog roboczy> <katalog repozytorium> [broń ...]
Dłoń jest dosuwana wzdłuż swojej normalnej do powierzchni broni (3 mm wgniecenia), palce zginają się staw po stawie aż do styku, a palec na
spuście i kciuk trafiają w podany punkt (Nelder-Mead). Lewa ręka = prawa w odbiciu lustrzanym x -> -x.
"""
import json, struct, sys, numpy as np
from scipy.spatial import cKDTree
from scipy.optimize import minimize
from concurrent.futures import ProcessPoolExecutor
from rend import draw
S, REPO = sys.argv[1:3]; ONLY = sys.argv[3:]
b = open(REPO + "/public/models/hands/hand.glb", "rb").read(); n = struct.unpack("<I", b[12:16])[0]; G = json.loads(b[20:20+n]); BIN = b[20+n+8:]
def acc(i):
    a = G["accessors"][i]; v = G["bufferViews"][a["bufferView"]]; ty = {5126: "<f4", 5121: "u1", 5123: "<u2"}[a["componentType"]]; k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
    return np.frombuffer(BIN, ty, a["count"]*k, v["byteOffset"]).reshape(-1, k)
PR = G["meshes"][0]["primitives"]; HP = acc(PR[0]["attributes"]["POSITION"]).astype(float); HJ = acc(PR[0]["attributes"]["JOINTS_0"]).astype(int); HW = acc(PR[0]["attributes"]["WEIGHTS_0"]).astype(float); HT = acc(PR[0]["indices"]).reshape(-1, 3).astype(int)
SP = acc(PR[1]["attributes"]["POSITION"]).astype(float); ST = acc(PR[1]["indices"]).reshape(-1, 3).astype(int)
IBM = acc(G["skins"][0]["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)
N = G["nodes"]; NAME = [x["name"] for x in N[:-1]]; LOC = {x["name"]: np.array(x["matrix"]).reshape(4, 4).T for x in N[:-1]}; PAR = {N[c]["name"]: x["name"] for x in N[:-1] for c in x.get("children", [])}
TIP = {int(k): np.array(v) for k, v in G["extras"]["tips"].items()}; RAD = {1: (.0105, .0095, .0085), 2: (.0095, .0085, .0075), 3: (.0095, .0085, .0075), 4: (.009, .008, .007), 5: (.008, .007, .0065)}
def rx(a): c, s = np.cos(a), np.sin(a); return np.array([[1, 0, 0, 0], [0, c, -s, 0], [0, s, c, 0], [0, 0, 0, 1.]])
def rz(a): c, s = np.cos(a), np.sin(a); return np.array([[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1.]])
TL = {i: (np.linalg.inv(np.linalg.inv(IBM[NAME.index(f"f{i}-3")])) @ np.r_[TIP[i], 1])[:3] for i in range(1, 6)}
def world(cur):
    M = {"hand": np.eye(4)}
    for nm in NAME[1:]:
        L = LOC[nm]
        if nm[0] == "f" and nm[1].isdigit():
            i, k = int(nm[1]), int(nm[3]); c = cur[i-1]; L = L @ (rz(c[3]) if k == 1 else np.eye(4)) @ rx(c[k-1])
        M[nm] = M[PAR[nm]] @ L
    return M
def chain(i, c):
    M = np.eye(4); P = []
    for k in (1, 2, 3):
        M = M @ LOC[f"f{i}-{k}"] @ (rz(c[3]) if k == 1 else np.eye(4)) @ rx(c[k-1]); P.append(M[:3, 3].copy())
    P.append((M @ np.r_[TL[i], 1])[:3]); return np.array(P), M
def skin(cur, P=HP, J=HJ, W=HW):
    M = world(cur); A = np.stack([M[nm] @ IBM[i] for i, nm in enumerate(NAME)]); H = np.c_[P, np.ones(len(P))]
    return np.einsum("vk,vkij,vj->vi", W, A[J], H)[:, :3]
def sample(T, step=.0022):
    a = np.linalg.norm(np.cross(T[:, 1]-T[:, 0], T[:, 2]-T[:, 0]), axis=1)/2; k = np.maximum(3, np.ceil(a/step**2*1.6)).astype(int); r = np.random.default_rng(1); ix = np.repeat(np.arange(len(T)), k); u = r.random((len(ix), 2)); f = u.sum(1) > 1; u[f] = 1-u[f]
    return T[ix, 0]+(T[ix, 1]-T[ix, 0])*u[:, :1]+(T[ix, 2]-T[ix, 0])*u[:, 1:]
unit = lambda v: np.array(v, float)/np.linalg.norm(v)
CLOSE = [[.1, .1, .1, 0]]+[[0, 0, 0, 0]]*4
def fit(gun, d):
    """d: at, thumb (X), palm (Z), slide (czy dosuwać), trig / thumbTo: cele końców palców 2 i 1 (układ broni), open: palce luźne, max: granice zgięcia."""
    Z = unit(d["palm"]); X = np.array(d["thumb"], float); X = unit(X-Z*(X@Z)); Y = np.cross(Z, X); R = np.stack([X, Y, Z], 1); at = np.array(d["at"], float)
    pts = sample(gun); near = pts[np.linalg.norm(pts-at, axis=1) < .25]
    if d.get("slide", True):
        q = (near-at) @ R; h = HP[(np.abs(HP[:, 0]) < .045) & (HP[:, 1] > -.05) & (HP[:, 1] < .045) & (HP[:, 2] > -.012)]; cell = .005; pm = {}
        for x, y, z in h: k = (round(x/cell), round(y/cell)); pm[k] = max(pm.get(k, -1), z)
        gap = [(z-pm[k]) for x, y, z in q if (k := (round(x/cell), round(y/cell))) in pm and z > -.06]
        # dłoń jest miękka: 3 mm wgniecenia
        s = np.percentile(gap, .4)+d.get("press", .003) if gap else 0; at = at+Z*s
    q = (near-at) @ R; tree = cKDTree(q); cur = [list(c) for c in CLOSE]; lim = d.get("max", [1.55, 1.75, 1.1]); splay = d.get("splay", [0, .03, 0, -.03, -.07])
    def hit(i, c, segs=(1, 2, 3), slack=.0015):
        P, _ = chain(i, c); w = 0
        for k in segs:
            t = np.linspace(.12, 1, 7)[:, None]; dd, _ = tree.query(P[k-1]*(1-t)+P[k]*t); w = max(w, (RAD[i][k-1]-slack-dd).max())
        return w
    for i in range(2, 6):
        c = cur[i-1]; c[3] = splay[i-1]
        if d.get("open"): c[:3] = d["open"]; continue
        for k in range(3):
            while c[k] < lim[k] and hit(i, c, range(k+1, 4)) <= 0:
                c[k] += .03
                if k == 0: c[1] = min(c[0]*.5, .7); c[2] = c[1]*.4   # naturalne, wspólne zginanie
            c[k] = max(0, c[k]-.03)
            if k == 0: c[1] = c[2] = 0
    def reach(i, target, pad=.6):
        tg = (np.array(target, float)-at) @ R; best = None
        for s0 in ([.2, .3, .2, 0], [.8, .6, .3, .1], [.3, .9, .5, -.1], [-.2, .2, .1, .3], [-.3, .5, .5, -.4], [.3, .3, .3, .9], [.3, .3, .3, -.9]):
            def f(c):
                P, M = chain(i, c); tip = P[3]+M[:3, 2]*RAD[i][2]*pad; lo, hi = np.array([-.5, -.05, -.1, -.5 if i > 1 else -1.1]), np.array([1.5, 1.6, 1.1, .35 if i > 1 else 1.1]); o = np.maximum(0, lo-c)+np.maximum(0, c-hi)
                return ((tip-tg)**2).sum()*1e4+max(0, hit(i, c, slack=.001))**2*4e5+(o**2).sum()*50+.012*(np.array(c)**2).sum()
            r = minimize(f, s0, method="Nelder-Mead", options=dict(maxiter=500, xatol=1e-3, fatol=1e-4))
            if best is None or r.fun < best.fun: best = r
        return list(best.x), best.fun
    err = {}
    if "trig" in d: cur[1], err["trig"] = reach(2, d["trig"])
    if "thumbTo" in d: cur[0], err["thumb"] = reach(1, d["thumbTo"])
    elif "thumbCurl" in d: cur[0] = d["thumbCurl"]
    return at, R, cur, err
DEFS = json.load(open(REPO+"/tools/hands/grips.json"))
def job(w):
    T = np.fromfile(f"{S}/{w}.f32", "<f4").reshape(-1, 3, 3).astype(float); out = {}; meshes = {}
    for nm, d in DEFS[w].items():
        side = d.get("side", "left"); g = T.copy()
        if side == "left": g[..., 0] *= -1
        if d.get("over"):  # druga ręka jako przeszkoda
            o = meshes[d["over"]].copy()
            if side == "left": o[..., 0] *= -1
            g = np.concatenate([g, o])
        if 'clipZ' in d: g = g[g[:, :, 2].max(1) < d['clipZ']]
        at, R, cur, err = fit(g, d); P = skin(cur) @ R.T+at; SL = SP @ R.T+at
        m = P[HT]; sl = SL[ST]
        if side == "left": m = m*[-1, 1, 1]; sl = sl*[-1, 1, 1]
        meshes[nm] = m
        X, Y, Z = R.T; q = quat(R); out[nm] = dict(at=[round(float(x), 4) for x in at], q=[round(float(x), 4) for x in q], fingers=[[round(float(x), 3) for x in c] for c in cur])
        A = np.concatenate([T, m, sl]); col = np.r_[np.full((len(T), 3), 190.), np.tile([235., 170, 140], (len(m), 1)), np.tile([120., 130, 90], (len(sl), 1))]
        c = at*([-1, 1, 1] if side == "left" else [1, 1, 1]); r = .16; ims = [draw(A, "sideL", 1500, (-c[2]-r, -c[2]+r, c[1]-r, c[1]+r), col), draw(A, "side", 1500, (c[2]-r, c[2]+r, c[1]-r, c[1]+r), col), draw(A, "rear", 1500, (c[0]-r, c[0]+r, c[1]-r, c[1]+r), col), draw(A, "top", 1500, (-c[2]-r, -c[2]+r, -c[0]-r, -c[0]+r), col)]
        from PIL import Image
        I = Image.new("RGB", (4*480, 480)); [I.paste(im, (480*i, 0)) for i, im in enumerate(ims)]; I.save(f"{S}/{w}-{nm}.png"); print(w, nm, out[nm]["at"], {k: round(v, 3) for k, v in err.items()}, flush=True)
    return w, out
def quat(R):
    from scipy.spatial.transform import Rotation; return Rotation.from_matrix(R).as_quat()
if __name__ == "__main__":
    ws = [w for w in DEFS if not ONLY or w in ONLY]
    with ProcessPoolExecutor(5) as ex: res = dict(ex.map(job, ws))
    p = REPO+"/data/handposes.json"
    try: old = json.load(open(p))
    except Exception: old = {}
    old.update(res); open(p, "w").write("{\n"+",\n".join(json.dumps(k)+": {\n"+",\n".join(" "+json.dumps(n)+": "+json.dumps(v) for n, v in d.items())+"\n}" for k, d in old.items())+"\n}\n")
