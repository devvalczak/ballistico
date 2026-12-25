"""Rzut prostokątny trójkątów z siatką 5 cm: rend.py <f32> <out.png> <widok side|sideL|top|bottom|rear> [px/m] [zakres h0,h1,v0,v1]"""
import sys, numpy as np
from PIL import Image, ImageDraw
def draw(T, view, px, rng=None, col=None):
    # side = z w prawo? patrzymy z prawej strony (+x): poziomo -z..: przód broni w prawo
    ax = {"side": (lambda p: (-p[..., 2]*-1, p[..., 1], p[..., 0])), "sideL": (lambda p: (-p[..., 2], p[..., 1], -p[..., 0])), "top": (lambda p: (-p[..., 2], -p[..., 0]*-1*-1, p[..., 1])), "bottom": (lambda p: (-p[..., 2], p[..., 0], -p[..., 1])), "rear": (lambda p: (p[..., 0], p[..., 1], p[..., 2]))}[view]
    h, v, d = ax(T); 
    if rng is None: rng = (h.min()-.02, h.max()+.02, v.min()-.02, v.max()+.02)
    W, H = int((rng[1]-rng[0])*px), int((rng[3]-rng[2])*px); im = np.full((H, W, 3), 255, np.uint8); zb = np.full((H, W), -9e9)
    X = (h-rng[0])*px; Y = (rng[3]-v)*px; n = np.cross(T[:, 1]-T[:, 0], T[:, 2]-T[:, 0]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    L = 0.35+0.6*np.abs(n@np.array([.5, .6, .62])); c = np.full((len(T), 3), 200.) if col is None else col
    for t in range(len(T)):
        x, y = X[t], Y[t]; x0, x1 = int(max(0, x.min())), int(min(W-1, x.max()+1)); y0, y1 = int(max(0, y.min())), int(min(H-1, y.max()+1))
        if x1 < x0 or y1 < y0: continue
        D = (y[1]-y[2])*(x[0]-x[2])+(x[2]-x[1])*(y[0]-y[2])
        if abs(D) < 1e-9: continue
        gx, gy = np.meshgrid(np.arange(x0, x1+1), np.arange(y0, y1+1)); a = ((y[1]-y[2])*(gx-x[2])+(x[2]-x[1])*(gy-y[2]))/D; b = ((y[2]-y[0])*(gx-x[2])+(x[0]-x[2])*(gy-y[2]))/D; e = 1-a-b
        m = (a >= -1e-3) & (b >= -1e-3) & (e >= -1e-3); z = a*d[t, 0]+b*d[t, 1]+e*d[t, 2]; m &= z > zb[y0:y1+1, x0:x1+1]
        zb[y0:y1+1, x0:x1+1][m] = z[m]; im[y0:y1+1, x0:x1+1][m] = c[t]*L[t]
    I = Image.fromarray(im); g = ImageDraw.Draw(I); st = .05
    for i in range(int(np.ceil(rng[0]/st)), int(rng[1]/st)+1): x = (i*st-rng[0])*px; g.line([x, 0, x, H], fill=(255, 0, 0) if i == 0 else (120, 160, 255)); lab = i*5*(1 if view in ("side", "rear") else -1); g.text((x+1, 1), str(lab), fill=(200, 0, 0))
    for i in range(int(np.ceil(rng[2]/st)), int(rng[3]/st)+1): y = (rng[3]-i*st)*px; g.line([0, y, W, y], fill=(255, 0, 0) if i == 0 else (120, 160, 255)); g.text((1, y), str(i*5), fill=(200, 0, 0))
    return I
if __name__ == "__main__":
    T = np.fromfile(sys.argv[1], "<f4").reshape(-1, 3, 3).astype(float); draw(T, sys.argv[3], float(sys.argv[4])).save(sys.argv[2])
